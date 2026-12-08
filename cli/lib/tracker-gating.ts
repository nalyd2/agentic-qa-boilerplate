import type { IssueTracker } from './issue-tracker.ts';

/**
 * Whether the tracker readiness phase is skipped: `INSTALL_SKIP_TRACKER=1`, or a
 * tracker that is not Azure DevOps — a GitHub or `none` project has no Azure
 * DevOps organization, work items or sign-in to check.
 */
export function skipTrackerPhase(tracker: IssueTracker, skipEnv: boolean): boolean {
  return skipEnv || tracker !== 'azure-devops';
}

/**
 * The external CLIs each tracker's phase needs. Azure DevOps needs none: the
 * shared MCP launcher signs in by itself (interactive browser, or an active
 * `az login` when `AZURE_DEVOPS_AUTH=azcli`), so there is no token or CLI to check.
 */
const TRACKER_CLIS: Readonly<Record<IssueTracker, readonly string[]>> = {
  'azure-devops': [],
  'github': ['gh'],
  'none': [],
};

/** Which of the tracker phase's CLIs are missing on this machine. */
export function missingClisFor(tracker: IssueTracker, externalClis: Record<string, string>): string[] {
  const needed = TRACKER_CLIS[tracker];
  return Object.entries(externalClis)
    .filter(([name, status]) => status === 'missing' && needed.includes(name))
    .map(([name]) => name);
}
