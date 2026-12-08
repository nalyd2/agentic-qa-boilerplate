---
name: sprint-testing
description: "Runs in-sprint manual QA per work item through the tracker MCP: plan, execute and report. Use when testing a user story; retesting a bug fix; smoke-testing or exploring a work item's feature; working the sprint QA backlog or resuming a work item. Not for ticket-free exploration (exploratory-testing)."
license: MIT
compatibility: [claude-code, copilot, cursor, codex, opencode, pi]
complementary_categories: [testing-e2e, testing-api, issue-tracker, tms]
metadata:
  kind: workflow
  requires_capabilities: [db, api-schema]
  stage_owner: true
# compact_rules is consumed VERBATIM by scripts/build-skill-registry.ts (frontmatter-first,
# no truncation). Keep in sync with the binding doctrine below and in references/.
compact_rules: |
  - Resolve the provider from `.agents/project.yaml` (`issue_tracker`, `TMS_PROVIDER`) and call that tracker's tool directly: read stories and bugs through `[ISSUE_TRACKER_TOOL]` (detail, batch, comments, search); write through `[ISSUE_TRACKER_TOOL]` (update, comment, link, attachment); manage plans, containers and Test Cases through `[TMS_TOOL]`. No REST script, no local mirror, no token. Contract: `agentic-qa-core/references/<provider>/integration.md`. Ids take the provider's shape (an integer on Azure DevOps, a `PROJ-101` key on Jira).
  - Results limitation, stated wherever results appear: the MCP cannot create Test Runs or record Test Results. A result is a structured `## Test Result: ...` comment on the Test Case (plus an optional evidence attachment); native Test Runs come from the CI pipeline's JUnit publishing and are only readable here (`[TMS_TOOL] build-results read`).
  - AC-pass is the floor, not the goal. Coverage is AC-conformance plus risk beyond the ACs (boundaries, errors, states, anomalies), so never report "% of ACs verified" as completeness. (Canon: `agentic-qa-core/references/test-design-doctrine.md`.)
  - 1:N is the default: explode every non-trivial AC into several cases (EP partitions, boundaries, states, contexts). Collapsing an AC to one case needs a written "trivially atomic" justification.
  - Apply techniques by trigger: EP always; BVA wherever a range / limit / length / date-window exists; State-Transition for stateful entities; Decision Table when 2+ conditions interact; Pairwise when 3+ combinable factors (log the reduction); Error-Guessing charters for experience-based risk.
  - A criterion is a business assertion; a test case is a concrete exploration of it. Run the Test-Design Checklist before finalizing the ATP.
  - Classify before filing; do not default to "Bug". A Bug is a feature already live above Staging (end-user visible). A Defect is a feature still pre-release (Staging or below), the normal output of sprint testing. An Improvement is not a broken AC (an enhancement, or an under-specified or absent AC surfaced by a test-beyond-AC). Classification follows the feature's lifecycle stage, not where the problem was found. All three are `Bug` work items told apart by a classification tag. (Canon: `agentic-qa-core/references/defect-management-doctrine.md` Part 1.)
  - QA owner: the assignee of the Story's QA task records the QA who followed the Story. Shift-Left fills it and it stays for the Story's whole life. Set it (authenticated session user) at `start_testing` only when still empty, and set it on every filed Bug / Defect / Improvement. Read before write and never overwrite an existing owner. The Story's own `the assignee field` follows the dev model (it moves to the QA at Ready For QA) and the harness never restores a previous owner (Part 2).
  - The area path (`the product-area field`, mandatory) is the affected product module and must already exist in the project settings (Part 3).
  - Three axes: the parent is the QA Defect Management process epic (`qa.qa_epics.defect_epic`, found-or-created; never a product or dev epic, never the Story); the work item link is the source Story (traceability); the area path is the product module (Part 4).
  - `Microsoft.VSTS.Common.Priority` is derived from `Microsoft.VSTS.Common.Severity` (critica = 1 - Critical / priority 1, mayor = 2 - High / 2, moderada = 3 - Medium / 3, menor and trivial = 4 - Low / 4); override with a one-line justification (Part 5.1).
  - Mode comes from `$ARGUMENTS`: a first token naming a mode (`single-issue`, `sprint-wide`) is the mode and the rest is forwarded. Otherwise ask the mode question; never infer it.
  - Three stages, always in order: Stage 1 Planning, Stage 2 Execution, Stage 3 Reporting. Stages 4, 5 and 6 go to `test-documentation`, `test-automation` and `regression-testing`.
  - QTU (optional audit aid): when Stage 3 approves a Story (`qa_sign_off` to the `qa_approved` moment), post a `QTU cycle N: +x K (total y K) source=<harness|human>` comment if the harness shows the tokens (K = input plus output, cache reads reported separately) or a human enters them. Empty is a valid, stated N/A and never fails a verifier. The value is cumulative: when the Story returns to QA (retest, `back_from_qa_approved`, fix loops), read the latest `QTU cycle` comment first, add this cycle's measured delta, never overwrite; an empty history gets just this cycle's delta. Never estimate or invent a number.
  - the tracker is the source of truth. Read work items through the MCP each time (`[ISSUE_TRACKER_TOOL]` `get` with `expand: relations`, then `list_comments`). There is no synced `.md` mirror and no CLI fallback.
  - Bugs run the veto, triage and risk-score decision tree before any ATP is written.
  - Stage 1's Shift-Left short-circuit is fail-closed: the `shift-left-reviewed` and dated tags alone run the full flow. Phases 1-3 are skipped only on cited evidence: a pre-sprint `## Acceptance Test Plan (ATP)` comment on the Story, a dated tag under 30 days old, and refined ACs that still match the Story. Stage 1 writes neither those tags nor that comment before the check (`references/acceptance-test-planning.md` §0.0).
  - Execution is a smoke pass first, then trifuerza (UI/API/DB) exploration; capture evidence under the PBI folder.
  - A TC is PASSED or FAILED only when observed in the environment its precondition names; a unit test, green CI, a code read or another environment leaves it NOT RUN. NOT RUN runs the blocking ladder (preflight and recreate, then QA defers an external cause with a follow-up task, then developers, then the owner if unsure or when a non-external block leaves nothing to try) and is never recorded FAILED. A confirmed FAIL is reported at once with the BLOCKED cases listed; an open BLOCKED gates the sign-off only. Canon: `agentic-qa-core/references/discovery-driven-doctrine.md` §5.
  - Stage 1: a case that needs a precondition another person owes (a developer who must run a sync or a worker) is requested then: one comment on the Story naming the cases, the person and the date needed, read back and noted under the case, so a later deferral can show it was asked for in time (a routine without a covering brief posts nothing and reports `not requested`). Canon: `sprint-testing/references/acceptance-test-planning.md` §"Request the preconditions other people owe".
  - Before any case is written BLOCKED or DEFERRED (execution), run the unblock preflight `sprint-testing/references/preflight-gate.md`: scope test (out of scope is DROPPED with one ATR line, never deferred), false-block guard, self-unblock through data, then the external test. DEFER only on an external cause with an evidence pointer per attempt; keep the preflight record on the case. A precondition requested late is posted with a needed-by date (when this Story's execution must finish); the case stays BLOCKED until it passes, then rerun the preflight before dispatching Reporting; not posted, it stays BLOCKED.
  - A Story, Tech Story or Tech Debt carrying any DEFERRED (execution) case needs, before its sign-off (`qa_sign_off`, or `test_finished` for the tech types): the notice comment on the item; then the owner's OK (the owner signs the transition: whoever launched the session, or whom the brief names), given after it and covering the listed case ids. With the owner at the keyboard of the session that runs the stage, their own answer there counts, typed in its chat or picked in the harness's structured-question tool on a question listing the case ids (never a default or timed-out prompt), recorded in the ATR with its timestamp and the words `owner OK given in session` (the agent writes that record and no verifier can open it: the guarantee is the owner's presence). With nobody at that keyboard (a fleet worker, a conductor relaying, a routine) it needs a pointer that can be opened: the owner's comment on the item (preferred), or their answer on the Sprint Board (accepted, though it does not prove who typed it); the Stage 3 session, and round close in a fleet, open it and record author and time. Both readers check each preflight record names what was tried with its evidence pointer; neither form of OK means no PASSED. A brief or a relay only carries the pointer and never stands in for the owner's words; never a blanket advance approval, never an answer another session relays without the pointer, never a comment an agent session posted, even from the owner's account, and never written by the agent, conductor or launcher. Then the `qa.deferral.label` tag applied and read back. Pending is `waiting for owner OK`: the item stays in test (a tech item in review), the ATR stays active, the ATP and ATS are untouched, no pass comment, the queue row and report say so, the board never reads PASSED, and the worker may close. A refusal means the deferral is not accepted: the cases return to BLOCKED with the owner's answer recorded, the item stays in test and the session keeps waiting on the precondition like any block. Plan rows follow the transition, and each case runs when its precondition arrives. Canon: `sprint-testing/references/shift-right-deferral.md`.
  - A bug retest never closes on a deferral: `retest_passed` requires the repro case observed PASSED; otherwise the bug stays `ready_for_qa`.
  - API testing is a three-tool maneuver: the OpenAPI MCP for the schema (read-only), `bun run api:login` for the token (written to `.auth/tokens.env`), and **curl** for authenticated requests. Never execute through the OpenAPI MCP. Canon: `agentic-qa-core/references/api-testing-doctrine.md`.
  - Every role signs in through the app's own login only (UI form to `.auth/<env>-<role>.json`, or `bun run api:login --role <role>`). Never obtain a session through a service-role or admin key, an admin user-management API, a server-generated magic link or reset token, a locally signed JWT or a database session row; seeding test DATA through API or DB stays allowed. An auth story runs end to end through a real inbox (`/resend-cli`); `production` uses dedicated synthetic QA accounts only. A check that seems to need a shortcut is a blocker to report. Canon: `agentic-qa-core/references/browser-sessions.md` §4.
  - Consult `business-domain-context` (`bun run context:map business-domain-context`) before authoring the ATP, refined ACs and TC outlines.
  - On any subagent failure: stop, report the partial state, offer retry / skip-stage / abort. No auto-fix, no auto-rollback. A skill that itself broke (a wrong step, a missing verifier, a stale rule) is reported upstream per `../agentic-qa-core/references/upstream-feedback.md`: drafted and redacted locally, filed only on explicit OK, verified with `gh issue view`.
  - Stage 1 suite-first order (authoritative): the Story's coverage backbone is its **ATS** (`ATS: {US_ID}: {story title}`, a static Test Suite in the project's Test Plan, mandatory per Story even with one TC; `{US_ID}` is the Story's work item id). Find-or-create the suite, create each sprint `Test Case` with the coverage edge = the Story id (the direct `tests` edge is the coverage truth) and add it with `[TMS_TOOL] membership write` action `add_test_cases`. Suite membership organises execution and covers nothing on its own; a TC without the `tests` edge is an orphan.
  - The ATP is a `## Acceptance Test Plan (ATP)` comment on the Story, find-or-created in Stage 1 (pre-sprint it exists only when Shift-Left published it; Stage 1 refines it into the executable superset). The ATP's and the ATR's test lists are derived from the ATS membership (`[TMS_TOOL] list_cases`), never kept as independent id lists (hand-kept lists drift and corrupt coverage).
  - ATR always with environment (hard gate): the `## Acceptance Test Results (ATR)` comment (or the bug's `ReTest` comment) carries a `Test Environment` line resolved from `active_env` in `.agents/project.yaml` (or the session env switch). An ATR without environment fails the Stage-1 DoD gate (`agentic-qa-core/references/stage-gates.md`).
  - Bug retest: one repro `Test Case` by default, created at fix-verification time (Stage 2) with the coverage edge = the Bug id and executed and recorded in the `ReTest: {BUG_ID}: {summary}` comment (on the Bug and on the repro Test Case); 1:N only with a written test-design justification. Without Stage-1 TCs the bug itself is the immediate retest case, and persistent-Test decisions defer to Stage 4.
  - STP find-or-create fires on the sprint's first work item: a `## STP: Sprint#{N}: {objective}` comment on the QA Master Test Plan Epic (a living planner, so refresh it in place and keep progress current as `## STP log: Sprint#{N}: <id>` comments). The sprint recap `## STR: Sprint#{N}: Regression Testing` comment (same epic) is written at sprint close and names both the STP and the RTP suite. RTRs recorded during the sprint (`## RTR: {scope-id}: Regression Testing`, one per regression verdict) belong to `/regression-testing`.
  - Two modes, asked at Session Start and never inferred: `sprint-wide` (the whole sprint's QA backlog) or `single-issue` (one work item from it). Only `sprint-wide` creates or updates the STP and the sprint session pair; `single-issue` creates neither.
  - Scope (single-issue or sprint-wide) is one axis; executors (1 or N) is the other. One executor is the default and unchanged in every detail. N>1 ("fleet mode") is sprint-wide only and fires when the user answers the executors question with N (`orchestration.max_workers` in `.agents/project.yaml` is a round cap, never a switch). The orchestration gate decides only who opens the sessions (pass: Orca launches and supervises; fail: the human pastes the same launch lines), never what an issue's pipeline does. Canon: `sprint-testing/references/fleet-conductor.md`.
  - Fleet mode invariants: the launch file is always written (without the gate the human pastes its N lines), and when the gate fails the orchestration tool is never named to the user. A worker is single-issue mode, detected from the prompt token `fleet worker` plus its brief (env vars are an optional extra signal on the human-paste path only). A worker has no checkpoints, cannot skip its preflight MCP probes, makes zero sprint-altitude writes, never writes its Epic's `## Module Context (QA)` section (it stages `## Module Learnings (candidate)` in its `test-session-memory.md`; the conductor publishes once per module), and runs to `worker_done` without returning to its prompt. **Rounds** (concurrency groups) are not **waves** (state buckets).
  - `sprint-wide` is a real session scope, not a folder: `.session/sprint-testing/sprint-<N>/{plan.md, progress.md}` per `agentic-qa-core/references/session-management.md` §6/§7, holding one nested `<ID>/` sub-scope per work item. `plan.md` is the local STP (queue, waves, assignment); `progress.md` is the append-only sprint log, one entry per work item close. There is no local sprint tracker file; anything the team needs lives in the STP comment in the tracker.
  - Sprint scope is a WIQL query, never a hardcoded type list: take the coverable work item types (the requirement type of the project's process, `Bug`, and the tech item type or tag the project uses), confirm each exists with `[ISSUE_TRACKER_TOOL]` action `get_type`, and filter by `the iteration field`. A type the project lacks is skipped with a note, never a blocker.
  - STP maintenance parity (concurrent testers): `plan.md` mirrors the STP comment body, which is rewritten in place, so one writer (whoever plans the sprint) and read first before writing. `progress.md` mirrors the `## STP log` comments, append-only on both sides, one comment per work item close, so two testers never clobber each other. Where the comment log and a Story's ATR disagree, the ATR wins: it is the artifact of record.
---

## Forbidden invocations

Never invoke `/sdd-*` skills from this workflow. SDD is an optional ceremony the
user installs; this skill ships self-contained and does not chain into it. To
refactor KATA, fixtures, `cli/`, `scripts/` or the `api/schemas/` pipeline, exit
this skill and invoke `/framework-development`, which runs Plan, Code, Verify,
Archive natively and needs no SDD.

The boundary is mechanical: `scripts/lint-skills.ts` rejects any `/sdd-` mention
outside this section. See `.agents/skills/agentic-qa-core/references/skill-composition-strategy.md`
§4 (it governs users who install SDD by hand).

# Sprint Testing: Plan, Execute, Report per Work Item

> **The tracker is a selection, never a name.** This skill reads `.agents/project.yaml` (`issue_tracker: jira | azure-devops | none`, `TMS_PROVIDER: xray | jira | azure-devops | none`) and loads the reference folder of the provider it selected: `../agentic-qa-core/references/<provider>/` for the tool surface, the traceability edges, the lifecycle and the fields, and `../test-documentation/references/<provider>/` for the artifact-authoring view. Every step below that needs a concrete API says "mechanics: `references/<provider>/…`": that is where the provider's tool name, field name, state name and link type live, and nowhere else. The doctrine in this file is provider-neutral, and the same words are true on both providers.

This skill drives the manual and exploratory QA loop for work items during a sprint, in three stages that always run in this order: **Stage 1 Planning, Stage 2 Execution, Stage 3 Reporting**. Stages 4, 5 and 6 belong to other skills, which it hands off to at the end.

The pipeline is the same in every mode; only the entry point and the bookkeeping differ. **Single-issue** takes one work item at a time. **Sprint-wide** takes the whole sprint's QA backlog under a sprint-level session pair. "Issue" means every coverable work item type of the project (the requirement type of its process, usually `User Story`; `Bug`; and the tech item type or tag the project uses), not only stories.

---

## How this skill talks to the tracker

This skill never names a provider. It reads `.agents/project.yaml` (`issue_tracker`, `TMS_PROVIDER`), loads that provider's reference folder, and calls the tracker's own tool directly. The agent reads the user story and documents and updates the Test Cases itself; there is no REST script and no local mirror of the tracker. Sign-in belongs to that integration (`agentic-qa-core/references/<provider>/integration.md` §2); this skill never asks for, stores or passes a credential. The full tool and `action` map is `agentic-qa-core/references/<provider>/integration.md` §3; the Test Plan / Suite / Test Case model is `test-documentation/references/<provider>/test-management.md`; what breaks at write time is `agentic-qa-core/references/<provider>/publishing-gotchas.md`. Read the first before the first call.

| Step | Tool call |
|---|---|
| Read the Story or Bug, its acceptance criteria and links | `[ISSUE_TRACKER_TOOL]` action `get` (`id`, `expand: relations`, `fields`), then `list_comments` |
| Read many, resolve a WIQL result | `[ISSUE_TRACKER_TOOL]` action `get_batch` (`ids`) |
| Build the sprint queue | `[ISSUE_TRACKER_TOOL] query` action `wiql`, or `[ISSUE_TRACKER_TOOL]` action `list_for_iteration` |
| Learn a type's fields and states | `[ISSUE_TRACKER_TOOL]` action `get_type` |
| Find or create the ATS suite, list its Test Cases | `[TMS_TOOL]` actions `list_suites`, `list_cases`; `[TMS_TOOL] membership write` action `create` |
| Create a Test Case, update its steps | `[TMS_TOOL] case write` actions `create` (the coverage edge = the Story id), `update_steps` |
| Put Test Cases in a suite | `[TMS_TOOL] membership write` action `add_test_cases` |
| Update a Test Case or a work item field, tag or state | `[ISSUE_TRACKER_TOOL] update` action `update` |
| Write the ATP, ATR, QA comment, STP, result record | a `[ISSUE_TRACKER_TOOL]` comment write actions `add`, `update` (`format: Markdown`) |
| File a Bug, a QA task | `[ISSUE_TRACKER_TOOL] update` actions `create`, `add_child` |
| Link Test Case to Story, Bug to Story | `[ISSUE_TRACKER_TOOL] link write` action `link` (`tests`, `tested by`, `related`, `predecessor`, `parent`) |
| Attach evidence | `[ISSUE_TRACKER_TOOL] attachment upload`, then `[ISSUE_TRACKER_TOOL] attachment link` |
| Read the results of a CI build | `[TMS_TOOL] build-results read` (read only) |

**Limitation, honest and permanent:** the MCP cannot create Test Runs or record Test Results. A manual or automated result from this skill is a structured `## Test Result: PASSED | FAILED | NOT RUN` comment on the Test Case (outcome, environment, run link, date, evidence, notes), with an optional evidence attachment. Native Test Runs and the Test Results tab come from the CI pipeline, which publishes the JUnit file Playwright already emits; the MCP can only read them afterwards. Never write "Test Run created" or "result recorded in the Test Plan" when only a comment exists (`<provider>/integration.md` §7).

---

## Dependencies

Requires `agentic-qa-core`. Three of its references are read before the work they govern:

- `agentic-qa-core/references/<provider>/integration.md`, before the first MCP call (tool map, ids, comment shapes, the results limitation).
- `agentic-qa-core/references/test-design-doctrine.md`, before designing any ATP or TC coverage from acceptance criteria (five principles, floor-not-ceiling coverage, 1:N explode-default, formal-technique triggers).
- `agentic-qa-core/references/defect-management-doctrine.md`, before taking a Story into testing and before filing any Bug, Defect or Improvement (classification by feature lifecycle, QA-owner self-assign and never-overwrite, mandatory area path, the three-axis model, Severity to Priority).

The other references it ships (`briefing-template.md`, `dispatch-patterns.md`, `orchestration-doctrine.md`, `session-management.md`, `preflight-gate.md`, `adr-doctrine.md`) are read by the sections that cite them.

## Compact Rules

Test-design doctrine (binding; the registry carries the full rules from the frontmatter, the canon is `agentic-qa-core/references/test-design-doctrine.md`):

- AC-pass is the floor, not the goal: coverage is AC-conformance plus risk beyond the ACs, and "% of ACs verified" is never completeness.
- 1:N is the default; collapsing an AC to one case needs a written "trivially atomic" justification.
- Apply techniques by trigger: EP always; BVA for any range, limit, length or date-window; State-Transition for stateful entities; Decision Table when 2+ conditions interact; Pairwise when 3+ combinable factors (log the reduction); Error-Guessing charters for experience-based risk.
- Run the Test-Design Checklist before finalizing the ATP.

Defect-management doctrine (binding; same arrangement, canon `agentic-qa-core/references/defect-management-doctrine.md`):

- Classify before filing, never default to "Bug": Bug is a feature live above Staging, Defect a feature still pre-release (the normal output of sprint testing), Improvement is not a broken AC. Classification follows the feature's lifecycle stage (Part 1).
- The QA owner (assignee of the Story's QA task) is set at `start_testing` only when still empty, and on every filed Bug / Defect / Improvement. Read before write and never overwrite an existing owner (Part 2).
- The area path (`the product-area field`, mandatory) must already exist in the project settings (Part 3).
- Parent is the QA Defect Management process epic (`qa.qa_epics.defect_epic`), the work item link is the source Story, the area path is the product module (Part 4).
- `Microsoft.VSTS.Common.Priority` is derived from `Microsoft.VSTS.Common.Severity` (critica = 1 - Critical / 1, mayor = 2 - High / 2, moderada = 3 - Medium / 3, menor and trivial = 4 - Low / 4); override with a one-line justification (Part 5.1).

Sprint-testing operational rules:

- Call the tracker MCP tools directly for every read and write (table above). There is no CLI, no sync script and no local mirror of the tracker.
- Results limitation, stated wherever results appear: the MCP cannot create Test Runs or record Test Results; a result is a comment on the Test Case, and native Test Runs come from the CI pipeline's JUnit publish.
- Mode comes from `$ARGUMENTS`: a first token naming a mode (`single-issue`, `sprint-wide`) is the mode and the rest is forwarded. Otherwise ask the mode question; never infer it.
- Three stages, always in order: Stage 1 Planning, Stage 2 Execution, Stage 3 Reporting. Stages 4, 5 and 6 go to `test-documentation`, `test-automation` and `regression-testing`.
- QTU (optional audit aid): when Stage 3 approves a Story (`qa_sign_off` to the `qa_approved` moment), post a `QTU cycle N: +x K (total y K) source=<harness|human>` comment if the harness shows the tokens (K = input plus output, cache reads reported separately) or a human enters them. Empty is a valid, stated N/A and never fails a verifier. The value is cumulative: when the Story returns to QA (retest, `back_from_qa_approved`, fix loops), read the latest `QTU cycle` comment first, add this cycle's measured delta, never overwrite; an empty history gets just this cycle's delta. Never estimate or invent a number.
- the tracker is the source of truth. Read work items through the MCP each time (`[ISSUE_TRACKER_TOOL]` `get` with `expand: relations`, then `list_comments`).
- Bugs run the veto, triage and risk-score decision tree before any ATP is written.
- Stage 1's Shift-Left short-circuit is fail-closed: the `shift-left-reviewed` and dated tags alone run the full flow. Phases 1-3 are skipped only on cited evidence: a pre-sprint `## Acceptance Test Plan (ATP)` comment on the Story, a dated tag under 30 days old, and refined ACs that still match the Story. Stage 1 writes neither those tags nor that comment before the check (`references/acceptance-test-planning.md` §0.0).
- Execution is a smoke pass first, then trifuerza (UI/API/DB) exploration; capture evidence under the PBI folder.
- A TC is PASSED or FAILED only when observed in the environment its precondition names; a unit test, green CI, a code read or another environment leaves it NOT RUN. NOT RUN runs the blocking ladder (preflight and recreate, then QA defers an external cause with a follow-up task, then developers, then the owner if unsure or when a non-external block leaves nothing to try) and is never recorded FAILED. A confirmed FAIL is reported at once with the BLOCKED cases listed; an open BLOCKED gates the sign-off only. Canon: `agentic-qa-core/references/discovery-driven-doctrine.md` §5.
- Stage 1: a case that needs a precondition another person owes (a developer who must run a sync or a worker) is requested then: one comment on the Story naming the cases, the person and the date needed, read back and noted under the case, so a later deferral can show it was asked for in time (a routine without a covering brief posts nothing and reports `not requested`). Canon: `sprint-testing/references/acceptance-test-planning.md` §"Request the preconditions other people owe".
- Before any case is written BLOCKED or DEFERRED (execution), run the unblock preflight `sprint-testing/references/preflight-gate.md`: scope test (out of scope is DROPPED with one ATR line, never deferred), false-block guard, self-unblock through data, then the external test. DEFER only on an external cause with an evidence pointer per attempt; keep the preflight record on the case. A precondition requested late is posted with a needed-by date (when this Story's execution must finish); the case stays BLOCKED until it passes, then rerun the preflight before dispatching Reporting; not posted, it stays BLOCKED.
- A Story, Tech Story or Tech Debt carrying any DEFERRED (execution) case needs, before its sign-off (`qa_sign_off`, or `test_finished` for the tech types): the notice comment on the item; then the owner's OK (the owner signs the transition: whoever launched the session, or whom the brief names), given after it and covering the listed case ids. With the owner at the keyboard of the session that runs the stage, their own answer there counts, typed in its chat or picked in the harness's structured-question tool on a question listing the case ids (never a default or timed-out prompt), recorded in the ATR with its timestamp and the words `owner OK given in session` (the agent writes that record and no verifier can open it: the guarantee is the owner's presence). With nobody at that keyboard (a fleet worker, a conductor relaying, a routine) it needs a pointer that can be opened: the owner's comment on the item (preferred), or their answer on the Sprint Board (accepted, though it does not prove who typed it); the Stage 3 session, and round close in a fleet, open it and record author and time. Both readers check each preflight record names what was tried with its evidence pointer; neither form of OK means no PASSED. A brief or a relay only carries the pointer and never stands in for the owner's words; never a blanket advance approval, never an answer another session relays without the pointer, never a comment an agent session posted, even from the owner's account, and never written by the agent, conductor or launcher. Then the `qa.deferral.label` tag applied and read back. Pending is `waiting for owner OK`: the item stays in test (a tech item in review), the ATR stays active, the ATP and ATS are untouched, no pass comment, the queue row and report say so, the board never reads PASSED, and the worker may close. A refusal means the deferral is not accepted: the cases return to BLOCKED with the owner's answer recorded, the item stays in test and the session keeps waiting on the precondition like any block. Plan rows follow the transition, and each case runs when its precondition arrives. Canon: `sprint-testing/references/shift-right-deferral.md`.
- A bug retest never closes on a deferral: `retest_passed` requires the repro case observed PASSED; otherwise the bug stays `ready_for_qa`.
- API testing is a three-tool maneuver: the OpenAPI MCP for the schema (read-only), `bun run api:login` for the token (written to `.auth/tokens.env`), and **curl** for authenticated requests. Never execute through the OpenAPI MCP. Canon: `agentic-qa-core/references/api-testing-doctrine.md`.
- Every role signs in through the app's own login only (UI form to `.auth/<env>-<role>.json`, or `bun run api:login --role <role>`). Never obtain a session through a service-role or admin key, an admin user-management API, a server-generated magic link or reset token, a locally signed JWT or a database session row; seeding test DATA through API or DB stays allowed. An auth story runs end to end through a real inbox (`/resend-cli`); `production` uses dedicated synthetic QA accounts only. A check that seems to need a shortcut is a blocker to report. Canon: `agentic-qa-core/references/browser-sessions.md` §4.
- Consult `business-domain-context` (`bun run context:map business-domain-context`) before authoring the ATP, refined ACs and TC outlines.
- On any subagent failure: stop, report the partial state, offer retry / skip-stage / abort. No auto-fix, no auto-rollback.
- Two modes, asked at Session Start and never inferred: `sprint-wide` (the whole sprint's QA backlog) or `single-issue` (one work item from it). Only `sprint-wide` creates the sprint session pair `.session/sprint-testing/sprint-<N>/{plan.md, progress.md}` and the STP; `single-issue` creates neither.
- The sprint scope is a WIQL query built from the coverable work item types, confirmed with `get_type`, filtered by `the iteration field`. Never a hardcoded type list.
- Before any step that uses a declared MCP capability (`metadata.requires_capabilities`: `db`, `api-schema`), run the point-of-use check in `agentic-qa-core/references/preflight-gate.md` §8: resolve by tool-name suffix, and when no available tool provides it, stop and name the capability and how to enable it. Never fall back silently.

**Read full SKILL.md when**: starting a sprint cold, resuming a session, or handling a bug-triage / sprint-wide flow not covered by the rules above.

---

## Inputs: read these first, in this order

The reading order for an AI starting cold on a sprint-testing workflow. Stop early when the work item is small enough that later inputs add no signal.

1. `.agents/project.yaml`: project identity, env URLs, MCP names, active environment, `issue_tracker`, `TMS_PROVIDER`, `testing.tc_creation_stage`, `qa.qa_epics.*`.
2. The the tracker settings, read by name only (`bunx varlock load --agent` tells whether each is set; never print a value): `AZURE_DEVOPS_ORG`, `the project`, `AZURE_DEVOPS_AUTH`, the project's plan or container. `the project` is passed as `project` on every MCP call.
3. `[ISSUE_TRACKER_TOOL]` action `get_type` for the Story, Bug, Task and Test Case types the run touches: the live `the lifecycle state` names, the fields each type has (acceptance criteria, severity, tags, automation status) and what the process template calls them. This is the authoritative source of every state and field name: a state or field that `get_type` does not list does not exist in this project, and none is ever written from memory.
4. `agentic-qa-core/references/artifact-lifecycle.md`: which state each artifact this skill creates must end in (TCs `draft` then `ready`; ATP, ATR, ATS, STP and FTP are comments or suites with no state), assignee-at-create, the unmapped-state fallback (§4) and the light stage verifier that closes each stage (§5). Read it before writing any state.
5. `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/context.md`: hand-authored work-item-local notes and open questions, read if a prior Session Start created it. It is local-only and never an the tracker mirror.
6. The Master Test Plan: the description of the `QA Master Test Plan` Epic (`qa.qa_epics.master_test_plan_epic`), read with `[ISSUE_TRACKER_TOOL]` action `get`, with the regression Epic pointer and what to test and why.
7. `business-e2e-context` (`bun run context:map business-e2e-context`): the journeys the story sits in and the feature catalog vocabulary. It resolves "what epic owns this story" for the `epics/EPIC-<id>-<slug>/` folder name (module = Epic, 1:1). `business-data-context` and `business-api-context` join per touched level (DB, API), read the same way.
8. `business-domain-context` (`bun run context:map business-domain-context`; one term: `--section term-<slug>`): the canonical vocabulary for test names, entity terms and Gherkin wording. When a new or ambiguous term surfaces, flag it in the Stage 3 QA comment and propose the one-section edit through that skill's refresh path (applied only on approval); a testing session never hand-edits the map.
9. The Story or Bug itself (AC, ATP, comments), read directly with the MCP: `[ISSUE_TRACKER_TOOL]` action `get` (`id`, `expand: relations`, `fields`: `System.Title`, `the lifecycle state`, `the description field`, `the acceptance-criteria field`, `the tag or label field`, `the product-area field`, `the iteration field`), then `list_comments` for the discussion and any prior ATP / ATR. the tracker is the source of truth; there is no `.md` copy to read.
10. `.env`: the test-user credentials `config/variables.ts` declares for `<<ACTIVE_ENV>>` (shipped example names: `LOCAL_USER_*` / `STAGING_USER_*`), read at runtime and never hardcoded. Nothing requires them up front: `config.testUser` fails by name when a test reads an empty pair.
11. `kata-manifest.json`: the registry of existing KATA Components and ATCs, checked before proposing new ATCs in the Stage 3 hand-off so test-automation does not duplicate work.

Items 6 to 8 often arrive after `/project-discovery` and may be absent: proceed and put a `missing_input` note in the Stage 1 ATP so a later pass can fill the gap. `kata-manifest.json` only matters at the Stage 3 to `test-automation` hand-off, so pure manual-QA runs skip it.

---

## Subagent Dispatch Strategy

> **Orchestration & Session contracts**: this skill follows `agentic-qa-core/references/orchestration-doctrine.md` (mandatory subagent dispatch — main thread is command center) AND `agentic-qa-core/references/session-management.md` (Phase 0 resume check, plan-first persistence at `.session/<skill-slug>/<scope>/`, archive on completion). Phase 0 (resume check) and Phase 1 (plan write) are NOT optional. The orchestrator also applies the per-stage **Definition-of-Done gates** in `agentic-qa-core/references/stage-gates.md`: verify a stage's DoD (planning stages include the Test-Design Checklist) BEFORE recording its progress checkpoint and advancing.

The skill runs at two altitudes, and each is a real session scope (`agentic-qa-core/references/session-management.md` §3 and §9, "Nested scopes"):

```
.session/sprint-testing/
├── <ID>/                    # single-issue mode
│   ├── plan.md  progress.md  test-session-memory.md
└── sprint-<N>/              # sprint-wide mode
    ├── plan.md              # the local STP: scope, waves, assignment
    ├── progress.md          # append-only sprint log, one entry per work item close
    └── <ID>/                # per-issue sub-scope, identical to single-issue
        └── plan.md  progress.md  test-session-memory.md
```

Single-issue `<scope>` is `<ID>`, the work item id (for example `12345`). Sprint-wide has the sprint scope `sprint-<N>` and issue scopes `sprint-<N>/<ID>`. Both `plan.md` files follow the §6 schema and both `progress.md` files the §7 append-only schema; only the meaning of "phase" differs (a stage at issue altitude, one work item in the queue at sprint altitude).

`test-session-memory.md` exists at the issue altitude only. It carries the tracker setup (project, Test Plan id, ATS suite id, resolved `testing.tc_creation_stage`), the issue context and the stage state shared across the four sub-agent dispatches. The three files coexist per issue: `plan.md` indexes the session, `progress.md` decides the next stage, `test-session-memory.md` holds the cross-stage payload.

The skill follows `AGENTS.md` §3 (Orchestration Mode). Every dispatch uses the 7-component briefing in `.agents/skills/agentic-qa-core/references/briefing-template.md`, with the pattern per stage taken from `.agents/skills/agentic-qa-core/references/dispatch-patterns.md`. Both modes use the same four dispatch points per issue (Session Start, Stage 1, Stage 2, Stage 3), and sprint-wide loops them once per issue. The full briefings (Goal / Context docs / Project Standards (auto-resolved) / Skills to load / Exact instructions / Report format / Rules) live in `references/sprint-orchestration.md` §"Sub-agent prompt templates".

| Stage                                              | Pattern    | Subagent role                                                                                                                                                                  |
|----------------------------------------------------|------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Session Start (per-issue)                          | Single     | dispatch a session-start subagent: read the work item through the MCP, load `.context/`, create the local folder + `context.md` and the session dir + `test-session-memory.md`, return issue summary + AC list |
| Stage 1 — Planning (ATP + draft TCs + risk triage) | Sequential | dispatch a Planning subagent: produce the ATP artifact + risk score + draft TC outlines; bug work items get the veto + triage decision tree applied                              |
| Stage 2 — Execution (smoke + UI/API/DB exploration)| Sequential | dispatch an Execution subagent: smoke pass first, then triforce (UI/API/DB) exploration; capture evidence under the local folder; surface BUG_FOUND if applicable               |
| Stage 3 — Reporting (ATR + QA comment + state)     | Sequential | dispatch a Reporting subagent: fill the ATR, post the QA comment, move the work item's state, file bug reports if any                                                          |
| Fleet fan-out (sprint-wide, N>1 executors ONLY)    | Parallel   | fan out N **worker briefs** — one per issue of the round — as launchable sessions, not as subagents of this turn: seed `<ID>/brief.md`, write `launch.txt`, launch, wait, process reports. Absent in every N=1 run. Canon: `references/fleet-conductor.md` |

> **Sequential, not parallel.** Each stage feeds the next (Session Start's local folder is read by Stage 1, Stage 1's ATP by Stage 2, Stage 2's evidence by Stage 3), and parallelism inside one issue would race on shared local state. The Fleet row parallelizes across issues instead: each worker owns one issue end to end and runs the four dispatches sequentially inside it.

> **On any subagent failure**: stop, report the partial state (which stages completed, what artifacts landed), and present retry / skip-stage / abort. No auto-fix, no auto-rollback. See `.agents/skills/agentic-qa-core/references/orchestration-doctrine.md`.

---

## Scope: ask for the mode first

| Mode | Input | Output | Use when |
|------|-------|--------|----------|
| **single-issue — User Story** | One Story id (e.g. `12345`) | ATP + ATR + QA comment + Story moved to the `qa_approved` moment. TC artifacts depend on `testing.tc_creation_stage`: `auto` creates and executes Test Cases this sprint, promoted to regression in Stage 4 (see "TC creation timing") | Full QA on one story end to end |
| **single-issue — Bug** | One Bug id | Triage decision, then either Code-Review-only OR ATP + ATR + verification report | Retesting a bug fix on staging |
| **sprint-wide** | Sprint number `N` | Sprint session pair (`plan.md` queue + append-only `progress.md`) · STP found-or-created and maintained · per-issue artifacts · session summary | Running the whole sprint's QA backlog, with interruption + resume support |

### The mode question (asked, never inferred)

Session Start asks this in one question, before anything else:

> Run **the whole sprint's QA backlog** (`sprint-wide`), or **one work item from it** (`single-issue`)?

A sprint number in the invocation is a hint, not an answer: "QA sprint 12" can mean either. The one explicit answer is a first token of `$ARGUMENTS` that names the mode (`/sprint-testing sprint-wide 12`, `/sprint-testing single-issue 12345`). That token is the mode, the rest is forwarded, and the question is skipped. Otherwise ask, then apply:

| Answer | Sprint session pair | STP | Per-issue sub-scopes |
|---|---|---|---|
| `sprint-wide` | created at `.session/sprint-testing/sprint-<N>/` | found-or-created and kept current | `sprint-<N>/<ID>/`, one per work item |
| `single-issue` | **not created** | **not created** | `<ID>/` at the top level |

For `sprint-wide` only, ask the second question (skip it for `single-issue`, where one work item has one executor by definition):

> Run the queue **in this session** (one executor), or **fan it out to one session per work item** (a fleet)?

### Executors: the second axis (1 or N)

What this skill runs is `scope × executors`:

| | **1 executor** (default) | **N executors** (fleet mode) |
|---|---|---|
| **single-issue** | unchanged: this session runs the one work item | does not exist: one work item, one executor |
| **sprint-wide** | unchanged: this session walks the queue, work item by work item | this session becomes the **conductor**; one launched session per work item of the round runs the same 4 dispatches on its own work item |

N=1 is unchanged, byte for byte. Fleet mode changes who runs a work item and nothing about what happens to it. It is on only when the scope is `sprint-wide` and the user answered the second question with N executors; `orchestration.max_workers` in `.agents/project.yaml` only caps how many run per round.

The orchestration gate decides how the sessions get launched. When it passes (binary present, runtime reachable), the orchestration layer launches and supervises them. When it fails, the conductor writes `.session/sprint-testing/sprint-<N>/launch.txt` anyway (one self-contained line per work item) and tells the user to open N terminals and paste one line each. The three-state gate lives in `/agent-orchestration`; this skill does not reimplement it. When the gate fails, the orchestration tool is never named, recommended or reported, not in the plan, the preflight gate, the ATR or the dashboard: a gap in tooling the user does not have is not a QA finding.

Worker mode is detected from the prompt, not the environment. A worker's launch prompt opens with `/sprint-testing <ID> fleet worker …` and names its brief; the token `fleet worker` plus the brief's `Label` / `Task` / `Dispatch` fields are the signal. On a real fleet an env prefix written into a launch line did not survive every launcher and every worker ran with both variables empty (ADR-0006), so nothing in this skill depends on env vars. Canon: `references/fleet-conductor.md` §3.

Everything else fleet mode adds (the conductor's duties, brief seeding, `launch.txt` rules, rounds, the auth one-writer rule, browser isolation, claims, the liveness dashboard) is in `references/fleet-conductor.md`. The transport (sessions, terminals, mailbox, cleanup) is in `agent-orchestration`, cited there as `[ORCHESTRATION_TOOL]` pseudocode. The conductor maneuver around it (boot with the Sprint Board, the watch pass, the round close, the resume after a reboot) is `/sprint-conductor`.

### Sprint scope is a WIQL query, never a hardcoded type list

A project whose process has only `User Story` and `Bug` must work, and so must one that added a tech item type, so the backlog is resolved by query and never by a literal type list written into the rule. Four steps:

1. List the coverable work item types: the requirement type of the project's process (`User Story`, `Product Backlog Item`, `Issue` or `Requirement` depending on Agile, Scrum, Basic or CMMI), `Bug`, and the tech item type (or the `tech-story` / `tech-debt` tag on a `User Story` or `Task`) the project uses.
2. Confirm each with `[ISSUE_TRACKER_TOOL]` action `get_type`. A type the project lacks does not exist here.
3. A type the project lacks is skipped with a note in the sprint `plan.md` §Risks, never a blocker.
4. Resolve the sprint's iteration path: the iteration of the first work item (`the iteration field`) or the one the user names; `N` is its last segment (`Sprint 12`).

Build the WIQL from the surviving type names plus the iteration filter. Illustrative only, so do not copy this list into the plan or any reference: on a project exposing every coverable type it yields `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [the iteration field] UNDER '<project>\Sprint 12' AND [System.WorkItemType] IN ('User Story', 'Bug') ORDER BY [Microsoft.VSTS.Common.Priority]`; on a project with only `User Story` it yields a single-type clause, a correct and complete run.

Run it with `[ISSUE_TRACKER_TOOL] query` action `wiql` (the same roster comes from `[ISSUE_TRACKER_TOOL]` action `list_for_iteration`), then hand the ids to `[ISSUE_TRACKER_TOOL]` action `get_batch` for the fields. The query is capped by `top`; page by narrowing the clause, not by repeating the call.

### When nobody is at the keyboard

Some steps below wait for a person. Who holds each gate depends on who runs the session. `agentic-qa-core/references/decision-protocol.md` says which calls are the agent's and which escalate; this table only places this skill's gates.

| Gate | A person is present | A supervised worker | A routine with nobody |
|---|---|---|---|
| Mode and executors questions | asked | not asked: `fleet worker` plus the brief fix one work item | the delegating brief names mode and scope; if it does not, stop before creating anything and report |
| Test-case format (Stage 1) | asked once per batch | declared in the brief; a silent brief gets one `ask` to the conductor | the brief names it; if not, finish the reversible planning, stop before creating `Test Case` work items, report |
| Story explanation | reported, then Stage 1 goes on (no OK to wait for) | goes into its report | goes into the report |
| Preflight Gate checklist | asked | the conductor holds the gate (`references/fleet-conductor.md` §10) | a blocking RED probe stops the run and reports |
| Resume, restart or abort | not asked: resumes and says so in the report | resumes its own scope and never restarts | resumes; restart and abort only when the launcher or the brief says so, otherwise report |
| An unmapped state, or a find-or-create that returns someone else's artifact | one `AskUserQuestion` | one `ask` to the conductor | leave the artifact and the state alone, record it in `progress.md`, report |
| Dead environment or send-only inbox (§0.6) | stop, surface, offer the env override | `ask` the conductor | stop before any ATP or the tracker write and report; use an override only if the brief names one |
| Sprint number missing (§0.7) | ask the user | `ask` the conductor | the brief names N; if not, skip the STP write and report |
| MEDIUM risk score on a bug | ask the user | `ask` the conductor | the brief decides; if silent, do the reversible triage work, stop before any the tracker write and report |
| Blocking BUG_FOUND, severity recalibration (Gotchas 10 and 14) | present it and wait | `ask` the conductor | stop before the state change, link or message, and report |
| Precondition request (Stage 1) | posted; ask who owes it when unknown | posts it on its own Story; an unknown name is an `ask` | posts only when the brief covers the tracker writes; otherwise notes `not requested` and reports |
| Deferral OK (Stage 3, a Story, Tech Story or Tech Debt with any `DEFERRED (execution)` case) | the owner types the OK in this session or picks it in the structured-question tool, for the listed case ids, after the notice (recorded as `owner OK given in session`), or comments on the item or answers on the board; verify it before the state change | `ask` the conductor, which returns the pointer and never answers itself | only an OK it can open through a pointer the brief carries; otherwise waiting for owner OK: no ATR completion, pass comment or state change, the item stays in test, report |
| Subagent failure | stop and surface it | the conductor holds the round | stop after the reversible output and report (`references/sprint-orchestration.md` gate table) |

A project that wants the Story explanation OK, a resume question or a pause between the work items of a batch declares it as a standing instruction in `.agents/instructions/agent-project.md` (the operator-reserved clause of `agentic-qa-core/references/decision-protocol.md` §5). There is no config key for it.

---

## Workflow: one pipeline for all modes

Where a Gotcha or a reference disagrees with §"TC creation timing" or §"Stage 1 suite-first order", those sections win.

```
Session Start (always first)
    -> local folder + context.md · session dir + test-session-memory.md
    -> Story explanation, reported; Stage 1 goes on

Stage 1 — Planning
    -> For Story: triage risk + Test Analysis + ATP/ATR + TC OUTLINES (names + 1-line precond/expected)
                  Suite-first order (see "Stage 1 suite-first order" below), per
                  `testing.tc_creation_stage`: ① the Story's ATS suite find-or-created, then the sprint
                  `Test Case` work items CREATED at executable detail (preconditions + runnable
                  steps), each with its `tests` edge to the Story, and ADDED to the ATS ② ATP comment
                  find-or-created on the Story (refined from the pre-sprint Shift-Left comment when one
                  exists) ③ ATP/ATR test lists DERIVED from the ATS membership ④ ATR comment always
                  created WITH the Test Environment.
                  Stage 4 promotes the regression-worthy ones into the Regression Test Plan (RTP suite),
                  re-deriving the canonical title on the way in.
    -> For Bug:   veto check + Bug Analysis + ATP/ATR.
                  ONE repro `Test Case` by default, created at fix-verification time (1:N only if
                  the scope genuinely covers distinct conditions — justify per test-design-doctrine),
                  executed in the retest, PASSED/FAILED recorded in the `ReTest` comment. Bug and
                  repro Test Case linked by `tests` (a Bug is coverable). With no Stage-1 TCs the bug
                  IS the immediate retest case; if regression-worthy, Stage 4 ensures a persistent
                  Test Case covers it — REUSE the existing failed Test Case or CREATE one (golden rule).
    -> See references/acceptance-test-planning.md and references/feature-test-planning.md
    -> TC work-item timing rule -> see "TC creation timing" below

Stage 2 — Execution
    -> Smoke test is always first (Go / No-Go)
    -> Then UI / API / DB exploration per what changed
    -> Evidence into .context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/evidence/
       (attached to the Test Case or the Bug when it matters to the team)
    -> See references/exploration-patterns.md

Stage 3 — Reporting
    -> Fill ATR, post QA comment, move the Story's state
    -> Record each executed TC's result as a `## Test Result: ...` comment on its Test Case
       (the MCP cannot create a Test Run or record a Test Result: native Test Runs come from CI)
    -> Finish the artifacts Stage 1 opened (artifact-lifecycle.md §1):
         ATR  complete -> the comment is final     (after every run result is recorded)
         ATP  complete -> the comment is final     (results are in)
         ATS  stays    -> a suite has no state; its TCs stay at `ready` with the ROI-dependent fields
                          empty: that is the hand-off marker to Stage 4 (which fills them after the ROI verdict)
    -> File bugs via bug-report template when found
    -> Light stage verifier (artifact-lifecycle.md §5) closes the stage
    -> See references/reporting-templates.md

---> Hand off (cross-skill, NOT this skill):
       Stage 4 -> test-documentation
       Stage 5 -> test-automation
       Stage 6 -> regression-testing
```

### TC creation timing

This section settles when a test case becomes a work item in the tracker Test Plans. The principle: a test is persisted into the regression repository because it will be re-executed (manual or automated), never to hit a count. An execution artifact (how you run and record a test this sprint) is not the regression repository (the curated set of repeatable tests); the principle governs the repository only.

| Stage | What happens |
|---|---|
| Stage 1 (Planning) | **ASK the format once per batch** (see "Test-case format: ask once per batch" below), then **create** the sprint `Test Case` work items for the **planned outlines**, at *executable* detail (preconditions + runnable steps), each carrying its `tests` edge to the Story and added to the Story's **ATS** suite. Execution is recorded as result comments on those Test Cases. All created Test Cases are aggregated into the ATS and the ATP / ATR test lists derive from that membership (see "Stage 1 suite-first order" below). Manual Test Cases carry their steps in the structured steps field. |
| Stage 2 (Execution) | Execute the created Test Cases and **explore beyond them**. A throwaway exploratory probe becomes a `Test Case` ONLY if it found a defect or is worth repeating; otherwise it stays as session evidence or a bug, NOT a `Test Case` (avoids a one-shot-Test explosion). |
| Stage 4 (`test-documentation`) | **Select + promote**: from the sprint Test Cases, the regression-worthy ones (Candidate/Manual) get **enriched** (rich Gherkin, parameterization, edge elaboration), **tagged** `regression-candidate`, and **added to the Regression Test Plan suite** (RTP) and the feature's grouping. Deferred sprint Test Cases stay in the Story's ATS as historical record: **not promoted, not deleted**. |

Invariants:

- The persistent regression set is ROI-gated in Stage 4, never assumed in Stage 1.
- The wide 1:N technique derivation feeds the ATP outlines and the execution as sprint `Test Case` artifacts. It does not auto-populate the regression repository.
- Heavy specification ("specify much more") is spent only on Stage-4 regression candidates, never on Deferred scenarios.

See `agentic-qa-core/references/test-design-doctrine.md` (derive widely) and `test-documentation` Three-Outcomes (persist narrowly).

Whenever this stage does create a `Test Case` work item, its title must already match the canonical form `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]`. `{US_ID}` is the Story's work item id (a plain integer) and `#` a stable index within that Story, assigned once and never renumbered. A sprint-era title is not a draft to tidy later: Stage 4 re-derives and verifies it on promotion (`test-documentation/SKILL.md` §"Title on promotion"), and a Test Case created outside the form forces a rename there. Full grammar and anti-patterns: `references/acceptance-test-planning.md` §TC nomenclature.

#### Which stage creates the TCs: `{{TC_CREATION_STAGE}}` (project knob)

The table above is the `auto` behavior, the shipped default. `.agents/project.yaml` → `testing.tc_creation_stage` (referenced as `{{TC_CREATION_STAGE}}`) lets a project override it. Resolve it at the setup gate (Session Start step 0) and record the resolved value in `test-session-memory.md` next to the tracker setup. It is sticky for the session.

| Value | Stage 1 (this skill) creates `Test Case` work items? | Notes |
|---|---|---|
| `auto` (default) | **yes** | the table above, unchanged |
| `sprint-testing` | **yes** | the same as `auto`, stated explicitly. Stage 4 then REFINES + promotes them instead of creating them |
| `test-documentation` | **no** | a project that wants a clean regression repository. **Cost, state it to the user before honouring it**: with no Test Cases there is nothing to hang a per-TC result comment on. Stage 1's ATR carries no per-TC records and PASSED/FAILED evidence lives only in the ATR body. Traceability degrades to the ATP text |

Why the knob exists: a sprint outline persisted as a `Test Case` work item fills the Test Plan with cases that were never ROI-gated, while per-TC traceability (the `tests` edge, suite membership, per-TC result comments) needs the item during the sprint. Neither default is universally right, so a project may weigh repository cleanliness against traceability differently.

An unset or unrecognized value is treated as `auto`, said once. Do not ask the user mid-stage: a missing knob is the shipped default, not a gap.

#### Test-case format: ask once per batch (Stage 1)

Before creating the batch of `Test Case` work items, ask the user once which format to use and apply the answer to the whole batch:

- **Manual**: the structured steps field, each step with its expected result (human-readable, no Gherkin).
- **Gherkin**: Scenario / Scenario Outline + Examples, stored in the description inside a code block as the readable specification (the executable truth is the KATA ATC), with the steps field left to what a person must click.

Both are the same `Test Case` work item type. Suggest Gherkin for automation-candidate flows and Manual for exploratory or human-judgment scenarios, then wait for the user's choice; do not auto-pick. This ask is a sprint-execution convenience and does not pre-empt the Stage-4 ROI verdict-to-format mapping in `test-documentation` (Candidate to Gherkin, Manual to Manual), which governs the persistent regression repository.

In worker mode the format is declared, never asked: nobody watches a worker's terminal, and Manual and Gherkin produce different artifacts, so this fork cannot be downgraded into report content the way a checkpoint can.

- The conductor asks the user once per batch (per round, or once for the whole fleet run) and writes the answer into the `## Test-case format` field of every brief it seeds.
- The worker reads the format from its brief and applies it to its whole batch.
- If the brief is silent, the worker neither guesses nor prompts the user: it sends one `ask` to the conductor and waits (`references/fleet-conductor.md` §10). A guessed format costs a rewrite of every `Test Case` it created.

#### Manual Test Case steps: create, read back, repair

A Manual Test Case's steps are a structured field, not description text (`agentic-qa-core/references/<provider>/publishing-gotchas.md` Gotcha 2). Create each one with `[TMS_TOOL] case write` action `create` and its `steps` (action / expected per step), then read it back with `[ISSUE_TRACKER_TOOL]` action `get` and check the steps landed. If any are missing, add them with action `update_steps` and read back again. Never paste the step list into the description. Gherkin Test Cases are unaffected (the Gherkin is the description); the steps rule applies to Manual Test Cases only.

#### Stage 1 suite-first order (the "Set-first" order other skills cite)

The Story's coverage backbone is its **ATS** (Acceptance Test Suite, `ATS: {US_ID}: {story title}`, `{US_ID}` = the Story's work item id; mandatory per Story, even with a single TC), a static Test Suite in the project's Test Plan (the project's plan or container). Stage 1 runs in this order:

1. **ATS suite, then ALL the Story's TCs in it.** `[TMS_TOOL]` action `list_suites` and match the exact title; when absent, `[TMS_TOOL] membership write` action `create` (`planId`, `parentSuiteId` = the plan root or the feature suite, `name`). Then create each sprint `Test Case` with `[TMS_TOOL] case write` action `create` (the coverage edge = the Story id, `areaPath` and `iterationPath` from the Story, `priority`, `steps` for a Manual TC) and add it with `[TMS_TOOL] membership write` action `add_test_cases` (`suiteId` = the ATS, `testCaseIds`). The `tests` edge is the coverage link and the suite is organisation only (`agentic-qa-core/references/traceability-linking.md` §3, §9); the ATP and ATR comments are not work items, so there is no ATP-to-Story or ATR-to-Story link.
2. **ATP comment (find-or-create).** Pre-sprint the ATP exists only when `/shift-left-testing` published it as a `## Acceptance Test Plan (ATP)` comment on the Story. `[ISSUE_TRACKER_TOOL]` action `list_comments` and find it. When present, refine it into the executable superset in place (a `[ISSUE_TRACKER_TOOL]` comment write action `update`, `commentId`) when the acting user wrote it; otherwise add a new `## Acceptance Test Plan (ATP)` comment that says it supersedes the earlier one by id. When absent (no shift-left pass), author the ATP normally and add it. Title grammar and the FTP name: `references/acceptance-test-planning.md`.
3. **Derive, never re-list.** The ATP's test list and the ATR's test list are derived from the ATS membership (`[TMS_TOOL]` action `list_cases`), never kept as independent id lists.
4. **ATR always with environment.** Add the `## Acceptance Test Results (ATR)` skeleton comment on the Story, always carrying the `Test Environment` line resolved from `active_env` in `.agents/project.yaml` (or the session env switch). No ATR without environment; this is a hard gate (`agentic-qa-core/references/stage-gates.md` §Stage 1).
5. **Assignee = self on every work item created here** (every `Test Case`, a QA task), set at create time (`agentic-qa-core/references/artifact-lifecycle.md` §2). Suites and comments carry the author the server records. A find-or-create that returns someone else's artifact is not reassigned silently: ask the user first.
6. **States: the TCs must leave the state `create` dropped them in** (`artifact-lifecycle.md` §1). At the end of Stage 1 each sprint Test Case moves from `draft` to `ready` (`[ISSUE_TRACKER_TOOL] update` action `update` on `the lifecycle state`, the project's live state read with `get_type`, `artifact-lifecycle.md` §1.0). The ATP, ATR, ATS and STP have no state: nothing to transition and nothing to leave behind. A TC left at `Design` and outside the ATS is the defect this rule exists to prevent.
7. **On an unmapped state**, run the fallback protocol in `agentic-qa-core/references/artifact-lifecycle.md` §4: list the live states, propose the closest synonym in one `AskUserQuestion`, write the live state on yes (or the qa tag), and never skip a state change silently.

TC in ATS membership is always `add_test_cases`, never part of the TC title (`agentic-qa-core/references/traceability-linking.md` §9). Then read the Test Case back (`[ISSUE_TRACKER_TOOL]` action `get`, `expand: relations`) and confirm the `tests` relation to the Story.

The stage asymmetry is intended, not drift: in-sprint Stage 1 creates the suite and the TCs and groups them as they land, while Stage 4 module-driven (`test-documentation`) pre-creates the containers before the first TC because parallel sharding needs the targets to exist.

Session Start is the universal entry, and every mode runs the same four dispatches sequentially (Session Start, Stage 1, Stage 2, Stage 3), each subagent's report feeding the next briefing's "Context docs". Use the briefings in `references/sprint-orchestration.md` verbatim, even for one work item. Sprint-wide loops them through the `PENDING` rows of the sprint `plan.md` queue and, after each work item closes, appends one entry to the sprint `progress.md` and one comment to the STP.

---

## Readiness Preflight Gate (MANDATORY — runs before Phase 0)

> Full doctrine: `agentic-qa-core/references/preflight-gate.md`. Runs FIRST, before the resume check. Two laws: (1) **args-as-answers** — "QA 12345 on staging" already answers env + scope; "test the login API" already answers the surface (API). Ask only the gaps. (2) **probe, don't assume** — a configured MCP is RED until it actually answers. Surface gaps + REDs as ONE `AskUserQuestion` checklist; self-fix with approval + explanation; STOP on any blocking RED. This is the heaviest gate in the repo because Stage 2 exercises UI + API + DB live. **Generic baseline** (env resolution, test-user creds, secret/restart handling, the two laws, output contract) is inherited from the reference §3.1 — not repeated here. Below is only this skill's **specific capability delta**.

| Capability | Need | Why here |
|---|---|---|
| Framework adapted (artifacts present) | REQUIRED | Live QA needs the project wired — `{{WEB_URL}}` / MCP names are `null` on a generic boilerplate. Probe the reference §4 ADAPTED signals; still generic → STOP and tell the user to run `/project-discovery` → `/test-framework-adaptation` themselves. The gate NEVER auto-runs them. |
| Active env reachable | REQUIRED | Authoring an ATP against a dead env is the highest-cost waste. Probe `{{WEB_URL}}` + `{{API_URL}}` root. This subsumes the env half of Session Start §0.6 — pulled to t=0. |
| Test-user credentials + roles | REQUIRED | `<<ACTIVE_ENV>>` creds in `.env`: role `user` = the `<ENV>_USER_*` pair, any other role = `<ENV>_<ROLE>_EMAIL` / `_PASSWORD`. Ask how many roles the work item needs; one token per role via `bun run api:login [<env>] --role <role> [--profile <name>]`, one browser state per role at `.auth/<env>-<role>.json` (`agentic-qa-core/references/browser-sessions.md` §4). |
| the tracker MCP (`[ISSUE_TRACKER_TOOL]` + `[TMS_TOOL]`) | REQUIRED | All ATP/ATR/QA-comment/state writes and every Test Case operation go to the tracker. Evidence: `core_list_projects` answers, `the project` is among the projects, and `[ISSUE_TRACKER_TOOL]` `get` reads a work item. Sign-in is the MCP server's own (interactive browser, or `az login` in CI); a failure is the Critical Rule #10 stop naming `AZURE_DEVOPS_ORG`, `the project` and `AZURE_DEVOPS_AUTH`. Load `agentic-qa-core/references/<provider>/integration.md`. |
| OpenAPI MCP (schema read-only) | SCOPE — when API surface is in scope | The `openapi` MCP is **schema-read-only** — discover endpoints + read schemas (`list-api-endpoints` / `get-api-endpoint-schema`); it does NOT execute authenticated requests. Probe that a schema call returns the spec. Generic/unset spec → `/test-framework-adaptation`. Execution is curl's job (next row). |
| API token for curl (`bun run api:login`) | SCOPE — when API execution is in scope | Authenticated requests run via **curl**, not the MCP. Mint: `bun run api:login [<env>] [--role <role>]` → `.auth/tokens.env`. Execute: `source .auth/tokens.env && curl -H "Authorization: Bearer $API_TOKEN_<ROLE>_<ENV>" "$API_BASE_URL/<path>"`. **No restart needed** (the token never enters an MCP). Canon: `agentic-qa-core/references/api-testing-doctrine.md`. |
| DBHub MCP | SCOPE — when DB validation is in scope | The trifuerza DB leg. Probe `dbhub` lists schema/tables; `DBHUB_*` in `.env`. Unset → user fills `.env` + RESTART (spawn-time). Queries and troubleshooting: `agentic-qa-core/references/db-testing-doctrine.md`. |
| Playwright / `/playwright-cli` | SCOPE — when UI surface is in scope | Smoke + UI exploration. Browser present (`bun run pw:install` if not). |
| Email (`resend`) — can RECEIVE | SCOPE — magic-link / auth-token work items only | Subsumes the inbox half of Session Start §0.6. A send-only provider cannot complete a magic-link flow → STOP before Stage 1. |
| Business context map per touched level | REQUIRED — per level in scope | UI/E2E → `business-e2e-context`, API → `business-api-context`, DB → `business-data-context`: the skill exists AND `bun run context:map <slug> --list` prints sections, not the placeholder notice. RED → STOP and hand the user `project-context` mode `e2e` / `api` / `data`; a missing skill → `bun sync`. |
| `kata-manifest.json` | OPTIONAL | Only load-bearing at the Stage 3 → `/test-automation` handoff (anti-duplication). |

Surfaces (UI / API / DB / code-review-only) are decided by **Stage 1 Planning's triage + veto + risk-scoring** — NEVER asked of the user (reference §5). The gate only probes and reports which surface tools are ready; Stage 1 reads that report and picks the trifuerza subset on its own. A scope-conditional tool stays REQUIRED only once Stage 1 selects its surface — if RED then, surface the remedy at that point. Session Start §0.6 stays as written — this gate is its t=0 generalization, not a replacement. After the gate clears (generic baseline + any already-evident surface tools GREEN), continue to Phase 0 below.

---

## Phase 0 — Session resume check (MANDATORY, inline)

Before Session Start dispatch, run the resume contract from `agentic-qa-core/references/session-management.md` §4:

1. Compute prospective `<scope>` from the mode answer: `<ID>` (single-issue) or `sprint-<N>` then `sprint-<N>/<ID>` (sprint-wide — see the two-altitude note below).
2. Check `.session/sprint-testing/<scope>/progress.md`.
3. If it does NOT exist → proceed to Session Start (writes `plan.md`).
4. If it DOES exist:
   - Read `plan.md` + tail of `progress.md`.
   - Optionally read `.session/sprint-testing/<scope>/test-session-memory.md` for the per-issue domain state (load-bearing across the 4 sub-agent dispatches; issue altitude only).
   - Surface to the user: last completed stage (Session Start / Stage 1 / Stage 2 / Stage 3) — or, at sprint altitude, the last closed work item and the next `PENDING` one — plus any unresolved BUG_FOUND or TOOL FAILURE from the last entry.
   - **Resume** without asking and say so in the report. Restart (archive to `.session/.archive/<YYYY-MM-DD>-sprint-testing-<scope>-aborted/` first) or abort only when the launcher says so.

**Sprint-wide runs Phase 0 twice over, at two altitudes** (`agentic-qa-core/references/session-management.md` §9 "Nested scopes"):

- **Once on `sprint-<N>`** at sprint entry. Existing pair → the resume summary is "queue of {n}, {k} closed, next is `<ID>`". No pair → Session Start §0.5 builds it.
- **Then once per work item on `sprint-<N>/<ID>`**, as the loop enters that work item (NOT once at sprint-loop entry). Per-issue resume keeps sprint progress fine-grained.

`restart` at sprint altitude archives the whole `sprint-<N>/` tree, nested sub-scopes included — never offer it while a work item is mid-flight.

---

## Session Start — the universal entry

Every invocation starts here, sprint-wide runs included. Session Start prepares everything the three stages read, reports the story explanation and goes on to Stage 1. It runs after Phase 0 (above), which decides fresh start or resume. The gates that wait for a person are placed in "When nobody is at the keyboard" (above).

0. Resolve the tracker setup (one model: the tracker Test Plans through the MCP). By default ATP and ATR are comments on the Story, the ATS is a suite, and the TCs are `Test Case` work items:
   - a `## Acceptance Test Plan (ATP)` comment on the Story (`ATP: {US_ID}: {story title}` is the plan's title inside it);
   - a `## Acceptance Test Results (ATR)` comment on the Story (`ATR: {US_ID}: Story Testing`);
   - a Test Suite `ATS: {US_ID}: {story title}` (the Story's coverage backbone) in the project's Test Plan.

   Before the sprint the ATP exists only when `/shift-left-testing` published it as the comment above; Stage 1 is where it is refined into the executable superset (find-or-create). Title grammar, parenting and the FTP name: `references/acceptance-test-planning.md`.

   The resolution is the setup check of `test-documentation/references/<provider>/test-management.md` §3: the MCP answers (`core_list_projects`), `the project` is among the projects, a Test Plan exists (`[TMS_TOOL]` action `list_plans`; the project's plan or container names it), and the work item types the run touches answer `get_type`. A silent MCP means no write: the Critical Rule #10 stop. Persist the Test Plan id into `test-session-memory.md`, and in the same breath resolve `{{TC_CREATION_STAGE}}` from `testing.tc_creation_stage` in `.agents/project.yaml` (unset or unrecognized means `auto`), because it decides whether Stage 1 creates `Test Case` work items at all (§"Which stage creates the TCs"). Both values are sticky for the session and not re-resolved mid-stage.
0.1. Load the contract the setup needs, before any pseudocode below runs: `agentic-qa-core/references/<provider>/integration.md` (tool names, `action` values, comment shapes, the results limitation) and `agentic-qa-core/references/<provider>/publishing-gotchas.md` (what breaks at write time). No tool skill and no CLI is loaded: reads and writes both go through the MCP tools.
   - Detailed reads (ACs, ATP/ATR, description, comments) use `[ISSUE_TRACKER_TOOL]` (`get`, `get_batch`, `list_comments`) and `[ISSUE_TRACKER_TOOL] query` (`wiql`).
   - Writes (comment, state change, tag, link, attachment, bug creation) use `[ISSUE_TRACKER_TOOL] update`, a `[ISSUE_TRACKER_TOOL]` comment write, `[ISSUE_TRACKER_TOOL] link write` and the attachment pair.
   - Test Plans, suites and Test Cases use the `[TMS_TOOL]*` tools.
0.5. Sprint session pair (sprint-wide only; single-issue and bug-only invocations own no sprint-altitude state and skip it). The mode came from the "mode question" ask, never from the invocation wording. Phase 0 already looked for `.session/sprint-testing/sprint-<N>/progress.md`; act on what it found:
   - Missing: build the pair before entering the issue loop. Resolve the WIQL scope (§"Sprint scope is a WIQL query"), write `plan.md` per `agentic-qa-core/references/session-management.md` §6, and open `progress.md` with its frontmatter. Procedure: `sprint-orchestration.md` §Part 1, Sprint plan + STP.
   - Present: resume against it. `plan.md` is the sprint's agreement and is not regenerated on a schedule (a rewrite would destroy hand-written wave notes and assignments). New work items are appended to the queue and recorded in `## Changelog` (append-only, §6).
0.6. Environment and inbox preflight (orchestrator-inline, blocking, runs before Stage 1 authors any ATP). An ATP written against a dead environment is the most expensive waste in a run, so check first.
   - Probe `{{WEB_URL}}` and the `{{API_URL}}` root with a generic request (HEAD or GET, for example `curl -sI {{WEB_URL}}`). A 2xx or 3xx counts as reachable, a login redirect included. A hard failure on the root (404, 410, 5xx, connection refused, a dead-deployment page such as `DEPLOYMENT_NOT_FOUND`) means the environment is not testable.
   - On a hard failure, stop and surface it before Stage 1: dispatch no Session Start subagent and author no ATP. Offer a session env override if the user has a working alternate URL (Gotcha 15).
   - Inbox receive-check, only when the work item depends on email, a magic link or an auth token (inferred from the invocation, work item type, tags or title): confirm the mailbox can receive, not just send, since a send-only provider cannot complete a magic-link flow. If it cannot, stop and surface before Stage 1.
   - This is a reachability gate, not the Stage 2 smoke test (does the feature work?). Both run (S7).
0.7. Sprint Test Plan (STP) find-or-create (orchestrator-inline, sprint-wide only, on the first work item of the sprint). Single-issue mode owns no sprint-altitude state and creates no STP, so it skips this step.
   - Resolve N from the work item's iteration: `[ISSUE_TRACKER_TOOL]` action `get` with `the iteration field`; N is the last path segment (`Sprint 12`). A work item with no iteration means asking the user for N, never guessing it.
   - Read the comments of the **QA Master Test Plan** Epic (`[ISSUE_TRACKER_TOOL]` action `list_comments`) and search for `## STP: Sprint#{N}: {objective}`. Missing: add it (a `[ISSUE_TRACKER_TOOL]` comment write action `add`; `/regression-testing` is the fallback creator if it runs suites first). Present: update it in place (`action: update`, `commentId`). The STP is a living sprint planner: add this work item to its scope and keep progress current after every tested work item.
   - The STP closes at sprint end. The recap comment `## STR: Sprint#{N}: Regression Testing` (same epic) is written at sprint close by whichever arrives first, the sprint-wide close recap or `/regression-testing`, and the other completes it (`references/sprint-orchestration.md` §STEP 7). The STR names the STP and the RTP suite. Regression runs during the sprint are RTRs (`## RTR: {scope-id}: Regression Testing`, one per verdict) owned by `/regression-testing`: never write one into the STR.
   - A project with no QA Master Test Plan Epic: skip with a note (no fallback at sprint altitude); non-blocking.
   - STP maintenance under concurrent testers (binding). The sprint session pair and the STP comments are one artifact at two addresses, split exactly like this:

     | Local file | STP surface | Write mode | Writers |
     |---|---|---|---|
     | `plan.md` | the `## STP: Sprint#{N}` comment body | rewritten wholesale (`update`) | **ONE**, whoever plans the sprint |
     | `progress.md` | the `## STP log: Sprint#{N}: <id>` comments | **append-only, both sides** | every tester |

     The STP body is replaced on each write, so two editors clobber each other; a log comment is added, so two commenters never can. Read the STP comment before touching it (never overwrite someone's scope edit), and when a work item closes add ONE `## STP log` comment carrying the same content as that work item's `progress.md` entry. When the comment log and a Story's ATR disagree, the ATR wins: it is the artifact of record and the log can lag. Read the log back with `[ISSUE_TRACKER_TOOL]` action `list_comments` on the epic.
1. Read the work item with the MCP: `[ISSUE_TRACKER_TOOL]` action `get` (`id`, `expand: relations`, the fields of Inputs item 9) for title, ACs, priority and links, then `list_comments`. There is no synced `.md` to read.
2. Extract the Team Discussion from the comments (decisions, tech notes, edge cases, blockers). This is non-blocking.
3. Load the project-wide context: the business context maps per touched level (`bun run context:map business-data-context`, `business-api-context`, `business-e2e-context`, with `--section <id>` when one entity, endpoint group or journey is enough) and the Master Test Plan (the `QA Master Test Plan` Epic description, `[ISSUE_TRACKER_TOOL]` action `get`).
4. Load the module context (3-level hierarchy: project, module, work item) from the owning Epic's description `## Module Context (QA)` section (`[ISSUE_TRACKER_TOOL]` action `get`). If it is absent, draft the body and publish it into that section (read first, never overwrite; a fleet worker stages it under `## Module Learnings (candidate)` in its `test-session-memory.md` and the conductor publishes it). The description is an HTML field: write the section as HTML (`agentic-qa-core/references/<provider>/publishing-gotchas.md` Gotcha 1) and read it back (`references/session-entry-points.md` Step 4).
5. Explore the backend (`{{BACKEND_REPO}}`) and frontend (`{{FRONTEND_REPO}}`) code.
6. Find test-data candidates through `[DB_TOOL]` on `{{DB_MCP}}`.
7. Create the local folder and the session directory:
   ```
   .context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<brief-title>/
     context.md                # hand-authored: session notes + open questions (local-only)
     evidence/                 # screenshots (local-only)

   .session/sprint-testing/<scope>/
     test-session-memory.md    # hand-authored: shared memory across the 4 sub-agent dispatches
   ```
   Nothing in this tree mirrors the tracker: the story, its ACs, the ATP, the ATR and the comments are read through the MCP each time and written there, never saved as a local copy. The tree is gitignored, so `context.md` and `evidence/` are local-only. `test-session-memory.md` lives in `.session/` because every resume and sub-agent reads this file.
8. Write the session `plan.md` at `.session/sprint-testing/<scope>/plan.md` per `agentic-qa-core/references/session-management.md` §6: Goal (one sentence per work item), Inputs (local paths, the tracker setup, Team Discussion summary), Approach (mode and per-stage dispatch pattern), Phase breakdown (Session Start, Stage 1, Stage 2, Stage 3, each with its dispatch pointer and exit condition), Risks (from triage), Verification checklist, and Cross-references (`context.md`, `test-session-memory.md`, and the ATP and ATR comments on the Story).
9. Write a Story Explanation and report it (in chat, or in the worker's report) with what you decided in the plan. Stage 1 does not wait for a reply.
10. Append the first progress entry `## Session Start — <ts>` with `status: completed`, `next: Stage 1 — Planning` to `.session/sprint-testing/<scope>/progress.md`.

Details, templates and the error table are in `references/session-entry-points.md`.

---

## Mode branches: what changes after Session Start

Single-issue and sprint-wide runs follow the same 4-dispatch cadence per work item: Session Start, Stage 1, Stage 2, Stage 3. Use the briefings in `references/sprint-orchestration.md` §"Sub-agent prompt templates" verbatim, even for one work item. The notes below cover only what differs per work item type or mode.

### single-issue, User Story (Stages 1, 2, 3)

- Stage 1 (per "TC creation timing"): triage risk, run Test Analysis, build the ATP and ATR, then create the sprint Test Cases (format asked once per batch, Manual or Gherkin) at executable detail, each with its `tests` edge to the Story and added to the ATS. Persistent regression TCs are promoted in Stage 4.
- Traceability is suite-first (§"Stage 1 suite-first order"):
  1. The Story's **ATS** suite (`ATS: {US_ID}: {story title}`) is found or created, and every TC is created with the coverage edge = the Story id and added to it. The `tests` edge is the coverage link.
  2. The ATP comment is find-or-created on the Story (refined from the pre-sprint comment when one exists).
  3. The ATP and ATR test lists are derived from the ATS membership.
  4. The ATR comment is created with the Test Environment (`active_env`).

  The ATP and ATR are comments, so no work item link points at them, and no TC sits outside the ATS (Gotcha 9, which also holds the three-edge check).
- Stage 2: smoke test, then UI, API and DB exploration beyond the planned outlines. Record each outline or Test Case run as PASSED or FAILED on observation in the precondition's environment, else NOT RUN through the blocking ladder (`agentic-qa-core/references/discovery-driven-doctrine.md` §5). Fold newly discovered partitions, boundaries or transitions back into the outline set; an exploratory probe becomes a `Test Case` only if it found a defect or is worth repeating. File bugs.
- Stage 3: author the ATR Test Report (`reporting-templates.md` §2.3-2.4) and write it as the final `## Acceptance Test Results (ATR)` comment on the Story. Record each executed Test Case's result as a `## Test Result: ...` comment on that Test Case (evidence attached when it matters). The MCP cannot create a Test Run or record a Test Result: these comments are the record, and the native Test Run exists only if CI published one (a `[ISSUE_TRACKER_TOOL]` comment write, `[TMS_TOOL] build-results read` to read it). Then post the QA comment through `[ISSUE_TRACKER_TOOL]` and move the Story's state.
- Progress checkpoint: after each stage subagent returns, append a phase entry to `.session/sprint-testing/<scope>/progress.md` per `agentic-qa-core/references/session-management.md` §7 (`status: completed`, `dispatched_as: Sequential`, `next: Stage <N+1> | hand-off`).
- Archive after Stage 3 (or after the veto-skip Code-Review variant): move `.session/sprint-testing/<scope>/` to `.session/.archive/<YYYY-MM-DD>-sprint-testing-<scope>/` and call `mem_session_summary` per `agentic-qa-core/references/session-management.md` §8. The local artifacts under `.context/PBI/` stay.
- Afterwards, hand off to `test-documentation` for ROI and Stage 4.

### single-issue, Bug (Triage, Verify, Report)

Same 4 dispatches. The Stage 1 briefing also applies the veto and risk-score decision tree before producing the ATP.

- Triage: run the veto table (see Gotchas). On SKIP, run the Code-Review workflow and finish: the Stage 2 and Stage 3 dispatches collapse into the in-place comment and state change, and the orchestrator skips them only when the Stage 1 subagent reports `veto_outcome: skip`.
- Risk score only if no veto applies: 0-3 LOW, 4-7 MEDIUM (ask the user), 8+ HIGH. Before settling on LOW, or on a MEDIUM near the line, call the Skill tool with "blast-radius" on the fix's diff (`references/session-entry-points.md` Step 1.3). When it is not installed, size the radius inline from the diff and the callers, and say so in the report.
- Artifacts: create the ATP and the ATR. The ATR is the retest record `ReTest: {BUG_ID}: {summary}`, a structured comment on the Bug (and on the repro Test Case), always created with the Test Environment from `active_env` (no ATR without an environment). Fill Bug Analysis inside the ATP.
- Repro Test Case: create ONE repro `Test Case` by default, at fix-verification time in Stage 2 (`[TMS_TOOL] case write` action `create`, the coverage edge = the Bug id, assignee self). Use 1:N only when the bug's scope covers distinct conditions, and justify it per `agentic-qa-core/references/test-design-doctrine.md`. The `tests` edge links Test Case to Bug (bugs are coverable); execute it in the retest and record PASSED or FAILED in the `ReTest` comment. With no Stage-1 TCs the bug is the immediate retest case, and persistent-Test decisions wait for Stage 4.
- Regression follow-up: a regression-worthy bug gets a persistent Test in Stage 4 (`test-documentation` bug-driven decision), reusing the failed or repro Test Case or creating one (golden rule). A one-time typo in a stable area is treated like a failed test.
- Execute: reproduce the original bug, verify the fix, run a regression pass on adjacent areas, and cross-validate in the DB if the bug is about data integrity. When the retest fails or the cause is unclear, call the Skill tool with "diagnosing-bugs" for diagnosis only, before filing: build the loop, reproduce, minimise and hypothesise (its Phases 1-3). Add no instrumentation to product code and write no fix; both belong to the developer. Carry the cause into Root Cause. When it is not installed, narrow the cause inline (reproduce, change one variable at a time) and say so in the report.
- Report: update the ATR, post the comment (Template C for PASSED, Template D for FAILED), and give the user one or two evidence screenshot paths.

### sprint-wide

- Pre-step: if the sprint session pair does not exist, build `plan.md` (the local STP: WIQL-resolved queue, waves, assignment) plus an empty `progress.md`, and find-or-create the STP comment from it (`sprint-orchestration.md` §Part 1).
- Loop: read the `plan.md` queue for the first `PENDING` row and dispatch the same 4-stage sequence for that work item. Then append one entry to the sprint `progress.md`, add one `## STP log` comment to the epic, present a per-issue summary and go on to the next `PENDING` work item.
- Resume: Phase 0 runs at both altitudes, once on `sprint-<N>/progress.md` at sprint entry ("how far did this sprint get?") and then per work item on `sprint-<N>/<ID>/progress.md`, the canonical resume signal per `agentic-qa-core/references/session-management.md` §4. Domain state for an in-flight work item sits beside it in `sprint-<N>/<ID>/test-session-memory.md`, which the 4 sub-agent dispatches read. `progress.md` says which stage is next and `test-session-memory.md` carries the payload; neither depends on the tracker being re-read.
- Checkpoints: after each stage subagent returns, append a phase entry to the work item's `progress.md` (`session-management.md` §7). After Stage 3, append ONE entry to the sprint's `progress.md`, mirror it as one `## STP log` comment, then archive the issue sub-scope: move `.session/sprint-testing/sprint-<N>/<ID>/` to `.session/.archive/<YYYY-MM-DD>-sprint-testing-sprint-<N>-<ID>/` and call `mem_session_summary`. The local artifacts stay. The sprint pair is archived only at sprint close (§STEP 7), never while a work item is mid-flight.
- Nothing local is a deliverable: `.session/` is gitignored and exists only on this machine. The shareable record is the STP in the tracker (body from `plan.md`, log comments from `progress.md`) and the per-Story ATP and ATR comments and ATS suites. Never tell the user a local file is the canonical output.
- Stops: stop on TOOL FAILURE and pause on BUG_FOUND (Gotcha 10). Append the sprint `progress.md` entry only after Stage 3 completes.
- N>1 executors (fleet mode): everything above still holds. The loop is the same queue, the waves are the same, the STP parity is the same and the sprint-altitude writes stay with this session. What changes is that the per-issue 4-dispatch sequence runs inside a launched worker session instead of here, in **rounds** of at most `orchestration.max_workers` work items inside the current wave. Read `references/fleet-conductor.md` before seeding the first brief; the transport is `[ORCHESTRATION_TOOL]` pseudocode resolved in `agent-orchestration`.

---

## Gotchas: rules to apply on every invocation

1. Credentials come from `.env` (the app's test users) and from the MCP server's own sign-in (the tracker). Never hardcode or guess them, and never ask for a token.
2. Local folder naming: `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/` (module = Epic, 1:1), with `<id>` the work item id and `<slug>` at most 5 words, kebab-case, generated from the work item title. Epic-level files live in the EPIC folder, story-level files in the STORY folder.
3. Bug TCs follow the repro `Test Case` rule in "single-issue, Bug" (Mode branches): one repro Test Case by default, and with none in-sprint the bug itself is the implicit immediate test case. Either way a regression-worthy bug ends with a persistent Test in Stage 4: reuse the existing failed Test Case (or the in-sprint repro Test Case) or create one (golden rule). Not every bug qualifies.
4. The smoke test is the first action in Stage 2. If smoke fails (No-Go), stop and report instead of exploring deeper: it is an environment-level blocker. Findings from deep exploration follow the graduated rule in #10.
5. Bug veto table. Skip retesting when the bug is pure text, CSS, docs, config or tech-debt cleanup with no functional change. Require retesting, whatever the score, when it touches money, data integrity, auth, external integrations, state machines or calculations. The veto beats the risk score.
6. Story TCs are planned in Stage 1 and executed in Stage 2 ("planning first"). Two exceptions are intended: the bug repro `Test Case` created at fix-verification time (Gotcha 3), and an exploratory probe that found a defect or is worth repeating, which becomes a `Test Case` in Stage 2 (§"TC creation timing"). Which stage creates them is decided by §"TC creation timing" and `{{TC_CREATION_STAGE}}`.
7. Explain the story and report it, then go on: Session Start does not wait for a reply. The triage and filing of the bug keep their stop ("When nobody is at the keyboard" says who holds the gate in a worker or a routine).
8. Evidence directory. The shared `.playwright/cli.config.json` `outputDir` stays at the tool-owned directory it ships with and is never repointed (`agentic-qa-core/references/evidence-conventions.md` §1 Bucket A and §5). Every `[AUTOMATION_TOOL]` capture carries an explicit destination path resolving to `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/evidence/`; that is required anyway, because `outputDir` does not apply to `.png`.
9. Traceability check after Stage 1: run the three-edge check (`agentic-qa-core/references/traceability-linking.md` §10: read the Test Case relations and the ATS membership back) against the suite-first model in Mode branches. The coverage backbone is the direct `tests` edge, TC to Story, and the ATS suite holds all the Story's TCs (`[TMS_TOOL] membership write` `add_test_cases`, `agentic-qa-core/references/traceability-linking.md` §9). The ATP and ATR are comments, so nothing links to them, and their test lists derive from the ATS membership. A TC with no `tests` edge is an orphan. Bugs: the repro Test Case links to the Bug at fix-verification time, so gaps for missing TCs before then are expected. Full doctrine: `agentic-qa-core/references/traceability-linking.md` and `test-documentation/references/tms-architecture.md`.
10. Graduated stop and pause.
    - TOOL FAILURE: stop, report, await the user.
    - Blocking BUG_FOUND (smoke or environment down, data integrity, security-exploitable): pause, present the bug, await the decision, and do not dispatch the next sub-agent while it is unresolved.
    - Non-blocking finding (cosmetic, minor validation, an edge case on a non-critical TC, a framework default pending recalibration): the Execution subagent logs it and continues the pass, and the orchestrator surfaces it at Stage 2 close.
    - A FAIL is not automatically Critical. Triage first: severity per `references/reporting-templates.md` §1.4, recalibrated at §5.0 for security, auth and framework defaults (`references/exploration-patterns.md` "Finding triage").
11. Sprint log timing (sprint-wide). Append the sprint-altitude `progress.md` entry, and its mirror `## STP log` comment, only after Stage 3 completes and the orchestrator-side checklist verifies. `progress.md` is append-only in both directions: never rewrite an entry or edit a posted log comment, add a new entry and a new comment instead. There is no local sprint tracker file.
12. Language. All artifacts, the tracker content and commit messages are in English. The user's language is mirrored only in conversation.
13. Environment and inbox preflight comes before the ATP. Session Start §0.6 checks reachability (and, for email or auth stories, that the inbox can receive) before any ATP or the tracker write, so a dead environment is caught with a stop and not at Stage 2 (S7).
14. Recalibrate severity before blocking a Story. A Story TC FAIL is not automatically a blocking defect. When the failing TC is security, auth or framework-default class (cookie flags, CSP/HSTS headers, SDK-by-design behavior), run the recalibration gate (`references/reporting-templates.md` §5.0) before firing the `defect_reported` moment or blocked: state the framework-default or mitigation hypothesis, cite one verification fact and surface it to the user. A recalibrated finding becomes GO-with-debt (`PASSED WITH ISSUES`; `PASSED WITH DEFERRALS` when a case is also deferred, the recalibration in Observations), not a blocker. The mechanical path stays the default for ordinary functional FAILs. Once the gate confirms a real blocking defect and the `defect_reported` to `blocked` state change fires, also record the dependency edge: the Bug is the Story's `predecessor` (`[ISSUE_TRACKER_TOOL] link write` action `link`, `references/reporting-templates.md` §5.1, mechanics in `agentic-qa-core/references/traceability-linking.md` §2, §3, §4, §6), because the state change alone does not record it.
15. Session env override. To test against an ad-hoc URL that is not in `.agents/project.yaml` (a broken staging, an ephemeral preview deploy, a hotfix branch URL), record it once in `test-session-memory.md` §Environment as `WEB_URL_OVERRIDE` / `API_URL_OVERRIDE`. While set, it beats the `project.yaml` active-env value for every stage and all four dispatches read it automatically, so do not re-thread it per briefing and do not write it to `project.yaml`. It differs from `active_env` switching, which picks a named environment.
16. Session-footer contract (at close). The final stage is not done until the two chat-facing blocks from `../agentic-qa-core/references/session-footer-contract.md` are printed.
    - First, the consolidated screenshot list: repo-relative paths verified on disk, bug annotations first, with each capture's path surfaced the moment it lands.
    - Second, the Session Footer listing the skills, MCPs and CLIs actually used and the testing levels touched, with explicit "none" for expected-but-untouched levels. Framing: execution.
    - Each stage report carries the five footer fields (`skills_loaded`, `mcps_used`, `clis_used`, `testing_levels_touched`, `screenshots_captured`) and the orchestrator compiles the footer once at close. It is chat only, never in an the tracker comment or ATR body.
    - Lessons noticed are proposed to `.session/<skill-slug>/<scope>/refinements.md`, never applied to a live skill (`../agentic-qa-core/references/skill-refinement-protocol.md`); the footer's `Refinements proposed:` line counts them.
17. Results limitation. The MCP cannot create Test Runs or record Test Results. Whenever a report, an ATR or a QA comment mentions results, say they are comments on the Test Cases and that native Test Runs come from the CI pipeline's JUnit publishing (`agentic-qa-core/references/<provider>/integration.md` §7). Never claim a Test Run was created.

---

## Cross-skill handoff: what this skill does not do

| Predecessor | Load this skill | Reason |
|-------------|-----------------|--------|
| Pre-sprint AC refinement on a batch of backlog Stories | `shift-left-testing` | Stage 0. If the Story passed through `/shift-left-testing` (tag `shift-left-reviewed` with a dated tag under 30 days old) AND its pre-sprint `## Acceptance Test Plan (ATP)` comment is on the Story, Stage 1 here short-circuits Phases 1-3 of `acceptance-test-planning.md` and continues from Phase 4. The tags alone open nothing (fail-closed, §0.0). The shift-left pass leaves the ATP as a comment on the Story only (no suite and no Test Case pre-sprint), and Stage 1 refines that comment and creates the suite and the Test Cases. The short-circuit reads the comment through `[ISSUE_TRACKER_TOOL]` `list_comments`. A Story that skipped Shift-Left runs all phases in full. |

| After Stage 3 you need... | Load this skill | Reason |
|---------------------------|-----------------|--------|
| Formalize TCs in the tracker Test Plans, calculate ROI, decide Candidate / Manual / Deferred | `test-documentation` | Stage 4. This skill produces the inputs (outlines, execution evidence); `test-documentation` produces the regression backlog: promotion of the sprint Test Cases into the Regression Test Plan suite (or creation when none exist), regression-worthy scenarios only. |
| Write the automated test code (KATA Page / Api and test file) | `test-automation` | Stage 5. Plan, Code, Review pipeline. |
| Explore a module, a flow or the whole product with no work item | `exploratory-testing` | The ticket-free entry into the Execution stage; it reuses this skill's Trifuerza technique and bug template, not its work-item pipeline. |
| Run the regression or smoke suite in CI and emit a GO/NO-GO verdict | `regression-testing` | Stage 6. This skill's Stage 2 smoke is local and manual, not the CI suite. |
| Generate the business context maps (data / e2e / api) and the Master Test Plan (MTP Epic) | `project-discovery` (or the individual `project-context` modes `data` / `e2e` / `api` and `test-plan`) | Sprint-testing consumes these and does not create them. A contradicted section is proposed through the owning context skill's refresh, never edited from here. |

If Session Start reports that any project-wide context file is missing, stop and hand off to `project-discovery` (or the relevant command) instead of continuing.

---

## Pseudocode tags used here

| Tag | Resolves to | Defined in |
|-----|-------------|------------|
| `[TMS_TOOL]` | the test-management tool of the selected provider | `agentic-qa-core/references/<provider>/integration.md` |
| `[ISSUE_TRACKER_TOOL]` | the issue-tracker tool of the same provider | `agentic-qa-core/references/<provider>/integration.md` |
| `[AUTOMATION_TOOL]` | playwright-cli skill (the only browser path) | `AGENTS.md` Tool Resolution |
| `[DB_TOOL]` | DBHub MCP or Supabase MCP | `AGENTS.md` Tool Resolution |
| `[API_TOOL]` | Schema read: OpenAPI MCP (read-only); execute: curl (token via `bun run api:login`) | `AGENTS.md` Tool Resolution + `agentic-qa-core/references/api-testing-doctrine.md` |
| `[ORCHESTRATION_TOOL]` | the multi-session orchestration layer, used only in fleet mode (sprint-wide, N>1 executors) | `agent-orchestration` (the tool owner; this skill names verbs, never commands) |

**Reads and writes both go through the MCP** (`agentic-qa-core/references/<provider>/integration.md` §5, §6): detailed work item reads use `[ISSUE_TRACKER_TOOL]` (`get`, `get_batch`, `list_comments`) and `[ISSUE_TRACKER_TOOL] query` (`wiql`); writes, state changes, links, bug creation use `[ISSUE_TRACKER_TOOL] update`, a `[ISSUE_TRACKER_TOOL]` comment write and `[ISSUE_TRACKER_TOOL] link write`. Traceability (the Story, TC, ATS link graph and the build's test results) stays on `[TMS_TOOL]` (`[TMS_TOOL]`, `[TMS_TOOL] build-results read`). There is no local mirror to sync.

Concrete tools (`bun`, `git`, `gh`) are used literally. Project variables like `{{DB_MCP}}` and `{{WEB_URL}}` resolve from `.agents/project.yaml` (env-scoped variables resolve to the active environment); the tracker settings are the `AZURE_DEVOPS_*` variables, read by name.

---

## References: read the narrow one for the situation

All references are self-contained. Load one at a time.

| Reference | Read when |
|-----------|-----------|
| `sprint-orchestration.md` | Sprint-wide mode: the session pair and the STP, resuming, the sprint log, dispatching stage sub-agents, stop, pause and `continue-from`. |
| `fleet-conductor.md` | Sprint-wide with more than one executor: worker identity, brief seeding, `launch.txt`, rounds, auth one-writer, browser isolation, claims, liveness, blocked tokens. Skip it at N=1. |
| `sprint-board.md` | A fleet run with the Sprint Board (`cli/sprint-board/`): the board at every stage, the brief block, the four channels, the Decision dock, decision cards, evidence and fixtures, the watch-pass sentinel. Skip it at N=1. |
| `session-entry-points.md` | Initializing a session (any mode): project and module context, the local folder and `context.md`, the session dir and `test-session-memory.md`, Team Discussion extraction, the user-story and bug workflow order. |
| `acceptance-test-planning.md` | Stage 1: the ATP, Test Analysis, TC nomenclature `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]`, traceability creation and verification, the Bug Analysis variant. |
| `feature-test-planning.md` | Stage 1 at feature or multi-story level: the feature test plan, risk triage rubric, scenario decomposition, variable and test-data identification. |
| `exploration-patterns.md` | Stage 2: the smoke Go/No-Go playbook, UI on `{{WEB_URL}}`, API on `{{API_URL}}`, DB cross-validation via `{{DB_MCP}}`, evidence naming and capture, the edge-case checklist. |
| `reporting-templates.md` | Stage 3: the ATR body, the bug report template, QA comment templates (story PASSED/FAILED, bug Template C/D, deferral notice), evidence attachment. |
| `preflight-gate.md` | A case is about to be called BLOCKED or DEFERRED (execution): scope test, false-block guard, self-unblock, external test. Not the session readiness gate. |
| `shift-right-deferral.md` | The preflight says DEFER, or a deferred precondition has arrived: notice, owner OK, tag, the shift-right test plan, the later run. |
| `../agentic-qa-core/references/<provider>/integration.md` | Before the first MCP call: the tool map, ids, comment shapes, the results limitation. |
| `../agentic-qa-core/references/<provider>/publishing-gotchas.md` | Before writing a comment, a description or a Test Case body: Markdown versus HTML, steps field, tables, mentions. |
| `../agentic-qa-core/references/artifact-lifecycle.md` | Before any state change: lifecycle rows (§1), the three edges that do not exist (§1.1), assignee-at-create (§2), the unmapped-state fallback (§4), the light stage verifier (§5). |
| `../agentic-qa-core/references/session-management.md` | Phase 0, Session Start, checkpoints and Archive: the resume contract, plan.md and progress.md schemas, archive policy, the Engram checkpoint (this skill produces the `session/sprint-testing/<scope>/...` topic keys). |

---

## Anti-patterns

Each one points at a rule stated elsewhere and keeps its code because other files cite it.

- S1. Do not move a Story to the `qa_approved` moment (Ready For Release) without QA sign-off and a signed-off ATR snapshot for the audit trail.
- S2. Do not skip the Stage 1 ATP comment: it is step 2 of the suite-first order, refined from the pre-sprint Shift-Left comment when one exists, and the three-edge check fails without it. ATS first, ATP second (§"Stage 1 suite-first order"). The one exception is `qa.methodology.gate_mode: light`, which may collapse the ATP comment as a declared, per-sprint collapse written in the STP with its debt item.
- S3. Do not push results to the tracker without an ATR snapshot: the QA comment summarizes, the ATR is the audit record.
- S4. Do not duplicate the ATR in a second store (the comment and a wiki page). Keep the comment on the Story and link to it.
- S5. Do not bypass the bug-triage tree (veto, risk score, then Severity and Root Cause): every failure is triaged before it becomes a Bug work item.
- S6. Do not write ATP or ATR bodies as Markdown into an HTML field and do not assume the description renders Markdown: comments take `format: Markdown`, `the description field` and the acceptance criteria field are HTML and store Markdown verbatim as literal `#` and `**`. Author Markdown for comments, write HTML for fields, read the first write back before bulk-writing (`agentic-qa-core/references/<provider>/publishing-gotchas.md` Gotcha 1).
- S7. Do not skip the smoke pass before triforce (UI / API / DB) exploration: a broken environment produces false-positive bugs.
- S8. Do not mix UI, API and DB findings in one bug work item; file per layer or per root-cause cluster.
- S9. Do not reuse a local folder across work items: contamination breaks evidence and traceability.
- S10. Do not move a work item from Ready For QA to In Test before the story explanation is written and reported (`.agents/instructions/agent-ticket-work.md`).
- S11. Do not skip the promote between stages: each one writes a `progress.md` entry and feeds the next subagent's Context docs.
- S12. Do not file a bug without a reproducible path and evidence (screenshot, trace, log, HAR or DB row reference). "It failed for me once" is not a bug work item.
- S13. Do not hardcode a field reference name or a state name in ATP, ATR, QA comments or any reference here without checking the type: `[ISSUE_TRACKER_TOOL]` action `get_type` is the source of the fields and states the project really has, and a write to a field the type lacks fails the whole update.
- S14. Do not keep a local copy of an the tracker item (`story.md`, `acceptance-criteria.md`, `acceptance-test-plan.md`, `acceptance-test-results.md`, `comments.md`, `feature-test-plan.md`, `module-context.md`, `test-cases/` and the like) in the local folder. Write the content to the work item through `[ISSUE_TRACKER_TOOL]` (a comment, a field, or the `## Module Context (QA)` section of the Epic description) and read it back through the MCP; a local copy is invisible to every other machine and goes stale. Only `context.md` and `evidence/` are hand-authored there, and `test-session-memory.md` lives under `.session/sprint-testing/<scope>/`.
- S15. Do not bury a hard-to-reverse test-architecture decision in a work item plan. A decision earns a standalone ADR only when it passes all three gates: it is hard to reverse (test-data-isolation contract, auth-in-tests change, fixture topology, a flake-retry policy spanning 3+ tests or 2+ work items), a future reader would be surprised by it without context, and it is a real trade-off between genuine alternatives. Promote such a decision to `.context/ADR/ADR-NNNN-<slug>.md` (append-only; supersede, never edit) and leave a `See ADR-NNNN` backlink in the plan's `## Technical Decisions`. A decision that fails a gate is work-item-local and stays in the plan. The AI drafts `Proposed`; the human approves (`agentic-qa-core/references/adr-doctrine.md` §1 and §2).
- S16. Do not create an ATR or retest record without a Test Environment (no ATR without environment): it resolves from `active_env` or the session env switch at creation, and an environment-less ATR fails the Stage-1 DoD gate (`agentic-qa-core/references/stage-gates.md`).
- S17. Do not keep the ATS, ATP and ATR test lists as independent id lists: the ATS membership (`[TMS_TOOL] list_cases`) is the single source and the other two derive from it.
- S18. Do not leave a Test Case in the state `create` dropped it in (`Design` / `draft`) after its owning stage closed: it tells the team the work never happened and is a reported defect of this harness. Move it to `ready`, or run the `agentic-qa-core/references/artifact-lifecycle.md` §4 fallback and ask. The ATS needs no state (a suite has none); after Stage 3 its TCs stay at `ready` on purpose, with the ROI-dependent fields empty, as the hand-off marker to `/test-documentation`, which fills them (`artifact-lifecycle.md` §1). Writing provisional verdict values in Stage 3 to get a validator past is the defect there.
- S19. Do not create a `Test Case`, a QA task or a Bug without an `assignee` (`the assignee field`): an unassigned QA item is a blocker waiting to happen on the board (`agentic-qa-core/references/artifact-lifecycle.md` §2). A find-or-create that returns someone else's artifact is never reassigned silently; ask first.
- S20. Do not sign off a Story, Tech Story or Tech Debt carrying a deferral without the notice, the owner's verified OK (`shift-right-deferral.md` §3) and the tag, and never write that OK yourself (`sprint-testing/references/shift-right-deferral.md`).
- S21. Do not report a Test Run or a recorded Test Result as a deliverable of this skill: the MCP cannot create either. A result is a comment on the Test Case; a Test Run is what CI publishes.

---

## Pre-flight checklist

- [ ] Phase 0 ran (read `.session/sprint-testing/<scope>/progress.md`); prior state was resumed without asking and the report says so
- [ ] Mode asked and answered (`sprint-wide` / `single-issue`), never inferred from the invocation wording
- [ ] Sprint-wide: executors asked and answered (1 or N). N>1: `references/fleet-conductor.md` read and its checklist run. N=1: nothing about fleet mode applies and nothing about it was said to the user
- [ ] Sprint-wide: `.session/sprint-testing/sprint-<N>/plan.md` written with the WIQL-resolved queue; skipped work types noted, not treated as blockers
- [ ] Session Start complete, story explanation reported
- [ ] `.session/sprint-testing/<scope>/plan.md` written (per `session-management.md` §6 schema)
- [ ] Project-wide context files present (if missing, hand off to `project-discovery`); local folder, `context.md`, session dir and `test-session-memory.md` created
- [ ] `.env` credentials loaded (no hardcoded passwords); the MCP answers `core_list_projects` and the Test Plan id is recorded in `test-session-memory.md`
- [ ] Bug path: veto table evaluated before the risk score
- [ ] Sprint STP found-or-created (first work item) or updated (Session Start §0.7; skip note if the QA Master Test Plan Epic is absent)
- [ ] Stage 1 artifacts created and verified through the three-edge check (`agentic-qa-core/references/traceability-linking.md` §10). Suite-first order honored (ATS suite, every TC created with its `tests` edge to the Story and added to the ATS, ATP comment find-or-created, test lists derived from the ATS membership)
- [ ] ATR / retest record carries the Test Environment (`active_env`): no environment, no ATR (S16)
- [ ] Stage 1 states left correct: TCs at `ready` (in the ATS), each with `assignee` = self (S18 / S19)
- [ ] Stage 2: smoke test first with Go/No-Go recorded, evidence under the work item's `evidence/` folder
- [ ] Every BLOCKED / DEFERRED (execution) case has its preflight record; a Story, Tech Story or Tech Debt with a deferral has the notice comment, the owner OK verified and cited, the tag read back and its shift-right plan rows
- [ ] Stage 3 ATR filled, each executed Test Case has its `## Test Result` comment, QA comment posted, work item state moved
- [ ] Story approved: a `QTU cycle` comment written (cumulative) when a figure is available, or N/A stated; empty is valid (`sprint-orchestration.md` Stage 3 step 5b)
- [ ] Stage 3 finished the Stage-1 artifacts: ATR and ATP comments final (waiting for owner OK: they stay as they are); the ATS TCs left at `ready` with the fields Stage 3 knows written, as the hand-off to Stage 4 (or each unmapped state went through the `artifact-lifecycle.md` §4 fallback and was asked, never silently skipped)
- [ ] Results reported honestly: comments on Test Cases, never a claimed Test Run (S21)
- [ ] Light stage verifier run at the close of each stage per `agentic-qa-core/references/artifact-lifecycle.md` §5, every line YES or a stated N/A
- [ ] Progress checkpoint appended after each Stage subagent returned; after Stage 3, archived to `.session/.archive/<YYYY-MM-DD>-sprint-testing-<scope>/` and `mem_session_summary` called
- [ ] Hand-off identified for Stages 4 / 5 / 6 if applicable
- [ ] Sprint-wide: sprint `progress.md` entry appended and mirrored as ONE `## STP log` comment after Stage 3 only
- [ ] Session footer and consolidated screenshot list printed in chat per session-footer-contract (never in an the tracker comment)
