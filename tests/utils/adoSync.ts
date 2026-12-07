/**
 * Writes the ATC results of a run back to Azure DevOps through the Azure DevOps MCP server.
 *
 * Input: reports/atc_results.json (written by KataReporter.onEnd(), so this runs AFTER Playwright
 * exits, as its own step, never from global.teardown). Output: one structured Markdown comment on
 * each Test Case work item, sent with the MCP tool `wit_work_item_comment_write`. No REST call,
 * no PAT and no auth script live here: connection and sign-in belong to the MCP server
 * (cli/lib/ado-mcp-client.ts -> scripts/ado-mcp.ts, auth interactive | azcli).
 *
 * VERIFIED LIMITATION: the Azure DevOps MCP server (@azure-devops/mcp 2.11.x) has NO tool to create
 * Test Runs or to record Test Results. Results are therefore a comment on the Test Case, not a native
 * run. Native Test Runs and the Test Plan outcome columns come from CI, which publishes the JUnit
 * file Playwright already emits (PublishTestResults / the Azure Test Plans task).
 *
 * Env:
 *   AUTO_SYNC                  must be 'true', else this exits 0 doing nothing.
 *   TMS_PROVIDER               must be 'azure-devops', else this exits 0 doing nothing.
 *   AZURE_DEVOPS_PROJECT       required when syncing.
 *   AZURE_DEVOPS_TEST_PLAN_ID  optional, only logged (the MCP cannot record a result against a plan).
 *   AZURE_DEVOPS_ORG / AZURE_DEVOPS_AUTH are read by the MCP launcher, not here.
 *
 * Idempotent: a comment carrying `<!-- kata-atc-result run=<runId> -->` is never added twice.
 * Bounded: at most SYNC_CONCURRENCY Test Cases are written back at once, so a few hundred ATCs stay
 * inside the AdoSync job's timeout.
 * Run: `bun run test:sync [path/to/atc_results.json]` (default reports/atc_results.json), or `bun tests/utils/adoSync.ts`.
 */

import type { AtcResult } from '@utils/decorators';
import type { OutcomesDocument } from '@utils/testOutcomes';
import type { AdoToolCaller } from '@/cli/lib/ado-mcp-client';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { connectAdoMcp } from '@/cli/lib/ado-mcp-client';

export type AtcRun = AtcResult & { playwrightTestId?: string };

export interface AtcReport {
  runId?: string
  results?: Record<string, AtcRun[]>
}

export interface RunReport {
  runId?: string
  results: Record<string, AtcRun[]>
  problems: string[]
}

export type AdoOutcome = 'Passed' | 'Failed' | 'NotExecuted';

export interface AdoResultEntry {
  testCaseId: string
  outcome: AdoOutcome
  runId: string
  className: string
  methodName: string
  executions: number
  duration: number
  error: string | null
  executedAt: string
}

export interface SyncResult {
  success: boolean
  message: string
  written: number
  skipped: number
  failed: number
}

export const UNFINISHED_METHOD = '(did not finish)';
export const TEST_CASE_ID = /^\d+$/;
export const ERROR_MAX_LENGTH = 500;
export const COMMENT_HEADING = '## Automated test result (KATA)';
/** A few hundred ATCs at up to three MCP calls each must not exhaust the AdoSync job's timeout. */
export const SYNC_CONCURRENCY = 4;
const TEST_CASE_TYPE = 'Test Case';

export function resultMarker(runId: string): string {
  return `<!-- kata-atc-result run=${runId} -->`;
}

// The server may hand the comment back with the HTML marker escaped (JSON \u003c or &lt;).
const MARKER_ESCAPES: Array<[RegExp, string]> = [
  [/\\u003c/gi, '<'],
  [/\\u003e/gi, '>'],
  [/&lt;/gi, '<'],
  [/&gt;/gi, '>'],
];

function unescapeMarker(value: string): string {
  return MARKER_ESCAPES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

export function mergeAtcReports(reports: AtcReport[]): Record<string, AtcRun[]> {
  const merged: Record<string, AtcRun[]> = {};
  for (const report of reports) {
    for (const [testId, executions] of Object.entries(report.results ?? {})) {
      merged[testId] = [...(merged[testId] ?? []), ...executions];
    }
  }
  return merged;
}

// The atc annotation is pushed when an ATC starts and the record only when it ends, so a timeout leaves the first without the second.
export function addUnfinishedAtcs(
  results: Record<string, AtcRun[]>,
  outcomes: Pick<OutcomesDocument, 'generatedAt' | 'records'>,
): Record<string, AtcRun[]> {
  const merged: Record<string, AtcRun[]> = { ...results };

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

/** Reads reports/atc_results.json plus its sibling test-outcomes.json as ONE run, or names what is wrong. */
export function readRunReport(reportPath: string): RunReport {
  const problems: string[] = [];
  const outcomesPath = join(dirname(reportPath), 'test-outcomes.json');

  const report = existsSync(reportPath) ? readJson<AtcReport>(reportPath, problems) : null;
  const outcomes = existsSync(outcomesPath) ? readJson<OutcomesDocument>(outcomesPath, problems) : null;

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

export interface BuildOptions {
  /** Used only when the report carries no runId. */
  runId?: string
}

/**
 * One entry per Test Case id. Executions are aggregated: any FAIL => Failed, else any PASS => Passed,
 * else (every execution skipped) NotExecuted. Detail comes from the last execution that decided the outcome.
 */
export function buildAdoResultEntries(
  report: { runId?: string, results?: Record<string, AtcRun[]> },
  opts: BuildOptions = {},
): AdoResultEntry[] {
  const runId = report.runId ?? opts.runId;
  if (runId === undefined || runId === '') {
    throw new Error('The ATC report has no runId: results cannot be made idempotent.');
  }

  const entries: AdoResultEntry[] = [];
  for (const [testCaseId, executions] of Object.entries(report.results ?? {})) {
    if (executions.length === 0) {
      continue;
    }
    const fails = executions.filter(e => e.status === 'FAIL');
    const passes = executions.filter(e => e.status === 'PASS');
    const outcome: AdoOutcome = fails.length > 0 ? 'Failed' : passes.length > 0 ? 'Passed' : 'NotExecuted';
    const decisive = (fails.length > 0 ? fails : passes.length > 0 ? passes : executions).at(-1)!;

    entries.push({
      testCaseId,
      outcome,
      runId,
      className: decisive.className,
      methodName: decisive.methodName,
      executions: executions.length,
      duration: decisive.duration,
      error: decisive.error,
      executedAt: decisive.executedAt,
    });
  }
  return entries;
}

function tableCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

/** The Markdown comment written on the Test Case; ends with the idempotency marker. */
export function buildCommentText(entry: AdoResultEntry): string {
  const error = entry.error === null || entry.error === ''
    ? '-'
    : tableCell(entry.error.length > ERROR_MAX_LENGTH ? `${entry.error.slice(0, ERROR_MAX_LENGTH)}...` : entry.error);
  const testName = entry.className === '' ? entry.methodName : `${entry.className}.${entry.methodName}`;

  return [
    COMMENT_HEADING,
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Outcome | ${entry.outcome} |`,
    `| Run id | ${entry.runId} |`,
    `| Executed at | ${entry.executedAt} |`,
    `| Duration | ${entry.duration} ms |`,
    `| Test | ${tableCell(testName)} |`,
    `| Error | ${error} |`,
    '',
    resultMarker(entry.runId),
  ].join('\n');
}

function fieldValue(workItem: unknown, field: string): unknown {
  if (!isPlainObject(workItem)) { return undefined; }
  const fields = isPlainObject(workItem.fields) ? workItem.fields : workItem;
  return fields[field];
}

function alreadyRecorded(comments: unknown, runId: string): boolean {
  // Serialized on purpose: the comments list shape differs per server version, and the server may escape the HTML marker.
  // The WHOLE marker is compared, never its prefix: a recorded run-10 must not hide run-1 (or the other way round).
  return unescapeMarker(JSON.stringify(comments ?? null)).includes(resultMarker(runId));
}

interface SyncOptions {
  reportPath?: string
  env?: Record<string, string | undefined>
}

const log = {
  info: (message: string): void => console.log(message),
  warn: (message: string): void => console.warn(message),
  error: (message: string): void => console.error(message),
};

const NOTHING: SyncResult = { success: true, message: '', written: 0, skipped: 0, failed: 0 };

/**
 * Registers the ATC results of the last run on their Test Cases.
 * `caller` is injectable for tests; by default the Azure DevOps MCP server is started on demand.
 */
export async function syncResults(caller?: AdoToolCaller, options: SyncOptions = {}): Promise<SyncResult> {
  const env = options.env ?? process.env;
  const reportPath = options.reportPath ?? 'reports/atc_results.json';

  if (env.AUTO_SYNC !== 'true') {
    log.info('[SKIP] TMS sync is OFF — no result was written back to Azure DevOps. Enable it with AUTO_SYNC=true.');
    return { ...NOTHING, message: 'Sync disabled' };
  }
  const provider = (env.TMS_PROVIDER ?? '').trim();
  // Empty/none = "no tracker", exit 0. Any OTHER provider is config this sync cannot honour: fail by name.
  if (provider === '' || provider === 'none') {
    log.info(`[SKIP] TMS_PROVIDER is "${provider}": this project has no tracker to sync to.`);
    return { ...NOTHING, message: 'No provider configured' };
  }
  if (provider !== 'azure-devops') {
    const message = `TMS_PROVIDER is "${provider}", which this sync does not support (supported: azure-devops, none). No result was written to any tracker.`;
    log.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  const project = (env.AZURE_DEVOPS_PROJECT ?? '').trim();
  if (project === '') {
    const message = 'AZURE_DEVOPS_PROJECT is not set. Put the project name in .env (or the repo variable in CI).';
    log.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  const isCI = env.CI !== undefined && env.CI !== '' && env.CI !== 'false';
  const outcomesPath = join(dirname(reportPath), 'test-outcomes.json');
  let report: RunReport = { results: {}, problems: [] };

  if (existsSync(reportPath) || existsSync(outcomesPath)) {
    report = readRunReport(reportPath);
    if (report.problems.length > 0) {
      const message = report.problems.join('; ');
      log.error(`[ERROR] Nothing was written back: ${message}.`);
      return { ...NOTHING, success: false, message, failed: 1 };
    }
  }
  else {
    const message = `ATC report file not found: ${reportPath}`;
    if (isCI) {
      log.error(
        `[ERROR] ${message}. It is written by KataReporter.onEnd() when the Playwright process exits, `
        + 'so run `bun run test:sync` as a step AFTER the test step, not before it and not inside the suite.',
      );
      return { ...NOTHING, success: false, message, failed: 1 };
    }
    log.warn(`[WARN] ${message} — run the suite first, then \`bun run test:sync\`.`);
  }

  let entries: AdoResultEntry[];
  try {
    entries = buildAdoResultEntries(report);
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (Object.keys(report.results).length === 0) {
      log.info('[WARN] No ATC results to sync');
      return { ...NOTHING, message: 'No results to sync' };
    }
    log.error(`[ERROR] ${message}`);
    return { ...NOTHING, success: false, message, failed: 1 };
  }

  if (entries.length === 0) {
    log.info('[WARN] No ATC results to sync');
    return { ...NOTHING, message: 'No results to sync' };
  }

  const planId = (env.AZURE_DEVOPS_TEST_PLAN_ID ?? '').trim();
  log.info(`\n[SYNC] Writing ${entries.length} test result(s) to Azure DevOps project ${project}${planId === '' ? '' : ` (test plan ${planId})`}...`);

  const outcome: SyncResult = { ...NOTHING };
  const valid: AdoResultEntry[] = [];
  for (const entry of entries) {
    if (!TEST_CASE_ID.test(entry.testCaseId)) {
      log.error(`[ERROR] "${entry.testCaseId}" (${entry.className}.${entry.methodName}) is not an Azure DevOps Test Case id (digits only, e.g. @atc('12345')): nothing was sent for it.`);
      outcome.failed++;
      continue;
    }
    // Every execution skipped at runtime = NOT RUN (ADR-0020): nothing to write.
    if (entry.outcome === 'NotExecuted') {
      log.info(`[SKIP] ${entry.testCaseId}: every execution was skipped, nothing to write.`);
      outcome.skipped++;
      continue;
    }
    valid.push(entry);
  }

  if (valid.length > 0) {
    const ownsSession = caller === undefined;
    const session = ownsSession ? await connectAdoMcp({ env }) : undefined;
    const call: AdoToolCaller = caller ?? session!.call;
    try {
      await forEachBounded(valid, SYNC_CONCURRENCY, async entry => syncEntry(call, project, entry, outcome));
    }
    finally {
      await session?.close();
    }
  }

  log.info(`\n[SUMMARY] Sync: ${outcome.written} written, ${outcome.skipped} skipped, ${outcome.failed} failed`);
  outcome.success = outcome.failed === 0;
  outcome.message = `Wrote ${outcome.written}, skipped ${outcome.skipped}, failed ${outcome.failed} of ${entries.length} Test Case(s)`;
  return outcome;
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

async function syncEntry(call: AdoToolCaller, project: string, entry: AdoResultEntry, outcome: SyncResult): Promise<void> {
  const id = entry.testCaseId;
  try {
    const workItem = await call('wit_work_item', {
      action: 'get',
      project,
      id,
      fields: ['System.WorkItemType', 'System.Title'],
    });
    const type = fieldValue(workItem, 'System.WorkItemType');
    if (type !== TEST_CASE_TYPE) {
      log.warn(`[WARN] ${id} is a "${typeof type === 'string' ? type : 'unknown type'}", not a "${TEST_CASE_TYPE}": skipped. Every @atc id must be the id of a Test Case that already exists.`);
      outcome.skipped++;
      return;
    }

    const comments = await call('wit_work_item', { action: 'list_comments', project, id });
    if (alreadyRecorded(comments, entry.runId)) {
      log.info(`[SKIP] ${id}: run ${entry.runId} is already recorded.`);
      outcome.skipped++;
      return;
    }

    await call('wit_work_item_comment_write', {
      action: 'add',
      project,
      workItemId: Number(id),
      format: 'Markdown',
      text: buildCommentText(entry),
    });
    log.info(`[SUCCESS] ${id} -> ${entry.outcome}`);
    outcome.written++;
  }
  catch (error) {
    log.error(`[ERROR] Failed to record ${id}: ${error instanceof Error ? error.message : String(error)}`);
    outcome.failed++;
  }
}

if (import.meta.main) {
  syncResults(undefined, { reportPath: process.argv[2] })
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
