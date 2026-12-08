/**
 * @fileoverview The Jira results side of the tracker port: `ResultsPort` over the two doors the
 * restored `tests/utils/jiraSync.ts` writes through, and over nothing else.
 *
 * A Jira project records an execution one of two ways, and which one is CONFIGURATION:
 *
 *   jira-xray     an Xray Cloud REST v2 import (`POST /api/v2/authenticate`, then
 *                 `POST /api/v2/import/execution`) using `XRAY_CLIENT_ID` /
 *                 `XRAY_CLIENT_SECRET`. The restored sync imported every test of the run in ONE
 *                 payload; the port is asked one case at a time, so the instance mints ONE Test
 *                 Execution on the first result and appends every later one to it, serialized so
 *                 four write-backs in flight cannot mint four executions.
 *   jira-native   the per-instance `test_status` field write (`PUT /rest/api/3/issue/{key}`) plus
 *                 the ADF execution comment (`POST /rest/api/3/issue/{key}/comment`) the restored
 *                 sync performs, over `ATLASSIAN_EMAIL` / `ATLASSIAN_API_TOKEN`.
 *
 * The structured result comment of `./results-comment.ts` is the FALLBACK, and only when the
 * modality's own door is not configured AND a comment writer was injected (`./index.ts` passes the
 * Jira tracker's `comment`). It is never a silent downgrade: the line naming what is missing is
 * printed before the comment is written, and without a writer the port refuses by name instead.
 *
 * WHAT THIS FILE COPIES FROM THE RESTORED `tests/utils/jiraSync.ts`, and must stay in step with
 * (`cli/` may not import from `tests/`, so these are copies, not calls; the historic source is
 * `git show origin/main:tests/utils/jiraSync.ts`, since the in-repo file is now a delegator):
 *
 *   - the Xray Cloud endpoint, the authenticate body (`client_id`/`client_secret`) and the
 *     import payload shape (`testExecutionKey`, else `info` + `tests`) — jiraSync.ts:185-252;
 *   - the RTR mint text (`RTR: Build#<id>: Regression Testing`, `testEnvironments`,
 *     optional `testPlanKey`) — jiraSync.ts:212-223;
 *   - the Test-Plan guard on the execution key: a key that names a Test Plan is refused, an
 *     unreadable type imports anyway, a plain Test only warns — jiraSync.ts:152-183;
 *   - the `test_status` field resolution and its write, and the per-test verdict comment
 *     (`KATA Execution - <status>`) with its error code block — jiraSync.ts:279-395.
 *
 * Two deliberate differences, both named rather than hidden: `Executions: <n>` is dropped from the
 * comment (a `ResultDetail` is ONE aggregate verdict and carries no execution list) and `Run:
 * <runId>` takes its place; and a non-2xx from the `test_status` write or the comment is a
 * refusal, where the restored path only warned and still counted a success.
 */

import type { FieldCatalog } from '../sprint-source/config.ts';
import type { JiraModality } from './jira.ts';
import type { ResultDetail, ResultOutcome, ResultsPort } from './port.ts';

import { resolveAtlassianInstance } from '../atlassian-instance.ts';
import { TrackerError } from './port.ts';
import { buildResultComment } from './results-comment.ts';

/** The Xray Cloud REST v2 base: the endpoint the restored write-back imports into. */
export const XRAY_API_V2 = 'https://xray.cloud.getxray.app/api/v2';
/** A Jira issue key: the value `@atc('PROJ-123')` carries. Digits (`12345`) are Azure DevOps. */
export const JIRA_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

/** The Xray run statuses the import takes; the restored payload only ever wrote the first two. */
const XRAY_STATUS: Readonly<Record<ResultOutcome, 'PASSED' | 'FAILED' | 'TODO'>> = {
  'PASSED': 'PASSED',
  'FAILED': 'FAILED',
  'NOT RUN': 'TODO',
  'BLOCKED': 'TODO',
  'DEFERRED': 'TODO',
};

/** The two values the `test_status` field carries; the sync already dropped the skipped ones. */
const NATIVE_STATUS: Readonly<Record<ResultOutcome, 'PASS' | 'FAIL'>> = {
  'PASSED': 'PASS',
  'FAILED': 'FAIL',
  'NOT RUN': 'FAIL',
  'BLOCKED': 'FAIL',
  'DEFERRED': 'FAIL',
};

/** The run's two context values, rendered in the Xray mint text and the execution comment. */
export interface JiraRunContext {
  environment: string
  buildId: string
}

export interface XraySettings {
  clientId: string
  clientSecret: string
  /** `XRAY_PROJECT_KEY`: the project a minted Test Execution lands in. */
  projectKey: string
  /** `STP_EXECUTION_KEY`: the RTR (or sprint-close STR) every result is imported into. */
  testExecutionKey: string
  /** `RTP_KEY`: linked to a minted execution, never to an existing one. */
  testPlanKey: string
}

export interface JiraRestSettings {
  /** The site host: `issue_tracker.atlassian_url` in `.agents/project.yaml`. */
  url: string
  user: string
  apiToken: string
  /** The per-instance id of the `test_status` field; `null` = the catalog has no slug either. */
  testStatusField: string | null
}

export interface JiraResultsOptions {
  /** Which door this instance writes through. */
  modality: JiraModality
  xray?: Partial<XraySettings> | null
  jira?: Partial<JiraRestSettings> | null
  run?: Partial<JiraRunContext> | null
  /** The structured-comment fallback's writer (the Jira tracker's `comment`); absent = refuse. */
  comment?: (caseId: string, body: string) => Promise<void>
  /** The fetch to use; `globalThis.fetch` live, a fake in a test. */
  fetch?: typeof fetch
}

const text = (value: string | null | undefined): string => (typeof value === 'string' ? value.trim() : '');

/** The Xray settings with every field present, so a check never reads `undefined`. */
function xrayOf(options: JiraResultsOptions): XraySettings {
  const xray = options.xray ?? {};
  return {
    clientId: text(xray.clientId),
    clientSecret: text(xray.clientSecret),
    projectKey: text(xray.projectKey),
    testExecutionKey: text(xray.testExecutionKey),
    testPlanKey: text(xray.testPlanKey),
  };
}

function restOf(options: JiraResultsOptions): JiraRestSettings {
  const jira = options.jira ?? {};
  return {
    url: text(jira.url).replace(/\/+$/, ''),
    user: text(jira.user),
    apiToken: text(jira.apiToken),
    testStatusField: text(jira.testStatusField) === '' ? null : text(jira.testStatusField),
  };
}

function runOf(options: JiraResultsOptions): JiraRunContext {
  return {
    environment: text(options.run?.environment) === '' ? 'local' : text(options.run?.environment),
    buildId: text(options.run?.buildId) === '' ? 'local' : text(options.run?.buildId),
  };
}

/** Whether this instance's own door (an Xray import, a `test_status` write) is configured. */
export function jiraResultsOwnsDoor(options: JiraResultsOptions): boolean {
  if (options.modality === 'jira-xray') {
    const xray = xrayOf(options);
    return xray.clientId !== '' && xray.clientSecret !== '' && (xray.testExecutionKey !== '' || xray.projectKey !== '');
  }
  const jira = restOf(options);
  return jira.url !== '' && jira.user !== '' && jira.apiToken !== '' && jira.testStatusField !== null;
}

/**
 * What is missing for this instance to write a native result, in one line naming the variables.
 *
 * Exported because `sync.ts` prints the same line: the fallback and the refusal must never word
 * the same gap two different ways.
 */
export function jiraResultsGap(options: JiraResultsOptions): string {
  if (options.modality === 'jira-xray') {
    const xray = xrayOf(options);
    const missing: string[] = [];
    if (xray.clientId === '') { missing.push('XRAY_CLIENT_ID'); }
    if (xray.clientSecret === '') { missing.push('XRAY_CLIENT_SECRET'); }
    if (missing.length > 0) {
      return `Missing X-Ray credentials. Check ${missing.join(' and ')}.`;
    }
    return 'XRAY_PROJECT_KEY is not set and STP_EXECUTION_KEY names no Test Execution: Xray cannot mint a Test Execution without a project.';
  }
  const jira = restOf(options);
  const missing: string[] = [];
  if (jira.url === '') { missing.push('`issue_tracker.atlassian_url`'); }
  if (jira.user === '') { missing.push('ATLASSIAN_EMAIL'); }
  if (jira.apiToken === '') { missing.push('ATLASSIAN_API_TOKEN'); }
  if (missing.length > 0) {
    return `Missing Atlassian credentials. Check ${missing.join(', ')} (see .env.example); the site host comes from .agents/project.yaml.`;
  }
  return 'Could not resolve the test status field. Regenerate the catalog with `bun run jira:sync-fields --force` so `.agents/jira-fields.json` carries a `test_status` slug, or set JIRA_TEST_STATUS_FIELD in .env to override it.';
}

/** The `test_status` field id: the `JIRA_TEST_STATUS_FIELD` override, else the catalog slug. */
export function testStatusFieldOf(fields: FieldCatalog | null | undefined, override?: string | null): string | null {
  const named = text(override);
  if (named !== '') { return named; }
  const fromCatalog = text(fields?.test_status?.id);
  return fromCatalog === '' ? null : fromCatalog;
}

/** The site host, resolved the way `jiraAuth` resolves it; empty when the project has not set one. */
function siteHost(): string {
  try {
    return resolveAtlassianInstance().baseUrl;
  }
  catch {
    return '';
  }
}

/** The Jira results inputs the process environment holds, by NAME only: no value is ever read. */
export function jiraResultsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  fields?: FieldCatalog | null,
): Omit<JiraResultsOptions, 'modality' | 'comment'> {
  return {
    xray: {
      clientId: text(env.XRAY_CLIENT_ID),
      clientSecret: text(env.XRAY_CLIENT_SECRET),
      projectKey: text(env.XRAY_PROJECT_KEY),
      testExecutionKey: text(env.STP_EXECUTION_KEY),
      testPlanKey: text(env.RTP_KEY),
    },
    jira: {
      url: siteHost(),
      user: text(env.ATLASSIAN_EMAIL),
      apiToken: text(env.ATLASSIAN_API_TOKEN),
      testStatusField: testStatusFieldOf(fields, env.JIRA_TEST_STATUS_FIELD),
    },
    run: { environment: text(env.TEST_ENV), buildId: text(env.BUILD_ID) },
  };
}

/** The comment one Xray test carries, in the restored `buildXrayTests` shape minus its count. */
function xrayComment(detail: ResultDetail): string {
  return [
    `KATA ATC: ${detail.reference ?? detail.caseId}`,
    `Run: ${detail.runId}`,
    `Duration: ${detail.durationMs ?? 0}ms`,
    `Last run: ${detail.executedAt}`,
    ...(detail.error === null ? [] : ['', 'Error:', detail.error]),
  ].join('\n');
}

/** The ADF comment one `test_status` write carries, in the restored `syncToJiraDirect` shape. */
function adfComment(detail: ResultDetail, status: string, run: JiraRunContext): unknown {
  return {
    body: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: `KATA Execution - ${status}`, marks: [{ type: 'strong' }] }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: `ATC: ${detail.reference ?? detail.caseId}\n` },
            { type: 'text', text: `Run: ${detail.runId}\n` },
            { type: 'text', text: `Duration: ${detail.durationMs ?? 0}ms\n` },
            { type: 'text', text: `Environment: ${run.environment}\n` },
            { type: 'text', text: `Build: ${run.buildId}\n` },
            { type: 'text', text: `Timestamp: ${detail.executedAt}` },
          ],
        },
        ...(detail.error === null
          ? []
          : [{ type: 'codeBlock', attrs: { language: 'text' }, content: [{ type: 'text', text: `Error:\n${detail.error}` }] }]),
      ],
    },
  };
}

/** An issue key, or the refusal that names the value: an id of the wrong shape is the caller's bug. */
function requireKey(caseId: string): string {
  if (!JIRA_KEY.test(caseId)) {
    throw new TrackerError('refused', `${JSON.stringify(caseId)} is not a Jira issue key (PROJ-123 shape, e.g. @atc('PROJ-123')): nothing was sent to Jira, and an @atc id must be the key of a Test that exists.`);
  }
  return caseId;
}

/**
 * One `ResultsPort` over the modality's own door, with the structured comment as the named fallback.
 *
 * Never throws at construction: a project that has not filled its variables yet resolves the port,
 * reads the report and only then hears what is missing (`jiraResultsGap`), which is what lets the
 * same resolution serve `doctor`, a dry run and a configured CI.
 */
export function createJiraResults(options: JiraResultsOptions): ResultsPort {
  const doFetch = options.fetch ?? globalThis.fetch;
  const run = runOf(options);
  const xray = xrayOf(options);
  const rest = restOf(options);
  /** The token and the execution every result of this run goes into: one per process, not per call. */
  const state = {
    token: null as string | null,
    executionKey: xray.testExecutionKey,
    guarded: false,
    /** A refusal the guard already made, so a bad execution key costs one read, not one per case. */
    refusal: null as TrackerError | null,
  };
  let queue: Promise<unknown> = Promise.resolve();

  /** Runs `task` after every queued one: Xray's import is batch-shaped, so its calls never overlap. */
  async function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    queue = next.then(() => undefined, () => undefined);
    return next;
  }

  function basicHeader(): string {
    return `Basic ${btoa(`${rest.user}:${rest.apiToken}`)}`;
  }

  /** The issue type of the target execution, or `null` when it cannot be read (diagnostic only). */
  async function issueTypeOf(key: string): Promise<string | null> {
    if (rest.url === '' || rest.user === '' || rest.apiToken === '') { return null; }
    try {
      const response = await doFetch(`${rest.url}/rest/api/3/issue/${encodeURIComponent(key)}?fields=issuetype`, {
        headers: { Authorization: basicHeader(), Accept: 'application/json' },
      });
      if (!response.ok) { return null; }
      const issue = await response.json() as { fields?: { issuetype?: { name?: string } } };
      return issue.fields?.issuetype?.name ?? null;
    }
    catch {
      return null;
    }
  }

  /**
   * The restored Plan-vs-Execution guard: results are written into a Test Execution only, so a key
   * that names a Test Plan is refused rather than imported into. An unreadable type imports anyway.
   */
  async function guardExecutionKey(key: string): Promise<void> {
    if (key === '') { return; }
    const issueType = await issueTypeOf(key);
    const kind = issueType?.toLowerCase() ?? '';
    if (issueType === null) {
      console.log(`[INFO] Could not read the issue type of ${key} (no Atlassian credentials, or Jira unreachable): importing without the Plan-vs-Execution check.`);
      return;
    }
    if (kind.includes('test plan')) {
      throw new TrackerError('refused', `STP_EXECUTION_KEY=${key} is a "${issueType}": that is the key OF a Plan (the RTP or the STP). Pass the key of the RTR (or the sprint-close STR) instead: the Test Execution this run imports into. A Test Plan derives its status from its Executions, so results are never written into one.`);
    }
    if (!kind.includes('test execution')) {
      console.warn(`[WARN] STP_EXECUTION_KEY=${key} is a "${issueType}", not a Test Execution. Importing anyway — Xray decides whether it accepts the target.`);
    }
  }

  async function authenticate(): Promise<string> {
    console.log('[AUTH] Authenticating with X-Ray Cloud...');
    const response = await doFetch(`${XRAY_API_V2}/authenticate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: xray.clientId, client_secret: xray.clientSecret }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new TrackerError('unavailable', `X-Ray authentication failed: ${response.status} ${detail}`.trim());
    }
    const token = await response.json() as unknown;
    if (typeof token !== 'string' || token === '') {
      throw new TrackerError('unavailable', 'X-Ray authentication returned no token: check XRAY_CLIENT_ID and XRAY_CLIENT_SECRET against the Xray Cloud site.');
    }
    return token;
  }

  /** The restored import, one test at a time, into the run's single Test Execution. */
  async function importToXray(detail: ResultDetail): Promise<{ written: boolean, skipped: boolean, reason: string | null }> {
    if (state.refusal !== null) { throw state.refusal; }
    if (!state.guarded) {
      try {
        await guardExecutionKey(state.executionKey);
        state.guarded = true;
      }
      catch (error) {
        if (error instanceof TrackerError) { state.refusal = error; }
        throw error;
      }
    }
    state.token ??= await authenticate();
    const tests = [{ testKey: detail.caseId, status: XRAY_STATUS[detail.outcome], comment: xrayComment(detail) }];
    const minted = state.executionKey === '';
    const payload = minted
      ? {
          info: {
            project: xray.projectKey,
            summary: `RTR: Build#${run.buildId}: Regression Testing`,
            description: 'Automated test execution via KATA Architecture\n'
              + `Environment: ${run.environment}\n\n`
              + 'Created by the test run itself, so it has no parent Epic. Set STP_EXECUTION_KEY to the '
              + 'RTR (or the sprint-close STR): an existing Test Execution under the "QA Test Artifacts" '
              + 'epic, to keep results on a parented item instead.',
            testEnvironments: [run.environment],
            ...(xray.testPlanKey === '' ? {} : { testPlanKey: xray.testPlanKey }),
          },
          tests,
        }
      : { testExecutionKey: state.executionKey, tests };

    console.log(minted
      ? `[UPLOAD] Importing ${detail.caseId} into a NEW Test Execution${xray.testPlanKey === '' ? ' (set RTP_KEY to link it to the RTP)' : ` linked to ${xray.testPlanKey}`}...`
      : `[UPLOAD] Importing ${detail.caseId} into Test Execution ${state.executionKey}...`);

    const response = await doFetch(`${XRAY_API_V2}/import/execution`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${state.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const detailOfError = await response.text().catch(() => '');
      throw new TrackerError('unavailable', `X-Ray import failed for ${detail.caseId}: ${response.status} ${detailOfError}`.trim());
    }
    const result = await response.json() as { key?: unknown };
    if (minted && typeof result.key === 'string' && result.key !== '') { state.executionKey = result.key; }
    console.log('[SUCCESS] Results synced to X-Ray Cloud');
    if (typeof result.key === 'string') { console.log(`   Test Execution: ${result.key}`); }
    return { written: true, skipped: false, reason: null };
  }

  /** The restored `test_status` write plus its ADF comment, over Jira REST. */
  async function writeNative(detail: ResultDetail): Promise<{ written: boolean, skipped: boolean, reason: string | null }> {
    const status = NATIVE_STATUS[detail.outcome];
    const field = rest.testStatusField ?? '';
    const headers = { 'Authorization': basicHeader(), 'Content-Type': 'application/json', 'Accept': 'application/json' };
    const id = encodeURIComponent(detail.caseId);

    console.log(`[UPDATE] Updating ${detail.caseId}...`);
    const write = await doFetch(`${rest.url}/rest/api/3/issue/${id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ fields: { [field]: { value: status } } }),
    });
    if (!write.ok) {
      const detailOfError = await write.text().catch(() => '');
      throw new TrackerError('unavailable', `Jira refused the test_status write on ${detail.caseId}: ${write.status} ${detailOfError}`.trim());
    }

    const commented = await doFetch(`${rest.url}/rest/api/3/issue/${id}/comment`, {
      method: 'POST',
      headers,
      body: JSON.stringify(adfComment(detail, status, run)),
    });
    if (!commented.ok) {
      const detailOfError = await commented.text().catch(() => '');
      throw new TrackerError('unavailable', `Jira refused the execution comment on ${detail.caseId}: ${commented.status} ${detailOfError}`.trim());
    }
    console.log(`[SUCCESS] Updated ${detail.caseId} -> ${status}`);
    return { written: true, skipped: false, reason: null };
  }

  return {
    async recordResult(detail) {
      const key = requireKey(detail.caseId);
      if (typeof detail.runId !== 'string' || detail.runId.trim() === '') {
        throw new TrackerError('refused', `${detail.caseId}: a result needs a runId, it is what makes the write identifiable`);
      }
      if (options.modality === 'jira-native' && detail.outcome !== 'PASSED' && detail.outcome !== 'FAILED') {
        throw new TrackerError('refused', `${detail.caseId}: the jira test_status field takes PASS or FAIL, and this result is ${detail.outcome}: the sync drops an unexecuted case before the write, so this is a caller's bug`);
      }
      if (jiraResultsOwnsDoor(options)) {
        return options.modality === 'jira-xray'
          ? serialize(async () => importToXray({ ...detail, caseId: key }))
          : writeNative({ ...detail, caseId: key });
      }
      const gap = jiraResultsGap(options);
      if (options.comment !== undefined) {
        console.warn(`[WARN] ${gap} Recording the result as a structured comment instead of a native one.`);
        await options.comment(key, buildResultComment(detail));
        return { written: true, skipped: false, reason: null };
      }
      throw new TrackerError('unconfigured', gap);
    },
  } satisfies ResultsPort;
}
