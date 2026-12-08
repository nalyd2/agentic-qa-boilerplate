# Handoff Protocol: Phase 3 (per-story the tracker writes and batch report)

> **Subagent context**: this file is the "Context docs" reference for the Phase 3 Handoff subagent and the Batch Report subagent (see `shift-left-testing/SKILL.md` §Subagent Dispatch Strategy and §Phase 3). It owns the tracker writes and the final report. Refinement content comes from `atp-outline-template.md` and the per-Story `shift-left-refinement.md`.

The Handoff subagent runs once per refined Story. The Batch Report subagent runs once per session, at the end. Both run sequentially. Both call the tracker MCP tools directly (`agentic-qa-core/references/<provider>/integration.md`).

The goal of the handoff is that a PO, a dev lead and the later `/sprint-testing` run find everything they need in the tracker, in the right place, without a second copy to reconcile. The protocol covers:

1. The per-Story write sequence: ACs, QA refinements comment, ATP comment, AI Effort, handoff comment, tags, QA task close, trace verify.
2. The ATP write is a comment on the Story. `/sprint-testing` Stage 1 later creates the ATS suite and Test Cases from it.
3. The state guardrail: this skill never changes the Story's `the lifecycle state`.
4. The batch report template and the epic-comment posting rules.

---

## Inputs (per Story)

| Input | Source |
|-------|--------|
| Refinement file (working file) | `.session/shift-left-testing/<batch-id>/stories/<STORY_ID>/shift-left-refinement.md` |
| Current Story state and tags | `[ISSUE_TRACKER_TOOL]` action `get` (`id`, fields `the lifecycle state`, `the tag or label field`) |
| Existing comments | `[ISSUE_TRACKER_TOOL]` action `list_comments`: find the ATP, QA refinements and handoff comments by heading |
| Field names | `the acceptance-criteria field`, `the description field`, `the tag or label field`; the AI Effort field only when `get_type` shows one |
| Tracking task | The `[QA] Shift-Left Review` child Task created in Phase 1. Step 5b closes it by updating `the lifecycle state` to the Task type's closing state (read with `get_type`). When the project has no Task type, Phase 1 skipped it, and Step 5b skips with a warning too |
| Artifact lifecycle | `agentic-qa-core/references/artifact-lifecycle.md`: §1 (Story and task rows), §2 (assignee = self on the task at create), §4 (unmapped-value fallback), §5 (light stage verifier) |

---

## Per-Story handoff sequence

> **Prerequisite**: `agentic-qa-core/references/<provider>/integration.md` is loaded (Phase 0.2). `[TMS_TOOL]` is not needed, because this protocol creates no Test Cases or suites.

### Step 1a: write refined ACs to the acceptance criteria field

The refined Acceptance Criteria are canonical and belong in the Story's acceptance criteria field. the tracker is the source of truth; there is no local mirror to edit.

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
  id: {STORY_ID}
  fields:
    the acceptance-criteria field: <Refined ACs: Phase 3 of shift-left-refinement.md, as HTML>
```

The field is HTML (`../../agentic-qa-core/references/<provider>/publishing-gotchas.md` Gotcha 1). Write lists and tables as HTML, and keep the original AC text visible: append the refined block after it, headed "Refined (shift-left)", unless the PO asked to replace it.

Fallback when the Story type has no such field: post the refined ACs as a structured comment headed `## Acceptance Criteria`. A missing field never blocks the handoff.

After writing, read the Story back (`[ISSUE_TRACKER_TOOL]` action `get`) to confirm the field (or the fallback comment) landed and renders.

### Step 1b: add supporting analysis as a comment

Add a "QA Refinements (Shift-Left Analysis)" comment on the Story. Its body is a condensed extract of the supporting analysis from `shift-left-refinement.md`. The refined ACs live in the field from Step 1a, the full body goes into the ATP comment (Step 2), and the Step 3 comment points to it. The description stays untouched: overwriting it would destroy the PO's original text.

Comment template:

```markdown
## QA Refinements (Shift-Left Analysis) — Added {YYYY-MM-DD}

> Refined Acceptance Criteria live in the Story's acceptance criteria field (Step 1a).

### Edge Cases Identified
{Copy Phase 5 edge-case table verbatim.}

### Clarified Business Rules
{Any rule extracted from Phase 2 Story Quality Analysis that the original Story did not state explicitly.}

### Critical Questions for PO
{Numbered list — copy verbatim from shift-left-refinement.md §Critical Questions for PO.}

### Technical Questions for Dev
{Numbered list — copy verbatim from §Technical Questions for Dev.}

> Full refinement (Phases 1-5, coverage outlines, risk + data feasibility) lives in the ATP comment (Step 2; `/sprint-testing` Stage 1 later builds the ATS suite and Test Cases from it).
```

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
  workItemId: {STORY_ID}
  format: Markdown
  text: <the comment above>
```

### Step 2: publish the ATP (comment on the Story)

There is one ATP per Story, authored early, as a comment and never as a suite or Test Case. Shift-Left creates neither a separate DRAFT artifact nor any Test Case. `/sprint-testing` Stage 1 creates the real ATS suite (`ATS: {US_ID}: {story title}`) and Test Cases from this comment and refines the same ATP into the executable superset. There is no `(Shift-Left DRAFT)` title variant and no second plan to reconcile.

Why a comment: the Story is not in a sprint yet and its scope may shrink (a PO may split a High AI Effort Story). Creating suites and Test Cases this early wastes artifacts and leaves Stage 1 a second copy to reconcile.

What marks this ATP as pre-sprint is the Story's `shift-left-reviewed` and `shift-left-{YYYY-MM-DD}` tags, not the title. Stage 1 reads those tags first, but they only claim a pass. The short-circuit opens only when the ATP comment published here is present too (`sprint-testing/references/acceptance-test-planning.md` §0.0, fail-closed).

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
  workItemId: {STORY_ID}
  format: Markdown
  text: |
    ## Acceptance Test Plan (ATP)
    <full shift-left-refinement.md body>
```

Find-or-update: when a comment with this heading already exists, `update` it (`commentId`) instead of adding a second. Read it back with `list_comments` afterwards.

### Step 2b: set AI Effort

This is QA's sizing call, made after the refinement is complete. Answer the ordered checklist in `references/ai-effort-checklist.md` from the refined ACs, the Phase 1 critical analysis and the coverage estimate, then record one level. AI Effort is the effort of the whole item in an agentic workflow (implementing and verifying it). It is not a time and not a token estimate.

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
  id: {STORY_ID}
  fields:
    the tag or label field: <existing tags>; ai-effort-<low | medium | high>      # read, merge, write back
```

Fallback when the tag cannot be written: post a structured comment headed `## AI Effort` with the level and the question numbers that tipped it. The handoff continues. Leave token-usage measures alone: the dev agent and the QA agent measure and write those later.

Idempotency: read the current tags first. A level a human set stays, and the checklist result goes into the per-Story summary as a suggestion.

### Step 3: handoff comment

the tracker is the source of truth, and the ATP lives in its own comment (Step 2). A mirrored copy in a second comment would only drift, so post one short handoff comment on the Story:

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
  workItemId: {STORY_ID}
  format: Markdown
  text: |
    ## Shift-left review complete: ready for pre-sprint review
    {@PO_HANDLE} {@DEV_LEAD_HANDLE}
    The ATP is the "## Acceptance Test Plan (ATP)" comment on this Story.

    Action Required: review ambiguities, answer critical questions, confirm edge-case behavior, validate parametrization.
    AI Effort: {low | medium | high}
    Refined on: {YYYY-MM-DD} — QA Shift-Left batch session
    This ATP is refined in-sprint by /sprint-testing Stage 1, which creates the
    ATS suite and Test Cases from it and refines it into the executable superset.
```

`test-documentation` mode `repair-traceability` checks the ATP comment on the Story.

When AI Effort is High, append the size note to the same comment. It is a warning only, and the Story's state is left alone (template and worked example: `references/ai-effort-checklist.md`):

```markdown
### AI Effort: High (may need splitting)
Tipped by: {question numbers and one-line reason}.
Suggested slices (optional):
1. {slice 1, one sentence}
2. {slice 2, one sentence}
```

A PO may clone or split the Story and re-refine it, but that is optional and never a gate. The skill creates no child Stories, leaves the Story's scope as written, and keeps no separate split-verdict field: the AI Effort tag plus this comment is the record. Whoever resolves a split may add one optional tag (`split-accepted`, `split-edited` or `split-rejected`, see `references/ai-effort-checklist.md`), and a Story without one is valid.

Mention rule: include `@PO_HANDLE` and `@DEV_LEAD_HANDLE` in the comment if those handles are available in `.agents/project.yaml`, and omit them otherwise. Mention spam is worse than no mention.

### Step 4: tags

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
  id: {STORY_ID}
  fields:
    the tag or label field: <existing tags>; shift-left-reviewed; shift-left-{YYYY-MM-DD}
```

- `shift-left-reviewed` is the soft marker. `/sprint-testing` Stage 1 reads it, but a marker is not evidence: the short-circuit also needs the published ATP comment (`sprint-testing/references/acceptance-test-planning.md` §0.0).
- `shift-left-{YYYY-MM-DD}` is the freshness marker. `/sprint-testing` uses the date to decide whether the refinement is under 30 days old and can be short-circuited.

Both tags are appended and never replaced. If the Story already carries an older `shift-left-{date}`, leave it, because it documents the refinement timeline.

### Step 5: Story state (guardrail, no write)

> **Guardrail**: this skill never changes the Story's `the lifecycle state`. Sprint commitment and dev start belong to the PO and the dev lead.

Read the current state with the Step 4 read and record it in the per-Story log. A Story already past the backlog (in a sprint, active, resolved or closed) gets a warning in the log; the refinement still lands. A Story in a terminal state (closed, removed) gets a WARN to the user: the refinement is informational only. Moving a Story back to the backlog is a PO and dev decision.

QA ownership: the assignee of the `[QA] Shift-Left Review` task is the QA owner. Read it before writing, set it to the authenticated session user only when empty, and overwrite an existing QA owner only on an explicit, justified handover (`agentic-qa-core/references/defect-management-doctrine.md` Part 2).

### Step 5b: close the `[QA] Shift-Left Review` task

Phase 1 found or created this child Task under the Story (assignee = self per `agentic-qa-core/references/artifact-lifecycle.md` §2). The handoff closes it:

1. Locate the task under the Story by its exact title `[QA] Shift-Left Review` (the Story's child relations, then `get_batch`).
2. Post the exhaustive session annotations on the task first: the long analysis, refinement traces and per-phase notes that are too verbose for the Story. The Story keeps only its canonical outputs (acceptance criteria, QA refinements comment, ATP comment, handoff comment, tags), and the task holds the full working trail.

```
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
  workItemId: {TASK_ID}
  format: Markdown
  text: <exhaustive session annotations — analysis trail, refinement traces>

[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] update action=update:
  id: {TASK_ID}
  fields:
    the lifecycle state: <the Task type's closing state, read with get_type>
```

> **On a state the type does not accept** (this project renamed or customised the task states):
> run the fallback protocol in `agentic-qa-core/references/artifact-lifecycle.md` §4.
> Read the live type, propose the closest allowed state in one `AskUserQuestion`, write it on
> yes. Always ask; a silent skip hides the mismatch.

3. If Phase 1 skipped task creation (no Task type, or the project disallows children), skip this step with a warning in the per-Story log. Task support never blocks the handoff.

### Step 6: verify trace

There is no Test Case or suite to trace before the sprint:

```
[ISSUE_TRACKER_TOOL] action=get id={STORY_ID}  +  action=list_comments id={STORY_ID}. Verify:
  - the acceptance criteria field (or "## Acceptance Criteria" fallback comment) != empty
  - the "## Acceptance Test Plan (ATP)" comment is present with the full body
  - the handoff comment is present and points to the ATP comment
  - the tag or label field contains shift-left-reviewed and shift-left-{YYYY-MM-DD}
  - the "[QA] Shift-Left Review" task (when created) is closed
```

### Step 6b: light stage verifier (closes the Shift-Left stage)

Run the light stage verifier template in `agentic-qa-core/references/artifact-lifecycle.md` §5. The stage-specific lines are:

```
[ ] The Story's the lifecycle state is unchanged (this skill never moves it)
[ ] AI Effort recorded (tag `ai-effort-*`, or the `## AI Effort` fallback comment); a High value carries
    the size note in the handoff comment
[ ] `[QA] Shift-Left Review` task closed (stated N/A when the project has no Task type)
[ ] Task assignee = self, set at create time
[ ] No Test Case or suite was created
[ ] Any state the type rejected went through the §4 fallback (asked), never a silent skip
```

### Step 7: return the per-Story log

```json
{
  "story": 12301,
  "atp_container": "comment",
  "task_id": "12305 (null when skipped — no Task type)",
  "task_status": "closed|skipped",
  "light_verifier": "8/8 (N/A: <stated reasons>)",
  "refinements_comment_posted": true,
  "comment_posted": true,
  "tags_added": ["shift-left-reviewed", "shift-left-2026-05-20"],
  "ai_effort": "low|medium|high",
  "split_proposed": false,
  "story_state": "<as read, unchanged>",
  "trace_status": "ok|warning|fail",
  "warnings": [],
  "errors": []
}
```

Warnings do not abort the per-Story handoff. They surface in the batch report.

Errors abort. Per AGENTS.md §3 (Orchestration Mode), the orchestrator presents retry, skip or abort to the user. the tracker writes are not rolled back automatically: they stay in the partial log so a future session can resume.

---

## Batch report

Dispatched once, after every Story has run Phase 3.

### Output path

```
.session/shift-left-testing/<YYYY-MM-DD>-<descriptor>/batch-report.md
```

### Template

```markdown
# Shift-Left Batch Report — {YYYY-MM-DD}

## Session metadata
- **Session folder**: `.session/shift-left-testing/<YYYY-MM-DD>-<descriptor>/`
- **Mode**: pre-sprint batch grooming
- **Candidate count**: {n}
- **Accepted for refinement**: {n}
- **Rejected (non-Story)**: {n}
- **Skipped (LOW risk)**: {n}
- **Already refined (skipped)**: {n}
- **Already refined (refreshed)**: {n}
- **Refined this session**: {n}

## Per-Story summary

| # | Story | Title | Risk | Gaps | Critical PO Qs | Tech Qs | Outlines | Data-feasibility flag | Story state | Trace |
|---|-------|-------|------|------|----------------|---------|----------|----------------------|--------------|-------|
| 1 | 12301 | Add OTP login | HIGH | 4 | 2 | 3 | 12 | — | unchanged | ok |
| 2 | 12302 | Refund partial amount | HIGH | 6 | 3 | 2 | 14 | DATA-FEASIBILITY | unchanged | warning |
| 3 | 12303 | Filter orders by status | MEDIUM | 2 | 0 | 1 | 6 | — | unchanged | ok |

## Aggregated Critical Questions for PO (deduped)

Top questions across the batch, ranked by how many Stories they block:

1. **Q: What is the refund cap policy — % of original or hard limit?**
   - Blocks: 12302, 12318 (2 Stories)
   - Suggested action: PO decision required before sprint planning.
2. **Q: What is the session expiry threshold for OTP flow?**
   - Blocks: 12301 (1 Story)
   - Suggested action: PO + Security decision; default-safe = 5 minutes.

## Aggregated Technical Questions for Dev (deduped)

1. **Q: Which Auth0 SDK version is pinned?**
   - Blocks: 12301, 12314 (2 Stories)
2. ...

## Risk distribution

| Level | Count | Stories |
|-------|-------|---------|
| HIGH | 2 | 12301, 12302 |
| MEDIUM | 1 | 12303 |
| LOW (skipped) | 1 | 12317 |

## Data feasibility blockers

Stories flagged with `DATA-FEASIBILITY-RISK` during selection that still carry the flag post-refinement:

| Story | Blocker | Required pre-work |
|-------|---------|-------------------|
| 12302 | Refund-history fixture missing in staging | Backend team to seed; ETA: ? |

## Recommended sprint-planning order

Sorted by risk + dependency:

1. **12301** — HIGH, no dependencies, refinement clean → ready for sprint planning
2. **12302** — HIGH but data-feasibility flag → plan after pre-work confirmed
3. **12303** — MEDIUM → can wait, low coupling

## Next steps

- [ ] PO answers Aggregated Critical Questions before sprint planning
- [ ] Dev lead answers Aggregated Tech Questions before the Story is pulled into a sprint
- [ ] Every Story with AI Effort High carries the size note (a warning: the split is optional and never a gate)
- [ ] When each Story reaches ready for QA, run `/sprint-testing` — Stage 1 short-circuits Phases 1-3 of `acceptance-test-planning.md` when the fresh `shift-left-*` tags AND the published ATP comment are both there (§0.0)
- [ ] If any Story still carries a data-feasibility blocker at sprint-planning time, consider moving it to a later sprint
```

### Posting rules

1. Always write the file under `.session/shift-left-testing/<YYYY-MM-DD>-<descriptor>/batch-report.md`.
2. If all refined Stories share one parent epic, post the batch report as a comment on that epic (a `[ISSUE_TRACKER_TOOL]` comment write, `format: Markdown`). The team grooms by epic, so the report lands where decision-makers look.
3. If the Stories span several epics or have no common parent, post to no epic and deliver the report inline to the user as the session-closing message.
4. Post the report once, never on every Story. The per-Story handoff comment already landed in Step 3, and the batch report is a session-level artifact.

---

## Resume protocol

The session is resumable. After an interruption (subagent failure, user abort, network drop), the next invocation:

1. Reads the session's `progress.md` (`.session/shift-left-testing/<batch-id>/`) to learn which Stories are pending and which are handed off.
2. Reads each pending Story's `shift-left-refinement.md` (if it exists) to learn that the refinement is done.
3. Continues from the first incomplete step (Step 1 if the acceptance criteria are not yet updated, Step 2 if the ATP comment is missing, and so on).

Each step is idempotent:

| Step | Idempotency rule |
|------|------------------|
| Step 1a acceptance criteria | Overwrite OK: the field is single-value |
| Step 1b QA refinements comment | If a comment headed `## QA Refinements (Shift-Left Analysis)` already exists (`list_comments`) → skip, or `update` it |
| Step 2 ATP comment | If a comment headed `## Acceptance Test Plan (ATP)` already exists → `update` it, never add a second |
| Step 2b AI Effort | Overwrite only a value this skill wrote; keep a human-set value |
| Step 3 handoff comment | If a comment headed `## Shift-left review complete` already exists → skip |
| Step 4 tags | `the tag or label field` is read-merge-write; re-running adds nothing |
| Step 5b QA task | Find by exact title (created in Phase 1); skip the state change if already closed; append annotations as a new comment, never overwrite |
| Step 6 trace | Always re-verify |

---
