import type { IssueTracker } from './issue-tracker.ts';

/**
 * What the tracker phase needs, per SELECTION. One table, because the phase and its CLIs are
 * the same answer: a project that picked Jira is asked for `acli`, an Azure DevOps project is
 * asked for no CLI at all (the shared MCP launcher signs in by itself, interactive browser or
 * an active `az login`), and a GitHub project's readiness is the `gh` row of the preflight.
 */
const TRACKER_PHASE: Readonly<Record<IssueTracker, { runs: boolean, clis: readonly string[] }>> = {
  'jira': { runs: true, clis: ['acli'] },
  'azure-devops': { runs: true, clis: [] },
  'github': { runs: false, clis: ['gh'] },
  'none': { runs: false, clis: [] },
};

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
