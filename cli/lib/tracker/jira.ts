/**
 * @fileoverview The Jira adapter of the tracker port: `jira-xray` and `jira-native` behind ONE
 * `TrackerPort & ResultsPort`, over the restored stack and never a second Jira client.
 *
 * The port has no provider in it, so this file is where Jira's vocabulary meets it:
 *
 *   health                 `GET /rest/api/3/project/{key}` through the injected `Transport`
 *   readItems              `issuesByKey` (jira-common: one chunked JQL search)
 *   queryItems             `searchAll` (jira-common: the token-paged JQL search)
 *   searchItems            the same paged search, over the JQL this file assembles from the criteria
 *   statesOf               `.agents/jira-workflows.json`, the mirror `statusSlug` reads
 *   listCases (jira-xray)  `TEST_PLAN_TESTS_QUERY` (jira-xray) and `QUERIES.getTestSet`
 *   listCases (jira-native) `linkedOfType` on the container: that modality's only membership
 *   readCase               `GET /rest/api/3/issue/{key}` + `QUERIES.getTest` (the Xray steps)
 *   createCase (jira-xray) `MUTATIONS.createTest` then `MUTATIONS.addTestStep`, one per step
 *   createCase (jira-native) `buildJiraFields` + `POST /rest/api/3/issue`
 *   updateCaseSteps        `QUERIES.getTest` + `MUTATIONS.deleteTestStep` / `addTestStep`
 *   comment / recordResult `POST /rest/api/3/issue/{key}/comment` (an ADF body)
 *   link                   `buildIssueLinkPayload` + `POST /rest/api/3/issueLink`
 *   writeState             `GET`/`POST /rest/api/3/issue/{key}/transitions`
 *   attach                 `POST /rest/api/3/issue/{key}/attachments` (multipart, see the note below)
 *   trail.read             `GET /rest/api/3/issue/{key}?fields=attachment` + `…/comment` + `…/remotelink`
 *   trail.reference        `POST /rest/api/3/issue/{key}/remotelink`
 *
 * TWO THINGS THIS TRACKER CANNOT DO THROUGH THE RESTORED `Transport`, named rather than bent:
 *
 * 1. The `test_status` FIELD WRITE of `tests/utils/jiraSync.ts` (and `fields.parent`): both are
 *    `PUT /rest/api/3/issue/{key}`, a verb `Transport.jira` does not carry. `recordResult` writes
 *    the port's structured result comment instead — the same rule the `azure-devops` adapter
 *    follows (`./results-comment.ts`), so a run is recorded once and never twice.
 * 2. The Xray REST v2 execution import of `tests/utils/jiraSync.ts` (STP_EXECUTION_KEY /
 *    RTP_KEY): that endpoint is not the restored `Transport` (GraphQL) and not the Jira REST
 *    door either, so this adapter carries neither knob.
 *
 * THE ATTACHMENT UPLOAD IS THE ONE REQUEST THIS FILE MAKES ITSELF. Jira takes an attachment as
 * `multipart/form-data` with `X-Atlassian-Token: no-check`, and `Transport.jira` sends JSON only
 * (`cli/lib/sprint-source/transport.ts`). Rather than peg that on every caller, the adapter owns
 * the upload: the host and the Basic header come from `jiraAuth()` — the same resolver the
 * Transport uses for `health` and `comment` — and the request mirrors the one the restored
 * `jira-attach-media.ts` helper makes against the same endpoint (a `file` field of one
 * `FormData`, the two headers above). `upload` injects the door and the credentials (a test
 * replaces both), and `uploadAttachment` still overrides the whole call.
 *
 * Ids are Jira keys (`PROJ-123`): any other shape is refused before a call, by name. Every
 * refusal leaves as `TrackerError`, so a consumer tells "not configured" from "not found" from
 * "this tracker does not do that" by `code`, never by reading a message.
 */

import type { Catalogs, WorkflowCatalog } from '../sprint-source/config.ts';
import type { JiraIssue } from '../sprint-source/jira-common.ts';
import type { JiraAuth, Transport } from '../sprint-source/transport.ts';
import type { CaseInput, ItemTrail, LinkKind, ResultDetail, ResultsPort, SearchCriteria, TrackerAttachment, TrackerCase, TrackerItem, TrackerPort, TrailPort } from './port.ts';

import { MUTATIONS, QUERIES } from '../../xray/lib/graphql.ts';
import { buildJiraFields } from '../../xray/lib/jira-fields.ts';
import { buildIssueLinkPayload } from '../../xray/lib/jira.ts';
import { issueTypeNames, LINK_TYPES_CATALOG, WORKFLOWS_CATALOG } from '../sprint-source/config.ts';
import { issuesByKey, linkedOfType, searchAll } from '../sprint-source/jira-common.ts';
import { TEST_PLAN_TESTS_QUERY } from '../sprint-source/jira-xray.ts';
import { jiraAuth } from '../sprint-source/transport.ts';
import { TEST_CASE_TYPE, TrackerError } from './port.ts';
import { buildResultComment, hasResultMarker } from './results-comment.ts';

/** The two Jira modalities the restored stack serves; the port's `name` is one of them. */
export type JiraModality = 'jira-xray' | 'jira-native';

/** The `board:` slice of `BoardConfig` this adapter reads (a `BoardConfig` satisfies it). */
export interface JiraBoardSlice {
  /** `issue_tracker.atlassian_url`: reported by `health`, never a call's host — the Transport resolves that. */
  jiraHost?: string | null
  /** `project.project_key`: the Jira project every write names. */
  projectKey?: string | null
  /** The `.agents/jira-*.json` mirrors: statuses, issue types, field ids and link types live there. */
  catalogs: Catalogs
}

export interface JiraTrackerOptions {
  /** The restored transport: Jira REST plus Xray GraphQL, the only door to the network. */
  transport: Transport
  config: JiraBoardSlice
  /** Overrides `config.projectKey`; `''` is the unconfigured state the contract suite has to see. */
  project?: string
  /** Which modality this instance serves; `jira-xray` (a TMS with Test Plans and steps) by default. */
  modality?: JiraModality
  /**
   * Overrides the whole attachment upload: a caller that already owns a multipart uploader (a
   * test, a script) hands it over and `attach` never builds a request of its own.
   */
  uploadAttachment?: (key: string, file: { name: string, bytes: Uint8Array }) => Promise<string>
  /**
   * The attachment upload's own door: the host and Basic header (`jiraAuth` by default, the same
   * credentials `health` and `comment` reach the site with) and the HTTP client (`fetch` by
   * default, a fake endpoint in a test). Without credentials and without `uploadAttachment`,
   * `attach` refuses by name rather than reporting a file it never sent.
   */
  upload?: JiraUploadSlice
}

/** The two things the multipart upload needs, injectable so a test needs no site and no token. */
export interface JiraUploadSlice {
  /** Resolves the host and the Basic header; may throw naming the variables that are missing. */
  auth: () => JiraAuth
  /** The one HTTP door: `fetch` live, a fake endpoint in a test. */
  fetch?: typeof fetch
}

/** A Jira key: `PROJ-123`, the value `@atc('<key>')` carries. */
const KEY_PATTERN = /^[A-Z][A-Z0-9_]+-\d+$/;
/** How Jira words a missing issue, so a read can answer `null` instead of an error. */
const NOT_FOUND = /does not exist|not found|\b404\b/i;
/** Rows per Xray page and per JQL page: the chunk both readers take. */
const PAGE = 100;
/**
 * The fields every item read asks for: `labels` is the one Jira field with a port twin (`tags`),
 * and `issuelinks` is the one the port's `links` come from.
 */
const ITEM_FIELDS = ['summary', 'status', 'issuetype', 'labels', 'description', 'updated', 'issuelinks'];

/**
 * The port's edge, as the `.agents/jira-link-types.json` slug it is written with
 * (`agentic-qa-core/references/traceability-linking.md` §2). A `child` / `parent` edge needs a
 * hierarchy link type the instance declares: Jira has no built-in one and the parent FIELD is a
 * `PUT`, which the Transport does not carry.
 */
const LINK_SLUGS: Record<LinkKind, string> = {
  'tests': 'test',
  'tested-by': 'test',
  'related': 'relates',
  'child': 'child',
  'parent': 'parent',
};

/** The kinds whose SUBJECT is the other issue: the verb is the one `to` performs. */
const REVERSED: ReadonlySet<LinkKind> = new Set<LinkKind>(['tested-by', 'parent']);

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * A Jira timestamp (`2026-01-15T20:30:00.000-0500`) as UTC ISO, so a board comparing ISO strings
 * reads the offset right. `jira-common.ts` normalizes the same way for its own rows; the helper
 * stays private there, and the port's `updatedAt` has to be an ISO instant either way.
 */
function utcIso(at: string | null): string | null {
  if (at === null) { return null; }
  const ms = Date.parse(at.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(ms) ? at : new Date(ms).toISOString();
}

/**
 * Jira Cloud v3 stores rich text as ADF (a document tree), and the port's `description` is the
 * plain text of it. A value that is already a string (an instance answering v2 shapes) is
 * returned as it came, never re-parsed.
 */
function adfText(value: unknown): string | null {
  if (value === null || value === undefined) { return null; }
  if (typeof value === 'string') { return text(value); }
  const parts: string[] = [];
  const walk = (node: unknown): void => {
    if (!isRecord(node)) { return; }
    if (typeof node.text === 'string') { parts.push(node.text); }
    if (Array.isArray(node.content)) { node.content.forEach(walk); }
  };
  walk(value);
  const joined = parts.join(' ').replace(/\s+/g, ' ').trim();
  return joined === '' ? null : joined;
}

/**
 * A comment body as ADF: one paragraph per blank-line-separated block, a `hardBreak` per line.
 * Jira Cloud v3 rejects a comment sent as a plain string, and this keeps the body the caller
 * wrote instead of re-rendering it (the result comment's marker has to survive verbatim).
 */
function adf(text: string): Record<string, unknown> {
  const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/).map(block => block.trim()).filter(block => block !== '');
  const content = blocks.map((block) => {
    const nodes: unknown[] = [];
    block.split('\n').forEach((line, index) => {
      if (index > 0) { nodes.push({ type: 'hardBreak' }); }
      if (line !== '') { nodes.push({ type: 'text', text: line }); }
    });
    return { type: 'paragraph', content: nodes.length === 0 ? [{ type: 'text', text: ' ' }] : nodes };
  });
  return { type: 'doc', version: 1, content: content.length === 0 ? [{ type: 'paragraph', content: [] }] : content };
}

/**
 * A stored ADF document as the plain text that was written: one `\n` per `hardBreak`, one blank
 * line between blocks, so a line a caller wrote is still a line when a read gives it back (the
 * deep link a comment carries is compared line by line).
 */
function adfPlain(value: unknown): string {
  if (typeof value === 'string') { return value.replace(/\r\n/g, '\n').trim(); }
  const render = (node: unknown): string => {
    if (!isRecord(node)) { return ''; }
    if (node.type === 'hardBreak') { return '\n'; }
    if (typeof node.text === 'string') { return node.text; }
    const children = Array.isArray(node.content) ? node.content : [];
    const body = children.map(render).join('');
    return node.type === 'paragraph' || node.type === 'heading' || node.type === 'listItem' || node.type === 'codeBlock'
      ? `${body}\n\n`
      : body;
  };
  return render(value).replace(/\n{3,}/g, '\n\n').trim();
}

/** The MIME type an upload declares, by extension; a file this table does not know goes as bytes. */
const MIME_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  txt: 'text/plain',
  log: 'text/plain',
  zip: 'application/zip',
};

function mimeOf(name: string): string {
  const dot = name.lastIndexOf('.');
  const extension = dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  return MIME_TYPES[extension] ?? 'application/octet-stream';
}

interface XrayStep { id?: string, action?: string, data?: string, result?: string }

interface XrayTestRow {
  issueId?: string
  steps?: XrayStep[]
  jira?: { key?: string, summary?: string }
}

interface XrayMemberRow { issueId?: string, jira?: { key?: string, summary?: string } }

interface StepInput { action: string, data: string, result: string }

/**
 * The port's plain steps (`N. action|expected`) as Xray's inputs. A third cell is Xray's `data`
 * (the operand a data-driven step carries), the shape `bun xray test add-step` already parses.
 */
function parseSteps(steps: string): StepInput[] {
  return steps
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map((line) => {
      const parts = line.replace(/^\d+\.\s*/, '').split('|').map(part => part.trim());
      const action = parts[0] ?? '';
      return parts.length >= 3
        ? { action, data: parts[1] ?? '', result: parts[2] ?? '' }
        : { action, data: '', result: parts[1] ?? '' };
    });
}

/** Xray's steps as the port's plain form: one `N. action|expected` line each, `data` folded in. */
function stepsFromXray(steps: readonly XrayStep[]): string | null {
  const lines = steps.map((step, index) => {
    const action = text(step.action) ?? '';
    const expected = text(step.result) ?? text(step.data) ?? '';
    return `${index + 1}. ${action}${expected === '' ? '' : `|${expected}`}`;
  });
  return lines.length === 0 ? null : lines.join('\n');
}

/**
 * The keys one issue links to, in both directions and whatever the link type: Jira answers an
 * issue's links as `issuelinks`, each with the inward and the outward side, and the port's
 * `links` is the neutral list a consumer classifies later.
 */
function linkedKeysOf(fields: Record<string, unknown>): string[] {
  const links = Array.isArray(fields.issuelinks) ? fields.issuelinks : [];
  const keys: string[] = [];
  for (const link of links) {
    if (!isRecord(link)) { continue; }
    for (const side of ['inwardIssue', 'outwardIssue']) {
      const linked = link[side];
      const key = isRecord(linked) ? text(linked.key) : null;
      if (key !== null && !keys.includes(key)) { keys.push(key); }
    }
  }
  return keys;
}

/** One Jira issue as the port's item; `areaPath` is Azure DevOps vocabulary, so it is `null`. */
function toItem(issue: JiraIssue): TrackerItem {
  const fields = (issue.fields ?? {}) as Record<string, unknown>;
  const type = isRecord(fields.issuetype) ? text(fields.issuetype.name) : null;
  const state = isRecord(fields.status) ? text(fields.status.name) : null;
  const labels = Array.isArray(fields.labels) ? fields.labels.map(text).filter((label): label is string => label !== null) : [];
  return {
    id: issue.key,
    type: type ?? '',
    title: text(fields.summary) ?? issue.key,
    state: state ?? '',
    tags: labels,
    areaPath: null,
    description: adfText(fields.description),
    updatedAt: utcIso(text(fields.updated)),
    links: linkedKeysOf(fields),
  };
}

/**
 * The caller's criteria as JQL: the project every read is scoped to, one clause per criterion,
 * and a stable order. `type` resolves the port's canonical `Test Case` to the issue types this
 * project calls a Test (its catalog first, `Test` otherwise); any other value is the tracker's
 * own type name. An empty criterion set is refused: a search with no clause would read the
 * whole project.
 */
function searchJql(project: string, criteria: SearchCriteria, testTypeNames: ReadonlySet<string>): string {
  const quote = (value: string): string => `"${value.replace(/"/g, '\\"')}"`;
  const parts: string[] = [`project = ${quote(project)}`];
  const type = text(criteria.type);
  const tag = text(criteria.tag);
  const iteration = text(criteria.iteration);
  const free = text(criteria.text);
  if (type !== null) {
    const names = type.toLowerCase() === TEST_CASE_TYPE.toLowerCase() ? [...testTypeNames] : [type];
    parts.push(`issuetype in (${names.map(quote).join(', ')})`);
  }
  if (tag !== null) { parts.push(`labels = ${quote(tag)}`); }
  if (iteration !== null) { parts.push(`sprint = ${quote(iteration)}`); }
  if (free !== null) { parts.push(`text ~ ${quote(free)}`); }
  if (parts.length === 1) {
    throw new TrackerError('refused', 'searchItems needs at least one criterion (type, tag, iteration or text): an empty search would read the whole project');
  }
  return `${parts.join(' AND ')} ORDER BY key`;
}

/** The statuses a work type declares in the workflow mirror, deduplicated, in catalog order. */
function statusesOfType(catalog: WorkflowCatalog | null, type: string): string[] {
  if (catalog === null) {
    throw new TrackerError('unconfigured', `${WORKFLOWS_CATALOG} is not there: Jira's statuses are per work type, and the mirror is where this adapter reads them (run \`bun run jira:sync-workflows\`, then set issue_tracker: jira).`);
  }
  const wanted = type.trim().toLowerCase();
  const statuses: string[] = [];
  for (const workType of Object.values(catalog)) {
    if ((workType?.jira_issue_type?.name ?? '').toLowerCase() !== wanted) { continue; }
    for (const status of Object.values(workType.statuses ?? {})) {
      const name = text(status?.name);
      if (name !== null && !statuses.includes(name)) { statuses.push(name); }
    }
  }
  if (statuses.length === 0) {
    const types = [...new Set(Object.values(catalog).map(entry => text(entry?.jira_issue_type?.name)).filter((name): name is string => name !== null))];
    throw new TrackerError('refused', `${JSON.stringify(type)} is not a work type in ${WORKFLOWS_CATALOG}: it catalogues ${types.length === 0 ? 'no work type' : types.map(name => `"${name}"`).join(', ')}`);
  }
  return statuses;
}

/**
 * The state's canonical display name: the catalog's status name when a slug or a name matches,
 * else the value as given. It is how `writeState('closed')` reaches a workflow whose status is
 * called `Closed`, without the caller having to know which of the two it holds.
 */
function stateName(catalog: WorkflowCatalog | null, state: string): string {
  const wanted = state.trim().toLowerCase();
  const entries = Object.entries(catalog ?? {}).flatMap(([, workType]) => Object.entries(workType?.statuses ?? {}));
  const named = entries.find(([, status]) => (status?.name ?? '').toLowerCase() === wanted);
  if (named !== undefined) { return text(named[1]?.name) ?? state.trim(); }
  const slugged = entries.find(([slug]) => slug.toLowerCase() === wanted);
  return slugged === undefined ? state.trim() : text(slugged[1]?.name) ?? state.trim();
}

/**
 * The upload `attach` performs when nothing is injected: Jira's attachment endpoint, the request
 * the restored `jira-attach-media.ts` helper makes — one `multipart/form-data` with a `file`
 * field, `X-Atlassian-Token: no-check` (Jira's own CSRF gate for an upload) and the Basic header
 * `jiraAuth()` resolves. Returns the attachment's content URL, or its id when it answers none.
 */
async function uploadAttachmentFile(
  key: string,
  file: { name: string, bytes: Uint8Array },
  slice: JiraUploadSlice | undefined,
): Promise<string> {
  const auth = (slice?.auth ?? jiraAuth)();
  const send = slice?.fetch ?? fetch;
  // A copy over a plain ArrayBuffer: the bytes of a larger buffer are not themselves a `BlobPart`.
  const bytes = new Uint8Array(file.bytes.byteLength);
  bytes.set(file.bytes);
  const form = new FormData();
  form.append('file', new File([bytes], file.name, { type: mimeOf(file.name) }), file.name);
  const response = await send(`${auth.baseUrl}/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, {
    method: 'POST',
    headers: { 'Authorization': auth.header, 'X-Atlassian-Token': 'no-check' },
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new TrackerError('unavailable', `attachment upload of ${file.name} failed: HTTP ${response.status}${detail === '' ? '' : ` — ${detail.slice(0, 300)}`}`);
  }
  const answered = await response.json().catch(() => null) as unknown;
  const row = Array.isArray(answered) ? answered[0] : answered;
  const url = isRecord(row) ? text(row.content) ?? text(row.id) : null;
  if (url === null) {
    throw new TrackerError('unavailable', `${key}: the site accepted ${file.name} and answered neither a content URL nor an id, so the attachment cannot be named in a comment: read ${key} back before it is used`);
  }
  return url;
}

export function createJiraTracker(options: JiraTrackerOptions): TrackerPort & ResultsPort {
  const { transport } = options;
  const modality: JiraModality = options.modality ?? 'jira-xray';
  const catalogs = options.config.catalogs;
  const project = ((options.project ?? options.config.projectKey) ?? '').trim();
  const host = text(options.config.jiraHost ?? null);
  /** The issue type names a Test carries here; the catalog first, the stock name otherwise. */
  const testTypeNames = issueTypeNames(catalogs.workflows, ['test_case'], ['Test']);
  const testTypeLabel = [...testTypeNames].map(name => `"${name}"`).join(' or ');
  /** The link type name a `test` edge is written with, when the catalog declares one. */
  const testLink = catalogs.linkTypes?.test?.name ?? null;

  /** The project every call names; a tracker without one refuses rather than querying at random. */
  function requireProject(): string {
    if (project === '') {
      throw new TrackerError('unconfigured', `project.project_key is not set: the ${modality} tracker needs the Jira project key (issue_tracker: jira in .agents/project.yaml), then restart the agent session.`);
    }
    return project;
  }

  function requireKey(id: string, what = 'issue'): string {
    if (typeof id !== 'string' || !KEY_PATTERN.test(id)) {
      throw new TrackerError('refused', `${JSON.stringify(id)} is not a Jira ${what} key: Jira ids are keys like PROJ-123 (the value in @atc('<key>'))`);
    }
    return id;
  }

  /** One Jira REST call, its failure named `unavailable` so a signed-out or broken site never reads as an empty answer. */
  async function rest<T>(path: string, body?: unknown): Promise<T> {
    try {
      return await transport.jira<T>(path, body);
    }
    catch (error) {
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  /** The same, answering `null` when the tracker says the id names nothing. */
  async function restOrNull<T>(path: string): Promise<T | null> {
    try {
      return await transport.jira<T>(path);
    }
    catch (error) {
      if (NOT_FOUND.test(reasonOf(error))) { return null; }
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  async function xrayGraphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    try {
      return await transport.xray<T>(query, variables);
    }
    catch (error) {
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  async function readIssues(keys: readonly string[], fields: readonly string[]): Promise<JiraIssue[]> {
    if (keys.length === 0) { return []; }
    try {
      return await issuesByKey(transport, keys, fields);
    }
    catch (error) {
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  async function search(jql: string, fields: readonly string[]): Promise<JiraIssue[]> {
    try {
      return await searchAll(transport, jql, fields);
    }
    catch (error) {
      throw new TrackerError('unavailable', reasonOf(error));
    }
  }

  /**
   * One issue, read by key through `GET /rest/api/3/issue/{key}`: exact and immediate, where the
   * JQL search a batch read uses can lag a just-created issue. `null` when the key names nothing.
   */
  async function issueByKey(key: string, fields: readonly string[]): Promise<JiraIssue | null> {
    const data = await restOrNull<JiraIssue>(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields.join(',')}`);
    return isRecord(data) ? data as unknown as JiraIssue : null;
  }

  /** The numeric issueId Xray addresses a container by; Xray GraphQL takes nothing else. */
  async function numericId(key: string, what: string): Promise<string> {
    const issue = await issueByKey(key, ['key']);
    const id = text(issue?.id);
    if (id === null) {
      throw new TrackerError('not-found', `${key}: no such ${what} on this Jira site (a missing key and an unreadable ${what} look the same here, and both mean nothing to address)`);
    }
    return id;
  }

  /** One Test as Xray holds it: its numeric issueId and its steps. */
  async function xrayTest(key: string): Promise<{ issueId: string | null, steps: XrayStep[] }> {
    const data = await xrayGraphql<{ getTests?: { results?: XrayTestRow[] } }>(QUERIES.getTest, { jql: `key = "${key}"` });
    const row = data.getTests?.results?.[0];
    return { issueId: text(row?.issueId), steps: Array.isArray(row?.steps) ? row.steps : [] };
  }

  /** Adds the port's plain steps one by one: Xray drops inline steps on `createTest` (`cli/xray/commands/test.ts`). */
  async function addSteps(issueId: string, steps: string): Promise<number> {
    const parsed = parseSteps(steps);
    for (const step of parsed) {
      await xrayGraphql(MUTATIONS.addTestStep, { issueId, step });
    }
    return parsed.length;
  }

  /** The members of an Xray Test Plan, every page of them. */
  async function xrayPlanMembers(planKey: string): Promise<string[]> {
    const planId = await numericId(planKey, 'Test Plan');
    const keys: string[] = [];
    for (let start = 0; ; start += PAGE) {
      const data = await xrayGraphql<{ getTestPlan?: { tests?: { total?: number, results?: XrayMemberRow[] } } }>(TEST_PLAN_TESTS_QUERY, {
        issueId: planId,
        limit: PAGE,
        start,
      });
      const page = data.getTestPlan?.tests?.results ?? [];
      for (const row of page) {
        const key = text(row.jira?.key);
        if (key !== null && !keys.includes(key)) { keys.push(key); }
      }
      if (page.length < PAGE || keys.length >= (data.getTestPlan?.tests?.total ?? keys.length)) { return keys; }
    }
  }

  /** The members of an Xray Test Set: one read, refused rather than truncated past its page. */
  async function xraySetMembers(setKey: string): Promise<string[]> {
    const setId = await numericId(setKey, 'Test Set');
    const data = await xrayGraphql<{ getTestSet?: { tests?: { total?: number, results?: XrayMemberRow[] } } }>(QUERIES.getTestSet, { issueId: setId });
    const members = data.getTestSet?.tests;
    const rows = members?.results ?? [];
    const total = members?.total ?? rows.length;
    if (total > rows.length) {
      throw new TrackerError('unavailable', `${setKey} holds ${total} tests and one Test Set read returns ${rows.length}: list its Test Plan instead of half a set`);
    }
    return rows.map(row => text(row.jira?.key)).filter((key): key is string => key !== null);
  }

  /**
   * The cases of a container, in membership order, readable through a plan or a set:
   * `linkedOfType` is the jira-native answer (a plain Jira Plan holds its tests as `test` links),
   * Xray's plan and set reads are the jira-xray one.
   */
  async function containerMembers(containerKey: string, isSet: boolean): Promise<string[]> {
    if (modality === 'jira-xray') {
      return isSet ? xraySetMembers(containerKey) : xrayPlanMembers(containerKey);
    }
    const [container] = await readIssues([containerKey], ['summary', 'issuelinks']);
    if (container === undefined) {
      throw new TrackerError('not-found', `${containerKey}: no such ${isSet ? 'Test Set' : 'Test Plan'} on this Jira site`);
    }
    return linkedOfType(container, testTypeNames, testLink).map(member => member.key);
  }

  /** Membership keys as port cases; a listing carries membership, never the body. */
  async function casesOf(keys: readonly string[], planId: string | null): Promise<TrackerCase[]> {
    const items = (await readIssues(keys, ITEM_FIELDS)).map(toItem);
    const byKey = new Map(items.map(item => [item.id, item]));
    const ordered = keys.map(key => byKey.get(key)).filter((item): item is TrackerItem => item !== undefined);
    return ordered.map(item => ({ ...item, steps: null, testPlanId: planId }));
  }

  /** The one comment write, shared by `comment` and `recordResult`. */
  async function addComment(key: string, body: string): Promise<void> {
    await rest(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`, { body: adf(body) });
  }

  return {
    name: modality,

    async health() {
      if (project === '') {
        return { ok: false, project, detail: 'project.project_key is not set: name the Jira project key in .agents/project.yaml (issue_tracker: jira, project.project_key), then restart the agent session.' };
      }
      try {
        const data = await transport.jira<{ name?: string }>(`/rest/api/3/project/${encodeURIComponent(project)}`);
        const name = text(isRecord(data) ? data.name : null);
        const where = host === null
          ? ' (issue_tracker.atlassian_url is not set: the Transport resolves the site itself)'
          : ` on ${host}`;
        return { ok: true, project, detail: `the Jira project "${project}" is readable${name === null ? '' : ` as "${name}"`}${where}` };
      }
      catch (error) {
        return { ok: false, project, detail: reasonOf(error) };
      }
    },

    async readItems(ids) {
      requireProject();
      const keys = ids.map(id => requireKey(id));
      if (keys.length === 0) { return []; }
      return (await readIssues(keys, ITEM_FIELDS)).map(toItem);
    },

    async queryItems(query, fields) {
      requireProject();
      if (typeof query !== 'string' || query.trim() === '') {
        throw new TrackerError('refused', 'query is empty: a JQL query is required (e.g. \'project = PROJ AND issuetype = Story\')');
      }
      return (await search(query, fields === undefined ? ITEM_FIELDS : fields)).map(toItem);
    },

    async searchItems(criteria) {
      const projectName = requireProject();
      if (criteria === null || typeof criteria !== 'object') {
        throw new TrackerError('refused', 'searchItems needs a criteria object: type, tag, iteration or text');
      }
      const limit = criteria.limit;
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
        throw new TrackerError('refused', `${JSON.stringify(limit)} is not a row limit: a search limit is a positive integer`);
      }
      const items = (await search(searchJql(projectName, criteria, testTypeNames), ITEM_FIELDS)).map(toItem);
      return limit === undefined ? items : items.slice(0, limit);
    },

    async statesOf(type) {
      requireProject();
      if (typeof type !== 'string' || type.trim() === '') {
        throw new TrackerError('refused', 'statesOf needs a Jira issue type name (e.g. "Test")');
      }
      return statusesOfType(catalogs.workflows, type);
    },

    async listCases(ref) {
      requireProject();
      const planAsk = (ref.planId ?? '').trim();
      const suiteAsk = (ref.suiteId ?? '').trim();
      if (planAsk === '' && suiteAsk === '') {
        throw new TrackerError('unconfigured', 'listCases needs the container whose membership holds the cases: pass { planId } for a Test Plan or { suiteId } for a Test Set.');
      }
      const isSet = suiteAsk !== '';
      const containerKey = requireKey(isSet ? suiteAsk : planAsk, isSet ? 'Test Set' : 'Test Plan');
      const members = await containerMembers(containerKey, isSet);
      return casesOf(members, planAsk === '' ? null : planAsk);
    },

    async readCase(id) {
      requireProject();
      const key = requireKey(id);
      const issue = await issueByKey(key, ITEM_FIELDS);
      if (issue === null) { return null; }
      const item = toItem(issue);
      if (!testTypeNames.has(item.type)) {
        throw new TrackerError('refused', `${key} is a "${item.type}", not a ${testTypeLabel}: readCase reads Tests only`);
      }
      const steps = modality === 'jira-xray' ? stepsFromXray((await xrayTest(key)).steps) : null;
      return { ...item, steps, testPlanId: null };
    },

    async createCase(input: CaseInput) {
      const projectName = requireProject();
      const title = typeof input.title === 'string' ? input.title.trim() : '';
      if (title === '') {
        throw new TrackerError('refused', 'a Test needs a title');
      }
      // The port's other three fields are Azure DevOps vocabulary: naming them beats guessing a Jira meaning.
      for (const field of ['priority', 'areaPath', 'iterationPath'] as const) {
        if (input[field] !== undefined && input[field] !== null) {
          throw new TrackerError('refused', `createCase(${title}) got ${field}: Jira has no ${field === 'priority' ? 'numeric priority' : field === 'areaPath' ? 'area path (use components)' : 'iteration path (use a sprint)'} to map it onto, so omit it for a Jira project`);
        }
      }
      const testTypeName = [...testTypeNames][0] ?? 'Test';
      const stepsText = typeof input.steps === 'string' && input.steps.trim() !== '' ? input.steps : null;
      if (modality === 'jira-native' && stepsText !== null) {
        throw new TrackerError('refused', `${title}: jira-native holds no steps — a plain Jira issue has no step container and this project did not select the Xray TMS (TMS_PROVIDER: xray), so the steps would be dropped in silence`);
      }

      const key = modality === 'jira-native'
        ? await createNativeTest(projectName, title, testTypeName)
        : await createXrayTest(projectName, title, stepsText);

      const written = await issueByKey(key, ITEM_FIELDS);
      if (written === null) {
        throw new TrackerError('unavailable', `${key}: Jira accepted the create and does not read the issue back, so the case is unverified: read ${key} before using it`);
      }
      const item = toItem(written);
      const steps = stepsText === null ? null : stepsFromXray((await xrayTest(key)).steps);
      return { ...item, steps, testPlanId: null };
    },

    async updateCaseSteps(id, steps) {
      requireProject();
      const key = requireKey(id);
      if (modality === 'jira-native') {
        throw new TrackerError('refused', `${key}: jira-native holds no steps — a plain Jira issue has no step container and this project did not select the Xray TMS (TMS_PROVIDER: xray), so there is nowhere to write them`);
      }
      if (typeof steps !== 'string' || steps.trim() === '') {
        throw new TrackerError('refused', `updateCaseSteps(${key}) needs the steps: one "N. action|expected" line each`);
      }
      const current = await xrayTest(key);
      if (current.issueId === null) {
        throw new TrackerError('not-found', `${key}: Xray holds no Test with that key, so it has no steps to replace`);
      }
      for (const step of current.steps) {
        const stepId = text(step.id);
        if (stepId !== null) { await xrayGraphql(MUTATIONS.deleteTestStep, { issueId: current.issueId, stepId }); }
      }
      const written = await addSteps(current.issueId, steps);
      const after = await xrayTest(key);
      if (after.steps.length !== written) {
        throw new TrackerError('unavailable', `${key}: Xray reports ${after.steps.length} steps after writing ${written}: read the case back before the steps are trusted`);
      }
    },

    async comment(id, body) {
      requireProject();
      const key = requireKey(id);
      if (typeof body !== 'string' || body.trim() === '') {
        throw new TrackerError('refused', `comment(${key}) needs a body: an empty comment is not history worth keeping`);
      }
      await addComment(key, body);
    },

    async attach(id, file) {
      requireProject();
      const key = requireKey(id);
      if (typeof file.name !== 'string' || file.name.trim() === '') {
        throw new TrackerError('refused', `attach(${key}) needs a file name: the attachment is named by it`);
      }
      // One refusal path: a thrown credential, a rejected request and a broken answer all leave
      // as `unavailable`, so a caller never reads a half-written attachment as a written one.
      try {
        if (options.uploadAttachment !== undefined) { return await options.uploadAttachment(key, file); }
        return await uploadAttachmentFile(key, file, options.upload);
      }
      catch (error) {
        if (error instanceof TrackerError) { throw error; }
        throw new TrackerError('unavailable', reasonOf(error));
      }
    },

    /**
     * What the issue carries: the `attachment` field, the comments (read as their plain text
     * again) and the remote links, the three reads a page's read-back needs.
     */
    trail: {
      async read(id: string): Promise<ItemTrail> {
        requireProject();
        const key = requireKey(id);
        const issue = await issueByKey(key, ['attachment']);
        if (issue === null) {
          throw new TrackerError('not-found', `${key}: no such issue on this Jira site (a missing key and an unreadable issue look the same here)`);
        }
        const fields = (issue.fields ?? {}) as Record<string, unknown>;
        const rows = Array.isArray(fields.attachment) ? fields.attachment : [];
        const attachments = rows
          .filter(isRecord)
          .map((row): TrackerAttachment | null => {
            const name = text(row.filename);
            const url = text(row.content);
            if (name === null || url === null) { return null; }
            const size = Number(row.size);
            return { name, url, size: row.size === undefined || Number.isNaN(size) ? null : size };
          })
          .filter((attachment): attachment is TrackerAttachment => attachment !== null);

        const commentData = await restOrNull<{ comments?: unknown[] }>(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`);
        const comments = (Array.isArray(commentData?.comments) ? commentData.comments : [])
          .filter(isRecord)
          .map(comment => adfPlain(comment.body))
          .filter(comment => comment !== '');

        const links = await restOrNull<unknown[]>(`/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`);
        const references = (Array.isArray(links) ? links : [])
          .filter(isRecord)
          .map(link => text(isRecord(link.object) ? link.object.url : null))
          .filter((url): url is string => url !== null);

        return { attachments, comments, references };
      },

      async reference(id: string, reference: { url: string, title?: string }): Promise<void> {
        requireProject();
        const key = requireKey(id);
        if (typeof reference.url !== 'string' || reference.url.trim() === '') {
          throw new TrackerError('refused', `reference(${key}) needs the URL to reference: an empty reference points nowhere`);
        }
        // A remote link is Jira's URL reference — the one thing `issueLink` cannot carry, since
        // that links two issues. Its `object.title` is required by the API, and a reference with
        // no title shows the URL, which is what it points at either way.
        await rest(`/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`, {
          object: { url: reference.url, title: text(reference.title ?? null) ?? reference.url },
        });
      },
    } satisfies TrailPort,

    async link(from, to, kind) {
      requireProject();
      const source = requireKey(from);
      const target = requireKey(to);
      const slug = LINK_SLUGS[kind];
      if (slug === undefined) {
        throw new TrackerError('refused', `${JSON.stringify(kind)} is not a link kind: use ${Object.keys(LINK_SLUGS).join(', ')}`);
      }
      const linkTypes = catalogs.linkTypes;
      if (linkTypes === null || linkTypes === undefined) {
        throw new TrackerError('unconfigured', `${LINK_TYPES_CATALOG} is not there: the Jira link type a "${kind}" edge is written with is catalogued there (run \`bun run jira:sync-workflows\`), and a made-up name is a 404 the caller cannot tell from a missing issue`);
      }
      const name = text(linkTypes[slug]?.name);
      if (name === null) {
        throw new TrackerError('refused', `this Jira instance declares no "${slug}" link type (${LINK_TYPES_CATALOG}): a "${kind}" edge cannot be written on it`);
      }
      // `from` performs the link type's outward verb, so it is the subject; `tested-by` and
      // `parent` name the verb `to` performs, and the subject is that side.
      const subject = REVERSED.has(kind) ? target : source;
      const object = subject === source ? target : source;
      await rest('/rest/api/3/issueLink', buildIssueLinkPayload(name, subject, object));
    },

    async writeState(id, state) {
      requireProject();
      const key = requireKey(id);
      if (typeof state !== 'string' || state.trim() === '') {
        throw new TrackerError('refused', `writeState(${key}) needs the state name: read the workflow's own states with statesOf(type) first`);
      }
      const target = stateName(catalogs.workflows, state);
      const data = await rest<{ transitions?: Array<{ id?: string, name?: string, to?: { name?: string } }> }>(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
      const transitions = Array.isArray(data?.transitions) ? data.transitions : [];
      const match = transitions.find(transition => text(transition.to?.name)?.toLowerCase() === target.toLowerCase());
      const transitionId = text(match?.id);
      if (transitionId === null) {
        const allowed = [...new Set(transitions.map(transition => text(transition.to?.name)).filter((name): name is string => name !== null))];
        throw new TrackerError('refused', `${key}: no transition from its current state reaches "${target}": the workflow allows ${allowed.length === 0 ? 'no transition from here' : allowed.map(name => `"${name}"`).join(', ')}`);
      }
      await rest(`/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id: transitionId } });
    },

    async recordResult(detail: ResultDetail) {
      requireProject();
      const key = requireKey(detail.caseId, 'Test');
      if (typeof detail.runId !== 'string' || detail.runId.trim() === '') {
        throw new TrackerError('refused', `${detail.caseId}: a result needs a runId, it is what makes the write idempotent`);
      }
      const issue = await issueByKey(key, ['issuetype']);
      if (issue === null) {
        throw new TrackerError('not-found', `${detail.caseId} does not exist in project ${project}: a result is recorded on a Test that exists`);
      }
      const item = toItem(issue);
      if (!testTypeNames.has(item.type)) {
        throw new TrackerError('refused', `${detail.caseId} is a "${item.type}", not a ${testTypeLabel}: a result is recorded on an existing Test, never on a ${item.type === '' ? 'issue of unknown type' : item.type}`);
      }
      const comments = await rest<{ comments?: unknown[] }>(`/rest/api/3/issue/${encodeURIComponent(key)}/comment`);
      if (hasResultMarker(comments, detail.runId)) {
        return { written: false, skipped: true, reason: `run ${detail.runId} is already recorded on ${detail.caseId}` };
      }
      await addComment(key, buildResultComment(detail));
      return { written: true, skipped: false, reason: null };
    },
  } satisfies TrackerPort & ResultsPort;

  /** A Test created through Xray: the mutation first, then one `addTestStep` per step. */
  async function createXrayTest(projectName: string, title: string, steps: string | null): Promise<string> {
    const created = await xrayGraphql<{ createTest?: { test?: { issueId?: string, jira?: { key?: string } } } }>(MUTATIONS.createTest, {
      testType: { name: 'Manual' },
      jira: buildJiraFields({ projectKey: projectName, summary: title }),
    });
    const key = text(created.createTest?.test?.jira?.key);
    const issueId = text(created.createTest?.test?.issueId);
    if (key === null || issueId === null) {
      throw new TrackerError('unavailable', `${projectName}: the Xray createTest mutation returned no ${key === null ? 'key' : 'issueId'}: read the project back before the Test is used`);
    }
    if (steps !== null) { await addSteps(issueId, steps); }
    return key;
  }

  /** A Test created through Jira REST: the jira-native modality, where the issue IS the Test. */
  async function createNativeTest(projectName: string, title: string, testTypeName: string): Promise<string> {
    const created = await rest<{ key?: string }>('/rest/api/3/issue', {
      fields: { ...buildJiraFields({ projectKey: projectName, summary: title }).fields, issuetype: { name: testTypeName } },
    });
    const key = text(created?.key);
    if (key === null) {
      throw new TrackerError('unavailable', `${projectName}: Jira accepted the create and returned no key: read the project back before the Test is used`);
    }
    return key;
  }
}
