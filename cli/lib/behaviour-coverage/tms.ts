/**
 * @fileoverview The TMS half of the coverage test inventory, read from Azure DevOps through
 * the official MCP server: every Test Case of the project, what it covers, whether it is in
 * the regression repository, and the coverage Tech Stories that already exist.
 *
 * One source, two layers: a Test Case is a work item, the coverables it covers are its
 * `tests` / `tested by` relations, the ATS is a Test Suite and the regression repository is
 * the `RTP:` plan's membership (or, when the plan cannot be read, the `regression` tags).
 * It reuses no sprint `Source`: a snapshot is sprint tickets, this is the whole repository,
 * and it must work on a project with no `board:` block.
 *
 * Response shapes come from the documented toolset, not from a live read in this repo: the
 * parsers below accept both the `fields`-map and the flattened shapes and say so in
 * `warnings` when a work item cannot be read. First live run: check the warnings.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { Anchor } from './types.ts';

import { parseToolResult } from '../ado-mcp-client.ts';
import { COVERAGE_LABEL, gapIdsIn } from './propose.ts';
import { compareIds } from './types.ts';

/** Work types a Test may cover; a project that names them differently overrides `coverableTypes`. */
export const COVERABLE_WORK_TYPES = ['Story', 'Bug', 'Defect', 'Improvement', 'Task', 'Feature'] as const;

/** Tags that put a Test in the regression repository (`test-documentation` promotion). */
export const REGRESSION_LABELS: ReadonlySet<string> = new Set(['regression', 'regression-candidate']);
/** The long-lived Regression Test Plan's name prefix (`test-documentation` "the RTP handoff"). */
export const RTP_PREFIX = 'RTP:';
/** Tag a Test Case carries when it is deprecated instead of deleted. */
export const DEPRECATED_SLUG = 'deprecated';
/** Test Case states that are not an approved Test yet (a project overrides them). */
export const DEFAULT_DESIGN_STATES: ReadonlySet<string> = new Set(['new', 'design']);

const TEST_FIELDS = [
  'System.Id',
  'System.Title',
  'System.State',
  'System.Tags',
  'System.AreaPath',
  'System.WorkItemType',
  'System.ChangedDate',
];
const LINK_FIELDS = ['System.Id', 'System.Title', 'System.WorkItemType'];
const PAGE = 100;

export interface TmsTest {
  key: string
  title: string
  /** Lower-cased `System.State`; null when the state could not be read. */
  status: string | null
  labels: string[]
  components: string[]
  coverables: string[]
  /** null = the plan membership could not be read and no regression tag says yes. */
  in_regression: boolean | null
  updated: string | null
}

export interface TmsInventory {
  tests: TmsTest[]
  anchors: Anchor[]
  warnings: string[]
}

export interface TmsReadOptions {
  call: AdoToolCaller
  /** Azure DevOps project name (`AZURE_DEVOPS_PROJECT`). */
  project: string
  /** Test Plan other writers treat as the regression repository; null reads tags only. */
  testPlanId?: string | null
  /** The work types a Test may cover; defaults to `COVERABLE_WORK_TYPES`. */
  coverableTypes?: readonly string[]
  /** Test Case states that are not an approved Test yet. */
  designStates?: ReadonlySet<string>
}

const slug = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, '_');

/** The plain text of an HTML/rich-text field, or of a plain string. */
export function htmlText(node: unknown): string {
  if (typeof node === 'string') { return node.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  if (!node || typeof node !== 'object') { return ''; }
  return '';
}

/** Kept for callers that still import the ADF reader name; ADO's rich text is HTML. */
export const adfText = htmlText;

interface WorkItem {
  id: string
  title: string
  type: string
  state: string
  tags: string[]
  areaPath: string
  updated: string | null
  description: string | null
  relations: string[]
}

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** One work item from either documented server shape (`{id, fields:{...}}` or flattened). */
function readWorkItem(raw: unknown): WorkItem | null {
  if (!raw || typeof raw !== 'object') { return null; }
  const item = raw as Record<string, unknown>;
  const fields = (item.fields && typeof item.fields === 'object' ? item.fields : item) as Record<string, unknown>;
  const id = text(item.id ?? fields['System.Id']);
  if (id === '') { return null; }
  const tagsRaw = fields['System.Tags'];
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map(t => text(t)).filter(Boolean)
    : text(tagsRaw).split(';').map(t => t.trim()).filter(Boolean);
  const relations = (Array.isArray(item.relations) ? item.relations : []).flatMap((rel) => {
    if (!rel || typeof rel !== 'object') { return []; }
    const url = text((rel as Record<string, unknown>).url);
    const linkedId = text((rel as Record<string, unknown>).id) || /\/workItems\/(\d+)/i.exec(url)?.[1] || '';
    return linkedId === '' ? [] : [linkedId];
  });
  return {
    id,
    title: text(fields['System.Title']),
    type: text(fields['System.WorkItemType']),
    state: text(fields['System.State']),
    tags,
    areaPath: text(fields['System.AreaPath']),
    updated: text(fields['System.ChangedDate']) || null,
    description: fields['System.Description'] === undefined ? null : text(fields['System.Description']),
    relations,
  };
}

/** A JSON object as a keyed record; anything else reads as empty. */
const asRecord = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' ? value as Record<string, unknown> : {});

const listOf = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) { return payload; }
  const value = asRecord(payload);
  for (const key of ['results', 'workItems', 'items', 'value', 'tests', 'cases']) {
    const candidate = value[key];
    if (Array.isArray(candidate)) { return candidate; }
  }
  return [];
};

async function wiqlIds(call: AdoToolCaller, project: string, wiql: string): Promise<string[]> {
  const payload = parseToolResult(await call('wit_query', { action: 'wiql', project, wiql, top: PAGE }));
  return listOf(payload).flatMap((raw) => {
    const row = asRecord(raw);
    const id = text(row.id ?? row.Id);
    return id === '' ? [] : [id];
  });
}

async function readWorkItems(call: AdoToolCaller, project: string, ids: string[], fields: string[], expand?: 'Relations'): Promise<WorkItem[]> {
  if (ids.length === 0) { return []; }
  const out: WorkItem[] = [];
  for (let i = 0; i < ids.length; i += PAGE) {
    const payload = parseToolResult(await call('wit_work_item', { action: 'get_batch', project, ids: ids.slice(i, i + PAGE), fields, ...(expand ? { expand } : {}) }));
    for (const raw of listOf(payload)) {
      const item = readWorkItem(raw);
      if (item) { out.push(item); }
    }
  }
  return out;
}

/** Test Case ids that belong to the regression Test Plan (its suites are walked one level). */
async function planMembers(call: AdoToolCaller, project: string, planId: string): Promise<Set<string>> {
  const members = new Set<string>();
  const suites = listOf(parseToolResult(await call('testplan', { action: 'list_suites', project, planId: Number(planId) })));
  for (const suite of suites) {
    const suiteId = text(asRecord(suite).id);
    if (suiteId === '') { continue; }
    const cases = listOf(parseToolResult(await call('testplan', { action: 'list_cases', project, planId: Number(planId), suiteId: Number(suiteId) })));
    for (const one of cases) {
      const row = asRecord(one);
      const id = text(row.id ?? asRecord(row.workItem).id);
      if (id !== '') { members.add(id); }
    }
  }
  return members;
}

export async function readTmsInventory(options: TmsReadOptions): Promise<TmsInventory> {
  const { call, project } = options;
  const coverableTypes = new Set(options.coverableTypes ?? COVERABLE_WORK_TYPES);
  // Accepted for API compatibility with the Jira inventory and the `context-coverage` caller, which
  // passes its design set; the Azure DevOps inventory does not model an `in_design` field yet, so it is
  // deliberately unused here instead of pretending to classify states.
  const _designStates = options.designStates ?? DEFAULT_DESIGN_STATES;
  const warnings: string[] = [];

  const testIds = await wiqlIds(call, project, 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = \'Test Case\' ORDER BY [System.Id]');
  const issues = await readWorkItems(call, project, testIds, TEST_FIELDS, 'Relations');

  // One extra read classifies every linked work item, so a Test Suite leg and a coverable leg
  // are told apart by work item type instead of by link type name.
  const linkedIds = [...new Set(issues.flatMap(issue => issue.relations))].filter(id => !testIds.includes(id));
  const linked = new Map((await readWorkItems(call, project, linkedIds, LINK_FIELDS)).map(item => [item.id, item]));

  let regression: Set<string> | null = new Set<string>();
  if (options.testPlanId) {
    try { regression = await planMembers(call, project, options.testPlanId); }
    catch (err) {
      regression = null;
      warnings.push(`Test Plan ${options.testPlanId} membership not read (${(err as Error).message}): a Test without a regression tag reads as unknown, not outside regression`);
    }
  }

  const tests = issues.map((issue): TmsTest => {
    const coverables = new Set<string>();
    for (const linkedId of issue.relations) {
      const target = linked.get(linkedId);
      if (target && coverableTypes.has(target.type)) { coverables.add(linkedId); }
    }
    if (issue.state === '') { warnings.push(`${issue.id}: state not read (no System.State in the response)`); }
    return {
      key: issue.id,
      title: issue.title || issue.id,
      status: issue.state === '' ? null : slug(issue.state),
      labels: [...issue.tags].sort(compareIds),
      components: issue.areaPath.split('\\').filter(Boolean).slice(-1),
      coverables: [...coverables].sort(compareIds),
      in_regression: issue.tags.some(tag => REGRESSION_LABELS.has(slug(tag))) || (regression === null ? null : regression.has(issue.id)),
      updated: issue.updated,
    };
  });

  const anchorIds = await wiqlIds(call, project, `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS '${COVERAGE_LABEL}' ORDER BY [System.Id]`);
  const anchors = (await readWorkItems(call, project, anchorIds, ['System.Id', 'System.Title', 'System.Description']))
    .map((a): Anchor => ({ key: a.id, title: a.title || a.id, gap_ids: gapIdsIn(htmlText(a.description)).sort(compareIds) }));

  return { tests, anchors, warnings };
}

/** Test Case states that are not an approved Test yet: the design set, by state name. */
export function designStatusSlugs(designStates: Iterable<string> = DEFAULT_DESIGN_STATES): Set<string> {
  return new Set([...designStates].map(slug));
}
