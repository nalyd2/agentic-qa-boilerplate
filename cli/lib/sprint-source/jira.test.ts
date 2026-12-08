/**
 * @fileoverview The two Jira board sources, over a fake `TrackerPort`.
 *
 * Every scenario here is about the BOARD's mapping — the cascade's rungs, the status slugs, the
 * buckets, the denominators, the discover rows — so the tracker is a fake port and no JQL,
 * GraphQL or REST shape appears. What the adapter does with a site (its JQL, its runs, its
 * fields) is pinned in `cli/lib/tracker/jira.test.ts`, next to the code that does it.
 */

import type { TrackerItem, TrackerOutcome, TrackerPort } from '../tracker/port.ts';
import type { BoardConfig, Catalogs, FieldCatalog, LinkTypeCatalog, WorkflowCatalog } from './config.ts';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { resolveBoardConfig } from './config.ts';
import { CatalogStatusError, statusSlug } from './jira-common.ts';
import { createJiraNativeSource } from './jira-native.ts';
import { createJiraXraySource } from './jira-xray.ts';
import { UnknownStatusError } from './status-map.ts';

const RECORDED = join(import.meta.dir, 'fixtures', 'recorded');

/** Awaits a promise expected to reject and hands `toThrow` a function rethrowing its reason. */
async function rejection(promise: Promise<unknown>): Promise<() => never> {
  const reason = await promise.then(() => new Error('expected a rejection, the promise resolved'), (err: unknown) => err);
  return () => { throw reason; };
}
const recorded = (name: string): unknown => JSON.parse(readFileSync(join(RECORDED, name), 'utf8'));
const catalogs: Catalogs = {
  workflows: recorded('workflows.json') as WorkflowCatalog,
  fields: recorded('fields.json') as FieldCatalog,
  linkTypes: recorded('link-types.json') as LinkTypeCatalog,
};
const NOW = new Date('2026-01-14T16:00:00Z');
const SPRINT_JQL = 'project = ACME AND sprint in openSprints() AND issuetype = Story';
/** The sprint's own bug rows: `board.jql` with its issuetype clause swapped (derived `board.bug_jql`). */
const BUG_JQL = 'project = ACME AND sprint in openSprints() AND issuetype in ("Bug")';

function config(tmsCli: string, overrides: Record<string, unknown> = {}, withCatalogs: Catalogs = catalogs): BoardConfig {
  const result = resolveBoardConfig({
    project: { project_name: 'Acme Store', project_key: 'ACME' },
    issue_tracker: { atlassian_url: 'https://company.atlassian.net' },
    testing: { default_env: 'staging', tms_cli: tmsCli },
    board: {
      source: 'auto',
      jql: SPRINT_JQL,
      statuses: {
        tickets: { not_ready: ['to_do'], in_test: ['in_test'], tested: ['qa_approved', 'completed'], blocked: ['blocked'], dropped: ['aborted'] },
        bugs: { open: ['open'], fixed: ['ready_for_qa'], resolved: ['closed'], discarded: ['rejected'] },
        ...overrides,
      },
    },
  }, withCatalogs);
  if (result.state !== 'ok') { throw new Error(JSON.stringify(result)); }
  return result.config;
}

/** One item of the fake tracker: everything the board reads, and nothing a transport owns. */
function item(id: string, type: string, title: string, state: string, extra: Partial<TrackerItem> = {}): TrackerItem {
  return {
    id,
    type,
    title,
    state,
    tags: [],
    areaPath: null,
    description: null,
    updatedAt: '2026-01-14T10:00:00Z',
    createdAt: null,
    priority: null,
    iteration: null,
    assignedTo: null,
    component: null,
    links: [],
    edges: [],
    extra: {},
    ...extra,
  };
}

const QA_FIELD = 'customfield_10050';

/** The sprint's work items, as the adapter would normalize them (ISO instants). */
const ITEMS: Record<string, TrackerItem> = {
  'ACME-1': item('ACME-1', 'Story', 'Search filters by price range', 'In Test', {
    tags: ['sprint'],
    priority: 'High',
    iteration: 'Sprint 7',
    component: 'Search',
    assignedTo: 'Avery Dev',
    updatedAt: '2026-01-14T10:00:00.000Z',
    links: ['ACME-31', 'ACME-21'],
    edges: [{ id: 'ACME-31', kind: 'tests' }, { id: 'ACME-21', kind: 'related' }],
    extra: { [QA_FIELD]: 'Rowan QA' },
  }),
  'ACME-2': item('ACME-2', 'Story', 'Next page keeps the filters', 'QA Approved', {
    updatedAt: '2026-01-13T10:00:00.000Z',
    links: ['ACME-33', 'ACME-13'],
    edges: [{ id: 'ACME-33', kind: 'tests' }, { id: 'ACME-13', kind: 'tests' }],
  }),
  'ACME-3': item('ACME-3', 'Story', 'Search suggests spelling fixes', 'To Do', {
    links: [],
    edges: [],
    extra: { [QA_FIELD]: 'Rowan QA' },
  }),
  'ACME-11': item('ACME-11', 'Test', 'Price range narrows the list', 'PASSED', { updatedAt: '2026-01-11T10:00:00.000Z' }),
  'ACME-12': item('ACME-12', 'Test', 'Price range keeps the sort', 'TODO', { updatedAt: '2026-01-12T10:00:00.000Z' }),
  'ACME-13': item('ACME-13', 'Test', 'Next page keeps filters', 'TODO', { updatedAt: '2026-01-13T10:00:00.000Z' }),
  'ACME-14': item('ACME-14', 'Test', 'Back returns to the list', 'FAILED', { updatedAt: '2026-01-13T11:00:00.000Z' }),
  'ACME-21': item('ACME-21', 'Bug', 'Search drops the price filter', 'Open', {
    priority: 'Major',
    iteration: 'Sprint 7',
    component: 'Search',
    updatedAt: '2026-01-14T10:35:00.000Z',
    createdAt: '2026-01-14T10:35:00.000Z',
  }),
  'ACME-31': item('ACME-31', 'Test Set', 'ATS: price range', 'Open'),
  'ACME-33': item('ACME-33', 'Test Plan', 'RTP: sample regression', 'Open'),
  'ACME-41': item('ACME-41', 'Test Execution', 'ATR: price range', 'Open'),
  /** A sprint bug row in a status no bucket lists, and one whose type is not a bug at all. */
  'ACME-7022': item('ACME-7022', 'Bug', 'Old sprint bug', 'Open', { createdAt: '2026-01-15T09:00:00.000Z' }),
  'ACME-7023': item('ACME-7023', 'Bug', 'Triage bug', 'Triage'),
  'ACME-7024': item('ACME-7024', 'Bug', 'Offset clock bug', 'Open', { createdAt: '2026-01-16T01:30:00.000Z', updatedAt: '2026-01-16T01:40:00.000Z' }),
};

/** The Test Set and Test Plan memberships the adapter answers per container. */
const MEMBERS: Record<string, string[]> = { 'ACME-31': ['ACME-11', 'ACME-12'], 'ACME-33': ['ACME-14'] };

/** The outcomes each modality reports, keyed by test; `at` is what the board shows when it has one. */
const NATIVE_OUTCOMES: Record<string, TrackerOutcome> = {
  'ACME-11': { status: 'passed', at: null },
  'ACME-12': { status: 'failed', at: null },
  'ACME-13': { status: null, at: null },
};

const XRAY_OUTCOMES: Record<string, TrackerOutcome> = {
  'ACME-11': { status: 'PASSED', at: '2026-01-12T10:00:00Z' },
  'ACME-12': { status: 'TODO', at: null },
  'ACME-13': { status: 'TODO', at: null },
  'ACME-14': { status: 'FAILED', at: '2026-01-14T09:00:00Z' },
};

interface FakeOptions {
  /** The sprint query answers these rows; defaults to the two tickets. */
  sprint?: string[]
  /** The sprint's own bug rows (`board.bug_jql`). */
  sprintBugs?: string[]
  /** The outcomes this tracker reports; a status here is returned raw, so an unmapped one is visible. */
  outcomes?: Record<string, TrackerOutcome>
  /** The key semantics: the answer to `queryItems` for the sprint query. */
  keys?: string[]
}

/** The fake: a seeded port, one call log, and the memberships the adapter's `listCases` answers. */
function fakePort(options: FakeOptions = {}): TrackerPort & { calls: string[] } {
  const calls: string[] = [];
  const outcomes = options.outcomes ?? NATIVE_OUTCOMES;
  const sprint = options.sprint ?? ['ACME-1', 'ACME-2'];
  const sprintBugs = options.sprintBugs ?? ['ACME-21', 'ACME-7022', 'ACME-7023', 'ACME-7024'];
  const known = (id: string): TrackerItem | null => ITEMS[id] ?? null;
  const rows = (ids: string[]): TrackerItem[] => ids.map(known).filter((one): one is TrackerItem => one !== null);
  return {
    calls,
    name: 'fake-jira',
    async health() { return { ok: true, project: 'ACME', detail: 'fake' }; },
    async readItems(ids) {
      calls.push(`readItems ${ids.join(',')}`);
      return rows([...ids]);
    },
    async queryItems(query) {
      calls.push(`queryItems ${query}`);
      if (query === BUG_JQL) { return rows(sprintBugs); }
      return rows(options.keys ?? sprint);
    },
    async searchItems() { return []; },
    async statesOf() { return ['Open']; },
    async listCases(ref) {
      const container = (ref.suiteId ?? ref.planId ?? '').trim();
      calls.push(`listCases ${container}`);
      return rows(MEMBERS[container] ?? []).map(one => ({ ...one, steps: null, testPlanId: ref.planId ?? null, requirement: null }));
    },
    async readCase() { return null; },
    async createCase() { throw new Error('not used'); },
    async updateCaseSteps() { throw new Error('not used'); },
    async comment() { throw new Error('not used'); },
    async attach() { throw new Error('not used'); },
    async link() { throw new Error('not used'); },
    async writeState() { throw new Error('not used'); },
    async outcomesOf(tests, scope) {
      calls.push(`outcomesOf ${tests.join(',')}${scope?.within === undefined ? '' : ` within ${scope.within.join(',')}`}`);
      return Object.fromEntries(tests.map(id => [id, outcomes[id] ?? { status: null, at: null }]));
    },
  };
}

const outcomes = (tests: Array<{ id: string, status: string, rawStatus: string | null }>): string[][] => tests.map(t => [t.id, t.status, String(t.rawStatus)]);

describe('status slug lookup', () => {
  test('a display name resolves to the slug of the issue\'s own work type', () => {
    expect(statusSlug(catalogs.workflows, 'ACME-1', 'Story', 'In Test')).toBe('in_test');
    expect(statusSlug(catalogs.workflows, 'ACME-1', 'Story', 'qa approved')).toBe('qa_approved');
    expect(statusSlug(catalogs.workflows, 'ACME-9', 'Tech Story', 'Completed')).toBe('completed');
  });

  test('a name the catalog does not know fails loud', () => {
    expect(() => statusSlug(catalogs.workflows, 'ACME-1', 'Story', 'In UAT')).toThrow(CatalogStatusError);
  });

  test('a status another work type declares is never borrowed (a stale mirror fails, it does not miscount)', () => {
    expect(() => statusSlug(catalogs.workflows, 'ACME-1', 'Story', 'Closed')).toThrow(/status "Closed" is not a status of work type "Story"/);
    expect(() => statusSlug(catalogs.workflows, 'ACME-1', 'Epic', 'Open')).toThrow(CatalogStatusError);
  });
});

describe('the coverage cascade (traceability-linking §3)', () => {
  test('ATS members count, a Test Set the board does not link does not, direct links are the last rung', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW });
    // ACME-11 is reachable ONLY through the ATS ACME-31; ACME-12 through it too, counted once.
    expect(snapshot.tickets['ACME-1'].tests.map(t => t.id)).toEqual(['ACME-11', 'ACME-12']);
    expect(port.calls).toContain('listCases ACME-31');
  });

  test('a Story covered only through its ATS still counts its tests', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1'] });
    expect(snapshot.searched.tests).toBe(2);
    expect(outcomes(snapshot.tickets['ACME-1'].tests)).toEqual([['ACME-11', 'PASSED', 'passed'], ['ACME-12', 'FAILED', 'failed']]);
  });
});

describe('jira-native source', () => {
  test('tickets, tests from the test_status outcome, linked bugs, distinct denominators', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW });
    expect(snapshot.source).toBe('jira-native');
    expect(snapshot.searched).toEqual({ tickets: 2, tests: 3, bugs: 1 });
    expect(snapshot.tickets['ACME-1']).toMatchObject({
      title: 'Search filters by price range',
      status: 'In Test',
      statusKey: 'in_test',
      bucket: 'in_test',
      priority: 'High',
      sprint: 'Sprint 7',
      module: 'Search',
      developer: 'Avery Dev',
      qaOwner: 'Rowan QA',
      link: 'https://company.atlassian.net/browse/ACME-1',
      bugs: ['ACME-21'],
    });
    // No Test Plan rung in this modality: ACME-14 is not reached.
    expect(snapshot.tickets['ACME-2'].tests).toEqual([{ id: 'ACME-13', name: 'Next page keeps filters', status: 'NOT RUN', rawStatus: null, updatedAt: '2026-01-13T10:00:00.000Z' }]);
    expect(snapshot.tickets['ACME-2']).toMatchObject({ bucket: 'tested', module: null, developer: null, qaOwner: null });
    expect(snapshot.bugs['ACME-21']).toMatchObject({ bucket: 'open', statusKey: 'open', tickets: ['ACME-1'], createdAt: '2026-01-14T10:35:00.000Z' });
    // The plan rung is never walked on this modality.
    expect(port.calls.includes('listCases ACME-33')).toBe(false);
  });

  test('a workflow status no bucket lists fails the snapshot', async () => {
    const partial = config('acli', { tickets: { not_ready: ['to_do'], in_test: [], tested: ['qa_approved'], blocked: [], dropped: [] } });
    expect(await rejection(createJiraNativeSource(partial, fakePort()).snapshot({ now: NOW }))).toThrow(UnknownStatusError);
  });

  test('an outcome status the config does not list fails the snapshot, never counted', async () => {
    const port = fakePort({ outcomes: { 'ACME-11': { status: 'RETEST', at: null } } });
    expect(await rejection(createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1'] }))).toThrow(/ACME-11: status "RETEST" is in no bucket of board\.statuses\.tests/);
  });

  test('keys narrow the query and discover lists sprint rows the board does not track', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1', 'ACME-2'], discover: true });
    expect(port.calls).toContain('readItems ACME-1,ACME-2');
    expect(port.calls).toContain(`queryItems ${SPRINT_JQL}`);
    const { bugs: _bugs, unclassifiedBugs: _unclassified, ...discover } = snapshot.discover!;
    expect(discover).toEqual({ at: NOW.toISOString(), sprintRows: 2, untracked: [] });
  });

  test('discover reads the sprint\'s own bug rows; a row in an unmapped status is named, never counted', async () => {
    const port = fakePort({ sprint: ['ACME-3'], keys: ['ACME-1', 'ACME-2'] });
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1', 'ACME-2'], discover: true });
    expect(port.calls).toContain(`queryItems ${BUG_JQL}`);
    expect(snapshot.discover?.bugs?.map(b => `${b.id}:${b.bucket}`)).toEqual(['ACME-21:open', 'ACME-7022:open', 'ACME-7024:open']);
    expect(snapshot.discover?.bugs?.find(b => b.id === 'ACME-21')?.tickets).toEqual(snapshot.bugs['ACME-21'].tickets);
    expect(snapshot.discover?.unclassifiedBugs).toMatchObject([{ id: 'ACME-7023', status: 'Triage' }]);
    expect(snapshot.discover?.unclassifiedBugs?.[0].reason).toContain('Triage');
  });

  test('board.bug_jql overrides the derived query; a non-bug row it returns is named, never a bug', async () => {
    const own = 'project = ACME AND sprint = 7 AND type = Bug';
    const port = fakePort();
    const snapshot = await createJiraNativeSource({ ...config('acli'), bugJql: own }, port).snapshot({ now: NOW, keys: ['ACME-1', 'ACME-2'], discover: true });
    expect(port.calls).toContain(`queryItems ${own}`);
    expect(port.calls).not.toContain(`queryItems ${BUG_JQL}`);
    // The fake answers the same rows for any sprint query, and a Story among them is named.
    expect(snapshot.discover?.unclassifiedBugs?.[0].reason).toContain('is not a bug work type');
  });

  test('bug ids the board links are read with the linked ones; one Jira does not return is named and counted', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1', 'ACME-2'], bugKeys: ['acme-7099', 'ACME-21'] });
    expect(snapshot.bugs['ACME-21']).toMatchObject({ bucket: 'open' });
    expect(snapshot.missing).toEqual({ bugs: ['ACME-7099'] });
    expect(snapshot.searched.bugs).toBe(2);
    expect(port.calls).toContain('readItems ACME-21,ACME-7099');
  });

  test('an untracked sprint row in a status the catalog does not know is listed unclassified, not fatal', async () => {
    const port = fakePort({ sprint: ['ACME-3'] });
    const unknown = { ...ITEMS['ACME-3'], state: 'Parked' };
    const parked: TrackerPort & { calls: string[] } = {
      ...port,
      readItems: async ids => (ids.includes('ACME-3') ? [unknown] : port.readItems(ids)),
      queryItems: async () => [unknown],
    };
    const snapshot = await createJiraNativeSource(config('acli'), parked).snapshot({ now: NOW, keys: ['ACME-1', 'ACME-2'], discover: true });
    expect(snapshot.discover?.untracked).toMatchObject([{ id: 'ACME-3', status: 'Parked', bucket: null }]);
    expect(snapshot.discover?.untracked[0].unclassified).toContain('Parked');
  });

  test('an empty sprint is all zeros, never an error', async () => {
    const port = fakePort({ sprint: [] });
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW });
    expect(snapshot.searched).toEqual({ tickets: 0, tests: 0, bugs: 0 });
    expect(snapshot.tickets).toEqual({});
  });

  test('a ticket key outside the pattern, or a non-ticket issue type in the query, fails and says to narrow board.jql', async () => {
    const foreign: TrackerPort = { ...fakePort(), queryItems: async () => [item('OPS-1', 'Story', 'Other project', 'To Do')] };
    expect(await rejection(createJiraNativeSource(config('acli'), foreign).snapshot({ now: NOW }))).toThrow(/OPS-1: does not match board\.ticket_key_pattern/);
    const bug: TrackerPort = { ...fakePort(), queryItems: async () => [item('ACME-1', 'Bug', 'It is a bug', 'Open')] };
    expect(await rejection(createJiraNativeSource(config('acli'), bug).snapshot({ now: NOW }))).toThrow(/issue type "Bug" is not a ticket work type .*narrow board\.jql/);
  });

  test('the outcome timestamp is what the root says, and the item change date is the fallback', async () => {
    const port = fakePort();
    const snapshot = await createJiraNativeSource(config('acli'), port).snapshot({ now: NOW, keys: ['ACME-1'] });
    // Native records no instant with the field, so the board shows the issue's own change date.
    expect(snapshot.tickets['ACME-1'].tests.map(one => one.updatedAt)).toEqual(['2026-01-11T10:00:00.000Z', '2026-01-12T10:00:00.000Z']);
  });
});

describe('jira-xray source', () => {
  test('runs are scoped to the ticket\'s own executions and the newest execution wins', async () => {
    const port = fakePort({ outcomes: XRAY_OUTCOMES });
    const snapshot = await createJiraXraySource(config('bun xray'), port).snapshot({ now: NOW });
    expect(snapshot.source).toBe('jira-xray');
    expect(snapshot.searched).toEqual({ tickets: 2, tests: 4, bugs: 1 });
    expect(outcomes(snapshot.tickets['ACME-1'].tests)).toEqual([['ACME-11', 'PASSED', 'PASSED'], ['ACME-12', 'NOT RUN', 'TODO']]);
    // ACME-14 comes from the Test Plan's membership; ACME-13 is re-planned (TODO, never started).
    expect(outcomes(snapshot.tickets['ACME-2'].tests)).toEqual([['ACME-14', 'FAILED', 'FAILED'], ['ACME-13', 'NOT RUN', 'TODO']]);
    expect(port.calls).toContain('listCases ACME-33');
  });

  test('the run instant is the test\'s updatedAt, and the case\'s own date is the fallback', async () => {
    const port = fakePort({ outcomes: XRAY_OUTCOMES });
    const snapshot = await createJiraXraySource(config('bun xray'), port).snapshot({ now: NOW, keys: ['ACME-1'] });
    expect(snapshot.tickets['ACME-1'].tests.map(one => [one.id, one.updatedAt])).toEqual([
      ['ACME-11', '2026-01-12T10:00:00Z'],
      ['ACME-12', '2026-01-12T10:00:00.000Z'],
    ]);
  });

  test('board-linked bug ids go through the same read (missing ones named, counted)', async () => {
    const port = fakePort({ outcomes: XRAY_OUTCOMES });
    const snapshot = await createJiraXraySource(config('bun xray'), port).snapshot({ now: NOW, bugKeys: ['ACME-7098'] });
    expect(Object.keys(snapshot.bugs)).toEqual(['ACME-21']);
    expect(snapshot.missing).toEqual({ bugs: ['ACME-7098'] });
    expect(snapshot.searched.bugs).toBe(2);
  });

  test('a run status the config does not list (a custom Xray status) fails the snapshot', async () => {
    const port = fakePort({ outcomes: { 'ACME-11': { status: 'RETEST', at: null } } });
    expect(await rejection(createJiraXraySource(config('bun xray'), port).snapshot({ now: NOW, keys: ['ACME-1'] }))).toThrow(/ACME-11: status "RETEST" is in no bucket of board\.statuses\.tests/);
  });

  test('a tracker that reports no typed edges is refused by name, never read as zero tests', async () => {
    const stripped: TrackerPort = {
      ...fakePort({ outcomes: XRAY_OUTCOMES }),
      // The port requires `edges`, so the "tracker that reports none" case has to go through a
      // deliberate omission cast: the point of the test is that the board refuses by name.
      readItems: async keys => keys.map((id) => {
        const { edges: _omitted, ...rest } = ITEMS[id]!;
        return rest as unknown as TrackerItem;
      }),
    };
    expect(await rejection(createJiraXraySource(config('bun xray'), stripped).snapshot({ now: NOW, keys: ['ACME-1'] }))).toThrow(/reports no typed edges/);
  });
});
