# Session Entry Points: Session Start, User-Story and Bug Workflows

> **Subagent context**: this file is part of the "Context docs" briefing component for the Session Start subagent (see `sprint-testing/SKILL.md` §Subagent Dispatch Strategy and `sprint-orchestration.md` §"Briefing 1 — Session Start subagent").

Load this reference whenever you enter sprint-testing in any mode. Session Start runs first in every mode. The User-Story and Bug sections describe what happens after it in single-issue mode. Sprint-wide mode wraps the same stages in the orchestration loop from `sprint-orchestration.md`.

---

## Shared pipeline

```
Session Start (universal)
    -> loads context, creates PBI, writes Story Explanation
    -> report it, then Stage 1 goes on

Branch by ticket type:

   User Story                  Bug
   ----------                  ---
   Stage 1 Planning            Phase 1 Triage + Planning
   (ATS suite first, then Test       (veto / risk score, ATP + ATR;
    Cases with their `tests` edge,    ONE repro Test Case at fix-
    ATP + ATR comments; regression    verification; regression Test
    TCs promoted in Stage 4)          Case reused/created in Stage 4
                                      if worthy)
   Stage 2 Execution           Phase 2 Execution
   (smoke + UI/API/DB)         (reproduce -> verify fix -> regression)
   Stage 3 Reporting           Phase 3 Reporting
   (ATR + QA comment)          (ATR + QA verification comment)
```

After the final stage, hand off to Stage 4 (`test-documentation`), Stage 5 (`test-automation`), or Stage 6 (`regression-testing`) as applicable. Those stages are out of scope for this skill.

---

## Session Start: the universal entry

Act as a Senior QA Engineer preparing a testing session for a work item (User Story or Bug).

### Input

- `WORK-ITEM-ID` (required): the tracker work item id, a plain integer, e.g. `12345`.
- Environment: defaults to `{{DEFAULT_ENV}}`; ask if ambiguous. For an ad-hoc URL not in `project.yaml` (broken staging, ephemeral preview deploy, hotfix branch URL), record it as a session override instead of editing config: see Step 6b and the `WEB_URL_OVERRIDE` / `API_URL_OVERRIDE` slot.

### Step 0 — Environment + inbox preflight (reachability gate)

Run this before reading the work item and before any ATP or the tracker write, once the active environment (or its session override) is resolved. It is a cheap probe that prevents the costliest waste in a run: authoring an ATP against an environment that turns out to be unreachable.

1. Reachability probe. Issue a generic HTTP request to the active `{{WEB_URL}}` and `{{API_URL}}` root (HEAD or GET, e.g. `curl -sI {{WEB_URL}}`). A 2xx or 3xx (including a login redirect) is reachable. A 404, 410 or 5xx on root, a connection refusal, or a dead-deployment page (`DEPLOYMENT_NOT_FOUND` and similar) means the environment is not testable.
2. Inbox receive-check (conditional). Only when the ticket depends on email, a magic link or an auth token: confirm the configured mailbox or provider can receive mail, not just send it. A send-only provider cannot complete a magic-link flow.
3. Verdict. Reachable (and, if relevant, the inbox receives) means continue to Step 1. Unreachable, or inbox send-only: stop, surface it to the user and author no ATP. Offer a session env override (Step 6b) if the user has a working alternate URL.

The gate answers "is the environment up, can we get the email?". It does not replace the Stage 2 smoke test, which answers "does the feature work?". Both run.

### Step 0b — Sprint Test Plan (STP) find-or-create (orchestrator-inline, sprint-wide mode only, first work item of the sprint)

**Mode gate:** this step runs only in `sprint-wide` mode. In `single-issue` mode skip it entirely: that mode creates no sprint session pair and no STP (`SKILL.md` §scope table). Resolve the work item's sprint number N from its iteration: `[ISSUE_TRACKER_TOOL]` action `get` with `the iteration field`, where N is the last path segment (`Sprint 12`). For a whole-sprint run the queue comes from one WIQL over that iteration path (`SKILL.md` §"Sprint scope is a WIQL query"), which resolves N once for the whole sprint. A work item with no iteration: ask the user, never guess. Then read the comments of the **QA Master Test Plan** Epic (`[ISSUE_TRACKER_TOOL]` action `list_comments`) and find `## STP: Sprint#{N}: {objective}`. Missing: add it (a `[ISSUE_TRACKER_TOOL]` comment write action `add`; `/regression-testing` creates it as fallback if it runs suites first). Present: update it in place. The STP is a living sprint planner: add this work item to its scope and refresh progress after each tested work item.

The STP comment body mirrors the sprint `plan.md` (rewritten in place: read-first, one writer). Its log comments (`## STP log: Sprint#{N}: <id>`) mirror the sprint `progress.md` (append-only, one comment per work item close, so concurrent testers never clobber each other). Where a log comment and a Story's ATR disagree, the ATR wins. The sprint recap comment `## STR: Sprint#{N}: Regression Testing` is written at sprint close, not here (see `sprint-orchestration.md` §STEP 7). A project with no QA Master Test Plan Epic: skip with a note (no sprint-altitude fallback); non-blocking.

### Step 1 — Read the work item through the MCP

> **Prerequisite**: every read and write here goes through the tracker MCP tools (`agentic-qa-core/references/<provider>/integration.md`); no tool skill and no CLI is loaded. If Session Start §0.1 in `SKILL.md` already loaded the contract, skip.

```
# Detailed read: title, description, acceptance criteria, state, tags, area and iteration path, relations
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=get:
  project: <the project>
  id: {WORK-ITEM-ID}
  expand: relations
  fields: [System.Title, the lifecycle state, the description field,
           the acceptance-criteria field, the tag or label field,
           the product-area field, the iteration field]
# a field the type lacks fails the call: `[ISSUE_TRACKER_TOOL] action=get_type` lists the real fields

[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=list_comments:    # Team Discussion, prior ATP / ATR
  id: {WORK-ITEM-ID}

# The Test Cases already linked to the Story (optional, used in Stage 1 later): traceability stays on [TMS_TOOL]
[TMS_TOOL] [TMS_TOOL] action=list_cases:
  project: <the project>
  planId: <the project's plan or container>
  suiteId: {the Story's ATS suite id, when it exists}
```

Note from the read: Title, Area path (module), State (must be ready for testing), Iteration (sprint), Acceptance Criteria, Dependencies (relations), Comments. A read that returns nothing is not proof the work item does not exist: an unauthorised or wrong `project` also returns nothing, so confirm the project with `core_list_projects` first.

### Step 1b — Team Discussion from work item comments

The Step 1 response includes the comments. Extract:

- Decisions: agreed behavior, scope changes, AC clarifications.
- Technical notes: implementation details shared by developers.
- Edge cases: scenarios or concerns raised by the team.
- Blockers and warnings: known issues or constraints.

| Rule | Detail |
|------|--------|
| Format | `[Author] (date): key point` per relevant comment |
| Grouping | If 5+ comments, group by theme (decisions / technical / edge cases) |
| Skip | Automated comments (bot messages, status transitions, CI notifications) |
| Skip | Social comments ("thanks!", "looks good", emoji-only) |
| Images | Note as `[image attachment: {filename}]` (not downloadable) |
| >10 threads | Include the 10 most recent substantive comments, note the total count |

This step never blocks:

| Scenario | Action |
|----------|--------|
| Comments exist | Format into the Team Discussion section for `context.md` (Step 7) |
| No comments | Note: "No team discussions found on this ticket." |
| Issue-tracker unavailable | Log a warning, note "Comments not loaded", continue |
| Step 1 failed entirely | Skip Step 1b, continue to Step 2 |

### Step 1c — Deploy check (the deployed environment is truth, the tracker is a hint)

Step 0 proved the environment answers. This step proves it runs the change under test. A state at the `ready_for_qa` moment says someone moved the work item; it does not say the build on the active environment contains the merge. Testing a build without the change produces failures filed as defects against code that was never deployed, or passes that prove nothing about the ticket. For a Bug the change is the fix, and the same check applies before retesting it.

Gather two values, read-only:

1. The change's merge commit. The PR linked from the work item: the Development section, a hyperlink or `Pull Request` relation in `expand: relations`, or a PR URL in the comments. Several PRs: every one of them.
2. The build the active environment runs. Whatever the environment itself reports first (a version or health endpoint, a response header, the build id in the app footer, a testability page when the SUT exposes one); else the deploy record for that environment (the CI deploy job or the hosting platform's deployment, with its commit). Where this project exposes it is in the `infra-context` map (`bun run context:map infra-context`), not in a value copied from another project.

Compare them in the SUT repository: `git merge-base --is-ancestor <merge> <deployed>` in a clone (exit 0 = contained), or `gh api repos/<owner>/<repo>/compare/<merge>...<deployed> --jq .status` (`ahead` or `identical` = contained). Then one verdict:

| Verdict | What happens |
|---|---|
| **CONTAINED** | continue. Record the deployed build id in `test-session-memory.md` §Environment; Stage 3 carries it into the ATR's environment line |
| **NOT CONTAINED** | stop before any ATP or the tracker write. Surface it to the user with both ids: the tracker says ready, the environment does not have it. Do not test it and do not file a defect against the feature, because the feature is not there. The work item is not testable yet |
| **UNVERIFIED** (no build id exposed, or no merge linked) | do not block. Say which value was missing, record `deploy: UNVERIFIED (<what was missing>)` in `test-session-memory.md` §Environment, and include it in Step 2's explanation. Stage 2's smoke test becomes the first evidence: a smoke failure in this state is triaged as "not deployed?" before it is filed as a defect |

A worker in a fleet reports the verdict in its stage report. An unattended routine that selects Stories for testing runs this check on each candidate before opening a worker, because the deployed environment is truth and the tracker is a hint: a NOT CONTAINED candidate is a dropped item with both build ids in the routine's report and gets no worker, and an UNVERIFIED one goes to its worker with the gap named in the brief. Regression triage follows the same rule: its report names the build the run tested.

### Step 2 — Explain the story to the user (required, then wait)

Stop and explain the story to the user in a brief, easy summary:

- What is this feature or bug about?
- How does it work?
- What will we be testing?
- Any important team decisions from work item comments (scope changes, dev notes, PO clarifications).

Example:

```
This story is about showing empty states in the Dashboard.
When a user has not uploaded their data yet, the page should show "Awaiting Data"
instead of the normal dashboard.

We will test 4 acceptance criteria:
- AC1: Show "Awaiting Data" when no file exists
- AC2: Show "Synced" when integration completes
- AC3: Only one empty state at a time
- AC4: Show file reception date

Team discussed in the comments:
- Dev confirmed: API returns 204 (No Content) when no data exists
- PM clarified: admin view is out of scope for this story

I will proceed with this plan unless you stop me.
```

If the team discussion changes or extends the ACs, highlight that explicitly so the user sees context beyond the original work item.

No reply is awaited: report the explanation with what you decided in the plan and continue to Stage 1.

> Sub-agent exception (both modes): a sub-agent does not ask the user. It writes the Story Explanation into `test-session-memory.md` and finishes; the orchestrator reports it to the user and dispatches Stage 1.

### Step 3 — Load project context

Read these to understand the system (the maps through their reader, never the raw HTML):

```
bun run context:map business-data-context    # business flows, entities and state machines
bun run context:map business-e2e-context     # user journeys, feature catalog, CRUD matrix, integrations
bun run context:map business-api-context     # auth model, critical journey endpoints, external integrations
```

and the Master Test Plan: the description of the `QA Master Test Plan` Epic (`qa.qa_epics.master_test_plan_epic`), read with `[ISSUE_TRACKER_TOOL]` action `get` (testing guide: what to test and why).

Together they give business flows, journeys and the feature inventory, API contracts and the authentication model, and the test strategy. A command that prints the placeholder notice counts as missing: a file existing is not enough. If all four are still missing, stop and hand off to the `project-discovery` skill (or invoke the individual `project-context` modes `data` / `e2e` / `api` + `test-plan`). Sprint-testing cannot plan without them.

### Step 4 — Module context (3-level hierarchy)

The hierarchy is: Project (system-wide), Epic/Module (a feature area like Orders or Dashboard; module = Epic, 1:1), Story (the individual work item).

Derive `<EPIC_ID>` from the work item's parent Epic (the `parent` relation of the Step 1 read) and `<EPIC_SLUG>` from the epic/module title, in kebab-case (e.g. "Checkout Improvements" becomes `checkout`). The module folder is `epics/EPIC-<EPIC_ID>-<EPIC_SLUG>/`.

**the tracker owns the module context.** It lives in the Epic's `the description field` under a heading `Module Context (QA)` (written `## Module Context (QA)` throughout this skill; an `<h2>` in the HTML description). There is no dedicated field on purpose: `the description field` exists on every work item type, so this works on a project that never customizes its process. Read it with `[ISSUE_TRACKER_TOOL]` action `get` on the Epic (`fields: [the description field]`) during Step 1.

| Module Context | Action |
|----------------|--------|
| Section present | Read it; skip full code exploration; use the existing knowledge |
| Missing | Do a full exploration, then publish the result to the Epic description and read it back |

When it is missing, explore the code related to the work item:

- Backend (`{{BACKEND_REPO}}` with entry `{{BACKEND_ENTRY}}`, stack `{{BACKEND_STACK}}`): controllers, services, models related to the feature.
- Frontend (`{{FRONTEND_REPO}}` with entry `{{FRONTEND_ENTRY}}`, stack `{{FRONTEND_STACK}}`): routes, state, components.

Draft the body from the template at `.context/PBI/templates/module-context-template.md`, filling in the routes discovered, state files found, API endpoints, database tables and key entities for testing. Then publish it:

```
# 1. READ the current Epic description first — this is an APPEND, never an overwrite.
#    The PO owns the text above; QA owns only the 'Module Context (QA)' section.
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=get: id=<EPIC_ID>, fields=[the description field]

[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
  id: <EPIC_ID>
  fields:
    the description field: |
      <existing description, verbatim>

      <h2>Module Context (QA)</h2>
      <the drafted body, as HTML: the field is HTML (<provider>/publishing-gotchas.md Gotcha 1)>

# 2. Read it back and check how it renders
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=get: id=<EPIC_ID>, fields=[the description field]
```

**A fleet worker does not publish.** In fleet mode (`fleet-conductor.md` §3) the worker keeps the drafted body, or what it learned about an existing one, under a `## Module Learnings (candidate)` heading in its own `test-session-memory.md`, and the conductor publishes it at the issue close (`fleet-conductor.md` §10 "Module learnings"). Several workers replacing one Epic section race, and the last writer erases the others.

If a `Module Context (QA)` section already exists in the description, replace that section only and leave the rest untouched. Module context is reusable: the next work item in the same module reads it from the tracker and skips exploration, on any machine.

Document story-specific code that is not in the module context at work-item level only.

### Step 5 — Load skills

```
Use skill: playwright-cli     # browser automation for UI testing
```

Skip skills that are not configured for the project. There is no tracker or TMS skill to load: the tracker MCP tools are called directly.

### Step 6 — Create the local folder structure

```
.context/PBI/                          # ENTIRELY gitignored — local working files only, never an the tracker mirror
  templates/                           # do not edit (committed)
    module-context-template.md
  epics/
    EPIC-<EPIC_ID>-<EPIC_SLUG>/        # EPIC / MODULE LEVEL (reusable; module = Epic, 1:1)
      test-specs/                      # COMMITTED — automation plans, versioned with the test code
      stories/
        STORY-<WORK_ITEM_ID>-<STORY_SLUG>/   # STORY LEVEL (new)
          context.md                   # hand-authored story-specific context (Step 7, local-only)
          evidence/                    # screenshots, local-only

.session/sprint-testing/<scope>/       # gitignored session state
  test-session-memory.md               # shared memory across the 4 sub-agent dispatches
```

Folder naming: `<EPIC_SLUG>` is kebab-case from the work item's epic/module title; `<STORY_SLUG>` is an AI-generated summary of about 5 words, kebab-case.

Create the folders and the hand-authored files (`context.md`, `evidence/`) now, plus `test-session-memory.md` under `.session/sprint-testing/<scope>/`. Nothing here mirrors the tracker: the module context, the ATP, the ATR and the Test Cases live in the tracker and are read through the MCP. A local copy of them would go stale and be invisible to every other machine.

### Step 6b — Session env override (record once, session-only)

When testing against an ad-hoc URL that is not in `.agents/project.yaml` (a broken staging env, often surfaced by the Step 0 preflight; an ephemeral preview deploy; a hotfix branch URL the user authorizes for this session only), leave `project.yaml` alone. Record the override once in `test-session-memory.md` §Environment:

```
- WEB_URL_OVERRIDE: https://preview-xyz.vercel.app   # session-only; beats {{WEB_URL}}; NEVER persisted
- API_URL_OVERRIDE: https://preview-xyz.vercel.app/api
```

Every stage resolves `{{WEB_URL}}` / `{{API_URL}}` through this slot first (the override wins when set to a value other than `none`), so the URL reaches all four dispatches without re-typing. This differs from `active_env` switching, which selects a named environment already defined in `project.yaml`. The override lives for the session and is never written back to config.

### Step 7 — Write the initial context.md

> `context.md` is a hand-authored local file: session notes, related code, open questions. ACs live in the Story's acceptance criteria field, the full work item in the tracker, and Team Discussion in its comments (all read through `[ISSUE_TRACKER_TOOL]`). Reference them here; do not copy them.

```markdown
# {work item id}: {Title}
**Work item:** {work item id} | **Epic/Module:** EPIC-<EPIC_ID>-<EPIC_SLUG> | **State:** {state} | **Sprint:** {iteration}

> the tracker detail (not copied here): the work item fields, acceptance criteria and comments — read with `[ISSUE_TRACKER_TOOL]` actions `get` and `list_comments`.

## Team Discussion (analysis only — source is the work item's comments)
### Key Decisions
- [{Author}] ({date}): {decision}
### Technical Notes
- [{Author}] ({date}): {note}
### Edge Cases Raised
- [{Author}] ({date}): {edge case}
{If no comments: "No team discussions found."}

## Related Code
### Backend / Frontend / Database
- `{path}` — {description}
- Tables: {tables}

## TMS Artifacts
| Artifact | ID | Status |
|----------|----|--------|
| ATP | Pending | `## Acceptance Test Plan (ATP)` comment on the Story, created in Stage 1 |
| ATR | Pending | `## Acceptance Test Results (ATR)` comment on the Story, created in Stage 1, filled in Stage 3 |
| ATS | Pending | Test Suite `ATS: {US_ID}: {story title}`, created in Stage 1 |

## Session Notes
### Session 1 — {date}
Context loaded / Code explored / Environment
```

### Output summary (single-issue mode)

```markdown
## Session Initialized: {work item id}
- Work item / Module / ACs count / Team Discussions count
- Project context loaded
- Module context: loaded or created
- Story context.md created
- Next step: US workflow section below OR Bug workflow section below
```

### Error table

| Situation | Action |
|-----------|--------|
| Work item not found | Verify the id and `the project`, confirm the project with `core_list_projects` (an unauthorised read also returns nothing) |
| Env unreachable (404/410/5xx on root, dead deployment) | Stop at Step 0, surface to user, author no ATP; offer a session env override (Step 6b) |
| Inbox send-only (email/auth story) | Stop at Step 0, surface to user; a magic-link flow cannot complete without a receiving inbox |
| Work item not ready for testing, or Step 1c verdict NOT CONTAINED | Wait for deployment; surface both build ids to the user |
| No ACs defined | Request ACs before testing |
| No test data found | Expand query, ask user for alternatives |
| Code not found | Search with alternative terms |
| No comments on the work item | Continue, note in `context.md` |
| >10 comments | Summarize the 10 most recent, note earlier omitted |
| Project context files missing | Stop and hand off to `project-discovery` |

### Behaviour reminders

1. Explain the story before proceeding and report it without waiting for a reply (a sub-agent, in either mode, writes the explanation to `test-session-memory.md` instead).
2. All documentation and TMS content in English.
3. Load module context, or create and publish it when missing (Step 4).
4. Persist the local working notes into the PBI folder.
5. Credentials come from `.env`, never hardcoded.

---

## With nobody at the keyboard

Several steps above and below wait for a person: the Step 2 confirmation, the Step 0 and Step 1c stops, the Step 0b sprint-number question, the Step 1.4 triage confirmation, the missing-context hand-off, and the unmapped-state fallback question. Who holds each gate depends on who runs the session. The general rule is `agentic-qa-core/references/decision-protocol.md`.

| Run | Who holds the gate |
|-----|--------------------|
| A person is present | The person, as written in each step |
| A supervised worker (fleet) | The conductor or launcher: the worker writes the question or verdict into `test-session-memory.md` and its stage report, then waits for the answer |
| A routine with nobody | The delegating brief, when it covers the decision (for example a triage outcome it pre-authorised). Without one, do the reversible work (reads, local files, the session memory), stop before any outward or irreversible action (the tracker writes, state changes, comments, pushes, messages), and report what is pending |

---

## User-Story workflow (single-issue mode)

After Session Start, run Stages 1, 2 and 3 for the story. Then hand off to Stage 4 / 5 / 6.

```
┌────────────────────────────────────────────────────────────────┐
│                     US QA WORKFLOW                              │
└────────────────────────────────────────────────────────────────┘

 Session Start  ───► Stage 1 ───► Stage 2 ───► Stage 3 ───►  hand-off
                    Planning      Execution     Reporting     (Stage 4/5/6)
                    ATP/ATR/TCs   Smoke+deep    ATR + comment
                                  exploration
```

### Prerequisites

- [ ] Session Start executed.
- [ ] Story is at the `ready_for_qa` moment (live state name from `[ISSUE_TRACKER_TOOL]` `get_type`).
- [ ] Feature deployed to the active env (`{{WEB_URL}}` / `{{API_URL}}`): Step 1c verdict CONTAINED, or UNVERIFIED and stated.
- [ ] Project context files loaded.

### Stage 1: Planning (overview)

Prompts / references:

- `references/acceptance-test-planning.md`: ATP body, Test Analysis, TC nomenclature, traceability.
- `references/feature-test-planning.md`: higher-granularity feature plan (optional).

> **Prerequisite**: load `agentic-qa-core/references/<provider>/integration.md` before any `[ISSUE_TRACKER_TOOL]` or `[TMS_TOOL]` call. If Session Start §0.1 already loaded it, skip.

Actions:

1. Read the story (ACs, business rules, dependencies) through `[ISSUE_TRACKER_TOOL]` action `get` (`expand: relations`) and `list_comments`.
2. Triage (veto or risk score). Outputs: Full Plan, Quick Plan or Skip.
3. Discover test data via `[DB_TOOL]` on `{{DB_MCP}}` (and/or `[API_TOOL]`).
4. Create the ATS suite and the TCs per SKILL.md §"TC creation timing" and §"Stage 1 suite-first order": find or create the Story's `ATS: {US_ID}: {story title}` suite (`[TMS_TOOL] membership write`), then each sprint `Test Case` at executable detail (`[TMS_TOOL] case write` action `create`, the coverage edge = the Story id, `areaPath` and `iterationPath` from the Story) and add it to the ATS with `add_test_cases` (`agentic-qa-core/references/traceability-linking.md` §9). The `tests` edge is the coverage link.
5. ATP comment (find-or-create): find or create the `## Acceptance Test Plan (ATP)` comment `ATP: {STORY_ID}: {story title}` on the Story. Pre-sprint it exists only when `/shift-left-testing` published it: refine it in place when the acting user wrote it, else add a new comment that supersedes it by id; author fresh when none exists. Suite-first: the ATS comes first, the ATP comment second (SKILL.md §"Stage 1 suite-first order").
6. ATR with environment: add the `## Acceptance Test Results (ATR)` comment (`ATR: {STORY_ID}: Story Testing`) always carrying the `Test Environment` line from `active_env`. No ATR exists without an environment (hard gate). Derive the ATP's and the ATR's test lists from the ATS membership (`[TMS_TOOL]` action `list_cases`), never independent id lists. A comment has no work item link, so there is no ATP-to-Story or ATR-to-Story edge to create.
7. Fill Test Analysis in the ATP (scope, risks, scenarios, variables, test data, AC gaps).
8. Verify with the **three-edge check** (`agentic-qa-core/references/traceability-linking.md` §10: the `tests` edge of every TC, the ATS membership, the ATP and ATR comments). Traceability reads stay on `[ISSUE_TRACKER_TOOL]` / `[TMS_TOOL]`.
9. States + ownership (`agentic-qa-core/references/artifact-lifecycle.md` §1 + §2). Assignee = self (`the assignee field`) on every `Test Case` and QA task, set at create time. Then:
     - each `Test Case`: the `draft` moment -> `start_design` -> `ready_to_run` = the `ready` moment (live state names from `get_type`), area and iteration paths inherited from the Story, member of the ATS.
     - ATP and ATR: comments, no state. The ATP is completed at Stage 3, once the ATR results are in.
     - ATS: a suite, no state. Its TCs stay at `ready` with the ROI-dependent fields empty until Stage 4 (`/test-documentation`, after the ROI verdict). State it; do not "fix" it.
     On an unmapped state run the §4 fallback (list live states, ask ONE `AskUserQuestion`, write the live state or the qa tag); never skip silently.
10. Read every artifact back (`list_comments`, `[TMS_TOOL]` `list_cases`, `[ISSUE_TRACKER_TOOL]` `get`): there is no local cache to materialize.

Output checkpoint:

```markdown
## Stage 1 Complete
- [ ] ATP created with N scenarios
- [ ] TC nomenclature `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` applied
- [ ] Variables + test data identified
- [ ] Traceability verified
- [ ] Ready for execution testing
```

### Stage 2: Execution (overview)

Reference: `references/exploration-patterns.md`.

Actions:

0. Mark the work item as actively testing (idempotent, non-blocking): resolve the `start_testing` moment and the `in_test` state for the work type from `[ISSUE_TRACKER_TOOL]` action `get_type` (`agentic-qa-core/references/artifact-lifecycle.md` §1.0), and move `<WORK_ITEM_ID>` to the in-test state with `[ISSUE_TRACKER_TOOL] update` action `update` on `the lifecycle state` if it is not already there. Skip cleanly (or tag it `qa-in-test`) when the type has no in-test state. Detail in `sprint-orchestration.md` Briefing 3 Step 1.
1. Smoke test (5-10 min, always first): verify basic functionality works with no blocking errors. Go (proceed) or No-Go (stop and report).
2. Deep exploration as applicable:
   - UI on `{{WEB_URL}}` via `[AUTOMATION_TOOL]`.
   - API on `{{API_URL}}` via `[API_TOOL]`.
   - DB cross-validation via `[DB_TOOL]` on `{{DB_MCP}}`.
3. Use TCs as guides but explore beyond them (edge cases, boundaries, data variations, user perspectives). Create new TCs for significant discoveries.
4. Record each TC's result as a `## Test Result: PASSED | FAILED | NOT RUN` comment on its Test Case (a `[ISSUE_TRACKER_TOOL]` comment write, environment, run, date, evidence, notes; `<provider>/integration.md` §7): PASSED / FAILED only when observed in the precondition's environment, else NOT RUN with its ladder reason. The MCP has no Test Run or Test Result tool, so the comment is the record.
5. File any bugs per `references/reporting-templates.md` (Bug Report template).
6. Decision: PASSED (incl. recorded deferrals) goes to Stage 3. BLOCKED runs the unblock preflight (`sprint-testing/references/preflight-gate.md`) and the blocking ladder (recreate, then QA defers an external cause only, with a follow-up task, then developers, then the owner if unsure or when a non-external block leaves nothing to try; `agentic-qa-core/references/discovery-driven-doctrine.md` §5), never an open-ended wait. FAILED is triaged first (a FAIL is not auto-Critical). A **blocking** failure (smoke/env down, data integrity, security-exploitable) stops the pass and is surfaced now; a **non-blocking** finding is logged, the TC marked FAILED, and the pass continues, with the finding surfaced at Stage 2 close. See `exploration-patterns.md` "Finding triage".

Output checkpoint:

```markdown
## Stage 2 Complete
- [ ] Smoke: PASSED / FAILED
- [ ] Deep exploration: PASSED / FAILED / NOT RUN (BLOCKED or DEFERRED (execution), reason recorded)
- [ ] Bugs created: N (or none)
- [ ] Recommendation: APPROVE / REJECT / LADDER (a case still BLOCKED: name the ladder step it is on, never an open-ended wait)
```

### Stage 3: Reporting (overview)

Reference: `references/reporting-templates.md`.

> **Prerequisite**: load `agentic-qa-core/references/<provider>/integration.md` before any `[ISSUE_TRACKER_TOOL]` or `[TMS_TOOL]` call (QA comment, state change, bug filing, result comments). Skip if Session Start §0.1 already loaded it.

Actions:

1. Compile the TC summary (total, PASSED, FAILED, pass rate) from the `## Test Result` comments on the Test Cases.
   A Story, Tech Story or Tech Debt with any `DEFERRED (execution)` case first runs `shift-right-deferral.md` §2-3 (notice, then the owner's OK, verified). With the OK pending (waiting for owner OK) or refused (the cases return to `BLOCKED`): no ATR completion, ATP and ATS untouched, no pass result comment, no state change.
2. Fill the ATR Test Report: write the final `## Acceptance Test Results (ATR)` comment on the Story (update the skeleton from Stage 1 in place, a `[ISSUE_TRACKER_TOOL]` comment write action `update`, `format: Markdown`). Mark the ATR complete. State in it that results are comments on the Test Cases and that native Test Runs come from the CI pipeline's JUnit publishing: the MCP cannot create a Test Run or record a Test Result.
3. Read the ATR back (`[ISSUE_TRACKER_TOOL]` action `list_comments`) and confirm it rendered. There is no local cache to materialize.
4. Post the QA comment on the work item via `[ISSUE_TRACKER_TOOL]`, using the user-story templates (PASSED / FAILED) from `reporting-templates.md`.
5. Change the work item state via the lifecycle moments. Decision tree: Story PASSED (every case PASSED, or `DEFERRED (execution)` listed in the QA comment, and then only with the notice posted, the owner's own OK verified (§3 there) and cited and the `qa.deferral.label` tag read back first, per `shift-right-deferral.md`) -> the `qa_sign_off` moment (a Tech Story or Tech Debt under the same gate: `test_finished`); Bug PASSED with the repro case observed `PASSED` (never on a deferral) -> `retest_passed`; Story FAILED with `{{FORMAL_BLOCKED_GATE}}=true` -> `defect_reported` (`in_test` -> `blocked`); Story FAILED non-strict (flag false or no `blocked` state) -> leave at `in_test` with the linked bug; Bug FAILED -> leave at `ready_for_qa` (or `back` / `re_open` if previously closed). Each moment is a live `the lifecycle state` read with `get_type` (`artifact-lifecycle.md` §1.0, §4). `sprint-orchestration.md` Briefing 4 Step 5 has the full decision tree.
6. Give the user the evidence screenshot paths to attach.

Output checkpoint:

```markdown
## Stage 3 Complete
- [ ] All bugs formally documented and linked to the US
- [ ] ATR filled and marked complete (a comment on the Story)
- [ ] A `## Test Result` comment on every executed Test Case (no Test Run claimed)
- [ ] QA comment posted
- [ ] Work item state changed
```

### Hand-off after Stage 3

| Next step | Skill | Reason |
|-----------|-------|--------|
| Prioritize for automation, calculate ROI, formal Candidate/Manual/Deferred decisions, create regression TCs | `test-documentation` | Stage 4 |
| Write the automated test code for Candidates | `test-automation` | Stage 5 |
| Run the automated suite, release decision | `regression-testing` | Stage 6 |

### Traceability model

```
USER STORY (12345)
    |
    +--> TC (Test Case, `{US_ID}: TC#: ...`)    <- `tests` edge: THE coverage link (written at create, the coverage edge)
    |        every TC is also a member of the ATS suite (`[TMS_TOOL] membership write` add_test_cases)
    |
    +--> ATS (Test Suite `ATS: {US_ID}: {story title}`)   <- organisation only, zero coverage of its own
    +--> ATP (comment `## Acceptance Test Plan (ATP)` on the Story)   <- no link: a comment
    |        test list DERIVED from the ATS
    +--> ATR (comment `## Acceptance Test Results (ATR)` on the Story)  <- no link; ALWAYS carries the
             test list DERIVED from the ATS                          Test Environment (active_env)
```

All artifacts are created in Stage 1 with their edges, and the ATS membership is the single source of the ATP and ATR test lists. A TC with no `tests` edge is an orphan (`agentic-qa-core/references/traceability-linking.md` §3).

### Error table (US workflow)

| Situation | Action |
|-----------|--------|
| US not ready | Verify the state, wait for the `ready_for_qa` moment |
| Staging down | Check deployment, escalate to DevOps |
| Blocking bug found (smoke/env down, data integrity, security-exploitable) | Stop exploration, surface, wait for fix |
| Non-blocking finding (cosmetic, minor validation, edge-case on non-critical TC) | Log it, mark TC FAILED, continue the pass; surface at Stage 2 close |
| Flaky behaviour | Retry with fresh data; document and move on |

---

## Bug workflow (single-issue mode)

After Session Start, run Phase 1, Phase 2 and Phase 3. Bugs use the same local folder structure as user stories. TC handling: ONE repro `Test Case` is created by default at fix-verification time (Phase 2); with none created in-sprint, the bug itself is the implicit test case (persistent-Test decisions defer to Stage 4).

### When to use this workflow

| Work Type | Use this workflow? |
|-----------|-------------------|
| Bug | Yes |
| Feature / Task / Tech Debt | No: use the user-story workflow above |

| Work item state | Use this workflow? |
|---------------|-------------------|
| Fix deployed to the active env (Step 1c verdict CONTAINED, or UNVERIFIED and stated) | Yes, ready to retest |
| In Progress / Dev Complete (not yet at the `ready_for_qa` moment) | No: wait for deployment |
| Already tested | No: already verified |

### Phase 1: Triage + Planning

#### Step 1.1 — Triage

Goal: decide Full Retesting, Code-Review-only or Skip. Philosophy: test where it matters and skip where testing adds no value. Fetch Title, Status, Work Type, Person Hours, Description, Priority, Module.

#### Step 1.2 — Veto table (bypasses risk score)

**VETO: SKIP retesting** (recommend Code Review only):

| Condition | Indicators |
|-----------|------------|
| Pure text / label fix | typo, label, text, copy, spelling, tooltip + hardcoded in frontend |
| Pure visual / CSS | color, style, spacing, font, alignment, responsive, UI polish |
| Documentation | README, docs, comments, swagger, help text |
| Config / infrastructure | config, env, pipeline, deployment, CI/CD |
| Tech debt cleanup | refactor, cleanup, rename + no functional change |

How to verify "Pure text": if the text comes from the API or DB it is not pure text (it needs retesting); text hardcoded in the frontend is pure text (skip).

**VETO: REQUIRE retesting** (regardless of score):

| Condition | Examples |
|-----------|----------|
| Money / billing | invoices, payments, pricing, fees, commissions, caps |
| Data integrity | CRUD, import/export, data sync, calculations |
| Auth / authorization | login, permissions, roles, security, tokens |
| External integrations | third-party APIs, webhooks, email, payment gateways |
| State machine bugs | workflow transitions, status changes, multi-step processes |
| Calculations / formulas | numeric calculations users depend on |

If a veto applies, skip to Step 1.4 with the veto result.

#### Step 1.3 — Risk score (only if no veto)

| Factor | Points | How to evaluate |
|--------|--------|-----------------|
| Bug involves API/DB data (vs hardcoded) | +3 | Does the fix touch backend data flow? |
| Clear reproduction steps | +2 | Are there specific steps to verify? |
| User-facing functionality | +2 | Will end users notice a regression? |
| Priority High or Critical | +2 | Check ticket priority |
| State changes involved | +2 | Workflow / status transitions affected? |
| Multiple components | +1 | Frontend + Backend? |
| External user report | +1 | Customer (not internal) reporter? |

Score: 0-3 LOW (Code Review only); 4-7 MEDIUM (ask user); 8+ HIGH (Full Retesting).

The score reads the ticket text, and the fix can reach further than the text says. Before settling on LOW, or when a MEDIUM sits near the line, call the Skill tool with "blast-radius" on the fix's diff or PR. Raise the score only for a reach the table missed (a shared helper, a wire format, a second reader of the same column) and say so in the triage result. Not installed: read the diff and the callers of what it changes inline, and say you did it inline.

#### Step 1.4 — Present triage result and WAIT

Present the decision with sections for VETO SKIP, VETO REQUIRE, or SCORE-BASED. Include bug summary, reproduction steps, decision, rationale, environment, recommendation. **MANDATORY:** wait for user confirmation. The user may ask questions, request more context, or override. Under "With nobody at the keyboard" a supervised worker reports the decision to its conductor, and a routine proceeds only when its brief covers the triage outcome.

#### Code Review workflow (low-risk path)

> **Prerequisite**: load `agentic-qa-core/references/<provider>/integration.md` before the final `[ISSUE_TRACKER_TOOL]` post in step 4. Skip if Session Start §0.1 already loaded it.

If triage is Code Review, skip Phases 2 and 3:

1. Search for the fix in code: `grep` for the fixed value and for residual old values.
2. Verify the fix is correct: it addresses the reported issue, leaves no residual buggy code, and no similar issue sits nearby.
3. Prepare the QA Code Review comment:

   ```
   QA CODE REVIEW - {BUG_ID}
   Reviewed: {date}
   Type: Low Risk Bug Fix (Code Review only)
   TRIAGE: {Veto SKIP or Risk Score = X (LOW)}
   VERIFICATION:
   - [x] Fix found in: {file locations}
   - [x] Issue "{bug description}" addressed
   - [x] No residual problematic code found
   RESULT: Verified
   No ATP/ATR created (low risk fix).
   Ready for the `closed` state.
   ```
4. Post it as a comment on the Bug via `[ISSUE_TRACKER_TOOL]` (a `[ISSUE_TRACKER_TOOL]` comment write, `format: Markdown`). This ends the Code Review workflow.

#### Step 1.5 — Create ATP + ATR (repro Test Case)

For bugs that need Full Retesting:

- ATP: the `## Acceptance Test Plan (ATP)` comment `ATP: {BUG_ID}: {summary}` on the Bug (find-or-create)
- ATR: the retest record `ReTest: {BUG_ID}: {summary}`, a structured comment on the Bug (and on the repro Test Case), always created with the Test Environment from `active_env` (no ATR without environment: hard gate, `agentic-qa-core/references/stage-gates.md` §Stage 1)
- The ATP and ATR are comments, so no link joins them

**Repro Test Case (in-sprint)**: plan ONE repro `Test Case` by default. Use 1:N only when the bug's scope genuinely covers distinct conditions, and justify it per `agentic-qa-core/references/test-design-doctrine.md`. It is created at fix-verification time (Phase 2) with `[TMS_TOOL] case write` action `create` and the coverage edge = the Bug id (the `tests` edge; bugs are coverable), executed in the retest, and its run recorded PASSED/FAILED in the `ReTest` comment (Phase 3).

**With no Test Case created in-sprint**: the bug is the implicit immediate retest case. Reproduction steps are the test steps; Expected vs Actual are the pass/fail criteria. **Regression follow-up (golden rule)**: if the bug is regression-worthy, Stage 4 (`test-documentation` bug-driven decision) ensures a persistent Test covers it: reuse the existing failed Test Case (or the in-sprint repro Test Case) or create one. Not every bug qualifies (a one-time typo in a stable area is treated like a failed test).

#### Step 1.6 — Discover test data

Use `[DB_TOOL]` on `{{DB_MCP}}` or `[API_TOOL]` to find the test data needed to reproduce and verify the bug. Document the entities, IDs, owners and the user role needed.

#### Step 1.7 — Fill Bug Analysis in the ATP

Bug Analysis is your execution guide. Write it before touching the browser:

```
BUG ANALYSIS - {BUG_ID}
Date: {today}

BUG SUMMARY
  Was: {what was broken}
  Fix: {what the fix should do}
  Module: {affected module}

TEST DATA
  Environment: {Staging / localhost}
  Entity: {name} (ID: {id})
  Related data: {context}
  User: {role needed to reproduce}
  URL: {direct link to affected page}

VERIFICATION STRATEGY
  1. Navigate to: {affected area}
  2. Setup: {preconditions}
  3. Reproduce: {original bug steps}
  4. Verify fix: {what to observe}
  5. Regression: {related areas to check}

RISK ASSESSMENT
  Priority: {from ticket}
  If regresses: {user impact}
```

When the reproduction steps are missing or the bug reproduces only some of the time, call the Skill tool with "diagnosing-bugs" to pin down the triggering condition (not to fix it, and with no instrumentation of product code). Not installed: narrow the repro inline (smallest data, one variable at a time) and say so. A bug still without a repro goes back to the reporter.

#### Step 1.8 — Load Playwright CLI skill

```
Use skill: playwright-cli
```

#### Step 1.9 — Verify traceability

Confirm the ATP and ATR comments are on the Bug (`[ISSUE_TRACKER_TOOL]` `list_comments`). Missing-TCs "gaps" are expected at this point: the repro Test Case only arrives at fix-verification time in Phase 2, and with none created the bug stays the implicit TC.

### Phase 2: Execution

The detailed smoke / evidence-config / regression-check playbook lives in `references/exploration-patterns.md`. Bug-specific flow:

1. Configure evidence: do not repoint the shared `.playwright/cli.config.json` `outputDir` (`agentic-qa-core/references/evidence-conventions.md` §1 Bucket A + §5). Pass the full destination path in `--filename` on every capture, resolving to `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-{brief-title}/evidence`. `outputDir` does not apply to `.png` screenshots anyway, so the full path is required regardless. Open a named session for the work item (`-s=<ID>`) and `state-load` the role the repro needs (`agentic-qa-core/references/browser-sessions.md` §4).
2. Verify the fix: navigate to the affected area, reproduce the original scenario, observe the bug is gone, verify the expected behaviour, and screenshot the correct behaviour. Evidence naming: `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-{brief-title}/evidence/<id>-{brief-description}.png`.
2b. Create the repro Test Case now, at fix-verification time, per Step 1.5: ONE `Test Case` covering the repro scenario by default (1:N only if the scope genuinely covers distinct conditions, citing the test-design-doctrine justification), created with the coverage edge = the Bug id (the `tests` edge) and assignee self. With none created in-sprint, skip (defers to Stage 4).
3. Quick regression check: adjacent features still work, similar scenarios still work, edge cases (empty / null / max) are still handled. If a regression is found, document it and file a new bug.

### Phase 3: Reporting

Templates (ATR body, QA comment Template C PASSED / Template D FAILED, evidence-attachment rules) live in `references/reporting-templates.md`. Bug-specific flow:

1. Automation opportunity assessment: rate 0-2 each for Reproducibility, Stability, Risk, Frequency, Complexity. Totals: 8-10 HIGH / 5-7 MEDIUM / 0-4 LOW. Record the suggested test type (E2E / API / DB) and effort (Low / Medium / High). The `test-documentation` skill uses this for the formal ROI decision.
2. Update ATR: if none exists, add the retest record `ReTest: {BUG_ID}: {summary}` as a structured comment on the Bug (a `[ISSUE_TRACKER_TOOL]` comment write, `format: Markdown`; always with the `Test Environment` line from `active_env`; the Bug it files or the repro Test Case carries `assignee` = self, `agentic-qa-core/references/artifact-lifecycle.md` §2). Fill it with the work item, environment, result (PASSED/FAILED), step-by-step verification, regression check and automation assessment. When a repro Test Case exists, record its run on it as a `## Test Result: PASSED | FAILED` comment too: the MCP cannot create a Test Run or record a Test Result, so the comments are the record. A comment has no state, so "mark complete" means the comment is final and the Bug's state change below follows.
3. Work item state + comment: PASSED adds the verification summary via Template C and moves the Bug with the `retest_passed` moment (`ready_for_qa` -> `closed`). FAILED adds the failure details via Template D, leaves the bug at `ready_for_qa` and tags the developer; if the bug was already `closed` (regression caught after sign-off), use the `back` moment (`closed` -> `ready_for_qa`) or `re_open` (any -> `open`) per project policy. Each moment is a live `the lifecycle state` read with `[ISSUE_TRACKER_TOOL]` `get_type` (`artifact-lifecycle.md` §1.0, §4 for an unmapped state). Prepare the comment before changing the state, every time.
4. Evidence paths for the user: after posting, tell them the 1-2 most important screenshot paths to attach (the bug-showing-fix for PASSED; before/after for regressions; skip navigation screenshots).
5. Update local PBI `context.md`: Type Bug, Status VERIFIED/FAILED, Verified date, Bug Summary (Was/Now), Verification Result + evidence path, Automation Assessment (Candidate/Priority/Reason), Notes.
6. Report to user with a `Bug Verification Complete` block: bug, dev, result, verification summary table, evidence path, automation assessment, the tracker artifacts (the ATR / `ReTest` comment id), next steps (ready for prod / add to automation backlog / return to dev).

### Bug workflow quality checklist

- [ ] Reproduction steps were clear (a bug with none goes back to the reporter before testing)
- [ ] Test data discovered and documented
- [ ] ATP filled with Bug Analysis (execution guide)
- [ ] Bug fix verified working
- [ ] Regression check completed
- [ ] Evidence captured (screenshot)
- [ ] Automation opportunity assessed
- [ ] ATR documented with results
- [ ] Work item state updated
- [ ] Local PBI updated

Two habits keep a bug pass small. Plan ONE repro Test Case at fix-verification time (none when the bug is the immediate test case), and fill Bug Analysis and test-data discovery before touching the browser, so a retest reuses the data.

### Bug vs User Story: quick comparison

| Aspect | Bug | User Story |
|--------|-----|------------|
| Has ACs? | No, has Expected vs Actual | Yes, multiple ACs |
| Test planning | ATP with Bug Analysis | ATP with Test Analysis |
| Test cases | ONE repro Test Case at fix-verification (1:N only if scope justifies), or none in-sprint (bug = test case) | 1:N per AC by technique (see test-design-doctrine) |
| Documentation | ATP (Bug Analysis) + ATR | ATP + ATR + TCs (full) |
| Automation | High priority if recurring | Based on business value (Stage 4 ROI) |

Bugs are opportunities for automation. Every verified bug fix is a potential regression test, so flag it for `test-documentation`.
