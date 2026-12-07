import type { AdoToolCaller } from '../ado-mcp-client.ts';

import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';

import { createEvidenceTracker, deepLinkLine, dryRunIO, evidenceCommentText, evidencePageUrl, isPng, liveTrackerIO, TRACKER_KINDS, WORK_ITEM_ID } from './tracker.ts';

const HERE = import.meta.dir;
/** SYNTHETIC replays (see fixtures/recorded/README.md): the shape of the MCP results, never a captured payload. */
const synthetic = <T>(name: string): T => JSON.parse(readFileSync(join(HERE, 'fixtures', 'recorded', name), 'utf8')) as T;

const PROJECT = 'Example Project';
const BUG = '7101';
const PAGE = 'https://claude.ai/artifact/0000aaaa-7001';

/** Every temp dir a test made, removed after the suite whatever its outcome. */
const TEMP: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'evidence-tracker-'));
  TEMP.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of TEMP) { rmSync(dir, { recursive: true, force: true }); }
});

/** The bug's thumbnail: a real PNG, under the name the build gives it. */
function thumbnail(): { path: string, size: number } {
  const path = join(tempDir(), '7101-thumbnail.png');
  copyFileSync(join(HERE, 'fixtures', 'demo', 'checkout-error.png'), path);
  return { path, size: statSync(path).size };
}

interface Relation { rel: string, url: string, attributes?: { name?: string, resourceSize?: number } }
interface Item { relations: Relation[], comments: Array<{ id: number, text: string }> }
interface Call { tool: string, args: Record<string, unknown> }

interface FakeOptions {
  /** Tools whose write is accepted but never lands, so the read-back must catch it. */
  ignore?: string[]
  /** Tools that reject, with this message. */
  reject?: Record<string, string>
  /** The size the server reports for an attachment, whatever was sent. */
  reportedSize?: number
  /** `get` answers `{}` (no such work item). */
  missing?: boolean
}

type SeedItem = Partial<Item>;

/** An in-memory Azure DevOps MCP behind the `AdoToolCaller` the client exposes: it records every call. */
function fakeAdo(seed: Record<string, SeedItem> = {}, options: FakeOptions = {}): { call: AdoToolCaller, calls: Call[], item: (id: string) => Item, writes: () => string[] } {
  const items = new Map<string, Item>();
  const item = (id: string): Item => {
    let state = items.get(id);
    if (state === undefined) {
      const seeded = seed[id] ?? {};
      state = { relations: structuredClone(seeded.relations ?? []), comments: structuredClone(seeded.comments ?? []) };
      items.set(id, state);
    }
    return state;
  };
  const uploads = new Map<string, { name: string, size: number }>();
  const calls: Call[] = [];
  const call: AdoToolCaller = async (tool, args) => {
    calls.push({ tool, args });
    if (options.reject?.[tool] !== undefined) { throw new Error(options.reject[tool]); }
    const id = String(args.id ?? args.workItemId);
    const state = item(id);
    const landed = !(options.ignore ?? []).includes(tool);
    if (tool === 'wit_work_item' && args.action === 'get') {
      if (options.missing === true) { return {}; }
      return { id: Number(id), fields: {}, ...(args.expand === 'relations' ? { relations: state.relations } : {}) };
    }
    if (tool === 'wit_work_item' && args.action === 'list_comments') { return { count: state.comments.length, comments: state.comments }; }
    if (tool === 'wit_work_item_attachment_upload') {
      const { url } = synthetic<{ url: string }>('ado-attachment-upload.json');
      uploads.set(url, { name: String(args.fileName), size: options.reportedSize ?? Buffer.from(String(args.content), 'base64').length });
      return { id: 'synthetic', url };
    }
    if (tool === 'wit_work_item_attachment_link') {
      const upload = uploads.get(String(args.attachmentUrl));
      if (landed) { state.relations.push({ rel: 'AttachedFile', url: String(args.attachmentUrl), attributes: { name: upload?.name, resourceSize: upload?.size } }); }
      return { id: Number(id) };
    }
    if (tool === 'wit_work_item_comment_write') {
      if (landed) { state.comments.push({ id: state.comments.length + 2, text: String(args.text) }); }
      return { id: 99 };
    }
    if (tool === 'wit_work_item_link_write') {
      if (landed) { state.relations.push({ rel: 'Hyperlink', url: String(args.url) }); }
      return { id: Number(id) };
    }
    throw new Error(`unexpected tool ${tool}`);
  };
  return { call, calls, item, writes: () => calls.map(c => c.tool).filter(t => t !== 'wit_work_item') };
}

const bugBefore = (): SeedItem => ({ relations: synthetic<{ relations: Relation[] }>('ado-bug-before.json').relations, comments: synthetic<{ comments: Array<{ id: number, text: string }> }>('ado-comments.json').comments });
const UPLOAD_URL = synthetic<{ url: string }>('ado-attachment-upload.json').url;

describe('helpers', () => {
  it('keys a link by the page, not by the deep link', () => {
    expect(evidencePageUrl(`${PAGE}#7001.TC2`)).toBe(PAGE);
    expect(deepLinkLine(`${PAGE}#x`, '7001', '7111')).toBe(`Evidence: ${PAGE}#7001.7111`);
  });

  it('shows the thumbnail as a Markdown image under an Evidence heading', () => {
    expect(evidenceCommentText('7101-thumbnail.png', UPLOAD_URL)).toBe(`## Evidence\n\n![7101-thumbnail.png](${UPLOAD_URL})`);
  });

  it('S6: a work item id is digits only', () => {
    for (const ok of ['7101', '12345', '0']) { expect(WORK_ITEM_ID.test(ok)).toBe(true); }
    for (const bad of ['ACME-7101', '', '71 01', '7101a', '-1']) { expect(WORK_ITEM_ID.test(bad)).toBe(false); }
  });

  it('knows a PNG by its bytes', () => {
    expect(isPng(readFileSync(join(HERE, 'fixtures', 'demo', 'checkout-error.png')))).toBe(true);
    expect(isPng(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('offers the azure-devops and none trackers', () => {
    expect([...TRACKER_KINDS]).toEqual(['azure-devops', 'none']);
  });
});

describe('attachThumbnail on azure-devops', () => {
  it('uploads, links the attachment, posts the Evidence comment and reads each back', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() });
    const tracker = createEvidenceTracker('azure-devops', ado.call, { project: PROJECT });
    const result = await tracker.attachThumbnail(BUG, png.path);

    expect(result.ok).toBe(true);
    expect(result.embedded).toBe(true);
    expect(result.fellBack).toBe(true);
    expect(result.error).toBeUndefined();
    expect(ado.writes()).toEqual(['wit_work_item_attachment_upload', 'wit_work_item_attachment_link', 'wit_work_item_comment_write']);
    const [upload, link, comment] = ado.calls.filter(c => c.tool !== 'wit_work_item');
    expect(upload.args).toEqual({ project: PROJECT, fileName: '7101-thumbnail.png', content: readFileSync(png.path).toString('base64') });
    expect(link.args).toEqual({ project: PROJECT, workItemId: 7101, attachmentUrl: UPLOAD_URL, comment: 'Evidence thumbnail' });
    expect(comment.args).toEqual({ action: 'add', project: PROJECT, workItemId: 7101, format: 'Markdown', text: evidenceCommentText('7101-thumbnail.png', UPLOAD_URL) });
    expect(ado.calls[0]).toEqual({ tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 7101, expand: 'relations' } });
    expect(result.lines.some(line => line.startsWith('read-back OK: 7101 holds 7101-thumbnail.png'))).toBe(true);
    expect(ado.item(BUG).relations.filter(r => r.rel === 'AttachedFile').map(r => r.attributes?.name)).toEqual(['unrelated-screenshot.png', '7101-thumbnail.png']);
    expect(ado.item(BUG).comments.at(-1)?.text).toContain(`![7101-thumbnail.png](${UPLOAD_URL})`);
  });

  it('a second run writes nothing: the attachment and its comment are already there', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() });
    const tracker = createEvidenceTracker('azure-devops', ado.call, { project: PROJECT });
    expect((await tracker.attachThumbnail(BUG, png.path)).ok).toBe(true);
    const sent = ado.calls.length;
    const again = await tracker.attachThumbnail(BUG, png.path);
    expect(again.ok).toBe(true);
    expect(again.embedded).toBe(true);
    expect(ado.calls.slice(sent).map(c => c.tool).filter(t => t !== 'wit_work_item')).toEqual([]);
    expect(again.lines).toContain('7101: 7101-thumbnail.png is already attached');
    expect(again.lines).toContain('7101: the thumbnail is already in an "Evidence" comment, nothing written');
    expect(ado.item(BUG).comments.filter(c => c.text.includes(UPLOAD_URL))).toHaveLength(1);
  });

  it('an attachment without its comment gets only the comment', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: { ...bugBefore(), relations: [...bugBefore().relations!, { rel: 'AttachedFile', url: UPLOAD_URL, attributes: { name: '7101-thumbnail.png', resourceSize: png.size } }] } });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(true);
    expect(ado.writes()).toEqual(['wit_work_item_comment_write']);
  });

  it('refuses an earlier thumbnail of the same name and other bytes, with or without replace, and writes nothing', async () => {
    const png = thumbnail();
    const earlier: Relation = { rel: 'AttachedFile', url: 'https://dev.azure.com/example-org/_apis/wit/attachments/old', attributes: { name: '7101-thumbnail.png', resourceSize: png.size + 1 } };
    for (const replace of [false, true]) {
      const ado = fakeAdo({ [BUG]: { ...bugBefore(), relations: [...bugBefore().relations!, earlier] } });
      const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path, { replace });
      expect(result.ok).toBe(false);
      expect(result.embedded).toBeUndefined();
      expect(result.error).toContain('an earlier thumbnail of this bug is attached');
      expect(result.error).toContain('has no tool that removes an attachment');
      expect(ado.writes()).toEqual([]);
    }
  });

  it('read-back: a comment the server accepted but never stored is an error naming what is missing', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() }, { ignore: ['wit_work_item_comment_write'] });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: no comment on 7101 shows ${UPLOAD_URL}`);
    expect(result.embedded).toBeUndefined();
  });

  it('read-back: an attachment the server never linked is an error', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() }, { ignore: ['wit_work_item_attachment_link'] });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('read-back: 7101 holds no attachment named 7101-thumbnail.png');
  });

  it('read-back: a stored size that differs from the file is an error', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() }, { reportedSize: png.size - 1 });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: 7101 7101-thumbnail.png is ${png.size - 1} bytes, the file is ${png.size}`);
  });

  it('a tool error reaches the result with the server text and nothing after it is written', async () => {
    const png = thumbnail();
    const ado = fakeAdo({ [BUG]: bugBefore() }, { reject: { wit_work_item_attachment_upload: 'TF401232: work item does not exist' } });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result).toEqual({ ok: false, lines: [], error: 'TF401232: work item does not exist' });
    expect(ado.writes()).toEqual(['wit_work_item_attachment_upload']);
  });

  it('S6: a Jira-style key is refused before any call', async () => {
    const png = thumbnail();
    const ado = fakeAdo();
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail('ACME-7101', png.path);
    expect(result).toEqual({ ok: false, lines: [], error: '"ACME-7101" is not an Azure DevOps work item id (digits only, e.g. 12345)' });
    expect(ado.calls).toEqual([]);
  });

  it('a work item that does not exist is an error and writes nothing', async () => {
    const png = thumbnail();
    const ado = fakeAdo({}, { missing: true });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`work item 7101 not found in project ${PROJECT}`);
    expect(ado.writes()).toEqual([]);
  });

  it('a missing file and a file that is not a PNG are errors before any call', async () => {
    const ado = fakeAdo();
    const tracker = createEvidenceTracker('azure-devops', ado.call, { project: PROJECT });
    const absent = await tracker.attachThumbnail(BUG, join(tempDir(), 'nope.png'));
    expect(absent.ok).toBe(false);
    expect(absent.error).toContain('no such file');
    const text = join(tempDir(), 'x.png');
    writeFileSync(text, 'plain text, not a png');
    const notPng = await tracker.attachThumbnail(BUG, text);
    expect(notPng.ok).toBe(false);
    expect(notPng.error).toContain('not a PNG by its bytes');
    expect(ado.calls).toEqual([]);
  });
});

describe('linkEvidence on azure-devops', () => {
  it('adds a hyperlink relation and reads it back', async () => {
    const ado = fakeAdo({ 7001: bugBefore() });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).linkEvidence('7001', { url: PAGE, title: 'ignored by the MCP tool' });
    expect(result.ok).toBe(true);
    expect(ado.writes()).toEqual(['wit_work_item_link_write']);
    expect(ado.calls.find(c => c.tool === 'wit_work_item_link_write')?.args).toEqual({ action: 'link', project: PROJECT, id: 7001, type: 'hyperlink', url: PAGE });
    expect(result.lines.at(-1)).toBe(`read-back OK: 7001 links ${PAGE}`);
    expect(ado.item('7001').relations.filter(r => r.rel === 'Hyperlink').map(r => r.url)).toEqual(['https://example.test/unrelated-link', PAGE]);
  });

  it('a retest republishing to the same page URL adds no second link, deep link or not', async () => {
    const ado = fakeAdo({ 7001: bugBefore() });
    const tracker = createEvidenceTracker('azure-devops', ado.call, { project: PROJECT });
    expect((await tracker.linkEvidence('7001', { url: PAGE })).ok).toBe(true);
    const again = await tracker.linkEvidence('7001', { url: `${PAGE}#7001.7111` });
    expect(again.ok).toBe(true);
    expect(again.lines[0]).toBe(`7001: ${PAGE} is already linked, nothing written`);
    expect(ado.writes()).toEqual(['wit_work_item_link_write']);
  });

  it('with a case id, adds the TC deep link as a comment once', async () => {
    const ado = fakeAdo({ 7001: bugBefore() });
    const tracker = createEvidenceTracker('azure-devops', ado.call, { project: PROJECT });
    const result = await tracker.linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(true);
    const line = `Evidence: ${PAGE}#7001.7111`;
    expect(ado.calls.find(c => c.tool === 'wit_work_item_comment_write')?.args).toEqual({ action: 'add', project: PROJECT, workItemId: 7001, format: 'Markdown', text: line });
    const again = await tracker.linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(again.lines).toContain(`7001: a comment already carries ${line}`);
    expect(ado.writes()).toEqual(['wit_work_item_link_write', 'wit_work_item_comment_write']);
  });

  it('read-back: a link the server accepted but never stored is an error', async () => {
    const ado = fakeAdo({ 7001: bugBefore() }, { ignore: ['wit_work_item_link_write'] });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).linkEvidence('7001', { url: PAGE });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: 7001 has no hyperlink to ${PAGE}`);
  });

  it('read-back: a deep-link comment never stored is an error', async () => {
    const ado = fakeAdo({ 7001: bugBefore() }, { ignore: ['wit_work_item_comment_write'] });
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: no comment on 7001 carries Evidence: ${PAGE}#7001.7111`);
  });

  it('S6: a Jira-style key is refused before any call', async () => {
    const ado = fakeAdo();
    const result = await createEvidenceTracker('azure-devops', ado.call, { project: PROJECT }).linkEvidence('ACME-7001', { url: PAGE });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('is not an Azure DevOps work item id');
    expect(ado.calls).toEqual([]);
  });
});

describe('the none tracker', () => {
  it('writes nothing and says where the thumbnail and the link live', async () => {
    const ado = fakeAdo();
    const tracker = createEvidenceTracker('none', ado.call, { project: PROJECT });
    expect(tracker.kind).toBe('none');
    const png = thumbnail();
    const attached = await tracker.attachThumbnail(BUG, png.path);
    expect(attached).toEqual({ ok: true, lines: [`no tracker (board.source none): nothing attached to 7101; the thumbnail stays at ${png.path} and the report links it`], embedded: false });
    const linked = await tracker.linkEvidence('7001', { url: PAGE });
    expect(linked.ok).toBe(true);
    expect(linked.lines[0]).toContain(`nothing linked on 7001; the link lives in the pack's artifact.url and on the board (bun run board evidence-artifact 7001 ${PAGE} --by worker)`);
    expect(ado.calls).toEqual([]);
  });

  it('still refuses a thumbnail that is not a PNG', async () => {
    const text = join(tempDir(), 'x.png');
    writeFileSync(text, 'plain text, not a png');
    const result = await createEvidenceTracker('none', fakeAdo().call, { project: PROJECT }).attachThumbnail(BUG, text);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('not a PNG by its bytes');
  });
});

describe('--dry-run', () => {
  it('prints every call of a first run, sends nothing, and never claims a read-back or an embed', async () => {
    const png = thumbnail();
    const io = dryRunIO();
    const result = await createEvidenceTracker('azure-devops', io.call, { project: PROJECT, dryRun: true }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.embedded).toBe(false);
    expect(result.lines.some(line => line.startsWith('read-back OK'))).toBe(false);
    expect(result.lines.some(line => line.startsWith('DRY RUN: read-back not performed'))).toBe(true);
    expect(result.lines.filter(line => line.startsWith('(dry run, not sent)'))).toHaveLength(2);
    const tools = io.calls.map(c => c.split(' ')[0]);
    expect(tools).toEqual(['wit_work_item', 'wit_work_item_attachment_upload', 'wit_work_item_attachment_link', 'wit_work_item', 'wit_work_item_comment_write', 'wit_work_item', 'wit_work_item']);
    const upload = io.calls.find(c => c.startsWith('wit_work_item_attachment_upload'))!;
    expect(upload).toContain('<base64, ');
    expect(upload).not.toContain(readFileSync(png.path).toString('base64').slice(0, 80));
  });

  it('a link prints its calls and never claims a read-back', async () => {
    const io = dryRunIO();
    const result = await createEvidenceTracker('azure-devops', io.call, { project: PROJECT, dryRun: true }).linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.lines.filter(line => line.startsWith('read-back OK'))).toEqual([]);
    expect(io.calls.some(c => c.startsWith('wit_work_item_link_write'))).toBe(true);
  });

  it('a seeded earlier thumbnail prints the refusal a live run would give', async () => {
    const png = thumbnail();
    const io = dryRunIO({ earlier: { bugKey: BUG, filename: '7101-thumbnail.png' } });
    const result = await createEvidenceTracker('azure-devops', io.call, { project: PROJECT, dryRun: true }).attachThumbnail(BUG, png.path, { replace: true });
    expect(result.ok).toBe(false);
    expect(result.dryRun).toBe(true);
    expect(result.error).toContain('an earlier thumbnail of this bug is attached');
  });
});

describe('the live connection', () => {
  it('names AZURE_DEVOPS_PROJECT before it connects to anything', async () => {
    for (const env of [{}, { AZURE_DEVOPS_PROJECT: '  ' }]) {
      const failure = await liveTrackerIO(env).then(() => null, (error: unknown) => error as Error);
      expect(failure?.message).toContain('AZURE_DEVOPS_PROJECT is not set');
    }
  });

  it('S3: the tracker module holds no token, no REST call and no sign-in code', () => {
    const source = readFileSync(join(HERE, 'tracker.ts'), 'utf8');
    expect(source).not.toMatch(/\bfetch\(|Authorization|Basic |Bearer |api[_-]?token|\bPAT\b|atlassian|\bjira\b|xray|graphql/i);
    expect(source).toContain('import(\'../ado-mcp-client.ts\')');
  });
});
