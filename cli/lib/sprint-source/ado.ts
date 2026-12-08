/**
 * @fileoverview The `azure-devops` source: the sprint read through the Azure DevOps MCP server.
 *
 * Every read is an MCP tool call (`wit_query`, `wit_work_item`, `testplan`); there is no REST
 * client, no token and no credential here (the server signs in). The caller is injected, so the
 * tests replay recorded responses and never start a server.
 *
 * A ticket is a work item of the board query (`board.wiql`); its status is the work item State,
 * bucketed by `board.statuses` exactly as the `none` source buckets its own strings. A ticket's
 * tests follow the coverage cascade (`agentic-qa-core/references/traceability-linking.md` §3),
 * deduped: the Test Cases linked to it by the `Tested By` link, then the cases of the Test Plan
 * suites that are requirement-based on it. A test's outcome is the latest `Outcome:` line of the
 * structured result comment `test:sync` writes on the Test Case (the MCP has no tool to record a
 * Test Run); a Test Case with no such comment is NOT RUN with no raw status. An outcome the config
 * does not list fails the snapshot.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { BoardConfig } from './config.ts';
import type { Bug, SnapshotOptions, Source, SourceSnapshot, TestCase, Ticket, UnclassifiedBugRow, UntrackedRow } from './types.ts';

import { connectAdoMcp, parseToolResult } from '../ado-mcp-client.ts';
import { BUG_WORK_TYPES } from './config.ts';
import { classifyBug, classifyTest, classifyTicket } from './status-map.ts';

// ============================================================================
// SHAPES (only the fields read)
// ============================================================================

export interface AdoSession {
  call: AdoToolCaller
  close: () => Promise<void>
}

export interface AdoSourceOptions {
  /** A caller to use as is (tests); it is not closed. */
  call?: AdoToolCaller
  /** Opens the MCP session per snapshot; defaults to `connectAdoMcp`. */
  connect?: () => Promise<AdoSession>
}

export interface AdoRelation {
  rel?: string
  url?: string
}

export interface AdoWorkItem {
  id: number
  fields: Record<string, unknown>
  relations: AdoRelation[]
}

export interface AdoState {
  name: string
  category: string | null
}

export const FIELD = {
  title: 'System.Title',
  state: 'System.State',
  type: 'System.WorkItemType',
  iteration: 'System.IterationPath',
  area: 'System.AreaPath',
  assigned: 'System.AssignedTo',
  changed: 'System.ChangedDate',
  created: 'System.CreatedDate',
  priority: 'Microsoft.VSTS.Common.Priority',
} as const;

const ITEM_FIELDS = Object.values(FIELD);
const TEST_FIELDS = [FIELD.title, FIELD.changed];

/** The `Tested By` link, from a story to its Test Cases. */
export const TESTED_BY = 'Microsoft.VSTS.Common.TestedBy-Forward';
/** The links a ticket reaches its bugs through (the work type decides which of them are bugs). */
export const BUG_LINKS: ReadonlySet<string> = new Set([
  'System.LinkTypes.Related',
  'System.LinkTypes.Hierarchy-Forward',
  'Microsoft.VSTS.Common.Affects-Forward',
  'Microsoft.VSTS.Common.Affects-Reverse',
]);

const BATCH = 200;
const WIQL_TOP = 1000;

// ============================================================================
// HELPERS
// ============================================================================

type Reader = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** `call` from `connectAdoMcp` already parses; a raw MCP result is parsed here, so either feeds the source. */
function reader(call: AdoToolCaller): Reader {
  return async (tool, args) => {
    const raw = await call(tool, args);
    return isRecord(raw) && Array.isArray(raw.content) ? parseToolResult(raw) : raw;
  };
}

/** The rows of a list response: a bare array, or the array under the usual wrapper key. */
function rowsOf(data: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(data)) { return data; }
  if (isRecord(data)) {
    for (const key of [...keys, 'value', 'results']) {
      if (Array.isArray(data[key])) { return data[key] as unknown[]; }
    }
  }
  return [];
}

function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value)) { return String(value); }
  if (typeof value === 'string' && /^\d+$/.test(value)) { return value; }
  if (isRecord(value)) { return idOf(value.id ?? (isRecord(value.workItem) ? value.workItem.id : undefined)); }
  return null;
}

function workItems(data: unknown): AdoWorkItem[] {
  const out: AdoWorkItem[] = [];
  for (const row of rowsOf(data, 'workItems')) {
    if (!isRecord(row)) { continue; }
    const id = Number(idOf(row));
    if (!Number.isInteger(id)) { continue; }
    out.push({
      id,
      fields: isRecord(row.fields) ? row.fields : {},
      relations: Array.isArray(row.relations) ? (row.relations as AdoRelation[]) : [],
    });
  }
  return out;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

/** An identity field is `{ displayName }` in the API and a plain string in some tool outputs. */
function person(value: unknown): string | null {
  if (isRecord(value)) { return text(value.displayName) ?? text(value.uniqueName); }
  return text(value);
}

/** The last segment of a path field (`Project\Area\Checkout` -> `Checkout`); the project root alone names nothing. */
function lastSegment(value: unknown): string | null {
  const path = text(value);
  if (path === null || !path.includes('\\')) { return null; }
  return path.split('\\').pop() || null;
}

/** The sprint a work item sits in: the last segment of its iteration path. */
const sprintName = (value: unknown): string | null => lastSegment(value);

function relationTargets(item: AdoWorkItem, rels: ReadonlySet<string> | string): string[] {
  const wanted = typeof rels === 'string' ? new Set([rels]) : rels;
  const out: string[] = [];
  for (const relation of item.relations) {
    const id = /\/workItems\/(\d+)\/?$/i.exec(relation.url ?? '')?.[1];
    if (id && relation.rel && wanted.has(relation.rel) && !out.includes(id)) { out.push(id); }
  }
  return out;
}

const bugTypeNames: ReadonlySet<string> = new Set(BUG_WORK_TYPES);

// ============================================================================
// MCP READS
// ============================================================================

/** The ids a WIQL query returns; a result as long as the cap is cut, so it fails instead of reading a partial sprint. */
export async function queryIds(read: Reader, project: string, wiql: string): Promise<string[]> {
  const data = await read('wit_query', { action: 'wiql', project, wiql, top: WIQL_TOP });
  const ids = [...new Set(rowsOf(data, 'workItems').map(idOf).filter((id): id is string => id !== null))];
  if (ids.length >= WIQL_TOP) { throw new Error(`the WIQL query returned ${WIQL_TOP} rows, the most one read takes: narrow it (board.wiql / board.bug_wiql)`); }
  return ids;
}

/** Work items by id, in chunks the batch tool takes. `relations` also reads the links (the tool then returns every field). */
export async function itemsById(read: Reader, project: string, ids: readonly string[], options: { fields?: readonly string[], relations?: boolean } = {}): Promise<AdoWorkItem[]> {
  const out: AdoWorkItem[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    const args: Record<string, unknown> = { action: 'get_batch', project, ids: ids.slice(i, i + BATCH).map(Number) };
    if (options.relations) { args.expand = 'relations'; }
    else { args.fields = options.fields ?? ITEM_FIELDS; }
    out.push(...workItems(await read('wit_work_item', args)));
  }
  return out;
}

/** The text of a comment as plain lines (an Azure DevOps comment is HTML by default). */
function commentLines(html: string): string[] {
  return html
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/tr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .split('\n')
    .map(line => line.replace(/\*+/g, '').trim())
    .filter(Boolean);
}

/** The outcome a result comment states (`Outcome: PASSED`), upper-cased, or `null` when the comment carries none. */
export function outcomeOfComment(comment: string): string | null {
  for (const line of commentLines(comment)) {
    const lead = /^outcome\s*[:=]/i.exec(line);
    if (lead) { return line.slice(lead[0].length).trim().toUpperCase().replace(/[\s_-]+/g, ' '); }
  }
  return null;
}

/** A test case's latest outcome: the newest comment that states one. */
export async function latestOutcome(read: Reader, project: string, id: string): Promise<{ raw: string, at: string | null } | null> {
  const data = await read('wit_work_item', { action: 'list_comments', project, id: Number(id) });
  let best: { raw: string, at: string | null } | null = null;
  for (const row of rowsOf(data, 'comments')) {
    if (!isRecord(row)) { continue; }
    const raw = typeof row.text === 'string' ? outcomeOfComment(row.text) : null;
    if (raw === null) { continue; }
    const at = text(row.createdDate) ?? text(row.modifiedDate);
    if (!best || (at ?? '') >= (best.at ?? '')) { best = { raw, at }; }
  }
  return best;
}

/** Requirement-based suites' cases: ticket id -> the Test Case ids of the suites built on it. */
export async function casesBySuiteRequirement(read: Reader, project: string, planId: string | null, tickets: ReadonlySet<string>): Promise<Map<string, string[]>> {
  const plans = planId !== null
    ? [planId]
    : rowsOf(await read('testplan', { action: 'list_plans', project })).map(idOf).filter((id): id is string => id !== null);
  const out = new Map<string, string[]>();
  for (const plan of plans) {
    for (const suite of rowsOf(await read('testplan', { action: 'list_suites', project, planId: Number(plan) }), 'testSuites')) {
      if (!isRecord(suite)) { continue; }
      const requirement = idOf(suite.requirementId);
      const suiteId = idOf(suite.id);
      if (requirement === null || suiteId === null || !tickets.has(requirement)) { continue; }
      const cases = rowsOf(await read('testplan', { action: 'list_cases', project, planId: Number(plan), suiteId: Number(suiteId) }), 'testCases')
        .map(idOf)
        .filter((id): id is string => id !== null);
      out.set(requirement, [...new Set([...(out.get(requirement) ?? []), ...cases])]);
    }
  }
  return out;
}

/** The states of work item types, from the process definition (`get_type`), for `suggestStatusBuckets`. */
export async function readStates(call: AdoToolCaller, project: string, workItemTypes: readonly string[]): Promise<Record<string, AdoState[]>> {
  const read = reader(call);
  const out: Record<string, AdoState[]> = {};
  for (const workItemType of workItemTypes) {
    const data = await read('wit_work_item', { action: 'get_type', project, workItemType });
    const states = isRecord(data) ? rowsOf(data.states) : [];
    out[workItemType] = states
      .filter(isRecord)
      .map(s => ({ name: text(s.name) ?? '', category: text(s.category) }))
      .filter(s => s.name !== '');
  }
  return out;
}

/** Open a session, run `use`, and always close what was opened. */
export async function withAdo<T>(options: AdoSourceOptions, use: (call: AdoToolCaller) => Promise<T>): Promise<T> {
  if (options.call) { return use(options.call); }
  const session = await (options.connect ?? (async () => connectAdoMcp()))();
  try { return await use(session.call); }
  finally { await session.close(); }
}

// ============================================================================
// THE SOURCE
// ============================================================================

export function createAdoSource(config: BoardConfig, options: AdoSourceOptions = {}): Source {
  return {
    kind: 'azure-devops',
    snapshot: async (snapshotOptions = {}) => withAdo(options, async call => snapshot(config, reader(call), snapshotOptions)),
  };
}

async function snapshot(config: BoardConfig, read: Reader, options: SnapshotOptions): Promise<SourceSnapshot> {
  const fields = config.qaOwnerField ? [...ITEM_FIELDS, config.qaOwnerField] : ITEM_FIELDS;
  const project = config.adoProject;
  if (project === null) { throw new Error('AZURE_DEVOPS_PROJECT is not set: the azure-devops source needs the project name'); }
  if (config.wiql === null) { throw new Error('board.wiql is not set: the azure-devops source needs the sprint query'); }
  const now = options.now ?? new Date();
  const link = (id: string): string | null => (config.trackerHost ? `${config.trackerHost}/${encodeURIComponent(project)}/_workitems/edit/${id}` : null);

  const common = (item: AdoWorkItem): Omit<Ticket, 'bucket' | 'tests' | 'bugs'> => {
    const f = item.fields;
    const id = String(item.id);
    const state = text(f[FIELD.state]) ?? '';
    const priority = f[FIELD.priority];
    return {
      id,
      title: text(f[FIELD.title]) ?? id,
      status: state,
      statusKey: state,
      priority: typeof priority === 'number' ? String(priority) : text(priority),
      type: text(f[FIELD.type]),
      sprint: sprintName(f[FIELD.iteration]),
      module: lastSegment(f[FIELD.area]),
      developer: person(f[FIELD.assigned]),
      qaOwner: config.qaOwnerField ? person(f[config.qaOwnerField]) : null,
      updatedAt: text(f[FIELD.changed]),
      link: link(id),
    };
  };

  const keys = options.keys ? [...new Set(options.keys)] : null;
  const queryRows = keys && !options.discover ? null : await queryIds(read, project, config.wiql);
  const ids = keys ?? (queryRows as string[]);
  const items = await itemsById(read, project, ids, { relations: true });
  for (const item of items) {
    const id = String(item.id);
    if (!config.ticketKeyPattern.test(id)) {
      throw new Error(`${id}: does not match board.ticket_key_pattern (${config.ticketKeyPattern.source}); narrow board.wiql or widen the pattern`);
    }
  }
  const found = items;
  const ticketIds = new Set(found.map(item => String(item.id)));

  // --- the coverage cascade: Tested By links, then requirement-based suites
  const suiteCases = await casesBySuiteRequirement(read, project, config.testPlanId, ticketIds);
  const testsByTicket = new Map<string, string[]>(found.map((item) => {
    const own = [...relationTargets(item, TESTED_BY), ...(suiteCases.get(String(item.id)) ?? [])];
    return [String(item.id), [...new Set(own)]];
  }));
  const testIds = [...new Set([...testsByTicket.values()].flat())];
  const testItems = new Map((await itemsById(read, project, testIds, { fields: TEST_FIELDS })).map(t => [String(t.id), t]));
  const cases = new Map<string, TestCase>();
  for (const id of testIds) {
    const item = testItems.get(id);
    if (!item) { continue; }
    const outcome = await latestOutcome(read, project, id);
    cases.set(id, {
      id,
      name: text(item.fields[FIELD.title]) ?? id,
      status: classifyTest(config.statusMap, id, outcome?.raw ?? null),
      rawStatus: outcome?.raw ?? null,
      updatedAt: outcome?.at ?? text(item.fields[FIELD.changed]),
    });
  }

  // --- bugs: the work items a ticket links to that are bugs, plus the ones the board links
  const relatedByTicket = new Map(found.map(item => [String(item.id), relationTargets(item, BUG_LINKS)]));
  const askedBugs = [...new Set(options.bugKeys ?? [])];
  const candidateIds = [...new Set([...relatedByTicket.values(), askedBugs].flat())];
  const candidates = new Map((await itemsById(read, project, candidateIds, { fields })).map(c => [String(c.id), c]));
  const isBug = (id: string): boolean => bugTypeNames.has(text(candidates.get(id)?.fields[FIELD.type]) ?? '');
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
      tests: (testsByTicket.get(row.id) ?? []).map(id => cases.get(id)).filter((c): c is TestCase => c !== undefined),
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
      createdAt: text(item.fields[FIELD.created]),
      tickets: linkedBugs.get(id) ?? [],
    };
  }

  const distinctTests = new Set(testIds);
  const snapshotRow: SourceSnapshot = {
    source: 'azure-devops',
    syncedAt: now.toISOString(),
    searched: { tickets: found.length, tests: distinctTests.size, bugs: bugIds.length },
    tickets,
    bugs,
  };
  if (options.bugKeys) { snapshotRow.missing = { bugs: bugIds.filter(id => !(id in bugs)) }; }

  if (options.discover) {
    const rowIds = queryRows as string[];
    const untrackedIds = rowIds.filter(id => !ticketIds.has(id));
    const rows = new Map((await itemsById(read, project, untrackedIds, { fields })).map(r => [String(r.id), r]));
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
        untracked.push({ id, title: text(item.fields[FIELD.title]) ?? id, status: text(item.fields[FIELD.state]) ?? '', statusKey: '', bucket: null, unclassified: (err as Error).message, qaOwner: config.qaOwnerField ? person(item.fields[config.qaOwnerField]) : null });
      }
    }
    snapshotRow.discover = { at: now.toISOString(), sprintRows: rowIds.length, untracked };

    // The Bugs view's second source: the sprint's own bug rows, one more query.
    if (config.bugWiql) {
      const sprintBugs: Bug[] = [];
      const unclassifiedBugs: UnclassifiedBugRow[] = [];
      const bugRowIds = await queryIds(read, project, config.bugWiql);
      for (const item of await itemsById(read, project, bugRowIds, { fields })) {
        const id = String(item.id);
        const type = text(item.fields[FIELD.type]) ?? '';
        const status = text(item.fields[FIELD.state]) ?? '';
        if (!bugTypeNames.has(type)) {
          unclassifiedBugs.push({ id, status, reason: `work item type "${type}" is not a bug work type (${[...bugTypeNames].join(', ')}); narrow board.bug_wiql` });
          continue;
        }
        // A bug row in a status no bucket lists is named, never counted as open.
        try {
          const row = common(item);
          sprintBugs.push({ ...row, bucket: classifyBug(config.statusMap, id, row.statusKey), createdAt: text(item.fields[FIELD.created]), tickets: linkedBugs.get(id) ?? [] });
        }
        catch (err) {
          unclassifiedBugs.push({ id, status, reason: (err as Error).message });
        }
      }
      snapshotRow.discover.bugs = sprintBugs;
      if (unclassifiedBugs.length > 0) { snapshotRow.discover.unclassifiedBugs = unclassifiedBugs; }
    }
  }
  return snapshotRow;
}
