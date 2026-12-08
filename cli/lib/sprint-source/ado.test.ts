import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { TrackerItem, TrackerPort } from '../tracker/port.ts';
import type { Source } from './types.ts';

import { describe, expect, test } from 'bun:test';

import { createAdoSource } from './ado.ts';
import { configFor, ENV, NOW, replay, SPRINT_WIQL } from './fixtures/replay.ts';
import { createSource } from './index.ts';
import { UnknownStatusError } from './status-map.ts';

const rejection = async (promise: Promise<unknown>): Promise<() => never> => {
  const reason = await promise.then(() => new Error('expected a rejection, the promise resolved'), (err: unknown) => err);
  return () => { throw reason; };
};

describe('azure-devops source: the sprint snapshot', () => {
  test('tickets, tests, bugs and the discover rows from the recorded MCP responses', async () => {
    const call = replay();
    const snapshot = await createAdoSource(configFor(), { call }).snapshot({ now: NOW, keys: ['101', '102'], discover: true, bugKeys: ['302'] });

    expect(snapshot.source).toBe('azure-devops');
    expect(snapshot.syncedAt).toBe('2026-01-14T16:00:00.000Z');
    expect(snapshot.searched).toEqual({ tickets: 2, tests: 3, bugs: 2 });

    expect(snapshot.tickets['101']).toEqual({
      id: '101',
      title: 'Checkout applies a discount code',
      status: 'Resolved',
      statusKey: 'Resolved',
      bucket: 'in_test',
      priority: '1',
      type: 'User Story',
      sprint: 'Sprint 7',
      module: 'Checkout',
      developer: 'Avery Dev',
      qaOwner: 'Rowan QA',
      updatedAt: '2026-01-14T10:00:00Z',
      link: 'https://dev.azure.com/acme-org/Acme%20Store/_workitems/edit/101',
      tests: [{ id: '201', name: 'Valid code lowers the total', status: 'PASSED', rawStatus: 'PASSED', updatedAt: '2026-01-12T10:00:00Z' }],
      bugs: ['301'],
    });
    expect(snapshot.tickets['102'].bucket).toBe('not_ready');
    expect(snapshot.tickets['102'].tests).toEqual([
      { id: '202', name: 'Cart survives sign-in', status: 'NOT RUN', rawStatus: null, updatedAt: '2026-01-11T08:00:00Z' },
      { id: '203', name: 'Guest cart merges on sign-in', status: 'FAILED', rawStatus: 'FAILED', updatedAt: '2026-01-12T11:00:00Z' },
    ]);

    expect(snapshot.bugs['301']).toMatchObject({ id: '301', bucket: 'open', tickets: ['101'], createdAt: '2026-01-05T09:00:00Z', priority: '1' });
    expect(snapshot.bugs['302']).toMatchObject({ id: '302', bucket: 'fixed', tickets: [] });
    expect(snapshot.missing).toEqual({ bugs: [] });

    expect(snapshot.discover?.sprintRows).toBe(3);
    expect(snapshot.discover?.untracked.map(u => [u.id, u.bucket, u.qaOwner, u.unclassified === undefined])).toEqual([['103', 'tested', 'Rowan QA', true]]);
    expect(snapshot.discover?.bugs?.map(b => [b.id, b.bucket])).toEqual([['301', 'open'], ['302', 'fixed']]);
  });

  test('a sprint row in a state no bucket lists is named unclassified, never failing the discover read', async () => {
    const call = replay({ wiqlRows: { workItems: [{ id: 101 }, { id: 102 }, { id: 103 }, { id: 104 }] } });
    const snapshot = await createAdoSource(configFor(), { call }).snapshot({ now: NOW, keys: ['101', '102'], discover: true });
    expect(snapshot.discover?.sprintRows).toBe(4);
    expect(snapshot.discover?.untracked.map(u => [u.id, u.bucket, u.qaOwner])).toEqual([['103', 'tested', 'Rowan QA'], ['104', null, 'Quinn QA']]);
    expect(snapshot.discover?.untracked[1].unclassified).toContain('104: status "Parked" is in no bucket of board.statuses.tickets');
  });

  test('without board.qa_owner_field the tracker names no QA owner', async () => {
    const snapshot = await createAdoSource(configFor({ qa_owner_field: null }), { call: replay() }).snapshot({ now: NOW, keys: ['101', '102'] });
    expect(snapshot.tickets['101'].qaOwner).toBeNull();
  });

  test('uses only real MCP tools, no REST: wit_query, wit_work_item and testplan, with the project on every call', async () => {
    const call = replay();
    const snapshot = await createAdoSource(configFor(), { call }).snapshot({ now: NOW, keys: ['101', '102'], discover: true, bugKeys: ['302'] });
    const parsed = call.calls.map(c => [c.slice(0, c.indexOf(' ')), JSON.parse(c.slice(c.indexOf(' ') + 1)) as Record<string, unknown>] as const);
    expect(new Set(parsed.map(([tool]) => tool))).toEqual(new Set(['wit_query', 'wit_work_item', 'testplan']));
    expect(parsed.every(([, args]) => args.project === 'Acme Store')).toBe(true);
    expect(parsed[0]).toEqual(['wit_query', { action: 'wiql', project: 'Acme Store', wiql: SPRINT_WIQL, top: 1000 }]);
    expect(call.calls).toContain('testplan {"action":"list_cases","project":"Acme Store","planId":77,"suiteId":5}');
    // Suite 6 is requirement-based on 999, a work item the board does not track: its case is read
    // and never counted.
    expect(call.calls).toContain('testplan {"action":"list_cases","project":"Acme Store","planId":77,"suiteId":6}');
    expect(JSON.stringify(snapshot.tickets)).not.toContain('"999"');
  });

  test('links come from an expanded get per item, never from get_batch plus expand (the pinned server drops it)', async () => {
    const call = replay();
    const snapshot = await createAdoSource(configFor(), { call }).snapshot({ now: NOW, keys: ['101', '102'] });

    const expanded = call.calls.filter(c => c.includes('"expand"'));
    expect(expanded.length).toBeGreaterThan(0);
    expect(expanded.filter(c => c.includes('get_batch'))).toEqual([]);
    const first = expanded.map(c => JSON.parse(c.slice(c.indexOf(' ') + 1)) as { action: string, id: number });
    expect(first.every(args => args.action === 'get')).toBe(true);
    expect(first.map(args => args.id)).toContain(101);
    expect(first.map(args => args.id)).toContain(102);

    // The links a batch read silently dropped in production are here.
    expect(snapshot.tickets['101'].tests.map(t => t.id)).toEqual(['201']);
    expect(snapshot.tickets['101'].bugs).toEqual(['301']);
  });

  test('reads through the tracker port: a fake port answers the whole snapshot and no caller is opened', async () => {
    let opened = 0;
    const item = (id: string, extra: Partial<TrackerItem> = {}): TrackerItem => ({
      id,
      type: 'User Story',
      title: `item ${id}`,
      state: 'Resolved',
      tags: [],
      areaPath: 'Acme Store\\Checkout',
      description: null,
      updatedAt: '2026-01-14T10:00:00Z',
      createdAt: null,
      priority: '1',
      iteration: 'Acme Store\\Sprint 7',
      assignedTo: 'Avery Dev',
      component: null,
      links: [],
      edges: [],
      extra: { 'Custom.QAOwner': 'Rowan QA' },
      ...extra,
    });
    const port: TrackerPort = {
      name: 'fake',
      health: async () => ({ ok: true, project: 'Acme Store', detail: 'fake' }),
      readItems: async ids => ids.map(id => (id === '101' ? item('101', { edges: [{ id: '201', kind: 'tested-by' }], links: ['201'] }) : item(id))),
      queryItems: async () => [item('101', { type: 'User Story', edges: [{ id: '201', kind: 'tested-by' }], links: ['201'] })],
      searchItems: async () => [],
      statesOf: async () => ['New'],
      listCases: async () => [],
      readCase: async () => null,
      createCase: async () => { throw new Error('not used'); },
      updateCaseSteps: async () => { throw new Error('not used'); },
      comment: async () => { throw new Error('not used'); },
      attach: async () => { throw new Error('not used'); },
      link: async () => { throw new Error('not used'); },
      writeState: async () => { throw new Error('not used'); },
      outcomesOf: async tests => Object.fromEntries(tests.map(id => [id, { status: 'PASSED', at: '2026-01-12T10:00:00Z' }])),
    };
    const source = createAdoSource(configFor(), { tracker: port, connect: async () => { opened += 1; throw new Error('the port already answered'); } });
    const snapshot = await source.snapshot({ now: NOW });
    expect(opened).toBe(0);
    expect(snapshot.tickets['101']).toMatchObject({ title: 'item 101', priority: '1', sprint: 'Sprint 7', module: 'Checkout', developer: 'Avery Dev', qaOwner: 'Rowan QA' });
    expect(snapshot.tickets['101'].tests).toEqual([{ id: '201', name: 'item 201', status: 'PASSED', rawStatus: 'PASSED', updatedAt: '2026-01-12T10:00:00Z' }]);
  });

  test('without keys the board query decides the tickets; a raw MCP result is accepted', async () => {
    const call = replay({ raw: true });
    const snapshot = await createAdoSource(configFor(), { call }).snapshot({ now: NOW });
    expect(Object.keys(snapshot.tickets)).toEqual(['101', '102', '103']);
    expect(snapshot.tickets['103'].tests).toEqual([]);
    expect(snapshot.discover).toBeUndefined();
    expect(snapshot.missing).toBeUndefined();
  });

  test('an unset test plan walks every plan', async () => {
    const call = replay();
    await createAdoSource(configFor({}, { ...ENV, AZURE_DEVOPS_TEST_PLAN_ID: undefined }), { call }).snapshot({ now: NOW, keys: ['101', '102'] });
    expect(call.calls).toContain('testplan {"action":"list_plans","project":"Acme Store"}');
  });

  test('a bug the board asked for that the tracker does not hold is named missing, still counted', async () => {
    const call = replay();
    const wrapped: AdoToolCaller = async (tool, args) => {
      if (tool === 'wit_work_item' && args.action === 'get' && args.id === 999) { throw new Error('TF401232: Work item 999 does not exist.'); }
      return call(tool, args);
    };
    const snapshot = await createAdoSource(configFor(), { call: wrapped }).snapshot({ now: NOW, keys: ['101', '102'], bugKeys: ['999'] });
    expect(snapshot.searched.bugs).toBe(2);
    expect(snapshot.missing).toEqual({ bugs: ['999'] });
    expect(Object.keys(snapshot.bugs)).toEqual(['301']);
  });

  test('an outcome the config does not list fails the snapshot, never counted', async () => {
    const call = replay({ comments: { 201: { comments: [{ id: 1, text: 'Outcome: FLAKY', createdDate: '2026-01-12T10:00:00Z' }] } } });
    const run = await rejection(createAdoSource(configFor(), { call }).snapshot({ now: NOW, keys: ['101', '102'] }));
    expect(run).toThrow(UnknownStatusError);
    expect(run).toThrow(/201: status "FLAKY" is in no bucket of board\.statuses\.tests/);
  });

  test('a work item state no bucket lists fails the snapshot, naming the item and the state', async () => {
    const config = configFor({ statuses: {
      tickets: { not_ready: ['New'], in_test: ['Resolved'], tested: ['Closed'], blocked: [], dropped: [] },
      bugs: { open: ['New', 'Active'], fixed: ['Resolved'], resolved: ['Closed'], discarded: [] },
    } });
    expect(await rejection(createAdoSource(config, { call: replay() }).snapshot({ now: NOW, keys: ['101', '102'] }))).toThrow(/102: status "Active" is in no bucket of board\.statuses\.tickets/);
  });

  test('an id that does not match board.ticket_key_pattern is refused', async () => {
    const config = configFor({ ticket_key_pattern: '^1\\d\\d$' });
    const call = replay({ wiqlRows: { workItems: [{ id: 101 }, { id: 5002 }] } });
    expect(await rejection(createAdoSource(config, { call }).snapshot({ now: NOW }))).toThrow();
  });

  test('a query as long as the cap is refused instead of reading a partial sprint', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ id: i + 1 }));
    const call = replay({ wiqlRows: { workItems: rows } });
    expect(await rejection(createAdoSource(configFor(), { call }).snapshot({ now: NOW }))).toThrow(/returned 1000 rows/);
  });

  test('no project or no query is a named error before any call', async () => {
    const call = replay();
    const noProject = { ...configFor(), adoProject: null };
    expect(await rejection(createAdoSource(noProject, { call }).snapshot())).toThrow('AZURE_DEVOPS_PROJECT is not set');
    const noQuery = { ...configFor(), wiql: null };
    expect(await rejection(createAdoSource(noQuery, { call }).snapshot())).toThrow('board.wiql is not set');
    expect(call.calls).toEqual([]);
  });

  test('createSource builds the azure-devops source and its session is closed after the read', async () => {
    let closed = 0;
    const call = replay();
    const source: Source = createSource(configFor(), { connect: async () => ({ call, close: async () => { closed += 1; } }) });
    expect(source.kind).toBe('azure-devops');
    await source.snapshot({ now: NOW, keys: ['101', '102'] });
    expect(closed).toBe(1);
    const failing = createSource(configFor(), { connect: async () => ({ call: async () => { throw new Error('boom'); }, close: async () => { closed += 1; } }) });
    expect(await rejection(failing.snapshot({ keys: ['101'] }))).toThrow('boom');
    expect(closed).toBe(2);
  });

  test('a session that cannot open stops the read with the reason', async () => {
    const source = createSource(configFor(), { connect: async () => { throw new Error('AZURE_DEVOPS_ORG is not set'); } });
    expect(await rejection(source.snapshot())).toThrow('AZURE_DEVOPS_ORG is not set');
  });
});
