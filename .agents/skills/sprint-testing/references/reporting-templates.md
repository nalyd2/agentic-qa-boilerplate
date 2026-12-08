# Reporting Templates (Stage 3)

> This file is part of the "Context docs" briefing component for the Stage 3 Reporting subagent (see `sprint-testing/SKILL.md` §Subagent Dispatch Strategy and `sprint-orchestration.md` §"Briefing 4 — Stage 3 Reporting subagent").

The Stage 3 Reporting artifacts for in-sprint QA: the ATR Test Report body, the bug report template and the QA comment templates. Output is written to the tracker (the ATR and QA comments on the work item, the Bug work item, a result comment on each Test Case), with local working notes in the work item's PBI folder.

It covers manual, in-sprint reporting only. Stage 4 formal TMS documentation and ROI scoring live in `test-documentation`, the Bug Analysis *planning* variant inside an ATP in `acceptance-test-planning.md`, and automation review artifacts in `test-automation`.

> Before publishing ATR, bug report or QA comment bodies, read `../../agentic-qa-core/references/<provider>/publishing-gotchas.md`. Comments take Markdown (`format: Markdown`); `the description field`, the Repro Steps field and the acceptance criteria field are HTML fields that store Markdown as literal `#` and `**`.
> Format for readability: an ATR reads far better as a table (test case, status) with a short blockquote or bold line for blockers than as flat indented prose, and steps to reproduce read best as an ordered list or table. Keep tables under about 30 rows and attach wider data (`[ISSUE_TRACKER_TOOL] attachment upload`, then `[ISSUE_TRACKER_TOOL] attachment link`).

---

## 1. Bug Report Template

> **Prerequisite**: load `../../agentic-qa-core/references/<provider>/integration.md` before any `[ISSUE_TRACKER_TOOL]` call in this section (duplicate search with `[ISSUE_TRACKER_TOOL] query` `wiql`, create, comment back-reference), unless Session Start §0.1 in `SKILL.md` already loaded it.

### 1.0 Classify and frame the report first (Bug vs Defect vs Improvement)

This template files all three sibling types, which are `Bug` work items sharing one workflow. Before filing, settle the upstream decisions per `agentic-qa-core/references/defect-management-doctrine.md`, the canonical shared doctrine (do not re-derive it here):

- Issue type (Part 1): classify by the affected feature's lifecycle stage, not by where the problem was found (you may reproduce on localhost or qa while the feature is still pre-release, which makes it a Defect):
  - Bug: the feature is already live above Staging (production or a superior env, end-user visible), so it escaped the sprint gate.
  - Defect: the feature is still pre-release (Staging or below) and the problem was found during sprint testing. This is the normal output of in-sprint QA (contained, not escaped).
  - Improvement: not a broken AC but an enhancement, or an under-specified or absent AC surfaced by a test-beyond-AC.
  The three are `Bug` work items told apart by a classification tag (`bug`, `defect` or `improvement`, §1.9) that follows this classification; hardcoding one tag files defects under the wrong class.
- Area path (Part 3): `the product-area field` is mandatory. Set the affected product module (the area path must already exist in the project settings; the harness cannot create one). The `<COMPONENT>` token in the §1.2 summary is a title string; the area path is set separately.
- Three-axis parenting (Part 4): parent the issue to the QA Defect Management process epic (`qa.qa_epics.defect_epic`, found or created), never to a product or dev epic and never to the Story. Keep the source-Story link for traceability (§1.13), and let the area path carry the product area. The three axes stay separate.
- QA owner (Part 2): self-assign at create (`the assignee field`), never overwrite; set per §1.13.
- Priority (Part 5.1): auto-derived from Severity (§1.5), written to `Microsoft.VSTS.Common.Priority`.

Write mechanics (`[ISSUE_TRACKER_TOOL] update` action `create` with `workItemType: Bug`, `fields` and `parentId` through `add_child` when parenting, one write per call, read back) are in `agentic-qa-core/references/<provider>/integration.md` §6 and doctrine Part 6.

### 1.1 When to file a bug

File a bug when Stage 2 execution reveals a confirmed defect. Before filing:

1. Retest the bug once to confirm reproducibility (UI via `[AUTOMATION_TOOL]`, API via `[API_TOOL]`, data via `[DB_TOOL]`).
2. Confirm with the user. A bug is filed only after explicit human agreement that it is a real defect (gate paths: §1.12).
3. Search for duplicates in `[ISSUE_TRACKER_TOOL]` using the naming pattern below.

### 1.2 Bug summary (title)

Format: `<EPIC>: <COMPONENT>: <ISSUE_SUMMARY>`

Examples:
- `CheckoutFlow: Payment: Error message not shown for incorrect password`
- `UserAuth: Login: Session expires without warning`
- `API: Users: PUT /users/settings returns 500 on save`

### 1.3 Description (Repro Steps body)

The Bug's repro body goes in `Microsoft.VSTS.TCM.ReproSteps` (the process may name it differently: read `[ISSUE_TRACKER_TOOL]` action `get_type` for `Bug`), an HTML field (`<provider>/publishing-gotchas.md` Gotcha 1). Write it as HTML; the skeleton below shows the content, not the markup.

```
<h4>Summary</h4>
[One-paragraph summary of the bug and its impact]

<h4>Steps to reproduce</h4>
<ol>
  <li>[Step 1 - Precondition (user, login, data state)]</li>
  <li>[Step 2 - Navigation]</li>
  <li>[Step 3 - Action that triggers bug]</li>
  <li>[Step 4 - Observe bug]</li>
</ol>

<h4>Technical analysis</h4>
<ul>
  <li>File: [path if known]</li>
  <li>Function: [name/component]</li>
  <li>Network: [API call info if relevant]</li>
  <li>Console: [error messages]</li>
</ul>

<h4>Impact</h4>
<ul>
  <li>[Affected users]</li>
  <li>[Blocked functionality]</li>
  <li>[Business impact]</li>
</ul>

<h4>Related stories</h4>
<ul>
  <li>Related: #[STORY_ID]</li>
  <li>Blocks: #[other work item ids]</li>
</ul>
```

After the first write of this body shape, read the Bug back (`[ISSUE_TRACKER_TOOL]` action `get`) and check how it renders before filing more.

**Attach visual evidence.** The bug's evidence is its evidence page (the `evidence-artifact` skill). Its link goes under `## Evidence`, and the bug keeps one annotated thumbnail, attached with `[ISSUE_TRACKER_TOOL] attachment upload` then `[ISSUE_TRACKER_TOOL] attachment link` (`workItemId`, `attachmentUrl`, `comment`) after the link is written and read back before anyone says it is there. `bun run evidence build --pack <PBI>/evidence/evidence-pack-<BUG>.json --thumb <PBI>/evidence/evidence-artifact/<BUG>/<BUG>-thumbnail.png` builds the thumbnail (`evidence-artifact/references/workflow.md` §4). `![](path)` does not embed in an HTML field from a local path: the attached image is what the reviewer sees. Nothing else is attached by hand. Without an evidence page (no pack for this bug), attach one image with the same pair and a one-line comment saying what it shows. Either way the reviewer sees the failing screen on the Bug instead of hunting for it.

### 1.4 Severity matrix

| Severity | Criteria | Examples |
|----------|----------|----------|
| **Critical** | Core blocked, no workaround, data loss | Login broken, checkout fails, data corruption |
| **Major** | Main feature broken, workaround hard | Search returns wrong results, form does not submit |
| **Moderate** | Feature issue with easy workaround | Sorting broken but filtering works |
| **Minor** | Minor issue, low priority | Edge-case validation missing |
| **Trivial** | Cosmetic only | Typo, slight misalignment |

### 1.5 Priority mapping (severity -> priority)

| Severity (this table) | `Microsoft.VSTS.Common.Severity` | `Microsoft.VSTS.Common.Priority` |
|-----------------------|----------------------------------|----------------------------------|
| Critical | 1 - Critical | 1 |
| Major | 2 - High | 2 |
| Moderate | 3 - Medium | 3 |
| Minor | 4 - Low | 4 |
| Trivial | 4 - Low | 4 |

Priority is derived from Severity by this matrix and written to `Microsoft.VSTS.Common.Priority`; Severity is written to `Microsoft.VSTS.Common.Severity` (the allowed values come from `get_type`, never from memory). Override only with a one-line justification when business urgency diverges from technical severity (for example a `Trivial` typo in the landing hero that warrants priority `2`). See `agentic-qa-core/references/defect-management-doctrine.md` Part 5.1.

### 1.6 Error type (infer from behaviour)

| Error Type | When to use |
|------------|-------------|
| Functional | Feature does not match AC |
| Visual | Layout, styling, responsive |
| Content | Wrong text / typos / translations |
| Performance | Slow, timeouts, memory |
| Crash | 500, white screen, fatal |
| Data | Bad calculations, corruption |
| Integration | External service failure |
| Security | Auth bypass, data exposure, XSS |

### 1.7 Environment inference

| URL pattern | Value |
|-------------|-------|
| `localhost`, `127.0.0.1` | Dev |
| `qa.`, `-qa.` | QA |
| UAT host | UAT |
| `staging.` or `-staging.` | Staging |
| Production domain | Production |

### 1.8 Root cause

| Value | When |
|-------|------|
| Code Error | Logic bug in source |
| Configuration Error | Env var, feature flag, config |
| Infrastructure Error | Infra / deploy / CI |
| Requirement Error | Spec wrong or ambiguous |
| Working As Designed (WAD) | Not a bug |
| Third-Party Error | Library / framework defect |
| Integration Error | External service failure |
| Data Error | DB corruption, bad migration |

If unknown, set Root Cause Text to a short note such as "API returns 500 - server-side investigation needed".

### 1.9 Tags

Always include `bug` (or the classification tag of §1.0) and `exploratory-testing`. Append module or domain tags when relevant (for example `checkout`, `billing`, `api`). `the tag or label field` is one semicolon-separated string: read it, merge your tags, write the whole value.

One Story tag belongs to Reporting, never to a bug: the value of `qa.deferral.label` in `.agents/project.yaml`, which marks a Story signed off with cases still unobserved. Add and removal rules: `shift-right-deferral.md` §4 and §6.

### 1.10 Fields

#### 1.10.1 Field detection (per project)

Bug fields vary by process template (Agile, Scrum, CMMI, Basic) and by what the project added. Before creating a bug, read `[ISSUE_TRACKER_TOOL]` action `get_type` for `Bug` once. For each row in the table below:

- If the type has a field for it (a native one or one the project added), populate it through `[ISSUE_TRACKER_TOOL] update` action `create` / `update` `fields`, using the reference name `get_type` lists. Never guess a reference name.
- If the type has no such field, omit the write and put the content in the bug's Repro Steps body as a labeled section, using the headings from the "Body fallback" column.

The body always carries Steps to Reproduce. Any field that falls back here is appended as an additional section (see template at §1.10.3). A write to a field the type lacks fails the whole call.

#### 1.10.2 Field table

| Field | the tracker field | Type | Body fallback heading |
|-------|--------------------|------|-----------------------|
| Actual Result | no native field (a section of Repro Steps) | HTML | `<h4>Actual Result</h4>` |
| Expected Result | no native field (a section of Repro Steps) | HTML | `<h4>Expected Result</h4>` |
| Error Type | no native field; a tag (`error-type-<value>`) or a section | option | `Error Type: <value>` |
| Severity | `Microsoft.VSTS.Common.Severity` | option | `Severity: <value>` |
| Test Environment | `Microsoft.VSTS.Build.FoundIn` is the build; the environment is a section | option | `Test Environment: <value>` |
| Root Cause | no native field; a section | option | `<h4>Root Cause: <value></h4>` |
| Workaround | no native field; a section | HTML | `<h4>Workaround</h4>` |
| Evidence | attachment plus a section | HTML | `<h4>Evidence</h4>` |
| Fix | no native field; the `bugfix` / `hotfix` tag | option | `Fix: bugfix \| hotfix` |

Field format: HTML fields take HTML, option fields take the exact value `get_type` lists, and optional fields are omitted rather than passed as `null`.

Convention: paragraph-style content gets its own `<h4>` section (multi-line content); option-style content gets `Label: value` inline (single-line content).

#### 1.10.3 Body fallback template

When fields are missing, the bug Repro Steps body follows this structure. Include sections only for the fields that fall back here: if `Severity` exists as a field but `Actual Result` does not, the body has Steps to Reproduce and an `Actual Result` section, with no inline Severity (severity goes to its field).

```
<h4>Steps to Reproduce</h4>
<ol><li>...</li><li>...</li></ol>

<h4>Actual Result</h4>
{what actually happened}

<h4>Expected Result</h4>
{what should have happened}

Error Type: <option>
Severity: <option>
Test Environment: <option>

<h4>Root Cause</h4>
{if known after triage}

<h4>Workaround</h4>
{if applicable}

<h4>Evidence</h4>
<ul><li>Screenshot: <link></li><li>Trace: <link></li><li>Logs: <link></li></ul>

Fix: bugfix
```

#### 1.10.4 Error handling when a field write fails or a field is missing

There are two distinct failure modes:

1. The type has no such field (`get_type` does not list it): use the body fallback (§1.10.3). This is the documented degradation path, not an error, and it needs no warning beyond a note in the QA comment that the field landed in the body.
2. The field exists but the write fails at runtime: `[ISSUE_TRACKER_TOOL] update` rejected the value (permissions, a rule on the process, value validation). Do not discover or guess alternative field names. A guess corrupts data silently.

On a runtime failure:

1. Inform the user with the Field Error template below.
2. Create the bug anyway with the fields that succeed.
3. Add a comment to the created bug noting which field failed and why.
4. As a last-resort fallback for that specific field, embed its value in the body using the heading from the §1.10.2 table.

Field Error template (user-facing):

> ⚠️ Field `{FIELD_NAME}` (`{REFERENCE_NAME}`) could not be set on `#{BUG_ID}`.
> The bug was created without it. Please contact your the tracker project administrator to verify the field and its
> rules for the `Bug` type, then read the type again with `[ISSUE_TRACKER_TOOL]` action `get_type`.

### 1.11 Attachments

Use absolute paths under the work item's local `evidence/` folder, and attach with `[ISSUE_TRACKER_TOOL] attachment upload` then `[ISSUE_TRACKER_TOOL] attachment link`. Supported: `.png`, `.jpg`, `.gif`, `.mp4`, `.log`, `.txt`, `.pdf`. Provide the 1-2 most informative screenshots (the bug state, not navigation screens).

Evidence file naming is mandatory. Name every file in `evidence/` as `{ID}-step{NN}-{action}.{ext}`: `{ID}` is the work item id, `step{NN}` is the zero-padded step number tying the file to a specific reproduction or test step, `{action}` is a short kebab-case description, and `{ext}` is one of `png`, `jpg`, `gif`, `mp4`, `log`, `txt`, `pdf` (plus capture-format extensions such as `har` for network traces). Examples: `12411-step1-form-validation.png`, `12101-step3-error-shown.png`, `20202-step2-network-trace.har`. The `step{NN}` token lets bug reports (§1.3 Steps to Reproduce) and regression analysis reference each piece of evidence by step.

The shared bucket model (auto-logs, real evidence, annotation intermediates), the annotated-image suffix and the verify-on-disk discipline live in `../../agentic-qa-core/references/evidence-conventions.md`; this section is authoritative for bug-attachment naming only. When the bug is visual/positional and got a marked-up capture via the `bug-screenshot-annotation` skill, that annotated PNG leads the attachment list ahead of the raw shot.

### 1.12 Human confirmation gate

Before calling `[ISSUE_TRACKER_TOOL]` `[ISSUE_TRACKER_TOOL] update` action `create`, present the full draft (title, severity, error type, environment, field summary, attachments list) and wait for the user's OK. The gate always runs.

The same three paths cover every confirmation in this file (§1.1, §3.2, §3.4, §5.0), per `agentic-qa-core/references/decision-protocol.md`. With a person present, they approve in chat. A supervised worker sends the draft to its conductor, who holds the gate. In a routine with nobody, the delegating brief is the approval source when it covers the decision; without one, save the draft in the PBI folder, file and post nothing, and report.

### 1.13 Post-creation

1. Create the traceability link between the Bug and the Story under test. The `Related stories` prose in the body (§1.3) is human-readable documentation only; the operational edge is a real work item link. When the Bug is filed against a Story under test, create:

   ```
   [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] link write action=link:
     project: <the project>
     id: {BUG_ID}
     type: related            # Bug related Story (symmetric: the title and the Story reference carry the meaning)
     updates: [{ targetId: {STORY_ID} }]
   ```

   `related` is the defect-causation edge of `agentic-qa-core/references/traceability-linking.md` §3; create one edge, then run the mandatory read-back (`[ISSUE_TRACKER_TOOL]` action `get`, `expand: relations`, confirm the Story appears on the Bug), per §4 there. If the server rejects the `type`, read the error and apply §6 there; never substitute another type silently.
2. Comment on the related story with a back-reference: `Bug found during exploratory testing: #{BUG_ID} - {title}` (`#{BUG_ID}` links the work item).
3. Set the QA owner to self (`the assignee field`), the authenticated session user who filed the report, at create time. Never overwrite an existing owner: read the current value first and write only if it is empty, or on an explicit, justified handover. This is the QA owner of the issue; triage later hands the Bug to the dev. Per `agentic-qa-core/references/defect-management-doctrine.md` Part 2 and `agentic-qa-core/references/artifact-lifecycle.md` §2.
4. Update the work item's local PBI `context.md` with the new bug id.
4. Update the ticket's PBI `context.md` with the new bug key.

---

## 2. Test Report Template (ATR body)

### 2.1 Prerequisites

- Every Stage 2 TC is PASSED, FAILED, or NOT RUN with a recorded `DEFERRED (execution)`. With a confirmed FAIL, report at once and list every open `BLOCKED` case; without one, an open `BLOCKED` holds the report, because it gates the sign-off (`agentic-qa-core/references/discovery-driven-doctrine.md` §5.4).
- Evidence under `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/evidence/`.
- Bugs, if any, already filed per §1.
- the tracker setup (project, Test Plan id, ATS suite id) resolved in Session Start (§0) and persisted in `test-session-memory.md`.

### 2.2 ATR plain-text body

The ATR is one structured comment on the Story (§2.3), and a bug's `ReTest` record is the same body on the Bug.

```
{STORY_ID} TEST RESULTS
Tested: {date}
Environment: {the environment the cases were observed in (the ATR Test Environment)}
Tester: {name/email}
Result: {PASSED | FAILED | PASSED WITH ISSUES | PASSED WITH DEFERRALS | WAITING FOR OWNER OK} ({passed}/{total})

SUMMARY
  {Brief description of what was tested}
  {Overall outcome statement}

TEST CASES
  TC-{id}: {name} ... {status}
  TC-{id}: {name} ... {status}

DEFERRED (EXECUTION) CASES
  {None | TC-{id}: DEFERRED (execution) {date} by QA decision: {reason}; follow-up #{ID}}
  {Story, Tech Story or Tech Debt with a deferral:}
  {each deferred case's preflight record, preflight-gate.md §"Record"}
  Owner OK: {owner}, {date}, {comment link | board answer event}; read back: {author}, {time} | owner OK given in session, {timestamp} | pending | refused {answer, pointer or in session}
  Story tag: {tag}, read back {date}
  Team notice: {comment link}; chat notice: {sent | skipped, no provider}
  Shift-right test plan: Shift-Right Test Plan: {sprint}

DROPPED (OUT OF SCOPE)
  {None | TC-{id}: DROPPED, out of scope: {why}}

TEST DATA
  {Entity}: {name} (ID: {id})

BUGS FOUND
  {None | list with #{BUG_ID} - severity}

EVIDENCE HANDOFF
  {the §3.5 block: the evidence page URL, one line per bug page, the ranked deep links}

OBSERVATIONS
  {Notable findings, edge cases, UX feedback}

RECOMMENDATIONS
  {Automation candidates, future testing, improvements}
```

"Result" values: `PASSED` (all TCs pass), `FAILED` (one or more fail), `PASSED WITH ISSUES` (all pass but with notable observations, or a FAIL recalibrated to GO-with-debt per §5.0), `PASSED WITH DEFERRALS` (none FAILED, and every case that did not pass is a recorded `DEFERRED (execution)` listed under DEFERRED (EXECUTION) CASES; on a Story it carries the owner OK and the tag of `shift-right-deferral.md`). With both a recalibrated FAIL and a deferral, the result is `PASSED WITH DEFERRALS` and the recalibration is recorded in Observations. `({passed}/{total})` leaves dropped cases out of the total. The per-TC statuses come from the latest `## Test Result` comment on each Test Case (§2.3), not from the Test Case's lifecycle state (`the lifecycle state`, which records authoring, not execution).

### 2.3 Upload (ATR comment and per-TC result comments)

One model, three writes, each read back (`[ISSUE_TRACKER_TOOL]` action `list_comments`).

> **Prerequisite**: load `../../agentic-qa-core/references/<provider>/integration.md` before any call below. Skip if Session Start §0.1 in `SKILL.md` already loaded it.

> **ATR comment**: the ATR is the structured comment `## Acceptance Test Results (ATR)` on the Story, titled `ATR: {STORY_ID}: Story Testing`. The Story-level run, named Story Testing, runs once per sprint. It is created in Stage 1 as a skeleton, always carrying the `Test Environment` line from `active_env` in `.agents/project.yaml` (no ATR without an environment; hard gate in `agentic-qa-core/references/stage-gates.md` §Stage 1). Its test list is derived from the Story's ATS membership. Stage 3 fills its body below. Bug retests use the comment `ReTest: {BUG_ID}: {summary}` on the Bug (same environment rule), and record the repro Test Case's run there.

**Limitation (state it in the ATR whenever results appear):** the MCP cannot create a Test Run or record a Test Result. The per-TC outcome is a structured comment on the Test Case, with optional evidence attached; native Test Runs and the Test Results tab exist only when the CI pipeline publishes the JUnit file Playwright already emits, and the MCP can only read them (`[TMS_TOOL] build-results read`). Never write "Test Run created" or "result recorded in the Test Plan".

```
# 1. Final ATR comment on the Story (update the Stage 1 skeleton in place, or add it when none exists)
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=update | add:   # update needs the skeleton's commentId
  project: <the project>
  workItemId: {STORY_ID}
  format: Markdown
  text: |
    ## Acceptance Test Results (ATR)
    {ATR body from §2.2, with the Test Environment line (from active_env, set in Stage 1; confirm, never blank)}

# 2. One result comment per TC that executed in this session
for each {TC_ID, result} in run:
  [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] comment write action=add:
    workItemId: {TC_ID}
    format: Markdown
    text: |
      ## Test Result: PASSED | FAILED | NOT RUN
      - Environment: {env}
      - Run: {CI build link, or "manual session {STORY_ID}"}
      - Date: {YYYY-MM-DD}
      - Evidence: {attachment name or none}
      - Notes: {failure message, blocking bug #id, or for NOT RUN the "DEFERRED (execution) {date} by QA decision: {reason}; follow-up #{ID}" line}

# 3. Evidence for a failure (optional)
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] attachment upload: fileName, content
[ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] attachment link: workItemId={TC_ID}, attachmentUrl, comment
```

`PASSED` or `FAILED` only from a run observed in the environment the Test Case's precondition names (`<provider>/integration.md` §7); otherwise `NOT RUN` with the reason. A comment is append-only history: correct your own latest comment with `update`, and never rewrite someone else's. If the run was published by the CI pipeline, read its native results with `[TMS_TOOL] build-results read` (`buildid`, `outcomes`) and cite them in the ATR instead of re-typing them.

### 2.4 "Mark ATR complete" semantics

"Complete" is a final comment plus the right lifecycle moves, not a state of mind. Canon: `agentic-qa-core/references/artifact-lifecycle.md` §1.

| Check | Completion signal |
|-------|-------------------|
| ATR comment | The `## Acceptance Test Results (ATR)` comment carries the full body (not the Stage 1 placeholder) and the Test Environment line. A comment has no state, so there is nothing to transition. |
| Per-TC results | Every linked TC has a `## Test Result` comment at a terminal outcome (PASSED / FAILED), or stays `NOT RUN` with its `DEFERRED (execution)` line in the comment and in the ATR. An unexecuted case is not recorded FAILED, because that would report a defect nobody observed (see `sprint-orchestration.md` Stage 3 step 3-bis). |
| Bug retest | The `ReTest: {BUG_ID}: {summary}` comment on the Bug (and on the repro Test Case) is final once the run is recorded PASSED or FAILED. |

On a Story, Tech Story or Tech Debt with a deferral the ATR and the ATP are completed only after the owner's OK is verified (`shift-right-deferral.md` §3). A `DROPPED` case has no run to record: it left the run set (`preflight-gate.md` §"Verdicts").

Stage 3 finishes the ATP and hands the ATS to Stage 4: the ATP comment is final once results are in (refresh it in place with `update` when the acting user wrote it). The ATS is a suite and has no state: write the fields Stage 3 really knows on its TCs (the analysis and the outline it authored) and leave the ROI-dependent ones empty, because TCs still at `ready` with no verdict are the hand-off marker to Stage 4, and `/test-documentation` fills them after the ROI verdict (`artifact-lifecycle.md` §1). On an unmapped state run the `artifact-lifecycle.md` §4 fallback and ask; a silent skip hides unfinished work.

> **TC body**: the test-case body is the `Test Case` description (an HTML field) plus the structured steps field for a Manual TC (`<provider>/publishing-gotchas.md` Gotcha 2).
### 2.5 Local notes (`context.md`)

The ATR is canonical in the tracker (the comment on the Story); no local file mirrors it. Read it back from the MCP when you need it.

Also append to `context.md`:

```markdown
## Final Status

**Result:** {PASSED | PASSED WITH ISSUES | PASSED WITH DEFERRALS | FAILED}
**Workflow Complete:** {date}
**Next:** {the qa_approved moment | Wait for fixes}
```

### 2.6 Report-to-user summary

Present Total / PASSED / FAILED / Pass Rate % as a 4-row summary when closing the work item.

---

## 3. QA Comment Templates

Four comment templates cover the two paths (Story, Bug) and two outcomes (pass, fail). Pick by work item type and result. A Story, Tech Story or Tech Debt with a deferral also gets the notice of §3.6, before its result comment.

**Real-link rule.** Any work item a comment names as a blocker or filed defect (the `DEFECT:` line in Template B, back-references to bugs, blocking-item mentions in prose) is written as `#{ID}`, which the tracker turns into a link to that work item in a comment. A bare number without the `#` does not link, and an unclickable blocker reference defeats the point of naming it. Use `#{ID}` only for real work item ids, never for a count or a step number (`#1` links to an unrelated item; `<provider>/publishing-gotchas.md` Gotcha 4). The traceability link (§1.13, §5.1) is separate and still mandatory: the `#{ID}` mention serves the human reader, the work item link serves the graph.

### 3.1 Template A — Story PASSED

```
QA Testing Complete - #{STORY_ID}

Environment: {the environment the cases were observed in (the ATR Test Environment)}
Result: PASSED ({passed}/{total} TCs)

TEST DATA USED:
- {Entity type}: {name} (ID: {id})

VERIFIED BEHAVIORS:
- AC1: {brief description} - VERIFIED
- AC2: {brief description} - VERIFIED

{If any case was deferred:}
DEFERRED (EXECUTION) CASES (not observed; QA decision, follow-up open):
- TC-{id}: {reason} - follow-up #{ID}
Owner OK: {owner}, {date}, {comment link | board answer event | owner OK given in session, <YYYY-MM-DD HH:MM>}
Story tag: {tag}
Shift-right test plan: Shift-Right Test Plan: {sprint}

{If any case was dropped:}
DROPPED (OUT OF SCOPE):
- TC-{id}: {why}

{If clarifications obtained:}
CLARIFICATIONS:
- {Brief note}

Artifacts: ATP comment, ATR comment, Test Cases #{ids}
```

### 3.2 Template B — Story FAILED (confirmed defect)

Use only after the AI and the user agree the defect is real (gate paths: §1.12).

```
QA Testing Complete - #{STORY_ID}

Environment: {the environment the cases were observed in (the ATR Test Environment)}
Result: FAILED ({passed}/{total} TCs)

TEST DATA USED:
- {Entity type}: {name} (ID: {id})

VERIFIED BEHAVIORS:
- AC1: {brief description} - VERIFIED

FAILED VERIFICATION:
- AC3: {brief description} - FAILED
  Expected: {what should happen}
  Actual: {what happened}
  Impact: {user/business impact}

{If any case is blocked:}
BLOCKED (not observed, still open):
- TC-{id}: {reason}

DEFECT: #{BUG_ID}: {short description}   <- real link through `#`, never a bare number (§3 real-link rule)

Artifacts: ATP comment, ATR comment, Test Cases #{ids}
```

### 3.3 Template C — Bug VERIFIED (retest, fix works)

```
QA Bug Verification - #{BUG_ID}

Environment: {the environment the cases were observed in (the ATR Test Environment)}
Result: VERIFIED - Bug fix confirmed

TEST DATA USED:
- {Entity}: {name} (ID: {id})

VERIFICATION:
- Original bug scenario: No longer reproduces
- Expected behavior: Now works correctly
- Regression check: No issues found

Artifacts: ATP comment, ReTest comment
```

### 3.4 Template D — Bug NOT FIXED

Use only after the AI and the user agree the bug still reproduces (gate paths: §1.12).

```
QA Bug Verification - #{BUG_ID}

Environment: {the environment the cases were observed in (the ATR Test Environment)}
Result: NOT FIXED - Issue persists

TEST DATA USED:
- {Entity}: {name} (ID: {id})

VERIFICATION FAILED:
- Reproduction steps: {steps taken}
- Expected: {what should happen}
- Actual: {what still happens}

Returning to dev for review.

Artifacts: ATP comment, ReTest comment
```

### 3.5 Evidence Handoff (emit at Stage 3 close whenever UI, API or DB evidence exists)

All evidence a reader needs lives on the ticket's evidence page: one private page per story ticket under test and one per bug filed, built from the evidence pack the session wrote during Stage 2 (annotated screenshots, expected vs actual, API requests, SQL results). The `evidence-artifact` skill owns it. Build and publish per its `references/workflow.md` §3 before composing this handoff, so every line below carries a real URL. The handoff is produced whenever evidence exists, on any verdict (pass, fail, bug, open question).

This block is for the human (printed in chat) and is also the ATR's one evidence list: it goes into the ATR body as its `EVIDENCE HANDOFF` section in the same update that marks the ATR complete (§2). The ATR carries no second list. The QA comment carries only the page link, in its footer (`Evidence → [evidence page](<url>)`), and each TC's notes get their own deep link (`evidence-artifact/references/workflow.md` §3 step 6). The tracker keeps one image per bug, the thumbnail in the bug's Description (§1.3); nothing else is attached by hand.

What to emit:

1. Evidence pages: the ticket's page URL, then one line per bug page (`{BUG} — {title} — <url>`), plus the owner line "Published private: share it from the page's Share menu."
2. What the page proves, ranked: 1-4 lines, each a business caption naming its case, with the case's deep link (`<url>#{KEY}.{TC}`). The headline proof comes first, then edge cases and controls.
3. Local pack: the absolute path of `evidence/evidence-pack.json` and the screenshot folder, for the operator on this machine. It never goes in the tracker.

Format (chat + the `EVIDENCE HANDOFF` section of the ATR):

```
### Evidence Handoff — {ID}
Evidence page: <url>   (published private; share it from the page's Share menu)
Bug pages: {BUG} — {title} — <url>

What it proves:
1. {TC} — {business caption} — <url>#{KEY}.{TC}
2. {TC} — {business caption} — <url>#{KEY}.{TC}

Local pack: {absolute path}/evidence/evidence-pack.json (screenshots beside it)
```

When the page could not be published (the Artifact tool is unavailable in the session, or the build stopped and named the field): say so in the handoff (and in the mailbox for a fleet worker). The conductor publishes from the pack (`evidence-artifact/references/workflow.md` §3). Until then the handoff lists the ranked screenshot files by absolute path with the same captions, `ls`-verified, and the ATR line says the page is pending; replace it once the URL exists.

Rules:

- Emit it whenever UI, API or DB evidence exists, whatever the verdict.
- Captions are business outcomes, not mechanism: "discount now its own line, total unchanged", not "panel screenshot at 1280px".
- Verify each file exists on disk first (`ls` the evidence dir). A capture a subagent only claimed to take is not cited (`../../agentic-qa-core/references/evidence-conventions.md` §3).
- The page holds the API and SQL proof, credentials redacted when the pack was written (`evidence-artifact/references/privacy.md`); the handoff does not repeat request blocks.
- A link is the published page URL; the comment carries no local path.
- The AI says the page was published private and does not claim the owner shared it.
- Do not hand over or embed a Playwright trace, HAR or raw network dump in the tracker, a PR or an evidence page: a trace bundles every network response the run captured, including unrelated data. Traces stay on the machine, gitignored, for local debugging.

Naming: files in `evidence/` follow §1.11 (`{ID}-step{NN}-{action}.{ext}`) or the Stage 2 exploration family; annotated images use the dedicated suffix (full model in `../../agentic-qa-core/references/evidence-conventions.md` §2).

### 3.6 Shift-right deferral notice (before the owner's OK)

The contract comment of `shift-right-deferral.md` §2, one per Story, covering every deferred case.

```
Shift-Right Deferral Notice - #{STORY_ID}

NOT TESTED (in scope, blocked from outside QA):
- TC-{id} ({AC id}): {behaviour nobody observed}
  Why external: {Infrastructure | Third party | Owed precondition}: {what is missing}
  Tried: {each attempt and its result}
  Owes: {person or team} to provide {what}; {requested on {date}, {link} | already due by {link} | requested late on {date}, {link}}
  Follow-up: #{ID}: {title}

WHAT MOVING ON MEANS:
With the owner's OK the Story is signed off tagged {tag}. These cases stay unverified wherever the Story goes next.

WHEN THE PRECONDITION ARRIVES:
QA runs these cases in {environment}, records the result and removes the tag once all pass. A failure is filed as an issue.

Owner OK requested from: {owner}. To approve, reply on this ticket naming the case ids.
```

---

## 4. When to write which artifact

| Situation | Bug report | Test report (ATR) | Comment template |
|-----------|-----------|-------------------|------------------|
| Story all TCs PASSED | — | Yes | A |
| Story any TC FAILED | Yes (per failure) | Yes | B |
| Story TC FAILED but recalibrated to non-defect (framework-default/mitigated, §5.0) | Low-priority follow-up only (not a blocker) | Yes (result `PASSED WITH ISSUES`, record gate outcome) | A + recalibration note |
| Bug retest confirms fix | — | Yes (abridged) | C |
| Bug retest reproduces | — | Yes (abridged) | D |
| Triage SKIP (code review only) | — | — | Short code-review note on the work item |
| Regression-only finding mid-exploration | Yes | — (fold into current ticket ATR) | (adds to A/B) |

An abridged ATR for a bug is the same plain-text body with the `TEST CASES` section adapted: it lists the repro Test Case's run (PASSED/FAILED) recorded in the `ReTest: {BUG_ID}: {summary}` comment, or, when no Test Case was created in-sprint, the reproduction scenario instead (the bug itself is the implicit test case).

---

## 5. Close-after-Stage-3 semantics

Once Stage 3 closes, the work item state moves forward and the tracker (the ATR, the Test Case result comments) becomes the source of truth for Stages 4, 5 and 6.

### 5.0 Severity recalibration gate (before any blocking transition)

A failing Story TC does not automatically mean a blocking defect. Security, auth, integration and "secure-cookie / header" findings often have a framework-default explanation that changes their severity, and firing `defect_reported` → `blocked` on one of those over-blocks the Story and burns a fix cycle on a non-defect. Run this gate for any Story TC FAIL before choosing the transition in §5.1. It is the Stage-3 Story-TC counterpart of the bug veto/risk tree (`acceptance-test-planning.md` §0.1/§0.2) that runs for bugs at Stage 1.

Apply the gate when the failing TC is of the security, auth or framework-default class (cookie flags, CSP/CORS/HSTS headers, SDK-by-design behavior, token rotation defaults, rate-limit defaults). For an ordinary functional FAIL with no such explanation, skip the gate and take the mechanical path in §5.1.

Before any blocking transition, the verdict step does three things:

1. State the mitigation hypothesis if one plausibly applies, for example "`Secure`/`HttpOnly` are framework defaults under HSTS preload", "missing CSP is the deploy platform's default and is set at the edge", "session SDK rotates tokens by design". If none applies, say so explicitly.
2. Cite one verification fact that supports or refutes the hypothesis: a config line, a response header observed, a framework doc reference, a DB/cookie attribute actually read. One fact, not a paragraph.
3. Surface it to the user whenever the finding is of the security, auth or framework-default class. The user (or dev review) confirms the recalibration, because QA does not silently downgrade a security finding. Gate paths: §1.12; a routine with no covering brief makes no blocking transition and reports the open hypothesis.

Outcomes:

| Gate result | Verdict | Transition |
|-------------|---------|------------|
| Confirmed real defect (hypothesis refuted or none) | FAILED | mechanical §5.1 path (`defect_reported`/blocked or non-strict, file the bug) |
| Recalibrated to non-defect / low pre-prod debt (hypothesis confirmed + fact cited + user OK) | **GO-with-debt** = `PASSED WITH ISSUES` (`PASSED WITH DEFERRALS` when a case is also deferred, the recalibration in Observations) | No blocking transition; Story signs off; record the recalibration + cited fact + a follow-up note in the ATR (and, if it is genuine pre-prod debt, file a low-priority follow-up, not a blocker) |

Record the gate outcome (hypothesis, cited fact, decision) in the ATR Observations so the audit trail shows why a P1 FAIL did not block.

### 5.1 Actions at close

A Story, Tech Story or Tech Debt with a deferral first runs `shift-right-deferral.md` §2-4: post the notice, verify the owner's OK (§3 there), then apply the tag and read it back. Its sign-off is `qa_sign_off`, or `test_finished` for the tech types. A refused OK returns the cases to `BLOCKED` (§3 there). A bug retest never closes on a deferral. With the OK pending or refused, the Story is waiting for owner OK (`shift-right-deferral.md` §3): actions 1, 2 and 4 do not run, so the ATR comment stays open, the ATP and ATS stay as they are, no pass result comment is posted, the Story stays at the `in_test` moment and the report reads `waiting for owner OK`. The shift-right plan rows follow action 4.

1. ATR comment finalised on the Story per §2.3 and §2.4, each executed Test Case carrying its `## Test Result` comment, together with the ATP comment (results are in). Leaving a Test Case at `Design` / `draft` fails the Reporting DoD (sprint-testing anti-pattern S18). The ATS has no state: its TCs stay at `ready` on purpose, as the hand-off to Stage 4. Say in the ATR that the results are comments and that native Test Runs come only from the CI pipeline's JUnit publishing.
2. QA comment posted (Template A, B, C or D) via `[ISSUE_TRACKER_TOOL]`.
3. Evidence Handoff emitted per §3.5 (the page URLs, ranked deep links, the local pack; the same block is the ATR's evidence section).
4. Work item state changed through the lifecycle moments (live `the lifecycle state` names from `[ISSUE_TRACKER_TOOL]` `get_type`, `artifact-lifecycle.md` §1.0 and §4): Story PASSED (every case PASSED, or `DEFERRED (execution)` listed in the QA comment, and then only after the notice, the owner's cited OK and the tag read back, `shift-right-deferral.md` §2-4) -> the `qa_approved` moment (via `qa_sign_off`); Bug VERIFIED -> the `closed` moment (via `retest_passed`); Story FAILED (run the §5.0 recalibration gate first for any security, auth or framework-default FAIL: a recalibrated finding becomes GO-with-debt and takes the PASSED path, not a blocking state change) with `{{FORMAL_BLOCKED_GATE}}=true` -> the `blocked` moment (via `defect_reported`); Story FAILED non-strict -> left at `in_test` with linked bug; Bug NOT FIXED -> left at `ready_for_qa` pending dev. See `sprint-orchestration.md` Briefing 4 Step 5 for the full decision tree.
5. Create the blocking traceability link, Bug `predecessor` of the Story. Whenever the `defect_reported` → `blocked` gate fires (`{{FORMAL_BLOCKED_GATE}}=true`), the state change alone does not record the dependency; create the work item link so the block gate and coverage consumers can walk it:

   ```
   [ISSUE_TRACKER_TOOL] [ISSUE_TRACKER_TOOL] link write action=link:
     project: <the project>
     id: {STORY_ID}
     type: predecessor        # the open Bug must close first: it is the Story's predecessor
     updates: [{ targetId: {BUG_ID} }]
   ```

   Create one edge, then run the mandatory direction check (`[ISSUE_TRACKER_TOOL]` action `get`, `expand: relations`: the Story lists the Bug under `predecessor`); full mechanics in `agentic-qa-core/references/traceability-linking.md` (§2 link types, §3 the blocking edge, §4 directionality and verification, §6 on why a `predecessor` edge is not silently degraded to `related`). To repair a wrong direction, unlink first, then link the right way round.
6. PBI `context.md` updated with `Final Status` block.
7. Nothing to commit: the ATR is canonical in the tracker, and `context.md` is disposable session output (see `.agents/instructions/agent-local-context-pbi.md`).
8. For sprint-wide mode, the sprint log is appended only now: one entry in `.session/sprint-testing/sprint-{N}/progress.md` mirrored as one `## STP log` comment on the QA Master Test Plan Epic (Stage-3 gate; append-only on both sides).

### 5.2 Next stage routing

| Result | Next | Skill to load |
|--------|------|---------------|
| Story PASSED with TCs worth automating | Formalize TCs + ROI | `test-documentation` (Stage 4) |
| Story PASSED but all TCs Manual-only | Close, no handoff | — |
| Story FAILED | Wait for fix -> re-run Stage 2 on failed TCs -> repeat Stage 3 | (loop) |
| Bug VERIFIED | Bug-driven decision (golden rule + ROI + the person's signature), then automate a signed Candidate | `test-documentation` (Stage 4), then `test-automation` (Stage 5) |
| Bug NOT FIXED | Return to dev | — |
| Release window near | CI regression suite | `regression-testing` (Stage 6) |

### 5.3 Mixed results

When some TCs pass and others fail, set the ATR result to `FAILED` (one or more fail, per the §2.2 "Result" values); `PASSED WITH ISSUES` is only for a FAIL recalibrated per §5.0. File bugs for the failures. Handoff to Stage 4 stays open, since the passing TCs are still eligible for ROI evaluation.

### 5.4 Error handling

| Situation | Action |
|-----------|--------|
| TCs NOT RUN without a recorded deferral | Run the blocking ladder (`agentic-qa-core/references/discovery-driven-doctrine.md` §5); do not sign off. A confirmed FAIL is still reported at once, with those cases listed `BLOCKED` and the ATR left `active` |
| ATR comment does not exist on the Story | Stage 1 was skipped — return and run `acceptance-test-planning.md` |
| Cannot write the ATR or a result comment via `[ISSUE_TRACKER_TOOL]` | A 401 / 403 is the Critical Rule #10 stop (sign in again, restart the session); otherwise surface the raw error and do not retry blindly |
| Field write error on bug | Create bug without that field, note the failure in a bug comment, inform user to contact the tracker project administrator |
| Work item cannot change state | The process may require a field filled or restrict who moves it; read the exact error, fill what the stage legitimately knows, and follow `artifact-lifecycle.md` §4.2 |

---

## 6. Pre-flight checklist

- [ ] Every Stage 2 TC is PASSED / FAILED on observation, or NOT RUN with a recorded `DEFERRED (execution)`; no open `BLOCKED` before a sign-off (a FAIL report lists them)
- [ ] Bugs, if any, filed with complete fields (§1.10) and human confirmation
- [ ] ATR body written in the §2.2 format and posted as the `## Acceptance Test Results (ATR)` comment on the Story, each executed Test Case carrying its `## Test Result` comment, all read back (§2.3); no Test Run claimed
- [ ] Correct QA comment template (A/B/C/D) posted via `[ISSUE_TRACKER_TOOL]`, with real links for blocker or defect tickets (§3)
- [ ] Story, Tech Story or Tech Debt with a deferral: §3.6 notice posted, owner OK verified and cited in the ATR, tag read back before the state change, shift-right plan rows written (`shift-right-deferral.md`)
- [ ] Evidence Handoff emitted (§3.5) and written as the ATR's `EVIDENCE HANDOFF` section; each bug's one thumbnail embedded with `bun run evidence attach` and read back
- [ ] Work item state changed (story PASSED -> the `qa_approved` moment; bug VERIFIED -> the `closed` moment) and `context.md` updated with the Final Status block
- [ ] Sprint-wide only: sprint `progress.md` entry appended and mirrored as one `## STP log` comment after the above
- [ ] Next-stage routing identified (`test-documentation` / `test-automation` / `regression-testing`, or none)

---

## 7. Slack reports with tables (macOS clipboard paste — optional delivery channel)

Slack does not render markdown tables, tab-separated text, or `[label](url)` pasted from the composer. It does render rich content when the clipboard carries the canonical `public.html` flavor (what copying cells from Google Sheets produces). So when the user asks for a QA report "for Slack", deliver it through the clipboard via the bundled helper `cli/slack-clip.js` (JXA, macOS-only, no config, no network: it never talks to the Slack API and the human pastes manually).

Delivery model: `report = 1 PROSE message + 1 message per TABLE`.

- Prose piece: one HTML file using `<p>`, `<ul><li>`, `<b>/<i>/<u>/<s>/<code>/<a>`. Pastes as one rich message.
- Table piece: its own paste from a **table-only** HTML file (`<table>…</table>`, nothing before or after). Slack allows one table per message and detects "render as table" from the clean-TSV plain-text flavor the helper derives. Mixing table with prose in one paste flattens the table into a run-on line.

Flow:

1. Author each piece as a small HTML file in the session scratchpad. Use entities for non-ASCII (`&#8594;` for →, `&#8212;` for —, `&gt;`); header cells in `<b>`; links as `<a href>`.
2. Run: `osascript -l JavaScript cli/slack-clip.js <piece.html>` — expect `public.html=true plain-text=true`.
3. Tell the user the clipboard is live and to paste with Cmd+V before copying anything else. Multi-piece: set → paste → confirm → set the next piece.

The helper already handles two gotchas: a trailing newline after `</table>` and blank lines between TSV rows both make Slack silently drop the table, so the helper trims and emits clean single-newline rows. Alternatives that do not work: `pbcopy` or plain TSV (raw text, no table), AppleScript `«data HTML»` (a dynamic UTI Slack ignores), and Slack Block Kit (no multi-column table block for channel messages).
