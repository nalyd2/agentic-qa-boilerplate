/**
 * @fileoverview The result write-back, provider-agnostic: `reports/atc_results.json` in, one
 * execution per Test Case out, through whichever `ResultsPort` the configuration selects.
 *
 * This is the ONE place the rules live, so Azure DevOps and Jira cannot drift apart on any of them:
 *
 *   reading    `atc_results.json` plus its sibling `test-outcomes.json` as one run. A malformed
 *              report, a report-less `test-outcomes.json` record and a report from another run
 *              (stale) are refused WHOLE, with the exact problem line, before a single write.
 *   gating     `AUTO_SYNC` must be `'true'` (else `[SKIP]`, exit 0); `TMS_PROVIDER` selects the
 *              tracker (`azure-devops`, `jira`, `xray`); `none` or an empty value is a project with
 *              no tracker (skip, exit 0); any OTHER value fails by name (exit 1), never a silent
 *              no-op. An entry point that honours fewer providers says so (`.supported`).
 *   building   one `ResultDetail` per case: any FAIL => FAILED (with the failing error), else any
 *              PASS => PASSED, else NOT RUN. A case whose every execution was skipped is NOT RUN
 *              and is never written (ADR-0020).
 *   writing    at most `SYNC_CONCURRENCY` in flight, one verdict per case; a refusal or an error on
 *              one case never cancels the rest.
 *   reporting  `{ written, skipped, failed }` plus the same `[SUMMARY]` line and exit code whatever
 *              the provider was.
 *
 * Providers live behind `ResultsPort` (`./port.ts`): `./azure-devops.ts` writes its structured
 * comment, `./jira-results.ts` imports into Xray or writes the `test_status` field. This file names
 * no provider except to resolve the port and to label the run's own banner.
 *
 * Run: `bun run test:sync [path/to/atc_results.json]` (default `reports/atc_results.json`), after
 * Playwright exits — never from `global.teardown` (`KataReporter.onEnd()` writes the report there).
 */

import type { ResultDetail, ResultOutcome, ResultsPort } from './port.ts';

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { connectAdoMcp } from '../ado-mcp-client.ts';
import { loadBoardConfig } from '../sprint-source/config.ts';
import { liveTransport } from '../sprint-source/transport.ts';
import { resolveResults } from './index.ts';
import { TrackerError } from './port.ts';

/** At most this many write-backs in flight: a few hundred ATCs at up to three calls each stay inside the job's timeout. */
export const SYNC_CONCURRENCY = 4;
/** The method name of the synthetic FAIL an unfinished ATC is recorded with. */
export const UNFINISHED_METHOD = '(did not finish)';
/** Every `TMS_PROVIDER` value this sync honours; `none` is a selection, not a gap. */
export const SUPPORTED_PROVIDERS = ['azure-devops', 'jira', 'xray', 'none'] as const;
export const DEFAULT_REPORT_PATH = 'reports/atc_results.json';

/** One `@atc` execution as the report carries it; the shape `KataReporter` writes. */
export interface ResultExecution {
  testId: string
  methodName: string
  className: string
  status: 'PASS' | 'FAIL' | 'SKIP'
  error: string | null
  executedAt: string
  duration: number
  softFail: boolean
  playwrightTestId?: string
}

export interface AtcReport {
  runId?: string
  results?: Record<string, ResultExecution[]>
}

/** The `test-outcomes.json` slice the sync reads: one record per Playwright test, with its ATC ids. */
export interface OutcomesRecordSlice {
  id: string
  title: string
  testStatus: string
  cause?: string | null
  error: string | null
  durationMs: number
  atcIds: readonly string[]
}

export interface OutcomesSlice {
  generatedAt: string
  runId?: string
  records: readonly OutcomesRecordSlice[]
}

export interface RunReport {
  runId?: string
  results: Record<string, ResultExecution[]>
  problems: string[]
}

export interface SyncResult {
  success: boolean
  message: string
  written: number
  skipped: number
  failed: number
}

/** The decisions the sync takes before it writes anything: one per case, or `null` when it ran nothing. */
export interface ExecutionDecision {
  outcome: ResultOutcome
  /** The execution the verdict and its detail come from. */
  decisive: ResultExecution
}

export function mergeAtcReports(reports: AtcReport[]): Record<string, ResultExecution[]> {
  const merged: Record<string, ResultExecution[]> = {};
  for (const report of reports) {
    for (const [testId, executions] of Object.entries(report.results ?? {})) {
      merged[testId] = [...(merged[testId] ?? []), ...executions];
    }
  }
  return merged;
}

// The atc annotation is pushed when an ATC starts and the record only when it ends, so a timeout leaves the first without the second.
export function addUnfinishedAtcs(
  results: Record<string, ResultExecution[]>,
  outcomes: OutcomesSlice,
): Record<string, ResultExecution[]> {
  const merged: Record<string, ResultExecution[]> = { ...results };

  for (const record of outcomes.records) {
    if (record.testStatus !== 'FAILED') {
      continue;
    }
    for (const atcId of record.atcIds) {
      const executions = merged[atcId] ?? [];
      // A record without a stamped test id cannot be tied to one test: any execution of the ATC counts as finished.
      const finished = executions.some(e => e.playwrightTestId === undefined || e.playwrightTestId === record.id);
      if (finished) {
        continue;
      }
      merged[atcId] = [...executions, {
        testId: atcId,
        methodName: UNFINISHED_METHOD,
        className: '',
        status: 'FAIL',
        error: `ATC did not finish: the test "${record.title}" failed (${record.cause ?? 'failed'}) before the ATC recorded a result.`
          + `${record.error ? ` ${record.error}` : ''}`,
        executedAt: outcomes.generatedAt,
        duration: record.durationMs,
        softFail: false,
        playwrightTestId: record.id,
      }];
    }
  }

  return merged;
}

function readJson<T>(path: string, problems: string[]): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as T;
  }
  catch (error) {
    problems.push(`unreadable report ${path} (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isResultsReport(value: unknown): value is AtcReport {
  return isPlainObject(value)
    && (value.results === undefined || (isPlainObject(value.results) && Object.values(value.results).every(Array.isArray)));
}

// Every record is read for its atcIds, so a report that omits them is refused here, not thrown from inside the sync.
function hasAtcIds(record: unknown): boolean {
  return isPlainObject(record) && Array.isArray(record.atcIds);
}

/** Reads `atc_results.json` plus its sibling `test-outcomes.json` as ONE run, or names what is wrong. */
export function readRunReport(reportPath: string): RunReport {
  const problems: string[] = [];
  const outcomesPath = join(dirname(reportPath), 'test-outcomes.json');

  const report = existsSync(reportPath) ? readJson<AtcReport>(reportPath, problems) : null;
  const outcomes = existsSync(outcomesPath) ? readJson<OutcomesSlice>(outcomesPath, problems) : null;

  if (report !== null && !isResultsReport(report)) {
    problems.push(`unreadable report ${reportPath} (no results map)`);
  }
  if (outcomes !== null && !(isPlainObject(outcomes) && Array.isArray(outcomes.records))) {
    problems.push(`unreadable report ${outcomesPath} (no records list)`);
  }
  else if (outcomes !== null && !outcomes.records.every(hasAtcIds)) {
    problems.push(`unreadable report ${outcomesPath} (a record has no atcIds list)`);
  }
  if (report !== null && outcomes?.runId !== undefined && report.runId !== outcomes.runId) {
    problems.push(`stale report ${reportPath} (run ${report.runId ?? 'unknown'}, but ${outcomesPath} is run ${outcomes.runId})`);
  }
  if (problems.length > 0) {
    return { results: {}, problems };
  }

  const results = mergeAtcReports(report ? [report] : []);
  return {
    runId: report?.runId ?? outcomes?.runId,
    results: outcomes ? addUnfinishedAtcs(results, outcomes) : results,
    problems,
  };
}

/**
 * The verdict of one case's executions: any FAIL => FAILED, else any PASS => PASSED, else NOT RUN
 * (every execution skipped: nothing to write, ADR-0020). Detail comes from the execution that
 * decided the verdict. `null` when the case has no execution at all.
 */
export function decideOutcome(executions: ResultExecution[]): ExecutionDecision | null {
  if (executions.length === 0) { return null; }
  const fails = executions.filter(e => e.status === 'FAIL');
  const passes = executions.filter(e => e.status === 'PASS');
  const outcome: ResultOutcome = fails.length > 0 ? 'FAILED' : passes.length > 0 ? 'PASSED' : 'NOT RUN';
  const decisive = (fails.length > 0 ? fails : passes.length > 0 ? passes : executions).at(-1)!;
  return { outcome, decisive };
}

/** `Class.method`, the reference the comment's `Test` row carries. */
function referenceOf(execution: ResultExecution): string {
  return execution.className === '' ? execution.methodName : `${execution.className}.${execution.methodName}`;
}

/**
 * One `ResultDetail` per case, in report order.
 *
 * `opts.runId` is only a fallback: a run that carries no run id at all cannot be made idempotent,
 * so it is refused instead of written under a made-up one.
 */
export function buildResultDetails(
  report: { runId?: string, results?: Record<string, ResultExecution[]> },
  opts: { runId?: string } = {},
): ResultDetail[] {
  const runId = report.runId ?? opts.runId;
  if (runId === undefined || runId === '') {
    throw new Error('The ATC report has no runId: results cannot be made idempotent.');
  }

  const details: ResultDetail[] = [];
  for (const [caseId, executions] of Object.entries(report.results ?? {})) {
    const decided = decideOutcome(executions);
    if (decided === null) { continue; }
    details.push({
      caseId,
      outcome: decided.outcome,
      runId,
      executedAt: decided.decisive.executedAt,
      durationMs: decided.decisive.duration,
      reference: referenceOf(decided.decisive),
      error: decided.decisive.error,
    });
  }
  return details;
}

export interface SyncOptions {
  /** The environment to read; the process's own by default. */
  env?: Readonly<Record<string, string | undefined>>
  reportPath?: string
  /** The providers this entry point honours; every provider by default. */
  supported?: readonly string[]
  /** The port to write through; resolved from the environment when absent (tests inject a fake). */
  port?: ResultsPort
}

const NOTHING: SyncResult = { success: true, message: '', written: 0, skipped: 0, failed: 0 };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

interface OpenResults {
  port: ResultsPort
  /** What the `[SYNC]` banner names, e.g. `Azure DevOps project Contoso (test plan 42)`. */
  target: string
  close: () => Promise<void>
}

/** The port of the selected provider, plus what opening it needed closed afterwards. */
async function openResults(
  provider: string,
  env: Readonly<Record<string, string | undefined>>,
  project: string,
  given?: ResultsPort,
): Promise<OpenResults> {
  if (provider === 'azure-devops') {
    const planId = (env.AZURE_DEVOPS_TEST_PLAN_ID ?? '').trim();
    const target = `Azure DevOps project ${project}${planId === '' ? '' : ` (test plan ${planId})`}`;
    if (given !== undefined) {
      return { port: given, target, close: async () => {} };
    }
    const session = await connectAdoMcp({ env: { ...env } });
    return {
      port: resolveResults('azure-devops', { call: session.call, project, testPlanId: planId === '' ? null : planId }),
      target,
      close: async () => session.close(),
    };
  }

  const source = provider === 'xray' ? 'jira-xray' : 'jira-native';
  const board = loadBoardConfig(process.cwd(), env);
  // An injected port was resolved by the caller already: the board only words the banner there.
  if (given !== undefined) {
    const named = board.state === 'ok' && board.config.projectKey !== null ? ` (project ${board.config.projectKey})` : '';
    return { port: given, target: `${source === 'jira-xray' ? 'X-Ray Cloud' : 'Jira'}${named}`, close: async () => {} };
  }
  if (board.state !== 'ok') {
    throw new TrackerError(
      'unconfigured',
      `the ${provider} write-back reads .agents/project.yaml, and ${board.state === 'invalid' ? `it does not resolve: ${board.errors.join('; ')}` : `it is unconfigured: ${board.reason}`}`,
    );
  }
  const target = source === 'jira-xray'
    ? `X-Ray Cloud${board.config.projectKey === null ? '' : ` (project ${board.config.projectKey})`}`
    : `Jira${board.config.jiraHost === null ? '' : ` (${board.config.jiraHost})`}`;
  return {
    port: resolveResults(source, { jira: { transport: liveTransport(), config: board.config }, env }),
    target,
    close: async () => {},
  };
}

/** Runs `task` over `items` with at most `limit` in flight; a failure is the task's own to record. */
async function forEachBounded<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const item = items[next++];
      await task(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** One case's write-back: its own verdict, never a throw that would cancel the pool. */
async function writeOne(port: ResultsPort, detail: ResultDetail, outcome: SyncResult): Promise<void> {
  try {
    const answer = await port.recordResult(detail);
    if (answer.written) {
      outcome.written++;
      console.log(`[SUCCESS] ${detail.caseId} -> ${detail.outcome}`);
      return;
    }
    outcome.skipped++;
    if (answer.reason !== null) {
      console.log(`[SKIP] ${detail.caseId}: ${answer.reason}`);
    }
  }
  catch (error) {
    outcome.failed++;
    console.error(`[ERROR] Failed to record ${detail.caseId}: ${reasonOf(error)}`);
  }
}

/**
 * Registers the ATC results of the last run on whichever tracker the configuration selects.
 *
 * `success` is the exit code (`false` => 1) and a skip is a success: a project with no tracker, or
 * a run that recorded nothing, is not a failed build.
 */
export async function syncResults(options: SyncOptions = {}): Promise<SyncResult> {
  const env = options.env ?? process.env;
  const reportPath = options.reportPath ?? DEFAULT_REPORT_PATH;
  const supported = options.supported ?? SUPPORTED_PROVIDERS;

  if (env.AUTO_SYNC !== 'true') {
    console.log('[SKIP] TMS sync is OFF — no result was written back to any tracker. Enable it with AUTO_SYNC=true.');
    return { ...NOTHING, message: 'Sync disabled' };
  }
  const provider = (env.TMS_PROVIDER ?? '').trim();
  // Empty/none = "no tracker", exit 0. Any OTHER provider is config this sync cannot honour: fail by name.
  if (provider === '' || provider === 'none') {
    console.log(`[SKIP] TMS_PROVIDER is "${provider}": this project has no tracker to sync to.`);
    return { ...NOTHING, message: 'No provider configured' };
  }
  if (!supported.includes(provider)) {
    const message = `TMS_PROVIDER is "${provider}", which this sync does not support (supported: ${supported.join(', ')}). No result was written to any tracker.`;
    console.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  const project = (env.AZURE_DEVOPS_PROJECT ?? '').trim();
  if (provider === 'azure-devops' && project === '') {
    const message = 'AZURE_DEVOPS_PROJECT is not set. Put the project name in .env (or the repo variable in CI).';
    console.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  const isCI = env.CI !== undefined && env.CI !== '' && env.CI !== 'false';
  const outcomesPath = join(dirname(reportPath), 'test-outcomes.json');
  let report: RunReport = { results: {}, problems: [] };

  if (existsSync(reportPath) || existsSync(outcomesPath)) {
    report = readRunReport(reportPath);
    if (report.problems.length > 0) {
      const message = report.problems.join('; ');
      console.error(`[ERROR] Nothing was written back: ${message}.`);
      return { ...NOTHING, success: false, message, failed: 1 };
    }
  }
  else {
    const message = `ATC report file not found: ${reportPath}`;
    if (isCI) {
      console.error(
        `[ERROR] ${message}. It is written by KataReporter.onEnd() when the Playwright process exits, `
        + 'so run `bun run test:sync` as a step AFTER the test step, not before it and not inside the suite.',
      );
      return { ...NOTHING, success: false, message, failed: 1 };
    }
    console.warn(`[WARN] ${message} — run the suite first, then \`bun run test:sync\`.`);
  }

  let details: ResultDetail[];
  try {
    details = buildResultDetails(report);
  }
  catch (error) {
    const message = reasonOf(error);
    if (Object.keys(report.results).length === 0) {
      console.log('[WARN] No ATC results to sync');
      return { ...NOTHING, message: 'No results to sync' };
    }
    console.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  if (details.length === 0) {
    console.log('[WARN] No ATC results to sync');
    return { ...NOTHING, message: 'No results to sync' };
  }

  const outcome: SyncResult = { ...NOTHING };
  const valid: ResultDetail[] = [];
  for (const detail of details) {
    // Every execution skipped at runtime = NOT RUN (ADR-0020): nothing to write.
    if (detail.outcome === 'NOT RUN') {
      console.log(`[SKIP] ${detail.caseId}: every execution was skipped, nothing to write.`);
      outcome.skipped++;
      continue;
    }
    valid.push(detail);
  }

  if (valid.length > 0) {
    let opened: OpenResults;
    try {
      opened = await openResults(provider, env, project, options.port);
    }
    catch (error) {
      const message = reasonOf(error);
      console.error(`[ERROR] ${message}`);
      return { ...NOTHING, success: false, message, failed: 1 };
    }
    console.log(`\n[SYNC] Writing ${valid.length} test result(s) to ${opened.target}...`);
    try {
      await forEachBounded(valid, SYNC_CONCURRENCY, async detail => writeOne(opened.port, detail, outcome));
    }
    finally {
      await opened.close();
    }
  }

  console.log(`\n[SUMMARY] Sync: ${outcome.written} written, ${outcome.skipped} skipped, ${outcome.failed} failed`);
  outcome.success = outcome.failed === 0;
  outcome.message = `Wrote ${outcome.written}, skipped ${outcome.skipped}, failed ${outcome.failed} of ${details.length} Test Case(s)`;
  return outcome;
}

if (import.meta.main) {
  syncResults({ reportPath: process.argv[2] })
    .then((result) => {
      console.log('\n[RESULT]', result);
      process.exit(result.success ? 0 : 1);
    })
    .catch((error) => {
      console.error('Fatal error:', error instanceof Error ? error.message : error);
      process.exit(1);
    });
}

export default syncResults;
