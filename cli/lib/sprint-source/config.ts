/**
 * @fileoverview The `board:` block of `.agents/project.yaml`, resolved and
 * validated (ADR-0019).
 *
 * DERIVE, NEVER REPEAT. Half of the values a sprint board needs already have a
 * home: the environment (`testing.default_env`), the mainline branch
 * (`git_strategy.branches.production`), the required approvals
 * (`git_strategy.policy.require_pr_reviews`), the tracker
 * (`issue_tracker.issue_tracker`) and the Azure DevOps organization, project and
 * test plan (`AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PROJECT`,
 * `AZURE_DEVOPS_TEST_PLAN_ID`, non-secret variables). They are read from there on
 * every load, and `derived` says where each came from, so a second copy never
 * exists to go stale. The block holds only the values with no other home.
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

import { buildStatusMap } from './status-map.ts';
import { BUG_BUCKETS, SOURCE_KINDS, TEST_STATUSES, TICKET_BUCKETS } from './types.ts';

// ============================================================================
// CONSTANTS
// ============================================================================

export const PROJECT_YAML = '.agents/project.yaml';

/** The work item type the bug query selects (the stock name in every Azure DevOps process). */
export const BUG_WORK_TYPES = ['Bug'] as const;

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
  /** How the tracker names this person (display name), when it differs. */
  tracker: string | null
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
  ticketKeyPattern: RegExp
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
  timezone: string | null
  statuses: BoardStatuses
  statusMap: StatusMap
  people: Person[]
  evidenceHosts: string[]
  brand: { name: string | null, logo: string | null }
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

export const DEFAULT_TICKETS_FILE = '.context/sprint/tickets.yaml';
export const DEFAULT_EVIDENCE_HOSTS: readonly string[] = ['claude.ai'];

// ============================================================================
// HELPERS
// ============================================================================

type Mapping = Record<string, unknown>;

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

function isTimeZone(zone: string): boolean {
  try {
    // eslint-disable-next-line no-new
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  }
  catch { return false; }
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

/** `auto` follows `issue_tracker.issue_tracker`: `none` or `github` has no Azure DevOps board to read, anything else reads it. */
export function sourceFromIssueTracker(tracker: unknown): SourceKind {
  const value = typeof tracker === 'string' ? tracker.trim().toLowerCase() : '';
  return value === 'none' || value === 'github' ? 'none' : 'azure-devops';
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

/** The keys each mapping of the block may hold; anything else is a typo. */
const BOARD_KEYS: Readonly<Record<string, readonly string[]>> = {
  'board': ['source', 'tickets_file', 'wiql', 'bug_wiql', 'ticket_key_pattern', 'qa_owner_field', 'timezone', 'statuses', 'people', 'evidence', 'brand'],
  'board.statuses': ['tickets', 'bugs', 'tests'],
  'board.evidence': ['allowed_hosts'],
  'board.brand': ['name', 'logo'],
};
const PERSON_KEYS = ['name', 'role', 'language', 'tracker'] as const;

/**
 * Unknown keys, by path. Checked before anything else: a misspelled
 * `statuses:` would otherwise read as "not filled" and pass as unconfigured.
 */
function unknownKeys(board: Mapping): string[] {
  const errors: string[] = [];
  for (const [path, allowed] of Object.entries(BOARD_KEYS)) {
    const node = path === 'board' ? board : at(board, path.slice('board.'.length));
    if (!isMapping(node)) { continue; }
    for (const key of Object.keys(node)) {
      if (!allowed.includes(key)) { errors.push(`${path}.${key}: unknown key (expected one of: ${allowed.join(', ')})`); }
    }
  }
  if (Array.isArray(board.people)) {
    board.people.forEach((entry, i) => {
      if (!isMapping(entry)) { return; }
      for (const key of Object.keys(entry)) {
        if (!(PERSON_KEYS as readonly string[]).includes(key)) { errors.push(`board.people[${i}].${key}: unknown key (expected one of: ${PERSON_KEYS.join(', ')})`); }
      }
    });
  }
  return errors;
}

/**
 * Resolve the block from an already-parsed `project.yaml` and the environment. Pure.
 * `configFile` is the path the block came from, named in every status error.
 */
export function resolveBoardConfig(root: unknown, configFile: string = PROJECT_YAML, env: Readonly<Record<string, string | undefined>> = process.env): BoardConfigResult {
  if (!isMapping(root)) { return { state: 'invalid', errors: [`${configFile}: expected a mapping at the top level`] }; }
  const board = root.board;
  if (board === undefined || board === null) { return { state: 'unconfigured', reason: `${configFile} has no board: block` }; }
  if (!isMapping(board)) { return { state: 'invalid', errors: ['board: expected a mapping'] }; }

  const typos = unknownKeys(board);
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

  let tests: Record<TestStatus, string[]>;
  if (statusesMap.tests === undefined || statusesMap.tests === null) {
    tests = Object.fromEntries(TEST_STATUSES.map(s => [s, [...DEFAULT_TEST_STATUSES[s]]])) as Record<TestStatus, string[]>;
    derived.push({ key: 'board.statuses.tests', value: tests, from: 'shipped default (the Outcome values tests/utils/adoSync.ts writes)' });
  }
  else {
    const read = readBuckets<TestStatus>(statusesMap.tests, 'board.statuses.tests', TEST_STATUSES, errors);
    for (const status of read.unset) { errors.push(`board.statuses.tests.${status}: not filled (list its raw values, or [])`); }
    tests = read.lists;
  }
  const statuses: BoardStatuses = { tickets: tickets.lists, bugs: bugs.lists, tests };
  const built = buildStatusMap(statuses, configFile);
  errors.push(...built.errors);

  // --- source
  let source: SourceKind;
  const sourceRaw = board.source ?? 'auto';
  if (sourceRaw === 'auto') {
    source = sourceFromIssueTracker(at(root, 'issue_tracker.issue_tracker'));
    derived.push({ key: 'board.source', value: source, from: 'issue_tracker.issue_tracker (board.source: auto)' });
  }
  else if (typeof sourceRaw === 'string' && (SOURCE_KINDS as readonly string[]).includes(sourceRaw)) {
    source = sourceRaw as SourceKind;
  }
  else {
    errors.push(`board.source: expected auto | ${SOURCE_KINDS.join(' | ')}`);
    source = 'none';
  }

  const ticketsFile = optionalString(board.tickets_file, 'board.tickets_file', errors) ?? DEFAULT_TICKETS_FILE;
  const wiql = optionalString(board.wiql, 'board.wiql', errors);
  const bugWiqlSet = optionalString(board.bug_wiql, 'board.bug_wiql', errors);
  let bugWiql: string | null = null;

  // --- source-specific checks
  if (source !== 'none') {
    if (wiql === null) { unconfigured.push(`board.wiql: required for the ${source} source (e.g. SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = 'User Story' AND [System.IterationPath] = @CurrentIteration ORDER BY [System.Id])`); }
    else if (bugWiqlSet !== null) { bugWiql = bugWiqlSet; }
    else {
      bugWiql = deriveBugWiql(wiql);
      if (bugWiql !== null) { derived.push({ key: 'board.bug_wiql', value: bugWiql, from: 'board.wiql' }); }
      else { warnings.push('board.bug_wiql: board.wiql has an OR / NOT or several [System.WorkItemType] clauses, so no bug query is derived and the sprint\'s own bug rows are not read (the Bugs view says "not checked"); set board.bug_wiql'); }
    }
  }

  // --- ticket key
  let ticketKeyPattern = new RegExp(DEFAULT_TICKET_KEY_PATTERN);
  const patternRaw = optionalString(board.ticket_key_pattern, 'board.ticket_key_pattern', errors);
  if (patternRaw !== null) {
    try { ticketKeyPattern = new RegExp(patternRaw); }
    catch (err) { errors.push(`board.ticket_key_pattern: not a valid regular expression (${(err as Error).message})`); }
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
  if (testPlanId !== null && !/^\d+$/.test(testPlanId)) { errors.push(`AZURE_DEVOPS_TEST_PLAN_ID: "${testPlanId}" is not a test plan id (digits only)`); }
  const trackerHost = adoOrg === null ? null : `https://dev.azure.com/${encodeURIComponent(adoOrg)}`;
  derived.push(
    { key: 'environment', value: environment, from: 'testing.default_env' },
    { key: 'mainline', value: mainline, from: 'git_strategy.branches.production' },
    { key: 'requiredApprovals', value: requiredApprovals, from: 'git_strategy.policy.require_pr_reviews' },
    { key: 'adoProject', value: adoProject, from: 'AZURE_DEVOPS_PROJECT' },
    { key: 'testPlanId', value: testPlanId, from: 'AZURE_DEVOPS_TEST_PLAN_ID' },
    { key: 'trackerHost', value: trackerHost, from: 'AZURE_DEVOPS_ORG' },
  );
  if (source !== 'none' && adoProject === null) { unconfigured.push(`AZURE_DEVOPS_PROJECT: required for the ${source} source (a non-secret variable)`); }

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
      ticketKeyPattern,
      qaOwnerField,
      adoProject,
      testPlanId,
      environment,
      mainline,
      requiredApprovals,
      trackerHost,
      timezone,
      statuses,
      statusMap: built.map,
      people,
      evidenceHosts,
      brand: { name: brandName, logo },
    },
    derived,
    warnings,
  };
}

/** Load `project.yaml` from a checkout, then resolve against the environment. */
export function loadBoardConfig(repoRoot: string = process.cwd(), env: Readonly<Record<string, string | undefined>> = process.env): BoardConfigResult {
  const yamlPath = join(repoRoot, PROJECT_YAML);
  if (!existsSync(yamlPath)) { return { state: 'invalid', errors: [`${PROJECT_YAML} not found under ${repoRoot}`] }; }
  let root: unknown;
  try { root = parseYaml(readFileSync(yamlPath, 'utf8')); }
  catch (err) { return { state: 'invalid', errors: [`${PROJECT_YAML}: does not parse (${(err as Error).message})`] }; }
  return resolveBoardConfig(root, PROJECT_YAML, env);
}
