# QA Planning Ladder: Nomenclature Standard (ratified 2026-06-26, amended 2026-08-21, 2026-09-15 and 2026-09-23)

> This is ratified doctrine, not an open proposal. The skills treat it as settled (`agentic-qa-core/references/defect-management-doctrine.md`, `traceability-linking.md`), so do not re-litigate the ladder from this file. The five ratified decisions (A to E) and the amendment history are in §7 (Decision log); `git log --follow` walks the file's own history.
>
> Scope: the test-planning hierarchy (MTP / FTP / STP / ATP / RTP) and its runners (STR / ATR / RTR), the ATS coverage rung, the QA process Epics that hold them, the comment-over-custom-field rule, and Test Suite naming. Test-case naming (`should …`), `@atc`, area paths, tags and branches are already ratified in the Naming Codex.
>
> **The ladder is provider-neutral; its realization is not.** Each rung has exactly one home, and which object that home is depends on the configured provider: a structured **comment** or a dedicated **plan/execution item** for a plan or a runner, a **container** (test suite or set) for the ATS and the RTP, or the description of the QA bucket item for the MTP. The object that carries each rung on the selected provider, and the tool for each, are in `references/<provider>/test-management.md` and `references/<provider>/integration.md`. What never varies: one home per artifact, found by its title, and no rung is a custom field.

---

## 0. Design goals (the justification, up front)

1. **One grammar, every altitude.** Every Plan and Run gets a 3-letter acronym prefix, so a reader or a WIQL query can tell the altitude and plan-versus-run from the first token, and each Plan pairs with its Run.
2. **One home per artifact, found by title.** A Plan or a Run is a titled artifact attached to the item whose scope it covers (a comment, or a plan/execution item), or a container named by the same grammar. A reader finds it by matching that title in the provider's read call (`references/<provider>/test-management.md` §2).
3. **Everything has exactly one home and cross-links (the 3-axis model, extended).** Quality items are parented to a QA process Epic (not a product Epic), with source carried by a work item link and product area by the area path. Plans, Runs, Test Cases, Suites and Defects each have one bucket and traceability stays on the link axis.
4. **The embedded testing term maps to the activity.** STR is *Sprint Regression Testing* and ATR is *Story Testing*, so a run's title states which sprint-testing activity produced it.
5. **Honest about results.** A runner (STR / ATR / RTR) summarises results. Whether a native Test Run can exist at all is a provider fact, stated once in `references/<provider>/test-management.md` §5: where the provider cannot create one, the runner is a record and the native run comes from CI publishing; where it can, the results import writes it. The ladder never claims a Test Run the selected provider cannot create.

---

## 1. The QA-process Epics (extends the existing 3-axis model)

The repo defines the QA-process Epics in `.agents/project.yaml` under `qa.qa_epics`, so every QA artifact type has a dedicated governance bucket.

| QA-process Epic | `qa.qa_epics.<key>` | Holds |
|---|---|---|
| **QA Master Test Plan** (the MTP) | `master_test_plan_epic` | the MTP description, and the STP / STR / RTR comments |
| **QA Defect Management** | `defect_epic` | every **Bug** (Defect / Improvement are Bugs with a classification tag) |

Test Cases live in the project's container of test cases, grouped by test suite or set; they need no Epic bucket. The `QA ` prefix is deliberate: a reader scanning the Epic list sees `QA …` and knows it is a process Epic, not a product feature. All process Epics carry the tag `QA-Artifact` and are excluded from product-module reporting.

### 1.1 The MTP Epic: special role

`QA Master Test Plan` is a bucket item, and its description is the Master Test Plan. The tracker is the source of truth: read it through the provider (`references/<provider>/integration.md` §5). The Epic is the umbrella for the project's plan-level comments (STP / STR / RTR). Its description holds:

- the master test strategy, under a `## Master Test Plan` section written by `project-context` mode `test-plan` (what to test, why, risk ranking, regression Test Suite pointer, pass-rate SLOs). It is budgeted to the product altitude: feature depth goes down one rung, into each feature's FTP;
- a pointer to the official QA team repository (this boilerplate clone, the home of Agentic Testing and Test Automation for the project).

It is linked (`related`) to the `QA Defect Management` Epic, so the QA-governance cluster is navigable.

The MTP is not the RTP. The MTP is the Epic and its description: the strategy, and the bucket every plan-level comment hangs from. The RTP is a Test Suite whose membership is the regression suite that actually runs. Strategy and suite stay separate.

### 1.2 The three axes per artifact (unchanged model)

```
parent              ->  QA-PROCESS EPIC   (which QA bucket tracks this)
work item link      ->  SCOPE under test  (Story / feature Epic / Sprint: traceability)
area path           ->  PRODUCT module    (what part of the product it touches)
```

| Artifact | Object (see `references/<provider>/lifecycle.md` §1) | Home (axis 1) | Scope (axis 2) |
|---|---|---|---|
| MTP | `Epic` description | none (top of the QA cluster) | `related` to `QA Defect Management` |
| FTP | comment on the feature Epic | the feature Epic itself | the product **feature Epic** |
| STP | comment on the MTP Epic | QA Master Test Plan | the **Sprint** (iteration path) and its regression scope |
| ATP | comment on the Story | the Story itself | the **User Story** |
| RTP | static Test Suite in the Test Plan | the Test Plan | membership = `regression-candidate` Test Cases |
| STR | comment on the MTP Epic | QA Master Test Plan | the Sprint |
| ATR | comment on the Story | the Story itself | the **User Story** |
| RTR | comment on the MTP Epic (+ the CI Test Run) | QA Master Test Plan | the RTP and the run's environment |
| Later-run record (ReTest) | comment on the Story and the Test Cases | the Story itself | the Story |
| Shift-right test plan | `Task` work item | QA Master Test Plan | `related` to each Story it lists |
| ATS | static Test Suite in the Test Plan | the Test Plan | the **User Story**: every member TC has `tests` → Story |
| TS (feature-level) | static Test Suite | the Test Plan | groups Test Cases by feature/module (optional) |
| Precondition | text in the Test Case description | the Test Case | the Test Case it sets up |
| Test (TC) | `Test Case` work item | the ATS suite | `tests` the Story |
| Bug / Defect / Improvement | `Bug` work item | QA Defect Management | `related` / `predecessor` of the source Story |

> **Coverage evidence**: the **TC → Story** `tests` link is what fills a Story's coverage view. A Story whose ATS suite is populated but whose Test Cases carry no `tests` link still shows no coverage. The ATP and ATR comments are administrative traceability only. There is no indirect coverage through a suite: the suite organises execution, the direct edge is coverage (`traceability-linking.md` §3).

---

## 2. The ladder: Plan + Runner per altitude

| Altitude | Plan | Runner | Object | When / who | Cardinality |
|---|---|---|---|---|---|
| **Product** | **MTP** Master Test Plan | none | the bucket item's description | `project-context` mode `test-plan` writes the `## Master Test Plan` section of the `QA Master Test Plan` Epic description | 1 per project |
| **Feature / Epic** | **FTP** Feature Test Plan | none (FTR cut: it duplicated the STR) | plan artifact homed on the feature Epic | find-or-create/update when `/sprint-testing` loads the Story's Epic context (`feature-test-planning`); consumed as context from then on | 1 per feature |
| **Sprint** | **STP** Sprint Test Plan | **STR** Sprint Test Results | plan artifact → run artifact, both homed on the MTP bucket | **STP** created at sprint START: find-or-create in the Session Start of the FIRST sprint ticket in `/sprint-testing` (fallback: `/regression-testing` creates it when running suites). It is a LIVING planner, updated per tested ticket and closed at sprint end. **STR** created at sprint CLOSE as the recap of all results (`/sprint-testing` batch-close or `/regression-testing`: the first to arrive creates it, the other completes it) | 1 per sprint (term: "Regression Testing"; "Sprint" comes from the `Sprint#{N}` scope-id) |
| **User Story** | **ATP** Acceptance Test Plan | **ATR** Acceptance Test Results | plan artifact → run artifact, both homed on the Story | pre-sprint the ATP is authored by `/shift-left-testing` as a comment on the Story at outline maturity; `/sprint-testing` S1 refines it in place. ATR skeleton created in S1, filled in S3 | ATP 1 per Story · ATR 1 run ("Story Testing") |
| **User Story (coverage)** | **ATS** Acceptance Test Suite | none (membership, not a run) | test-case container | sprint-testing S1, **Set-first**: create the ATS suite BEFORE the Test Cases, so each TC is added to it as it is created | 1 per Story, **mandatory** (even with a single TC) |
| **Product (regression, long-lived)** | **RTP** Regression Test Plan | **RTR** Regression Test Results (one per regression verdict; the sprint-close STR may also reference the RTP) | test-case container → run artifact homed on the MTP bucket | `/test-documentation` find-or-creates the suite and promotes every `regression-candidate` TC into it (Phase 3). Unlike every other Plan it has **no terminal**: it stays for the life of the product, because a regression run never completes the plan it ran from. **RTR** comment created by `/regression-testing` BEFORE the CI trigger, so the run's build link lands in it; the verdict (GO / CAUTION / NO-GO) is added to it afterwards | 1 per project (or per module) · RTR 1 per verdict |

---

## 3. The unified title grammar

```
{ACRONYM}: {scope-id}: {descriptor}
```

- **ACRONYM**: `MTP` (bucket) · `FTP` · `STP` · `ATP` · `RTP` (plans) · `STR` · `ATR` · `RTR` (runs) · `ATS` (per-Story container, completing the ATC/ATP/ATR/ATS family).
- **scope-id**: the id of the thing under test at that altitude (feature Epic id, `Sprint#N`, Story id).
- **descriptor**: human-readable, and it embeds the testing term where the user requires it.

| Artifact | Object | Title pattern | Example |
|---|---|---|---|
| **MTP** | Epic | `QA Master Test Plan` (singleton) | `QA Master Test Plan` |
| **FTP** | comment heading | `FTP: {EPIC_ID}: {feature}` | `FTP: 42: Checkout & Payments` |
| **STP** | comment heading | `STP: Sprint#{N}: {objective}` | `STP: Sprint#30: Payments hardening` |
| **STR** | comment heading | `STR: Sprint#{N}: Regression Testing` | `STR: Sprint#30: Regression Testing` |
| **ATP** | comment heading | `ATP: {US_ID}: {story title}` | `ATP: 12345: Apply discount at checkout` |
| **ATR** | comment heading | `ATR: {US_ID}: Story Testing` | `ATR: 12345: Story Testing` |
| **ATS** | Test Suite name | `ATS: {US_ID}: {story title}` | `ATS: 12345: Apply discount at checkout` |
| **RTP** | Test Suite name | `RTP: {PROJECT\|module}: Regression Test Plan` | `RTP: Shop: Regression Test Plan` |
| **RTR** | comment heading | `RTR: {scope-id}: Regression Testing` (scope-id `{env}-{YYYY-MM-DD}`, optional `#2` suffix the same day, or a release tag for a release candidate) | `RTR: staging-2026-09-23: Regression Testing` · `RTR: v2.3.0-rc1: Regression Testing` |

The title above is the artifact's first line, so a reader finds a Plan or Run by matching that acronym in the provider's read call (`references/<provider>/test-management.md` §2). Where the artifact is a comment, the title is a Markdown heading (`## Acceptance Test Plan (ATP)` style in `artifact-lifecycle.md` §1).

> **No "ATP DRAFT" variant exists.** The pre-sprint pass (`/shift-left-testing`) authors the ATP at outline maturity onto the Story, under the same title grammar. `/sprint-testing` Stage 1 refines that artifact in place. The pre-sprint pass is marked by the tags `shift-left-reviewed` + `shift-left-{YYYY-MM-DD}` on the Story, not by a DRAFT title.

### 3.1 Supporting artifacts

| Artifact | Object | Title pattern | Example | Notes |
|---|---|---|---|---|
| **ATS** (per-Story) | test-case container | `ATS: {US_ID}: {story title}` | `ATS: 12345: Apply discount at checkout` | **mandatory, 1 per Story** (even with a single TC). **Product area inherited from the Story (mandatory)**. Every member TC carries the coverage edge to the Story; the container is how the Story's tests run together |
| **Later-run record** | comment | `ReTest: {US_ID}: {summary}` | `ReTest: 12345: Card payment after the account arrived` | one per later run of shift-right deferred cases (`sprint-testing/references/shift-right-deferral.md` §6); a bug's fix verification keeps `ReTest: {BUG_ID}: {summary}` |
| **Shift-right test plan** | task item | `Shift-Right Test Plan: {sprint}` (no ladder acronym) | `Shift-Right Test Plan: Sprint#30` | 1 per sprint (no sprint: per release or month), only when a Story was signed off with deferrals (`shift-right-deferral.md` §5) |
| **TS** (feature-level) | test-case container | `TS: {EPIC_ID\|module}: Validate {feature/module}` | `TS: 42: Validate Checkout` | groups TCs by feature/module for smoke / regression / feature grouping; **optional**; product area optional (may cross modules) |

> **ATS membership**: `TC ∈ ATS` is the container's membership operation, plus the TC's own coverage link to the Story written at create. Both are written and both are read back (`traceability-linking.md` §3-§4; the provider calls are `references/<provider>/traceability.md` §2, §4).

> **Decision B (ratified, rescoped 2026-08-21)**: the feature-level container keeps `Validate`, giving `TS: {scope}: Validate {feature}`. `Validate` therefore stays the grouping word at both the container layer and code `describe()`, consistent with the Naming Codex "Validate = group" law. The `TS:` prefix adds the object-type and altitude signal on top. The per-Story ATS does not use `Validate`: its descriptor is the story title.

> **Precondition** is text in the Test Case description and carries no ladder acronym: the former `PRC:` prefix is retired.

---

## 4. Comments over custom fields

Plans and Runs that describe a Story live as first-class artifacts attached to that Story (`comment` or plan/execution item, per provider), never as custom fields. Reasons: the artifact is append-only history the team can read in place, it needs no field the project may lack, and it avoids Story-field bloat. Containers are used where the provider already has the right object (ATS, RTP, TS). The provider realization of each row, including which rungs are real items and which are comments, is `references/<provider>/test-management.md`; that is the only place the difference is stated.

**Timing (D5, 2026-08-21):** pre-sprint the ATP exists as a comment at outline maturity (`/shift-left-testing`). `/sprint-testing` Stage 1 refines it in place and creates the ATS suite and the Test Cases.

**Results:** the ATR, STR and RTR comments summarise outcomes; each execution result is also recorded on its Test Case as a result comment (`references/<provider>/test-management.md` §5). Say "result recorded" in reports, and never "Test Run created" where the provider cannot create one.

---

## 5. What changed (migration map)

| Before the standard | Becomes | Why |
|---|---|---|
| `Test Plan: 123` (ATP) | `ATP: 123: {title}` (Story comment) | acronym grammar |
| `Test Results: 123` (ATR) | `ATR: 123: Story Testing` (Story comment) | acronym grammar + activity term |
| `QA: TestPlan: Regression S50` (strategy plan) | `STP: Sprint#30: Payments hardening` | folds the "strategy plan" into the Sprint altitude |
| `Regression: TP-50: Sprint 50 Regression` (exec) | `STR: Sprint#30: Regression Testing` | acronym grammar; "Sprint" comes from the scope-id |
| `Sanity: GX-101: Validate credit card payment` (suite) | `TS: 101: Validate credit card payment` | feature-level suites group by feature/module, not strategy; `TS:` prefix replaces the strategy word |
| `Suite: {STORY_ID}` (per-Story suite) | `ATS: {US_ID}: {story title}` | the `Suite:` prefix dies; the per-Story suite becomes the mandatory ATS coverage rung |
| (nothing) FTP/STP/STR | new artifacts at Feature & Sprint altitude | fills the ladder gaps (FTR and PRC were cut: FTR duplicated the STR; Precondition needs no ladder acronym) |

---

## 7. Decision log

- **A, ratified:** MTP Epic name = `QA Master Test Plan` (keeps the `QA ` process-epic family).
- **B, ratified:** feature-level Test Suite keeps `Validate`: `TS: {scope}: Validate {feature}` (the per-Story suite is the ATS).
- **C, ratified:** acronym-prefix grammar `{ACRONYM}: {scope}: {desc}` is the single standard for all Plans and Runs.
- **D, ratified:** a first-class artifact over a custom field for Story-level Plans and Runs (a structured comment where the provider has no plan item the tool can create, a plan item where it does); containers for ATS / RTP / TS. The per-provider realization is `references/<provider>/test-management.md`.
- **E, ratified:** Sprint scope-id = `Sprint#{N}` (e.g. `Sprint#30`). The STR title term is `Regression Testing`, not "Sprint Regression Testing", because "Sprint" is already in the scope-id: `STP: Sprint#30: Payments hardening` / `STR: Sprint#30: Regression Testing`.

### Amendments: Session A, 2026-08-21 (`.session/artifact-ladder-refactor/decisions.md`)

- **ATS added:** the per-Story Acceptance Test Suite, mandatory, third canonical Story artifact (ATC/ATP/ATR/ATS family). It is Set-first in Stage 1, and each member TC's `tests` link to the Story is the coverage backbone.
- **FTR and PRC cut:** FTR duplicated the STR; Precondition stays an entity but needs no ladder acronym.
- **Producers assigned:** MTP by `project-context` mode `test-plan` (the Epic description). FTP by `feature-test-planning` in `/sprint-testing`. STP by sprint-start find-or-create (`/sprint-testing` Session Start of the first ticket; `/regression-testing` fallback). STR by the sprint-close recap (first to arrive creates it).
- **ATP pre-sprint (D5):** the "ATP DRAFT" identity is dead. Pre-sprint the ATP is a Story comment at outline maturity, refined in `/sprint-testing` Stage 1.

### Amendment: RTP ratified 2026-09-15

- **RTP added to the ladder:** the long-lived Regression Test Plan now carries the ladder acronym, so it reads beside FTP / STP / ATP. There is one per project (or per module), a Test Suite titled `RTP: {PROJECT|module}: Regression Test Plan` in the project's Test Plan. `/test-documentation` produces it as the promotion target for every `regression-candidate` TC, and `/regression-testing` consumes it (the STR derives its test list from the RTP membership). It is the only Plan with no terminal.

### Amendment: RTR ratified 2026-09-23

- **RTR added to the ladder:** the Regression Test Results, the Runner the RTP row had left empty. It is one comment per regression verdict, `RTR: {scope-id}: Regression Testing`, with scope-id `{env}-{YYYY-MM-DD}` (optional `#2` suffix for a second verdict the same day) or a release tag for a release candidate (`RTR: v2.3.0-rc1: Regression Testing`). It is homed on the QA Master Test Plan bucket and carries its Test Environment. `/regression-testing` creates it BEFORE the CI trigger so the run's build link lands in it, posts the GO / CAUTION / NO-GO verdict, and finalises it. An environment re-run before the verdict reports into the same artifact; a re-run after a verdict is a NEW RTR, never an edited one. The native Test Run comes from CI's publishing where the provider cannot create one, and from the results import where it can (`references/<provider>/test-management.md` §5).
- **STR keeps its sprint-close role:** `STR: Sprint#{N}: Regression Testing` stays the recap of the sprint's results, created by whoever arrives first at sprint close. Every other regression run is an RTR.
- **`STP → RTP` roll-up REJECTED:** the RTP is a curated per-TC subset (only Candidate / Manual verdicts are promoted, Deferred never enters), so a sprint plan is not "part of" it. Regression membership is expressed per Test Case through suite membership plus the `regression-candidate` tag, never by chaining sprint plans into the RTP. The results side likewise has no roll-up.
- **CI write-back:** the target of a run's results is the Test Cases the run executed (a structured comment per `@atc` id, `test:sync`). Smoke and sanity runs never write into a regression RTR unless asked explicitly.
- Rationale, the six decisions and the rejected alternatives: `.context/ADR/ADR-0002-regression-run-record.md`.
