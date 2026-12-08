/**
 * @fileoverview Resolving the tracker port from the configured source: the one place a consumer
 * turns `issue_tracker` / `TMS_PROVIDER` into an adapter, and the one place a source this build
 * cannot serve fails by name.
 *
 * The selection is configuration, never code (the `tracker-port` feature): a consumer asks
 * `resolveTracker(source, options)` and receives a `TrackerPort`, so nothing downstream names a
 * provider. `azure-devops` resolves today; `jira-xray` and `jira-native` keep their own
 * `config.ts` source until the Jira adapter lands behind this same port, and resolving them here
 * says so instead of returning a half-wired object. `none` (or an empty value) means the project
 * chose no tracker: a consumer skips, it does not guess one.
 *
 * `resolveResults` is the same resolution for the results side, which is a separate interface
 * because a provider may write results without being able to answer `queryItems` (and the other
 * way round).
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { ResultsPort, TrackerPort } from './port.ts';

import { createAzureDevOpsTracker } from './azure-devops.ts';
import { TrackerError } from './port.ts';

export interface ResolveOptions {
  /** The MCP caller (live: `connectAdoMcp().call`; a fake in a test). */
  call: AdoToolCaller
  /** `AZURE_DEVOPS_PROJECT`. */
  project: string
  /** `AZURE_DEVOPS_TEST_PLAN_ID`, the plan `listCases` walks when the caller names none. */
  testPlanId?: string | null
}

/**
 * The adapter of the configured source.
 *
 * Fails by name, never silently: `unconfigured` for a source whose variables are not set or
 * whose adapter this build does not carry yet, `refused` for a value that is not a source at
 * all (a typo must not read as "no tracker").
 */
export function resolveTracker(source: string, options: ResolveOptions): TrackerPort & ResultsPort {
  switch (source) {
    case 'azure-devops':
      return createAzureDevOpsTracker(options);
    case 'jira-xray':
    case 'jira-native':
      throw new TrackerError('unconfigured', `the ${source} tracker is not wired to this port yet: this build serves azure-devops and none. Set issue_tracker/TMS_PROVIDER to azure-devops, or to none for a project with no tracker.`);
    case '':
    case 'none':
      throw new TrackerError('unconfigured', `no tracker is configured (source ${source === '' ? 'empty' : '"none"'}): there is no adapter to resolve, and nothing to read or write.`);
    default:
      throw new TrackerError('refused', `${JSON.stringify(source)} is not a tracker source: use azure-devops, jira-xray, jira-native or none`);
  }
}

export function resolveResults(source: string, options: ResolveOptions): ResultsPort {
  return resolveTracker(source, options);
}
