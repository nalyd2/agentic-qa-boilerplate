# Traceability Linking

> **Purpose**: Record QA traceability (Story to Test Case coverage, Story to Bug causation, Story blocked by Bug) as real tracker links and container membership, not only as local declarations in session or spec files. Local declarations document what the author intended. The links are the operational source of truth: coverage views, audit trails and the `defect_reported → blocked` gate read them.
> **Use when**: a QA workflow binds a Story to a Test Case, files a defect against a Story, or blocks a Story on an open defect. Concretely: sprint-testing Planning (the container and the Test Cases), bug filing and blocking, test-documentation Test Case creation, regression-testing re-coverage. Re-run it whenever the coverage or defect graph changes mid-flight.
> **This file is provider-neutral.** It says which edges must exist and why. The concrete link vocabulary of the selected provider — link `type` values or link-type slugs, the direction check as it is read back, the membership call — is `references/<provider>/traceability.md` (see "Provider mechanics" below).
> **Companion references**: `artifact-lifecycle.md`, `references/<provider>/traceability.md`, `references/<provider>/integration.md` (tool map, ids, the results limitation), `references/<provider>/publishing-gotchas.md`, `test-documentation/references/<provider>/test-management.md` (the container model).

---

## 1. Purpose + when to use

Traceability linking turns QA intent into a queryable graph in the tracker. These touchpoints invoke it:

| Touchpoint | Moment | Link or membership created |
|---|---|---|
| `sprint-testing` | Planning: the Story's ATS (its acceptance-test container) and its Test Cases are created | TC `tests` Story (the coverage edge), TC member of the ATS |
| `sprint-testing` | Planning: the ATP is written for the Story | no link beyond the ATP's own home (a comment on the Story, or a plan item: `references/<provider>/test-management.md`) |
| `test-documentation` | Test Case created or promoted for a Story | TC `tests` Story, TC added to the ATS and, when promoted, to the RTP container |
| `test-documentation` | Test documented for a discovery-driven gap (no Story) | TC `tests` its coverage Tech Story (`discovery-driven-doctrine.md` §3), same edge a Story takes |
| `sprint-testing` | Defect found during in-sprint QA of a Story | Bug `related` Story |
| `sprint-testing` | QA blocks a Story on an open defect (`defect_reported → blocked` gate) | Bug blocks the Story (the Bug must close first) |
| `regression-testing` | Existing Test Case re-bound to a Story for a regression cycle | TC `tests` Story (verify it exists), TC in the RTP container |

`shift-left-testing` creates no link: the pre-sprint ATP is written for the Story (`artifact-lifecycle.md` §1).

Skip the phase only when there is no relationship to record (an exploratory session with no Story under test and no defect filed), and still record `no_links: true` in the workflow output so the consumer knows the phase ran.

---

## 2. Link types: resolve, never invent

A link carries a type, and the type vocabulary belongs to the provider: the selected provider's closed set of link types (some built in, some administered by the project) is `references/<provider>/traceability.md` §1. Two rules hold on every provider:

- Resolve the type from that vocabulary; never invent one, and never translate one provider's name into another's.
- If the server or instance rejects a required type, read the error and apply §5. Do not substitute a different type silently.

---

## 3. QA link catalog

| Edge | Concept | Required | When to create |
|---|---|---|---|
| Coverage | TC → Story (the coverage-bearing edge) | **REQUIRED**, mandatory per TC | At TC creation, as part of the create call where the provider allows it; verify it (§4). A TC without it has no path to its Story. |
| Membership | TC ∈ ATS | **REQUIRED** | When the TC is created, through the container's membership operation. Membership is not a work item link (§9). |
| Defect causation | Bug → Story (symmetric reference) | **REQUIRED** | When a defect is filed against a Story under test. The symmetric type carries no direction, so the Bug's title and the Story reference carry the meaning. |
| Blocking | The Bug blocks the Story | **REQUIRED** | When QA blocks a Story on an open defect. The Bug must close first: it precedes the Story. Direction verified (§4). |
| Hierarchy | Story → Epic (parent) | Optional | Created with the item; not a QA edge. |

> **Two-layer model (binding).** The graph lives in two layers that are not interchangeable:
>
> 1. **Work item links** (§2): the TC → Story edge is the coverage edge; Bug links carry causation and blocking.
> 2. **Container structure**: the Story's ATS and the project's RTP hold Test Cases by membership. Container membership organises execution; it contributes no coverage on its own.
>
> **Coverage cascade (how a TC resolves to its Story).** `TC → Story` (the coverage edge) first. If the TC has none, it is in no ATS either, so it is an **ORPHAN** and the repair is the missing coverage edge. There is no indirect coverage through a container: the ATS is organisation, the direct edge is coverage.
>
> **The ATS (Acceptance Test Suite), per Story.** The Story's acceptance-test container, named `ATS: {US_ID}: {story title}`, mandatory per Story even for one TC. It holds all the Story's TCs, so the Story's tests can be run and read together.
>
> **ATP and ATR.** Their home is a provider decision, not a doctrine one: a structured comment on the Story on one provider, a plan-and-execution item on another (`references/<provider>/test-management.md`). What does not change: they are administrative traceability, never coverage, and the per-execution results live on each Test Case.
>
> **Results have no roll-up edge.** Nothing sums per-Story outcomes into a sprint recap. A sprint report is a recap authored from the per-Story ATRs and the CI results, never an aggregate the tracker maintains.

---

## 4. Directionality + mandatory verification

Coverage and blocking edges are asymmetric: the server stores one edge and shows both ends. **Read back the ends, not the intent**, and state the check as the raw relation the provider shows, never as a sentence about "outward" and "inward": the phrases can be read either way, the relation name cannot. The relation name or the read that exposes it is `references/<provider>/traceability.md` §3.

**Every link-create is followed by a read-back** on both ends of the edge. For Bug edges the same rule: a symmetric reference is verified on both items, and a blocking edge is verified as a blocking direction and not its reverse.

A mismatch on any asymmetric edge is flagged. **Repair is always four steps, in this order**: read the relation, delete it, re-create it the right way round, read back. Never a two-step "just add the right one": the tracker rejects a second link between the same pair of the same type.

**A per-edge check cannot see the failure that matters.** An inverted or missing coverage edge is invisible on one Story: the Story looks linked, the coverage view is merely empty, and nothing reports it. It shows up only in aggregate, which is why the sweep in §10 exists and runs at least once per engagement, not only per Story under test.

---

## 5. One link per call, never batched

Create exactly one link per call (a batch operation of the provider is not used for QA edges). One edge, one read-back, then the next. A batch defeats the per-edge check in §4 and makes a half-applied failure unattributable.

---

## 6. Fallback degradation

When the tracker rejects a required type (or the project's configuration lacks it), degrade to the provider's symmetric reference type, and do it loudly:

1. Create the link with the symmetric type.
2. Tell the user verbatim: the affected item ids, the intended semantic and the lost direction.
3. Record `link_degraded: <type> → <symmetric type>` in the workflow output and in the traceability matrix (§7), so a downstream consumer (coverage report, block gate) skips or flags these edges.
4. Recommend that a project administrator enable the missing link type, then re-run this phase.

A symmetric type loses direction. Never use it silently for a blocking or coverage edge: a consumer that reads only the directional types drops the edge, and the `defect_reported → blocked` gate fails to detect the block. Degradation is always loud.

---

## 7. Traceability matrix output (audit trail)

After all links exist and each direction is verified, show the matrix to the user:

```markdown
## Traceability matrix — #{story id}

| From | To | Link | Verified direction | Source touchpoint |
|---|---|---|---|---|
| #{tc id} | #{story id} | coverage | yes | test-documentation: Test Case created for Story |
| #{tc id} | container {ats id} | membership | yes | sprint-testing: Planning ATS |
| #{bug id} | #{story id} | causation | yes | sprint-testing: defect filed against Story |
| #{bug id} | #{story id} | blocking | yes | sprint-testing: QA block on open defect |

### Degradations (if any)
- none | #{story} → #{bug} degraded from `blocking` to the symmetric reference: direction lost; the block gate cannot read this edge
```

"Verified direction" is `no` only for symmetric types. Every asymmetric edge must read `yes` before hand-off, or it has not passed §4. Fill the `Link` column with the provider's own type names (`references/<provider>/traceability.md` §1) so the matrix can be checked against the tracker.

---

## 8. Touchpoint map: which skill creates which link, when

```
test-documentation
  └─ Test Case created or promoted for a Story
        → TC covers Story                    [coverage]    at create, or a link call
        → TC added to the Story's ATS        [membership]  the container's membership operation
        → TC added to the RTP (promotion only)             the container's membership operation
        (No automation link: @atc('<test case id>') makes the TC the automated test, test-automation step 6.)
        (A discovery-driven Test anchors to a coverage Tech Story instead of a Story:
         its coverage edge to the Tech Story is the one, discovery-driven-doctrine.md §3.)

sprint-testing
  ├─ Planning: ATS created for the Story (mandatory, even for 1 TC), TCs created with the coverage edge
  ├─ Planning: ATP written for the Story
  ├─ defect found during QA of Story
  │     → Bug related Story                    [causation]
  └─ QA blocks Story on open defect (defect_reported → blocked gate)
        → Bug blocks the Story                 [blocking]

regression-testing
  └─ existing Test Case re-bound for a regression cycle
        → verify TC covers Story; TC in the RTP container
```

Edges are created when their artifact is created: the TC edge and container membership on TC creation, the Bug edge on bug filing, the blocking edge on the QA block. The coverage and membership distinctions are in §3, and the membership writes are in §9.

---

## 9. Container membership

`TC ∈ ATS` is **container membership**, not a work item link: it is written with the container's membership operation and it does not change the Test Case's relations. Verify it by reading the container back and confirming the TC ids.

Two writes per Test Case, both required, both checked: the coverage edge (§3) and the container membership. Neither registers the other: a TC in the ATS with no coverage edge is uncovered; a TC with the edge but outside the ATS is covered but not runnable with its siblings.

Container names resolve by search, not by hand-typed id: match the exact title `ATS: {US_ID}: {story title}`. Find-or-create: create only when no container with that title exists in the project's plan.

---

## 10. Traceability verification: the three-edge check

A verification that reads one edge and logs "traceability verified" for all three is a false pass. The explicit check, per Story, is three reads and three agreements:

```
1. Read the Story:   expect one coverage relation per Test Case
2. Read each TC:     expect the coverage relation pointing at the Story
3. Read the ATS:     expect the same TC ids as the Story's relations
```

The provider calls that perform those three reads are `references/<provider>/traceability.md` §6.

**The rule.** Traceability is verified only when the Story's list, the TCs' own relations and the ATS membership agree. A TC missing from any one of the three is a **FAIL** of this check, not a warning.

**Project-wide sweep (run it once per engagement).** A per-Story gate structurally cannot see an inconsistency that exists only in aggregate. List the project's Stories and Test Cases with a query, then compare in memory: every Test Case has a coverage relation, every Story with Test Cases has an ATS, and every container member reaches a Story. The sweep keeps going past an item it cannot read, so one permission error does not hide the rest of the worklist, and it ends with a repair worklist (ids, missing edge) the person approves before any write (`test-documentation` mode `repair-traceability`). The query syntax of the selected provider is in `references/<provider>/integration.md` §5.

---

## Provider mechanics

Everything this file deliberately does not name:

| Need | Where |
|---|---|
| Link-type vocabulary, membership call, verification reads, sweep query | `references/<provider>/traceability.md` |
| Tool map, ids, read and write calls, the results limitation | `references/<provider>/integration.md` |
| Where the plan and run artifacts live on this provider | `references/<provider>/test-management.md` |

## Hard rules

Each one is stated with its reason in the section it points to.

- Resolve the link type from the provider's vocabulary and never invent one; on a rejected type, degrade loudly (§2, §6).
- Create one link per call and verify each by reading both ends (§5, §4).
- State and verify the coverage direction as the raw relation the provider shows, never as a phrase (§4).
- Repair a wrong direction by unlinking first, then linking, then reading back (§4).
- Do not conclude a project's traceability is sound from per-Story checks alone: run the aggregate sweep at least once (§10).
- Coverage is the direct edge. Container membership organises execution and covers nothing (§3).
- Create the per-Story ATS even for a single TC (§3).
- Run the three-edge check before logging "traceability verified" (§10).
