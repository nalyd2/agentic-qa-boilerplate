/**
 * `sync` against the sprint source (`cli/lib/sprint-source/`), with a throwaway SPRINT_BOARD_DIR:
 * the demo `tickets.yaml` through the `none` source, and an injected source for the failure paths.
 * No network.
 */
import type { BoardConfig, Source, SourceSnapshot } from '../lib/sprint-source/index.ts';
import type { BoardEvent, TrackerSnapshot } from './model.ts';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';

const DIR = mkdtempSync(join(tmpdir(), 'sprint-board-sync-'));
process.env.SPRINT_BOARD_DIR = DIR;
process.env.SPRINT_BOARD_PROJECT_YAML = join(import.meta.dir, 'demo', 'project.yaml');
// Imported after the env is set: the store resolves its directory at load time.
const { appendEvent, BOARD_DIR, readSprint, readTracker, setCurrent, writeSprint } = await import('./store.ts');
const { boardConfig, syncFromSource } = await import('./sync.ts');
const { fold, SCHEMA } = await import('./model.ts');
const { UnknownStatusError } = await import('../lib/sprint-source/index.ts');
const { createAdoSource } = await import('../lib/sprint-source/ado.ts');
const { configFor, replay } = await import('../lib/sprint-source/fixtures/replay.ts');

const NOW = new Date('2026-01-14T16:00:00Z');

/**
 * `bun test` runs every file in one process and the store fixes its directory when it is first
 * loaded. When another file loaded it first, this file reruns itself in a child process, so a sync
 * never writes outside its own throwaway directory.
 */
const ISOLATED = BOARD_DIR === DIR;
const suite = ISOLATED ? describe : describe.skip;
if (!ISOLATED) {
  delete process.env.SPRINT_BOARD_DIR;
  delete process.env.SPRINT_BOARD_PROJECT_YAML;
  test('sync runs in its own process (the store directory was already fixed)', () => {
    const r = Bun.spawnSync(['bun', 'test', import.meta.path], { env: { ...process.env }, timeout: 60_000 });
    if (r.exitCode !== 0) { throw new Error(`${r.stdout.toString()}${r.stderr.toString()}`); }
    expect(r.exitCode).toBe(0);
  }, 60_000);
}

/** Awaits a promise expected to reject and hands `toThrow` a function rethrowing its reason. */
async function rejection(promise: Promise<unknown>): Promise<() => never> {
  const reason = await promise.then(() => new Error('expected a rejection, the promise resolved'), (err: unknown) => err);
  return () => { throw reason; };
}
let slug = '';
let seq = 0;

const events = (): BoardEvent[] => readFileSync(join(DIR, 'sprints', slug, 'events.ndjson'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const quiet = async (fn: () => Promise<void>) => {
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  try { await fn(); }
  finally { console.log = log; console.warn = warn; }
};

beforeEach(() => {
  if (!ISOLATED) { return; }
  slug = `sprint-${++seq}`;
  writeSprint({ v: SCHEMA, slug, number: seq, name: 'Sprint 7', env: 'staging', qa: 'Rowan QA', startedAt: '2026-01-12T09:00:00Z' });
  setCurrent(slug);
  appendEvent(slug, { kind: 'sprint', text: 'opened' });
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

suite('sync through the none source (the demo tickets.yaml)', () => {
  test('--discover adds the QA owner\'s rows, stores buckets and lists untracked rows in test', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7101', text: 'added' });
    await quiet(async () => syncFromSource(slug, { discover: true, now: NOW }));
    const t = readTracker(slug)!;
    expect(t.source).toBe('none');
    expect(Object.keys(t.tickets).sort()).toEqual(['DEMO-7101', 'DEMO-7102', 'DEMO-7103', 'DEMO-7104', 'DEMO-7105', 'DEMO-7106']);
    expect(t.tickets['DEMO-7101']).toMatchObject({ status: 'In Test', statusKey: 'In Test', bucket: 'in_test', dev: 'Avery Dev', qa: 'Rowan QA', module: 'Checkout', bugs: ['DEMO-7201'] });
    expect(t.tickets['DEMO-7101'].tcs.map(x => `${x.id}:${x.status}`)).toEqual(['DEMO-7101-T1:PASSED', 'DEMO-7101-T2:FAILED', 'DEMO-7101-T3:NOT RUN']);
    expect(t.bugs['DEMO-7201']).toMatchObject({ status: 'Open', bucket: 'open', createdAt: '2026-01-14T14:45:00Z' });
    // DEMO-7107 has no QA owner: it stays off the board and is listed as untracked in test.
    expect(t.discover?.untracked).toEqual([{ id: 'DEMO-7107', title: 'Saved addresses can be edited', status: 'Ready for QA', bucket: 'in_test', qa: undefined }]);
    expect(t.discover?.sprintRows).toBe(7);
    // The file IS the sprint: every row under bugs: is one of the sprint's own bug rows.
    expect(t.discover?.bugs?.find(b => b.id === 'DEMO-7201')).toMatchObject({ title: 'Expired discount code is accepted at checkout', bucket: 'open', createdAt: '2026-01-14T14:45:00Z' });
    expect(t.searched).toEqual({ tickets: 6, tcs: 12, bugs: 1 });
    expect(events().filter(e => e.kind === 'scope.add').map(e => e.ticket).sort()).toEqual(['DEMO-7101', 'DEMO-7102', 'DEMO-7103', 'DEMO-7104', 'DEMO-7105', 'DEMO-7106']);
  });

  test('a status that moved since the last sync is a tracker event carrying the bucket it moved into', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7103', text: 'added' });
    await quiet(async () => syncFromSource(slug, { now: NOW }));
    // Pretend the previous read saw it still in progress.
    const { writeTracker } = await import('./store.ts');
    const prev = readTracker(slug)!;
    writeTracker(slug, { ...prev, tickets: { ...prev.tickets, 'DEMO-7103': { ...prev.tickets['DEMO-7103'], status: 'In Progress', bucket: 'not_ready' } } });
    await quiet(async () => syncFromSource(slug, { now: NOW }));
    const moved = events().filter(e => e.kind === 'tracker');
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ ticket: 'DEMO-7103', text: 'tickets.yaml status In Progress -> Ready for QA', data: { from: 'In Progress', to: 'Ready for QA', fromBucket: 'not_ready', bucket: 'in_test' } });
  });

  test('bugs linked on the board are read whatever the tracker links; one it cannot find is named and counted', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7101', text: 'added' });
    appendEvent(slug, { kind: 'bug.link', ticket: 'DEMO-7101', text: 'linked', data: { bug: 'DEMO-7777', title: 'Not in the file' } });
    const warned: string[] = [];
    const warn = console.warn;
    const log = console.log;
    console.warn = (m: string) => warned.push(m);
    console.log = () => {};
    try { await syncFromSource(slug, { now: NOW }); }
    finally { console.warn = warn; console.log = log; }
    const t = readTracker(slug)!;
    expect(t.missing).toEqual({ bugs: ['DEMO-7777'] });
    // DEMO-7201 through DEMO-7101's own link, plus the board's DEMO-7777
    expect(t.searched.bugs).toBe(2);
    expect(warned).toContain('sync: 1 board-linked bug(s) not found in tickets.yaml: DEMO-7777');
    const state = fold({ sprint: readSprint(slug), events: events(), tracker: t, now: NOW.toISOString() });
    expect(state.bugSearch?.missing).toEqual(['DEMO-7777']);
    expect(state.bugs?.find(b => b.id === 'DEMO-7777')?.status).toBe('not found in tickets.yaml');
  });

  test('the sprint keeps a copy of board.evidence.allowed_hosts for the pure fold', async () => {
    await quiet(async () => syncFromSource(slug, { now: NOW }));
    const sprint = JSON.parse(readFileSync(join(DIR, 'sprints', slug, 'sprint.json'), 'utf8'));
    expect(sprint.evidenceHosts).toEqual(['claude.ai']);
  });
});

suite('an owner OK on deferred cases', () => {
  test('lapses when sync sees the case leave DEFERRED, and only then', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7105', text: 'added' });
    await quiet(async () => syncFromSource(slug, { now: NOW }));
    appendEvent(slug, { kind: 'deferral.ok', ticket: 'DEMO-7105', by: 'worker', text: 'ok', data: { cases: ['DEMO-7105-T3'], pointer: 'https://dev.azure.com/example/demo/_workitems/edit/DEMO-7105' } });
    const state = () => fold({ sprint: readSprint(slug), events: events(), tracker: readTracker(slug), now: NOW.toISOString() }).tickets[0];

    await quiet(async () => syncFromSource(slug, { now: NOW }));
    expect(events().some(e => e.kind === 'deferral.lapse')).toBe(false);
    expect(state().lane).toBe('Passed');

    const moved = join(DIR, `moved-${slug}.yaml`);
    const rows = readFileSync(join(import.meta.dir, 'demo', 'tickets.yaml'), 'utf8');
    writeFileSync(moved, rows.replace(/(DEMO-7105-T3\n.*\n\s+status: )DEFERRED/, '$1NOT RUN'));
    await quiet(async () => syncFromSource(slug, { now: NOW, ticketsFile: moved }));
    expect(events().at(-1)).toMatchObject({ kind: 'deferral.lapse', ticket: 'DEMO-7105', data: { cases: ['DEMO-7105-T3'] } });

    await quiet(async () => syncFromSource(slug, { now: NOW }));
    expect(state()).toMatchObject({ lane: 'Held', deferral: { waiting: ['DEMO-7105-T3'] } });
  });
});

suite('sync failures keep the last good source.json', () => {
  const failing = (err: Error): ((c: BoardConfig) => Source) => () => ({ kind: 'none', snapshot: async () => { throw err; } });

  test('an unknown status fails the read and writes nothing', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7101', text: 'added' });
    await quiet(async () => syncFromSource(slug, { now: NOW }));
    const before = JSON.stringify(readTracker(slug));
    const err = new UnknownStatusError('tickets', 'DEMO-7101', 'Wontfix', '.agents/project.yaml');
    expect(await rejection(syncFromSource(slug, { now: NOW, createSource: failing(err) }))).toThrow(UnknownStatusError);
    expect(JSON.stringify(readTracker(slug))).toBe(before);
  });

  test('a closed board is never rewritten', async () => {
    writeSprint({ v: SCHEMA, slug, number: seq, name: 'Sprint 7', startedAt: '2026-01-12T09:00:00Z', closedAt: '2026-01-20T00:00:00Z' });
    expect(await rejection(syncFromSource(slug, { now: NOW }))).toThrow('is closed');
  });

  test('a ticket the source does not return keeps its previous row and is counted missing', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7101', text: 'added' });
    appendEvent(slug, { kind: 'scope.add', ticket: 'DEMO-7999', text: 'added' });
    const empty = (): Source => ({ kind: 'none', snapshot: async (): Promise<SourceSnapshot> => ({ source: 'none', syncedAt: NOW.toISOString(), searched: { tickets: 0, tests: 0, bugs: 0 }, tickets: {}, bugs: {} }) });
    const lines: string[] = [];
    const warn = console.warn;
    const log = console.log;
    console.warn = (m: string) => lines.push(m);
    console.log = (m: string) => lines.push(m);
    try { await syncFromSource(slug, { now: NOW, createSource: empty }); }
    finally { console.warn = warn; console.log = log; }
    expect(lines).toContain('sync: DEMO-7999 not found in tickets.yaml');
    expect(lines.at(-1)).toContain('(2 missing)');
    // the denominator counts the tickets searched, found or not
    expect(readTracker(slug)!.searched.tickets).toBe(2);
    expect(lines.at(-1)).toContain('searched 2 tickets (2 missing)');
    expect((readTracker(slug) as TrackerSnapshot).tickets).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// azure-devops, replaying the sprint source's synthetic recorded MCP responses (no server)
// ---------------------------------------------------------------------------

suite('sync through azure-devops (recorded responses)', () => {
  test('tracked tickets with their tests, bucket and link; --discover adds the QA owner\'s sprint row', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: '101', text: 'added' });
    appendEvent(slug, { kind: 'scope.add', ticket: '102', text: 'added' });
    const config = configFor();
    await quiet(async () => syncFromSource(slug, { discover: true, now: NOW, config, createSource: c => createAdoSource(c, { call: replay() }) }));
    const t = readTracker(slug)!;
    expect(t.source).toBe('azure-devops');
    expect(t.tickets['101']).toMatchObject({ status: 'Resolved', statusKey: 'Resolved', bucket: 'in_test', priority: '1', module: 'Checkout', dev: 'Avery Dev', qa: 'Rowan QA', link: 'https://dev.azure.com/acme-org/Acme%20Store/_workitems/edit/101', bugs: ['301'] });
    expect(t.tickets['101'].tcs.map(x => `${x.id}:${x.status}`)).toEqual(['201:PASSED']);
    expect(t.tickets['102']).toMatchObject({ status: 'Active', bucket: 'not_ready' });
    // 103 sat untracked with QA owner Rowan QA, the board's QA: it joins the board.
    expect(t.tickets['103']).toMatchObject({ status: 'Closed', bucket: 'tested' });
    expect(events().some(e => e.kind === 'scope.add' && e.ticket === '103' && e.text.includes('found in Azure DevOps'))).toBe(true);
    expect(t.bugs['301']).toMatchObject({ bucket: 'open', statusKey: 'Active' });
    expect(t.discover?.sprintRows).toBe(3);
    expect(t.discover?.untracked).toEqual([]);
    // The sprint's own bug rows reach the store.
    expect(t.discover?.bugs?.map(b => `${b.id}:${b.bucket}`)).toEqual(['301:open', '302:fixed']);
    expect(t.discover?.unclassifiedBugs).toBeUndefined();
  });

  test('a bug row in a state no bug bucket lists is stored as unclassified, never counted', async () => {
    appendEvent(slug, { kind: 'scope.add', ticket: '101', text: 'added' });
    appendEvent(slug, { kind: 'scope.add', ticket: '102', text: 'added' });
    const config = configFor({ statuses: {
      tickets: { not_ready: ['New', 'Active'], in_test: ['Resolved'], tested: ['Closed'], blocked: [], dropped: [] },
      bugs: { open: ['New', 'Active'], fixed: [], resolved: ['Closed'], discarded: [] },
    } });
    await quiet(async () => syncFromSource(slug, { discover: true, now: NOW, config, createSource: c => createAdoSource(c, { call: replay() }) }));
    const t = readTracker(slug)!;
    expect(t.discover?.bugs?.map(b => b.id)).toEqual(['301']);
    expect(t.discover?.unclassifiedBugs).toMatchObject([{ id: '302', status: 'Resolved' }]);
  });
});

suite('the config', () => {
  test('--source and --tickets override board.source and board.tickets_file for one run', () => {
    const c = boardConfig({ source: 'none', ticketsFile: 'some/tickets.yaml' });
    expect(c.source).toBe('none');
    expect(c.ticketsFile).toBe(join(process.cwd(), 'some', 'tickets.yaml'));
    expect(() => boardConfig({ source: 'bogus' as never })).toThrow('--source must be one of');
  });
});
