/**
 * @fileoverview The contract every tracker adapter passes (the `tracker-port` feature).
 *
 * ONE suite, every implementation: `jira-xray`, `jira-native` and `azure-devops` each call
 * `trackerContractTests(name, make)` from their own test file, and a method that drifts away
 * from the port — a missing refusal, a read that silently returns nothing, a result written
 * twice — fails there instead of in a consumer five files away.
 *
 * The suite never knows a provider's ids, tool names or query syntax: the factory hands back
 * the seeded fixture the adapter's fake holds (`ContractFixture`), so the assertions are about
 * BEHAVIOUR (this call, this answer, this refusal by `code`). An adapter's own test pins the
 * tool and the arguments, next to this suite, because that is what is provider-specific.
 *
 * The one addition to the port shape a factory needs is the ability to build the same adapter
 * UNCONFIGURED (`{ project: '' }`): "the tracker is not set" is a refusal the contract has to
 * see, and no configured adapter can show it.
 */

import type { LinkKind, ResultDetail, ResultsPort, TrackerCase, TrackerErrorCode, TrackerPort } from './port.ts';

import { describe, expect, it } from 'bun:test';

import { TrackerError } from './port.ts';

export type TrackerSubject = TrackerPort & ResultsPort;

/**
 * The seeded ids a fake adapter exposes, so the assertions below stay provider-neutral.
 * Every id is a well-formed id OF THAT TRACKER; which shape that is, is the adapter's business.
 */
export interface ContractFixture {
  /** A Test Case the tracker holds, with steps. */
  case: string
  /** A second Test Case, in the same plan. */
  otherCase: string
  /** A work item that is NOT a Test Case: recording a result on it is refused. */
  nonCase: string
  /** A work item the port may comment on, link and move, and which a query returns. */
  item: string
  /** A well-formed id that names nothing. */
  missing: string
  /** An id of the wrong shape for this tracker. */
  malformed: string
  /** The Test Plan holding `case` and `otherCase`. */
  plan: string
  /** A suite of `plan`. */
  suite: string
  /** The tracker's name for `case`'s type (`Test Case`, `Test`). */
  caseType: string
  /** Text the seeded steps of `case` carry, so a read proves it normalizes them. */
  stepText: string
  /** A query in this tracker's own syntax that returns `item`. */
  query: string
  /** A tag `case` carries, whatever the tracker calls a tag (`labels`, `System.Tags`). */
  tag: string
  /** Text `case`'s title carries, for the free-text criterion. */
  text: string
  /** The iteration `case` belongs to, in this tracker's own shape (a path, a sprint name). */
  iteration: string
  /** The tracker's own name for the field the QA owner is stored in (an ADO reference, a Jira field id). */
  ownerField: string
  /** How this tracker spells the coverage edge it reports back (`tests`, `tested by`, a link name). */
  coverageKind: LinkKind
}

export interface ContractCase {
  port: TrackerSubject
  /** One `tool:action` string per call the adapter made, in order. */
  calls: string[]
  fixture: ContractFixture
}

export interface ContractOptions {
  /** Build the adapter with this project instead of its configured one; `''` = unconfigured. */
  project?: string
}

/** Builds the adapter under test over a seeded fake; a fresh one per assertion. */
export type ContractFactory = (options?: ContractOptions) => ContractCase;

const LINK_KINDS: readonly LinkKind[] = ['tests', 'tested-by', 'related', 'child', 'parent'];

/** Awaits a call that must refuse and returns the `TrackerError` it refused with. */
async function refusal(attempt: Promise<unknown>): Promise<TrackerError> {
  try {
    await attempt;
  }
  catch (error) {
    if (error instanceof TrackerError) { return error; }
    throw error;
  }
  throw new Error('the port was expected to refuse, but it resolved');
}

function expectRefusal(error: TrackerError, code: TrackerErrorCode, named: string): void {
  expect(error).toBeInstanceOf(TrackerError);
  expect(error.code).toBe(code);
  expect(error.message).toContain(named);
}

function resultOf(caseId: string, outcome: ResultDetail['outcome'] = 'PASSED'): ResultDetail {
  return {
    caseId,
    outcome,
    runId: 'contract-run-1',
    executedAt: '2024-05-01T10:00:00.000Z',
    durationMs: 900,
    reference: 'tests/contract.spec.ts:7 › runs',
    error: null,
  };
}

export function trackerContractTests(name: string, make: ContractFactory): void {
  describe(`${name} against the tracker port`, () => {
    it('names the source it implements', () => {
      const { port } = make();
      expect(typeof port.name).toBe('string');
      expect(port.name.length).toBeGreaterThan(0);
    });

    it('answers health() with the project it read, not with a guess', async () => {
      const { port, calls } = make();
      const health = await port.health();
      expect(health.ok).toBe(true);
      expect(health.project.length).toBeGreaterThan(0);
      expect(health.detail.length).toBeGreaterThan(0);
      expect(calls.length).toBeGreaterThan(0);
    });

    it('reports an unconfigured project as unhealthy without throwing and without a call', async () => {
      const { port, calls } = make({ project: '' });
      const health = await port.health();
      expect(health.ok).toBe(false);
      expect(health.detail.length).toBeGreaterThan(0);
      expect(calls).toEqual([]);
    });

    it('reads the items it is asked for, and nothing for an empty list', async () => {
      const { port, fixture } = make();
      expect(await port.readItems([])).toEqual([]);

      const items = await port.readItems([fixture.case, fixture.item]);
      expect(items.map(item => item.id).sort()).toEqual([fixture.case, fixture.item].sort());
      for (const item of items) {
        expect(item.type.length).toBeGreaterThan(0);
        expect(item.title.length).toBeGreaterThan(0);
        expect(typeof item.state).toBe('string');
        expect(Array.isArray(item.tags)).toBe(true);
      }
    });

    it('refuses a malformed id by name, before any call', async () => {
      const { port, calls, fixture } = make();
      expectRefusal(await refusal(port.readItems([fixture.malformed])), 'refused', fixture.malformed);
      expect(calls).toEqual([]);
    });

    it('queries through the tracker and folds the rows like a read', async () => {
      const { port, fixture } = make();
      const items = await port.queryItems(fixture.query);
      expect(items.map(item => item.id)).toContain(fixture.item);
      for (const item of items) {
        expect(item.type.length).toBeGreaterThan(0);
      }
    });

    it('searches by each criterion the port names, folding the rows like a read', async () => {
      const { port, fixture } = make();
      const searches: Array<[string, { type?: string, tag?: string, iteration?: string, text?: string }]> = [
        ['type', { type: fixture.caseType }],
        ['tag', { tag: fixture.tag }],
        ['iteration', { iteration: fixture.iteration }],
        ['text', { text: fixture.text }],
      ];
      for (const [label, criteria] of searches) {
        const items = await port.searchItems(criteria);
        const ids = items.map(item => item.id);
        if (!ids.includes(fixture.case)) {
          throw new Error(`the ${label} search did not return ${fixture.case}, it returned ${ids.length === 0 ? 'nothing' : ids.join(', ')}`);
        }
        for (const item of items) {
          expect(item.type.length).toBeGreaterThan(0);
          expect(Array.isArray(item.links)).toBe(true);
        }
      }
    });

    it('caps a search at the row limit the caller sets', async () => {
      const { port, fixture } = make();
      expect(await port.searchItems({ type: fixture.caseType, limit: 1 })).toHaveLength(1);
    });

    it('refuses an empty search instead of reading the whole tracker', async () => {
      const { port, calls } = make();
      expectRefusal(await refusal(port.searchItems({})), 'refused', 'criterion');
      expect(calls).toEqual([]);
    });

    it('exposes the ids an item is linked to, whatever the link type', async () => {
      const { port, fixture } = make();
      const [item] = await port.readItems([fixture.case]);
      expect(item.links).toContain(fixture.item);
    });

    it('types each edge it reports, so a coverage edge is told from a related one', async () => {
      const { port, fixture } = make();
      const [item] = await port.readItems([fixture.case]);
      expect(Array.isArray(item.edges)).toBe(true);
      expect(item.edges!.map(edge => edge.id)).toEqual(item.links.filter(id => item.edges!.some(edge => edge.id === id)));
      const coverage = item.edges!.find(edge => edge.id === fixture.item);
      expect(coverage).toBeDefined();
      expect(coverage!.kind).toBe(fixture.coverageKind);
      for (const edge of item.edges!) {
        expect(['tests', 'tested-by', 'related', 'child', 'parent']).toContain(edge.kind);
      }
    });

    it('reads the board\'s own columns: priority, iteration, assignee and the configured owner field', async () => {
      const { port, fixture } = make();
      const [item] = await port.readItems([fixture.item]);
      // Every one of these is answered — a value or an explicit null — never left out.
      for (const key of ['priority', 'iteration', 'assignedTo', 'component', 'edges', 'extra'] as const) {
        expect(Object.hasOwn(item, key)).toBe(true);
      }
      const [caseItem] = await port.readItems([fixture.case]);
      expect(caseItem.iteration).toBe(fixture.iteration);
      expect(typeof item.extra![fixture.ownerField]).toBe('string');
    });

    it('carries the coverable a suite is built on, when the tracker holds one', async () => {
      const { port, fixture } = make();
      const cases = await port.listCases({ planId: fixture.plan });
      // Every case answers the key; a tracker that links no coverable to a suite answers null
      // (the adapter's own test pins which one it is).
      expect(cases.every(one => 'requirement' in one)).toBe(true);
      expect(cases.map(one => one.requirement).filter(one => one !== null && one !== fixture.item)).toEqual([]);
    });

    it('reads the last result of each Test Case it is asked for', async () => {
      const { port, fixture } = make();
      const outcomes = await port.outcomesOf!([fixture.case]);
      expect(Object.keys(outcomes)).toEqual([fixture.case]);
      // The key is always answered; which value it carries is the tracker's (an adapter's own
      // test pins it), and `null` is the honest answer for a case nobody ran.
      expect(Object.hasOwn(outcomes[fixture.case], 'status')).toBe(true);
      expect(Object.hasOwn(outcomes[fixture.case], 'at')).toBe(true);
    });

    it('answers a Test Case with no result as no status, never as an error', async () => {
      const { port, fixture } = make();
      const outcomes = await port.outcomesOf!([fixture.otherCase]);
      expect(outcomes[fixture.otherCase]).toEqual({ status: null, at: null });
    });

    it('refuses an empty query instead of reading the whole tracker', async () => {
      const { port, calls } = make();
      expectRefusal(await refusal(port.queryItems('   ')), 'refused', 'query');
      expect(calls).toEqual([]);
    });

    it('lists the states of a work item type', async () => {
      const { port, fixture } = make();
      const states = await port.statesOf(fixture.caseType);
      expect(Array.isArray(states)).toBe(true);
      expect(states.length).toBeGreaterThan(0);
      expect(states.every(state => typeof state === 'string' && state.length > 0)).toBe(true);
    });

    it('lists the cases of a plan, membership without a body', async () => {
      const { port, fixture } = make();
      const cases = await port.listCases({ planId: fixture.plan });
      const ids = cases.map(one => one.id);
      expect(ids).toContain(fixture.case);
      expect(ids).toContain(fixture.otherCase);
      expect(cases.every(one => one.testPlanId === fixture.plan)).toBe(true);
    });

    it('lists the cases of one suite when a suite is named', async () => {
      const { port, fixture } = make();
      const cases = await port.listCases({ planId: fixture.plan, suiteId: fixture.suite });
      expect(cases.map(one => one.id)).toContain(fixture.case);
    });

    it('reads a case with its steps in the port\'s own plain form', async () => {
      const { port, fixture } = make();
      const found: TrackerCase | null = await port.readCase(fixture.case);
      expect(found).not.toBeNull();
      expect(found!.id).toBe(fixture.case);
      expect(found!.type).toBe(fixture.caseType);
      expect(found!.steps).toContain(fixture.stepText);
    });

    it('reads an absent case as null, never as an error', async () => {
      const { port, fixture } = make();
      expect(await port.readCase(fixture.missing)).toBeNull();
    });

    it('refuses a malformed case id by name', async () => {
      const { port, fixture } = make();
      expectRefusal(await refusal(port.readCase(fixture.malformed)), 'refused', fixture.malformed);
    });

    it('creates a case and reads it back', async () => {
      const { port, fixture } = make();
      const created = await port.createCase({ title: '13: TC9: created by the contract suite', steps: '1. Open the page|The page renders' });
      expect(created.id.length).toBeGreaterThan(0);
      expect(created.title).toBe('13: TC9: created by the contract suite');
      expect(created.type).toBe(fixture.caseType);

      const read = await port.readCase(created.id);
      expect(read).not.toBeNull();
      expect(read!.title).toBe(created.title);
    });

    it('writes steps and reads them back in the port\'s own plain form', async () => {
      const { port, fixture } = make();
      await port.updateCaseSteps(fixture.case, '1. Pay with the saved card|The order is confirmed\n2. Reload|The cart is empty');
      const read = await port.readCase(fixture.case);
      expect(read!.steps).toContain('Pay with the saved card');
      expect(read!.steps).toContain('The order is confirmed');
      expect(read!.steps).toContain('2. Reload');
    });

    it('comments on an item and attaches a file, returning its URL', async () => {
      const { port, fixture } = make();
      await port.comment(fixture.item, '## A comment\n\nWritten by the contract suite.');
      const url = await port.attach(fixture.item, { name: 'evidence.png', bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47]) });
      expect(typeof url).toBe('string');
      expect(url.length).toBeGreaterThan(0);
    });

    it('writes every link kind the port names', async () => {
      const { port, fixture } = make();
      for (const kind of LINK_KINDS) {
        await port.link(fixture.case, fixture.item, kind);
      }
    });

    it('moves an item to another state', async () => {
      const { port, fixture } = make();
      await port.writeState(fixture.item, 'Closed');
    });

    it('records a result once and skips the same run afterwards', async () => {
      const { port, fixture } = make();
      const first = await port.recordResult(resultOf(fixture.case));
      expect(first.written).toBe(true);
      expect(first.skipped).toBe(false);
      expect(first.reason).toBeNull();

      const second = await port.recordResult(resultOf(fixture.case));
      expect(second.written).toBe(false);
      expect(second.skipped).toBe(true);
      expect(second.reason).not.toBeNull();
      expect(second.reason!).toContain('contract-run-1');
    });

    it('keeps two runs of the same case apart', async () => {
      const { port, fixture } = make();
      await port.recordResult(resultOf(fixture.case));
      const other = await port.recordResult({ ...resultOf(fixture.case), runId: 'contract-run-2' });
      expect(other.written).toBe(true);
    });

    it('refuses a result on something that is not a Test Case, naming the id', async () => {
      const { port, fixture } = make();
      expectRefusal(await refusal(port.recordResult(resultOf(fixture.nonCase))), 'refused', fixture.nonCase);
    });

    it('refuses a malformed case id in a result, before any call', async () => {
      const { port, calls, fixture } = make();
      expectRefusal(await refusal(port.recordResult(resultOf(fixture.malformed))), 'refused', fixture.malformed);
      expect(calls).toEqual([]);
    });

    it('refuses a result without a run id: nothing idempotent can be written', async () => {
      const { port, fixture } = make();
      expectRefusal(await refusal(port.recordResult({ ...resultOf(fixture.case), runId: '  ' })), 'refused', fixture.case);
    });

    it('refuses every operation with one named code while the project is unset', async () => {
      const { port, calls, fixture } = make({ project: '' });
      const attempts: Array<[string, () => Promise<unknown>]> = [
        ['readItems', async () => port.readItems([fixture.case])],
        ['queryItems', async () => port.queryItems(fixture.query)],
        ['searchItems', async () => port.searchItems({ type: fixture.caseType })],
        ['statesOf', async () => port.statesOf(fixture.caseType)],
        ['listCases', async () => port.listCases({ planId: fixture.plan })],
        ['outcomesOf', async () => port.outcomesOf!([fixture.case])],
        ['readCase', async () => port.readCase(fixture.case)],
        ['createCase', async () => port.createCase({ title: 'unconfigured' })],
        ['updateCaseSteps', async () => port.updateCaseSteps(fixture.case, '1. a|b')],
        ['comment', async () => port.comment(fixture.item, 'unconfigured')],
        ['attach', async () => port.attach(fixture.item, { name: 'a.png', bytes: new Uint8Array([1]) })],
        ['link', async () => port.link(fixture.case, fixture.item, 'tests')],
        ['writeState', async () => port.writeState(fixture.item, 'Closed')],
        ['recordResult', async () => port.recordResult(resultOf(fixture.case))],
      ];

      for (const [label, attempt] of attempts) {
        const error = await refusal(attempt());
        expect(`${label}: ${error.code}`).toBe(`${label}: unconfigured`);
        expect(error.message.length).toBeGreaterThan(0);
      }
      expect(calls).toEqual([]);
    });
  });
}
