/**
 * @fileoverview Resolving the tracker port from the configured source: the one place a consumer
 * turns `issue_tracker` / `TMS_PROVIDER` into an adapter, and the one place a source this build
 * cannot serve fails by name.
 *
 * The selection is configuration, never code (the `tracker-port` feature): a consumer asks
 * `resolveTracker(source, options)` and receives a `TrackerPort`, so nothing downstream names a
 * provider. `azure-devops` resolves over the Azure DevOps MCP caller; `jira-xray` and
 * `jira-native` resolve over the restored Jira stack (a `Transport` plus the `board:` block's
 * host, project key and catalogs), and neither is built out of the other's dependencies: a
 * Jira project needs no Azure DevOps caller, and an Azure DevOps project needs no Xray token.
 * `none` (or an empty value) means the project chose no tracker: a consumer skips, it does not
 * guess one.
 *
 * `resolveResults` is the same resolution for the results side, which is a separate interface
 * because a provider may write results without being able to answer `queryItems` (and the other
 * way round). It also takes the two names a `.env` selects a provider BY (`xray`, `jira`), because
 * `TMS_PROVIDER` is written that way, and it answers `none` with a port that records nothing: a
 * project with no tracker is a selection, and the sync turns it into a skip.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { JiraModality, JiraTrackerOptions } from './jira.ts';
import type { ResultsPort, TrackerPort } from './port.ts';

import { createAzureDevOpsTracker } from './azure-devops.ts';
import { createJiraResults, jiraResultsFromEnv } from './jira-results.ts';
import { createJiraTracker } from './jira.ts';
import { TrackerError } from './port.ts';

/** The restored Jira stack's own inputs: a Transport, the board slice, and the uploader attach needs. */
export type JiraResolveOptions = Omit<JiraTrackerOptions, 'modality'>;

/**
 * What a resolution needs, per provider. Never both at once in practice: a consumer builds the
 * block its configured source needs and `resolveTracker` names the one that is missing.
 */
export interface ResolveOptions {
  /** The Azure DevOps MCP caller (`connectAdoMcp().call`, a fake in a test); `azure-devops` only. */
  call?: AdoToolCaller
  /** `AZURE_DEVOPS_PROJECT`; `azure-devops` only. */
  project?: string
  /** `AZURE_DEVOPS_TEST_PLAN_ID`, the plan `listCases` walks when the caller names none. */
  testPlanId?: string | null
  /** The Jira stack: `transport`, the board block slice and, when evidence is published, `uploadAttachment`. */
  jira?: JiraResolveOptions
  /** Where the Jira results side reads its credentials and its run context; the process environment by default. */
  env?: Readonly<Record<string, string | undefined>>
}

/** The Azure DevOps adapter, refusing by name when the caller this build needs was not passed. */
function resolveAzureDevOps(options: ResolveOptions): TrackerPort & ResultsPort {
  const call = options.call;
  if (call === undefined) {
    throw new TrackerError('unconfigured', 'the azure-devops tracker needs the Azure DevOps MCP caller: resolve it with { call: connectAdoMcp().call, project } (scripts/ado-mcp.ts), and set issue_tracker: azure-devops in .agents/project.yaml.');
  }
  return createAzureDevOpsTracker({ call, project: options.project ?? '', testPlanId: options.testPlanId ?? null });
}

/** The Jira adapter of either modality, refusing by name when the restored stack was not passed. */
function resolveJira(source: JiraModality, options: ResolveOptions): TrackerPort & ResultsPort {
  const jira = options.jira;
  if (jira === undefined) {
    throw new TrackerError('unconfigured', `the ${source} tracker needs the Jira stack: resolve it with { jira: { transport, config } } — the restored Transport (cli/lib/sprint-source/transport.ts) and the board block's project key and catalogs. This build serves ${source} through that stack, and serves no half-wired Jira.`);
  }
  return createJiraTracker({ ...jira, modality: source });
}

/**
 * The adapter of the configured source.
 *
 * Fails by name, never silently: `unconfigured` for a source whose variables (or whose whole
 * stack) are not set, `refused` for a value that is not a source at all (a typo must not read
 * as "no tracker").
 */
export function resolveTracker(source: string, options: ResolveOptions): TrackerPort & ResultsPort {
  switch (source) {
    case 'azure-devops':
      return resolveAzureDevOps(options);
    case 'jira-xray':
    case 'jira-native':
      return resolveJira(source, options);
    case '':
    case 'none':
      throw new TrackerError('unconfigured', `no tracker is configured (source ${source === '' ? 'empty' : '"none"'}): there is no adapter to resolve, and nothing to read or write.`);
    default:
      throw new TrackerError('refused', `${JSON.stringify(source)} is not a tracker source: use azure-devops, jira-xray, jira-native or none`);
  }
}

/** The port of a source that records nothing: `none` is a selection, and the sync skips on it. */
const NO_RESULTS: ResultsPort = {
  async recordResult() {
    return { written: false, skipped: true, reason: 'no tracker is configured' };
  },
};

/** `xray` is what `TMS_PROVIDER` says; `jira-xray` is what the board source says. Same adapter. */
function jiraModalityOf(source: string): JiraModality {
  return source === 'xray' ? 'jira-xray' : source as JiraModality;
}

/** The Jira results side of either modality, over the same restored stack and its own two doors. */
function resolveJiraResults(source: JiraModality, options: ResolveOptions): ResultsPort {
  const jira = options.jira;
  if (jira === undefined) {
    throw new TrackerError('unconfigured', `the ${source} results side needs the Jira stack: resolve it with { jira: { transport, config } } — the restored Transport (cli/lib/sprint-source/transport.ts) and the board block's project key and catalogs.`);
  }
  const tracker = createJiraTracker({ ...jira, modality: source });
  return createJiraResults({
    ...jiraResultsFromEnv(options.env ?? process.env, jira.config.catalogs.fields),
    modality: source,
    comment: async (id, body) => tracker.comment(id, body),
  });
}

/**
 * The results port of the configured provider.
 *
 * Fails by name like `resolveTracker`, with one difference the sync depends on: `none` and an empty
 * value resolve to a port that records nothing instead of throwing, so "this project has no
 * tracker" is a skip rather than an error.
 */
export function resolveResults(source: string, options: ResolveOptions): ResultsPort {
  switch (source) {
    case 'azure-devops':
      return resolveAzureDevOps(options);
    case 'xray':
    case 'jira-xray':
    case 'jira-native':
      return resolveJiraResults(jiraModalityOf(source), options);
    case '':
    case 'none':
      return NO_RESULTS;
    default:
      throw new TrackerError('refused', `${JSON.stringify(source)} is not a tracker source: use azure-devops, jira-xray, jira-native or none`);
  }
}
