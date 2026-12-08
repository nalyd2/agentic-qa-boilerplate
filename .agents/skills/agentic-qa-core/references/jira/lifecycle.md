# Jira lifecycle mechanics: statuses, execution outcomes, labels and the unmapped-status fallback

> Purpose: how the neutral lifecycle doctrine (`../../artifact-lifecycle.md`) is realized on Jira: the two independent status axes, how a QA moment becomes a workflow status or a label, the live-workflow read and the fallback when nothing maps. Loaded only when the project selects a Jira-side provider.
> Use when: transitioning a Test, a Story or a Bug, writing an execution outcome, or resolving a moment the project's workflow does not name.
> Companion references: `integration.md` (slugs, tool resolution), `field-mapping.md`, `test-management.md`, `../../../test-documentation/references/jira/xray-platform.md` §4 (the two status axes), `../../artifact-lifecycle.md` (the doctrine this file realizes).

---

## 1. Two independent status axes

| Axis | Lives on | Values | Source of the names |
|---|---|---|---|
| Lifecycle (workflow status) | the issue itself | `Draft` / `In Design` / `READY` / `MANUAL` / `In Review` / `Candidate` / `In Automation` / `Pull Request` / `AUTOMATED` / `DEPRECATED` for a Test; the story and bug workflows for their own types | `.agents/jira-workflows.json` (`work_types.<slug>`), authoritative: a name that is not there does not exist in the instance |
| Execution outcome | the `Test Run` inside a `Test Execution` (Xray); the `Test Status` field in `jira-native` | `TODO` / `EXECUTING` / `PASS` / `FAIL` / `ABORTED` / `BLOCKED` | the field's option list (`.agents/jira-required.yaml` `test_status.options`) |

They are different fields, and a combination across them is legitimate: a Test at `AUTOMATED` whose last run is `FAIL` is live in CI and failing.

The roll-up of a Story's results comes from the latest execution outcome of each of its Tests, never from the lifecycle status.

## 2. Moments, statuses and labels

A QA moment is realized in one of two ways, in this order:

1. **A workflow status the work type already has.** Resolve the name from `.agents/jira-workflows.json` and transition with `{{jira.transition.<work_type>.<slug>}}`. Never write a status by name: a transition is the only way to move an issue, and the transition must be allowed from the current status.
2. **A label** when no status fits: `qa-ready`, `qa-in-test`, `qa-approved`, `qa-blocked` on the issue, plus a comment saying what happened. Jira has labels, not tags; the read-merge-write rule is the same, and a label moment is as real as a status moment.

Never skip a status. A Test moved to `READY` by mistake goes back with the `back` transition rather than by editing a field. `MANUAL` and `AUTOMATED` are both terminal for day-to-day work, and a `MANUAL` Test can re-enter `In Review`, `Candidate` or `AUTOMATED` if ROI changes. `DEPRECATED` is reachable from any status and recovers to `Draft`.

Refresh the catalog with `bun run jira:sync-workflows` when a project renames a status or a transition.

## 3. Writes

- **Status**: `[ISSUE_TRACKER_TOOL]` transition to `{{jira.status.<work_type>.<slug>}}` (the literal command belongs to `/acli`), then read the issue back and confirm the new status at the destination (Critical Rule #16).
- **Labels**: set at create where possible; a later change goes through the tool, and the field is rewritten whole (read, merge, write).
- **Components**: the product-area axis, mandatory on every QA artifact except the feature-level `TS:` set (`field-mapping.md` §3). They are set at create time: the CLI edit path cannot write components, and it reports success while leaving them unchanged.
- **Assignee**: the acting QA user at create; read before writing and never overwrite an existing owner (`../../defect-management-doctrine.md` Part 2). The QA owner slug is `{{jira.qa_assignee}}`.
- The stage-to-field mapping for a Test Case lives in `../../../test-documentation/references/tms-conventions.md` §5.

## 4. The unmapped-status protocol, mechanically

The protocol and its two question shapes are `../../artifact-lifecycle.md` §4 and §4.2. On this provider:

1. Resolve the target against `.agents/jira-workflows.json` for the work type. A status that matches the moment and is reachable by a declared transition: transition and move on.
2. No status matches, or no allowed transition leads there: list the work type's live statuses and the transitions the workflow allows from the current one, then ask once.
3. A mapped status the server refuses (a transition condition, a permission, a required field): read the error in full, fill what the stage legitimately knows, re-write once, then ask.
4. On a user-approved skip, the issue stays where it is and the light verifier records a stated N/A quoting the server's own words.

**Light verifier budget**: the single extra read the light stage verifier is allowed is one read of the stage's primary issue (its synced `.md`, or a trivial single-issue read through `[ISSUE_TRACKER_TOOL]` for a trivial status check), to confirm its status.
