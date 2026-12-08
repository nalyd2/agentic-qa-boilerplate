# TMS Architecture: Entity Model and Traceability

The reference for the TMS entities, their fields, their links and the order to create them in the tracker. Read it when creating any artifact, validating traceability or fixing broken links.

> **Before publishing any TMS entity body (ATP, ATR, result record, Test Case description)**, read `../../agentic-qa-core/references/<provider>/publishing-gotchas.md`. It covers what breaks at publish: rich text versus plain fields (HTML on Azure DevOps, ADF on Jira), steps versus description, and verifying after the write.

---

## 1. The entities

Every QA-tested user story produces four artifact types plus its Test Cases. The model is provider-neutral; which object realizes each row is `../<provider>`-selected and stated once in `../../agentic-qa-core/references/<provider>/test-management.md`.

| Entity | Full name | Purpose | When created | Where the content lives (the tracker) |
|--------|-----------|---------|--------------|----------------------------------------|
| **US** | User Story / Backlog item | The requirement under test | Pre-QA | `User Story` work item: description + acceptance criteria |
| **ATP** | Acceptance Test Plan | Approach, risk analysis, AC-to-TC coverage. Contains the Test Analysis. | Content pre-sprint (shift-left); finalized in `/sprint-testing` Stage 1 | Comment `## Acceptance Test Plan (ATP)` on the Story |
| **ATR** | Acceptance Test Results | Execution results, findings, evidence. Contains the Test Report. | Stage 1 (created early), filled Stage 3 | Comment `## Acceptance Test Results (ATR)` on the Story |
| **ATS** | Acceptance Test Suite | Per-Story static Test Suite holding ALL the Story's TCs (even one). Mandatory per Story. | Stage 1 / Stage 4 (find-or-create, Set-first) | Test Suite `ATS: {US_ID}: {story title}` in the Test Plan |
| **TC** | Test Case | Individual test: precondition + action + expected. | Stage 4 (Documentation), or Stage 1 when `tc_creation_stage` says so | `Test Case` work item |

### Container (load-bearing)

| Entity | Container | Notes |
|--------|-----------|-------|
| **US** | `User Story` work item (id = integer) | |
| **ATP** | Structured comment on the Story | Heading `## Acceptance Test Plan (ATP)`, one comment per Story, updated in place by its author; a revision after execution starts is a new dated comment |
| **ATR** | Structured comment on the Story | Heading `## Acceptance Test Results (ATR)`, written at the end of execution. Per-TC result records are recorded on the Test Cases (`../../agentic-qa-core/references/<provider>/integration.md` §7) |
| **TC** | `Test Case` work item | Coverage edge `tests` Story; area path = the Story's module |
| **ATS** | Static Test Suite | Name is the key for find-or-create |
| **TS (feature grouping) / RTP** | Static Test Suites in the same Test Plan | `TS:` is optional grouping (smoke / regression); the RTP holds promoted regression TCs |

What follows:

- There is no ATP or ATR work item: they are comments, so there is no Story-to-ATP or Story-to-ATR link to maintain, and nothing to fall back to.
- The ATR is a narrative and a table. The native Test Runs (for CI) come from the pipeline's JUnit publish; the MCP cannot create them (`test-management.md` §5).
- The title grammar (`ATS: {US_ID}: {story title}`, the two comment headings) is stable: find-or-create searches by exact title or heading.

---

## 2. Required fields per entity

### User Story (pre-existing)

| Field | Required | Notes |
|-------|----------|-------|
| Id | Yes | Integer, auto-assigned |
| Title | Yes | |
| Acceptance Criteria | Yes | Testable conditions |
| Tested-by relations | Yes (once TCs exist) | One per TC, the coverage edge seen from the Story |
| ATP / ATR comments | Yes (once they exist) | Found by heading in `list_comments` |

### ATP (comment)

| Section | Required | Value source |
|---------|----------|--------------|
| Heading | Yes | `## Acceptance Test Plan (ATP)` |
| Story reference | Yes | `#{US_ID}` |
| Test Coverage | Yes | AC-to-TC mapping table |
| Test Analysis | Yes | Approach, risks, test data, scenarios |
| Results reference | Yes (after ATR exists) | Pointer to the ATR comment |

### ATR (comment)

| Section | Required | Value source |
|---------|----------|--------------|
| Heading | Yes | `## Acceptance Test Results (ATR)` |
| Story reference | Yes | `#{US_ID}` |
| Test Coverage | Yes | Same AC-to-TC view as the ATP, with results |
| Test Report | Yes | Session summary, env, findings, evidence |

### ATS (suite)

| Field | Required | Value source |
|-------|----------|--------------|
| Name | Yes | `ATS: {US_ID}: {story title}` |
| Plan | Yes | the project's plan or container |
| Test Cases (membership) | Yes | ALL the Story's TCs (even one) |

### TC

| Field | Required | Value source |
|-------|----------|--------------|
| Id | Yes | Auto-generated (e.g., `12346`); also the `@atc` id |
| Title | Yes | `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` |
| Acceptance Criterion | Yes | Which AC this TC covers (1:N from TC side), in the Description and the ATP matrix |
| Coverage edge | Yes | `tests` Story (the coverage edge at create) |
| ATS membership | Yes | Member of the Story's ATS suite |
| Precondition | Yes | Environment, login state, test data, DB state |
| Specification | Yes | Steps field (manual) or Gherkin in the Description (candidate) |
| Result | Yes | Latest `## Test Result:` comment: `NOT RUN` / `PASSED` / `FAILED` |
| Lifecycle | Yes | `the lifecycle state` + `the automation status` + tags (`tms-conventions.md` §5) |
| Priority | Yes | 1 to 4 |
| Tags | Yes | At least one scope tag (`regression` almost always) |
| Area path | Yes | Affected product module |
| Automation candidate | Yes | `automation-candidate` tag when on the Candidate path |

---

## 3. Entity relationships

```
+----------------------------------------------------------------------+
|                                                                      |
|   User Story (#12345)                                                |
|     |                                                                |
|     +--- tested by ---> TC-1, TC-2, ... TC-N   <- THE coverage edges |
|     |                     (each TC: `tests` Story)                   |
|     +--- comment: ATP   (approach, AC-to-TC matrix)                  |
|     +--- comment: ATR   (results, findings)                          |
|                                                                      |
|   Test Plan (the project's plan or container)                              |
|     +--- ATS: 12345: <story title>  (suite)                          |
|     |       +-- membership: TC-1 ... TC-N (ALL the Story's TCs)      |
|     +--- RTP: ...  (suite, promoted regression TCs only)             |
|                                                                      |
|   Coverage truth: the TC `tests` Story relation. Suite membership    |
|   organises execution and covers nothing.                            |
|   Resolution: TC -> Story (`tests`) else ORPHAN.                     |
+----------------------------------------------------------------------+
```

### Cardinality

| From | To | Cardinality | Edge |
|------|----|-------------|------|
| US | TC | 1:N | `tests` / `tested by`: the coverage edge |
| US | ATS | 1:1 | by title (`ATS: {US_ID}: ...`) |
| ATS | TC | 1:N | suite membership |
| US | ATP, ATR | 1:1 each | comments on the Story |
| TC | AC | N:1 (or N:M) | TC covers one or more ACs |
| RTP | TC | 1:N | suite membership, promoted TCs only |

Traceability means that from the Story you can navigate to its TCs, its ATS, ATP and ATR, and from any TC back to the Story. A TC with no `tests` edge is an ORPHAN.

---

## 4. Traceability rules

### Mandatory links

| Entity | Required link | Type | When to set |
|--------|---------------|------|-------------|
| **ATS** | Plan | Created inside the plan | At creation (Set-first: before the first TC) |
| **ATS** | each TC | Suite membership (`add_test_cases`) | At TC creation |
| **ATP** | User Story | Comment on the Story | At creation |
| **ATR** | User Story | Comment on the Story | At creation |
| **TC** | User Story | `tests` | At creation (the coverage edge) |
| **TC** | ATS | Suite membership | At creation |
| **TC** | Acceptance Criterion | AC reference in Description and ATP matrix | At creation |

A TC missing its `tests` edge or its ATS membership is broken: repair it with `test-documentation` mode `repair-traceability`. Slug-free mechanics and direction checks live in `../../agentic-qa-core/references/traceability-linking.md` §3, §4, §9.

### Validation checklist (before marking Complete)

- [ ] ATS exists and holds ALL the Story's TCs
- [ ] The Story's relations list a tested-by entry for every TC
- [ ] Every TC has the `tests` relation pointing at the Story (read back)
- [ ] The ATP comment exists and maps all ACs to TCs
- [ ] The ATR comment exists and reflects execution results
- [ ] The ATP and ATR reference each other

---

## 5. Creation and linking order

Create the artifacts in a fixed sequence. Creating TCs before the ATS leaves TCs outside any suite.

```
Step 1. Find-or-create the Story's ATS suite (mandatory, even for one TC)
Step 2. Find-or-create the ATP comment on the Story
        (pre-sprint the ATP content is written by shift-left; Stage 1 of /sprint-testing
        finalizes it; create here only when module-driven and no Story ATP exists)
Step 3. Create the ATR comment (skeleton; filled after execution)
Step 4. For each TC (as Stage 4 progresses):
        Create TC with the coverage edge = the Story id (coverage edge)
        -> add the TC to the ATS (add_test_cases)
        -> record the AC it covers in the Description and the ATP matrix
        -> read the TC back (relations) and list the suite to verify both
Step 5. Update the ATP matrix and the ATR from the ATS membership
        (the ATS holds ALL the Story's TCs; the matrix consumes that list).
```

Why this order: the ATS first, because TC creation adds each TC to it; the ATP before TCs, because the design precedes the cases; the ATR skeleton early, because the report is filled progressively; TCs last, because by then the edges can be written at creation.

### Pseudocode: full sequence

```
[TMS_TOOL] action=list_suites planId=...                    # find-or-create ATS
[TMS_TOOL] membership write action=create planId=... parentSuiteId=... name="ATS: {US_ID}: {story title}"

[ISSUE_TRACKER_TOOL] action=list_comments id={US_ID}             # find-or-create ATP / ATR by heading
[ISSUE_TRACKER_TOOL] comment write action=add workItemId={US_ID} format=Markdown text="## Acceptance Test Plan (ATP) ..."

[TMS_TOOL] case write action=create project=... title={per naming convention} priority=...
    areaPath={Story area} iterationPath={Story iteration} the coverage edge={US_ID}
[TMS_TOOL] membership write action=add_test_cases planId=... suiteId={ATS id} testCaseIds=[{TC_ID}]
```

---

## 6. Naming conventions (canonical)

| Entity | Pattern | Example |
|--------|---------|---------|
| User Story | work item id | `12345` |
| ATP | comment heading | `## Acceptance Test Plan (ATP)` |
| ATR | comment heading | `## Acceptance Test Results (ATR)` |
| ATS | `ATS: {US_ID}: {story title}` | `ATS: 12345: Apply discount at checkout` |
| TS (optional, feature-level) | `TS: {EPIC id\|module}: Validate {feature}` | `TS: 12300: Validate checkout` |
| TC (TMS title) | `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` | `12345: TC1: should grant access when credentials are valid` |
| TC (code / ATC) | `{US_ID}: should <behavior> when <condition>` | `12345: should display error when password is incorrect` |

Rules:

1. ATS names always include the User Story id, which makes them searchable, unique per story and impossible to confuse across stories. The feature-level `TS:` is the only suite that scopes to an Epic or module instead.
2. TC names follow `{US_ID}: TC#: should ...`. `CORE` is the expected outcome (verb + object after `should`, e.g., `grant access`, `reject login`). `CONDITIONAL` is the optional connector clause (`when …` / `if …`) plus an optional `given …` precondition. The prefix is ALWAYS the User Story id, and suite membership is never baked into the title.
3. Code-side ids match the TMS-generated id exactly. The `@atc('12346')` decorator uses the Test Case's work item id, not an invented module prefix.
4. Module prefixes (e.g., `AUTH-`, `ORD-`) are a display convention only (suite names). They are not the canonical id.

---

## 7. Completed User Story view

When all In-Sprint Testing stages are complete, the Story looks like this:

```
User Story: #12345, <Story Title>

Related work (tested by): TC-1, TC-2, TC-3, TC-4          <- coverage edges
Comments: ATP (## Acceptance Test Plan), ATR (## Acceptance Test Results)

ATS (ATS: 12345: Apply discount at checkout)
  Test Cases: TC-1, TC-2, TC-3, TC-4          (membership, ALL the Story's TCs)

ATP (comment)
  Test Analysis: [filled]
  Test Coverage: AC1 -> TC-1; AC2 -> TC-2; AC3 -> TC-3, TC-4
  Results:       see the ATR comment

ATR (comment)
  Test Report:   [filled]
  Test Coverage: AC1 -> TC-1 PASSED; AC2 -> TC-2 PASSED; AC3 -> TC-3 PASSED, TC-4 FAILED

Test Cases (each: `tests` Story, member of the ATS)
  TC-1 | PASSED | AC1 | should <behavior> when <condition>
  TC-2 | PASSED | AC2 | should <behavior> when <condition>
  TC-3 | PASSED | AC3 | should <behavior> when <condition>
  TC-4 | FAILED | AC3 | should <behavior> when <condition>
```

### Completeness criteria

A User Story is fully documented when:

0. The ATS exists and holds ALL the Story's TCs.
1. The ATP comment exists and is complete.
2. The ATR comment exists and is complete.
3. Every TC has a result (`PASSED`, `FAILED`, or `NOT RUN` with its reason line). `PASSED` / `FAILED` only when the TC was observed in the environment its precondition names; a code read, a green CI run, a local stack or another environment leaves it `NOT RUN` (`../../agentic-qa-core/references/discovery-driven-doctrine.md` §5).
4. Every AC has either at least one **documented** TC OR an explicit Deferred note in the prioritization report. The documented TC set is intentionally sparse: only the regression-worthy scenarios (Candidate + Manual) are persisted. The wide 1:N derivation happened upstream (in `/sprint-testing` planning + exploration), and most of it is correctly Deferred (no TMS TC). Do NOT inflate documentation to "N TCs per AC"; that is a design/execution concern, not a documentation one.
5. Where a regression-worthy scenario IS persisted, its TC is technique-shaped: a documented boundary TC uses BVA values, a documented state TC covers the transition, and so on (`../../agentic-qa-core/references/test-design-doctrine.md`). Technique governs the SHAPE of what you document, not how MUCH you document.
6. Every TC has the `tests` edge and is a member of the ATS.

Any failing criterion means the story is not ready to close QA.

---

## 8. TC lifecycle

The lifecycle (Draft, In Design, Ready, Manual, Candidate, In Automation, Pull Request, Automated, Deprecated), its mapping to `the lifecycle state`, `the automation status` and tags, and the rules are in `tms-conventions.md` §5. Read the Test Case type's states with `[ISSUE_TRACKER_TOOL]` action `get_type` before writing one; a state that is not in the type does not exist in the project.

Rules:
- No stage can be skipped. Draft goes through In Design before Ready; Ready cannot go straight to Automated.
- Backward moves are one stage at a time, plus "any stage to Deprecated".
- Manual is not a dead end: a Manual TC can later become Candidate or Automated if ROI changes.

---

## 9. Pseudocode: common entity operations

All operations use `[TMS_TOOL]` for containers and Test Cases and `[ISSUE_TRACKER_TOOL]` for work items, comments and links (`../../agentic-qa-core/references/<provider>/integration.md` §3). The code blocks below are written on the Azure DevOps vocabulary as an example of shape; the provider reference gives the real calls.

### List and read

```
[TMS_TOOL]           [TMS_TOOL] action=list_suites planId=...                    # ATS and RTP suites
[TMS_TOOL]           [TMS_TOOL] action=list_cases planId=... suiteId={ATS id}    # TCs of the Story
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=get id={TC_ID} expand=relations       # one TC with its edges
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] action=list_comments id={US_ID}              # ATP, ATR, result records
```

### Parallel TC creation (default for N > 10)

With more than 10 TCs, creating them serially fills the orchestrator's context with raw responses. Shard the list into chunks of about 5-10 TCs per subagent, with at most 10 subagents in total. The orchestrator pre-creates the ATS and the ATP comment (Phase 3 §Linking order, steps 1-3) **before** dispatching. Only the per-TC writes run in parallel; the closure (updating the ATP matrix and the ATR from the ATS membership) runs after aggregation. SKILL.md §Subagent Dispatch Strategy has the per-phase pattern table.

**Sharding rule**: `ceil(N / 10)` subagents, each handling roughly equal-sized chunks. If `N > 100`, chunks must be larger than 10 each (the cap is on subagent count, not chunk size). Each dispatch follows the 7-component briefing format in `.agents/skills/agentic-qa-core/references/briefing-template.md`.

Briefing (7 components):

```
Goal: Create <K> Test Case work items in project <the project> for chunk <I>/<TOTAL>, each with the coverage edge to Story <STORY_ID> (the coverage edge), add each to the Story's ATS suite <ATS_ID>, and return their work item ids.

Context docs:
  - .session/test-documentation/<scope>/ (session contract artifact: the TC designs Phase 1-2 wrote; the definitions for this chunk live here, NOT in test-specs/, which holds ids only)
  - .agents/skills/test-documentation/references/tms-architecture.md (TC body shape, naming, linking order)
  - .agents/skills/test-documentation/references/field-mapping.md §4 (Description template)

Project Standards (auto-resolved): pulled from .agents/skills/REGISTRY.md per skill-resolver protocol

Skills to load: none (the selected tracker tool is called directly; contract in `../../agentic-qa-core/references/<provider>/integration.md`) 

Exact instructions:
  1. For each TC in the chunk:
     a. [TMS_TOOL] case write action=create: project=<the project>, title="{per TC naming convention}", priority, areaPath and iterationPath from the Story, the coverage edge=<STORY_ID>, steps for a Manual TC.
     b. Capture the returned work item id as <TC_ID>.
     c. [ISSUE_TRACKER_TOOL] update action=update: id=<TC_ID>, fields = Description (full template per field-mapping.md §4), Tags, the automation status.
     d. [TMS_TOOL] membership write action=add_test_cases: planId, suiteId=<ATS_ID>, testCaseIds=[<TC_ID>].
     e. [ISSUE_TRACKER_TOOL] action=get: id=<TC_ID>, expand=relations; confirm the tests relation to <STORY_ID>.
  2. Verify area path landed on every created TC (mandatory field, never leave one empty).

Report format:
  JSON array per TC:
  [
    {
      "tc_local_id": "<spec id>",
      "work_item_id": 12346,
      "in_ats": true,
      "tests_story": true,
      "errors": []
    },
    ...
  ]
  Trailing summary: { "chunk": <I>, "created": K, "failed": 0|N, "duration_seconds": <int> }

Rules:
  - Do NOT modify the ATS suite itself, the ATP or the ATR; only add new TCs to them.
  - On a transient server error: retry with exponential backoff up to 3 times, then mark the TC as failed and continue with the rest of the chunk.
  - On a validation error (4xx other than throttling): stop the chunk and report partial state.
  - Critical Rule #8 (File Operations): never create a duplicate silently. If a TC with the same title already exists in the ATS, report and skip.
  - The MCP cannot create Test Runs or record Test Results; do not attempt it.
```

#### Aggregation in the main thread

After all parallel subagents return, the orchestrator:

1. Concatenates the JSON arrays into a single creation report.
2. Sums totals (created / failed) and computes per-chunk duration.
3. Feeds the work item id list into the ATP matrix update (this section §4 + §5 step 5).
4. If any chunk reported `failed > 0`, surfaces the failed TCs to the user before the matrix update. It does NOT auto-retry across chunks; the user decides retry / skip / abort per the error protocol in `agentic-qa-core/references/orchestration-doctrine.md`.

#### Fallback to serial (N <= 10)

For N <= 10 TCs, create inline, because the dispatch overhead is not justified. The serial flow of `field-mapping.md` §2 and §5 remains canonical, and it is also the procedure each parallel subagent runs for its chunk.

### Update

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=update workItemId={US_ID} commentId={ATP comment id} format=Markdown text={updated ATP}
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add workItemId={TC_ID} format=Markdown text="## Test Result: PASSED ..."
        # PASSED only when observed in the environment its precondition names (doctrine §5); else NOT RUN + reason
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update id={TC_ID} fields={the tag or label field, AutomationStatus}
        # Candidate stage only after the person signed the verdict (tms-conventions.md §9 "The ROI comment")
[TMS_TOOL]           [TMS_TOOL] case write action=update_steps id={TC_ID} steps=[...]
```

### Verify traceability

The three-edge check of `../../agentic-qa-core/references/traceability-linking.md` §10: the Story's tested-by list, each TC's `tests` relation, and the ATS membership must agree. Expected output: all three agree. If any link is missing, apply the fixes in §10 below.

---

## 10. Fixing broken traceability

Common failure modes and their fixes:

| Issue | Fix |
|-------|-----|
| TC has NO path to its Story (no `tests` relation) | **The actual defect**, an ORPHAN. Write the edge (`[ISSUE_TRACKER_TOOL] link write` `link`, `type: tests`), read it back |
| Story has no ATS | Create `ATS: {US_ID}: {story title}`, add ALL the Story's TCs |
| TC not a member of the Story's ATS | `[TMS_TOOL] membership write` `add_test_cases` |
| Edge points the wrong way | Unlink, link the right way, read back (`traceability-linking.md` §4) |
| ATP or ATR comment missing | Add it from the session artifacts; never invent results |
| TC name doesn't follow convention | Rename to `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` |
| ATS name wrong | Rename the suite to `ATS: {US_ID}: {story title}` |
| TC has no AC reference | Identify which AC it covers and add the reference to the Description and the ATP matrix |

Procedure:

1. Run the three-edge check and read the gap list.
2. For each issue, apply the fix above (one write, one read-back).
3. Re-run the check to confirm all links are resolved.
4. Log what was fixed in a comment on the User Story for the audit trail.

---

## 11. Provider realization

| Generic concept | Azure DevOps | Jira |
|-----------------|--------------|------|
| Test Case id | work item id (integer) | issue key (`PROJ-101`) |
| Test Case type | `Test Case` work item | `Test` issue |
| Plan container | the project's Test Plan | `Test Plan` issues plus `Test Set` containers |
| ATP / ATR | structured comments on the Story | `Test Plan` / `Test Execution` issues (Story custom field or comment as the declared fallback) |
| ATS | static Test Suite per Story | `Test Set` issue per Story |
| Results | CI JUnit publish (native run) plus recorded entries | Xray results import into an existing Execution; without Xray, the Test Status field plus a comment |
| Tooling | MCP server `azure-devops` | `/acli` and `/xray-cli` |

Full mechanics: `../../agentic-qa-core/references/azure-devops/test-management.md` and `../../agentic-qa-core/references/jira/test-management.md`. The naming conventions, linking order and traceability rules above apply unchanged on both.

Other TMS tools (Coda, TestRail) implement the same entity model with different object types. The naming conventions, linking order and traceability rules above apply unchanged.
