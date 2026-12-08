/**
 * Writes the ATC results of a run back to Azure DevOps: one structured Markdown comment per Test
 * Case, through the Azure DevOps MCP server.
 *
 * This file is the Azure DevOps ENTRY POINT, not the write-back itself: reading
 * `reports/atc_results.json` (+ its sibling `test-outcomes.json`), the refusal rules, the gates,
 * the bounded pool and the `{ written, skipped, failed }` tally all live in
 * `cli/lib/tracker/sync.ts`, shared with the Jira/Xray provider. What is left here is the port over
 * the MCP caller this job has always written through, and the names the rest of the repo imports.
 *
 * Input: reports/atc_results.json (written by KataReporter.onEnd(), so this runs AFTER Playwright
 * exits, as its own step, never from global.teardown). No REST call, no PAT and no auth script live
 * here: connection and sign-in belong to the MCP server (cli/lib/ado-mcp-client.ts ->
 * scripts/ado-mcp.ts, auth interactive | azcli).
 *
 * VERIFIED LIMITATION: the Azure DevOps MCP server (@azure-devops/mcp 2.11.x) has NO tool to
 * create Test Runs or to record Test Results. Results are therefore a comment on the Test Case, not
 * a native run. Native Test Runs and the Test Plan outcome columns come from CI, which publishes
 * the JUnit file Playwright already emits (PublishTestResults / the Azure Test Plans task).
 *
 * Idempotent: a comment carrying `<!-- kata-atc-result run=<runId> -->` is never added twice.
 * Run: `bun tests/utils/adoSync.ts [path/to/atc_results.json]`, or `bun run test:sync` (which now
 * runs `cli/lib/tracker/sync.ts` and picks the provider from `TMS_PROVIDER`).
 */

import type { AtcResult } from '@utils/decorators';
import type { AdoToolCaller } from '@/cli/lib/ado-mcp-client';
import type { ResultDetail, ResultOutcome, ResultsPort } from '@/cli/lib/tracker/port';
import type { SyncOptions, SyncResult } from '@/cli/lib/tracker/sync';

import { TrackerError } from '@/cli/lib/tracker/port';
import { COMMENT_HEADING, ERROR_MAX_LENGTH, hasResultMarker, renderResultComment, resultMarker } from '@/cli/lib/tracker/results-comment';
import { syncResults as syncTmsResults } from '@/cli/lib/tracker/sync';

export type AtcRun = AtcResult & { playwrightTestId?: string };

export type { AtcReport, OutcomesSlice, RunReport } from '@/cli/lib/tracker/sync';
export { addUnfinishedAtcs, mergeAtcReports, readRunReport, SYNC_CONCURRENCY, UNFINISHED_METHOD } from '@/cli/lib/tracker/sync';
export { COMMENT_HEADING, ERROR_MAX_LENGTH, resultMarker };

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

/** An Azure DevOps Test Case id: digits only, the same shape `@atc('<id>')` takes. */
export const TEST_CASE_ID = /^\d+$/;
const TEST_CASE_TYPE = 'Test Case';

/** The port's verdict in Azure DevOps' own vocabulary, which the comment's `Outcome` row carries. */
const ADO_OUTCOME: Readonly<Record<ResultOutcome, AdoOutcome>> = {
  'PASSED': 'Passed',
  'FAILED': 'Failed',
  'NOT RUN': 'NotExecuted',
  'BLOCKED': 'Failed',
  'DEFERRED': 'NotExecuted',
};

interface BuildOptions {
  /** Used only when the report carries no runId. */
  runId?: string
}

/**
 * One entry per Test Case id, in the shape AdoSync has always reported.
 * Executions are aggregated by the shared `decideOutcome`: any FAIL => Failed, else any PASS =>
 * Passed, else (every execution skipped) NotExecuted. Detail comes from the execution that decided.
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

/** The Markdown comment written on the Test Case; ends with the idempotency marker. */
export function buildCommentText(entry: AdoResultEntry): string {
  return renderResultComment({
    outcome: entry.outcome,
    runId: entry.runId,
    executedAt: entry.executedAt,
    durationMs: entry.duration,
    reference: entry.className === '' ? entry.methodName : `${entry.className}.${entry.methodName}`,
    error: entry.error,
  });
}

function fieldValue(workItem: unknown, field: string): unknown {
  if (workItem === null || typeof workItem !== 'object' || Array.isArray(workItem)) { return undefined; }
  const record = workItem as Record<string, unknown>;
  const fields = record.fields !== null && typeof record.fields === 'object' && !Array.isArray(record.fields)
    ? record.fields as Record<string, unknown>
    : record;
  return fields[field];
}

function commentText(detail: ResultDetail): string {
  return renderResultComment({
    outcome: ADO_OUTCOME[detail.outcome],
    runId: detail.runId,
    executedAt: detail.executedAt,
    durationMs: detail.durationMs,
    reference: detail.reference,
    error: detail.error,
  });
}

/**
 * The Azure DevOps results port over the MCP caller.
 *
 * It keeps the argument shapes AdoSync has always sent (`id` for the reads, a numeric
 * `workItemId` for the comment write) rather than the adapter's: the pinned server accepts both
 * spellings, and which one a given action honours can only be settled against a live organization
 * (the `tracker-port` feature's T10), so no caller rewrites them on a guess.
 */
export function createAdoResults(call: AdoToolCaller, project: string): ResultsPort {
  return {
    async recordResult(detail) {
      const id = detail.caseId;
      if (!TEST_CASE_ID.test(id)) {
        throw new TrackerError('refused', `"${id}" (${detail.reference ?? 'unknown test'}) is not an Azure DevOps Test Case id (digits only, e.g. @atc('12345')): nothing was sent for it.`);
      }

      const workItem = await call('wit_work_item', {
        action: 'get',
        project,
        id,
        fields: ['System.WorkItemType', 'System.Title'],
      });
      const type = fieldValue(workItem, 'System.WorkItemType');
      if (type !== TEST_CASE_TYPE) {
        console.warn(`[WARN] ${id} is a "${typeof type === 'string' ? type : 'unknown type'}", not a "${TEST_CASE_TYPE}": skipped. Every @atc id must be the id of a Test Case that already exists.`);
        return { written: false, skipped: true, reason: null };
      }

      const comments = await call('wit_work_item', { action: 'list_comments', project, id });
      if (hasResultMarker(comments, detail.runId)) {
        return { written: false, skipped: true, reason: `run ${detail.runId} is already recorded` };
      }

      await call('wit_work_item_comment_write', {
        action: 'add',
        project,
        workItemId: Number(id),
        format: 'Markdown',
        text: commentText(detail),
      });
      return { written: true, skipped: false, reason: null };
    },
  };
}

/**
 * Registers the ATC results of the last run on their Azure DevOps Test Cases.
 *
 * `caller` is injectable for tests; without one the shared sync opens the MCP session itself.
 * Only `azure-devops` and `none` are honoured here, so a project that selected Jira hears so by
 * name instead of getting a green build and no write-back.
 */
export async function syncResults(caller?: AdoToolCaller, options: SyncOptions = {}): Promise<SyncResult> {
  const env = options.env ?? process.env;
  const project = (env.AZURE_DEVOPS_PROJECT ?? '').trim();
  const port = caller === undefined ? undefined : createAdoResults(caller, project);
  return syncTmsResults({
    ...options,
    supported: ['azure-devops', 'none'],
    ...(port === undefined ? {} : { port }),
  });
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
