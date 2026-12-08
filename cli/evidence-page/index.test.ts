import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';

import { loadBoardConfig } from '../lib/sprint-source/index.ts';

const ROOT = join(import.meta.dir, '..', '..');
const PNG = join(ROOT, 'cli', 'lib', 'evidence-page', 'fixtures', 'demo', 'checkout-error.png');

/** Every temp dir a test made, removed after the suite whatever its outcome. */
const TEMP: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evidence-cli-'));
  TEMP.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of TEMP) { rmSync(dir, { recursive: true, force: true }); }
});

/**
 * The CLI runs in its own checkout with its own `.agents/project.yaml`, never this repo's: the id
 * pattern, the allowed hosts and the tracker come from this fixture, so the tests pass in any project.
 */
function checkout(projectYaml: string): string {
  const cwd = tempDir();
  mkdirSync(join(cwd, '.agents'));
  writeFileSync(join(cwd, '.agents', 'project.yaml'), projectYaml);
  return cwd;
}

const CWD = checkout([
  'project: { project_name: Fixture Shop }',
  'issue_tracker: { issue_tracker: azure-devops }',
  'testing: { default_env: staging }',
  'board:',
  '  source: none',
  '  statuses:',
  '    tickets: { not_ready: [To Do], in_test: [In Test], tested: [Done], blocked: [], dropped: [] }',
  '    bugs: { open: [Open], fixed: [], resolved: [Closed], discarded: [] }',
  '  evidence: { allowed_hosts: [claude.ai] }',
  '',
].join('\n'));
const CONFIG = loadBoardConfig(CWD);
if (CONFIG.state !== 'ok') { throw new Error(`fixture project.yaml: ${JSON.stringify(CONFIG)}`); }

/** A Jira project that names its tracker in `issue_tracker` and has no `board:` block at all. */
const JIRA_CWD = checkout([
  'project: { project_name: Fixture Shop }',
  'issue_tracker: { issue_tracker: jira }',
  'testing: { default_env: staging, tms_cli: bun xray }',
  '',
].join('\n'));

/** An Azure DevOps work item id: digits only, the same shape as `@atc('<id>')`. */
const key = (n: number): string => String(n);

/** The project a live run names (`AZURE_DEVOPS_PROJECT`); a dry run never reads it. */
const PROJECT = 'Fixture Shop';

function evidence(...args: string[]): { code: number, out: string, err: string } {
  return evidenceIn(CWD, ...args);
}

function evidenceIn(cwd: string, ...args: string[]): { code: number, out: string, err: string } {
  const run = Bun.spawnSync(['bun', join(ROOT, 'cli', 'evidence-page', 'index.ts'), ...args], { cwd, env: { ...process.env, AZURE_DEVOPS_PROJECT: PROJECT }, stdout: 'pipe', stderr: 'pipe' });
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
}

/** A pack with the bug's thumbnail where `build --thumb` writes it. */
function pack(id: string, kind: 'bug' | 'story' = 'bug', tcs: string[] = []): string {
  const dir = tempDir();
  const path = join(dir, 'evidence-pack.json');
  writeFileSync(path, JSON.stringify({ schema: 'evidence-pack/2.0', kind, ticket: { id, title: 'Total ignores the discount', verdict: 'FAILED', parent: key(7001) }, env: {}, summary: '', tcs: tcs.map(t => ({ id: t })), artifact: { url: 'https://claude.ai/artifact/0000aaaa-7101' } }));
  const thumbDir = join(dir, 'evidence-artifact', id);
  mkdirSync(thumbDir, { recursive: true });
  copyFileSync(PNG, join(thumbDir, `${id}-thumbnail.png`));
  return path;
}

const PAGE = 'https://claude.ai/artifact/0000aaaa-7101';

describe('bun run evidence attach / link', () => {
  it('the fixture reads the shipped work item id shape, not a hand-written one', () => {
    expect(CONFIG.config.ticketKeyPattern.source).toBe('^\\d+$');
  });

  it('attach --pack --dry-run prints the tracker operations of a first run, never a read-back as done', () => {
    const r = evidence('attach', '--pack', pack(key(7101)), '--source', 'azure-devops', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('DRY RUN (azure-devops): nothing sent, nothing read back');
    // The read, the upload+link, the Evidence comment and the read-back: four port operations, no tool call.
    expect(r.out).toContain('1. trail {"id":"7101"}');
    expect(r.out).toContain('2. attach {"id":"7101","fileName":"7101-thumbnail.png","bytes":');
    expect(r.out).toContain('3. comment {"id":"7101","text":"## Evidence');
    expect(r.out).toContain('4. trail {"id":"7101"}');
    expect(r.out).toContain('DRY RUN: read-back not performed');
    expect(r.out).not.toContain('read-back OK');
    // Nothing of a provider leaks into the CLI: no tool name, no REST call, no token, no base64 blob.
    expect(r.out).not.toMatch(/wit_work_item|attachment_upload|ado-mcp|\/rest\/api\/|curl |Authorization|base64/);
    // the board step is printed only after a live read-back
    expect(r.out).not.toContain('--evidence-embedded');
  });

  it('attach --json --dry-run returns the operations as data, marked as not sent', () => {
    const r = evidence('attach', '--pack', pack(key(7102)), '--source', 'azure-devops', '--dry-run', '--json');
    const line = JSON.parse(r.out.trim()) as { ok: boolean, tracker: string, dryRun: boolean, sent: boolean, calls: string[], lines: string[] };
    expect(line).toMatchObject({ ok: true, tracker: 'azure-devops', dryRun: true, sent: false });
    expect(line.calls[0]).toBe('trail {"id":"7102"}');
    expect(line.lines.join('\n')).not.toContain('read-back OK');
  });

  it('attach --replace sends the same operations: no adapter removes an attachment', () => {
    const plain = evidence('attach', '--pack', pack(key(7105)), '--source', 'azure-devops', '--dry-run');
    const r = evidence('attach', '--pack', pack(key(7105)), '--source', 'azure-devops', '--replace', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toBe(plain.out);
    expect(r.out).not.toContain('DELETE');
  });

  it('attach refuses a story pack and an id outside the project\'s pattern', () => {
    const story = evidence('attach', '--pack', pack(key(7001), 'story'), '--dry-run');
    expect(story.code).toBe(2);
    expect(story.err).toContain('attach takes a bug\'s pack');
    const other = evidence('attach', '--key', 'ACME-7101', '--png', PNG, '--dry-run');
    expect(other.code).toBe(2);
    expect(other.err).toContain(`does not match the ticket key pattern ${CONFIG.config.ticketKeyPattern.source}`);
  });

  it('attach without --source uses board.source: a none board writes nothing, with no tracker operation', () => {
    const r = evidence('attach', '--pack', pack(key(7106)), '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('no tracker (board.source none): nothing attached to 7106');
    expect(r.out).not.toContain('trail ');
  });

  it('S5: without --source, issue_tracker (and testing.tms_cli) select the tracker the CLI runs on', () => {
    const r = evidenceIn(JIRA_CWD, 'attach', '--pack', pack(key(7107)), '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('DRY RUN (jira-xray): nothing sent, nothing read back');
    expect(r.out).not.toMatch(/wit_work_item|attachment_upload|ado-mcp/);
  });

  it('--source takes every tracker the configuration can name, and refuses anything else', () => {
    for (const source of ['azure-devops', 'jira-xray', 'jira-native']) {
      const r = evidence('link', '--key', key(7001), '--url', PAGE, '--source', source, '--dry-run');
      expect(r.code).toBe(0);
      expect(r.out).toContain(`DRY RUN (${source}):`);
    }
    const unknown = evidence('link', '--key', key(7001), '--url', PAGE, '--source', 'jira', '--dry-run');
    expect(unknown.code).toBe(2);
    expect(unknown.err).toContain('--source must be one of');
  });

  it('link reads the url from the pack and writes one reference, read back', () => {
    const path = pack(key(7103));
    const r = evidence('link', '--pack', path, '--source', 'azure-devops', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain(`2. reference {"id":"7103","url":"${PAGE}"}`);
    expect(r.out).toContain('a republish to the same URL adds no second link');
    expect(r.out).toContain('DRY RUN: read-back not performed');
    expect(r.out).not.toMatch(/wit_work_item|hyperlink/);
  });

  it('the retired Xray run flags are gone: --run, --test and --exec are unknown options', () => {
    for (const flag of ['--run', '--test', '--exec']) {
      const r = evidence('link', '--key', key(7001), '--url', PAGE, '--source', 'azure-devops', flag, 'run-7111', '--dry-run');
      expect(r.code).toBe(2);
      expect(r.err).toContain(`Unknown option '${flag}'`);
    }
  });

  it('link refuses a deep link to a case the pack does not hold, and --case alone comments it', () => {
    const r = evidence('link', '--pack', pack(key(7104), 'story', [key(7112)]), '--source', 'azure-devops', '--case', key(7111), '--dry-run');
    expect(r.code).toBe(2);
    expect(r.err).toContain(`case ${key(7111)} is not in ${key(7104)}'s pack (${key(7112)})`);
    const bare = evidence('link', '--key', key(7001), '--url', PAGE, '--source', 'azure-devops', '--case', key(7111), '--dry-run');
    expect(bare.code).toBe(0);
    expect(bare.out).toContain(`comment {"id":"7001","text":"Evidence: ${PAGE}#7001.7111"}`);
  });

  it('link refuses a host outside board.evidence.allowed_hosts before any call', () => {
    const r = evidence('link', '--key', key(7001), '--url', 'https://images.example/page', '--dry-run');
    expect(r.code).toBe(1);
    expect(r.err).toContain('is not in board.evidence.allowed_hosts');
  });

  it('none writes nothing and says where the link lives', () => {
    const r = evidence('link', '--key', key(7001), '--url', PAGE, '--source', 'none');
    expect(r.code).toBe(0);
    expect(r.out).toContain('no tracker (board.source none)');
  });
});
