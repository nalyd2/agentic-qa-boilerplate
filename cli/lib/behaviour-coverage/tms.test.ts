import type { SearchCriteria, TrackerCase, TrackerItem, TrackerPort } from '../tracker/port.ts';

import { describe, expect, test } from 'bun:test';

import { adfText, designStatusSlugs, htmlText, readTmsInventory } from './tms.ts';

/**
 * A fake tracker port: the same synthetic repository the old MCP fake answered, in the port's
 * own terms. The inventory never learns which tracker this is, which is the point of the unit.
 */
interface FakeItem {
  id: string
  type: string
  title: string
  state?: string
  tags?: string[]
  area?: string | null
  changed?: string | null
  description?: string | null
  links?: string[]
}

interface FakeTracker {
  port: TrackerPort
  calls: string[]
}

const item = (id: string, type: string, fields: Partial<FakeItem> = {}): FakeItem => ({
  id,
  type,
  title: `${type} ${id}`,
  state: 'Ready',
  ...fields,
});

function asPort(raw: FakeItem): TrackerItem {
  return {
    id: raw.id,
    type: raw.type,
    title: raw.title,
    state: raw.state ?? '',
    tags: raw.tags ?? [],
    areaPath: raw.area ?? null,
    description: raw.description ?? null,
    updatedAt: raw.changed ?? null,
    createdAt: null,
    priority: null,
    iteration: null,
    assignedTo: null,
    component: null,
    links: raw.links ?? [],
    edges: [],
    extra: {},
  };
}

const slug = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, '_');

/** The criteria one fake search sees, as one readable call string. */
const searchLabel = (criteria: SearchCriteria): string => `search:${Object.entries(criteria).map(([key, value]) => `${key}=${String(value)}`).join('&')}`;

function fakeTracker(items: FakeItem[], options: { planFails?: string, planMembers?: string[] } = {}): FakeTracker {
  const calls: string[] = [];
  const port: TrackerPort = {
    name: 'fake',
    health: async () => ({ ok: true, project: 'QA', detail: 'the fake tracker answers' }),
    readItems: async (ids) => {
      calls.push(`read:${ids.join(',')}`);
      return items.filter(one => ids.includes(one.id)).map(asPort);
    },
    queryItems: async (query) => {
      calls.push(`query:${query}`);
      return [];
    },
    searchItems: async (criteria) => {
      calls.push(searchLabel(criteria));
      const wanted = items.filter((one) => {
        if (criteria.type !== undefined && one.type !== criteria.type) { return false; }
        if (criteria.tag !== undefined && !(one.tags ?? []).map(slug).includes(slug(criteria.tag))) { return false; }
        if (criteria.text !== undefined && !one.title.toLowerCase().includes(criteria.text.toLowerCase())) { return false; }
        return true;
      });
      return (criteria.limit === undefined ? wanted : wanted.slice(0, criteria.limit)).map(asPort);
    },
    statesOf: async () => [],
    listCases: async (ref): Promise<TrackerCase[]> => {
      calls.push(`listCases:${ref.planId ?? ''}`);
      if (options.planFails !== undefined) { throw new Error(options.planFails); }
      const members = options.planMembers ?? [];
      return members.map(id => ({ ...asPort(items.find(one => one.id === id) ?? item(id, 'Test Case')), steps: null, testPlanId: ref.planId ?? null, requirement: null }));
    },
    readCase: async (id) => {
      const found = items.find(one => one.id === id);
      return found === undefined ? null : { ...asPort(found), steps: null, testPlanId: null, requirement: null };
    },
    createCase: async () => { throw new Error('the inventory never creates a case'); },
    updateCaseSteps: async () => { throw new Error('the inventory never writes steps'); },
    comment: async () => { throw new Error('the inventory never comments'); },
    attach: async () => { throw new Error('the inventory never attaches'); },
    link: async () => { throw new Error('the inventory never links'); },
    writeState: async () => { throw new Error('the inventory never writes a state'); },
  };
  return { port, calls };
}

describe('TMS inventory through the tracker port', () => {
  test('reads every Test Case with its state, coverables from its links, plan membership and anchors', async () => {
    const { port, calls } = fakeTracker([
      item('11', 'Test Case', { title: 'Test Case 11', state: 'Automated', tags: ['regression', 'smoke'], area: 'Proj\\QA\\Checkout', links: ['1', '2'] }),
      item('12', 'Test Case', { state: 'Ready', tags: [], links: ['2'] }),
      item('1', 'Story'),
      item('2', 'Test Suite'),
      item('51', 'Tech Story', { description: '<div>coverage-gap-id: e2e#feature-catalog/BR-003</div>', tags: ['coverage-gap'] }),
    ], { planMembers: ['11'] });

    const inv = await readTmsInventory({ tracker: port, testPlanId: '77' });
    expect(inv.tests.map(t => [t.key, t.status, t.coverables, t.in_regression, t.components])).toEqual([
      ['11', 'automated', ['1'], true, ['Checkout']],
      ['12', 'ready', [], false, []],
    ]);
    expect(inv.anchors).toEqual([{ key: '51', title: 'Tech Story 51', gap_ids: ['e2e#feature-catalog/BR-003'] }]);
    expect(inv.warnings).toEqual([]);
    // The Test Suite leg is not a coverable: work item type decides, not the link name.
    expect(inv.tests[0]!.coverables).not.toContain('2');
    expect(calls).toContain('search:type=Test Case');
    expect(calls).toContain('read:1,2');
    expect(calls.filter(call => call.startsWith('listCases'))).toEqual(['listCases:77']);
  });

  test('a plan that cannot be read leaves membership unknown, never outside regression', async () => {
    const { port } = fakeTracker([
      item('12', 'Test Case', { state: 'Ready', tags: [] }),
    ], { planFails: 'Test Plan 77 not found' });
    const inv = await readTmsInventory({ tracker: port, testPlanId: '77' });
    expect(inv.tests[0]!.in_regression).toBeNull();
    expect(inv.warnings[0]).toContain('Test Plan 77 membership not read');
  });

  test('a regression tag says yes without any plan, and no plan means tags only', async () => {
    const { port, calls } = fakeTracker([
      item('12', 'Test Case', { tags: ['Regression'] }),
      item('13', 'Test Case', { tags: ['smoke'] }),
    ]);
    const inv = await readTmsInventory({ tracker: port });
    expect(inv.tests.map(t => [t.key, t.in_regression])).toEqual([['12', true], ['13', false]]);
    expect(calls.some(call => call.startsWith('listCases'))).toBe(false);
  });

  test('a Test Case with no readable state is a warning, never a guessed slug', async () => {
    const { port } = fakeTracker([
      item('14', 'Test Case', { state: '' }),
    ]);
    const inv = await readTmsInventory({ tracker: port });
    expect(inv.tests[0]!.status).toBeNull();
    expect(inv.warnings[0]).toBe('14: state not read (no System.State in the response)');
  });

  test('a project with no Test Case reads an empty inventory, not a crash', async () => {
    const { port } = fakeTracker([]);
    const inv = await readTmsInventory({ tracker: port });
    expect(inv).toEqual({ tests: [], anchors: [], warnings: [] });
  });

  test('the design states are a caller-supplied set, slugged on read', () => {
    expect([...designStatusSlugs()]).toEqual(['new', 'design']);
    expect([...designStatusSlugs(['In Design', 'Draft'])]).toEqual(['in_design', 'draft']);
    expect(designStatusSlugs([]).size).toBe(0);
  });

  test('HTML descriptions flatten to text for the gap-id lines', () => {
    expect(htmlText('<div>a<br/>b</div>')).toBe('a b');
    expect(htmlText('plain')).toBe('plain');
    expect(htmlText(null)).toBe('');
    expect(adfText('<p>x</p>')).toBe('x');
  });
});
