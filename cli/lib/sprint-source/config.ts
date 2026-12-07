/**
 * @fileoverview The `board:` block of `.agents/project.yaml`, resolved and
 * validated (ADR-0019).
 *
 * ONE BLOCK, TWO TRACKERS. The block describes a board, never a provider:
 * `board.source` (`auto | jira-xray | jira-native | azure-devops | none`) picks
 * the implementation, and `auto` follows what the project itself declares —
 * `issue_tracker.issue_tracker`, or, while that is unset, the Jira-era
 * `testing.tms_cli`. Both trackers' keys live in this one block, so a key only
 * the other provider reads (`wiql`, `bug_wiql`, `qa_owner_field` for Azure
 * DevOps; `jql`, `bug_jql`, `people[].jira` for Jira) is named against the
 * resolved source instead of being ignored in silence.
 *
 * DERIVE, NEVER REPEAT. Half of the values a sprint board needs already have a
 * home: the environment (`testing.default_env`), the mainline branch
 * (`git_strategy.branches.production`), the required approvals
 * (`git_strategy.policy.require_pr_reviews`), the tracker
 * (`issue_tracker.issue_tracker`), the Jira project key and site
 * (`project.project_key`, `issue_tracker.atlassian_url`) and the Azure DevOps
 * organization, project and test plan (`AZURE_DEVOPS_ORG`,
 * `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_TEST_PLAN_ID`, non-secret variables).
 * They are read from there on every load, and `derived` says where each came
 * from, so a second copy never exists to go stale. The block holds only the
 * values with no other home.
 *
 * Three outcomes, never a silent default: `unconfigured` (the block or its
 * status buckets are not filled; callers skip with one line), `invalid` (every
 * error names its key path), `ok`.
 */

import type { BoardStatuses, StatusMap } from './status-map.ts';
import type { BugBucket, SourceKind, TestStatus, TicketBucket } from './types.ts';

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

import { normalizeAtlassianUrl } from '../atlassian-instance.ts';
import { buildStatusMap } from './status-map.ts';
import { BUG_BUCKETS, SOURCE_KINDS, TEST_STATUSES, TICKET_BUCKETS } from './types.ts';

// ============================================================================
// CONSTANTS
// ============================================================================

export const PROJECT_YAML = '.agents/project.yaml';

// The Jira mirrors the sync scripts write (see `.agents/skills/acli` and
// `jira-administration`): the jira sources name statuses, issue types and
// fields through them, never through a hardcoded Jira configuration.
export const WORKFLOWS_CATALOG = '.agents/jira-workflows.json';
export const FIELDS_CATALOG = '.agents/jira-fields.json';
export const LINK_TYPES_CATALOG = '.agents/jira-link-types.json';

/** `.agents/jira-workflows.json`, only the parts read here. */
export type WorkflowCatalog = Record<string, {
  jira_issue_type?: { name?: string }
  statuses?: Record<string, { name?: string, category?: string }>
}>;

/** `.agents/jira-fields.json`, only the parts read here. */
export type FieldCatalog = Record<string, {
  id?: string
  name?: string
  options?: Record<string, string>
}>;

/** `.agents/jira-link-types.json`, only the parts read here. */
export type LinkTypeCatalog = Record<string, { name?: string }>;

export interface Catalogs {
  workflows: WorkflowCatalog | null
  fields: FieldCatalog | null
  /** Optional: without it the `test` link is not filtered by type (a degraded instance). */
  linkTypes?: LinkTypeCatalog | null
}

/** No catalogs read: what the Azure DevOps source resolves with, and what a Jira source reports as missing. */
const NO_CATALOGS: Catalogs = { workflows: null, fields: null, linkTypes: null };

/**
 * The work types whose statuses a board ticket takes (Jira methodology slugs).
 * `tech_story` is a ticket because a coverage Tech Story is a coverable of its
 * own (discovery-driven doctrine §3).
 */
export const TICKET_WORK_TYPES = ['story', 'tech_story'] as const;

/**
 * The work item type the bug query selects on Azure DevOps (the stock name in
 * every process template).
 */
export const BUG_WORK_TYPES = ['Bug'] as const;

/**
 * The Jira bug work types, by methodology slug. Kept apart from
 * `BUG_WORK_TYPES`, one identifier naming a work item type (`Bug`) and the
 * other a catalog slug (`bug` / `defect`): `issueTypeNames` folds the case, so
 * the same `Bug` resolves through either.
 */
export const JIRA_BUG_WORK_TYPES = ['bug', 'defect'] as const;

/** A work item id: what `@atc('<id>')` and a board ticket are. */
export const DEFAULT_TICKET_KEY_PATTERN = '^\\d+$';

// ============================================================================
// RESOLVED SHAPE
// ============================================================================

export interface Person {
  name: string
  role: string | null
  /** Language for drafts written to this person (e.g. `en`). */
  language: string | null
  /** How the tracker names this person (display name), when it differs (Azure DevOps). */
  tracker: string | null
  /** How Jira names this person (display name), when it differs. */
  jira: string | null
}

export interface BoardConfig {
  source: SourceKind
  /** The file the block was read from; every status error names it. */
  configFile: string
  /** Repo-relative; read by the `none` source only. */
  ticketsFile: string
  /** The sprint's ticket query (WIQL) for the azure-devops source. */
  wiql: string | null
  /**
   * The sprint's own bug rows for the azure-devops source: `board.bug_wiql`, else derived from
   * `board.wiql` (its one work item type clause swapped for the bug work types). `null` = not
   * derivable, the Bugs view's second source stays "not checked".
   */
  bugWiql?: string | null
  /** The sprint's ticket query (JQL) for the jira sources. */
  jql: string | null
  /**
   * The sprint's own bug rows for the jira sources: `board.bug_jql`, else derived from
   * `board.jql` (its one issuetype clause swapped for the bug work types). `null` = not
   * derivable, the Bugs view's second source stays "not checked".
   */
  bugJql?: string | null
  ticketKeyPattern: RegExp
  /** `project.project_key`: the Jira project whose ids the ticket key pattern is derived from. */
  projectKey: string | null
  /** The work item field that names the QA owner (e.g. `Custom.QAOwner`); `null` = the tracker holds none, so `--discover` joins no row by QA owner. */
  qaOwnerField: string | null
  /** `AZURE_DEVOPS_PROJECT`: the project every MCP call names. */
  adoProject: string | null
  /** `AZURE_DEVOPS_TEST_PLAN_ID` (optional): the plan whose suites cover the tickets; unset = every plan. */
  testPlanId: string | null
  environment: string | null
  mainline: string | null
  requiredApprovals: number | null
  /** `https://dev.azure.com/<AZURE_DEVOPS_ORG>`; the host a work item link and `--stp-url` live on. */
  trackerHost: string | null
  /** `issue_tracker.atlassian_url`, normalized; the site a Jira issue link lives on. */
  jiraHost: string | null
  timezone: string | null
  statuses: BoardStatuses
  statusMap: StatusMap
  people: Person[]
  evidenceHosts: string[]
  brand: { name: string | null, logo: string | null }
  catalogs: Catalogs
}

/** A value the config did not hold but read from elsewhere, and where from. */
export interface DerivedValue {
  key: string
  value: unknown
  from: string
}

export type BoardConfigResult
  = | { state: 'unconfigured', reason: string }
    | { state: 'invalid', errors: string[] }
    | { state: 'ok', config: BoardConfig, derived: DerivedValue[], warnings: string[] };

/**
 * Shipped test status map: the `Outcome:` values the sync writes on the Test Case
 * (`tests/utils/adoSync.ts`), upper-cased. A skipped or interrupted run was not
 * observed, so it is NOT RUN; BLOCKED means the blocking ladder is open, which
 * only the project can say. DEFERRED (the doctrine's `DEFERRED (execution)`)
 * is never written by the sync, so it maps only what a project lists.
 */
export const DEFAULT_TEST_STATUSES: Readonly<Record<TestStatus, readonly string[]>> = {
  'PASSED': ['PASSED'],
  'FAILED': ['FAILED', 'TIMEDOUT'],
  'NOT RUN': ['NOT RUN', 'SKIPPED', 'INTERRUPTED'],
  'BLOCKED': ['BLOCKED'],
  'DEFERRED': [],
};

/**
 * Shipped test status map of the jira sources: Xray's built-in run statuses and
 * the jira-native `test_status` option slugs (`.agents/jira-required.yaml`). An
 * aborted Xray run was not observed, so it is NOT RUN; BLOCKED means the
 * blocking ladder is open, which only the project can say. DEFERRED exists in
 * neither TMS, so it maps only what a project lists.
 */
export const JIRA_DEFAULT_TEST_STATUSES: Readonly<Record<TestStatus, readonly string[]>> = {
  'PASSED': ['PASSED', 'passed'],
  'FAILED': ['FAILED', 'failed'],
  'NOT RUN': ['TODO', 'EXECUTING', 'ABORTED', 'n_r'],
  'BLOCKED': ['blocked'],
  'DEFERRED': [],
};

export const DEFAULT_TICKETS_FILE = '.context/sprint/tickets.yaml';
export const DEFAULT_EVIDENCE_HOSTS: readonly string[] = ['claude.ai'];

const TESTS_BUCKET_NOT_FILLED = (status: string): string => `board.statuses.tests.${status}: not filled (list its raw values, or [])`;

// ============================================================================
// HELPERS
// ============================================================================

type Mapping = Record<string, unknown>;
type Env = Readonly<Record<string, string | undefined>>;

function isMapping(value: unknown): value is Mapping {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function at(root: Mapping, path: string): unknown {
  let node: unknown = root;
  for (const segment of path.split('.')) {
    if (!isMapping(node)) { return undefined; }
    node = node[segment];
  }
  return node;
}

function optionalString(value: unknown, path: string, errors: string[]): string | null {
  if (value === undefined || value === null) { return null; }
  if (typeof value !== 'string' || value.trim() === '') {
    errors.push(`${path}: expected a non-empty string or null`);
    return null;
  }
  return value.trim();
}

function stringList(value: unknown, path: string, errors: string[]): string[] | null {
  if (!Array.isArray(value) || value.some(v => typeof v !== 'string' || v.trim() === '')) {
    errors.push(`${path}: expected a list of non-empty strings`);
    return null;
  }
  return value.map(v => (v as string).trim());
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isTimeZone(zone: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  }
  catch { return false; }
}

/** The three providers a board may read, and the none source. Both Jira modalities are Jira. */
export function isJiraSource(source: SourceKind): boolean {
  return source === 'jira-xray' || source === 'jira-native';
}

/**
 * The work type of the catalog a name names: the key itself, else its only case
 * variant, so the Azure DevOps work item type `Bug` reaches the `bug` work type
 * of a Jira catalog (one identifier serves both providers).
 */
function workTypeOf(catalog: WorkflowCatalog, workType: string): WorkflowCatalog[string] | undefined {
  const direct = catalog[workType];
  if (direct) { return direct; }
  const folded = workType.toLowerCase();
  const key = Object.keys(catalog).find(entry => entry.toLowerCase() === folded);
  return key === undefined ? undefined : catalog[key];
}

/** Every status slug a work type of the catalog declares. */
function slugsOf(catalog: WorkflowCatalog, workTypes: readonly string[]): Set<string> {
  const slugs = new Set<string>();
  for (const workType of workTypes) {
    for (const slug of Object.keys(workTypeOf(catalog, workType)?.statuses ?? {})) { slugs.add(slug); }
  }
  return slugs;
}

/** The `jira_issue_type.name` of each work-type slug the catalog declares, with a fallback name. */
export function issueTypeNames(catalog: WorkflowCatalog | null, workTypes: readonly string[], fallback: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const workType of workTypes) {
    const name = catalog ? workTypeOf(catalog, workType)?.jira_issue_type?.name : undefined;
    if (name) { names.add(name); }
  }
  if (names.size === 0) { for (const name of fallback) { names.add(name); } }
  return names;
}

const WORK_ITEM_TYPE_CLAUSE = /\[System\.WorkItemType\]\s*(?:=\s*(?:'[^']*'|"[^"]*")|\bin\s*\([^)]*\))/gi;

/**
 * The sprint's bug query from the ticket query: its ONE `[System.WorkItemType] = 'X'` /
 * `[System.WorkItemType] IN (...)` clause swapped for the bug work types, or, with no such
 * clause, the bug types ANDed on (before any `ORDER BY`). `null` when there are several clauses
 * or an `OR` / `NOT` anywhere: a text rewrite there could widen or invert the query, so nothing
 * is derived and the caller fails closed to "not checked".
 */
export function deriveBugWiql(wiql: string): string | null {
  if (/\b(?:OR|NOT)\b/i.test(wiql)) { return null; }
  const types = `[System.WorkItemType] IN (${BUG_WORK_TYPES.map(name => `'${name}'`).join(', ')})`;
  const clauses = [...wiql.matchAll(WORK_ITEM_TYPE_CLAUSE)];
  if (clauses.length === 1) { return wiql.replace(clauses[0][0], types); }
  if (clauses.length > 1) { return null; }
  const order = /\s+ORDER\s+BY\s[\s\S]*$/i.exec(wiql);
  const head = order ? wiql.slice(0, order.index) : wiql;
  return `${head} AND ${types}${order ? order[0] : ''}`;
}

const ISSUETYPE_CLAUSE = /\b(?:issuetype|type)\s*(?:=|\bin\b)\s*(?:\([^)]*\)|"[^"]*"|'[^']*'|[^\s()]+)/gi;

/**
 * The sprint's bug query from the JQL ticket query: its ONE `issuetype = X` /
 * `issuetype in (...)` clause swapped for the bug work types, or, with no such
 * clause, the bug types ANDed on (before any `ORDER BY`). `null` when there are
 * several clauses or an `OR` / `NOT` anywhere: a text rewrite there could widen
 * or invert the query, so nothing is derived and the caller fails closed to
 * "not checked".
 */
export function deriveBugJql(jql: string, bugTypeNames: ReadonlySet<string>): string | null {
  if (/\b(?:OR|NOT)\b/i.test(jql) || bugTypeNames.size === 0) { return null; }
  const types = `issuetype in (${[...bugTypeNames].map(name => JSON.stringify(name)).join(', ')})`;
  const clauses = [...jql.matchAll(ISSUETYPE_CLAUSE)];
  if (clauses.length === 1) { return jql.replace(clauses[0][0], types); }
  if (clauses.length > 1) { return null; }
  const order = /\s+ORDER\s+BY\s[\s\S]*$/i.exec(jql);
  const head = order ? jql.slice(0, order.index) : jql;
  return `${head} AND ${types}${order ? order[0] : ''}`;
}

/**
 * The Jira modality a project declares with `testing.tms_cli`: `bun xray` runs
 * the Xray CLI, anything else (unset, `acli`) is plain Jira.
 */
export function modalityFromTmsCli(tmsCli: unknown): SourceKind {
  return typeof tmsCli === 'string' && tmsCli.trim().replace(/\s+/g, ' ') === 'bun xray' ? 'jira-xray' : 'jira-native';
}

/** The trackers `auto` understands; any other value is named, never read as one of them. */
const KNOWN_TRACKERS = ['jira', 'azure-devops', 'github', 'none'] as const;

/**
 * `auto` follows `issue_tracker.issue_tracker`: `jira` reads Jira (its modality
 * from `testing.tms_cli`), `azure-devops` reads Azure DevOps, `none` / `github`
 * read the tickets file. With no tracker declared, a `testing.tms_cli` (the
 * Jira-era declaration) decides, and with neither the board is an Azure DevOps
 * one. An unsupported value is named by `resolveBoardConfig`, never silently
 * mapped.
 */
export function sourceFromIssueTracker(tracker: unknown, tmsCli?: unknown): SourceKind {
  const value = typeof tracker === 'string' ? tracker.trim().toLowerCase() : '';
  if (value === 'none' || value === 'github') { return 'none'; }
  if (value === 'jira') { return modalityFromTmsCli(tmsCli); }
  if (value === '') {
    return typeof tmsCli === 'string' && tmsCli.trim() !== '' ? modalityFromTmsCli(tmsCli) : 'azure-devops';
  }
  return 'azure-devops';
}

/**
 * One bucketed domain. `null` buckets are "not filled yet" and are reported by
 * the caller; an unknown bucket name is a typo and fails here.
 */
function readBuckets<B extends string>(
  value: unknown,
  path: string,
  buckets: readonly B[],
  errors: string[],
): { lists: Record<B, string[]>, unset: B[] } {
  const lists = Object.fromEntries(buckets.map(b => [b, [] as string[]])) as Record<B, string[]>;
  const unset: B[] = [];
  if (!isMapping(value)) {
    if (value !== undefined && value !== null) { errors.push(`${path}: expected a mapping of bucket -> list of statuses`); }
    return { lists, unset: [...buckets] };
  }
  for (const key of Object.keys(value)) {
    if (!(buckets as readonly string[]).includes(key)) {
      errors.push(`${path}.${key}: unknown bucket (expected one of: ${buckets.join(', ')})`);
    }
  }
  for (const bucket of buckets) {
    const raw = value[bucket];
    if (raw === undefined || raw === null) { unset.push(bucket); continue; }
    const list = stringList(raw, `${path}.${bucket}`, errors);
    if (list) { lists[bucket] = list; }
  }
  return { lists, unset };
}

// ============================================================================
// RESOLVE
// ============================================================================

/** The keys each mapping of the block may hold for a provider; its diagnostics name them. */
interface BlockKeys {
  board: readonly string[]
  person: readonly string[]
}

const SHARED_BOARD_KEYS = ['source', 'tickets_file'] as const;
const QUERY_KEYS_ADO = ['wiql', 'bug_wiql'] as const;
const QUERY_KEYS_JIRA = ['jql', 'bug_jql'] as const;
const TAIL_BOARD_KEYS = ['timezone', 'statuses', 'people', 'evidence', 'brand'] as const;

const ADO_BOARD_KEYS: readonly string[] = [
  ...SHARED_BOARD_KEYS,
  ...QUERY_KEYS_ADO,
  'ticket_key_pattern',
  'qa_owner_field',
  ...TAIL_BOARD_KEYS,
];
const JIRA_BOARD_KEYS: readonly string[] = [
  ...SHARED_BOARD_KEYS,
  ...QUERY_KEYS_JIRA,
  'ticket_key_pattern',
  ...TAIL_BOARD_KEYS,
];

const ADO_PERSON_KEYS: readonly string[] = ['name', 'role', 'language', 'tracker'];
const JIRA_PERSON_KEYS: readonly string[] = ['name', 'role', 'language', 'jira'];

/** What a block may legitimately hold: both providers' keys, since one file serves whichever is selected. */
const BOARD_KEY_UNION: readonly string[] = [...ADO_BOARD_KEYS, ...QUERY_KEYS_JIRA];
const PERSON_KEY_UNION: readonly string[] = [...ADO_PERSON_KEYS, 'jira'];

function blockKeysFor(source: SourceKind | null): BlockKeys {
  if (source === null) { return { board: BOARD_KEY_UNION, person: PERSON_KEY_UNION }; }
  return isJiraSource(source)
    ? { board: JIRA_BOARD_KEYS, person: JIRA_PERSON_KEYS }
    : { board: ADO_BOARD_KEYS, person: ADO_PERSON_KEYS };
}

/** The keys the OTHER provider reads, which a block of this source should not carry. */
function foreignBoardKeys(source: SourceKind): readonly string[] {
  if (isJiraSource(source)) { return [...QUERY_KEYS_ADO, 'qa_owner_field']; }
  if (source === 'azure-devops') { return QUERY_KEYS_JIRA; }
  return [];
}

function foreignPersonKeys(source: SourceKind): readonly string[] {
  if (isJiraSource(source)) { return ['tracker']; }
  if (source === 'azure-devops') { return ['jira']; }
  return [];
}

/**
 * The source a block declares, before it is validated (pure): `null` when even
 * the declaration is unreadable, so the diagnostics list both providers' keys.
 */
function declaredSource(board: Mapping, root: Mapping): SourceKind | null {
  const raw = board.source ?? 'auto';
  if (raw !== 'auto') {
    return typeof raw === 'string' && (SOURCE_KINDS as readonly string[]).includes(raw) ? raw as SourceKind : null;
  }
  return sourceFromIssueTracker(at(root, 'issue_tracker.issue_tracker'), at(root, 'testing.tms_cli'));
}

/**
 * Unknown keys, by path. Checked before anything else: a misspelled
 * `statuses:` would otherwise read as "not filled" and pass as unconfigured.
 * The message names the keys of the resolved provider, so the guidance matches
 * the board being configured.
 */
function unknownKeys(board: Mapping, keys: BlockKeys): string[] {
  const errors: string[] = [];
  const nested: Readonly<Record<string, readonly string[]>> = {
    'board.statuses': ['tickets', 'bugs', 'tests'],
    'board.evidence': ['allowed_hosts'],
    'board.brand': ['name', 'logo'],
  };
  for (const key of Object.keys(board)) {
    if (!BOARD_KEY_UNION.includes(key)) { errors.push(`board.${key}: unknown key (expected one of: ${keys.board.join(', ')})`); }
  }
  for (const [path, allowed] of Object.entries(nested)) {
    const node = at(board, path.slice('board.'.length));
    if (!isMapping(node)) { continue; }
    for (const key of Object.keys(node)) {
      if (!allowed.includes(key)) { errors.push(`${path}.${key}: unknown key (expected one of: ${allowed.join(', ')})`); }
    }
  }
  if (Array.isArray(board.people)) {
    board.people.forEach((entry, i) => {
      if (!isMapping(entry)) { return; }
      for (const key of Object.keys(entry)) {
        if (!keys.person.includes(key)) { errors.push(`board.people[${i}].${key}: unknown key (expected one of: ${keys.person.join(', ')})`); }
      }
    });
  }
  return errors;
}

/** A key of the other provider, present in the block: named against the source, never read. */
function foreignKeys(board: Mapping, source: SourceKind, keys: BlockKeys): string[] {
  const errors: string[] = [];
  for (const key of foreignBoardKeys(source)) {
    if (key in board) { errors.push(`board.${key}: unknown key for the ${source} source (expected one of: ${keys.board.join(', ')})`); }
  }
  const personKeys = foreignPersonKeys(source);
  if (personKeys.length > 0 && Array.isArray(board.people)) {
    board.people.forEach((entry, i) => {
      if (!isMapping(entry)) { return; }
      for (const key of personKeys) {
        if (key in entry) { errors.push(`board.people[${i}].${key}: unknown key for the ${source} source (expected one of: ${keys.person.join(', ')})`); }
      }
    });
  }
  return errors;
}

/** The shipped test status map of a source. */
function defaultTestStatuses(source: SourceKind): { statuses: Readonly<Record<TestStatus, readonly string[]>>, from: string } {
  return isJiraSource(source)
    ? { statuses: JIRA_DEFAULT_TEST_STATUSES, from: 'shipped default (Xray run statuses + jira-native test_status options)' }
    : { statuses: DEFAULT_TEST_STATUSES, from: 'shipped default (the Outcome values tests/utils/adoSync.ts writes)' };
}

/** The statuses of the workflow catalog each domain may bucket, checked for the Jira sources only. */
function catalogStatusErrors(catalogs: Catalogs, statuses: BoardStatuses, statusMap: StatusMap, source: SourceKind): { errors: string[], warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (catalogs.workflows === null) {
    errors.push(`${WORKFLOWS_CATALOG} is missing: the ${source} source names statuses by its workflow slugs (run \`bun run jira:sync-workflows\`)`);
    return { errors, warnings };
  }
  // Each domain is validated against ITS OWN work types: a bug slug in a
  // ticket bucket is a wrong mapping, not a valid one.
  const domains = [
    ['tickets', statuses.tickets, statusMap.tickets, slugsOf(catalogs.workflows, TICKET_WORK_TYPES), TICKET_WORK_TYPES],
    ['bugs', statuses.bugs, statusMap.bugs, slugsOf(catalogs.workflows, JIRA_BUG_WORK_TYPES), JIRA_BUG_WORK_TYPES],
  ] as const;
  for (const [domain, lists, mapped, own, workTypes] of domains) {
    for (const [bucket, ids] of Object.entries(lists)) {
      for (const id of ids) {
        if (!own.has(id)) { errors.push(`board.statuses.${domain}.${bucket}: "${id}" is not a status of the ${workTypes.join(' / ')} work types in ${WORKFLOWS_CATALOG}`); }
      }
    }
    for (const slug of own) {
      if (!mapped.has(slug)) {
        warnings.push(`board.statuses.${domain}: workflow status "${slug}" is in no bucket; a ${domain === 'tickets' ? 'ticket' : 'bug'} in it will fail the snapshot`);
      }
    }
  }
  return { errors, warnings };
}

function resolveBoard(root: unknown, catalogs: Catalogs, configFile: string, env: Env): BoardConfigResult {
  if (!isMapping(root)) { return { state: 'invalid', errors: [`${configFile}: expected a mapping at the top level`] }; }
  const board = root.board;
  if (board === undefined || board === null) { return { state: 'unconfigured', reason: `${configFile} has no board: block` }; }
  if (!isMapping(board)) { return { state: 'invalid', errors: ['board: expected a mapping'] }; }

  const keys = blockKeysFor(declaredSource(board, root));
  const typos = unknownKeys(board, keys);
  if (typos.length > 0) { return { state: 'invalid', errors: typos }; }

  const errors: string[] = [];
  const warnings: string[] = [];
  /** What a board that nobody configured yet is missing: reported, never fatal (the shipped default is auto + no query). */
  const unconfigured: string[] = [];
  const derived: DerivedValue[] = [];

  // --- statuses: decides "unconfigured" before anything else is judged.
  const statusesNode = board.statuses;
  if (statusesNode !== undefined && statusesNode !== null && !isMapping(statusesNode)) {
    return { state: 'invalid', errors: ['board.statuses: expected a mapping'] };
  }
  const statusesMap = isMapping(statusesNode) ? statusesNode : {};
  const tickets = readBuckets<TicketBucket>(statusesMap.tickets, 'board.statuses.tickets', TICKET_BUCKETS, errors);
  const bugs = readBuckets<BugBucket>(statusesMap.bugs, 'board.statuses.bugs', BUG_BUCKETS, errors);
  if (errors.length === 0 && tickets.unset.length === TICKET_BUCKETS.length && bugs.unset.length === BUG_BUCKETS.length) {
    return { state: 'unconfigured', reason: 'board.statuses.tickets and board.statuses.bugs are not filled' };
  }
  for (const bucket of tickets.unset) { errors.push(`board.statuses.tickets.${bucket}: not filled (list its statuses, or [] when none belong there)`); }
  for (const bucket of bugs.unset) { errors.push(`board.statuses.bugs.${bucket}: not filled (list its statuses, or [] when none belong there)`); }

  // --- source: which provider's keys, requirements and defaults below apply.
  const trackerRaw = at(root, 'issue_tracker.issue_tracker');
  const tmsCli = at(root, 'testing.tms_cli');
  let source: SourceKind;
  let sourceNamed = true;
  const sourceRaw = board.source ?? 'auto';
  if (sourceRaw === 'auto') {
    source = sourceFromIssueTracker(trackerRaw, tmsCli);
    derived.push({ key: 'board.source', value: source, from: 'issue_tracker.issue_tracker (board.source: auto)' });
  }
  else if (typeof sourceRaw === 'string' && (SOURCE_KINDS as readonly string[]).includes(sourceRaw)) {
    source = sourceRaw as SourceKind;
  }
  else {
    errors.push(`board.source: expected auto | ${SOURCE_KINDS.join(' | ')}`);
    source = 'none';
    sourceNamed = false;
  }
  if (typeof trackerRaw === 'string' && trackerRaw.trim() !== '' && !(KNOWN_TRACKERS as readonly string[]).includes(trackerRaw.trim().toLowerCase())) {
    errors.push(`issue_tracker.issue_tracker: "${trackerRaw.trim()}" is not a supported tracker (expected ${KNOWN_TRACKERS.join(' | ')})`);
  }
  const resolvedKeys = blockKeysFor(source);
  if (sourceNamed) { errors.push(...foreignKeys(board, source, resolvedKeys)); }

  const ticketsFile = optionalString(board.tickets_file, 'board.tickets_file', errors) ?? DEFAULT_TICKETS_FILE;

  let tests: Record<TestStatus, string[]>;
  const shippedTests = defaultTestStatuses(source);
  if (statusesMap.tests === undefined || statusesMap.tests === null) {
    tests = Object.fromEntries(TEST_STATUSES.map(s => [s, [...shippedTests.statuses[s]]])) as Record<TestStatus, string[]>;
    derived.push({ key: 'board.statuses.tests', value: tests, from: shippedTests.from });
  }
  else {
    const read = readBuckets<TestStatus>(statusesMap.tests, 'board.statuses.tests', TEST_STATUSES, errors);
    for (const status of read.unset) { errors.push(TESTS_BUCKET_NOT_FILLED(status)); }
    tests = read.lists;
  }
  const statuses: BoardStatuses = { tickets: tickets.lists, bugs: bugs.lists, tests };
  const built = buildStatusMap(statuses, configFile);
  errors.push(...built.errors);

  // --- the sprint query of the resolved provider, and the bug query derived from it
  const wiql = optionalString(board.wiql, 'board.wiql', errors);
  const bugWiqlSet = optionalString(board.bug_wiql, 'board.bug_wiql', errors);
  let bugWiql: string | null = null;
  const jql = optionalString(board.jql, 'board.jql', errors);
  const bugJqlSet = optionalString(board.bug_jql, 'board.bug_jql', errors);
  let bugJql: string | null = null;

  if (source === 'azure-devops') {
    if (wiql === null) {
      unconfigured.push(`board.wiql: required for the ${source} source (e.g. SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = 'User Story' AND [System.IterationPath] = @CurrentIteration ORDER BY [System.Id])`);
    }
    else if (bugWiqlSet !== null) { bugWiql = bugWiqlSet; }
    else {
      bugWiql = deriveBugWiql(wiql);
      if (bugWiql !== null) { derived.push({ key: 'board.bug_wiql', value: bugWiql, from: 'board.wiql' }); }
      else { warnings.push('board.bug_wiql: board.wiql has an OR / NOT or several [System.WorkItemType] clauses, so no bug query is derived and the sprint\'s own bug rows are not read (the Bugs view says "not checked"); set board.bug_wiql'); }
    }
  }
  if (isJiraSource(source)) {
    if (jql === null) {
      unconfigured.push(`board.jql: required for the ${source} source (e.g. project = PROJ AND sprint in openSprints() AND issuetype = Story)`);
    }
    else if (bugJqlSet !== null) { bugJql = bugJqlSet; }
    else {
      bugJql = deriveBugJql(jql, issueTypeNames(catalogs.workflows, JIRA_BUG_WORK_TYPES, ['Bug']));
      if (bugJql !== null) { derived.push({ key: 'board.bug_jql', value: bugJql, from: 'board.jql' }); }
      else { warnings.push('board.bug_jql: board.jql has an OR / NOT or several issuetype clauses, so no bug query is derived and the sprint\'s own bug rows are not read (the Bugs view says "not checked"); set board.bug_jql'); }
    }
    const catalog = catalogStatusErrors(catalogs, statuses, built.map, source);
    errors.push(...catalog.errors);
    warnings.push(...catalog.warnings);
  }

  // --- ticket key: a work item id on Azure DevOps and the none source, the project key on Jira
  const projectKey = optionalString(at(root, 'project.project_key'), 'project.project_key', errors);
  let ticketKeyPattern = new RegExp(DEFAULT_TICKET_KEY_PATTERN);
  const patternRaw = optionalString(board.ticket_key_pattern, 'board.ticket_key_pattern', errors);
  if (patternRaw !== null) {
    try { ticketKeyPattern = new RegExp(patternRaw); }
    catch (err) { errors.push(`board.ticket_key_pattern: not a valid regular expression (${(err as Error).message})`); }
  }
  else if (isJiraSource(source)) {
    if (projectKey === null) { errors.push('board.ticket_key_pattern: null and project.project_key is unset; fill one of them'); }
    else {
      ticketKeyPattern = new RegExp(`^${escapeRegExp(projectKey)}-\\d+$`);
      derived.push({ key: 'board.ticket_key_pattern', value: ticketKeyPattern.source, from: 'project.project_key' });
    }
  }
  else { derived.push({ key: 'board.ticket_key_pattern', value: DEFAULT_TICKET_KEY_PATTERN, from: 'Azure DevOps work item ids' }); }

  // --- the rest of the block
  const qaOwnerField = optionalString(board.qa_owner_field, 'board.qa_owner_field', errors);
  const timezone = optionalString(board.timezone, 'board.timezone', errors);
  if (timezone !== null && !isTimeZone(timezone)) { errors.push(`board.timezone: "${timezone}" is not an IANA time zone (e.g. America/New_York)`); }

  const people: Person[] = [];
  if (board.people !== undefined && board.people !== null) {
    if (!Array.isArray(board.people)) { errors.push('board.people: expected a list'); }
    else {
      const seen = new Set<string>();
      board.people.forEach((entry, i) => {
        const path = `board.people[${i}]`;
        if (!isMapping(entry)) { errors.push(`${path}: expected a mapping with at least a name`); return; }
        const name = optionalString(entry.name, `${path}.name`, errors);
        if (name === null) { errors.push(`${path}.name: required`); return; }
        if (seen.has(name)) { errors.push(`${path}.name: "${name}" is listed twice`); return; }
        seen.add(name);
        people.push({
          name,
          role: optionalString(entry.role, `${path}.role`, errors),
          language: optionalString(entry.language, `${path}.language`, errors),
          tracker: optionalString(entry.tracker, `${path}.tracker`, errors),
          jira: optionalString(entry.jira, `${path}.jira`, errors),
        });
      });
    }
  }

  let evidenceHosts = [...DEFAULT_EVIDENCE_HOSTS];
  const hostsRaw = at(board, 'evidence.allowed_hosts');
  if (hostsRaw === undefined || hostsRaw === null) {
    derived.push({ key: 'board.evidence.allowed_hosts', value: evidenceHosts, from: 'shipped default' });
  }
  else {
    const hosts = stringList(hostsRaw, 'board.evidence.allowed_hosts', errors);
    if (hosts) {
      for (const host of hosts) {
        if (/[/:\s]/.test(host)) { errors.push(`board.evidence.allowed_hosts: "${host}" must be a bare host name (e.g. claude.ai), no scheme or path`); }
      }
      evidenceHosts = hosts;
    }
  }

  let brandName = optionalString(at(board, 'brand.name'), 'board.brand.name', errors);
  if (brandName === null) {
    brandName = optionalString(at(root, 'project.project_name'), 'project.project_name', errors);
    if (brandName !== null) { derived.push({ key: 'board.brand.name', value: brandName, from: 'project.project_name' }); }
  }
  const logo = optionalString(at(board, 'brand.logo'), 'board.brand.logo', errors);

  // --- read from their own homes, never stored in the block
  const environment = optionalString(at(root, 'testing.default_env'), 'testing.default_env', errors);
  const mainline = optionalString(at(root, 'git_strategy.branches.production'), 'git_strategy.branches.production', errors);
  const approvalsRaw = at(root, 'git_strategy.policy.require_pr_reviews');
  const requiredApprovals = typeof approvalsRaw === 'number' && Number.isInteger(approvalsRaw) && approvalsRaw >= 0 ? approvalsRaw : null;
  const adoProject = optionalString(env.AZURE_DEVOPS_PROJECT, 'AZURE_DEVOPS_PROJECT', errors);
  const adoOrg = optionalString(env.AZURE_DEVOPS_ORG, 'AZURE_DEVOPS_ORG', errors);
  const testPlanId = optionalString(env.AZURE_DEVOPS_TEST_PLAN_ID, 'AZURE_DEVOPS_TEST_PLAN_ID', errors);
  const atlassianRaw = at(root, 'issue_tracker.atlassian_url');
  const jiraHost = normalizeAtlassianUrl(typeof atlassianRaw === 'string' ? atlassianRaw : null);
  const trackerHost = adoOrg === null ? null : `https://dev.azure.com/${encodeURIComponent(adoOrg)}`;
  derived.push(
    { key: 'environment', value: environment, from: 'testing.default_env' },
    { key: 'mainline', value: mainline, from: 'git_strategy.branches.production' },
    { key: 'requiredApprovals', value: requiredApprovals, from: 'git_strategy.policy.require_pr_reviews' },
    { key: 'adoProject', value: adoProject, from: 'AZURE_DEVOPS_PROJECT' },
    { key: 'testPlanId', value: testPlanId, from: 'AZURE_DEVOPS_TEST_PLAN_ID' },
    { key: 'trackerHost', value: trackerHost, from: 'AZURE_DEVOPS_ORG' },
    { key: 'jiraHost', value: jiraHost, from: 'issue_tracker.atlassian_url' },
  );

  // Each provider's variables are required — and validated — only when that provider is selected.
  if (source === 'azure-devops') {
    if (adoProject === null) { unconfigured.push(`AZURE_DEVOPS_PROJECT: required for the ${source} source (a non-secret variable)`); }
    if (testPlanId !== null && !/^\d+$/.test(testPlanId)) { errors.push(`AZURE_DEVOPS_TEST_PLAN_ID: "${testPlanId}" is not a test plan id (digits only)`); }
  }
  if (isJiraSource(source) && jiraHost === null) {
    unconfigured.push(`issue_tracker.atlassian_url: required for the ${source} source`);
  }

  if (errors.length === 0 && unconfigured.length > 0) {
    return { state: 'unconfigured', reason: `board: not configured yet (${unconfigured.map(e => e.split(':')[0]).join(' and ')}). Set ${unconfigured.map(e => e.split(':')[0]).join(' and ')}, or set board.source: none to keep the board off.` };
  }
  if (errors.length > 0) { return { state: 'invalid', errors }; }

  return {
    state: 'ok',
    config: {
      source,
      configFile,
      ticketsFile,
      wiql,
      bugWiql,
      jql,
      bugJql,
      ticketKeyPattern,
      projectKey,
      qaOwnerField,
      adoProject,
      testPlanId,
      environment,
      mainline,
      requiredApprovals,
      trackerHost,
      jiraHost,
      timezone,
      statuses,
      statusMap: built.map,
      people,
      evidenceHosts,
      brand: { name: brandName, logo },
      catalogs,
    },
    derived,
    warnings,
  };
}

/**
 * Resolve the block from an already-parsed `project.yaml` and the environment. Pure.
 * `configFile` is the path the block came from, named in every status error.
 */
export function resolveBoardConfig(root: unknown, configFile?: string, env?: Env): BoardConfigResult;
/** Resolve the block from an already-parsed `project.yaml` and the Jira catalogs. Pure. */
export function resolveBoardConfig(root: unknown, catalogs: Catalogs, configFile?: string): BoardConfigResult;
export function resolveBoardConfig(root: unknown, second?: Catalogs | string, third?: string | Env): BoardConfigResult {
  const withCatalogs = typeof second === 'object' && second !== null;
  if (withCatalogs) {
    return resolveBoard(root, second, typeof third === 'string' ? third : PROJECT_YAML, process.env);
  }
  return resolveBoard(root, NO_CATALOGS, typeof second === 'string' ? second : PROJECT_YAML, isMapping(third) ? third as Env : process.env);
}

/** Read a JSON catalog; absent = `null`, unparseable = an error (a broken mirror never reads as an empty one). */
function readCatalog<T>(path: string, errors: string[]): T | null {
  if (!existsSync(path)) { return null; }
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; }
  catch (err) {
    errors.push(`${path}: does not parse as JSON (${(err as Error).message})`);
    return null;
  }
}

/** Load `project.yaml` and the Jira catalogs from a checkout, then resolve against the environment. */
export function loadBoardConfig(repoRoot: string = process.cwd(), env: Env = process.env): BoardConfigResult {
  const yamlPath = join(repoRoot, PROJECT_YAML);
  if (!existsSync(yamlPath)) { return { state: 'invalid', errors: [`${PROJECT_YAML} not found under ${repoRoot}`] }; }
  let root: unknown;
  try { root = parseYaml(readFileSync(yamlPath, 'utf8')); }
  catch (err) { return { state: 'invalid', errors: [`${PROJECT_YAML}: does not parse (${(err as Error).message})`] }; }
  const errors: string[] = [];
  const catalogs: Catalogs = {
    workflows: readCatalog<WorkflowCatalog>(join(repoRoot, WORKFLOWS_CATALOG), errors),
    fields: readCatalog<FieldCatalog>(join(repoRoot, FIELDS_CATALOG), errors),
    linkTypes: readCatalog<LinkTypeCatalog>(join(repoRoot, LINK_TYPES_CATALOG), errors),
  };
  if (errors.length > 0) { return { state: 'invalid', errors }; }
  return resolveBoard(root, catalogs, PROJECT_YAML, env);
}
