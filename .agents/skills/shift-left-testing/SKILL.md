---
name: shift-left-testing
description: "Shift-left QA: refine acceptance criteria on a batch of backlog User Stories read and updated directly through the tracker MCP, before they enter a sprint. Use when shift-lefting or grooming the backlog; running pre-sprint AC refinement on listed Story ids; drafting an ATP outline for Stories not yet in a sprint. Not for in-sprint QA (sprint-testing)."
license: MIT
compatibility: [claude-code, copilot, cursor, codex, opencode, pi]
complementary_categories: [testing-e2e, issue-tracker, tms]
metadata:
  kind: workflow
  stage_owner: true

---

## Inputs

Read in order, and stop early when the batch is small enough that later inputs add no signal.

1. The business context skills `business-e2e-context`, `business-data-context` and `business-api-context`, through `bun run context:map <slug>`: journeys, entity model, CRUD matrix, auth model, endpoint groups. They anchor refined ACs in real entities, flows and API behavior. The Readiness Preflight Gate and Phase 0.3 require all three.
2. `business-domain-context`, read the same way, for what each domain term means. Not a gate: a placeholder map means no glossary yet, so say so and refine in the Story's own words.
3. The Master Test Plan: the description of the `QA Master Test Plan` Epic (`qa.qa_epics.master_test_plan_epic` in `.agents/project.yaml`), read with `[ISSUE_TRACKER_TOOL]` action `get`. It tells whether the Story falls inside an area that is already prioritized.
4. The Story's ACs and its `**Source spec:**` reference, read directly with the tracker MCP: `[ISSUE_TRACKER_TOOL]` action `get` (`id`, `expand: relations`) for the title, description, `the acceptance-criteria field`, state, tags, area and iteration path, parent Epic; then action `list_comments`. Every refined AC traces back to this input.
5. Any session notes a prior `/sprint-testing` cycle left under `.session/` for the Story. Honor them.
6. The Story type's states and the Task type's states, from `[ISSUE_TRACKER_TOOL]` action `get_type`: confirm a Task work item type exists and learn its closing state before Phase 1 creates one; with none, skip the QA task steps with a warning and carry on.

---

## Forbidden invocations

Do not invoke `/sdd-*` skills from this workflow. SDD is an optional ceremony the user installs, and this skill chains none of it. To refactor KATA, fixtures, `cli/`, `scripts/` or the `api/schemas/` pipeline, leave this skill and invoke `/framework-development`. The boundary is mechanical: `scripts/lint-skills.ts` rejects any `/sdd-` mention outside this section (`.agents/skills/agentic-qa-core/references/skill-composition-strategy.md` §4 governs users who install SDD by hand).

# Shift-left testing: pre-sprint AC refinement on a backlog batch

> **The tracker is a selection, never a name.** This skill reads `.agents/project.yaml` (`issue_tracker: jira | azure-devops | none`, `TMS_PROVIDER: xray | jira | azure-devops | none`) and loads the reference folder of the provider it selected: `../agentic-qa-core/references/<provider>/` for the tool surface, the traceability edges, the lifecycle and the fields, and `../test-documentation/references/<provider>/` for the artifact-authoring view. Every step below that needs a concrete API says "mechanics: `references/<provider>/…`": that is where the provider's tool name, field name, state name and link type live, and nowhere else. The doctrine in this file is provider-neutral, and the same words are true on both providers.

Run the pre-sprint shift-left loop on a set of backlog Stories so defects are prevented in the requirements instead of detected after implementation. Three phases, always in this order: Phase 1 Selection, Phase 2 Refinement, Phase 3 Handoff. When a Story later reaches `Ready For QA`, `/sprint-testing` takes over.

The skill is batch-by-design. One session refines N Stories so the PO and the Dev lead can run a single grooming pass with the team. There is no single-issue mode: for one urgent refinement, pass a list of length 1 and the cadence stays the same.

---

## How it differs from `/sprint-testing`

| Aspect | `/sprint-testing` | `/shift-left-testing` |
|-----|-------------------|----------------------|
| Cadence | In-sprint, ticket by ticket | Pre-sprint, batch grooming of N Stories |
| Entry | The Story is in the sprint and ready for QA (per the team's board) | The Story is still in the backlog or planned for a later sprint |
| Exit | QA approved after full execution | Refined: ATP comment, AI Effort tag and `shift-left-reviewed` tag written; the Story's `the lifecycle state` is left to the PO and Dev |
| Audience | Dev and tester | PO / BA and tester (Dev lead optional) |
| Output | ATP, ATR, bugs, evidence | Refined ACs, risk map, pre-sprint ATP as a comment on the Story (outlines only), AI Effort, QA task, batch report |
| Execution | Smoke plus UI / API / DB exploration | None: the feature does not exist yet |
| Code reads | Deep and targeted | Light (feasibility only) |
| TC creation | Yes, per `testing.tc_creation_stage` (`/sprint-testing` §"Which stage creates the TCs") | No: `/sprint-testing` or Stage 4 (`test-documentation`) creates them |
| Sprint-testing later | Full pipeline | Validation only when the ATP comment this skill published is present on the Story; tags alone never open it (`sprint-testing/references/acceptance-test-planning.md` §0.0) |

The reuse is deliberate. Most of the refinement logic already lives in `sprint-testing/references/acceptance-test-planning.md` Phases 1-3, and Phase 2 below cites it instead of copying it.

---

## Dependencies

Requires `agentic-qa-core`. Loads on demand:

- `agentic-qa-core/references/<provider>/integration.md`: the tracker MCP tool map, ids and comment shapes. Read before the first MCP call.
- `agentic-qa-core/references/test-design-doctrine.md`: before refining ACs or sizing outline coverage. A refinement that misses risk beyond the AC and 1:N coverage is incomplete.
- `agentic-qa-core/references/defect-management-doctrine.md`: for the QA-owner hook (Part 2). This skill is the earliest QA pickup of a backlog Story, so the `[QA] Shift-Left Review` task is assigned to the authenticated session user, read before writing, and an existing owner is overwritten only on an explicit, justified handover. No Bug, Defect or Improvement is filed here.
- `briefing-template.md`, `dispatch-patterns.md`, `orchestration-doctrine.md`, `session-management.md`, `preflight-gate.md` (all under `agentic-qa-core/references/`): cited where used.
- User-level skills, called with the Skill tool where a step says so: `grilling`, `domain-modeling`, `to-questionnaire`.
- When one of these is not installed (a person may have declined it), do that step inline from what this file says, note `<skill> not installed` in the batch report, and continue. Never block on it.

## Compact Rules

Test-design doctrine, binding (canon: `agentic-qa-core/references/test-design-doctrine.md`):

- ACs are the floor. Push past the happy path and surface the boundaries, exceptions, states and anomalies the Story is silent on.
- 1:N is the default: a non-trivial AC implies several outlines (valid partition, each distinct invalid input, boundaries, states). One outline for an AC needs a written "trivially atomic" justification.
- Tag each gap to a technique: ranges to BVA, status or lifecycle fields to State-Transition, two or more interacting conditions to Decision Table, three or more combinable factors to Pairwise.
- A refined AC (Given/When/Then) is the business assertion; the outline (`Should <behavior> <condition>`) is its exploration. Keep them distinct.

Shift-left rules:

- Call the tracker MCP tools directly to query and update the Stories: `[ISSUE_TRACKER_TOOL] query` (`wiql`) and `[ISSUE_TRACKER_TOOL]` (`get`, `get_batch`, `list_comments`) to read; `[ISSUE_TRACKER_TOOL] update` (`update`, `add_child`) and a `[ISSUE_TRACKER_TOOL]` comment write (`add`) to write. There is no CLI, no sync script and no local mirror.
- Stories only (`User Story` work items), still in the backlog or planned for a later sprint. Bugs are reactive and have no upstream ACs.
- The output is refined ACs, gap and ambiguity questions, the pre-sprint ATP as a `## Acceptance Test Plan (ATP)` comment on the Story (outline names and a coverage estimate; no test code, no execution, no Test Case, no Test Suite: `/sprint-testing` Stage 1 creates them), the closed `[QA] Shift-Left Review` task and the batch report.
- Each accepted Story gets a `[QA] Shift-Left Review` child Task: find or create it in Phase 1 with assignee = self (`[ISSUE_TRACKER_TOOL] update` action `add_child`, `parentId` = the Story, `workItemType: Task`), close it in Phase 3 by updating `the lifecycle state` to the Task type's closing state (read with `get_type`). Long annotations go on the task to keep the Story clean. No Task type means skip with a warning, never block.
- Phase 2 is the heart of the skill: edge cases, ambiguities and gaps the Story leaves out. They reach PO and Dev as questions and as derived outlines.
- On first QA pickup the QA task is assigned to the authenticated session user, read before writing, never overwriting an existing owner (`defect-management-doctrine.md` Part 2).
- On completion add the tag `shift-left-reviewed` (and the dated `shift-left-<YYYY-MM-DD>` tag). The Story's `the lifecycle state` is not changed by this skill: the PO and Dev move it.
- AI Effort is binding: in Phase 3 set it (Low / Medium / High, as the tag `ai-effort-low|medium|high`, or the process's own field when `get_type` shows one) on every refined Story with `references/ai-effort-checklist.md`. It sizes the whole item in an agentic workflow, implementing and verifying it, never a time or token forecast. `High` only warns: the handoff comment says the Story may need splitting. A PO may split and re-refine; the agent never splits or creates Stories. Whoever resolves a split may add one optional tag (`split-accepted`, `split-edited`, `split-rejected`). With no way to record the tag, write a structured `## AI Effort` comment, never block. Development and quality token usage are written later by dev and QA, never here.
- Each interview step has a path for runs with nobody at the keyboard (`## With nobody at the keyboard`): record the questions and continue.

**Read full SKILL.md when**: running the batch grooming pipeline, writing the per-Story `shift-left-refinement.md`, or handling the PO/Dev handoff.

---

## Subagent Dispatch Strategy

> **Orchestration & Session contracts**: this skill follows `agentic-qa-core/references/orchestration-doctrine.md` (mandatory subagent dispatch — main thread is command center) AND `agentic-qa-core/references/session-management.md` (Phase 0 resume check, plan-first persistence at `.session/<skill-slug>/<scope>/`, archive on completion). Phase 0 (resume check) and Phase 1 (plan write) are NOT optional. The orchestrator also applies the per-stage Definition-of-Done gates in `agentic-qa-core/references/stage-gates.md`: it verifies a stage's DoD (planning stages include the Test-Design Checklist) before it records the progress checkpoint and advances.

The scope is per batch: `<scope>` = `<YYYY-MM-DD>-<descriptor>` (for example `2026-05-20-payments-area`). Session state lives at `.session/shift-left-testing/<YYYY-MM-DD>-<descriptor>/{plan.md, progress.md}` (`session-management.md` §3 and §9). Each Story's `shift-left-refinement.md` stays in the session folder as a `[LOCAL]` staging buffer, disposable once Phase 3 publishes to the tracker (`references/atp-outline-template.md`). Every dispatch uses the 7-component briefing in `.agents/skills/agentic-qa-core/references/briefing-template.md`, with the pattern per phase from `.agents/skills/agentic-qa-core/references/dispatch-patterns.md`.

| Phase | Pattern | Subagent role |
|-------|---------|---------------|
| 1 Selection | Single | Pull candidates with `[ISSUE_TRACKER_TOOL] query` action `wiql`, apply the veto and risk score, return a ranked table. After the OK, find or create the QA task per accepted Story (assignee = self, left open; skip with a warning without a Task work type) |
| 2 Refinement | Sequential, one subagent per Story | Load `acceptance-test-planning.md` Phases 1-3 plus outline-only Phase 4, write `shift-left-refinement.md`, append the PO/Dev questions, return a summary block |
| 3 Handoff | Sequential, per Story | Update the Story's acceptance criteria, write the ATP comment (no Test Case, no suite), post the handoff comment, set tags, close the QA task, set AI Effort. Return the write log and trace check |
| 3 Batch report | Single | Aggregate the summaries into `.session/shift-left-testing/<batch-id>/batch-report.md` and post it to the parent epic when the Stories share one |

Phase 2 looks parallelizable but is sequential on purpose: the orchestrator presents each Story's summary before the next dispatch, which keeps the person in the loop, lets them veto a Story mid-batch and fits the team-grooming cadence.

When a subagent fails, stop and report the partial state (Stories refined, the tracker writes landed), then offer retry, skip-story or abort. No auto-fix, no auto-rollback. Mutations are recorded in the batch report so a partial session can resume. A skill that itself broke (wrong step, missing verifier, stale rule) is reported upstream per `../agentic-qa-core/references/upstream-feedback.md`: drafted and redacted locally, filed only on explicit OK, verified with `gh issue view`.

---

## Fleet seam (optional)

Refinement is sequential by default. A fleet (one persistent worker per Story, a conductor collecting reports) is available only when the user asks for it on a large batch.

- Same checkout: this skill writes only to the tracker, so a worktree per Story is pure cost.
- The conductor always writes `launch.txt` in `.session/shift-left-testing/<batch-id>/`, one self-contained line per Story, whether or not an orchestration transport exists. Launching, supervising and closing sessions belongs to `/agent-orchestration` (`[ORCHESTRATION_TOOL]`); `launch.txt` is the payload for the human-paste fallback.
- The per-Story user OK moves to the conductor: it presents each worker's summary as it lands and waits for approve or veto before that Story's Phase 3 runs. A fleet that skips this is this skill not running.
- One writer per Story: every the tracker write for a Story belongs to its worker. The batch report and epic comment stay with the conductor.
- A missing orchestration transport is never named to the user, the preflight gate or the batch report.

---

## Workflow

```
Phase 0  resume check, MCP check, context check, candidate list, plan.md
Phase 1  query (wiql), Story filter, triage, ranked table, WAIT for OK, QA task per Story
Phase 2  per Story: subagent writes shift-left-refinement.md, summary, interview, WAIT for OK
Phase 3  per Story: acceptance criteria, ATP comment, handoff comment, tags, AI Effort,
         QA task closed, light verifier; then batch report, epic comment, archive
```

Afterwards, outside this skill: `/sprint-testing` short-circuits Phases 1-3 only on fresh `shift-left-*` tags and the ATP comment this skill published (`acceptance-test-planning.md` §0.0, fail-closed). Its Stage 1 creates the Story's ATS suite and Test Cases (`ATS: {US_ID}: {story title}`) from that comment, as in-sprint work.

---

## Readiness Preflight Gate (runs before Phase 0)

Full doctrine: `agentic-qa-core/references/preflight-gate.md`. The gate runs before the resume check. Treat anything the user already stated (Story ids, "groom the backlog") as provided and ask only about real gaps. Probe, don't assume: surface gaps and REDs as one `AskUserQuestion` checklist, self-fix with approval and an explanation, and stop on a blocking RED. This skill executes nothing live, so the gate is a light tooling and context check; the generic baseline is in the reference §3.1. Below is this skill's delta.

| Capability | Need | Why here |
|---|---|---|
| the tracker MCP (`[ISSUE_TRACKER_TOOL]`) | Required | All output lands on the tracker. Evidence: `core_list_projects` answers and `[ISSUE_TRACKER_TOOL]` `get` reads a Story. Sign-in is the MCP server's own (interactive browser, or `az login` in CI); a failure is the Critical Rule #10 stop naming `AZURE_DEVOPS_ORG`, `the project` and `AZURE_DEVOPS_AUTH`. |
| Test Plan / Test Cases (`[TMS_TOOL]`) | Not needed | No suites or Test Cases are created pre-sprint. |
| Business context maps and MTP | Required | `business-data-context`, `business-api-context` and `business-e2e-context` each exist with a generated map (`bun run context:map <slug> --list` prints sections, no placeholder notice), plus the Master Test Plan content. A missing skill needs `bun sync`; a placeholder map needs the matching `project-context` mode; a missing MTP is written by `project-context` mode `test-plan` if the project has none. |
| Candidate Story list | Required | Explicit work item ids or a backlog WIQL, with the size confirmed before Phase 1. |

Env reachability, test-user creds, DBHub, OpenAPI / API token, Playwright and `resend` are N/A because shift-left never runs against a live system. When every required row is green, continue to Phase 0.

---

## Phase 0 (session resume check and init)

0.0 Resume check (`agentic-qa-core/references/session-management.md` §4). Compute `<batch-id>` = `<YYYY-MM-DD>-<descriptor>` and look for `.session/shift-left-testing/<batch-id>/progress.md`. If it exists, read `plan.md` and the tail of `progress.md`, surface the last completed phase, the next one and any blocking notes, and resume, saying in the report that earlier state was found. Restart (only when the person says so) first archives the directory to `.session/.archive/<YYYY-MM-DD>-shift-left-testing-<batch-id>-aborted/`. Abort (same condition) stops.

0.1 Resolve the tracker setup the same way `sprint-testing` does at session start: the MCP answers (`core_list_projects`), `the project` is among the projects, and `testing.tc_creation_stage` is read from `.agents/project.yaml`. Persist both under `## Inputs` in `.session/shift-left-testing/<batch-id>/plan.md`, the canonical record (`session-management.md` §6).

0.2 Load `agentic-qa-core/references/<provider>/integration.md` before any call below: it carries the tool names, `action` values and comment shapes this skill leaves out. Every read and write goes through the MCP tools; Story detail reads use `[ISSUE_TRACKER_TOOL]` `get` and `list_comments`. This skill creates no Test Cases or suites: the pre-sprint ATP is a `## Acceptance Test Plan (ATP)` comment on the Story, and `/sprint-testing` Stage 1 creates the ATS suite and Test Cases once the Story enters the sprint.

0.3 Verify the project-wide context. A file check is not enough, because a placeholder map passes it and carries nothing:
   - `bun run context:map business-data-context --list`
   - `bun run context:map business-e2e-context --list`
   - `bun run context:map business-api-context --list`
   - the Master Test Plan Epic description, read through the MCP (`[ISSUE_TRACKER_TOOL]` action `get`)

   A placeholder notice, a missing skill or a missing plan means stop and hand off to `project-discovery` (or the matching `project-context` modes `data`, `e2e`, `api`, `test-plan`). Without business context the PO/Dev questions are low value and the batch report bloats.

0.4 Resolve the candidate list, either way:
   - Explicit ids (`12301,12302,12303` or any list of Story work item ids): use verbatim, no query.
   - Backlog WIQL when the user says "groom the backlog" with no ids: `[ISSUE_TRACKER_TOOL] query` action `wiql`, for example `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = 'User Story' AND [the lifecycle state] = 'New' ORDER BY [Microsoft.VSTS.Common.Priority] ASC, [System.CreatedDate] DESC` (read the real state names with `get_type`), plus a `[the iteration field]` clause for "next sprint candidates". Hand the ids to `[ISSUE_TRACKER_TOOL]` action `get_batch`.

   Confirm the size with the user before Phase 1. Split a batch larger than 12 Stories into sessions with distinct `<descriptor>` values: past that, attention collapses and the batch report loses signal.

0.5 Create the session folder and write `plan.md`:

   ```
   .session/shift-left-testing/<YYYY-MM-DD>-<descriptor>/
     plan.md                # session-management.md §6 schema: Goal, Inputs (the tracker setup +
                            #   candidate list), Approach, Phase breakdown, Risks,
                            #   Verification checklist, Cross-references
     progress.md            # append-only, one entry per phase (§7 schema)
     candidates.md          # Phase 1 output
     batch-report.md        # Phase 3 output
     # Per-Story refinement files live in this session folder:
     #   stories/<STORY_ID>/shift-left-refinement.md
   ```

   The `<descriptor>` is kebab-case (`morning`, `payments-area`) so two sessions on one day stay independent. Append the first entry to `progress.md`: `## Phase 0 — Session Init — <ISO-8601 UTC>` with `status: completed` and `next: Phase 1 — Selection`. Later phases use the same shape (`session-management.md` §7).

---

## Phase 1: Selection

Phase 1 decides which Stories enter the refinement loop and how deep.

1. Read each candidate with `[ISSUE_TRACKER_TOOL]` action `get_batch` (`ids` from the `wiql` result or the explicit list; `fields` title, description, acceptance criteria, priority, type, state, tags, iteration path, parent) and `list_comments` per Story. Query a candidate list with `[ISSUE_TRACKER_TOOL] query` action `wiql`.
2. Type filter, hard: reject anything that is not a Story, and show the rejected list with a one-line reason each.
3. Tag filter: a Story tagged `shift-left-reviewed` and a dated tag `shift-left-{YYYY-MM-DD}` under 30 days old counts as already refined. List it apart under "Already Shift-Left Reviewed (skip or refresh?)" and let the user decide per Story. Freshness comes from the dated tag, not the work item's changed date, which any comment or rank change resets (`references/backlog-selection.md` §Step 2).
4. Triage each accepted candidate with the veto and risk score (rubric in `references/backlog-selection.md`):
   - Veto, skip: pure CSS, docs, static copy or tech-debt with no behavior change. Log the reason.
   - Require full: money, data integrity, auth, external integration, state machine or calculation forces refinement whatever the score.
   - Score 0-3 low: skip, the PO and Dev can write the ACs directly. 4-7 medium: full refinement. 8 and above high: full refinement plus an extended ambiguity and edge-case scan.
5. Present the ranked table (`references/backlog-selection.md` §Output format) and wait for the user's OK before Phase 2, the same pattern as sprint-testing's Story Explanation gate.
6. After the OK, find or create the `[QA] Shift-Left Review` child Task under each accepted Story with the assignee = the authenticated session user (`agentic-qa-core/references/artifact-lifecycle.md` §2: an unassigned QA artifact is a blocker waiting to happen). Find an existing one first: `[ISSUE_TRACKER_TOOL]` action `get` on the Story with `expand: relations`, then match its child Tasks by exact title. Create a missing one with `[ISSUE_TRACKER_TOOL] update` action `add_child` (`parentId` = the Story id, `workItemType: Task`, `fields` title and assignee, area and iteration path inherited from the Story). If the project has no Task type or disallows children, log a warning in `progress.md` and the batch report and skip. Re-open a task already closed (a refresh run) by setting its `the lifecycle state` back to the open state of the Task type. The task shows QA's pre-sprint work on the board and later receives the long annotations.
7. Front-load the PO's questions (optional: a person is at the keyboard and the PO is someone else). The Story reads often show gaps that need no code reading, such as an AC with no failure path, an undefined term or a number with no unit. Collect and dedupe them across the accepted Stories, then call the Skill tool with "to-questionnaire" to make one questionnaire for the PO. Interview the person only about the send, as that skill says (who receives it, what comes back). Write the file into `.session/shift-left-testing/<batch-id>/` and give the person its path. Sent before Phase 2, the answers can arrive while the batch is refined; questions that surface later join the Phase 3 handoff. With nobody at the keyboard, see `## With nobody at the keyboard`.

Persist the final accepted list in the Phase 1 entry of `progress.md` so a resume reads the same decision. After the OK append `## Phase 1 — Selection — <ts>` with `status: completed`, the accepted Story ids, `artifacts_touched: [candidates.md, progress.md]` and `next: Phase 2 — Refinement`.

---

## Phase 2: Refinement (per Story)

Dispatch one Refinement subagent per accepted Story. It loads the in-skill reference and applies the shift-left delta.

The reuse contract: the subagent reads `.agents/skills/sprint-testing/references/acceptance-test-planning.md` §Phases 1-3 plus Phase 4 (outline names only). The delta for shift-left mode:

| acceptance-test-planning.md phase | Shift-left adaptation |
|-----------------------------------|----------------------|
| Phase 0, Triage | Done in this skill's Phase 1. Skip. |
| Phase 1, Critical Analysis | Run as is. Light code exploration only (feasibility, not reproduction). |
| Phase 2, Story Quality Analysis | Run as is. This is the heart of shift-left: ambiguities, gaps, edge cases the Story leaves out, testability. |
| Phase 3, Refined ACs | Run as is: Given/When/Then with specific data. Mark inferred scenarios **NEEDS PO/DEV CONFIRMATION**. |
| Phase 4, Test Design (outlines) | Outline names only. No parametrization tables and no per-outline test-data JSON. The coverage estimate (Positive / Negative / Boundary / Integration counts) stays, because it feeds the AI Effort call and any later split decision. |
| Phase 5, Edge case and test-data summary | Edge-case names and criticality only. No data-generation strategy and no Faker recipes, because the feature does not exist yet. |
| Phase 6, Traceability and ticket updates | Owned by Phase 3 of this skill. The Refinement subagent only writes the local file; the Handoff subagent does the tracker mutations. |
| Phase 7, Final QA Feedback Report | The per-Story summary returned to the orchestrator, aggregated into the batch report in Phase 3. |
| Phase 8, Commit | Skipped. the tracker is canonical: no git branch, no commit. |

The staging file is `.session/shift-left-testing/<batch-id>/stories/<STORY_ID>/shift-left-refinement.md`. Author it locally; there is no tracker mirror, so nothing here is a read-only cache.

It is a buffer, not a deliverable. Phase 3 publishes its full body as the `## Acceptance Test Plan (ATP)` comment on the Story, after which the tracker holds the canonical copy. The session folder is gitignored, so the file exists only on the machine that ran the batch. Two consequences:

- Nothing downstream may depend on the staging file being on disk. `/sprint-testing` Stage 1 short-circuits off the ATP comment it reads from the Story (`[ISSUE_TRACKER_TOOL]` `list_comments`); otherwise the short-circuit silently degrades to a full re-run on any other machine.
- There is one ATP per Story: authored early as a comment on the Story, then refined by `/sprint-testing` Stage 1 into the executable superset when it creates the ATS suite and Test Cases. No `(Shift-Left DRAFT)` variant, no second plan to reconcile.

Folder bootstrap: the refinement subagent creates the Story's session subfolder. Story content (description, acceptance criteria, parent epic, comments) is read through the MCP (`[ISSUE_TRACKER_TOOL]` `get`, `list_comments`) and copied into the refinement file only as quoted source. Hand-authored files are `shift-left-refinement.md` and `context.md` (local session notes), as in `sprint-testing/references/session-entry-points.md` §Step 7. No `evidence/` subfolder: there is nothing to capture yet.

### The summary, the interview and the OK

After the subagent returns, the orchestrator presents the per-Story summary (it replaces sprint-testing's Story Explanation step). The user's OK or veto comes before the next dispatch.

When the summary has genuine open questions (gaps, ambiguities, ACs marked NEEDS PO/DEV CONFIRMATION) and a person is at the keyboard, interview them:

1. Call the Skill tool with "grilling" and give it this Story's open questions. It asks in numbered rounds, each question with a recommended answer. An AC the Story already answers is not asked (gotcha 13), and a clean Story has no interview. Ask each round through the harness question tool (`agentic-qa-core/references/decision-elicitation-doctrine.md` §7), with grilling's recommended answer as the first option. Prose rounds are that doctrine's fallback only.
2. Fold each settled answer into the refined ACs and the open-questions list by sending the answers to a refinement subagent that updates `shift-left-refinement.md`. Remove the NEEDS PO/DEV CONFIRMATION marker only for an answer from someone who owns it (the PO or BA for behavior, the Dev for feasibility). An answer from the QA alone keeps the marker, so the PO still sees it at sprint planning.
3. When an answer settles a domain term the glossary lacks or contradicts, call the Skill tool with "domain-modeling" for that term. Here the glossary is the `business-domain-context` map, which accepts edits as proposals: load that skill and follow its `references/refresh.md`, a one-section edit with `evidence`, `before` and `after`, applied only on approval. A new term is a new `term-<slug>` section proposed the same way. Show the proposal in the interview and apply it on the person's yes. This skill never edits the map itself, and `business-domain-context` writes nowhere outside its own `references/`. Skip `domain-modeling`'s ADR offers: a Story refinement is not an architecture decision.
4. Questions the person cannot answer (they belong to the PO or Dev) stay in the list, travel to the tracker in Phase 3 and can go into the PO questionnaire of Phase 1 step 7.

Without a person, take the path in `## With nobody at the keyboard` and move on.

Checkpoint per Story: after the summary is OK'd, append `## Phase 2.<n> — Refine <STORY_ID> — <ts>` to `.session/shift-left-testing/<batch-id>/progress.md` (`session-management.md` §7) with `status: completed`, `artifacts_touched: [stories/<STORY_ID>/shift-left-refinement.md]` and `next: Phase 2.<n+1> | Phase 3`, so a mid-batch resume skips refined Stories. When the whole list is done, the summaries feed Phase 3.

---

## Phase 3: Handoff

Dispatch a Handoff subagent per refined Story, one at a time, so the user can review the tracker state after each before the next mutation.

### Per-Story handoff sequence

The pseudocode uses `[ISSUE_TRACKER_TOOL]` only, on the provider `.agents/project.yaml` selects. This skill creates no Test Cases or suites, so `[TMS_TOOL]` never fires pre-sprint. Each write is followed by a read-back (`[ISSUE_TRACKER_TOOL]` `get`, `list_comments`): a success response describes the call, not the outcome (Critical Rule #16).

```
1. Write the refined ACs to the Story's acceptance criteria field, then record the
   supporting analysis as a comment. the tracker is the source of truth.
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
       id: {STORY_ID}
       fields:
         the acceptance-criteria field: <refined ACs from Phase 2, as HTML>
     # The field is HTML (<provider>/publishing-gotchas.md Gotcha 1): write lists and tables as HTML.
     # FALLBACK (the Story type has no such field): structured comment headed
     #   "## Acceptance Criteria". Never block.
   Then add "QA Refinements (Shift-Left Analysis)" as a comment on the Story:
   Edge Cases Identified, Clarified Business Rules, Open Questions for PO / Dev.
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
       workItemId: {STORY_ID}
       format: Markdown
   Read back with [ISSUE_TRACKER_TOOL] get / list_comments to confirm the field and the comment landed.

2. Publish the ATP as a comment. One ATP per Story, authored early: no suite, no Test
   Case, no `(Shift-Left DRAFT)` title. /sprint-testing Stage 1 creates the ATS suite and
   the Test Cases from this content once the Story enters the sprint
   (`references/handoff-protocol.md` Step 2).
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
       workItemId: {STORY_ID}
       format: Markdown
       text: |
         ## Acceptance Test Plan (ATP)
         <full shift-left-refinement.md body>

2b. Set AI Effort once the refinement is complete: answer `references/ai-effort-checklist.md`
   from the refined ACs, critical analysis and coverage estimate, then record the level.
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
       id: {STORY_ID}
       fields:
         the tag or label field: <existing tags>; ai-effort-<low | medium | high>     # read, merge, write back
     # FALLBACK (tags cannot be written): structured "## AI Effort" comment. Never block.
     # High: step 3's comment ALSO carries the checklist's size note (a warning only;
     #   the agent never splits or creates Stories).

3. Handoff comment on the Story. The ATP is its own comment (step 2), so the handoff
   comment points to it and does not repeat it.
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
       workItemId: {STORY_ID}
       format: Markdown
       text: |
         ## Shift-left review complete: ready for pre-sprint review
         The ATP is the "## Acceptance Test Plan (ATP)" comment above.
         AI Effort: {low | medium | high}
         # High only: append the "### AI Effort: High (may need splitting)" note from
         #   references/ai-effort-checklist.md. A warning, never a gate.

4. Tags:
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
       id: {STORY_ID}
       fields:
         the tag or label field: <existing tags>; shift-left-reviewed; shift-left-{YYYY-MM-DD}

5. The Story's `the lifecycle state` is NOT changed. Sprint commitment and dev start belong
   to PO and Dev. A Story the team already moved past the backlog gets a warning
   and keeps its refinement; the tags and comments still land.
   The QA owner is the assignee of the `[QA] Shift-Left Review` task (step 6): read it
   before writing, set it to the authenticated session user ONLY when empty, and
   overwrite an existing QA owner only on an explicit, justified handover
   (defect-management-doctrine.md Part 2).

6. Close the tracking task (skip with a warning if Phase 1 skipped it). Long annotations
   (analysis, refinement traces) go on the TASK, keeping the Story clean.
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
       workItemId: {TASK_ID}          # "[QA] Shift-Left Review" child of {STORY_ID}
       format: Markdown
       text: <session annotations>
     [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
       id: {TASK_ID}
       fields:
         the lifecycle state: <the Task type's closing state, read with get_type>
     # A state the type does not have: artifact-lifecycle.md §4 fallback (ask, never skip silently)

7. Verify the trace: [ISSUE_TRACKER_TOOL] get {STORY_ID} and list_comments; confirm the
   acceptance criteria field is populated, the ATP comment exists with the full body,
   the handoff comment points to it, the tags are present, and the task (when created)
   is closed.

8. Run the light stage verifier (`agentic-qa-core/references/artifact-lifecycle.md` §5);
   the stage-specific lines are in `references/handoff-protocol.md` §Step 6b.
```

The Handoff subagent returns a per-Story log: `{story: ID, atp_container: <comment|skipped>, task: <closed|skipped>, tags_added: [...], trace_status: ok|warning|fail}`.

### Batch report and archive

After all Stories are handed off, dispatch one Batch Report subagent (Single pattern) to write `.session/shift-left-testing/<batch-id>/batch-report.md`. The template is in `references/handoff-protocol.md` §Batch report template. It holds:

- Session metadata: date, mode, candidate count, accepted count, rejected count.
- One line per Story: id, title, risk level, number of gaps, number of critical questions, write status.
- The top PO/Dev open questions, deduped across Stories, and the path of any questionnaire written.
- The risk distribution (LOW / MEDIUM / HIGH counts).
- Blockers: Stories that surfaced data feasibility gaps, flagged for the PO before sprint planning.
- The recommended sprint-planning order, by risk and dependency.
- Any domain terms proposed to `business-domain-context` and left unapplied.
- The pointer to the next step: "When each Story reaches ready for QA, run `/sprint-testing`. It short-circuits Phases 1-3 when it finds the ATP comment published here on the Story (the tags alone do not open it)."

When all Stories share one parent epic, also post the batch report as a comment on that epic (a `[ISSUE_TRACKER_TOOL]` comment write). Otherwise deliver it inline to the user as the closing message.

After the report lands, append the final progress entry `## Phase 3 — Handoff + Batch report — <ts>` with `status: completed` and `next: stop`. Then archive per `agentic-qa-core/references/session-management.md` §8: move `.session/shift-left-testing/<batch-id>/` to `.session/.archive/<YYYY-MM-DD>-shift-left-testing-<batch-id>/` (the two-file dir is preserved) and call `mem_session_summary` with the session template and the archive path.

---

## With nobody at the keyboard

Shift-left also runs as a fleet worker or a scheduled routine, where nobody answers a question and waiting would stall the run. Each interview step then has a documented path, and the run continues:

- Interview: call the Skill tool with "grilling" and follow its autonomous path. Write every open question, with your recommended answer, into `## Critical Questions for PO` (behaviour) or `## Technical Questions for Dev` (feasibility) of `shift-left-refinement.md` (`references/atp-outline-template.md`), keep every inferred AC marked NEEDS PO/DEV CONFIRMATION, and say in the report which answers you assumed. The questions reach the PO through Phase 3 (the QA refinements comment and the handoff comment), so the PO answers them at sprint planning.
- Glossary: do not edit the `business-domain-context` map. List each candidate term with its evidence and your recommended definition under "Proposed glossary terms" in the QA task annotations and the batch report. A supervised worker also sends them to its conductor, which decides whether to propose the edit to the person (that skill's own rule for workers).
- PO questionnaire: call the Skill tool with "to-questionnaire" and follow its autonomous path. Take the recipient (the PO named on the Story, else its reporter) and the needed facts from the open questions, state the assumption in one line under Purpose, write the file into `.session/shift-left-testing/<batch-id>/`, put its path in the batch report and keep going.

The Phase 1 table OK and the per-Story summary OK still apply. In a fleet the conductor holds them (Fleet seam). In a routine with no conductor, the delegating brief is the approval source when it names the Story list and says the handoff may write to the tracker: record that source in `plan.md` and proceed. Without such a brief, make no the tracker write (skip Phase 1 step 6 and all of Phase 3), run the rest of Phases 1 and 2, write each `shift-left-refinement.md` and the batch report, and report the batch as ready for handoff (`agentic-qa-core/references/decision-protocol.md`: the tracker writes are outward actions).

---

## Gotchas

1. Sign-in belongs to the MCP server (interactive browser or `az login`); no credential is ever typed, stored or passed by this skill.
2. Bugs, Spikes, Tasks and Tech-debt are rejected in Phase 1, and a bug retest never joins a batch: bugs belong to `/sprint-testing`. For Tech-debt with behavior changes, ask the user to convert it to a Story first.
3. The veto beats the risk score (`acceptance-test-planning.md` §Phase 0). A Story already reviewed (tag under 30 days old) is surfaced for skip or refresh, never skipped on its own.
4. Phase 2 yields outline titles and brief preconditions. Parametrization tables, per-outline test-data JSON and Faker recipes belong to `/sprint-testing` or Stage 4 (`/test-documentation`).
5. Every AC or edge case the refinement infers (not literally in the Story) carries the marker NEEDS PO/DEV CONFIRMATION, verbatim in the acceptance criteria, the QA refinements comment and the ATP comment, so the PO sees it at sprint planning.
6. No execution: no smoke, no DB query for data presence, no running app. Feasibility comes from reading code, APIs and the DB schema.
7. Never change a Story's `the lifecycle state`: sprint commitment and development start belong to PO and Dev. A Story already moved past the backlog gets a warning; the refinement still lands on the tracker.
8. Always add both tags, `shift-left-reviewed` and `shift-left-<YYYY-MM-DD>`. The dated tag tells `/sprint-testing` whether the refinement is fresh, but the short-circuit opens only on the published ATP comment (`sprint-testing/references/acceptance-test-planning.md` §0.0). A tag without the comment means a full Phases 1-3 run, and a comment without the tags breaks the cadence this skill exists to enable. `the tag or label field` is one string: read it, merge your tags, write the whole value.
9. the tracker is canonical: no git commit, no test branch. `shift-left-refinement.md` is a gitignored working artifact under `.session/`. The published `## Acceptance Test Plan (ATP)` comment is the contract `test-documentation` mode `repair-traceability` checks later.
10. Artifacts and the tracker content are English; mirror the user's language only in conversation (`AGENTS.md` §1 Rule #14).
11. The final phase is done only after the two chat blocks of `../agentic-qa-core/references/session-footer-contract.md` are printed: the consolidated screenshot list (repo-relative paths, verified on disk, bug annotations first, each path surfaced the moment it lands) and the Session Footer (skills, MCPs, CLIs used, testing levels touched, an explicit "none" for expected levels left untouched). The framing is execution. Each subagent stage report carries the five footer fields (`skills_loaded`, `mcps_used`, `clis_used`, `testing_levels_touched`, `screenshots_captured`) and the orchestrator compiles the footer once. Chat only, never a work item comment or ATR body. Lessons are proposed to `.session/<skill-slug>/<scope>/refinements.md`, never applied to a live skill (`../agentic-qa-core/references/skill-refinement-protocol.md`); the footer's `Refinements proposed:` line counts them.
12. QA task tracking is best-effort. With no Task work type, or children disallowed, warn once in the batch report and proceed.
13. PO/Dev questions exist only for a real gap, ambiguity or untestable AC (`AGENTS.md` §1 Rule #4). A clean Story exits with an empty list. A question the AC body already answers in plain text is noise: reader bandwidth is the scarcest resource in grooming, and redundant questions teach the team to skim.
14. The acceptance criteria field and the description are HTML; comments take Markdown (`format: Markdown`). Author the ATP body in Markdown locally and publish it as a comment; write the AC field as HTML and read it back to check it renders (`../agentic-qa-core/references/<provider>/publishing-gotchas.md`).
15. A Story is ready for sprint planning only with a published ATP comment. Without it Dev and PO guess the scope.
16. The pre-sprint ATP lives only in the comment. A pre-sprint Test Suite or Test Case wastes an artifact on a Story whose scope may still shrink and leaves Stage 1 a second copy to reconcile.
17. The MCP cannot create Test Runs or record Test Results; nothing in this skill produces either, and the batch report never claims it.

---

## What this skill hands to other skills

| After Phase 3 you need | Load | Reason |
|---|---|---|
| Sprint commitment and development | (manual: PO and Dev) | This skill leaves the Story's state alone. A PO may split an AI Effort `High` Story first, which is optional. |
| In-sprint manual QA at ready for QA | `/sprint-testing` | It checks fresh `shift-left-*` tags and the ATP comment on the Story (fail-closed, `acceptance-test-planning.md` §0.0), short-circuits Phases 1-3 only then, and creates the ATS suite and Test Cases from that comment. |
| Formal TCs and ROI scoring | `/test-documentation` | Stage 4 turns outlines and refined ACs into Test Case work items in the tracker Test Plans. |
| Automated test code | `/test-automation` | Stage 5. |
| Regression execution | `/regression-testing` | Stage 6. |
| Business and master test plan context | `/project-discovery`, `project-context` modes `data` / `e2e` / `api` / `test-plan` | This skill consumes them and does not create them; Phase 0.3 stops and hands off when one is missing. |
| Adversarial dual review of a high-risk refinement | `/judgment-day` | Optional, never auto-invoked. |

---

## Pseudocode tags

| Tag | Resolves to | Defined in |
|-----|-------------|------------|
| `[ISSUE_TRACKER_TOOL]` | the issue-tracker tool of the selected provider | `agentic-qa-core/references/<provider>/integration.md` |
| `[TMS_TOOL]` | the `[TMS_TOOL]*` tools of the same server (not used pre-sprint) | `agentic-qa-core/references/<provider>/integration.md` |
| `[ORCHESTRATION_TOOL]` | the multi-session orchestration CLI (fleet seam only) | `/agent-orchestration` |

Reads and writes both go through the MCP. Detailed reads (description, ACs, scope, comments, parent epic) use `[ISSUE_TRACKER_TOOL]` (`get`, `get_batch`, `list_comments`) and `[ISSUE_TRACKER_TOOL] query` (`wiql`); writes (field update, comment, tag, child task) use `[ISSUE_TRACKER_TOOL] update` and a `[ISSUE_TRACKER_TOOL]` comment write. There is no local mirror to sync.

Concrete tools (`bun`, `git`, `gh`) are used literally. Project variables resolve from `.agents/project.yaml` (env-scoped variables resolve to the active environment). The the tracker settings are the `AZURE_DEVOPS_*` variables, read by name.

---

## References

Load the narrow one for the situation.

| Reference | Read when |
|---|---|
| `references/backlog-selection.md` | Phase 0.4 and 1: candidate WIQL, veto and risk-score triage, the candidate table. |
| `references/refinement-playbook.md` | Phase 2: the refinement subagent and the shift-left deltas. |
| `references/atp-outline-template.md` | Phase 2: body skeleton for `shift-left-refinement.md`, lighter than sprint-testing's ATP body. |
| `references/refinement-questions.md` | Phase 2: PO / Dev / Design gap-spotting questions by AC archetype, a checklist for sparse Stories. |
| `references/ai-effort-checklist.md` | Phase 3: setting the AI Effort tag, the size note for High, the split tags, a worked example. |
| `references/handoff-protocol.md` | Phase 3: the tracker write sequence per Story, tag rules, batch report template, epic-comment rules. |
| `../agentic-qa-core/references/artifact-lifecycle.md` | Before any state write: lifecycle rows (§1), assignee at create (§2), unmapped-value fallback (§4), light stage verifier (§5). |
| `../agentic-qa-core/references/session-management.md` | Phase 0 and archive: resume contract, `plan.md` and `progress.md` schemas, archive policy, Engram checkpoint. This skill is a producer of `session/shift-left-testing/<batch-id>/...` topic keys. |

---

## Pre-flight checklist

- [ ] Resume check ran, the tracker setup persisted to `plan.md` §Inputs, `<provider>/integration.md` loaded, context maps verified, candidate list confirmed, `plan.md` written
- [ ] Phase 1: ranked table OK'd, QA task found or created per Story (assignee = self) or skipped with a warning; PO questionnaire written or its autonomous path taken
- [ ] Phase 2: one subagent per Story, each summary OK'd, interview run on genuine open questions (or recorded), new domain terms proposed to `business-domain-context`, `shift-left-refinement.md` written per Story
- [ ] Phase 3 per Story: acceptance criteria, ATP comment, AI Effort, handoff comment, tags, Story state untouched, no Test Case or suite, QA task closed (or skipped with a warning), trace verified, light stage verifier all YES or a stated N/A
- [ ] Batch report written and posted to the parent epic if there is one; archived; `mem_session_summary` called; no git commit
- [ ] User told to run `/sprint-testing` when each Story reaches ready for QA, and session footer plus the consolidated screenshot list printed in chat, never in a work item comment
