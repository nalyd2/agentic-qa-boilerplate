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
const CWD = tempDir();
mkdirSync(join(CWD, '.agents'));
writeFileSync(join(CWD, '.agents', 'project.yaml'), [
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

/** An Azure DevOps work item id: digits only, the same shape as `@atc('<id>')`. */
const key = (n: number): string => String(n);

/** The project a dry run prints, named the way a live run names it (`AZURE_DEVOPS_PROJECT`). */
const PROJECT = 'Fixture Shop';

function evidence(...args: string[]): { code: number, out: string, err: string } {
  const run = Bun.spawnSync(['bun', join(ROOT, 'cli', 'evidence-page', 'index.ts'), ...args], { cwd: CWD, env: { ...process.env, AZURE_DEVOPS_PROJECT: PROJECT }, stdout: 'pipe', stderr: 'pipe' });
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

  it('attach --pack --dry-run prints the MCP calls of a first run, never a read-back as done', () => {
    const r = evidence('attach', '--pack', pack(key(7101)), '--source', 'azure-devops', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('DRY RUN: nothing sent, nothing read back');
    // The read, then the upload, the attachment link and the Evidence comment: four MCP tools, no REST.
    expect(r.out).toContain(`wit_work_item {"action":"get","project":"${PROJECT}","id":7101,"expand":"relations"}`);
    expect(r.out).toContain(`wit_work_item_attachment_upload {"project":"${PROJECT}","fileName":"7101-thumbnail.png","content":"<base64,`);
    expect(r.out).toContain(`wit_work_item_attachment_link {"project":"${PROJECT}","workItemId":7101,"attachmentUrl":"<attachment url of 7101-thumbnail.png>","comment":"Evidence thumbnail"}`);
    expect(r.out).toContain(`wit_work_item_comment_write {"action":"add","project":"${PROJECT}","workItemId":7101,"format":"Markdown","text":"## Evidence`);
    expect(r.out).toContain('DRY RUN: read-back not performed');
    expect(r.out).not.toContain('read-back OK');
    expect(r.out).not.toMatch(/\/rest\/api\/|curl |Authorization/);
    // the board step is printed only after a live read-back
    expect(r.out).not.toContain('--evidence-embedded');
  });

  it('attach --json --dry-run returns the calls as data, marked as not sent', () => {
    const r = evidence('attach', '--pack', pack(key(7102)), '--source', 'azure-devops', '--dry-run', '--json');
    const line = JSON.parse(r.out.trim()) as { ok: boolean, dryRun: boolean, sent: boolean, calls: string[], lines: string[] };
    expect(line).toMatchObject({ ok: true, dryRun: true, sent: false });
    expect(line.calls[0]).toBe(`wit_work_item {"action":"get","project":"${PROJECT}","id":7102,"expand":"relations"}`);
    expect(line.lines.join('\n')).not.toContain('read-back OK');
  });

  it('attach --replace sends the same calls: the MCP has no tool that deletes an attachment', () => {
    const r = evidence('attach', '--pack', pack(key(7105)), '--source', 'azure-devops', '--replace', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).not.toContain('DELETE');
    expect(r.out).not.toContain('wit_work_item_attachment_delete');
    expect(r.out).toContain('wit_work_item_attachment_upload');
  });

  it('attach refuses a story pack and an id outside the project\'s pattern', () => {
    const story = evidence('attach', '--pack', pack(key(7001), 'story'), '--dry-run');
    expect(story.code).toBe(2);
    expect(story.err).toContain('attach takes a bug\'s pack');
    const other = evidence('attach', '--key', 'ACME-7101', '--png', PNG, '--dry-run');
    expect(other.code).toBe(2);
    expect(other.err).toContain(`does not match the ticket key pattern ${CONFIG.config.ticketKeyPattern.source}`);
  });

  it('attach without --source uses board.source: a none board writes nothing, with no MCP call', () => {
    const r = evidence('attach', '--pack', pack(key(7106)), '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain('no tracker (board.source none): nothing attached to 7106');
    expect(r.out).not.toContain('wit_work_item');
  });

  it('link reads the url from the pack and writes one hyperlink relation, read back', () => {
    const path = pack(key(7103));
    const r = evidence('link', '--pack', path, '--source', 'azure-devops', '--dry-run');
    expect(r.code).toBe(0);
    expect(r.out).toContain(`wit_work_item_link_write {"action":"link","project":"${PROJECT}","id":7103,"type":"hyperlink","url":"${PAGE}"}`);
    expect(r.out).toContain('DRY RUN: read-back not performed');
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
    expect(bare.out).toContain(`"text":"Evidence: ${PAGE}#7001.7111"`);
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
