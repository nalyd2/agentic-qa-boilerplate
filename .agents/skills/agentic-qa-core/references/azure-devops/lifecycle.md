# Azure DevOps lifecycle mechanics: objects, states, tags and the unmapped-state fallback

> Purpose: how the neutral lifecycle doctrine (`../../artifact-lifecycle.md`) is realized on Azure DevOps: which object carries each artifact, how a QA moment becomes a `System.State` or a tag, the live-state read, and the one read call the light verifier is allowed. Loaded only when the project selects `issue_tracker: azure-devops`.
> Use when: writing a state, an automation status, a tag or an assignee, or resolving a moment the process template does not name.
> Companion references: `integration.md` (tool map), `field-mapping.md` (field reference names), `test-management.md` (comment-versus-suite model), `../../artifact-lifecycle.md` (the doctrine this file realizes).

---

## 1. The objects

Azure DevOps decides the concrete object; the harness only decides the moment.

| Artifact | Azure DevOps object |
|---|---|
| Story | `User Story` work item |
| Bug / Defect / Improvement | `Bug` work item (a Defect or Improvement is a Bug with a classification tag) |
| Product Epic | `Epic` work item |
| QA process epics | `Epic` work item tagged `QA-Artifact` |
| Test Case | `Test Case` work item |
| ATP / ATR / STP / STR / RTR / FTP / Later-run record | structured comment on a work item |
| ATS / RTP / TS (feature-level) | static Test Suite in the project's Test Plan |
| MTP | the description of the QA Master Test Plan Epic |
| Shift-right test plan | `Task` work item |
| Precondition | text in the Test Case description |

`[QA] Shift-Left Review` is a child `Task` work item of the Story. Coverage Tech Story and Tech Debt use the project's tech work item type (a `User Story` or `Task` carrying the `tech-story` / `tech-debt` tag where the process has no such type).

## 2. Moments, states and tags

A QA moment is realized in one of two ways, in this order:

1. **A `System.State` the work item type already has** (Agile, Scrum, CMMI and Basic differ; a team may add states). Read the type's states with `wit_work_item` action `get_type`. Match the moment to the closest state with the synonym table of `../../artifact-lifecycle.md` §4.1. The first time a project needs a moment, confirm the match once through one question and record it in the session `test-session-memory.md`; it is sticky for the session.
2. **A tag** when no state fits: `qa-ready`, `qa-in-test`, `qa-approved`, `qa-blocked` on the work item (`System.Tags`, read-merge-write), plus a comment saying what happened. A tag moment is as real as a state moment: the verifier reads it the same way.

Never write a state name that `get_type` does not list. A moment the project cannot represent either way is reported, not faked.

The Test Case carries three independent axes, written with separate calls: `System.State` (the lifecycle), `Microsoft.VSTS.TCM.AutomationStatus` (`Not Automated` / `Planned` / `Automated`) and `System.Tags`. A failed second call leaves the first applied, so read the Test Case back after the whole set.

## 3. Writes

- **State**: `wit_work_item_write` action `update`, `System.State`.
- **Tags**: `System.Tags` is one semicolon-separated string. Read it, merge your tag, write the whole value back.
- **Assignee**: `System.AssignedTo`, set at create to the acting QA user; read before writing and never overwrite an existing owner (`../../defect-management-doctrine.md` Part 2).
- **Area path and iteration path**: `System.AreaPath` and `System.IterationPath`, inherited from the Story on every QA artifact.
- The stage-to-field mapping for a Test Case lives in `../../../test-documentation/references/tms-conventions.md` §5.

## 4. The unmapped-state protocol, mechanically

The protocol and its two question shapes are `../../artifact-lifecycle.md` §4 and §4.2. On this provider:

1. Resolve the target against the type's live states: `wit_work_item` action `get_type`. A state that matches the moment: write it and move on.
2. No state matches: list the type's live states and the transitions the process allows from the item's current state, then ask once.
3. A mapped state the server refuses (a required field, a state-transition rule, a permission): read the error in full, fill what the stage legitimately knows, re-write once, then ask.
4. On a user-approved skip, the artifact stays where it is and the light verifier records a stated N/A quoting the server's own words.

**Light verifier budget**: the single extra read the light stage verifier is allowed is one `wit_work_item` action `get` on the stage's primary id, to confirm its state.
