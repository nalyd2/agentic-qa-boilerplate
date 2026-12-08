---
name: test-documentation
description: "Document already-validated tests in the tracker the project selected (Jira or the tracker, resolved from `.agents/project.yaml`) through that tracker's tool: ROI verdicts, Test Cases, ATP and ATR. Use when documenting test cases or deciding what to automate; repairing broken Story-ATS-TC traceability (repair-traceability); running the post-promotion merged pass. Not for test code (test-automation) or running suites (regression-testing)."
license: MIT
compatibility: [claude-code, copilot, cursor, codex, opencode, pi]
complementary_categories: [tms, issue-tracker]
metadata:
  kind: workflow
  stage_owner: true
# compact_rules is consumed verbatim by scripts/build-skill-registry.ts (frontmatter first,
# no truncation). It is the registry digest of the body's Compact Rules and Phase 3 rules.
compact_rules: |
  - Read the provider from `.agents/project.yaml` (`issue_tracker`, `TMS_PROVIDER`) and call that tracker's tool through the resolution tags: read the Story through `[ISSUE_TRACKER_TOOL]`, create and update Test Cases and their container through `[TMS_TOOL]`, link through `[ISSUE_TRACKER_TOOL]`. No REST script and no local mirror. Mechanics: `agentic-qa-core/references/<provider>/integration.md` and `references/<provider>/field-mapping.md` (the provider the project selected).
  - An AC-to-TC map is the floor: at least one TC per AC is a minimum, never a target. Coverage is AC conformance plus risk beyond the AC, so the set includes the boundary, negative, state and anomaly cases the AC is silent on. Canon: `agentic-qa-core/references/test-design-doctrine.md`.
  - 1:N applies to derivation, not to the regression repository. Only regression-worthy scenarios (Candidate or Manual) are persisted; most are Deferred. When Stage 1 already made the sprint Test Cases, Stage 4 promotes the regression-worthy ones into the RTP suite and enriches them; otherwise Stage 4 creates Test Cases for those only (Deferred is report-only). Document because it will be re-run, never to hit a count.
  - Techniques by trigger: EP always; BVA for a range, limit, length or date window; State-Transition for stateful entities; Decision Table when 2+ conditions interact; Pairwise when 3+ factors combine.
  - Parametrize: same-behavior data variants are ONE Test (`Scenario Outline` + `Examples` rows) per partition. Split only when action, outcome, status or state differs. Canon: doctrine §"Part 2.5".
  - Cross-cutting characteristics (XSS, perf, a11y) deferred to app-level suites are an explicit handoff: name the receiving suite or file the gap.
  - Document already-validated behavior only (discovery-driven: `oracle: confirmed`). Exploration belongs to `/sprint-testing` and `/exploratory-testing`.
  - TC identity is Precondition + Action + verifiable outcome. Naming: `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` where `{US_ID}` is the Story's id in the provider's own id shape; `Validate <feature>` is reserved for the grouping layer. Reject `"Login test"`, `"Login - error"`, `"TC1: Test form"`.
  - ROI gives each TC one verdict: Candidate (feeds test-automation), Manual, Deferred. Prioritize by risk.
  - No ROI verdict while a scenario is `oracle: observed`: it needs a person's answer to "is this intended?" first (decision-protocol kind 1). Canon: `agentic-qa-core/references/discovery-driven-doctrine.md` §4.
  - A Candidate or Manual verdict is fired only after a person signs it (a batch through the `mkd` deck, one verdict through the question tool). The ROI comment then carries `Verdict signed: <who>, <where>, <when>` with a checkable `<where>`, the line the TC source gate of `/test-automation` reads. Only an attended session writes it; a subagent, worker or routine lists verdicts as pending. Format: `references/tms-conventions.md` §9.
  - Discovery intake (`references/discovery-intake.md`): a COVERED candidate is dropped with a line, a WEAK one becomes a strengthen proposal for the existing test (never a new Test), a NEW one runs the full pipeline anchored to its coverage Tech Story. The >50% alarm is computed per chunk.
  - `PASSED` or `FAILED` only from a run observed in the environment the TC's precondition names, else `NOT RUN` with its reason (doctrine §5), written `BLOCKED` or `DEFERRED (execution)` only after the unblock preflight (`sprint-testing/references/preflight-gate.md`). `Automated` only once the spec is on the production branch, through mode `post-promotion` (doctrine §6).
  - Results, stated wherever results are discussed, in the words of the selected provider (`agentic-qa-core/references/<provider>/test-management.md` §5): where the tool cannot create Test Runs, a result is a recorded entry on the Test Case plus optional evidence, and native Test Runs come from the CI pipeline's publish; where it can, the results import writes them.
  - Cardinality: US to TC is 1:N; AC to TC is N:1 or N:M.
  - Mode from `$ARGUMENTS`: a first token matching a mode in Mode routing (`repair-traceability`, `post-promotion`, `document`) is the mode and the rest is forwarded. Otherwise `document` for plain documentation work; ask when it could be either.
  - Bug-driven (golden rule): a regression-worthy bug must end with a Test. Reuse the existing failed Test Case if the bug came from one, else create one. A non-qualifying bug is treated like a failed test: Deferred, no new Test.
  - The ATS is mandatory per Story (`ATS: {US_ID}: {story title}`, even with one TC): the Story's coverage container holding all its TCs. The ATP and ATR are first-class artifacts homed on the Story; whether that home is a comment or a plan/execution item is the provider's decision (`agentic-qa-core/references/<provider>/test-management.md` §1).
  - Create the ATS first: find or create it before the first TC (module-driven pre-creates it because parallel TC sharding needs the target). Add each TC to the ATS, then derive the ATP matrix and the ATR from the ATS membership.
  - Coverage truth: each TC is linked to its Story by the direct coverage edge, written at create where the provider allows it, and verified by reading the relations back. Container membership organises execution and covers nothing. A TC with no coverage edge is an orphan.
  - Membership: TC in the ATS is the container's membership operation, never part of the TC title. Promotion into the RTP is the same operation on the RTP container (canon: `../agentic-qa-core/references/traceability-linking.md` §9; the provider call is `../agentic-qa-core/references/<provider>/traceability.md` §4).
---

## Forbidden invocations

Never invoke `/sdd-*` skills from this workflow: SDD is an optional ceremony users install themselves, and this skill is self-contained. To change KATA, fixtures, `cli/`, `scripts/` or the `api/schemas/` pipeline, leave this skill and use `/framework-development` (it runs Plan, Code, Verify, Archive on its own). `scripts/lint-skills.ts` rejects any `/sdd-` mention outside this section; `.agents/skills/agentic-qa-core/references/skill-composition-strategy.md` §4 governs users who install SDD manually.

# Test Documentation: QA Bridge

> **The tracker is a selection, never a name.** This skill reads `.agents/project.yaml` (`issue_tracker: jira | azure-devops | none`, `TMS_PROVIDER: xray | jira | azure-devops | none`) and loads the reference folder of the provider it selected: `agentic-qa-core/references/<provider>/` for the tool surface, the traceability edges, the lifecycle and the fields, and `references/<provider>/` for the artifact-authoring view. Every step below that needs a concrete API says "mechanics: `references/<provider>/…`": that is the only place the provider's tool name, field name, state name and link type are written. The doctrine in this file is provider-neutral, and the same words are true on both providers.

Formalize already-validated tests in the project's tracker with full traceability, the right priority and a clear automation verdict, in three phases: Analyze, Prioritize (ROI), Document. Prioritizing is not optional, because most scenarios should end up Deferred, not automated.

One prerequisite: the tests describe behavior that is already validated (a Story the QA team approved, a closed bug or a finished exploratory session). The TMS protects regression; it is not an exploration tool.

---

## How this skill talks to the tracker

This skill never names a provider. It reads `.agents/project.yaml` (`issue_tracker`, `TMS_PROVIDER`), then loads that provider's reference folder and calls the tracker's own tool through the resolution tags. Full tool and action map: `agentic-qa-core/references/<provider>/integration.md` §3.

| Step | Resolves to | Provider mechanics |
|---|---|---|
| Query the Story and its acceptance criteria | `[ISSUE_TRACKER_TOOL]` read, with relations and comments | `agentic-qa-core/references/<provider>/integration.md` §5 |
| Find stories by criteria | `[ISSUE_TRACKER_TOOL]` search | `agentic-qa-core/references/<provider>/integration.md` §5 |
| Find the Story's container and its TCs | `[TMS_TOOL]` read | `agentic-qa-core/references/<provider>/test-management.md` §2 |
| Create a Test Case | `[TMS_TOOL]` create (title, priority, product area, iteration or equivalent, coverage edge, steps) | `references/<provider>/field-mapping.md` §2 |
| Update a Test Case (steps) | `[TMS_TOOL]` update-steps | `references/<provider>/field-mapping.md` §2 |
| Update a Test Case (description, tags, lifecycle) | `[ISSUE_TRACKER_TOOL]` update | `references/<provider>/field-mapping.md` §3 |
| Add TCs to the ATS or the RTP | `[TMS_TOOL]` membership, or the provider's membership call | `agentic-qa-core/references/<provider>/traceability.md` §4 |
| Link a TC to its Story | `[ISSUE_TRACKER_TOOL]` link, coverage type | `agentic-qa-core/references/<provider>/traceability.md` §1-§2 |
| Record ATP, ATR, ROI and result entries | `[ISSUE_TRACKER_TOOL]` comment or update | `references/<provider>/publishing-gotchas.md` |

Results, in the selected provider's own terms (`agentic-qa-core/references/<provider>/test-management.md` §5): where the tool cannot create Test Runs, a result is a recorded entry on the Test Case with optional evidence, and native Test Runs come from the CI pipeline's publish; where it can, the results import writes them. Never claim a run the selected provider cannot create.

---

## Dependencies

Requires `agentic-qa-core`. Loads on demand:

- `agentic-qa-core/references/<provider>/integration.md`: the tool map, ids, read and write calls and the results limitation. Read before the first tracker call.
- `agentic-qa-core/references/test-design-doctrine.md`: read before deriving TCs from acceptance criteria. It governs the 1:N TC explosion, the formal-technique triggers and the floor-not-ceiling coverage model.
- `agentic-qa-core/references/defect-management-doctrine.md`: read before raising an Improvement. It governs the mandatory area-path axis (Part 3) and the Improvement bridge for under-specified ACs (Part 1). This skill files no Bugs.
- `agentic-qa-core/references/briefing-template.md`, `agentic-qa-core/references/dispatch-patterns.md`, `agentic-qa-core/references/orchestration-doctrine.md`, `agentic-qa-core/references/session-management.md`, `agentic-qa-core/references/preflight-gate.md`, `agentic-qa-core/references/traceability-linking.md`: cited inline by the sections that use them.
- `agentic-qa-core/references/<provider>/test-management.md`, `traceability.md`, `lifecycle.md`, `publishing-gotchas.md`, plus this skill's `references/<provider>/test-management.md` and `references/<provider>/field-mapping.md`: the mechanics of the provider the project selected. Resolve `<provider>` in Phase 0; nothing in this skill re-states them.

## Compact Rules

**Test-design doctrine (binding, full canon in `agentic-qa-core/references/test-design-doctrine.md`):**

- An AC-to-TC map is the floor: at least one TC per AC is a minimum, never a target. Coverage is AC conformance plus risk beyond the AC, so the set includes the boundary, negative, state and anomaly cases the AC is silent on.
- 1:N applies to derivation, not to the regression repository. Only regression-worthy scenarios (Candidate or Manual) are persisted; most are Deferred. If Stage 1 already made the sprint Test Cases, Stage 4 promotes the regression-worthy ones into the RTP suite and enriches them; otherwise Stage 4 creates Test Cases for those only (Deferred is report-only). Document because it will be re-run, never to hit a count.
- Techniques by trigger: EP always; BVA for a range, limit, length or date window; State-Transition for stateful entities; Decision Table when 2+ conditions interact; Pairwise when 3+ factors combine.
- Parametrize: same-behavior data variants are ONE Test (`Scenario Outline` + `Examples` rows) per partition. Split only when action, outcome, status or state differs. Canon: doctrine §"Part 2.5".
- Cross-cutting characteristics (XSS, perf, a11y) deferred to app-level suites are an explicit handoff: name the receiving suite or file the gap.

**Test-documentation operational rules:**

- Document already-validated behavior only (discovery-driven: `oracle: confirmed`). Exploration belongs to `/sprint-testing` per ticket and `/exploratory-testing` per module, flow or sweep.
- TC identity is Precondition + Action + verifiable outcome. Naming: `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]`; `Validate <feature>` is reserved for the grouping layer (suite name or `describe()`). Reject `"Login test"`, `"Login - error"`, `"TC1: Test form"`.
- ROI gives each TC one verdict: Candidate (feeds test-automation), Manual, Deferred. Prioritize by risk.
- No ROI verdict while a scenario is `oracle: observed`: it needs a person's answer to "is this intended?" first (decision-protocol kind 1). Canon: `agentic-qa-core/references/discovery-driven-doctrine.md` §4.
- A Candidate or Manual verdict is fired only after a person signs it (a batch through the `mkd` deck, one verdict through the question tool). The ROI comment then carries `Verdict signed: <who>, <where>, <when>` with a checkable `<where>` (the person's own comment id, or the saved mkd result or decision record path), the line the TC source gate of `/test-automation` reads. Only an attended session writes it; a subagent, worker or routine lists verdicts as pending. Format and the sign-only pass: `references/tms-conventions.md` §9.
- Discovery intake (`references/discovery-intake.md`): COVERED is dropped with a line, WEAK becomes a strengthen proposal (never a new Test), NEW runs the full pipeline anchored to its coverage Tech Story; the >50% alarm is per chunk.
- `PASSED` or `FAILED` only from a run observed in the environment the TC's precondition names, else `NOT RUN` with its reason (doctrine §5), written `BLOCKED` or `DEFERRED (execution)` only after the unblock preflight (`sprint-testing/references/preflight-gate.md`). `Automated` only once the spec is on the production branch, through mode `post-promotion` (doctrine §6).
- Cardinality: US to TC is 1:N; AC to TC is N:1 or N:M. The mode comes from `$ARGUMENTS` (Mode routing).
- Bug-driven (golden rule): a regression-worthy bug must end with a Test. Reuse the existing failed Test Case if the bug came from one, else create one. A non-qualifying bug is treated like a failed test: Deferred, no new Test.

**Read full SKILL.md when**: computing ROI, writing Gherkin, or wiring Story-ATS-TC traceability links.

---

## Mode routing

Resolve the mode before the readiness preflight and Phase -1. When the first token of `$ARGUMENTS` matches a mode below, that token is the mode and the rest goes to it unchanged (`/test-documentation repair-traceability 12345`). Without a match, plain documentation work runs the default mode, and an ambiguous request gets a question.

- `repair-traceability`: selected only by a first token `repair-traceability`, the `fix-traceability` trigger phrase, or an explicit request to repair a ticket's existing traceability. Load only `references/repair-traceability.md`. Its sequence is sealed: audit, present the plan, get explicit user approval, apply, verify. Do not start Analyze, Prioritize, Document, create unrelated test cases, or widen the ticket scope.
- `post-promotion`: selected by a first token `post-promotion`, by the hand-off `/git-flow-master` sends when a promotion lands ("run the post-promotion `merged` pass"), or by an explicit request for that pass. Load only `references/post-promotion-pass.md`. It marks as Automated the TCs whose spec is on the production branch and touches nothing else (no Analyze, no ROI, no new Test).
- `document` (default): normal TMS documentation, ROI, and Candidate, Manual and Deferred work. Continue with the workflow below.

If the user has not supplied the Story id `repair-traceability` needs, ask for it before any TMS call. A failed sign-in or an unreachable MCP server remains a hard stop under `AGENTS.md` Critical Rule #10.

> `repair-traceability` on one ticket cannot see the failure that matters most. A missing or inverted `tests` edge is invisible on its own Story (the Story looks fine, the Test view is just empty, and nothing reports it) and only shows as a pattern in aggregate. So when the mode audits a ticket, also offer the project-wide sweep before applying anything: a WIQL query over the project's Stories and Test Cases returns one repair worklist. Direction doctrine, the unlink-before-relink rule and the sweep are canon in `agentic-qa-core/references/traceability-linking.md` §4 and §10. Read them first; the plan the user approves says which links get unlinked, by id.

---

## Subagent Dispatch Strategy

> **Orchestration & Session contracts**: this skill follows `agentic-qa-core/references/orchestration-doctrine.md` (mandatory subagent dispatch — main thread is command center) AND `agentic-qa-core/references/session-management.md` (Phase 0 resume check, plan-first persistence at `.session/<skill-slug>/<scope>/`, archive on completion). Phase 0 (resume check) and Phase 1 (plan write) are NOT optional. The orchestrator also applies the per-stage **Definition-of-Done gates** in `agentic-qa-core/references/stage-gates.md`: verify a stage's DoD (planning stages include the Test-Design Checklist) BEFORE recording its progress checkpoint and advancing.

This skill is per-scope. `<scope>` is `<STORY-ID>` (ticket or bug scope, or the coverage Tech Story of a discovery-driven gap), `<module-slug>` (module scope, or a per-module discovery-driven scope) or `<YYYY-MM-DD>-adhoc` (ad-hoc scope); names are canonical in `agentic-qa-core/references/discovery-driven-doctrine.md` §2. Session state lives at `.session/test-documentation/<scope>/{plan.md, progress.md}` per `agentic-qa-core/references/session-management.md` §3 and §9. Phase -1 (session resume) runs first, then Phase 0 (TMS setup), then the pipeline.

Every dispatch follows the 7-component briefing in `.agents/skills/agentic-qa-core/references/briefing-template.md` (doctrine: `AGENTS.md` §3 "Orchestration Mode"), and the pattern per phase follows `.agents/skills/agentic-qa-core/references/dispatch-patterns.md`; the session contract is `.agents/skills/agentic-qa-core/references/session-management.md`. Phase 1 and Phase 2 stay inline because planning and decisions live in the orchestrator; bulk TC creation in Phase 3 is the only parallel hotspot.

| Phase                                                  | Pattern    | Subagent role                                                                                                                                              |
|--------------------------------------------------------|------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Phase -1: Session resume check                         | inline     | orchestrator only; reads `.session/test-documentation/<scope>/progress.md` if present, resumes per `agentic-qa-core/references/session-management.md` §4    |
| Phase 0: Resolve the TMS setup                         | inline     | orchestrator only; the probe in §Phase 0                                                                                                                    |
| Phase 1: Analyze scope                                 | Single     | inline; planning lives in the orchestrator (delegating it is an anti-pattern)                                                                               |
| Phase 2: ROI / Candidate-Manual-Deferred verdict       | Single     | inline; decisions live in the orchestrator                                                                                                                  |
| Phase 3: TMS TC creation (N > 10 TCs)                  | Parallel   | M subagents, chunks of ~5-10 TCs per agent; cap = 10 to avoid server throttling; each subagent calls the selected tracker's tool directly through `[TMS_TOOL]`     |
| Phase 3: TMS TC creation (N ≤ 10 TCs)                  | Single     | inline; dispatch overhead is not justified for small batches                                                                                                |
| Phase 3: Traceability linking (US <-> ATS <-> TCs)     | Single     | inline; it needs the aggregated state of all created entities                                                                                               |
| Phase 3: Final report / reports (`COVERAGE-MATRIX-<scope>.md`, `PRIORITIZATION-<scope>.md`) | Single | inline; synthesis lives in the orchestrator                                                                                                |

- Concurrency cap is 10 subagents for Parallel TC creation: wider fan-out risks throttling responses from the tracker. A module with more than 100 TCs gets chunks larger than 10 per subagent (the cap is on subagent count, not chunk size).
- Error protocol: on any subagent failure, stop and report the partial state (which TCs landed, which failed, with work item ids and errors), then present retry, skip and abort. Do not auto-fix or auto-rollback (see `.agents/skills/agentic-qa-core/references/orchestration-doctrine.md`). A skill that itself broke (a wrong step, a missing verifier, a stale rule) is reported upstream per `../agentic-qa-core/references/upstream-feedback.md`: drafted and redacted locally, filed only on explicit OK, verified with `gh issue view`.

---

## With nobody at the keyboard

A supervised worker sends each question below to its conductor or launcher, which holds the gate. A routine takes the delegating brief as the approval when the brief covers the decision (`agentic-qa-core/references/decision-protocol.md`). Otherwise do the reversible work (analysis, the local plan, the reports), stop before any the tracker write, and report what is waiting.

| Gate | With nobody present |
|---|---|
| Readiness preflight checklist | Self-fix only what the brief allows; a blocking RED stops the run and goes in the report. |
| Phase -1 resume, restart or abort | Resume, and say earlier state was found. Restart archives the old session and abort drops it, so each needs the brief's word. |
| Ambiguous mode, missing Story id | Stop and report; no TMS call without the id. |
| Phase 0 setup unsettled (no Test Plan, MCP unreachable) | Fail closed: no TMS write, report. |
| `repair-traceability` plan approval, project-wide sweep | Write the plan and stop; applying needs the approval. |
| ROI verdict signature, `oracle: observed` scenarios | List the verdicts as pending. |

Questions inside Phase 3 follow the same rule.

---

## Readiness Preflight Gate (MANDATORY — runs before Phase -1)

> Full doctrine: `agentic-qa-core/references/preflight-gate.md`. The gate runs before the resume check and the TMS-setup gate. Two laws: args are answers (the scope is provided, so ask only the gaps) and probe, don't assume. Surface gaps and REDs as ONE `AskUserQuestion` checklist, self-fix with approval and explanation, and stop on any blocking RED. This skill documents already-validated behavior and never executes against a live system, so its gate centers on TMS write capability. The generic baseline (env resolution, test-user creds, secret and restart handling, output contract) is in the reference §3.1; below is only this skill's capability delta.

| Capability | Need | Why here |
|---|---|---|
| Tracker access (`[ISSUE_TRACKER_TOOL]`, `[TMS_TOOL]`) | REQUIRED | TC, container and artifact creation, linking, updates. Evidence: a read call answers (the probe is the provider's, `agentic-qa-core/references/<provider>/integration.md` §2). Sign-in belongs to that integration; a failure is the Critical Rule #10 stop, naming the provider's variables. |
| Test container | REQUIRED | The project's plan or container resolves, or the provider says none is needed. Resolve before Phase 1; ask before creating one (`references/<provider>/test-management.md` §5). |
| Source repos readable | OPTIONAL | Phase 1 source-code validation reads backend and frontend code, not a running env, so no live-env or DB/API/browser probe is needed. |

Active env, test-user creds, DBHub, OpenAPI / API token, Playwright, `resend` and `kata-manifest.json` (owned by `/test-automation`) are N/A: documentation never hits a live system and writes no test code. When every REQUIRED row is GREEN, continue to Phase -1.

---

## Phase -1 — Session resume check (MANDATORY, inline)

Runs before Phase 0 (the TMS setup gate). Compute the prospective `<scope>` from the invocation: `<STORY-ID>` for ticket or bug scope (and the coverage Tech Story of a discovery-driven gap), `<module-slug>` for module scope (and a per-module discovery-driven scope), `<YYYY-MM-DD>-adhoc` for ad-hoc. Then:

1. Check `.session/test-documentation/<scope>/progress.md`.
2. If it does not exist, proceed to Phase 0 (TMS setup).
3. If it exists:
   - Read `plan.md` (chosen scope, TMS setup, TC list, ROI verdicts).
   - Read the tail of `progress.md` (last completed phase and next planned phase).
   - Report the scope, last completed phase, next phase, and any TC creation chunks that did not finish (the most common interruption point: the Phase 3 parallel bulk create, capped at 10 subagents).
   - Resume at the next planned phase and say in the report that earlier state was found. On `restart` (only when the person says so), archive to `.session/.archive/<YYYY-MM-DD>-test-documentation-<scope>-aborted/` first.

The critical resume case is a Phase 3 parallel bulk create interrupted mid-batch. `progress.md` records one entry per returned Parallel subagent, so resume reads the chunks marked `completed` and dispatches only the missing ones (see Phase 3).

---

## Phase 0 — Resolve the TMS setup (mandatory gate)

There is one TMS: the provider `.agents/project.yaml` selects (`TMS_PROVIDER`), reached through the tracker integration `issue_tracker` names. Resolve its setup **before** Phase 1. No plugin detection is needed; the provider's reference folder does the resolving.

1. Read the selection and load `agentic-qa-core/references/<provider>/` plus `references/<provider>/`. Set variables are checked by name only (`bunx varlock load --agent`).
2. Confirm the tool answers with a read call, and resolve the project's plan or container (`references/<provider>/test-management.md` §5). A plan found is cached in the session `plan.md`; a missing one is a question to the user.
3. Read the Story with its relations and comments: its Test Cases, ATP, ATR and acceptance criteria are inputs of Phase 1.
4. **Fail closed**: no answer from the tool means no tracker write. A sign-in failure is the Critical Rule #10 stop; name the provider's variables and the failure, write nothing.

### Resolve `testing.tc_creation_stage` in the same gate

`testing.tc_creation_stage` in `.agents/project.yaml` says **whether this skill creates the Candidate/Manual Test Cases or refines and promotes ones `/sprint-testing` already made**. Read it here; unset or unrecognized means `auto`. The knob's full table and rationale are in `sprint-testing/SKILL.md` §"Which stage creates the TCs", which is authoritative; this section only consumes it.

| Resolved value | Phase 3's verb for a Candidate / Manual scenario |
|---|---|
| `auto` (default) | **promote + enrich** the sprint Test Cases that exist in the Story's ATS; **create** the ones that do not |
| `sprint-testing` | **promote + enrich**; the items already exist, and creating a second one duplicates the repository |
| `test-documentation` | **create**; no sprint items exist to promote |

Whatever the verb, the title rule is identical: a created TC is titled to the form, and a promoted TC has its title re-derived and verified first (§"Title on promotion"). If the verb says promote but no sprint TC exists for a scenario (a Story tested before the knob was set, or a scenario derived only now), create it and note that in `progress.md`. Never skip the TC.

### Persist the decision

Once resolved, save the Test Plan id, the ATS suite id and the resolved `testing.tc_creation_stage` into `.session/test-documentation/<scope>/plan.md` §Inputs (the canonical session record). Treat it as sticky: do not re-resolve mid-session. If you detect drift (for example the MCP suddenly fails), stop and ask the user before re-resolving.

Reference implementations, per provider:
- Entities, objects, setup, results and CI flow: `references/<provider>/test-management.md`
- Field mapping, TC creation calls, Description template: `references/<provider>/field-mapping.md`
- Provider-neutral entity model, links, parallel creation briefing: `references/tms-architecture.md`

---

## When to use each scope

Pick the scope from the input, not the output. All scopes share the Analyze, Prioritize, Document pipeline; only the input source and the defaults differ. Names, origins and granularity are canonical in `agentic-qa-core/references/discovery-driven-doctrine.md` §2; this table is the subset this skill accepts.

| Scope | Input | Typical volume | Default labels | Notes |
|-------|-------|----------------|----------------|-------|
| **Module-driven** | A module of the system explored end to end | 20-100+ scenarios | `regression`, `e2e` or `integration` | Batch of TCs grouped in the RTP suite. Most scenarios end up Deferred. |
| **Ticket-driven** | A QA Approved user story from a sprint | 3-8 scenarios | `regression`, plus the test type | Output of a `sprint-testing` session. ATS suite and ATP/ATR comments created per US. |
| **Bug-driven** | A closed bug with a verified fix | 0-2 scenarios | `regression`, `automation-candidate` (usually) | Run the Bug-driven decision below. ROI biased up: "it failed once, it can fail again." |
| **Ad-hoc / Exploratory** | New scenarios found in exploratory testing | 1-10 scenarios | `regression` | Apply the 3 Phase-0 questions harshly; ad-hoc scenarios are often one-time validations. Gate 0 holds for every scenario that carries an oracle line. A set with no coverable creates no Test: a round whose anchor is NONE proposes the coverage Tech Story first (`agentic-qa-core/references/discovery-driven-doctrine.md` §2.1, §3), and intake runs as `discovery-driven` once it exists. |
| **Discovery-driven** | A coverage gap with no Story, anchored to a coverage Tech Story; only scenarios a person confirmed (`oracle: confirmed`) are scored | 1-10 per gap, 20-100+ per module | `regression`, plus the test type | Gate 0 below: an `oracle: observed` scenario gets no ROI verdict (`agentic-qa-core/references/discovery-driven-doctrine.md` §4). TCs use the Tech Story key as `{US_ID}` (§3 of the same file). Scored one anchor at a time (`references/discovery-intake.md` §6). |

A story ID means ticket-driven, a bug ID means bug-driven, a coverage Tech Story means discovery-driven, and a module name or a session output means module- or ad-hoc accordingly.

### Bug-driven decision: "an important bug must have a test" (golden rule)

Not every bug becomes a regression Test: a one-time typo in a stable area is treated like a failed test (the fix was verified in sprint-testing) and Deferred. Run the same analysis and prioritization as for any scenario; a regression-worthy bug must end with a Test that covers it.

```
1. Is this Bug/Defect a regression candidate?  (apply Phase-0 filter + ROI; the prior-bug rule biases up)
   NO  -> No new Test. Treat as a failed test: fix already verified in sprint-testing -> log as Deferred. Done.
   YES -> step 2.

2. Was the bug found FROM an existing, already-executed Test Case?  (a TC that ran and failed)
   YES -> REUSE that existing Test Case for the bug's retest + regression. It already lives in the ATS suite;
          ensure it is linked to the bug (`related`) and promoted into the RTP suite. Do NOT duplicate.
   NO  -> CREATE + design the corresponding Test Case for the bug's retest ([TMS_TOOL] case write create,
          the coverage edge = the Story the bug was found against), add it to that Story's ATS suite.
          Link it to the bug (`related`).
```

This overrides the sprint-testing phrase "the bug is the test case", which covers only the in-sprint retest. The retest verifies the fix now; this rule decides whether a persistent Test must exist so the bug cannot silently return.

**Scope handoff to `/test-automation`.** `Candidate` TCs flow to `/test-automation`, which plans them under the same scope names and sizes each work package (`agentic-qa-core/references/discovery-driven-doctrine.md` §2): `module-driven` is Macro, `ticket-driven` Medium, `bug-driven` Micro, `discovery-driven` Macro per module and Medium or Micro per gap. `ad-hoc / exploratory` Candidates enter under whichever fits (a module batch, or a Micro package for a single TC). `Manual` and `Deferred` verdicts are terminal and never reach automation.

After the scope is confirmed, write `.session/test-documentation/<scope>/plan.md` per `agentic-qa-core/references/session-management.md` §6. It holds:

- Goal: scope, resolved TMS setup, expected TC count.
- Inputs: the Story read through the MCP, ATP source, prior bugs.
- Approach: the per-phase dispatch table above.
- Phase breakdown: Phase 1 Analyze, Phase 2 Prioritize, Phase 3 TC creation with its chunk count, Traceability, Final report.
- Risks, and a verification checklist (all TCs created with traceability, both reports written, the Deferred list mirrored as a comment on the Story).
- Cross-references: the Test Case work item ids created, `.context/reports/COVERAGE-MATRIX-<scope>.md` and `.context/reports/PRIORITIZATION-<scope>.md` (filenames per §"Reports: fixed filenames").

Then append `## Phase -1 — Session resume check — <ts>` with `status: completed` and `next: Phase 0 — Resolve the TMS setup` to `progress.md`.

---


---

## Phase 1 — Analyze

### Inputs to gather

| Source | What to read | Why |
|--------|--------------|-----|
| User Story / Epic | Description, ACs, comments, linked issues | Scenario identification, risk signals |
| Closed bugs linked to the story | Summary, root cause, fix area | Prior-bug prioritization rule |
| Exploratory session notes | Validated scenarios, observations; from `/exploratory-testing`, its `candidate-scenarios.md` (marks and scoring rules: `references/discovery-intake.md`; only `oracle: confirmed` ones are scored) | Reuse nomenclature already used; never re-document a `COVERED` candidate |
| Coverage gap list | `.session/project-context/coverage/gap-list.json` (`project-context` mode `coverage`): behaviours by bucket, each with its coverage Tech Story; same marks and fail-closed reads (`references/discovery-intake.md`) | Discovery-driven work list in risk order; never a Test without its anchor |
| Existing ATP (if present) | Comment `## Acceptance Test Plan (ATP)` on the Story (`[ISSUE_TRACKER_TOOL]` action `list_comments`, `id` = the Story); its AC-to-TC matrix and the TCs already listed in the ATS suite (`[TMS_TOOL]` action `list_cases`) | Scenarios may already exist; do not reinvent |
| Existing ATR (if present) | Comment `## Acceptance Test Results (ATR)` on the Story, plus the latest `## Test Result:` comment of each TC and, for CI runs, `[TMS_TOOL] build-results read` | Prior run results; do not re-execute what is already recorded |
| Implementation plan / source code | Actual files, APIs, test IDs | Validate that the design matches the implementation before documenting |
| `business-domain-context` (`bun run context:map business-domain-context`; one term: `--section term-<slug>`) | Canonical entity + process names, their UI labels | Vocabulary reference for TC names, steps and preconditions. Terms must match the map (a placeholder map means no glossary: say so, do not invent terms) |

### Separate real scenarios from cross-cutting characteristics

Cross-cutting traits are validated inside every test, not as separate TCs.

| Cross-cutting (not a TC) | Validated by |
|--------------------------|--------------|
| Mobile responsive | Running each test in mobile viewport |
| XSS prevention | Using special-character test data inside tests |
| Performance | Timing assertions inside tests |
| Accessibility | A11y assertions inside UI tests |
| API contract | Response schema checks inside API tests |
| Generic "error handling" | Specific negative-path scenarios |

> Deferral is not omission (Compact Rules). Each row lands somewhere: woven into a TC's data and assertions, or owned by a named app-level suite. If no suite exists for a trait the feature genuinely exposes, file the gap (a Deferred TC or a note in the ATR).

A real scenario is a **user flow**: a clear business objective, a concrete precondition and action, and a verifiable outcome, named in the `should` form (Compact Rules).

### Source-code validation (mandatory before documenting)

The design in the ATP was written before code existed. Before creating any TC:

1. Open the implementation plan (if any) and list the files it touches.
2. Grep the actual code for `data-testid=`, route handlers, API paths and text formats.
3. Compare the ATP's assumptions against what the code does. If they diverge, correct the TC design and add a Refinement Notes section.

Common discrepancies: an API the ATP assumed exists turns out to be SSR/direct DB; UI text in the ATP ("based on N reviews") differs from reality ("(N reviews)"); hardcoded IDs in the ATP where the TMS needs a variable pattern. Skipping this is the most common cause of invalid automated tests later.

### Sprint TCs are drafts: refine them, do not inherit them

Whatever `/sprint-testing` Stage 1 left behind (Test Case work items in the Story's ATS suite, or ATP outlines in the Story comment) was written to run once, this sprint, by its author. It is an input to this phase, never its output. Refine it before it enters the regression repository:

| What Stage 1 produced | What this phase does |
|---|---|
| **Title** | Re-derive it to the canonical form (§"Title on promotion"): a regression title reads for whoever runs it in six months, not for the tester who was there |
| **Steps / Gherkin** | Raise to *repeatable* detail: no "as before", no implicit state, no step that only makes sense after the previous test. Parameterize same-behavior data variants into one `Scenario Outline` (doctrine §Part 2.5) |
| **Preconditions** | Make them explicit and buildable from a cold environment (a sprint test may have relied on data the tester happened to have) |
| **Variables** | Replace every hardcoded id / email / UUID captured during the sprint with `{variable}` + a Variables table saying how to obtain it |
| **Scope** | A sprint TC that covers two (precondition, action) pairs splits here; two that cover the same pair merge (TC identity rule below) |

A refined TC carries a short **Refinement Notes** line in its Description (the section source-code validation writes to) naming what was tightened and why, so a reviewer can tell it from an untouched sprint artifact.

With `testing.tc_creation_stage` = `auto` and no sprint Test Case in the ATS yet, the outline in the ATP plays that role, and the same table applies to it.

### TC identity rule (load-bearing)

A TC is defined by Precondition + Action. All expected results from the same (precondition, action) pair belong to the same TC, not to separate TCs.

```
Same TC:                                    Different TCs:
  Precondition: valid credentials             Precondition: valid credentials     -> TC-A
  Action:       submit login                  Precondition: locked account        -> TC-B
  Assertions:   redirect + token + welcome    Precondition: invalid credentials   -> TC-C
                (all one TC)                  (all same action, but preconditions differ)
```

Splitting one (precondition, action) into N "check panel A / B / C" TCs is an anti-pattern: one TC, multiple assertions.

### Technique-driven TC derivation (1:N, full canon: `agentic-qa-core/references/test-design-doctrine.md`)

One AC yields multiple TCs by default. Derive them by the AC's shape, and merge only within a partition (TC identity above), never across partitions, boundaries or states. Reduce an AC to one TC only with a written `trivially atomic` justification.

| Trigger in the AC | Technique | TCs produced |
|---|---|---|
| Any input (always) | **Equivalence Partitioning** | same-output inputs share one parameterized TC (Scenario Outline + Examples); different-output inputs get separate TCs |
| A range / limit / length / date-window | **Boundary Value Analysis** | TCs at `min-1·min·min+1 … max-1·max·max+1` + zero / empty / null / overflow (EP alone misses off-by-one) |
| A status / lifecycle field | **State-Transition** | one TC per valid transition + per invalid transition |
| 2+ interacting conditions | **Decision Table** | enumerate combos, collapse equivalents, one TC per surviving rule |
| 3+ combinable factors | **Pairwise** | all-pairs TC set (log the reduction) |

These are candidate scenarios, not yet TMS work items. ROI (Phase 2) decides which become persistent regression TCs and which stay Deferred (recorded in the prioritization report, **not created in the TMS**).

> **Improvement bridge (`agentic-qa-core/references/defect-management-doctrine.md` Part 1).** When a test beyond the AC exposes a gap because the AC was under-specified or absent (the system violated no defined criterion), file an **Improvement** issue per the doctrine (or delegate it to `/sprint-testing`). It is not a regression TC, and the Story's AC set stays as it is.

---


---

## Phase 2 — Prioritize (ROI)

**Gate 0 (discovery-driven only)**: the scenario is `oracle: confirmed`; otherwise it waits, unscored (`agentic-qa-core/references/discovery-driven-doctrine.md` §4).

Every scenario passes three gates in order. Failing any gate makes it Deferred.

MTP risk orders which gaps and scopes are worked first and never sets a verdict. ROI decides per scenario, and a high-risk gap can still end Deferred, explicitly (`agentic-qa-core/references/discovery-driven-doctrine.md` §7).

### Phase 0: The four filter questions

1. **Does it protect against FUTURE regressions?** If the bug was a one-time typo in a stable area, the answer is no. Defer.
2. **Are there PRIOR bugs in this area?** Yes: prioritize even with moderate ROI ("it failed once, it can fail again").
3. **Is it an APP-level concern or a FEATURE-level concern?** XSS / a11y / performance / responsive are APP-level suites, not per-feature TCs. Defer from this scope.
4. **Does a cheaper layer already cover this risk?** If a lower-cost existing test (a component/unit test, an API-level check) already exercises the same failure mode, this E2E-level TC adds cost without closing a gap. Yes, and nothing E2E-specific is left to protect: Defer.

### ROI formula (load-bearing)

```
ROI = (Frequency x Impact x Stability) / (Effort x Dependencies) / 10
```

The trailing `/ 10` is a **normalization constant, not a sixth factor**. The raw quotient over 1-5 factors spans `0.04 .. 125`, while every threshold and worked example here reads on a `0.004 .. 12.5` scale, so always divide by 10. A neutral all-3s scenario lands at `(3x3x3)/(3x3)/10 = 0.3`, which is Deferred, the intended default.

Each factor is scored 1-5 independently:

| Factor | 1 | 2 | 3 | 4 | 5 |
|--------|---|---|---|---|---|
| Frequency (how often run) | Yearly / rarely | Every release | Every sprint | Daily | Every PR / commit |
| Impact (if it fails) | Cosmetic | Minor inconvenience | Degrades UX | Blocks feature | Revenue / core business |
| Stability (of the flow) | Very volatile | Unstable | Moderate | Stable, minor changes | Unchanged for months |
| Effort (to automate) | Trivial | Low (hours) | Moderate (1-2 days) | High (several days) | Very high (week+) |
| Dependencies | None | 1-2 simple | 3-4 | 5+ | Complex externals |

Effort and Dependencies are **divisors**, so a higher score is worse. The other three are multipliers.

### Component value bonus

If a TC is reusable across multiple E2E flows:

```
Component Value = Base ROI x (1 + 0.2 x N)
```

where `N` is the number of E2E flows that consume it (a moderate-ROI atomic like `authenticateSuccessfully` can cross out of the defer bands through reuse). **`N` is a qualitative estimate, capped at 3** (max multiplier `x1.6`): no tool counts call-sites, so read it off the ATP / feature map and record the estimate in the ROI comment. Full rule: `references/tms-conventions.md` §9 "Component value bonus".

### Three outcomes (load-bearing)

Every scenario ends in exactly one of these buckets. There is no fourth.

| Outcome | Triggers it | Where it goes next | TMS status flow |
|---------|------------|--------------------|------------------|
| **Candidate** | ROI > 3.0, OR (ROI 1.5-3.0 AND prior bug), OR critical happy path | Feeds `test-automation` skill | Draft -> In Design -> Ready -> Candidate (verdict signed) |
| **Manual** | ROI 0.5-1.5 AND not automatable (human judgment, visual inspection), OR explicitly manual-only | Terminal: manual regression suite | Draft -> In Design -> Ready -> Manual |
| **Deferred** | ROI < 0.5, OR failed Phase-0 filter, OR one-time validation, OR **it matched neither row above** (Deferred is the default bucket: ROI under 3.0 with no prior bug and no critical-path justification lands here) | Terminal: not in regression. Can be revisited if system changes | A TC created in `/sprint-testing` Stage 1 is **not promoted** to the RTP suite; it stays in its ATS suite as a sprint execution artifact, not deleted. No TC is created for a scenario that never had one. Document it as Deferred in `.context/reports/PRIORITIZATION-<scope>.md` AND in the mirrored comment on the Story (§"Reports: fixed filenames"; the local file is `[LOCAL]`, the comment is the durable record). |

> **Band authority**: the three outcomes above collapse the 5-band table in `references/tms-conventions.md` §9 ("ROI decision thresholds (strict)"), which is the authority on band boundaries. It resolves the middle bands explicitly: `1.5-3.0` is "Case by case: prior bug? critical flow? **If no, defer**", and `0.5-1.5` is "Probably defer: include only if prior bug". Read it whenever a score falls between `0.5` and `3.0`.

If more than 50% of candidates end up Candidate or Manual, re-apply Phase 0 more strictly (a discovery batch runs this per chunk, `references/discovery-intake.md` §6).

> **The creation timing changes the verb in Phase 3, not the verdict here.** When Stage 1 of `/sprint-testing` already created the sprint Test Cases (`testing.tc_creation_stage` `auto` or `sprint-testing`), Phase 3 selects and promotes the Candidate and Manual ones into the RTP suite (re-derived canonical title, then tag `regression-candidate`) and enriches them (rich Gherkin, parameterization, edge elaboration: the "specify much more" pass); Deferred sprint Tests stay unpromoted. When none exist yet, Phase 3 creates the Test Cases for Candidate and Manual only (Deferred is report-only). See `sprint-testing/SKILL.md` §"Which stage creates the TCs".

---

---

## Phase 3 — Document in TMS

Phase 3 turns the Phase 2 verdicts into TMS artifacts: suites, TCs, links, and the hand-off to the Regression Test Plan. Every ask-first step in this phase (the project plan, the feature TS, the RTP, an artifact owned by someone else) follows `## With nobody at the keyboard`: unattended, stop before the tracker write and report.

### Preflight: Test Plan and suites (ATS mandatory per Story, TS optional feature grouping)

The project's single test repository is its Test Plan (the project's plan or container). Resolve it found-or-created: `[TMS_TOOL]` action `list_plans`; when none exists, ask the user before `[TMS_TOOL] plan write` action `create`, and ask them to record the id in the variable.

Two suite altitudes, and they are different things:

- The ATS (Acceptance Test Suite), `ATS: {US_ID}: {story title}`, is mandatory per Story, even with a single TC. It holds all the Story's TCs. Coverage does not flow through it: each TC carries its own `tests` link to the Story (`agentic-qa-core/references/traceability-linking.md` §3). Phase 3 is suite-first: find-or-create the ATS (`[TMS_TOOL]` action `list_suites`, match the exact title; else `[TMS_TOOL] membership write` action `create`), add the TCs to it, then derive the ATP matrix and the ATR from its membership.
- The TS (feature-level suite), `TS: <EPIC id|module>: Validate <feature>`, is optional grouping (smoke, regression or a feature suite), 1:1 with the Epic or module. Ask the user before creating one; the AI creates it lazily, only when a promotion needs it. Only promoted, regression-worthy Tests (Candidate or Manual) go into it; Deferred sprint Tests do not.

### Entity model: ATP / ATR / ATS / TC

Four entities. The ATP and ATR are comments on the Story; the ATS is a suite; the TC is a Test Case work item linked to the Story by `tests`. The ATP designs the TCs (its AC-to-TC matrix) and the ATR reports them. Full doctrine: `agentic-qa-core/references/traceability-linking.md` and `references/tms-architecture.md`.

| Entity | Created | Naming | Main content |
|--------|---------|--------|--------------|
| US (Story) | Pre-existing | work item id | The requirement |
| ATP | Content pre-sprint by shift-left; finalized by `/sprint-testing` Stage 1, or by this phase (find-or-create) when module-driven and no Story ATP exists | comment heading `## Acceptance Test Plan (ATP)` | Test Analysis + AC-to-TC coverage |
| ATR | Stage 1 (or now, if missing) | comment heading `## Acceptance Test Results (ATR)` | Test Report + execution results |
| TC | Stage 4 (this phase) | `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` | Precondition + Action + Expected |
| ATS | Stage 1 (or now, find-or-create), mandatory per Story | `ATS: {US_ID}: {story title}` | All the Story's TCs (even one). Area path of the Story. |
| TS (optional) | Lazily in Stage 4 if a promotion needs it (ask first); else pre-existing (async) | `TS: {EPIC id\|module}: Validate {feature}` | Optional feature-level grouping (1:1 Epic) of promoted regression Tests. |

Read `references/tms-architecture.md` when creating ATP/ATR/TC for a ticket, checking required links, or validating that a story is fully documented.

### Linking order (always suite-first)

```
1. Find-or-create the Story's ATS suite                    ([TMS_TOOL] list_suites / [TMS_TOOL] membership write create)
2. Find-or-create the ATP comment on the Story             ([ISSUE_TRACKER_TOOL] list_comments; [ISSUE_TRACKER_TOOL] comment write add)
   (pre-sprint content comes from shift-left; the comment usually exists from /sprint-testing Stage 1;
    create here only when module-driven and no Story ATP exists)
3. Create the ATR comment skeleton on the Story
4. For each TC:
     Create TC with the coverage edge = the Story id          (the coverage edge, in the create call)
               -> add to the ATS                            ([TMS_TOOL] membership write add_test_cases)
               -> read back the relations and the suite     ([ISSUE_TRACKER_TOOL] get expand=relations; [TMS_TOOL] list_cases)
     # The TC reaches the Story by the direct `tests` edge, never only through the suite.
     # AC coverage is recorded in the ATP's AC-to-TC matrix and in the TC Description.
5. Derive the ATP matrix and the ATR from the ATS membership (the ATS holds ALL the Story's TCs).
6. For each PROMOTED (regression-worthy) TC:
     FIRST -> re-derive the canonical title and, if the live title differs, rewrite it
              ([ISSUE_TRACKER_TOOL] update update System.Title),
              THEN verify it matches before anything else touches the TC (see §"Title on
              promotion"). A wrongly-titled TC must never reach the RTP or carry the tag.
     THEN  -> add it to the OPTIONAL feature TS and to the RTP suite ([TMS_TOOL] membership write add_test_cases)
              + tag `regression-candidate` ([ISSUE_TRACKER_TOOL] update update the tag or label field, read-merge-write)
```

Every artifact this skill creates keeps the Story's area path and iteration path, so it lands on the same board and in the same filters (`agentic-qa-core/references/artifact-lifecycle.md` §2). If find-or-create returns an artifact owned by someone else, ask the user before editing it.

Suite and TC lifecycle (`agentic-qa-core/references/artifact-lifecycle.md` §1, stage mapping in `references/tms-conventions.md` §5):

| Artifact | Born | This skill moves it to | Then |
|---|---|---|---|
| RTP suite | created on the first promotion | stays; the RTP is long-lived and a regression run never "completes" it | membership only grows or is deprecated |
| ATS (per-Story suite) | created in Stage 1 | stays as the Story's grouping; after the ROI verdict, write the ROI-dependent fields on its TCs (priority, automation status, tags) | long-lived |
| TS (optional feature suite) | created lazily | stays for the life of the feature | retired when its Epic closes |

Per-operation tool resolution and the Gherkin-enrichment path are in `references/<provider>/field-mapping.md` §6.

### Where candidates go: the RTP handoff

This is the procedure for getting Phase 2 Candidates into the general regression suite, and it is the last thing Phase 3 does.

1. Find-or-create the project's Regression Test Plan (RTP): one long-lived static suite per project, titled `RTP: {PROJECT|module}: Regression Test Plan`, in the Test Plan. Ask the user before creating it.
2. Every `Candidate` TC lands in it: title re-derived and verified (§"Title on promotion"), then tag `regression-candidate` applied, then added to the RTP. `Manual` TCs go to the manual regression set, which is the same RTP, told apart by the `manual-only` tag. `Deferred` TCs never enter it; that is the point of the verdict.
3. The RTP never completes: a regression run never closes the plan it ran from.
4. Downstream consumers read the RTP, not this session. `/test-automation` picks up the TCs with automation status `Planned` and tag `automation-candidate` carrying `regression-candidate`; `/regression-testing` runs the RTP's membership. Neither reads `.context/reports/`, since both report files are `[LOCAL]`. A Candidate that is not in the RTP does not exist downstream.

#### Grouping Candidates into e2e regression flows

The same authentication or checkout TC is consumed by several end-to-end journeys, and that reuse is what the Component value bonus (§Phase 2) scores. Group the Candidates explicitly, at the altitude `/test-automation` will use.

- One group is one e2e flow, a user journey that a spec file runs end to end, named for the journey and not the module: `Checkout — guest purchase`, not `Checkout tests`.
- A TC reused by 2+ flows is an atomic component. In KATA terms it becomes a Steps module instead of being duplicated per flow (`test-automation/references/kata-architecture.md`). Name it once, list it under every flow that consumes it, and let the `N` in the Component value bonus equal that count.
- Record the grouping in two places. The durable copy is a comment on the project's Regression Test Plan documentation (the RTP's suite description, or a pinned comment on the Epic), as a `## Regression flows` section listing each flow with its member TC ids, readable by `/test-automation` and `/regression-testing` without this session. The local copy is a flow column in `COVERAGE-MATRIX-<scope>.md`, beside the AC, scenario, TC and verdict grid.
- A Candidate that belongs to no flow is a smell, not a category: either it is an atomic component (say which flows consume it) or its journey was never identified. Surface it instead of filing it under a catch-all.

### Creating TCs

| TC type | Calls |
|-----------|-------|
| Manual test | `[TMS_TOOL] case write` action `create` with `steps` (each with its expected result), the coverage edge, `areaPath`, `iterationPath`, `priority`; then `[ISSUE_TRACKER_TOOL] update` action `update` to paste the full Description template and set tags |
| Automation-candidate test | `[TMS_TOOL] case write` action `create` (title, the coverage edge, area, iteration, priority), then `[ISSUE_TRACKER_TOOL] update` action `update` with the Description template (Gherkin inside it), tags `regression; automation-candidate`, and automation status `Planned` only after the verdict is signed |

Always fill the Description with the full TC template (Related Story, Priority, ROI, Prior bugs, Test Design gherkin or steps, Variables table, Implementation Code table, Architecture, Available Test IDs, Preconditions, Expected Results). Read `references/<provider>/field-mapping.md` when the Description must be filled.

Dispatch follows `## Subagent Dispatch Strategy`. The briefing, the sharding rule, the error protocol and the aggregation contract are in `references/tms-architecture.md` §"Parallel TC creation"; the serial flow above is what each subagent runs for its chunk.

### High-quality Gherkin (for Candidates)

```gherkin
@{priority} @regression @automation-candidate @{US_ID}
Scenario Outline: should <outcome> <connector> <condition>
  """
  Bugs covered: BUG-1, BUG-2
  Related Story: {US_ID}
  """

  # === PRECONDITIONS (tester / script builds them) ===
  Given <entity> exists with <identifier>
  And <entity> has <quantity> <elements> where <quantity> <condition>

  # === ACTION ===
  When the user navigates to "<route>"
  And the user <main_action>

  # === VALIDATIONS ===
  Then <ui_element> is displayed with format "<expected_format>"
  And <additional_validation>

  # === EQUIVALENT PARTITIONS ===
  Examples: Happy path
    | ... |
  Examples: Edge case
    | ... |
```

Rules that always apply:

- Use `{variable}` placeholders, never hardcoded data (no literal UUIDs or emails): `{mentor_id}`, not `550e8400-...`, with a Variables table saying how to obtain each value.
- Tags always include the priority (`@critical|@high|@medium|@low`), the suite (`@regression`, plus `@smoke` for the critical path), the automation flag (`@automation-candidate`) and the traceability tag (`@{US_ID}`).
- Use the structured comments `# === PRECONDITIONS ===`, `# === ACTION ===`, `# === VALIDATIONS ===` and `# === EQUIVALENT PARTITIONS ===`.
- Put the metadata in the docstring: related story, bugs covered, ROI.

### Lifecycle moves

Stage names and their the tracker mapping (`the lifecycle state`, `the automation status`, tags) are in `references/tms-conventions.md` §5; read the live states with `[ISSUE_TRACKER_TOOL]` action `get_type` before writing one.

```
Draft -> In Design -> Ready -+-- manual verdict  --> Manual     (terminal manual)
                             +-- signed Candidate --> Candidate  (feeds test-automation)
```

The automation tail (`In Automation`, `Pull Request`, `Automated`) belongs to `/test-automation`; `Automated` is set only through mode `post-promotion` (`references/post-promotion-pass.md`).

Move one stage at a time; rework steps back one stage.

The ROI verdict decides which branch a TC takes. All three end in a recorded state; none is "leave it wherever":

| Verdict | Update to write | TC ends at |
|---|---|---|
| Candidate | `the lifecycle state = Ready`, `the automation status = Planned`, tag `automation-candidate` | Candidate (this is what `/test-automation` picks up) |
| Manual | `the lifecycle state = Ready`, automation status `Not Automated`, tag `manual-only` | Manual |
| Deferred | none | stays as it is (the unpromoted sprint Test Case; or no TC was created at all) |

Candidate and Manual are written only after a person signs the verdict, and the TC's ROI comment then carries `Verdict signed: <who>, <where>, <when>` (format, who may write it, and the sign-only pass for a legacy unsigned Candidate: `references/tms-conventions.md` §9). A Candidate without that line does not pass `/test-automation`'s TC source gate.

A TC already at Candidate demotes to Manual by rewriting the tags and automation status (`manual-only` replaces `automation-candidate`). Canon: `agentic-qa-core/references/artifact-lifecycle.md` §1.1.

When a state or field does not exist in the Test Case type, run the fallback protocol in `agentic-qa-core/references/artifact-lifecycle.md` §4: read the live type, propose the closest allowed value in one `AskUserQuestion`, write it on yes. A TC never stays at `Draft` because a value did not resolve.

### Naming: the one rule that matters

```
{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]
```

- The prefix is always `{US_ID}`, the work item id of the coverable: the User Story, or the coverage Tech Story of a discovery-driven scope (`agentic-qa-core/references/discovery-driven-doctrine.md` §3). Suite membership is a `[TMS_TOOL] membership write` call and never appears in the TC title.
- The expected outcome is a verb plus object after `should`, the asserted behavior (`grant access`, `reject login`, `cap input length`).
- The conditional part is the optional connector clause (`when …` or `if …`) plus an optional `given <precondition>`. Omit it for unconditional behavior.
- Entity and process names inside `<expected outcome>` and `<condition>` come from the `business-domain-context` map when generated. Use canonical business terms only; code identifiers do not appear in TC titles or bodies.
- In code (KATA), use the `@atc('12346')` decorator (the Test Case's own work item id as a string literal, no template literals) and `should <behavior> when <condition>` in `test()` blocks. The grouping `describe()` uses the `'{US_ID}: Validate <feature>'` form.

Reject titles like `"Login test"`, `"Login - error"` and `"TC1: Test form"`.

#### Title on promotion: re-derive, verify, then tag

The form above binds every write path, not just `create`. A TC that enters the regression repository with a sprint-era title leaves the RTP unreadable at a glance, and `/test-automation` cannot map its work item id to an `@atc` behavior name.

On every promotion (a sprint Test Case selected into the RTP, or a Stage-4 Test Case created from a sprint outline), before membership and before the tag:

1. Re-derive the title from the TC's own Precondition + Action + verifiable outcome, not from the sprint outline's wording, which was written for an in-sprint run.
2. Keep the `{US_ID}: TC#:` prefix. `{US_ID}` is the source Story id and never changes on promotion. `#` is a stable index within that Story, assigned once and reused forever. Renumbering breaks every ATP/ATR matrix row and `@atc` reference that cites the TC, so leave the gap a deferred sibling creates.
3. Rewrite the title when the live value differs (`[ISSUE_TRACKER_TOOL] update` action `update`, `System.Title`).
4. Read the TC back and verify the stored title matches the form and carries no anti-pattern, then apply `regression-candidate` and add the TC to the RTP. Tag and membership come last, so a wrongly-titled TC is never reachable from the regression plan.

Note each old and new title in the promotion step's `progress.md` checkpoint.

### Tags: baseline per TC

Every TC gets at least one scope tag and, as it moves, one status tag:

- Scope (required, one or more): `regression` (almost always), `smoke` (critical path only, aim for 10-20% of the suite), `e2e`, `integration`, `functional`.
- Status (applied as the TC moves): `automation-candidate`, `manual-only`, `automated`. `automation-candidate` and `manual-only` are mutually exclusive, and `automation-candidate` comes off once the TC is `automated`.
- Priority is the native field (1 to 4), never a tag.

`the tag or label field` is one string: read it, merge your change, write the whole value. Full reference: `references/tms-conventions.md` §8.

### No local mirror

There is no synced copy of the Story or its Test Cases: read them through the MCP each time (`[ISSUE_TRACKER_TOOL]` `get`, `get_batch`, `list_comments`; `[TMS_TOOL]` `list_cases`). The session files under `.session/test-documentation/<scope>/` and the two reports below are the only local artifacts, and none is authoritative.

### Reports: fixed filenames

Phase 3 writes exactly two files to `.context/reports/`, both named from the session `<scope>`:

| File | Holds |
|---|---|
| `.context/reports/COVERAGE-MATRIX-<scope>.md` | AC, scenario, TC id and verdict grid, plus the e2e regression flow each Candidate belongs to (§"Grouping Candidates into e2e regression flows"); the uncovered-AC list |
| `.context/reports/PRIORITIZATION-<scope>.md` | Every scenario with its five ROI factors, score, and Candidate / Manual / Deferred verdict |

`<scope>` is the same value as the session directory `.session/test-documentation/<scope>/`: `<STORY-ID>` for ticket or bug scope and a discovery-driven gap, `<module-slug>` for module scope and a per-module discovery-driven scope, `<YYYY-MM-DD>-adhoc` for ad-hoc scope. A re-run on the same scope overwrites its own pair and nothing else.

Both files are `[LOCAL]`, not deliverables: `.context/reports/` is gitignored and exists only on the generating machine (`.context/reports/README.md`), so nothing downstream may depend on either. Candidate and Manual verdicts survive as Test Case work items with their ROI comment, but Deferred scenarios create no TMS item by design, so their reasoning needs a second home. After `PRIORITIZATION-<scope>.md` is written, mirror its Deferred list as a comment on the scope's Story or Epic:

```
[ISSUE_TRACKER_TOOL] comment write action=add workItemId={SCOPE_ID} format=Markdown
  text: |
    ## Prioritization — Deferred scenarios

    | Scenario | ROI | Why deferred |
    |---|---|---|
    | <scenario> | <score> | <Phase-0 gate failed / band / one-time validation> |
```

When the comment already exists from an earlier run on this scope, update it (`action` `update`, `commentId`) instead of appending a second. For module scope with no single owning item, comment on the feature Epic.

### Light stage verifier (closes the Documentation stage)

Run the eight-line template in `agentic-qa-core/references/artifact-lifecycle.md` §5, with these stage-specific lines:

```
[ ] Every documented TC exists by work item id, with area path set, and carries the
    `tests` relation to its Story (read back)
[ ] Every TC left its Draft birth stage — Candidate at Ready/Planned with `automation-candidate`,
    Manual at Ready/Not Automated with `manual-only`, Deferred stated as deliberately left
    where it was
[ ] Every promoted TC's title matches the canonical form, re-derived and verified
    BEFORE the `regression-candidate` tag and RTP membership (§"Title on promotion")
[ ] The Story's ATS holds every TC, with the ROI-dependent fields written,
    or a stated N/A quoting the server error (artifact-lifecycle.md §4.2)
[ ] RTP suite exists, NOT completed; assignee/owner unchanged unless the person asked
[ ] Promoted TCs added to the RTP (and the optional feature TS) — membership verified with list_cases
[ ] Every Candidate grouped into a named e2e regression flow, and the grouping written
    to the durable `## Regression flows` comment (not only to COVERAGE-MATRIX)
[ ] Any value the type does not accept went through the §4 fallback (asked), never a silent skip
[ ] Results wording honest: a comment is not a Test Run
```

### Per-phase progress + Archive

After each Phase 1, 2 and 3 step (including each parallel TC-creation chunk), the orchestrator appends a phase entry to `.session/test-documentation/<scope>/progress.md` per `agentic-qa-core/references/session-management.md` §7. A 60-TC batch dispatched as 6 chunks of 10 produces 6 `## Phase 3.chunk-<N>` entries, each recording which TC ids landed, so resume dispatches only the missing chunks.

Once the Phase 3 final report and both reports land and the Deferred list is mirrored to the Story, the orchestrator archives per `agentic-qa-core/references/session-management.md` §8: it moves `.session/test-documentation/<scope>/` to `.session/.archive/<YYYY-MM-DD>-test-documentation-<scope>/` (the two-file dir preserved) and calls `mem_session_summary` with the archive path. The durable record is the TMS: Test Case work items with their ROI comments for Candidate and Manual, and the mirrored `## Prioritization — Deferred scenarios` comment for everything Deferred. On a partial failure (some chunks throttled by the server), archive does not run: `progress.md` keeps the per-chunk state so resume picks up the missing ones.

---

## Gotchas

- Effort and Dependencies sit in the ROI denominator, so a "critical flow" with Effort=5 and Dependencies=5 has low ROI by design, not by formula bug.
- The prior-bug rule overrides ROI thresholds: a scenario tied to a closed bug enters regression even at ROI 1.5-3.0. Source: `references/tms-conventions.md` §9, Phase 0 filter Q2 (prior bugs get priority even at moderate ROI) plus the `1.5-3.0` "Case by case" band.
- Cross-cutting concerns ("Mobile responsive", "XSS prevention", "Performance") are never TCs on their own. Validate them inside other TCs or in an app-level suite.
- Create the ATS and the ATP comment before the first TC. Creating TCs first leaves them outside any suite, and mode `repair-traceability` is then the only way out. This suite-first order is an intended asymmetry with `/sprint-testing` Stage 1 (TCs first, ATS grown incrementally): module-driven Stage 4 pre-creates the targets because parallel TC-creation sharding needs them to exist.
- Two calls per TC: `[TMS_TOOL] case write` `create`, then `[ISSUE_TRACKER_TOOL] update` `update` to paste the full Description. Without the second, the TC has no readable documentation.
- The steps field and the Description are different fields: steps are executable in the Test Plan, the Description documents. Manual TCs get steps; a Gherkin body lives in the Description.
- the coverage edge writes the coverage edge. A TC created without it, or with a wrong id, is an orphan until the `tests` link is added and read back.
- `the tag or label field` is one string: writing only your tag erases the others.
- One (precondition, action) pair is one TC, and every expected result of it belongs to that TC. Splitting assertions into separate TCs is the most-diagnosed anti-pattern in reviews.
- A bug qualifies for a regression Test only after the Bug-driven decision in Compact Rules: a closed bug is strong evidence the area regresses, so most lean Candidate, but a one-time typo in a stable area is Deferred with no new Test.
- The ATP was written before code, so validate against source: grep for `data-testid=`, routes and text formats, and log discrepancies in a Refinement Notes section on the TC.
- Derive widely, document the repeatable, automate the few: three layers, three counts. Design and derive in `/sprint-testing` (many cases by technique, recorded in the prioritization analysis, not the TMS). Document here only the scenarios worth re-running, Candidate and Manual; Deferred ones stay in the prioritization report (see Three outcomes). Automate the Candidates in `/test-automation`. The healthy shape is "analyzed 80, documented 12, automated 8", never "document all 80". The 80 may already exist as sprint Test Cases, so "document 12" then means promote 12 into the Regression Test Plan. A test enters the regression repository because it will be re-executed, never to hit a coverage count; when most scenarios come out Candidate or Manual, apply the Phase 0 gate harder.
- Results are comments, not Test Runs. The MCP cannot create Test Runs or record Test Results; native runs come from the CI pipeline's JUnit publish. Never write "recorded in the Test Plan" for a comment.
- Session-footer contract: the final phase is not done until the two chat-facing blocks from `../agentic-qa-core/references/session-footer-contract.md` are printed. Block one is the consolidated screenshot list (repo-relative paths, verified on disk, bug annotations first), with each capture's path surfaced the moment it lands. Block two is the Session Footer listing the skills, MCPs and CLIs actually used and the testing levels touched, with explicit "none" for expected-but-untouched levels. The framing for this skill is curation. In multi-subagent sessions each stage report carries the five footer fields (`skills_loaded`, `mcps_used`, `clis_used`, `testing_levels_touched`, `screenshots_captured`) and the orchestrator compiles the footer once at close, in chat only, never in a work item comment or ATR body. Lessons noticed during the session are proposed to `.session/<skill-slug>/<scope>/refinements.md` and never applied to a live skill, per `../agentic-qa-core/references/skill-refinement-protocol.md`; the footer's `Refinements proposed:` line counts them.

---

## Specific tasks

- Creating ATP/ATR/TC or checking links: `references/tms-architecture.md` (entity model, required fields, linking sequence, completeness criteria).
- Naming a TC, picking tags, or choosing Gherkin vs Traditional: `references/tms-conventions.md` (naming formulas, tag taxonomy, lifecycle, ROI table).
- The tracker objects, the tool calls, the results limitation and the Description template: `references/<provider>/test-management.md` and `references/<provider>/field-mapping.md`.
- Fixing broken traceability (TC not linked to its Story, not in the ATS, wrong name): the Linking order above, backed by `references/tms-architecture.md` §Traceability Rules and mode `repair-traceability`.
- Deciding whether a bug deserves a regression TC: the Bug-driven decision (§"When to use each scope"), Phase 0 Q2 plus ROI. A regression-worthy bug reuses the existing failed Test Case or gets a new one (golden rule); otherwise it is treated as a failed test: Deferred, no new Test.
- TMS operations: call the selected tracker's tool directly (`agentic-qa-core/references/<provider>/integration.md`). `[TMS_TOOL]` and `[ISSUE_TRACKER_TOOL]` are the tags; the provider reference maps each to its real tool and action.
  - Reads and writes both go through the MCP. Detailed reads (acceptance criteria, ATP/ATR comments, linked bugs, prior results) use `[ISSUE_TRACKER_TOOL]` (`get`, `get_batch`, `list_comments`) or `[ISSUE_TRACKER_TOOL] query` (`wiql`) directly; there is no local mirror to sync.
- Session contract (resume, plan.md/progress.md schemas, per-chunk checkpoint, archive policy, Engram per-phase checkpoint): `../agentic-qa-core/references/session-management.md`. This skill produces `session/test-documentation/<scope>/...` topic keys.

---

## Inputs

The reading order for an AI starting cold. Stop early when the scope is narrow enough that later inputs add no signal.

Phase 0 resolves the TMS setup from the MCP and `.agents/project.yaml` (`issue_tracker: <provider>`, `testing.tc_creation_stage`), sticky in `plan.md`. Tag taxonomy defaults live in `references/tms-conventions.md`. No external TMS config file is read.

1. The Story, read through the MCP: `[ISSUE_TRACKER_TOOL]` `get` with `expand: relations` and the fields you need (title, description, acceptance criteria, area and iteration path, tags), then `list_comments` for clarifications, the ATP and the ATR. Read every comment, not only the last.
2. The Story's current Test Cases: `[TMS_TOOL]` `list_cases` on its ATS suite (find the suite with `list_suites`), then `[ISSUE_TRACKER_TOOL]` `get_batch` for their fields and relations.
3. `agentic-qa-core/references/artifact-lifecycle.md`: the canonical authority for artifact lifecycle. It holds the verdict-to-state mapping for TCs, the RTP that never completes, area and iteration inheritance on every artifact this skill makes, the unmapped-value fallback (§4) and the light stage verifier that closes the stage (§5). Read it before writing a lifecycle field.
4. The Master Test Plan content, when the project keeps one: the Test Plan's description, or the QA process Epic named in `qa.qa_epics.master_test_plan_epic` of `.agents/project.yaml`, read through the MCP. It holds the prioritization rubric, what to test and why.
5. A TC body is the Test Case's Description plus its steps field: read both (`[ISSUE_TRACKER_TOOL]` `get` returns the Description; `[TMS_TOOL]` `list_cases` returns the steps).

---

## Anti-patterns

- D1. Do not hand-write markup that a field does not accept: comments take Markdown (`format: Markdown`), the Description is HTML. Check how the first write renders before bulk-writing (`agentic-qa-core/references/<provider>/publishing-gotchas.md`).
- D2. Do not ship a Test Case without its `tests` link to a Story or Epic: orphan TCs are unauditable. Link at create time (the coverage edge) and read the relation back.
- D3. Do not over-detail Test Case steps: the spec or KATA ATC is the source of truth, and the step list is a pointer.
- D4. Do not skip ROI scoring: every TC has a Candidate, Manual or Deferred verdict before the handoff to `/test-automation`.
- D5. Do not invent a tool, an `action` or a field. Use the tools in `agentic-qa-core/references/<provider>/integration.md` §3, and read the Test Case type's live fields through the provider before writing one.
- D6. Do not write a state, automation status or field value from memory. Read the live type first (`[ISSUE_TRACKER_TOOL]` `get_type`).
- D7. Do not put results anywhere that implies a Test Run: a result is a structured comment on the Test Case; native Test Runs come only from the CI pipeline.
- D8. Do not reopen a Closed bug to attach a regression TC. File a new TC and link it to the bug (`related`), so bug history stays immutable.

---

## Quick reference: pseudocode

`[TMS_TOOL]` and `[ISSUE_TRACKER_TOOL]` are resolution tags; the real tool and action behind each on the selected provider is `agentic-qa-core/references/<provider>/integration.md` §3. The pseudocode below uses the tags, so it reads the same on both providers.

### Test Plan (run once per project)

```
[TMS_TOOL] action=list_plans project={the project}                 # find the plan
# If none, ask the user before creating:
[TMS_TOOL] plan write action=create project=... name="<project> Test Plan"
```

### ATS, ATP, ATR and a Test Case (per Story)

```
# ATS = static Test Suite, MANDATORY per Story (suite-first: create it FIRST)
[TMS_TOOL] action=list_suites project=... planId=...                         # find-or-create by exact title
[TMS_TOOL] membership write action=create project=... planId=... parentSuiteId=... name="ATS: {US_ID}: {story title}"

# ATP = structured comment on the Story (find-or-create by heading)
[ISSUE_TRACKER_TOOL] action=list_comments project=... id={STORY_ID}
[ISSUE_TRACKER_TOOL] comment write action=add project=... workItemId={STORY_ID} format=Markdown
  text: |
    ## Acceptance Test Plan (ATP)
    {Test Analysis body, AC-to-TC matrix}

# ATR = structured comment on the Story (skeleton now, filled after execution)
[ISSUE_TRACKER_TOOL] comment write action=add project=... workItemId={STORY_ID} format=Markdown
  text: |
    ## Acceptance Test Results (ATR)
    {Test Report body}

# TC = Test Case work item, linked to the Story at create time
[TMS_TOOL] case write action=create project=...
  title: {US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]
  priority: {1-4}
  areaPath: {from the Story}
  iterationPath: {from the Story}
  the coverage edge: {STORY_ID}
  steps: {manual steps with expected results}                             # Manual TCs

[ISSUE_TRACKER_TOOL] update action=update project=... id={TC_ID}
  fields: the description field = {full Description template}
          the tag or label field = "regression; automation-candidate; e2e"
          the automation status = Planned                   # Candidate only, after the signed verdict

[TMS_TOOL] membership write action=add_test_cases project=... planId=... suiteId={ATS_ID} testCaseIds=[{TC_ID}]

# read back: both the edge and the membership
[ISSUE_TRACKER_TOOL] action=get project=... id={TC_ID} expand=relations
[TMS_TOOL] action=list_cases project=... planId=... suiteId={ATS_ID}
```

### Linking an existing Test Case to a Story

```
[ISSUE_TRACKER_TOOL] link write action=link project=... id={TC_ID} type=tests ...target {STORY_ID}
[ISSUE_TRACKER_TOOL] action=get project=... id={TC_ID} expand=relations          # verify the reverse tested-by relation
```

### Promotion into the RTP

```
[ISSUE_TRACKER_TOOL] update action=update id={TC_ID} fields={System.Title: <re-derived title>}      # FIRST, then verify
[ISSUE_TRACKER_TOOL] update action=update id={TC_ID} fields={the tag or label field: <existing>; regression-candidate}
[TMS_TOOL] membership write action=add_test_cases planId=... suiteId={RTP_ID} testCaseIds=[{TC_ID}]
```

### Recording a result (never a Test Run)

```
[ISSUE_TRACKER_TOOL] comment write action=add workItemId={TC_ID} format=Markdown
  text: |
    ## Test Result: PASSED | FAILED | NOT RUN
    - Environment: {env}
    - Run: {CI build link or manual session}
    - Date: {YYYY-MM-DD}
    - Notes: {failure, blocking bug id, or the reason for NOT RUN}
[ISSUE_TRACKER_TOOL]_attachment_upload project=... fileName=... content=...        # optional evidence
[ISSUE_TRACKER_TOOL]_attachment_link project=... workItemId={TC_ID} attachmentUrl=... comment=...
```
