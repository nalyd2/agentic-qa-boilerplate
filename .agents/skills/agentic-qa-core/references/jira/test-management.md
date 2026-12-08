# Jira test-management model

> Purpose: how the QA artifact model and the planning ladder are realized on Jira: which issue type carries each altitude, the two modalities (`jira-native` and `jira-xray`), and where results live. Loaded only when the project selects a Jira-side provider (`issue_tracker: jira`, or `TMS_PROVIDER: jira | xray`). The model itself is provider-neutral (`../../planning-ladder.md` §2-§4, `../../artifact-lifecycle.md` §1); this file says how Jira holds it.
> Use when: creating a plan-altitude artifact (MTP / FTP / STP / ATP / RTP), a runner (STR / ATR / RTR), an ATS or a Test, or asking where an artifact lives.
> Companion references: `integration.md` (tool resolution, ids, reads), `field-mapping.md`, `lifecycle.md`, `traceability.md`, `../../../test-documentation/references/jira/xray-platform.md` (the Xray concepts), `../../../test-documentation/references/jira/test-management.md` (the artifact-authoring view).

---

## 1. Items over fields

The one place the QA ladder's realization differs by provider: **Jira has work types for plans and executions, so a plan and a run are real issues**, not comments. Create them as their own work type; a custom field standing in for a plan is a degraded fallback used only when the instance lacks the work type.

| Altitude | Artifact | Jira work type | Title |
|---|---|---|---|
| Product | **MTP** Master Test Plan | the `QA Master Test Plan` Epic description | `QA Master Test Plan` (singleton) |
| Feature / Epic | **FTP** Feature Test Plan | `Test Plan` | `FTP: {EPIC-KEY}: {feature}` |
| Sprint | **STP** Sprint Test Plan | `Test Plan` | `STP: Sprint#{N}: {objective}` |
| Sprint | **STR** Sprint Test Results | `Test Execution` | `STR: Sprint#{N}: Regression Testing` |
| User Story | **ATP** Acceptance Test Plan | `Test Plan` | `ATP: {STORY-KEY}: {story title}` |
| User Story | **ATR** Acceptance Test Results | `Test Execution` | `ATR: {STORY-KEY}: Story Testing` |
| User Story (coverage) | **ATS** Acceptance Test Suite | `Test Set`, **mandatory** per Story | `ATS: {US_ID}: {story title}` |
| Product (regression) | **RTP** Regression Test Plan | `Test Plan`, long-lived | `RTP: {PROJECT_KEY\|module}: Regression Test Plan` |
| Product (regression) | **RTR** Regression Test Results | `Test Execution` | `RTR: {scope-id}: Regression Testing` |
| Feature grouping | **TS** feature-level set | `Test Set`, optional | `TS: {EPIC-KEY\|module}: Validate {feature}` |
| — | Test Case | `Test` work type | `{US_ID}: TC#: should ...` |
| — | Precondition | `Precondition` work type | `{COMPONENT}: {required state}` |

Work-type names resolve through the slug catalog (`{{jira.work_type.<slug>}}`, `.agents/jira-required.yaml`), never a literal. The full title grammar is `../../planning-ladder.md` §3.

The parents are the QA-process Epics: plans under `QA Master Test Plan`; executions, sets and preconditions under `QA Test Artifacts`; tests under `QA Test Repository` (`../../defect-management-doctrine.md` Part 4).

## 2. The two modalities

Pick one per project and keep it; mixing them splits the traceability graph.

| | `jira-native` | `jira-xray` |
|---|---|---|
| What carries steps, runs and the coverage panel | the Test issue itself: steps in the description, the `Test Status` field for the last outcome | Xray adds `Test Run` inside a `Test Execution`, structured steps, the Gherkin field and the coverage panel |
| `[TMS_TOOL]` resolves to | `/acli` (native Jira operations) | `/xray-cli` (Xray Cloud API) |
| Results write-back | a `Test Status` field value plus a comment per run | a results import into an existing `Test Execution` (`../../../test-documentation/references/jira/xray-platform.md` §6) |
| Run history | none kept per Test | one `Test Run` per Test per Execution |

`SKILL.md` §Phase 0 of the workflow skill resolves the modality. The Xray platform reference owns the Xray concepts and the three test types (Manual / Cucumber / Generic); this file only says which artifact goes where.

## 3. ATP and ATR carry the plan and the results

Because they are issues, the ATP and ATR have a state, a parent, an assignee and a link graph of their own:

- The ATP is designed pre-sprint by `/shift-left-testing` content and finalized by `/sprint-testing` Stage 1; it is a `Test Plan` issue parented to `QA Master Test Plan`.
- The ATR is the execution instance: it is a `Test Execution` issue parented to `QA Test Artifacts`, and it holds a `Test Run` per Test (pass / fail / TODO) where Xray is present.
- They carry administrative links to the Story and to the Tests; the coverage evidence is the ATS (`traceability.md` §3).
- The ATS is the coverage anchor in both modalities: its `is tested by` link to the Story is what fills the coverage panel. A Story linked to a Test Plan and a Test Execution only, even holding all its Tests, reads UNCOVERED.

Where an instance lacks those work types, the fallback is a Story custom field: `{{jira.acceptance_test_plan}}` / `{{jira.acceptance_test_results}}`, or a structured comment headed `## Acceptance Test Plan (ATP)` / `## Acceptance Test Results (ATR)` per the field's `fallback:` in `.agents/jira-required.yaml`. Declare the fallback; never block on a missing field.

## 4. Consequences of the issue model

- A plan or a run can be moved through a workflow, assigned and linked; the lifecycle rows that a comment cannot carry do exist here.
- A plan or a run is never "completed" as a QA verdict, though its own workflow may close it: the RTP is a curated per-Test subset, so a sprint plan is not part of it (`../../planning-ladder.md` §7).
- Results are written into an Execution, never into a Plan: a Test Plan's roll-up is derived from the latest status of its Tests (`../../../test-documentation/references/jira/xray-platform.md` §4).
- There is no local mirror of the tracker: reads go through `bun run jira:sync-issues` into `.context/PBI/` (`integration.md` §4), and the synced `.md` is a read-only cache.

## 5. Results

The honest statement differs from an Azure DevOps project, and this is the only difference in wording: with Xray a native `Test Run` exists and the results import writes it; without Xray there is no run history at all, and the latest outcome lives in the Test's `Test Status` field plus a comment per run. Never claim a run that the selected modality cannot create.
