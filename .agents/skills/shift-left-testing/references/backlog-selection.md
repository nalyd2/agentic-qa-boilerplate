# Backlog selection: Phase 1 triage

> **Subagent context**: this file is part of the "Context docs" briefing component for the Phase 1 Selection subagent (see `shift-left-testing/SKILL.md` §Subagent Dispatch Strategy). It owns the candidate resolution and the triage rubric. Refinement itself lives in `refinement-playbook.md`.

The goal is to decide which Backlog Stories deserve a Shift-Left refinement pass and at what depth, so QA time goes where a missing or vague AC costs the most. The output is a ranked, user-facing candidate table that the orchestrator presents before Phase 2 dispatches refinement subagents.

This reference is for pre-sprint batch grooming. In-sprint triage lives in `sprint-testing/references/acceptance-test-planning.md` §Phase 0, and bugs are out of scope for this skill.

---

## Inputs

| Input | Source |
|-------|--------|
| Candidate Story ids (explicit mode) | User argument: `12301,12302,12303` (work item ids) or a natural-language list |
| Candidate Story ids (WIQL mode) | `[ISSUE_TRACKER_TOOL] query` action `wiql` using the query in §WIQL Query below (ids only), then `[ISSUE_TRACKER_TOOL]` action `get_batch` for title, state, type, tags and priority |
| Story metadata (detailed: description, ACs, comments) | `[ISSUE_TRACKER_TOOL]` action `get` / `get_batch` (fields: description, `the acceptance-criteria field`, tags, iteration path, parent) and `list_comments`, called directly. The candidate triage itself (type, tags, priority) needs only the `get_batch` result, and a per-Story `get` is for when a refined-AC-grade read is needed. |
| Project-wide context | the business context skills (`bun run context:map business-data-context` / `business-e2e-context` / `business-api-context`, `--section <id>` for one entity or endpoint group), the Master Test Plan Epic description (`[ISSUE_TRACKER_TOOL]` action `get`, id from `qa.qa_epics.master_test_plan_epic`) |
| Story and Task state names | `[ISSUE_TRACKER_TOOL]` action `get_type` for `User Story` and `Task` (never write a state from memory) |

---

## WIQL Query (for "groom the backlog" mode)

```wiql
SELECT [System.Id] FROM WorkItems
WHERE [System.TeamProject] = @project
  AND [System.WorkItemType] = 'User Story'
  AND [the lifecycle state] IN ('New', 'Active')
ORDER BY [Microsoft.VSTS.Common.Priority] ASC, [System.CreatedDate] DESC
```

Pass it as `wiql` to `[ISSUE_TRACKER_TOOL] query` (action `wiql`, `top` set to the batch cap). The `IN (...)` list is the backlog states of the project's process: read the real names with `get_type` instead of trusting these examples.

Optional filters the user may layer on:

| Filter | When |
|--------|------|
| `AND [the iteration field] UNDER '<project>\<next sprint>'` | "Next sprint candidates only" |
| `AND [System.Parent] = <EPIC_ID>` or `[the product-area field] UNDER ...` | Grooming one epic or area at a time (id supplied by the user at session start) |
| `AND NOT [the tag or label field] CONTAINS 'shift-left-reviewed'` | "Skip already-refined". Prefer surfacing those separately and letting the user decide (see §Step 2) |
| `AND [System.ChangedDate] >= @Today - 14` | Recent additions only | <!-- volatile-ok: WIQL macro name, not a date claim -->

The Selection subagent proposes the WIQL, runs it through `[ISSUE_TRACKER_TOOL] query`, and tells the user the result count before Phase 1 triage starts. When the result set is above 12 Stories, recommend splitting it into several sessions.

---

## Step 1: type filter (hard)

For each fetched candidate:

| Issue type | Action |
|------------|--------|
| Story | -> Step 2 |
| Bug, Spike, Task, Tech-debt, Epic | REJECT. Surface with a one-line reason, because a silent drop hides a mislabeled item. |

Reason surfaced to the user:

```
Rejected (non-Story):
  - 12315 [Bug] — Shift-Left is reactive-defect-free; this skill only refines forward-looking ACs.
  - 12327 [Spike] — Spikes have no implementable ACs; refine the follow-up Story instead.
  - 12341 [Tech-debt] — No user-facing AC; convert to a Story first if needed.
```

---

## Step 2: tag freshness check

For each surviving candidate, check the tags (`the tag or label field`):

| Tag state | Bucket | Default action |
|-------------|--------|----------------|
| No `shift-left-reviewed` | NEW | -> Step 3 (triage) |
| Has `shift-left-reviewed`, dated tag `shift-left-{date}` < 30 days old | RECENTLY REFINED | Surface separately. Default: skip. Ask user: "Refresh anyway?" |
| Has `shift-left-reviewed`, dated tag > 30 days OR missing | STALE | Surface separately. Default: re-refine (Story may have drifted). Ask user: "Refresh or skip?" |

This step prevents double work and gives the user explicit control over re-refinement.

---

## Step 3: veto table (beats risk score)

Apply the vetoes before scoring. The table is adapted from `acceptance-test-planning.md` §0.1 for pre-sprint Stories and is authoritative for shift-left selection.

### SKIP REFINEMENT (drop from refinement set, log reason)

| Condition | Why |
|-----------|-----|
| Backend-only with no UI surface AND no API contract change | No user-observable behavior to refine |
| Pure CSS / styling | No AC complexity to refine |
| Static copy / documentation | No business logic |
| Tech-debt refactor with zero behavior change | No AC change |
| DB-only setup with no business logic | No external surface |

### FORCE FULL REFINEMENT (override score)

| Condition | Why |
|-----------|-----|
| Money, billing, payment, refund, currency conversion | Calculation correctness + audit trail |
| Data integrity on core entities (user, account, order, transaction) | Persistent state corruption risk |
| Authentication / authorization / session / RBAC | Security perimeter |
| External integrations (Stripe, Auth0, Salesforce, partner APIs) | Contract drift risk |
| State machines (order lifecycle, subscription, dispute, kyc) | Transition validity matters |
| Calculations / formulas (tax, discount, accrual, interest) | Precision matters |

When a veto fires, write the reason into the candidate row and skip Step 4.

---

## Step 4: risk score (only if no veto)

| Factor | Score | Condition |
|--------|-------|-----------|
| New feature | +3 | New functionality vs modification |
| Dynamic data (API / DB) | +3 | Not hardcoded / static |
| Explicit ACs present | +2 | Acceptance criteria defined in the Story |
| User-facing | +2 | Affects UI or visible behavior |
| High effort | +2 | AI Effort = High OR description >= 600 words |
| High priority | +1 | Priority High or Critical |
| Multi-component | +1 | Multiple codebase areas touched (frontend + backend, multiple services) |
| External dependency | +1 | Mentions third-party API, library upgrade, partner integration |
| AC-light flag | +2 | < 2 ACs present OR ACs are 1-line each (auto-detected) — likely needs the most refinement |
| Comment activity | +1 | > 5 substantive comments — usually means team disagreement still unresolved |

| Score | Level | Recommendation |
|-------|-------|----------------|
| 0-3 | LOW | SKIP — PO / Dev can write ACs without QA refinement |
| 4-7 | MEDIUM | Standard refinement (`acceptance-test-planning.md` §Phases 1-3 + outline-only Phase 4) |
| 8+ | HIGH | Extended refinement — emphasize Phase 2 (ambiguities + edge cases not in story); produce extended PO/Dev question set |

---

## Step 5: data feasibility scan (lightweight, optional)

For HIGH-risk candidates only, the Selection subagent does a quick feasibility probe by reading:

- The data and API maps (`bun run context:map business-data-context`, `bun run context:map business-api-context`): does the data model support the Story's ACs?
- `master-test-plan.md`: are there test-data fixtures for this entity or flow?

If neither answers yes, flag the candidate with a `DATA-FEASIBILITY-RISK` marker. The refinement subagent surfaces it as a critical PO question in Phase 2.

The scan is light on purpose: it makes no DB queries and no API calls, because the skill does not execute anything. Feasibility is established by reading the context docs only.

---

## Output format: candidate table presented to the user

The Selection subagent returns this table verbatim. The orchestrator pastes it into the conversation and waits for the user's OK.

```
# Shift-Left Candidate Triage — {YYYY-MM-DD}

## Accepted for refinement ({n})

| # | Story | Title | Priority | Type | Risk | Score | Veto override | Data-feasibility | Notes |
|---|-------|-------|----------|------|------|-------|---------------|------------------|-------|
| 1 | 12301 | Add OTP login | High | Story | HIGH | 11 | auth perimeter | OK | extended scan |
| 2 | 12302 | Refund partial amount | Medium | Story | HIGH | 9 | money | DATA-FEASIBILITY-RISK | flag for PO |
| 3 | 12303 | Filter orders by status | Low | Story | MEDIUM | 6 | — | OK | standard |

## Rejected (non-Story) ({n})

| # | ID | Type | Reason |
|---|----|------|--------|
| 1 | 12315 | Bug | Shift-Left skill scope = Stories only |

## Skipped — LOW risk ({n})

| # | Story | Title | Score | Reason |
|---|-------|-------|-------|--------|
| 1 | 12317 | Add tooltip to footer | 2 | Pure UI copy — PO can write the AC directly |

## Already Shift-Left Reviewed ({n})

| # | Story | Title | Refined on | Last changed | Suggested action |
|---|-------|-------|------------|--------------|------------------|
| 1 | 12298 | Search by phone | 2026-04-30 (12d ago) | 2026-05-15 | Refresh? (post-refinement edits detected) |

## Recommended order for refinement

1. 12301 — HIGH risk, auth perimeter, no dependencies
2. 12302 — HIGH risk + data-feasibility flag, surface to PO first
3. 12303 — MEDIUM, can wait

## Open questions before Phase 2 starts

- Confirm rejected set is correct? (1 item)
- Confirm refresh decision on "Already Refined" set? (1 item)
- Confirm refinement order above? (or override)
```

The user replies with OKs or overrides. The orchestrator persists the final accepted list into the session's `progress.md` (`.session/shift-left-testing/<batch-id>/`) before dispatching the Phase 2 refinement subagents.

---

## Gotchas

1. **Non-Story rejection is loud.** Surfacing the rejected items is the value, since the user often discovers that what they took for a Story is a mislabeled Bug or Tech-debt.
2. **Refresh detection.** A Story with `shift-left-reviewed` whose description changed after the dated tag (compare `list_revisions` of `[ISSUE_TRACKER_TOOL]`) has a stale refinement. Surface it.
3. **WIQL result-set sanity.** More than 12 Stories in one session burns the user's attention. Suggest splitting by epic, priority or sprint candidate. 1 to 12 is the practical sweet spot.
4. **Data-feasibility risk is a soft flag.** It blocks nothing: it becomes a critical PO question in Phase 2, and the Story still enters refinement.
5. **The score is advisory.** The user can override LOW skips into the refinement set when they smell hidden complexity.
6. **No execution.** The Selection subagent runs no smoke tests, DB queries or API calls. Feasibility comes from the business context maps (read through `bun run context:map`) only.

---

## Checklist before handing the table to the user

- [ ] Candidates resolved (explicit ids or WIQL)
- [ ] Type filter applied; rejected set logged with reasons
- [ ] Tag freshness checked; recently-refined and stale-refined surfaced separately
- [ ] Veto applied per surviving candidate (table source of truth)
- [ ] Risk score computed per non-veto candidate
- [ ] Data-feasibility scan run for HIGH-risk candidates (light, doc-only)
- [ ] Output table assembled per §Output format
- [ ] Open questions enumerated at the bottom of the table
