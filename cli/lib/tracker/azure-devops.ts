/**
 * @fileoverview The `azure-devops` adapter of the tracker port.
 *
 * Every method is one tool of the Azure DevOps MCP server (`@azure-devops/mcp`, launched by
 * `scripts/ado-mcp.ts`), called through the injected `AdoToolCaller` of
 * `cli/lib/ado-mcp-client.ts`: no REST client, no token and no sign-in code here. The caller is
 * injected, so a test replays synthetic responses and never starts a server.
 *
 * Tool map, `action` included (`.agents/skills/agentic-qa-core/references/azure-devops/integration.md`
 * §3 is the table a reviewer checks this against):
 *
 *   core_list_projects                     health: is the configured project one this org lists
 *   wit_work_item   get | get_batch        readItems / queryItems / readCase / recordResult
 *   wit_work_item   get (expand Relations) the links of one item (`TrackerItem.links`)
 *   wit_work_item   get (expand Relations) + list_comments  trail.read (files, comments, references)
 *   wit_work_item_link_write type hyperlink  trail.reference (a URL, not an item link)
 *   wit_work_item   get_type               statesOf
 *   wit_work_item   list_comments          recordResult's idempotency read
 *   wit_query       wiql                   queryItems / searchItems
 *   testplan        list_suites|list_cases listCases
 *   testplan_test_case_write  create       createCase
 *   testplan_test_case_write  update_steps updateCaseSteps
 *   wit_work_item_comment_write  add       comment / recordResult
 *   wit_work_item_attachment_upload + _link  attach
 *   wit_work_item_link_write  link         link (`tests`, `tested by`, `related`, `child`, `parent`)
 *   wit_work_item_write  update            writeState (`/fields/System.State`)
 *
 * LINKS COST ONE `get` PER ITEM. The pinned server (`@azure-devops/mcp@2.11.1`) applies `expand`
 * to `get` and `list_revisions` only: `get_batch` drops it, and `get` refuses to combine it with
 * a field list. So a read that must carry relations is one expanded `get` per item (all fields
 * plus `relations`), and a read that names its fields is a `get_batch` followed by one expanded
 * `get` per item for the links.
 *
 * RESULTS ARE A COMMENT. The server has no tool that creates a Test Run or records a Test
 * Result (integration reference §7), so `recordResult` writes the structured comment of
 * `./results-comment.ts` on the Test Case and says so; a run already on the case is skipped,
 * never written twice.
 *
 * Ids are plain integers: any other value is refused before a tool call, by name.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { CaseInput, ItemTrail, LinkKind, OutcomeScope, ResultDetail, ResultsPort, SearchCriteria, TrackerAttachment, TrackerCase, TrackerEdge, TrackerItem, TrackerOutcome, TrackerPort, TrailPort } from './port.ts';

import { connectAdoMcp, parseToolResult } from '../ado-mcp-client.ts';
import { TEST_CASE_TYPE, TrackerError } from './port.ts';
import { buildResultComment, hasResultMarker } from './results-comment.ts';

/** An Azure DevOps id: digits only, the same shape `@atc('<id>')` takes. */
const WORK_ITEM_ID = /^\d+$/;
/** How the server words a missing work item, so `readCase` can answer `null` instead of an error. */
const NOT_FOUND = /does not exist|not found|TF401232|VS402625|\b404\b/i;
/** Ids per `get_batch`, the chunk the server takes comfortably. */
const BATCH = 200;
/** Rows per WIQL read; a result this long is refused rather than read partially. */
const WIQL_TOP = 1000;

const FIELD = {
  id: 'System.Id',
  type: 'System.WorkItemType',
  title: 'System.Title',
  state: 'System.State',
  tags: 'System.Tags',
  area: 'System.AreaPath',
  iteration: 'System.IterationPath',
  assigned: 'System.AssignedTo',
  priority: 'Microsoft.VSTS.Common.Priority',
  description: 'System.Description',
  changed: 'System.ChangedDate',
  created: 'System.CreatedDate',
  steps: 'Microsoft.VSTS.TCM.Steps',
} as const;

const ITEM_FIELDS = [FIELD.id, FIELD.type, FIELD.title, FIELD.state, FIELD.tags, FIELD.area, FIELD.iteration, FIELD.assigned, FIELD.priority, FIELD.description, FIELD.changed, FIELD.created];
/** A work item relation URL: the id of the other side is the last path segment. */
const RELATION_ID = /\/workItems\/(\d+)/i;

/**
 * The port's edge kind, from the relation a work item carries. A relation this table does not
 * know keeps its id in `links` and names no kind: the port never guesses an edge it cannot
 * classify, and a consumer that only needs ids reads `links`.
 */
const RELATION_KINDS: Record<string, LinkKind> = {
  'Microsoft.VSTS.Common.TestedBy-Forward': 'tested-by',
  'Microsoft.VSTS.Common.TestedBy-Reverse': 'tests',
  'System.LinkTypes.Related': 'related',
  'Microsoft.VSTS.Common.Affects-Forward': 'related',
  'Microsoft.VSTS.Common.Affects-Reverse': 'related',
  'System.LinkTypes.Hierarchy-Forward': 'child',
  'System.LinkTypes.Hierarchy-Reverse': 'parent',
};

/** The port's link kind, as the tool's `type` value (`traceability-linking.md` §2). */
const LINK_TYPES: Record<LinkKind, string> = {
  'tests': 'tests',
  'tested-by': 'tested by',
  'related': 'related',
  'child': 'child',
  'parent': 'parent',
};

export interface AzureDevOpsOptions {
  /** The MCP caller; `connectAdoMcp().call` live, a fake in a test. */
  call: AdoToolCaller
  /** `AZURE_DEVOPS_PROJECT`: the project every call names. */
  project: string
  /** `AZURE_DEVOPS_TEST_PLAN_ID`: the default plan `listCases` walks. */
  testPlanId?: string | null
  /**
   * The tracker's own field references to read besides the port's fields (the board's
   * `board.qa_owner_field`), each returned in `TrackerItem.extra` under the SAME name.
   */
  extraFields?: readonly string[]
}

/** A work item state with the process category it belongs to (`get_type`), for `readStates`. */
export interface AdoState {
  name: string
  category: string | null
}

/** An open MCP session: `connectAdoMcp()` answers one, a test hands in a fake. */
export interface AdoSession {
  call: AdoToolCaller
  close: () => Promise<void>
}

/** How a caller reaches the server: an injected caller, or a session opened for the read. */
export interface AdoToolOptions {
  /** A caller to use as is (tests); it is not closed. */
  call?: AdoToolCaller
  /** Opens the MCP session per read; defaults to `connectAdoMcp`. */
  connect?: () => Promise<AdoSession>
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The rows of a list response: a bare array, or the array under one of the wrapper keys. */
function rowsOf(data: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(data)) { return data; }
  if (isRecord(data)) {
    for (const key of [...keys, 'value', 'results']) {
      if (Array.isArray(data[key])) { return data[key] as unknown[]; }
    }
  }
  return [];
}

/** An id from the shapes the tools return: a number, digits as text, `{ id }` or `{ workItem: { id } }`. */
function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isInteger(value)) { return String(value); }
  if (typeof value === 'string' && WORK_ITEM_ID.test(value)) { return value; }
  if (isRecord(value)) {
    const nested = value.id ?? (isRecord(value.workItem) ? value.workItem.id : undefined);
    return nested === undefined ? null : idOf(nested);
  }
  return null;
}

const fieldsOf = (raw: unknown): Record<string, unknown> => (isRecord(raw) && isRecord(raw.fields) ? raw.fields : isRecord(raw) ? raw : {});

/**
 * The ids one work item is linked to: every relation URL that names another work item, whatever
 * the relation type. A hyperlink, an attachment and an artifact URL name no work item, so they
 * are dropped here instead of being guessed at.
 */
function linkedIdsOf(raw: unknown): string[] {
  const relations = isRecord(raw) && Array.isArray(raw.relations) ? raw.relations : [];
  const ids: string[] = [];
  for (const relation of relations) {
    const id = isRecord(relation) ? RELATION_ID.exec(text(relation.url) ?? '')?.[1] : undefined;
    if (id !== undefined && !ids.includes(id)) { ids.push(id); }
  }
  return ids;
}

/**
 * The same relations, plus the port's kind for each one this adapter can classify. An edge whose
 * relation names no kind stays out of `edges` while its id stays in `links`: a hyperlink or a
 * dependency is still something the item is linked to, it is just not an edge the port names.
 */
function edgesOf(raw: unknown): TrackerEdge[] {
  const relations = isRecord(raw) && Array.isArray(raw.relations) ? raw.relations : [];
  const edges: TrackerEdge[] = [];
  for (const relation of relations) {
    if (!isRecord(relation)) { continue; }
    const id = RELATION_ID.exec(text(relation.url) ?? '')?.[1];
    const kind = relation.rel === undefined ? undefined : RELATION_KINDS[String(relation.rel)];
    if (id !== undefined && kind !== undefined && !edges.some(edge => edge.id === id)) { edges.push({ id, kind }); }
  }
  return edges;
}

/** A person field as the port reports it: a display name, else the unique name, else the plain text. */
function personOf(value: unknown): string | null {
  if (isRecord(value)) { return text(value.displayName) ?? text(value.uniqueName); }
  if (typeof value === 'number' && Number.isFinite(value)) { return String(value); }
  return text(value);
}

/** The priority as text: the fit-out process stores it as a number, some tools answer a string. */
const priorityOf = (value: unknown): string | null => (typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value));

/** The extra fields the adapter was asked to read, by the names it was asked with; absent where empty. */
function extraOf(fields: Record<string, unknown>, names: readonly string[]): Record<string, string> {
  const extra: Record<string, string> = {};
  for (const name of names) {
    const value = personOf(fields[name]);
    if (value !== null) { extra[name] = value; }
  }
  return extra;
}

/** `System.Tags` arrives as `a; b` on a work item and as an array in some tool outputs. */
function tagsOf(value: unknown): string[] {
  if (Array.isArray(value)) { return value.map(text).filter((tag): tag is string => tag !== null); }
  const tags = text(value);
  return tags === null ? [] : tags.split(';').map(tag => tag.trim()).filter(Boolean);
}

/** The relations of a `get` with `expand: Relations`, as records: the only read that carries them. */
function relationsOf(raw: unknown): Array<Record<string, unknown>> {
  const relations = isRecord(raw) && Array.isArray(raw.relations) ? raw.relations : [];
  return relations.filter(isRecord);
}

/**
 * A file attached to a work item as the port reports it: the name the tool stored, its own URL and
 * the size it reports. A relation with no URL names no file a comment could show, so it is dropped.
 */
function attachmentOf(relation: Record<string, unknown>): TrackerAttachment | null {
  const url = text(relation.url);
  const attributes = isRecord(relation.attributes) ? relation.attributes : {};
  const named = text(attributes.name) ?? (url === null ? null : decodeURIComponent(url.split('?')[0].split('/').pop() ?? ''));
  if (url === null || named === null || named === '') { return null; }
  const size = Number(attributes.resourceSize);
  return { name: named, url, size: attributes.resourceSize === undefined || Number.isNaN(size) ? null : size };
}

/** The comment texts a `list_comments` returned: a bare array, or the array under `comments`. */
function commentTexts(data: unknown): string[] {
  const list = Array.isArray(data) ? data : isRecord(data) && Array.isArray(data.comments) ? data.comments : [];
  return list.filter(isRecord).map(comment => String(comment.text ?? ''));
}

/** One tool row as the port's item; `null` when it carries no id. */
function toItem(raw: unknown, extraFields: readonly string[]): TrackerItem | null {
  const id = idOf(raw);
  if (id === null) { return null; }
  const fields = fieldsOf(raw);
  return {
    id,
    type: text(fields[FIELD.type]) ?? '',
    title: text(fields[FIELD.title]) ?? id,
    state: text(fields[FIELD.state]) ?? '',
    tags: tagsOf(fields[FIELD.tags]),
    areaPath: text(fields[FIELD.area]),
    description: text(fields[FIELD.description]),
    updatedAt: text(fields[FIELD.changed]),
    createdAt: text(fields[FIELD.created]),
    priority: priorityOf(fields[FIELD.priority]),
    iteration: text(fields[FIELD.iteration]),
    assignedTo: personOf(fields[FIELD.assigned]),
    // Azure DevOps groups by its area path, so the port's component has nothing of its own to add.
    component: null,
    links: linkedIdsOf(raw),
    edges: edgesOf(raw),
    extra: extraOf(fields, extraFields),
  };
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: '\'', nbsp: ' ' };
const STEP_BLOCK = /<step\b[^>]*>([\s\S]*?)<\/step>/gi;
const PARAMETER = /<parameterizedString\b[^>]*>([\s\S]*?)<\/parameterizedString>/gi;

function decodeEntities(value: string): string {
  return value.replace(/&(#\d+|#x[\da-f]+|[a-z]+);/gi, (whole: string, code: string) => {
    if (code.startsWith('#x') || code.startsWith('#X')) {
      const point = Number.parseInt(code.slice(2), 16);
      return Number.isNaN(point) ? whole : String.fromCodePoint(point);
    }
    if (code.startsWith('#')) {
      const point = Number.parseInt(code.slice(1), 10);
      return Number.isNaN(point) ? whole : String.fromCodePoint(point);
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Stored rich text as one plain line: tags dropped, entities decoded, whitespace collapsed. */
function plainText(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * `Microsoft.VSTS.TCM.Steps` in the port's plain form: one `N. action|expected` line per step.
 *
 * The stored value is the envelope the server itself builds from that same plain form
 * (`testplan_test_case_write`), one `parameterizedString` for the action and one for the
 * expected result, so the read gives back what a write took. A value that is not that envelope
 * is returned as its own plain text, never guessed at. `null` when there is nothing to say.
 */
function stepsFromXml(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') { return null; }
  const lines: string[] = [];
  for (const block of value.matchAll(STEP_BLOCK)) {
    const parts = [...block[1].matchAll(PARAMETER)].map(part => plainText(part[1]));
    const action = parts[0] ?? '';
    const expected = parts[1] ?? '';
    lines.push(`${lines.length + 1}. ${action}${expected === '' ? '' : `|${expected}`}`);
  }
  if (lines.length > 0) { return lines.join('\n'); }
  const fallback = plainText(value);
  return fallback === '' ? null : fallback;
}

function stepsOf(raw: unknown): string | null {
  return stepsFromXml(fieldsOf(raw)[FIELD.steps]);
}

/**
 * The caller's criteria as WIQL: one clause per criterion, the project scope every read carries,
 * and a stable order. An empty criterion set is refused here — a search with no clause would
 * read the whole project (and a value reaches WIQL as a literal, so its own quotes double).
 */
function searchWiql(criteria: SearchCriteria): string {
  const asked = [
    [criteria.type, (value: string) => `[System.WorkItemType] = '${value}'`],
    [criteria.tag, (value: string) => `[System.Tags] CONTAINS '${value}'`],
    [criteria.iteration, (value: string) => `[System.IterationPath] UNDER '${value}'`],
    [criteria.text, (value: string) => `[System.Title] CONTAINS '${value}'`],
  ] as const;
  const parts = asked
    .map(([value, build]) => {
      const given = text(value);
      return given === null ? null : build(given.replace(/'/g, '\'\''));
    })
    .filter((part): part is string => part !== null);
  if (parts.length === 0) {
    throw new TrackerError('refused', 'searchItems needs at least one criterion (type, tag, iteration or text): an empty search would read the whole project');
  }
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND ${parts.join(' AND ')} ORDER BY [System.Id]`;
}

/** The text of a comment as plain lines (an Azure DevOps comment is HTML by default). */
function commentLines(html: string): string[] {
  return html
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/tr)\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/g, '&')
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

export function createAzureDevOpsTracker(options: AzureDevOpsOptions): TrackerPort & ResultsPort {
  /** `connectAdoMcp().call` answers parsed data; a caller that hands the raw MCP result in is parsed here. */
  const call: AdoToolCaller = async (tool, args) => {
    const answered = await options.call(tool, args);
    return isRecord(answered) && Array.isArray(answered.content) ? parseToolResult(answered) : answered;
  };
  const project = (options.project ?? '').trim();
  const defaultPlan = (options.testPlanId ?? '').trim();
  const extraFields = [...(options.extraFields ?? [])];
  /** Every read asks for the port's fields plus the extra ones the caller configured. */
  const allFields = [...ITEM_FIELDS, ...extraFields];
  const item = (raw: unknown): TrackerItem | null => toItem(raw, extraFields);

  /** The project every call names; a tracker without one refuses rather than querying at random. */
  function requireProject(): string {
    if (project === '') {
      throw new TrackerError('unconfigured', 'AZURE_DEVOPS_PROJECT is not set: the azure-devops tracker needs the project name (see .env.example), then restart the agent session.');
    }
    return project;
  }

  function requireId(id: string, what = 'work item'): number {
    if (typeof id !== 'string' || !WORK_ITEM_ID.test(id)) {
      throw new TrackerError('refused', `${JSON.stringify(id)} is not an Azure DevOps ${what} id: ids are digits only (e.g. 12345, the value in @atc('<id>'))`);
    }
    return Number(id);
  }

  /** One `wit_work_item get`; `null` when the tracker says the id names nothing. */
  async function getRaw(projectName: string, id: number, options: { fields?: readonly string[], links?: boolean } = {}): Promise<unknown | null> {
    const args: Record<string, unknown> = { action: 'get', project: projectName, id };
    if (options.links === true) { args.expand = 'Relations'; }
    else { args.fields = [...(options.fields ?? allFields)]; }
    try {
      return await call('wit_work_item', args);
    }
    catch (error) {
      if (NOT_FOUND.test(reasonOf(error))) { return null; }
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  /**
   * Items with every field and their links, one expanded `get` each: the only read that carries
   * `relations` (see the tool map note above). An id the tracker does not hold is skipped, the
   * same way a batch read answers only the ids it finds.
   */
  async function readExpanded(projectName: string, ids: readonly number[]): Promise<TrackerItem[]> {
    const out: TrackerItem[] = [];
    for (const id of ids) {
      const found = item(await getRaw(projectName, id, { links: true }));
      if (found !== null) { out.push(found); }
    }
    return out;
  }

  async function readItemsOf(projectName: string, ids: number[], fields: readonly string[] = allFields): Promise<TrackerItem[]> {
    const out: TrackerItem[] = [];
    for (let index = 0; index < ids.length; index += BATCH) {
      const data = await call('wit_work_item', { action: 'get_batch', project: projectName, ids: ids.slice(index, index + BATCH), fields: [...fields] });
      out.push(...rowsOf(data, 'workItems').map(raw => item(raw)).filter((found): found is TrackerItem => found !== null));
    }
    const expanded = new Map((await readExpanded(projectName, ids)).map(found => [found.id, found]));
    return out.map((found) => {
      const links = expanded.get(found.id);
      return links === undefined ? found : { ...found, links: links.links, edges: links.edges };
    });
  }

  /**
   * The items a WIQL query names, in query order, capped by `top` (an answer as long as the port's
   * own ceiling is refused instead of read partially).
   */
  async function wiqlItems(projectName: string, wiql: string, top: number, fields?: readonly string[]): Promise<TrackerItem[]> {
    const data = await call('wit_query', { action: 'wiql', project: projectName, wiql, top });
    const ids = [...new Set(rowsOf(data, 'workItems').map(idOf).filter((id): id is string => id !== null))];
    if (top === WIQL_TOP && ids.length >= WIQL_TOP) {
      throw new TrackerError('refused', `the WIQL query returned ${WIQL_TOP} rows, the most one read takes: narrow it (iteration, area, dates) instead of reading a partial result`);
    }
    if (ids.length === 0) { return []; }
    return fields === undefined ? readExpanded(projectName, ids.map(Number)) : readItemsOf(projectName, ids.map(Number), fields);
  }

  /**
   * The suites of a plan, in the order the tool lists them: id plus the coverable its TOP-LEVEL
   * row names. A requirement-based suite is a top-level suite of a plan, so a nested row names no
   * requirement (it is a static suite inside another one) — the same rows the sprint board's
   * coverage cascade reads.
   */
  async function suitesOf(projectName: string, planId: number): Promise<Array<{ id: number, requirement: string | null }>> {
    const data = await call('testplan', { action: 'list_suites', project: projectName, planId });
    const suites: Array<{ id: number, requirement: string | null }> = [];
    const walk = (rows: unknown[], top: boolean): void => {
      for (const row of rows) {
        if (!isRecord(row)) { continue; }
        const id = idOf(row);
        if (id !== null) { suites.push({ id: Number(id), requirement: top ? idOf(row.requirementId) : null }); }
        walk(Array.isArray(row.children) ? row.children : [], false);
      }
    };
    walk(rowsOf(data, 'testSuites'), true);
    return suites;
  }

  /** Every plan the project lists, for a board that configured no Test Plan. */
  async function planIdsOf(projectName: string): Promise<number[]> {
    const data = await call('testplan', { action: 'list_plans', project: projectName });
    return rowsOf(data).map(idOf).filter((id): id is string => id !== null).map(Number);
  }

  /** One case id per suite row: the tool wraps each case as `{ workItem: { id } }`. */
  async function caseIdsOf(projectName: string, planId: number, suiteId: number): Promise<string[]> {
    const data = await call('testplan', { action: 'list_cases', project: projectName, planId, suiteId });
    return rowsOf(data, 'testCases')
      .map((row): string | null => idOf(isRecord(row) && isRecord(row.workItem) ? row.workItem : row))
      .filter((id): id is string => id !== null);
  }

  const casesOf = async (projectName: string, planId: number, ids: string[]): Promise<TrackerCase[]> => {
    const items = await readExpanded(projectName, ids.map(Number));
    return items.map(found => ({ ...found, steps: null, testPlanId: String(planId), requirement: null }));
  };

  /** One comment write, shared by `comment` and `recordResult`. */
  async function addComment(projectName: string, id: number, body: string): Promise<void> {
    await call('wit_work_item_comment_write', { action: 'add', project: projectName, workItemId: id, format: 'Markdown', text: body });
  }

  /**
   * The last result recorded on one Test Case: the newest comment that states an `Outcome:`, with
   * the instant it was created. The MCP server has no tool that reads a Test Result, so the
   * structured comment `recordResult` writes is the record (`./results-comment.ts`).
   */
  async function latestOutcome(projectName: string, id: number): Promise<TrackerOutcome> {
    const data = await call('wit_work_item', { action: 'list_comments', project: projectName, workItemId: id });
    let best: TrackerOutcome | null = null;
    let bestAt = '';
    for (const row of rowsOf(data, 'comments')) {
      if (!isRecord(row)) { continue; }
      const raw = typeof row.text === 'string' ? outcomeOfComment(row.text) : null;
      if (raw === null) { continue; }
      const at = text(row.createdDate) ?? text(row.modifiedDate);
      if (best === null || (at ?? '') >= bestAt) {
        best = { status: raw, at };
        bestAt = at ?? '';
      }
    }
    return best ?? { status: null, at: null };
  }

  return {
    name: 'azure-devops',

    /**
     * What the item already carries: one expanded `get` for the files and the referenced URLs, one
     * `list_comments` for the comments. A tracker this server answers for reports all three; a
     * tracker that cannot answer one must not report an item as empty, so each call's error
     * reaches the caller instead of being read as "nothing there".
     */
    trail: {
      async read(id: string): Promise<ItemTrail> {
        const numeric = requireId(id);
        const projectName = requireProject();
        const raw = await getRaw(projectName, numeric, { links: true });
        if (raw === null) {
          throw new TrackerError('not-found', `work item ${id} not found in project ${projectName}`);
        }
        const relations = relationsOf(raw);
        const attachments = relations
          .filter(relation => text(relation.rel) === 'AttachedFile')
          .map(attachmentOf)
          .filter((file): file is TrackerAttachment => file !== null);
        const references = relations
          .filter(relation => text(relation.rel) === 'Hyperlink')
          .map(relation => text(relation.url))
          .filter((url): url is string => url !== null);
        const comments = commentTexts(await call('wit_work_item', { action: 'list_comments', project: projectName, workItemId: numeric }));
        return { attachments, comments, references };
      },

      async reference(id: string, reference: { url: string, title?: string }): Promise<void> {
        const numeric = requireId(id);
        const projectName = requireProject();
        // The tool takes no title for a hyperlink relation: the URL is the whole reference.
        if (typeof reference.url !== 'string' || reference.url.trim() === '') {
          throw new TrackerError('refused', `reference(${id}) needs the URL to reference: an empty reference points nowhere`);
        }
        await call('wit_work_item_link_write', { action: 'link', project: projectName, id: numeric, type: 'hyperlink', url: reference.url });
      },
    } satisfies TrailPort,

    async health() {
      if (project === '') {
        return { ok: false, project, detail: 'AZURE_DEVOPS_PROJECT is not set: name the Azure DevOps project in .env (see .env.example), then restart the agent session.' };
      }
      try {
        const data = await call('core_list_projects', { projectNameFilter: project });
        const names = rowsOf(data)
          .map(row => text(isRecord(row) ? row.name : null))
          .filter((name): name is string => name !== null);
        if (!names.some(name => name.toLowerCase() === project.toLowerCase())) {
          const listed = names.length === 0 ? '' : `; core_list_projects returned: ${names.join(', ')}`;
          return { ok: false, project, detail: `core_list_projects returned no project named "${project}"${listed}. Check AZURE_DEVOPS_PROJECT and AZURE_DEVOPS_ORG.` };
        }
        return { ok: true, project, detail: `core_list_projects lists "${project}"` };
      }
      catch (error) {
        return { ok: false, project, detail: reasonOf(error) };
      }
    },

    async readItems(ids) {
      const numeric = ids.map(id => requireId(id));
      if (numeric.length === 0) { return []; }
      return readExpanded(requireProject(), numeric);
    },

    async queryItems(query, fields) {
      const projectName = requireProject();
      if (typeof query !== 'string' || query.trim() === '') {
        throw new TrackerError('refused', 'query is empty: a WIQL query is required (e.g. "SELECT [System.Id] FROM WorkItems WHERE …")');
      }
      return wiqlItems(projectName, query, WIQL_TOP, fields);
    },

    async searchItems(criteria) {
      const projectName = requireProject();
      if (criteria === null || typeof criteria !== 'object') {
        throw new TrackerError('refused', 'searchItems needs a criteria object: type, tag, iteration or text');
      }
      const asked = searchWiql(criteria);
      const limit = criteria.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        throw new TrackerError('refused', `${JSON.stringify(limit)} is not a row limit: a search limit is a positive integer`);
      }
      return wiqlItems(projectName, asked, limit ?? WIQL_TOP);
    },

    async statesOf(type) {
      const projectName = requireProject();
      if (typeof type !== 'string' || type.trim() === '') {
        throw new TrackerError('refused', 'statesOf needs a work item type name (e.g. "Test Case")');
      }
      const data = await call('wit_work_item', { action: 'get_type', project: projectName, workItemType: type });
      const states = isRecord(data) && Array.isArray(data.states) ? data.states : [];
      return states.map(state => text(isRecord(state) ? state.name : null)).filter((name): name is string => name !== null);
    },

    async listCases(ref) {
      const projectName = requireProject();
      const asked = (ref.planId ?? '').trim();
      const plan = asked === '' ? defaultPlan : asked;
      const wanted = ref.suiteId === undefined || ref.suiteId === '' ? null : requireId(ref.suiteId, 'test suite');
      if (plan === '' && wanted !== null) {
        throw new TrackerError('unconfigured', 'AZURE_DEVOPS_TEST_PLAN_ID is not set and no planId was given: a suite is read inside its plan, so listCases needs the plan.');
      }
      // No plan anywhere is the board's "the plan repository is the project" mode: every plan is read.
      const planIds = plan === '' ? await planIdsOf(projectName) : [requireId(plan, 'test plan')];

      const cases: TrackerCase[] = [];
      const seen = new Set<string>();
      for (const planId of planIds) {
        const suites = wanted === null
          ? await suitesOf(projectName, planId)
          : [{ id: wanted, requirement: null }];
        const ids: string[] = [];
        const requirementOf = new Map<string, string | null>();
        for (const suite of suites) {
          for (const id of await caseIdsOf(projectName, planId, suite.id)) {
            if (seen.has(id)) { continue; }
            seen.add(id);
            ids.push(id);
            requirementOf.set(id, suite.requirement);
          }
        }
        if (ids.length === 0) { continue; }
        for (const one of await casesOf(projectName, planId, ids)) {
          cases.push({ ...one, requirement: requirementOf.get(one.id) ?? null });
        }
      }
      return cases;
    },

    async outcomesOf(tests, scope) {
      const projectName = requireProject();
      // An Azure DevOps result is a comment on the Test Case itself, so `scope.within` (a ticket's
      // executions) names nothing this tracker records apart: every result is read.
      const _scope: OutcomeScope | undefined = scope;
      const out: Record<string, TrackerOutcome> = {};
      for (const id of tests) {
        const numeric = requireId(id, 'Test Case');
        out[id] = await latestOutcome(projectName, numeric);
      }
      return out;
    },

    async readCase(id) {
      const numeric = requireId(id);
      const projectName = requireProject();
      const raw = await getRaw(projectName, numeric, { links: true });
      const found = item(raw);
      if (found === null) { return null; }
      if (found.type !== TEST_CASE_TYPE) {
        throw new TrackerError('refused', `${id} is a "${found.type}", not a "${TEST_CASE_TYPE}": readCase reads Test Cases only`);
      }
      return { ...found, steps: stepsOf(raw), testPlanId: defaultPlan === '' ? null : defaultPlan, requirement: null };
    },

    async createCase(input: CaseInput) {
      const projectName = requireProject();
      if (typeof input.title !== 'string' || input.title.trim() === '') {
        throw new TrackerError('refused', 'a Test Case needs a title');
      }
      const args: Record<string, unknown> = { action: 'create', project: projectName, title: input.title };
      if (input.steps !== undefined) { args.steps = input.steps; }
      if (input.priority !== undefined) { args.priority = input.priority; }
      if (input.areaPath !== undefined) { args.areaPath = input.areaPath; }
      if (input.iterationPath !== undefined) { args.iterationPath = input.iterationPath; }

      const raw = await call('testplan_test_case_write', args);
      const created = item(raw);
      if (created === null) {
        throw new TrackerError('unavailable', 'testplan_test_case_write create returned no work item id: read the case back to see whether it exists');
      }
      return { ...created, steps: input.steps ?? stepsOf(raw), testPlanId: defaultPlan === '' ? null : defaultPlan, requirement: null };
    },

    async updateCaseSteps(id, steps) {
      const numeric = requireId(id);
      const projectName = requireProject();
      if (typeof steps !== 'string' || steps.trim() === '') {
        throw new TrackerError('refused', `updateCaseSteps(${id}) needs the steps: one "N. action|expected" line each`);
      }
      await call('testplan_test_case_write', { action: 'update_steps', project: projectName, id: numeric, steps });
    },

    async comment(id, body) {
      const numeric = requireId(id);
      const projectName = requireProject();
      if (typeof body !== 'string' || body.trim() === '') {
        throw new TrackerError('refused', `comment(${id}) needs a body: an empty comment is not history worth keeping`);
      }
      await addComment(projectName, numeric, body);
    },

    async attach(id, file) {
      const numeric = requireId(id);
      const projectName = requireProject();
      if (typeof file.name !== 'string' || file.name.trim() === '') {
        throw new TrackerError('refused', `attach(${id}) needs a file name: the attachment is linked by it`);
      }
      const content = Buffer.from(file.bytes).toString('base64');
      const uploaded = await call('wit_work_item_attachment_upload', { project: projectName, fileName: file.name, content });
      const url = typeof uploaded === 'string' ? uploaded : isRecord(uploaded) ? text(uploaded.url) : null;
      if (url === null) {
        throw new TrackerError('unavailable', `wit_work_item_attachment_upload returned no URL for ${file.name}: nothing can be linked`);
      }
      await call('wit_work_item_attachment_link', { project: projectName, workItemId: numeric, attachmentUrl: url, comment: `Evidence: ${file.name}` });
      return url;
    },

    async link(from, to, kind) {
      const source = requireId(from);
      const target = requireId(to);
      const projectName = requireProject();
      const type: string | undefined = LINK_TYPES[kind];
      if (type === undefined) {
        throw new TrackerError('refused', `${JSON.stringify(kind)} is not a link kind: use ${Object.keys(LINK_TYPES).join(', ')}`);
      }
      await call('wit_work_item_link_write', { action: 'link', project: projectName, updates: [{ id: source, linkToId: target, type }] });
    },

    async writeState(id, state) {
      const numeric = requireId(id);
      const projectName = requireProject();
      if (typeof state !== 'string' || state.trim() === '') {
        throw new TrackerError('refused', `writeState(${id}) needs the state name: read the type's own states with statesOf(type) first`);
      }
      await call('wit_work_item_write', {
        action: 'update',
        project: projectName,
        id: numeric,
        updates: [{ op: 'replace', path: `/fields/${FIELD.state}`, value: state }],
      });
    },

    async recordResult(detail: ResultDetail) {
      const numeric = requireId(detail.caseId);
      const projectName = requireProject();
      if (typeof detail.runId !== 'string' || detail.runId.trim() === '') {
        throw new TrackerError('refused', `${detail.caseId}: a result needs a runId, it is what makes the write idempotent`);
      }

      const raw = await getRaw(projectName, numeric, { fields: [FIELD.type] });
      const found = item(raw);
      if (found === null) {
        throw new TrackerError('not-found', `work item ${detail.caseId} does not exist in project ${projectName}: a result is recorded on a Test Case that exists`);
      }
      if (found.type !== TEST_CASE_TYPE) {
        throw new TrackerError('refused', `${detail.caseId} is a "${found.type}", not a "${TEST_CASE_TYPE}": a result is recorded on an existing Test Case, never on a ${found.type === '' ? 'work item of unknown type' : found.type}`);
      }

      const comments = await call('wit_work_item', { action: 'list_comments', project: projectName, workItemId: numeric });
      if (hasResultMarker(comments, detail.runId)) {
        return { written: false, skipped: true, reason: `run ${detail.runId} is already recorded on ${detail.caseId}` };
      }
      await addComment(projectName, numeric, buildResultComment(detail));
      return { written: true, skipped: false, reason: null };
    },
  } satisfies TrackerPort & ResultsPort;
}

/**
 * The states of each work item type, with the process category they belong to (`Proposed`,
 * `InProgress`, `Resolved`, `Completed`, `Removed`), read with `wit_work_item get_type`.
 *
 * It is the ADO read `bun run agents:setup` fills `board.statuses` from (`suggestStatusBuckets`
 * needs the category, which `statesOf` — names only — does not carry), so it lives here, next to
 * the one place that owns the caller, and not in the sprint source it fills.
 */
export async function readStates(call: AdoToolCaller, project: string, workItemTypes: readonly string[]): Promise<Record<string, AdoState[]>> {
  const out: Record<string, AdoState[]> = {};
  for (const workItemType of workItemTypes) {
    const data = await call('wit_work_item', { action: 'get_type', project, workItemType });
    const states = isRecord(data) ? rowsOf(data.states) : [];
    out[workItemType] = states
      .filter(isRecord)
      .map(state => ({ name: text(state.name) ?? '', category: text(state.category) }))
      .filter(state => state.name !== '');
  }
  return out;
}

/**
 * Open a session, run `use`, and always close what was opened; an injected `call` is used as is
 * and never closed (a test's fake caller has no session to close).
 */
export async function withAdo<T>(options: AdoToolOptions, use: (call: AdoToolCaller) => Promise<T>): Promise<T> {
  if (options.call) { return use(options.call); }
  const session = await (options.connect ?? (async () => connectAdoMcp()))();
  try { return await use(session.call); }
  finally { await session.close(); }
}
