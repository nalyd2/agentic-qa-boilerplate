/**
 * @fileoverview The `azure-devops` source of the sprint board: the sprint, read through the
 * tracker port (`cli/lib/tracker/azure-devops.ts`), mapped onto the board's own shape.
 *
 * NOTHING HERE REACHES THE TRACKER. The reads are the port's members — `queryItems` for the
 * sprint query, `readItems` for the ids, `listCases` for the plan repository, `outcomesOf` for a
 * Test Case's last result — and the adapter owns every MCP tool, its arguments and its session.
 * That is what fixes the production defect this file used to carry: it asked
 * `wit_work_item get_batch` for relations, and the pinned server applies `expand` to `get` only,
 * so the sprint came back with zero links. The adapter reads links with one expanded `get` per
 * item, and this file never names a tool.
 *
 * The mapping is the board's, and it is Azure DevOps's own vocabulary made explicit:
 *
 *   a ticket          a work item of `board.wiql`; its status is the work item State, bucketed
 *                     by `board.statuses` through `statusKey` (the state name itself)
 *   its tests         the coverage cascade of `agentic-qa-core/references/traceability-linking.md`
 *                     §3, deduped: the Test Cases it is `tested by`, then the cases of the Test
 *                     Plan suites that are requirement-based on it
 *   a test's outcome  the adapter's last result comment (`test:sync`), never a Test Run: the
 *                     server has no tool that records one
 *   a bug             the work items a ticket reaches by `related` / `child` whose type is a bug
 *                     work type, plus the ids the board links (`bugKeys`)
 *   --discover        the sprint rows the board does not track, and the sprint's own bug rows
 *
 * The display columns are the port's: `priority`, the leaf of `iteration` (the sprint), the leaf
 * of `areaPath` (the module), `assignedTo` (the developer) and `extra[board.qa_owner_field]` (the
 * QA owner). A source that reads any of them from somewhere else would be a second reader of the
 * same work item, which is the defect this file exists to not have.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { AdoSession } from '../tracker/azure-devops.ts';
import type { TrackerItem, TrackerOutcome, TrackerPort } from '../tracker/port.ts';
import type { BoardConfig } from './config.ts';
import type { Bug, SnapshotOptions, Source, SourceSnapshot, TestCase, Ticket, UnclassifiedBugRow, UntrackedRow } from './types.ts';

import { createAzureDevOpsTracker, withAdo } from '../tracker/azure-devops.ts';
import { TrackerError } from '../tracker/port.ts';
import { BUG_WORK_TYPES } from './config.ts';
import { classifyBug, classifyTest, classifyTicket } from './status-map.ts';

export interface AdoSourceOptions {
  /** A tracker to read through as is (a fake in a test; a caller that already owns the session). */
  tracker?: TrackerPort
  /** The MCP caller the ADO adapter reads through (a test's replay, `scripts/board-check.ts`). */
  call?: AdoToolCaller
  /** Opens the MCP session per snapshot; defaults to `connectAdoMcp`. */
  connect?: () => Promise<AdoSession>
}

/** The edges a ticket reaches its bugs through, in the port's own vocabulary. */
const BUG_EDGES = new Set(['related', 'child']);

const bugTypeNames: ReadonlySet<string> = new Set(BUG_WORK_TYPES);

/** The last segment of a path field (`Project\Area\Checkout` -> `Checkout`); the project root alone names nothing. */
function lastSegment(value: string | null): string | null {
  if (value === null || !value.includes('\\')) { return null; }
  return value.split('\\').pop() || null;
}

/**
 * The typed edges of one item, refused by name when the tracker reports none: a board that
 * cannot tell a coverage edge from a related one would count zero tests in silence.
 */
function edgesOf(tracker: TrackerPort, item: TrackerItem): Array<{ id: string, kind: string }> {
  if (item.edges === undefined) {
    throw new TrackerError('refused', `${item.id}: the ${tracker.name} tracker reports no typed edges, so the board cannot tell its Test Cases from its bugs; resolve a tracker that answers TrackerItem.edges`);
  }
  return item.edges;
}

/** The outcome read, refused by name when the tracker has none. */
function outcomesReader(tracker: TrackerPort): (tests: readonly string[]) => Promise<Record<string, TrackerOutcome>> {
  const read = tracker.outcomesOf;
  if (read === undefined) {
    throw new TrackerError('refused', `the ${tracker.name} tracker does not read a Test Case's outcome, so the board cannot tell a passed case from one nobody ran; resolve a tracker that answers TrackerPort.outcomesOf`);
  }
  return async tests => (tests.length === 0 ? {} : read.call(tracker, tests));
}

export function createAdoSource(config: BoardConfig, options: AdoSourceOptions = {}): Source {
  return {
    kind: 'azure-devops',
    snapshot: async (snapshotOptions = {}) => {
      if (options.tracker !== undefined) { return readSnapshot(config, options.tracker, snapshotOptions); }
      return withAdo({ call: options.call, connect: options.connect }, async (call) => {
        const tracker = createAzureDevOpsTracker({
          call,
          project: config.adoProject ?? '',
          testPlanId: config.testPlanId,
          extraFields: config.qaOwnerField === null ? [] : [config.qaOwnerField],
        });
        return readSnapshot(config, tracker, snapshotOptions);
      });
    },
  };
}

/**
 * The requirement-based suites of the plan repository: ticket id -> the Test Case ids of the
 * suites built on it. With no `AZURE_DEVOPS_TEST_PLAN_ID` the adapter reads every plan, and a
 * case whose suite names no requirement is left out — the same rows the old MCP walk read.
 */
async function casesByRequirement(tracker: TrackerPort, config: BoardConfig, tickets: ReadonlySet<string>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (const one of await tracker.listCases({ planId: config.testPlanId ?? '' })) {
    const requirement = one.requirement ?? null;
    if (requirement === null || !tickets.has(requirement)) { continue; }
    out.set(requirement, [...new Set([...(out.get(requirement) ?? []), one.id])]);
  }
  return out;
}

async function readSnapshot(config: BoardConfig, tracker: TrackerPort, options: SnapshotOptions): Promise<SourceSnapshot> {
  const project = config.adoProject;
  if (project === null) { throw new Error('AZURE_DEVOPS_PROJECT is not set: the azure-devops source needs the project name'); }
  if (config.wiql === null) { throw new Error('board.wiql is not set: the azure-devops source needs the sprint query'); }
  const now = options.now ?? new Date();
  const link = (id: string): string | null => (config.trackerHost ? `${config.trackerHost}/${encodeURIComponent(project)}/_workitems/edit/${id}` : null);
  const outcomesOf = outcomesReader(tracker);

  const common = (item: TrackerItem): Omit<Ticket, 'bucket' | 'tests' | 'bugs'> => ({
    id: item.id,
    title: item.title,
    status: item.state,
    statusKey: item.state,
    priority: item.priority ?? null,
    type: item.type === '' ? null : item.type,
    sprint: lastSegment(item.iteration ?? null),
    module: lastSegment(item.areaPath),
    developer: item.assignedTo ?? null,
    qaOwner: config.qaOwnerField === null ? null : item.extra?.[config.qaOwnerField] ?? null,
    updatedAt: item.updatedAt,
    link: link(item.id),
  });

  const keys = options.keys ? [...new Set(options.keys)] : null;
  const queryRows = keys && !options.discover ? null : await tracker.queryItems(config.wiql);
  const ids = keys ?? (queryRows ?? []).map(row => row.id);
  const found = ids.length === 0 ? [] : await tracker.readItems(ids);
  for (const item of found) {
    if (!config.ticketKeyPattern.test(item.id)) {
      throw new Error(`${item.id}: does not match board.ticket_key_pattern (${config.ticketKeyPattern.source}); narrow board.wiql or widen the pattern`);
    }
  }
  const ticketIds = new Set(found.map(item => item.id));

  // --- the coverage cascade: the tested-by edges, then the requirement-based suites
  const suiteCases = await casesByRequirement(tracker, config, ticketIds);
  const testsByTicket = new Map(found.map((item) => {
    const own = [
      ...edgesOf(tracker, item).filter(edge => edge.kind === 'tested-by').map(edge => edge.id),
      ...(suiteCases.get(item.id) ?? []),
    ];
    return [item.id, [...new Set(own)]];
  }));
  const testIds = [...new Set([...testsByTicket.values()].flat())];
  const testItems = new Map((testIds.length === 0 ? [] : await tracker.readItems(testIds)).map(item => [item.id, item]));
  const outcomes = await outcomesOf(testIds);
  const cases = new Map<string, TestCase>();
  for (const id of testIds) {
    const item = testItems.get(id);
    if (!item) { continue; }
    const outcome = outcomes[id] ?? { status: null, at: null };
    cases.set(id, {
      id,
      name: item.title,
      status: classifyTest(config.statusMap, id, outcome.status),
      rawStatus: outcome.status,
      updatedAt: outcome.at ?? item.updatedAt,
    });
  }

  // --- bugs: the work items a ticket links to that are bugs, plus the ones the board links
  const relatedByTicket = new Map(found.map(item => [
    item.id,
    edgesOf(tracker, item).filter(edge => BUG_EDGES.has(edge.kind)).map(edge => edge.id),
  ]));
  const askedBugs = [...new Set(options.bugKeys ?? [])];
  const candidateIds = [...new Set([...relatedByTicket.values(), askedBugs].flat())];
  const candidates = new Map((candidateIds.length === 0 ? [] : await tracker.readItems(candidateIds)).map(item => [item.id, item]));
  const isBug = (id: string): boolean => bugTypeNames.has(candidates.get(id)?.type ?? '');
  const linkedBugs = new Map<string, string[]>();
  for (const [ticket, related] of relatedByTicket) {
    for (const id of related.filter(isBug)) { linkedBugs.set(id, [...(linkedBugs.get(id) ?? []), ticket]); }
  }
  const bugIds = [...new Set([...linkedBugs.keys(), ...askedBugs])];

  const tickets: Record<string, Ticket> = {};
  for (const item of found) {
    const row = common(item);
    tickets[row.id] = {
      ...row,
      bucket: classifyTicket(config.statusMap, row.id, row.statusKey),
      tests: (testsByTicket.get(row.id) ?? []).map(id => cases.get(id)).filter((one): one is TestCase => one !== undefined),
      bugs: (relatedByTicket.get(row.id) ?? []).filter(isBug),
    };
  }

  const bugs: Record<string, Bug> = {};
  for (const id of bugIds) {
    const item = candidates.get(id);
    if (!item) { continue; }
    const row = common(item);
    bugs[id] = {
      ...row,
      bucket: classifyBug(config.statusMap, id, row.statusKey),
      createdAt: item.createdAt ?? null,
      tickets: linkedBugs.get(id) ?? [],
    };
  }

  const snapshotRow: SourceSnapshot = {
    source: 'azure-devops',
    syncedAt: now.toISOString(),
    searched: { tickets: found.length, tests: new Set(testIds).size, bugs: bugIds.length },
    tickets,
    bugs,
  };
  if (options.bugKeys) { snapshotRow.missing = { bugs: bugIds.filter(id => !(id in bugs)) }; }

  if (options.discover) {
    const rowIds = (queryRows ?? []).map(row => row.id);
    const untrackedIds = rowIds.filter(id => !ticketIds.has(id));
    const rows = new Map((untrackedIds.length === 0 ? [] : await tracker.readItems(untrackedIds)).map(item => [item.id, item]));
    const untracked: UntrackedRow[] = [];
    for (const id of untrackedIds) {
      const item = rows.get(id);
      if (!item) { continue; }
      // A row the board does not track never fails the discover read: it is listed unclassified, named.
      try {
        const row = common(item);
        untracked.push({ id, title: row.title, status: row.status, statusKey: row.statusKey, bucket: classifyTicket(config.statusMap, id, row.statusKey), qaOwner: row.qaOwner });
      }
      catch (err) {
        untracked.push({ id, title: item.title, status: item.state, statusKey: '', bucket: null, unclassified: (err as Error).message, qaOwner: config.qaOwnerField === null ? null : item.extra?.[config.qaOwnerField] ?? null });
      }
    }
    snapshotRow.discover = { at: now.toISOString(), sprintRows: rowIds.length, untracked };

    // The Bugs view's second source: the sprint's own bug rows, one more query.
    if (config.bugWiql) {
      const sprintBugs: Bug[] = [];
      const unclassifiedBugs: UnclassifiedBugRow[] = [];
      for (const item of await tracker.queryItems(config.bugWiql)) {
        const type = item.type;
        const status = item.state;
        if (!bugTypeNames.has(type)) {
          unclassifiedBugs.push({ id: item.id, status, reason: `work item type "${type}" is not a bug work type (${[...bugTypeNames].join(', ')}); narrow board.bug_wiql` });
          continue;
        }
        // A bug row in a status no bucket lists is named, never counted as open.
        try {
          const row = common(item);
          sprintBugs.push({ ...row, bucket: classifyBug(config.statusMap, item.id, row.statusKey), createdAt: item.createdAt ?? null, tickets: linkedBugs.get(item.id) ?? [] });
        }
        catch (err) {
          unclassifiedBugs.push({ id: item.id, status, reason: (err as Error).message });
        }
      }
      snapshotRow.discover.bugs = sprintBugs;
      if (unclassifiedBugs.length > 0) { snapshotRow.discover.unclassifiedBugs = unclassifiedBugs; }
    }
  }
  return snapshotRow;
}
