// Run after Playwright exits, not from global.teardown: KataReporter.onEnd() writes the report after the teardown project.

/**
 * The Jira/Xray write-back entry point, restored from `main` and now a THIN ALIAS of the
 * provider-agnostic sync.
 *
 * Reading `reports/atc_results.json` (+ its sibling `test-outcomes.json`), the refusal rules, the
 * `AUTO_SYNC` / `TMS_PROVIDER` gates, the bounded pool and the `{ written, skipped, failed }` tally
 * live in `cli/lib/tracker/sync.ts`; the two Jira doors (an Xray Cloud import, the `test_status`
 * field write plus its ADF comment) live in `cli/lib/tracker/jira-results.ts`, which is where the
 * logic this file used to carry now sits. Nothing here switches on the provider name: a project
 * that selected `azure-devops` writes to Azure DevOps through the same call.
 *
 * Kept, so nothing that imports it breaks: the module path, `syncResults(reportPath)` and the
 * `SyncResult` shape with its `provider` field.
 */

import type { SyncResult } from '@/cli/lib/tracker/sync';
import { config } from '@variables';
import { syncResults as syncTmsResults } from '@/cli/lib/tracker/sync';

interface JiraSyncResult extends SyncResult {
  /** `TMS_PROVIDER` as this process read it: which tracker the write-back targeted. */
  provider: string
  details?: unknown
}

export async function syncResults(reportPath = 'reports/atc_results.json'): Promise<JiraSyncResult> {
  const result = await syncTmsResults({ reportPath });
  return { ...result, provider: config.tms.provider };
}

if (process.argv[1]?.includes('jiraSync')) {
  syncResults()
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
