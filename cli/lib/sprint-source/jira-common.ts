/**
 * @fileoverview What the two Jira sources share: the sprint read, the status-slug lookup, the
 * coverage cascade, the ticket and bug rows — all of it over the tracker port.
 *
 * NOTHING HERE REACHES THE JIRA SITE. The reads are the port's members (`queryItems` for
 * `board.jql`, `readItems` for ids, `listCases` for a Test Set or Test Plan membership,
 * `outcomesOf` for a Test's last run) and `cli/lib/tracker/jira.ts` owns the JQL, the GraphQL and
 * the transport. The two modalities differ only in one rung of the cascade and in where an
 * outcome lives, and the adapter answers both — so the difference is a flag (`plans`) this file
 * receives from its own modality, never a provider branch on a consumer's side.
 *
 * Statuses are bucketed by the workflow SLUG of `.agents/jira-workflows.json`, never by the
 * display name: a status the issue's own work type does not declare throws `CatalogStatusError`
 * (the mirror is stale), a slug no bucket lists throws `UnknownStatusError` (the config is
 * incomplete). Neither is ever counted.
 *
 * A ticket's tests follow the resolution cascade of
 * `agentic-qa-core/references/traceability-linking.md` §3, every rung, deduped: the members of
 * each Test Set linked to it by the coverage edge (its ATS: the member TC carries a `TC -> ATS`
 * link in both modalities), then the members of each linked Test Plan (Xray membership,
 * jira-xray only), then Tests linked to it directly (the last rung).
 */

import type { TrackerItem, TrackerOutcome, TrackerPort } from '../tracker/port.ts';
import type { BoardConfig, WorkflowCatalog } from './config.ts';
import type { Bug, SnapshotOptions, Source, SourceKind, SourceSnapshot, TestCase, Ticket, UnclassifiedBugRow, UntrackedRow } from './types.ts';

import { TrackerError } from '../tracker/port.ts';
import { BUG_WORK_TYPES, issueTypeNames, TICKET_WORK_TYPES, WORKFLOWS_CATALOG } from './config.ts';
import { classifyBug, classifyTest, classifyTicket } from './status-map.ts';

export class CatalogStatusError extends Error {
  constructor(readonly item: string, readonly issueType: string, readonly statusName: string) {
    super(
      `${item}: status "${statusName}" is not a status of work type "${issueType}" in ${WORKFLOWS_CATALOG}. `
      + 'The mirror is stale or the issue type is not catalogued: run `bun run jira:sync-workflows`, then map the new slug in board.statuses.',
    );
    this.name = 'CatalogStatusError';
  }
}

// Moved to config.ts (the bug query is derived there); re-exported so the import path holds.
export { issueTypeNames };

/**
 * Status display name -> workflow slug, looked up in the issue's OWN work
 * type only. A status that work type does not declare, or an issue type the
 * catalog does not hold, fails loud: borrowing a same-named slug from another
 * work type is how a stale mirror would miscount in silence.
 */
export function statusSlug(catalog: WorkflowCatalog | null, item: string, issueType: string, statusName: string): string {
  for (const workType of Object.values(catalog ?? {})) {
    if (workType.jira_issue_type?.name !== issueType) { continue; }
    const own = Object.entries(workType.statuses ?? {}).filter(([, s]) => s.name?.toLowerCase() === statusName.toLowerCase()).map(([slug]) => slug);
    if (own.length === 1) { return own[0]; }
  }
  throw new CatalogStatusError(item, issueType, statusName);
}

/** The id of a field slug in `.agents/jira-fields.json`, when catalogued. */
export function fieldId(config: BoardConfig, slug: string): string | null {
  return config.catalogs.fields?.[slug]?.id ?? null;
}

/** The issue type names the cascade walks, from the catalog with stock fallbacks. */
export function coverageTypes(config: BoardConfig): { tests: Set<string>, sets: Set<string>, plans: Set<string>, executions: Set<string> } {
  const catalog = config.catalogs.workflows;
  return {
    tests: issueTypeNames(catalog, ['test_case'], ['Test']),
    sets: issueTypeNames(catalog, ['test_set'], ['Test Set']),
    plans: issueTypeNames(catalog, ['test_plan'], ['Test Plan']),
    executions: issueTypeNames(catalog, ['test_execution', 're_test_execution'], ['Test Execution']),
  };
}

/** The typed edges of one item, refused by name when the tracker reports none. */
function edgesOf(tracker: TrackerPort, item: TrackerItem): Array<{ id: string, kind: string }> {
  if (item.edges === undefined) {
    throw new TrackerError('refused', `${item.id}: the ${tracker.name} tracker reports no typed edges, so the board cannot tell its coverage from its bug links; resolve a tracker that answers TrackerItem.edges`);
  }
  return item.edges;
}

/** The outcome read, refused by name when the tracker has none. */
function outcomesReader(tracker: TrackerPort): (tests: readonly string[], within: readonly string[]) => Promise<Record<string, TrackerOutcome>> {
  const read = tracker.outcomesOf;
  if (read === undefined) {
    throw new TrackerError('refused', `the ${tracker.name} tracker does not read a Test's outcome, so the board cannot tell a passed test from one nobody ran; resolve a tracker that answers TrackerPort.outcomesOf`);
  }
  return async (tests, within) => (tests.length === 0 ? {} : read.call(tracker, tests, within.length === 0 ? undefined : { within }));
}

export interface JiraSourceParts {
  kind: Exclude<SourceKind, 'none'>
  config: BoardConfig
  /** The adapter this board reads through (`createJiraTracker`), injected so a test needs no site. */
  tracker: TrackerPort
  /**
   * Whether a linked Test Plan is a rung of the cascade. It is on `jira-xray` (Xray holds the
   * plan's membership) and not on `jira-native`, where a Plan's tests ARE its links — reading the
   * plan there would count a test the ticket does not cover through its own ATS.
   */
  plans: boolean
}

export function createJiraSource(parts: JiraSourceParts): Source {
  const { kind, config, tracker, plans } = parts;
  const catalog = config.catalogs.workflows;
  const ticketTypeNames = issueTypeNames(catalog, TICKET_WORK_TYPES, ['Story']);
  const bugTypeNames = issueTypeNames(catalog, BUG_WORK_TYPES, ['Bug']);
  const types = coverageTypes(config);
  const qaField = fieldId(config, 'qa_assignee');
  const link = (key: string): string | null => (config.jiraHost ? `${config.jiraHost}/browse/${key}` : null);

  const common = (item: TrackerItem): Omit<Ticket, 'bucket' | 'tests' | 'bugs'> => ({
    id: item.id,
    title: item.title,
    status: item.state,
    statusKey: statusSlug(catalog, item.id, item.type, item.state),
    priority: item.priority ?? null,
    type: item.type === '' ? null : item.type,
    sprint: item.iteration ?? null,
    module: item.component ?? null,
    developer: item.assignedTo ?? null,
    qaOwner: qaField === null ? null : item.extra?.[qaField] ?? null,
    updatedAt: item.updatedAt,
    link: link(item.id),
  });

  return {
    kind,
    async snapshot(options: SnapshotOptions = {}): Promise<SourceSnapshot> {
      const now = options.now ?? new Date();
      const outcomesOf = outcomesReader(tracker);
      const keys = options.keys ? [...options.keys] : null;
      const issues = keys
        ? await tracker.readItems(keys)
        : await tracker.queryItems(config.jql as string);

      for (const issue of issues) {
        if (!config.ticketKeyPattern.test(issue.id)) {
          throw new Error(`${issue.id}: does not match board.ticket_key_pattern (${config.ticketKeyPattern.source}); narrow board.jql or widen the pattern`);
        }
        if (!ticketTypeNames.has(issue.type)) {
          throw new Error(`${issue.id}: issue type "${issue.type}" is not a ticket work type (${[...ticketTypeNames].join(', ')}); narrow board.jql to tickets`);
        }
      }

      // One read classifies every linked issue: the cascade picks its rungs by ISSUE TYPE, so no
      // link name and no provider rule reaches the mapping.
      const linkedIds = [...new Set(issues.flatMap(issue => edgesOf(tracker, issue).map(edge => edge.id)))];
      const linked = new Map((linkedIds.length === 0 ? [] : await tracker.readItems(linkedIds)).map(item => [item.id, item]));
      const typeOf = (id: string): string => linked.get(id)?.type ?? '';
      const coverageOf = (issue: TrackerItem): string[] => edgesOf(tracker, issue)
        .filter(edge => edge.kind === 'tests' || edge.kind === 'tested-by')
        .map(edge => edge.id);

      // --- the coverage cascade, rung by rung
      const setsByTicket = new Map(issues.map(issue => [issue.id, coverageOf(issue).filter(id => types.sets.has(typeOf(id)))]));
      const plansByTicket = new Map(issues.map(issue => [issue.id, plans ? coverageOf(issue).filter(id => types.plans.has(typeOf(id))) : []]));
      const setMembers = new Map<string, string[]>();
      for (const setKey of [...new Set([...setsByTicket.values()].flat())]) {
        setMembers.set(setKey, (await tracker.listCases({ suiteId: setKey })).map(one => one.id));
      }
      const planMembers = new Map<string, string[]>();
      for (const planKey of [...new Set([...plansByTicket.values()].flat())]) {
        planMembers.set(planKey, (await tracker.listCases({ planId: planKey })).map(one => one.id));
      }

      const requests = issues.map((issue) => {
        const tests = new Map<string, string>();
        for (const set of setsByTicket.get(issue.id) ?? []) { for (const id of setMembers.get(set) ?? []) { tests.set(id, id); } }
        for (const plan of plansByTicket.get(issue.id) ?? []) { for (const id of planMembers.get(plan) ?? []) { tests.set(id, id); } }
        for (const id of coverageOf(issue).filter(test => types.tests.has(typeOf(test)))) { tests.set(id, id); }
        return {
          ticket: issue.id,
          tests: [...tests.values()],
          executions: coverageOf(issue).filter(id => types.executions.has(typeOf(id))),
        };
      });

      const allTests = [...new Set(requests.flatMap(request => request.tests))];
      const testItems = new Map((allTests.length === 0 ? [] : await tracker.readItems(allTests)).map(item => [item.id, item]));
      const testCases = new Map<string, TestCase[]>();
      for (const request of requests) {
        const outcomes = await outcomesOf(request.tests, request.executions);
        testCases.set(request.ticket, request.tests.map((id): TestCase | null => {
          const item = testItems.get(id);
          if (item === undefined) { return null; }
          const outcome = outcomes[id] ?? { status: null, at: null };
          return {
            id,
            name: item.title,
            status: classifyTest(config.statusMap, id, outcome.status),
            rawStatus: outcome.status,
            updatedAt: outcome.at ?? item.updatedAt,
          };
        }).filter((one): one is TestCase => one !== null));
      }

      const linkedBugs = new Map<string, string[]>();
      for (const issue of issues) {
        for (const bug of edgesOf(tracker, issue).map(edge => edge.id).filter(id => bugTypeNames.has(typeOf(id)))) {
          linkedBugs.set(bug, [...(linkedBugs.get(bug) ?? []), issue.id]);
        }
      }

      const tickets: Record<string, Ticket> = {};
      for (const issue of issues) {
        const row = common(issue);
        tickets[issue.id] = {
          ...row,
          bucket: classifyTicket(config.statusMap, issue.id, row.statusKey),
          tests: testCases.get(issue.id) ?? [],
          bugs: edgesOf(tracker, issue).map(edge => edge.id).filter(id => bugTypeNames.has(typeOf(id))),
        };
      }

      // The bugs the tracker links to these tickets, plus the ones the board links (`bugKeys`).
      const askedBugs = [...new Set((options.bugKeys ?? []).map(key => key.toUpperCase()))];
      const bugKeys = [...new Set([...linkedBugs.keys(), ...askedBugs])];
      const bugs: Record<string, Bug> = {};
      for (const item of bugKeys.length === 0 ? [] : await tracker.readItems(bugKeys)) {
        const row = common(item);
        bugs[item.id] = {
          ...row,
          bucket: classifyBug(config.statusMap, item.id, row.statusKey),
          createdAt: item.createdAt ?? null,
          tickets: linkedBugs.get(item.id) ?? [],
        };
      }

      const snapshot: SourceSnapshot = {
        source: kind,
        syncedAt: now.toISOString(),
        searched: { tickets: issues.length, tests: new Set(allTests).size, bugs: bugKeys.length },
        tickets,
        bugs,
      };
      const missingBugs = bugKeys.filter(key => !(key in bugs));
      if (options.bugKeys) { snapshot.missing = { bugs: missingBugs }; }
      if (options.discover) {
        const rows = keys ? await tracker.queryItems(config.jql as string) : issues;
        const tracked = new Set(issues.map(issue => issue.id));
        const untracked: UntrackedRow[] = rows
          .filter(row => !tracked.has(row.id))
          .map((row) => {
            const qaOwner = qaField === null ? null : row.extra?.[qaField] ?? null;
            // A row the board does not track never fails the discover read: it is listed unclassified, named.
            try {
              const mapped = common(row);
              return { id: row.id, title: mapped.title, status: mapped.status, statusKey: mapped.statusKey, bucket: classifyTicket(config.statusMap, row.id, mapped.statusKey), qaOwner };
            }
            catch (err) {
              return { id: row.id, title: row.title, status: row.state, statusKey: '', bucket: null, unclassified: (err as Error).message, qaOwner };
            }
          });
        snapshot.discover = { at: now.toISOString(), sprintRows: rows.length, untracked };

        // The Bugs view's second source: the sprint's own bug rows, one more search.
        if (config.bugJql) {
          const sprintBugs: Bug[] = [];
          const unclassifiedBugs: UnclassifiedBugRow[] = [];
          for (const row of await tracker.queryItems(config.bugJql)) {
            const type = row.type;
            const status = row.state;
            if (!bugTypeNames.has(type)) {
              unclassifiedBugs.push({ id: row.id, status, reason: `issue type "${type}" is not a bug work type (${[...bugTypeNames].join(', ')}); narrow board.bug_jql` });
              continue;
            }
            // A bug row in a status no bucket lists is named, never counted as open.
            try {
              const mapped = common(row);
              sprintBugs.push({ ...mapped, bucket: classifyBug(config.statusMap, row.id, mapped.statusKey), createdAt: row.createdAt ?? null, tickets: linkedBugs.get(row.id) ?? [] });
            }
            catch (err) {
              unclassifiedBugs.push({ id: row.id, status, reason: (err as Error).message });
            }
          }
          snapshot.discover.bugs = sprintBugs;
          if (unclassifiedBugs.length > 0) { snapshot.discover.unclassifiedBugs = unclassifiedBugs; }
        }
      }
      return snapshot;
    },
  };
}
