import type { ItemTrail, TrackerPort } from '../tracker/port.ts';

import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'bun:test';

import { createAzureDevOpsTracker } from '../tracker/azure-devops.ts';
import { resolveTracker } from '../tracker/index.ts';
import { TrackerError } from '../tracker/port.ts';
import { createEvidenceTracker, deepLinkLine, dryRunPort, evidenceCommentText, evidencePageUrl, isPng, noneEvidenceTracker, TRACKER_KINDS } from './tracker.ts';

const HERE = import.meta.dir;
/** SYNTHETIC replays (see fixtures/recorded/README.md): the shape of the tracker results, never a captured payload. */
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
interface Item { attachments: ItemTrail['attachments'], comments: string[], references: string[] }
interface Call { operation: string, args: Record<string, unknown> }

/** The one shape the fake refuses: the id validation a real adapter does before any call. */
const WORK_ITEM_ID = /^\d+$/;
const NOT_AN_ID = (id: string): TrackerError => new TrackerError('refused', `${JSON.stringify(id)} is not an Azure DevOps work item id: ids are digits only (e.g. 12345, the value in @atc('<id>'))`);

type Operation = 'attach' | 'comment' | 'reference' | 'trail';

interface FakeOptions {
  /** Operations whose write is accepted but never lands, so the read-back must catch it. */
  ignore?: Operation[]
  /** Operations that reject, with this message. */
  reject?: Partial<Record<Operation, string>>
  /** The size the tracker reports for an attachment, whatever was sent. */
  reportedSize?: number
  /** `trail.read` answers not-found (no such work item). */
  missing?: boolean
  /** The port carries no trail at all: a tracker that cannot report what an item holds. */
  noTrail?: boolean
}

type SeedItem = Partial<Item>;

/**
 * An in-memory tracker behind the `TrackerPort` the publisher depends on: it records every port
 * operation, and its refusals are the ones a real adapter gives (a malformed id before any call,
 * a missing work item as not-found). Ids are digits, like the tracker this fake stands in for.
 */
function fakeTracker(seed: Record<string, SeedItem> = {}, options: FakeOptions = {}): {
  port: TrackerPort
  calls: Call[]
  item: (id: string) => Item
  writes: () => string[]
} {
  const items = new Map<string, Item>();
  const item = (id: string): Item => {
    let state = items.get(id);
    if (state === undefined) {
      const seeded = seed[id] ?? {};
      state = {
        attachments: structuredClone(seeded.attachments ?? []),
        comments: structuredClone(seeded.comments ?? []),
        references: structuredClone(seeded.references ?? []),
      };
      items.set(id, state);
    }
    return state;
  };
  const calls: Call[] = [];
  const landed = (operation: Operation): boolean => !(options.ignore ?? []).includes(operation);
  const record = (operation: Operation, args: Record<string, unknown>): void => {
    calls.push({ operation, args });
  };
  const refuse = (operation: string) => async (): Promise<never> => {
    throw new TrackerError('refused', `the fake tracker does not answer ${operation}`);
  };
  const reference = async (id: string, target: { url: string, title?: string }): Promise<void> => {
    if (!WORK_ITEM_ID.test(id)) { throw NOT_AN_ID(id); }
    if (typeof target.url !== 'string' || target.url.trim() === '') { throw new TrackerError('refused', `reference(${id}) needs the URL to reference`); }
    if (options.reject?.reference !== undefined) { throw new Error(options.reject.reference); }
    record('reference', { id, url: target.url, ...(target.title === undefined ? {} : { title: target.title }) });
    if (landed('reference')) { item(id).references.push(target.url); }
  };
  const read = async (id: string): Promise<ItemTrail> => {
    if (!WORK_ITEM_ID.test(id)) { throw NOT_AN_ID(id); }
    if (options.missing === true) { throw new TrackerError('not-found', `work item ${id} not found in project ${PROJECT}`); }
    if (options.reject?.trail !== undefined) { throw new Error(options.reject.trail); }
    record('trail', { id });
    const state = item(id);
    return { attachments: [...state.attachments], comments: [...state.comments], references: [...state.references] };
  };

  const port: TrackerPort = {
    name: 'azure-devops',
    health: async () => ({ ok: true, project: PROJECT, detail: `the fake tracker holds ${PROJECT}` }),
    readItems: refuse('readItems'),
    queryItems: refuse('queryItems'),
    searchItems: refuse('searchItems'),
    statesOf: refuse('statesOf'),
    listCases: refuse('listCases'),
    readCase: refuse('readCase'),
    createCase: refuse('createCase'),
    updateCaseSteps: refuse('updateCaseSteps'),
    link: refuse('link'),
    writeState: refuse('writeState'),

    async comment(id, body) {
      if (!WORK_ITEM_ID.test(id)) { throw NOT_AN_ID(id); }
      if (typeof body !== 'string' || body.trim() === '') { throw new TrackerError('refused', `comment(${id}) needs a body: an empty comment is not history worth keeping`); }
      if (options.reject?.comment !== undefined) { throw new Error(options.reject.comment); }
      record('comment', { id, text: body });
      if (landed('comment')) { item(id).comments.push(body); }
    },

    async attach(id, file) {
      if (!WORK_ITEM_ID.test(id)) { throw NOT_AN_ID(id); }
      if (typeof file.name !== 'string' || file.name.trim() === '') { throw new TrackerError('refused', `attach(${id}) needs a file name: the attachment is linked by it`); }
      record('attach', { id, fileName: file.name, bytes: file.bytes.length });
      if (options.reject?.attach !== undefined) { throw new Error(options.reject.attach); }
      if (landed('attach')) {
        const url = synthetic<{ url: string }>('ado-attachment-upload.json').url;
        item(id).attachments.push({ name: file.name, url, size: options.reportedSize ?? file.bytes.length });
        return url;
      }
      return synthetic<{ url: string }>('ado-attachment-upload.json').url;
    },
  };
  if (options.noTrail !== true) { port.trail = { read, reference }; }
  return { port, calls, item, writes: () => calls.map(call => call.operation).filter(operation => operation !== 'trail') };
}

const bugBefore = (): SeedItem => {
  const relations = synthetic<{ relations: Relation[] }>('ado-bug-before.json').relations;
  const comments = synthetic<{ comments: Array<{ id: number, text: string }> }>('ado-comments.json').comments;
  return {
    attachments: relations.filter(relation => relation.rel === 'AttachedFile').map(relation => ({ name: relation.attributes?.name ?? '', url: relation.url, size: relation.attributes?.resourceSize ?? null })),
    references: relations.filter(relation => relation.rel === 'Hyperlink').map(relation => relation.url),
    comments: comments.map(comment => comment.text),
  };
};
const UPLOAD_URL = synthetic<{ url: string }>('ado-attachment-upload.json').url;

describe('helpers', () => {
  it('keys a link by the page, not by the deep link', () => {
    expect(evidencePageUrl(`${PAGE}#7001.TC2`)).toBe(PAGE);
    expect(deepLinkLine(`${PAGE}#x`, '7001', '7111')).toBe(`Evidence: ${PAGE}#7001.7111`);
  });

  it('shows the thumbnail as a Markdown image under an Evidence heading', () => {
    expect(evidenceCommentText('7101-thumbnail.png', UPLOAD_URL)).toBe(`## Evidence\n\n![7101-thumbnail.png](${UPLOAD_URL})`);
  });

  it('knows a PNG by its bytes', () => {
    expect(isPng(readFileSync(join(HERE, 'fixtures', 'demo', 'checkout-error.png')))).toBe(true);
    expect(isPng(new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('S5: the publisher serves every source the configuration can select', () => {
    expect([...TRACKER_KINDS]).toEqual(['jira-xray', 'jira-native', 'azure-devops', 'none']);
  });
});

describe('attachThumbnail behind the port', () => {
  it('uploads, links the attachment, posts the Evidence comment and reads each back', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() });
    const tracker = createEvidenceTracker(fake.port);
    const result = await tracker.attachThumbnail(BUG, png.path);

    expect(tracker.kind).toBe('azure-devops');
    expect(result.ok).toBe(true);
    expect(result.embedded).toBe(true);
    expect(result.fellBack).toBe(true);
    expect(result.error).toBeUndefined();
    expect(fake.writes()).toEqual(['attach', 'comment']);
    const [attach, comment] = fake.calls.filter(call => call.operation !== 'trail');
    expect(attach.args).toMatchObject({ id: BUG, fileName: '7101-thumbnail.png', bytes: png.size });
    expect(comment.args).toEqual({ id: BUG, text: evidenceCommentText('7101-thumbnail.png', UPLOAD_URL) });
    expect(fake.calls[0]).toEqual({ operation: 'trail', args: { id: BUG } });
    expect(result.lines.some(line => line.startsWith('read-back OK: 7101 holds 7101-thumbnail.png'))).toBe(true);
    expect(fake.item(BUG).attachments.map(file => file.name)).toEqual(['unrelated-screenshot.png', '7101-thumbnail.png']);
    expect(fake.item(BUG).comments.at(-1)).toContain(`![7101-thumbnail.png](${UPLOAD_URL})`);
  });

  it('a second run writes nothing: the attachment and its comment are already there', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() });
    const tracker = createEvidenceTracker(fake.port);
    expect((await tracker.attachThumbnail(BUG, png.path)).ok).toBe(true);
    const sent = fake.calls.length;
    const again = await tracker.attachThumbnail(BUG, png.path);
    expect(again.ok).toBe(true);
    expect(again.embedded).toBe(true);
    expect(fake.calls.slice(sent).filter(call => call.operation !== 'trail')).toEqual([]);
    expect(again.lines).toContain('7101: 7101-thumbnail.png is already attached');
    expect(again.lines).toContain('7101: the thumbnail is already in an "Evidence" comment, nothing written');
    expect(fake.item(BUG).comments.filter(comment => comment.includes(UPLOAD_URL))).toHaveLength(1);
  });

  it('an attachment without its comment gets only the comment', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: { ...bugBefore(), attachments: [...bugBefore().attachments!, { name: '7101-thumbnail.png', url: UPLOAD_URL, size: png.size }] } });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(true);
    expect(fake.writes()).toEqual(['comment']);
  });

  it('refuses an earlier thumbnail of the same name and other bytes, with or without replace, and writes nothing', async () => {
    const png = thumbnail();
    const earlier = { name: '7101-thumbnail.png', url: 'https://dev.azure.com/example-org/_apis/wit/attachments/old', size: png.size + 1 };
    for (const replace of [false, true]) {
      const fake = fakeTracker({ [BUG]: { ...bugBefore(), attachments: [...bugBefore().attachments!, earlier] } });
      const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path, { replace });
      expect(result.ok).toBe(false);
      expect(result.embedded).toBeUndefined();
      expect(result.error).toContain('an earlier thumbnail of this bug is attached');
      expect(result.error).toContain('has no tool that removes an attachment');
      expect(fake.writes()).toEqual([]);
    }
  });

  it('read-back: a comment the tracker accepted but never stored is an error naming what is missing', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() }, { ignore: ['comment'] });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: no comment on 7101 shows ${UPLOAD_URL}`);
    expect(result.embedded).toBeUndefined();
  });

  it('read-back: an attachment the tracker never stored is an error', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() }, { ignore: ['attach'] });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('read-back: 7101 holds no attachment named 7101-thumbnail.png');
  });

  it('read-back: a stored size that differs from the file is an error', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() }, { reportedSize: png.size - 1 });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: 7101 7101-thumbnail.png is ${png.size - 1} bytes, the file is ${png.size}`);
  });

  it('a tracker error reaches the result with its own text and nothing after it is written', async () => {
    const png = thumbnail();
    const fake = fakeTracker({ [BUG]: bugBefore() }, { reject: { attach: 'TF401232: work item does not exist' } });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result).toEqual({ ok: false, lines: [], error: 'TF401232: work item does not exist' });
    expect(fake.writes()).toEqual(['attach']);
  });

  it('S6: a Jira-style key is refused by the port, before any call', async () => {
    const png = thumbnail();
    const fake = fakeTracker();
    const result = await createEvidenceTracker(fake.port).attachThumbnail('ACME-7101', png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('is not an Azure DevOps work item id');
    expect(fake.calls).toEqual([]);
  });

  it('a work item that does not exist is an error and writes nothing', async () => {
    const png = thumbnail();
    const fake = fakeTracker({}, { missing: true });
    const result = await createEvidenceTracker(fake.port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`work item 7101 not found in project ${PROJECT}`);
    expect(fake.writes()).toEqual([]);
  });

  it('a missing file and a file that is not a PNG are errors before any call', async () => {
    const fake = fakeTracker();
    const tracker = createEvidenceTracker(fake.port);
    const absent = await tracker.attachThumbnail(BUG, join(tempDir(), 'nope.png'));
    expect(absent.ok).toBe(false);
    expect(absent.error).toContain('no such file');
    const notPngPath = join(tempDir(), 'x.png');
    writeFileSync(notPngPath, 'plain text, not a png');
    const notPng = await tracker.attachThumbnail(BUG, notPngPath);
    expect(notPng.ok).toBe(false);
    expect(notPng.error).toContain('not a PNG by its bytes');
    expect(fake.calls).toEqual([]);
  });

  it('a port that cannot report what an item carries is refused once, by name', async () => {
    const fake = fakeTracker({}, { noTrail: true });
    expect(() => createEvidenceTracker(fake.port)).toThrow(/cannot report what a work item carries/);
    expect(fake.calls).toEqual([]);
  });
});

describe('linkEvidence behind the port', () => {
  it('references the page URL and reads it back', async () => {
    const fake = fakeTracker({ 7001: bugBefore() });
    const result = await createEvidenceTracker(fake.port).linkEvidence('7001', { url: PAGE, title: 'Evidence page' });
    expect(result.ok).toBe(true);
    expect(fake.writes()).toEqual(['reference']);
    expect(fake.calls.find(call => call.operation === 'reference')?.args).toEqual({ id: '7001', url: PAGE, title: 'Evidence page' });
    expect(result.lines.at(-1)).toBe(`read-back OK: 7001 links ${PAGE}`);
    expect(fake.item('7001').references).toEqual(['https://example.test/unrelated-link', PAGE]);
  });

  it('sends no title when the caller names none: the reference is the URL', async () => {
    const fake = fakeTracker({ 7001: bugBefore() });
    await createEvidenceTracker(fake.port).linkEvidence('7001', { url: PAGE });
    expect(fake.calls.find(call => call.operation === 'reference')?.args).toEqual({ id: '7001', url: PAGE });
  });

  it('a retest republishing to the same page URL adds no second link, deep link or not', async () => {
    const fake = fakeTracker({ 7001: bugBefore() });
    const tracker = createEvidenceTracker(fake.port);
    expect((await tracker.linkEvidence('7001', { url: PAGE })).ok).toBe(true);
    const again = await tracker.linkEvidence('7001', { url: `${PAGE}#7001.7111` });
    expect(again.ok).toBe(true);
    expect(again.lines[0]).toBe(`7001: ${PAGE} is already linked, nothing written`);
    expect(fake.writes()).toEqual(['reference']);
  });

  it('with a case id, adds the TC deep link as a comment once', async () => {
    const fake = fakeTracker({ 7001: bugBefore() });
    const tracker = createEvidenceTracker(fake.port);
    const result = await tracker.linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(true);
    const line = `Evidence: ${PAGE}#7001.7111`;
    expect(fake.calls.find(call => call.operation === 'comment')?.args).toEqual({ id: '7001', text: line });
    const again = await tracker.linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(again.lines).toContain(`7001: a comment already carries ${line}`);
    expect(fake.writes()).toEqual(['reference', 'comment']);
  });

  it('read-back: a reference the tracker accepted but never stored is an error', async () => {
    const fake = fakeTracker({ 7001: bugBefore() }, { ignore: ['reference'] });
    const result = await createEvidenceTracker(fake.port).linkEvidence('7001', { url: PAGE });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: 7001 has no hyperlink to ${PAGE}`);
  });

  it('read-back: a deep-link comment never stored is an error', async () => {
    const fake = fakeTracker({ 7001: bugBefore() }, { ignore: ['comment'] });
    const result = await createEvidenceTracker(fake.port).linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(`read-back: no comment on 7001 carries Evidence: ${PAGE}#7001.7111`);
  });

  it('S6: a Jira-style key is refused by the port, before any call', async () => {
    const fake = fakeTracker();
    const result = await createEvidenceTracker(fake.port).linkEvidence('ACME-7001', { url: PAGE });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('is not an Azure DevOps work item id');
    expect(fake.calls).toEqual([]);
  });
});

describe('the none tracker', () => {
  it('writes nothing and says where the thumbnail and the link live', async () => {
    const tracker = noneEvidenceTracker();
    expect(tracker.kind).toBe('none');
    const png = thumbnail();
    const attached = await tracker.attachThumbnail(BUG, png.path);
    expect(attached).toEqual({ ok: true, lines: [`no tracker (board.source none): nothing attached to 7101; the thumbnail stays at ${png.path} and the report links it`], embedded: false });
    const linked = await tracker.linkEvidence('7001', { url: PAGE });
    expect(linked.ok).toBe(true);
    expect(linked.lines[0]).toContain(`nothing linked on 7001; the link lives in the pack's artifact.url and on the board (bun run board evidence-artifact 7001 ${PAGE} --by worker)`);
  });

  it('still refuses a thumbnail that is not a PNG', async () => {
    const notPngPath = join(tempDir(), 'x.png');
    writeFileSync(notPngPath, 'plain text, not a png');
    const result = await noneEvidenceTracker().attachThumbnail(BUG, notPngPath);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('not a PNG by its bytes');
  });
});

describe('--dry-run', () => {
  it('prints every operation of a first run, sends nothing, and never claims a read-back or an embed', async () => {
    const png = thumbnail();
    const io = dryRunPort('azure-devops');
    const result = await createEvidenceTracker(io.port, { dryRun: true }).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.embedded).toBe(false);
    expect(result.lines.some(line => line.startsWith('read-back OK'))).toBe(false);
    expect(result.lines.some(line => line.startsWith('DRY RUN: read-back not performed'))).toBe(true);
    expect(result.lines.filter(line => line.startsWith('(dry run, not sent)'))).toHaveLength(2);
    expect(io.calls.map(call => call.split(' ')[0])).toEqual(['trail', 'attach', 'comment', 'trail']);
    const attach = io.calls.find(call => call.startsWith('attach '))!;
    expect(attach).toContain('"fileName":"7101-thumbnail.png"');
    expect(attach).toContain(`"bytes":${png.size}`);
    expect(attach).not.toContain(readFileSync(png.path).toString('base64').slice(0, 80));
  });

  it('a link prints its operations and never claims a read-back', async () => {
    const io = dryRunPort('jira-xray');
    const result = await createEvidenceTracker(io.port, { dryRun: true }).linkEvidence('7001', { url: PAGE }, { caseId: '7111' });
    expect(result.ok).toBe(true);
    expect(result.dryRun).toBe(true);
    expect(result.lines.filter(line => line.startsWith('read-back OK'))).toEqual([]);
    expect(io.calls.map(call => call.split(' ')[0])).toEqual(['trail', 'reference', 'trail', 'comment', 'trail']);
    expect(io.port.name).toBe('jira-xray');
  });

  it('a seeded earlier thumbnail prints the refusal a live run would give', async () => {
    const png = thumbnail();
    const io = dryRunPort('azure-devops', { earlier: { bugKey: BUG, filename: '7101-thumbnail.png' } });
    const result = await createEvidenceTracker(io.port, { dryRun: true }).attachThumbnail(BUG, png.path, { replace: true });
    expect(result.ok).toBe(false);
    expect(result.dryRun).toBe(true);
    expect(result.error).toContain('an earlier thumbnail of this bug is attached');
  });
});

describe('the wiring', () => {
  it('names the missing project before any tracker call, the refusal a live run prints', async () => {
    const calls: string[] = [];
    const port = resolveTracker('azure-devops', {
      call: async (tool) => { calls.push(tool); return {}; },
      project: '  ',
    });
    const png = thumbnail();
    const result = await createEvidenceTracker(port).attachThumbnail(BUG, png.path);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('AZURE_DEVOPS_PROJECT is not set');
    expect(calls).toEqual([]);
  });

  it('S3/S5: the module holds no provider name, no tool call, no REST and no token', () => {
    const source = readFileSync(join(HERE, 'tracker.ts'), 'utf8');
    expect(source).not.toMatch(/\bfetch\(|Authorization|Basic |Bearer |api[_-]?token|\bPAT\b|atlassian|\bjira\b|xray|graphql|azure|wit_work_item|ado-mcp/i);
    expect(source).toContain('from \'../tracker/port.ts\'');
  });

  it('a resolved adapter carries the trail the publisher reads back through', () => {
    const port = createAzureDevOpsTracker({ call: async () => ({}), project: PROJECT });
    expect(() => createEvidenceTracker(port)).not.toThrow();
  });
});
