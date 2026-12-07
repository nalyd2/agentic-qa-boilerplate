# Traceability Linking

> **Purpose**: Record QA traceability (Story to Test Case coverage, Story to Bug causation, Story blocked by Bug) as real Azure DevOps work item links and Test Suite membership, not only as local declarations in session or spec files. Local declarations document what the author intended. The links are the operational source of truth: coverage views, audit trails and the `defect_reported → blocked` gate read them.
> **Use when**: a QA workflow binds a Story to a Test Case, files a defect against a Story, or blocks a Story on an open defect. Concretely: sprint-testing Stage 1 (suite and Test Cases), bug filing and blocking, test-documentation Test Case creation, regression-testing re-coverage. Re-run it whenever the coverage or defect graph changes mid-flight.
> **Companion references**: `ado-mcp-integration.md` (tool map, ids, the results limitation), `ado-publishing-gotchas.md`, `test-documentation/references/ado-test-management.md` (Test Plan / Suite / Test Case model).

---

## 1. Purpose + when to use

Traceability linking turns QA intent into a queryable graph in Azure DevOps. These touchpoints invoke it:

| Touchpoint | Moment | Link or membership created |
|---|---|---|
| `sprint-testing` | Stage 1: the Story's ATS (Test Suite) and its Test Cases are created | TC `tests` Story (the coverage edge), TC member of the ATS suite |
| `sprint-testing` | Stage 1: the ATP is written as a structured comment on the Story | no link (a comment on the Story) |
| `test-documentation` | Test Case created or promoted for a Story | TC `tests` Story, TC added to the ATS and, when promoted, to the RTP suite |
| `test-documentation` | Test documented for a discovery-driven gap (no Story) | TC `tests` its coverage Tech Story (`discovery-driven-doctrine.md` §3), same edge a Story takes |
| `sprint-testing` | Defect found during in-sprint QA of a Story | Bug `related` Story |
| `sprint-testing` | QA blocks a Story on an open defect (`defect_reported → blocked` gate) | Bug is a `predecessor` of the Story |
| `regression-testing` | Existing Test Case re-bound to a Story for a regression cycle | TC `tests` Story (verify it exists), TC in the RTP suite |

`shift-left-testing` creates no link: the pre-sprint ATP is written as a comment on the Story (`artifact-lifecycle.md` §1).

Skip the phase only when there is no relationship to record (an exploratory session with no Story under test and no defect filed), and still record `no_links: true` in the workflow output so the consumer knows the phase ran.

---

## 2. Link types: stable names, no catalog

`wit_work_item_link_write` takes a `type`. The values this methodology uses are the Azure DevOps built-in link types, so there is no workspace catalog to sync and no slug to resolve:

| `type` | Meaning | Used for |
|---|---|---|
| `tests` | The item `tests` the target (TC to Story) | Coverage edge, written on the Test Case |
| `tested by` | The item is `tested by` the target (Story to TC) | The same edge, written on the Story |
| `parent` / `child` | Hierarchy | Task under Story, Story under Epic |
| `related` | Symmetric reference | Bug found against a Story; fallback only (§6) |
| `predecessor` / `successor` | Dependency, direction carries meaning | Open Bug blocks a Story (§3) |

If the server rejects a `type`, read the error, do not substitute a different type silently, and apply §6. The tool lists the values it accepts; never invent one.

---

## 3. QA link catalog

| Edge | Source → Target (`type` on source) | Required | When to create |
|---|---|---|---|
| Coverage | TC → Story (`tests`) | **REQUIRED**, mandatory per TC | At TC creation. `testplan_test_case_write create` with `testsWorkItemId: <story id>` writes it as part of the create; verify it (§4). A TC without it has no path to its Story. |
| Membership | TC ∈ ATS suite | **REQUIRED** | `testplan_test_suite_write add_test_cases` with the ATS `suiteId` and `testCaseIds`. Suite membership is not a work item link (§9). |
| Defect causation | Bug → Story (`related`) | **REQUIRED** | When a defect is filed against a Story under test. `related` is symmetric, so the Bug's title and the Story reference carry the meaning. |
| Blocking | Story gets the Bug as `predecessor` | **REQUIRED** | When QA blocks a Story on an open defect. The Bug must close first: it is the Story's predecessor. Direction verified (§4). |
| Hierarchy | Story → Epic (`parent`) | Optional | Created with the item; not a QA edge. |

> **Two-layer model (binding).** The graph lives in two layers that are not interchangeable:
>
> 1. **Work item links** (§2): TC `tests` Story is the coverage edge; Bug links carry causation and blocking.
> 2. **Test Plan structure**: the Story's ATS suite and the project's RTP suite hold Test Cases by membership. Suite membership organises execution; it contributes no coverage on its own.
>
> **Coverage cascade (how a TC resolves to its Story).** `TC → Story` (`tests`) first. If the TC has none, it is in no ATS either, so it is an **ORPHAN** and the repair is the missing `tests` edge. There is no indirect coverage through a container: the ATS is organisation, the direct edge is coverage.
>
> **The ATS (Acceptance Test Suite), per Story.** A static Test Suite named `ATS: {US_ID}: {story title}` in the Test Plan (`AZURE_DEVOPS_TEST_PLAN_ID`), mandatory per Story even for one TC. It holds all the Story's TCs, so the Story's tests can be run and read together.
>
> **ATP and ATR have no work item.** The ATP and ATR are structured comments on the Story (`## Acceptance Test Plan (ATP)`, `## Acceptance Test Results (ATR)`), so there is no ATP→Story or ATR→Story link. Per-execution results live on each Test Case as a result comment (`ado-mcp-integration.md` §7).
>
> **Results have no roll-up edge.** Nothing sums per-Story outcomes into a sprint recap. A sprint report is a recap authored from the per-Story ATRs and the CI build results (`testplan_show_test_results_from_build_id`), never an aggregate the tracker maintains.

---

## 4. Directionality + mandatory verification

Test links are asymmetric: the Story has a forward `Tested By` relation and the Test Case has the reverse `Tests` relation. The server stores one edge and shows both ends.

**Every link-create is followed by a read-back.** Call `wit_work_item get` with `expand: relations` on the Test Case and confirm its relations include the reverse tested-by relation (`Microsoft.VSTS.Common.TestedBy-Reverse`) pointing at the Story id; the Story's own relations carry the forward one (`Microsoft.VSTS.Common.TestedBy-Forward`) pointing at the TC. State the check as that raw relation, never as a sentence about "outward" and "inward": the phrases can be read either way, the relation name cannot.

For Bug edges, read both ends. A Bug linked `related` appears in the Story's relations as a related link. For blocking, read the Story's relations and confirm the Bug is in its predecessor relation and not its successor relation; when it is reversed, fix it per the repair below.

A mismatch on any asymmetric edge is flagged. **Repair is always four steps, in this order**: read the relation, `unlink` it (`wit_work_item_link_write` action `unlink`), `link` it the right way round, read back. Never a two-step "just add the right one": the server rejects a second link between the same pair of the same type.

**A per-edge check cannot see the failure that matters.** An inverted or missing coverage edge is invisible on one Story: the Story looks linked, the coverage view is merely empty, and nothing reports it. It shows up only in aggregate, which is why the sweep in §10 exists and runs at least once per engagement, not only per Story under test.

---

## 5. One link per call, never batched

Create exactly one link per `wit_work_item_link_write` call (the `updates` batch of that tool is not used for QA edges). One edge, one read-back, then the next. A batch defeats the per-edge check in §4 and makes a half-applied failure unattributable.

---

## 6. Fallback degradation

When the server rejects a required `type` (or the process template lacks it), degrade to `related`:

1. Create the link with `related`.
2. Tell the user verbatim: the affected work item ids, the intended semantic and the lost direction.
3. Record `link_degraded: <type> → related` in the workflow output and in the traceability matrix (§7), so a downstream consumer (coverage report, block gate) skips or flags these edges.
4. Recommend that a project administrator enable the missing link type, then re-run this phase.

`related` is symmetric, so **direction is lost**. Never use `related` silently for a blocking or coverage edge: a consumer that reads only `tests` or `predecessor` drops the edge, and the `defect_reported → blocked` gate fails to detect the block. Degradation is always loud.

---

## 7. Traceability matrix output (audit trail)

After all links exist and each direction is verified, show the matrix to the user:

```markdown
## Traceability matrix — #{story id}

| From | To | Link | Verified direction | Source touchpoint |
|---|---|---|---|---|
| #{tc id} | #{story id} | `tests` | yes | test-documentation: Test Case created for Story |
| #{tc id} | suite {ats id} | membership | yes | sprint-testing: Stage 1 ATS |
| #{bug id} | #{story id} | `related` | yes | sprint-testing: defect filed against Story |
| #{bug id} | #{story id} | `predecessor` | yes | sprint-testing: QA block on open defect |

### Degradations (if any)
- none | #{story} → #{bug} degraded from `predecessor` to `related`: direction lost; the block gate cannot read this edge
```

"Verified direction" is `no` only for symmetric types (`related`). Every asymmetric edge must read `yes` before hand-off, or it has not passed §4.

---

## 8. Touchpoint map: which skill creates which link, when

```
test-documentation
  └─ Test Case created or promoted for a Story
        → TC tests Story                       [tests]   testsWorkItemId at create, or wit_work_item_link_write
        → TC added to the Story's ATS suite    [membership]  testplan_test_suite_write add_test_cases
        → TC added to the RTP suite (promotion only)       testplan_test_suite_write add_test_cases
        (No automation link: @atc('<test case id>') makes the TC the automated test, test-automation step 6.)
        (A discovery-driven Test anchors to a coverage Tech Story instead of a Story:
         its `tests` edge to the Tech Story is the coverage one, discovery-driven-doctrine.md §3.)

sprint-testing
  ├─ Stage 1: ATS suite created for the Story (mandatory, even for 1 TC), TCs created with testsWorkItemId
  ├─ Stage 1: ATP written as a comment on the Story
  ├─ defect found during QA of Story
  │     → Bug related Story                    [related]
  └─ QA blocks Story on open defect (defect_reported → blocked gate)
        → Bug is predecessor of Story          [predecessor]

regression-testing
  └─ existing Test Case re-bound for a regression cycle
        → verify TC tests Story; TC in the RTP suite
```

Edges are created when their artifact is created: the TC edge and suite membership on TC creation, the Bug edge on bug filing, the predecessor edge on the QA block. The coverage and membership distinctions are in §3, and the membership writes are in §9.

---

## 9. Test Suite membership

`TC ∈ ATS` is **suite membership**, written with `testplan_test_suite_write` action `add_test_cases` (`planId`, `suiteId`, `testCaseIds`). It is not a work item link and does not change the Test Case's relations. Verify it by reading the suite back: `testplan` action `list_cases` with the `suiteId` and confirm the TC ids.

Two writes per Test Case, both required, both checked: the coverage edge (§3, `tests` Story) and the suite membership. Neither registers the other: a TC in the ATS with no `tests` edge is uncovered; a TC with the edge but outside the ATS is covered but not runnable with its siblings.

Suite names resolve by search, not by hand-typed id: `testplan list_suites` and match the exact title `ATS: {US_ID}: {story title}`. Find-or-create: create only when no suite with that title exists in the plan.

---

## 10. Traceability verification: the three-edge check

A verification that reads one edge and logs "traceability verified" for all three is a false pass. The explicit check, per Story:

```
[ISSUE_TRACKER_TOOL] wit_work_item get {STORY_ID} expand=relations      # expect: one tested-by forward relation per TC
[ISSUE_TRACKER_TOOL] wit_work_item get {TC_ID}    expand=relations      # expect: the tests (reverse) relation pointing at the Story
[TMS_TOOL]           testplan list_cases {planId} {ATS suiteId}          # expect: the same TC ids as the Story's tested-by relations
```

**The rule.** Traceability is verified only when the Story's tested-by list, the TCs' reverse relations and the ATS membership agree. A TC missing from any one of the three is a **FAIL** of this check, not a warning.

**Project-wide sweep (run it once per engagement).** A per-Story gate structurally cannot see an inconsistency that exists only in aggregate. Use WIQL through `wit_query` action `wiql` to list the project's Stories and Test Cases, then compare in memory: every Test Case has a `tests` relation, every Story with Test Cases has an ATS suite, and every suite member is related to a Story. The sweep keeps going past a work item it cannot read, so one permission error does not hide the rest of the worklist, and it ends with a repair worklist (ids, missing edge) the person approves before any write (`test-documentation` mode `repair-traceability`).

---

## Hard rules

Each one is stated with its reason in the section it points to.

- Use the Azure DevOps link `type` values of §2 and never invent one; on a rejected type, degrade loudly (§6).
- Create one link per call and verify each by reading the relations back (§5, §4).
- State and verify the coverage direction as the raw relation (`TestedBy-Reverse` on the Test Case), never as a phrase (§4).
- Repair a wrong direction by unlinking first, then linking, then reading back (§4).
- Do not conclude a project's traceability is sound from per-Story checks alone: run the aggregate sweep at least once (§10).
- Coverage is the direct `tests` edge. Suite membership organises execution and covers nothing (§3).
- Create the per-Story ATS even for a single TC (§3).
- Run the three-edge check before logging "traceability verified" (§10).
