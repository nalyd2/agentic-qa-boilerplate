# Azure DevOps traceability mechanics

> Purpose: how the neutral traceability doctrine (`../../traceability-linking.md`) is realized on Azure DevOps: the link `type` values, the direction check, the Test Suite membership call, the degradation path and the verification calls. Loaded only when the project selects `issue_tracker: azure-devops`.
> Use when: a QA workflow creates a coverage edge, a Bug edge or a blocking edge, promotes a Test Case into a suite, or runs the three-edge check.
> Companion references: `integration.md` (tool map, ids), `publishing-gotchas.md`, `test-management.md` (Test Plan / Suite / Test Case model), `../../../test-documentation/references/azure-devops/test-management.md`.

---

## 1. Link types: stable names, no catalog

`wit_work_item_link_write` takes a `type`. The values this methodology uses are the Azure DevOps built-in link types, so there is no workspace catalog to sync and no slug to resolve:

| `type` | Meaning | Used for |
|---|---|---|
| `tests` | The item `tests` the target (TC to Story) | Coverage edge, written on the Test Case |
| `tested by` | The item is `tested by` the target (Story to TC) | The same edge, written on the Story |
| `parent` / `child` | Hierarchy | Task under Story, Story under Epic |
| `related` | Symmetric reference | Bug found against a Story; fallback only (§5) |
| `predecessor` / `successor` | Dependency, direction carries meaning | Open Bug blocks a Story (§2) |

If the server rejects a `type`, read the error, do not substitute a different type silently, and apply §5. The tool lists the values it accepts; never invent one.

## 2. The QA edges on this provider

| Edge | Write | Required | When |
|---|---|---|---|
| Coverage | TC → Story (`tests`) | **REQUIRED**, one per TC | At create: `testplan_test_case_write create` with `testsWorkItemId: <story id>`; verify (§3). A TC without it has no path to its Story. |
| Membership | TC ∈ ATS suite | **REQUIRED** | `testplan_test_suite_write add_test_cases` with the ATS `suiteId` and `testCaseIds` (§4). Suite membership is not a work item link. |
| Defect causation | Bug → Story (`related`) | **REQUIRED** | When a defect is filed against a Story under test. `related` is symmetric, so the Bug's title and the Story reference carry the meaning. |
| Blocking | Story gets the Bug as `predecessor` | **REQUIRED** | When QA blocks a Story on an open defect: the Bug must close first. Direction verified (§3). |
| Hierarchy | Story → Epic (`parent`) | Optional | Created with the item; not a QA edge. |

**No ATP or ATR link exists on this provider.** The ATP and ATR are structured comments on the Story (`## Acceptance Test Plan (ATP)`, `## Acceptance Test Results (ATR)`), so there is no ATP→Story or ATR→Story edge to create or verify. Per-execution results live on each Test Case as a result comment (`integration.md` §7).

**Results have no roll-up edge.** Nothing sums per-Story outcomes into a sprint recap. A sprint report is a recap authored from the per-Story ATRs and the CI build results (`testplan_show_test_results_from_build_id`), never an aggregate the tracker maintains.

## 3. Directionality and the mandatory read-back

Test links are asymmetric: the Story has a forward `Tested By` relation and the Test Case has the reverse `Tests` relation. The server stores one edge and shows both ends.

**Every link-create is followed by a read-back.** Call `wit_work_item get` with `expand: relations` on the Test Case and confirm its relations include the reverse tested-by relation (`Microsoft.VSTS.Common.TestedBy-Reverse`) pointing at the Story id; the Story's own relations carry the forward one (`Microsoft.VSTS.Common.TestedBy-Forward`) pointing at the TC. State the check as that raw relation, never as a sentence about "outward" and "inward": the phrases can be read either way, the relation name cannot.

For Bug edges, read both ends. A Bug linked `related` appears in the Story's relations as a related link. For blocking, read the Story's relations and confirm the Bug is in its predecessor relation and not its successor relation; when it is reversed, repair it.

**Repair is always four steps, in this order**: read the relation, `unlink` it (`wit_work_item_link_write` action `unlink`), `link` it the right way round, read back. Never a two-step "just add the right one": the server rejects a second link between the same pair of the same type.

A per-edge check cannot see an inverted or missing coverage edge on its own: the Story looks linked, the coverage view is merely empty, and nothing reports it. That is why the aggregate sweep exists (§6) and runs at least once per engagement.

## 4. Suite membership: a second, independent write

`TC ∈ ATS` is **suite membership**, written with `testplan_test_suite_write` action `add_test_cases` (`planId`, `suiteId`, `testCaseIds`). It is not a work item link and does not change the Test Case's relations. Verify it by reading the suite back: `testplan` action `list_cases` with the `suiteId` and confirm the TC ids.

Two writes per Test Case, both required, both checked: the coverage edge (`tests` Story) and the suite membership. Neither registers the other: a TC in the ATS with no `tests` edge is uncovered; a TC with the edge but outside the ATS is covered but not runnable with its siblings.

Suite names resolve by search, not by hand-typed id: `testplan list_suites` and match the exact title `ATS: {US_ID}: {story title}`. Find-or-create: create only when no suite with that title exists in the plan.

## 5. Fallback degradation

When the server rejects a required `type` (or the process template lacks it), degrade to `related`:

1. Create the link with `related`.
2. Tell the user verbatim: the affected work item ids, the intended semantic and the lost direction.
3. Record `link_degraded: <type> → related` in the workflow output and in the traceability matrix, so a downstream consumer (coverage report, block gate) skips or flags these edges.
4. Recommend that a project administrator enable the missing link type, then re-run this phase.

`related` is symmetric, so **direction is lost**. Never use `related` silently for a blocking or coverage edge: a consumer that reads only `tests` or `predecessor` drops the edge, and the `defect_reported → blocked` gate fails to detect the block. Degradation is always loud.

## 6. Verification: the three-edge check and the sweep

A verification that reads one edge and logs "traceability verified" for all three is a false pass. The explicit check, per Story:

```
[ISSUE_TRACKER_TOOL] wit_work_item get {STORY_ID} expand=relations      # expect: one tested-by forward relation per TC
[ISSUE_TRACKER_TOOL] wit_work_item get {TC_ID}    expand=relations      # expect: the tests (reverse) relation pointing at the Story
[TMS_TOOL]           testplan list_cases {planId} {ATS suiteId}          # expect: the same TC ids as the Story's tested-by relations
```

Traceability is verified only when the Story's tested-by list, each TC's reverse relation and the ATS membership agree. A TC missing from any one of the three is a **FAIL** of this check, not a warning.

**Project-wide sweep.** A per-Story gate cannot see an inconsistency that exists only in aggregate. Use WIQL through `wit_query` action `wiql` to list the project's Stories and Test Cases, then compare in memory: every Test Case has a `tests` relation, every Story with Test Cases has an ATS suite, and every suite member is related to a Story. The sweep keeps going past a work item it cannot read, so one permission error does not hide the rest of the worklist, and it ends with a repair worklist (ids, missing edge) the person approves before any write.

## 7. Matrix output

After all links exist and each direction is verified, show the matrix in the shape `../../traceability-linking.md` §7 defines, filling the `Link` column with the Azure DevOps `type` values of §1 (`tests`, `related`, `predecessor`) and the `Verified direction` column from the relation names read back in §3. "Verified direction" is `no` only for symmetric types (`related`). Every asymmetric edge must read `yes` before hand-off.
