import type { IssueTracker } from './issue-tracker.ts';

/**
 * Which readiness step the tracker phase runs for a selection: `acli` probes the Atlassian CLI,
 * `azure-devops` reports the names the MCP launcher needs, `github` runs the board-scope probe
 * out of the skipped phase, and `none` has nothing to report.
 */
export type TrackerReadiness = 'acli' | 'azure-devops' | 'github' | 'none';

/**
 * What the tracker phase needs, per SELECTION. One table, because the phase, the CLIs it asks
 * for and the step that reports them are the same answer: a project that picked Jira is asked
 * for `acli` and its step probes it, an Azure DevOps project is asked for no CLI at all (the
 * shared MCP launcher signs in by itself, interactive browser or an active `az login`) and its
 * step reports the two names the launcher needs, and a GitHub project's readiness is the `gh`
 * row of the preflight.
 */
const TRACKER_PHASE: Readonly<Record<IssueTracker, { runs: boolean, clis: readonly string[], readiness: TrackerReadiness }>> = {
  'jira': { runs: true, clis: ['acli'], readiness: 'acli' },
  'azure-devops': { runs: true, clis: [], readiness: 'azure-devops' },
  'github': { runs: false, clis: ['gh'], readiness: 'github' },
  'none': { runs: false, clis: [], readiness: 'none' },
};

/**
 * The step a selection's readiness phase runs. A property of the selection, never of
 * `INSTALL_SKIP_TRACKER`: callers ask `skipTrackerPhase` first, so a skipped phase runs no step.
 */
export function trackerReadiness(tracker: IssueTracker): TrackerReadiness {
  return TRACKER_PHASE[tracker].readiness;
}

/**
 * Whether the tracker readiness phase is skipped: `INSTALL_SKIP_TRACKER=1`, or a selection
 * with no readiness phase of its own (`none`, and `github`, whose readiness is the preflight's
 * `gh` row). A value outside the enum never reaches here as itself — `describeIssueTracker`
 * folds it to `none` — so an unsupported value skips the phase instead of running it against a
 * provider nobody chose.
 */
export function skipTrackerPhase(tracker: IssueTracker, skipEnv: boolean): boolean {
  return skipEnv || !TRACKER_PHASE[tracker].runs;
}

/** Which of the tracker phase's CLIs are missing on this machine. */
export function missingClisFor(tracker: IssueTracker, externalClis: Record<string, string>): string[] {
  const needed = TRACKER_PHASE[tracker].clis;
  return Object.entries(externalClis)
    .filter(([name, status]) => status === 'missing' && needed.includes(name))
    .map(([name]) => name);
}
