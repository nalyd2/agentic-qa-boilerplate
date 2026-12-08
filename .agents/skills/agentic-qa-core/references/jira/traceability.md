# Jira traceability mechanics

> Purpose: how the neutral traceability doctrine (`../../traceability-linking.md`) is realized on Jira: the link types by slug, the direction check, the membership rule per modality, the coverage cascade and the verification reads. Loaded only when the project selects a Jira-side provider.
> Use when: a QA workflow creates a coverage edge, a nickname/defect edge, a Test-to-Set membership or a blocking edge, or runs the three-edge check.
> Companion references: `test-management.md` (artifact model), `integration.md` (tool resolution, ids), `../../../test-documentation/references/jira/xray-platform.md` (Xray RTM and the coverage panel), `../../../test-documentation/references/jira/test-management.md` §2, §8, §9 (the linking order per modality).

---

## 1. Link types: slugs, never names

Jira link types live in the instance and can be renamed per workspace, so a workflow resolves them by slug and never writes a literal name:

| Slug | Direction | Used for |
|---|---|---|
| `{{jira.link_types.test.name}}` | Story/ATS is `tested by` Test | The coverage edge and the ATS membership link |
| `{{jira.link_types.test_design.name}}` | ATP designs Test / Test is designed by ATP | Administrative edge |
| `{{jira.link_types.test_execute.name}}` | ATR executes Test / Test is executed by ATR | Administrative edge |
| `blocks` / `is blocked by` | Dependency, direction carries meaning | Open Bug blocks a Story |

A link type that the instance lacks must be added in Jira admin; `bun run jira:sync-link-types` refreshes `.agents/jira-link-types.json`. A name that is not in that catalog does not exist, and a rejected link is never retried with a guessed type.

## 2. The QA edges on this provider

| Edge | Write | Required | When |
|---|---|---|---|
| Coverage | ATS → Story, `is tested by` (`test` slug) | **REQUIRED**, one per Story | Set-first, before the first Test: it is THE edge that fills the coverage panel (a direct Test→Story link contributes nothing while an ATS exists) |
| Membership | Test → ATS | **REQUIRED** | A `Test` issue link in both modalities; under `jira-xray` **also** the Xray-internal membership (`/xray-cli` add-to-set), which creates no Jira link |
| Administrative | ATP designs Test, ATR executes Test | REQUIRED once the Test exists | Never replace coverage: ATP/ATR links contribute zero coverage |
| Defect causation | Bug → Story, `related` | **REQUIRED** | When a defect is filed against a Story under test |
| Blocking | Bug blocks Story | **REQUIRED** | When QA blocks a Story on an open defect. Direction verified (§3) |
| Hierarchy | Story → Epic (`parent` / Epic Link) | Optional | Created with the item; not a QA edge |

**The cascade (how a TC resolves to its Story).** Test → ATS → Story. The ATS's `is tested by` link to the Story is the coverage anchor. A direct Test → Story `is tested by` link is the cascade's documented **last resort**, used only in `jira-native` where the Test Set work type does not exist; it is never the shape while an ATS is available. A Test with no path to its Story is an **ORPHAN**, and the repair is the missing membership plus the ATS's Story link.

## 3. Directionality and the mandatory read-back

Jira stores a `tested by` edge once and shows both ends, so a link is verified by reading the two issues and confirming the relation name and its direction on both. `blocks` / `is blocked by` are two ends of one asymmetric edge: a block that reads as `is blocked by` on the wrong side is inverted, not merely mislabelled.

**Every link-create is followed by a read-back.** Read the source and target through the tool (`bun run jira:sync-issues get <KEY>` for a detailed read, a trivial single-issue read through `[ISSUE_TRACKER_TOOL]` for a trivial one) and confirm the link appears on both ends with the direction §2 requires. State the check as the relation the instance shows, never as a sentence about "outward" and "inward".

**Repair is always four steps, in this order**: read the relation, delete the link, create it the right way round, read back. Never a two-step "just add the right one": the instance rejects a duplicate of the same type between the same pair.

A per-issue check cannot see an inverted or missing coverage edge on its own: the Story looks linked and the coverage panel is merely empty. That is why the aggregate sweep (§5) exists and runs at least once per engagement.

## 4. Membership is two writes under `jira-xray`

`Test ∈ ATS` is written twice under modality `jira-xray` and once under `jira-native`:

1. The Jira issue link (`test` slug) from the Test to the ATS. Every reader walks this edge, in both modalities.
2. The Xray-internal membership (`/xray-cli` add-to-set). It creates **no** Jira link, so it never substitutes for step 1. Read it back with the test enrich command of `/xray-cli`.

Under `jira-native` with the Test Set work type present, step 1 alone is the membership. Without that work type there is no ATS, and the Test links straight to the Story (cascade last resort).

The feature-level `TS:` set is the optional grouping: a Test joins it by the same mechanics, and that membership is never the TC title prefix (the prefix is always `{US_ID}`).

## 5. Verification: the three-edge check and the sweep

```
1. Read the Story: its ATS `is tested by` link, its ATP and ATR links
2. Read the ATS: it lists every one of the Story's Tests (Jira link, plus Xray membership under jira-xray)
3. Read each Test: it carries the ATS link, and (jira-xray) the Xray-internal membership
```

Traceability is verified only when the Story's ATS link, the ATS membership list and each Test's own membership agree. A Test missing from any one of the three is a **FAIL** of this check, not a warning.

**Project-wide sweep.** A per-Story gate cannot see an inconsistency that exists only in aggregate. List the project's Stories and Tests by JQL (`bun run jira:sync-issues jql "<query>"`), then compare in memory: every Test reaches a Story through an ATS (or directly, where no ATS exists), every Story with Tests has an ATS, and every ATS member reaches its Story. The sweep keeps going past an issue it cannot read, so one permission error does not hide the rest of the worklist, and it ends with a repair worklist (keys, missing edge) the person approves before any write.

## 6. Coverage status per requirement

The Xray coverage view reads only the ATS → Story edge (`../../../test-documentation/references/jira/xray-platform.md` §5):

| Status | Meaning |
|---|---|
| Covered & Passing | every linked Test's last run is PASS |
| Covered & Failing | at least one linked Test's last run is FAIL |
| Covered & Not Executed | Tests exist, no runs yet (TODO) |
| Not Covered | no ATS linked to the requirement |

A Story linked `is tested by` to a Test Plan and a Test Execution, even ones holding all its Tests, reads UNCOVERED. That is the fact behind the mandatory ATS.

## 7. Matrix output

After all links exist and each direction is verified, show the matrix in the shape `../../traceability-linking.md` §7 defines, filling the `Link` column with the slug names of §1 and the `Verified direction` column from the read-back of §3. "Verified direction" is `no` only for symmetric types (`related`). Every asymmetric edge must read `yes` before hand-off.
