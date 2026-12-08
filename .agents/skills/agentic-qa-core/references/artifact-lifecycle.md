# Artifact lifecycle: which state each harness artifact lives in, who moves it, and what to do when the value is missing

> Shared doctrine cited by every workflow skill. It sits beside `stage-gates.md` (what must
> be true to advance a stage), `traceability-linking.md` (which edges must exist) and
> `defect-management-doctrine.md` (how a quality issue is classified, parented and owned).
> Stage-gates says the stage is done; this file says the artifacts the stage touched are in
> the state they belong in, and that someone owns them.
>
> Load this before writing any state. The lifecycle names below (`backlog`, `ready_for_qa`,
> `in_test`, `qa_approved`, `candidate`, `automated`, ...) are the methodology's vocabulary. The
> tracker decides which concrete state, automation status, status or label realizes each one, and
> that mapping is read live from the provider and never written from memory (§1.0).
>
> **This file is provider-neutral.** The object that carries each artifact, the live-state read, the
> state-versus-tag (or state-versus-label) mechanics and the machine steps of the fallback are in
> `references/<provider>/lifecycle.md`. Where this file says "state", a provider that transitions a
> workflow status reads "status"; where it says "tag", a provider that has labels reads "label".

## Why this file exists

An artifact that is created and never moved looks the same as one nobody worked on. A Test Case
left in `Design` after its Story shipped says the case was never finished; a QA task left open
says the pre-sprint work is still going. The skills created the artifacts, wrote their bodies,
linked them, and left them where the create call dropped them. The cause was that the harness
had no declared lifecycle for the QA artifacts, so no skill could say where each should end.

---

## 1. The lifecycle table

Read a row as: the artifact is born here, this stage moves it there, and it ends here. "Created in"
is whatever the create call lands on; the tracker decides that, not the skill. Everything after
that is the harness's job. The **Object** column names the artifact's home in the methodology's
terms; which provider object realizes it is `references/<provider>/lifecycle.md` §1.

### 1.0 Moments, states and tags

A QA moment is realized in one of two ways, in this order:

1. **A live state the item's type already has** (process templates differ and a team may add states).
   Read the type's live states through the provider (`references/<provider>/lifecycle.md` §2). Match the
   moment to the closest state with the synonym table of §4.1. The first time a project needs a
   moment, confirm the match once through one question and record it in the session
   `test-session-memory.md`; it is sticky for the session.
2. **A tag** when no state fits: `qa-ready`, `qa-in-test`, `qa-approved`, `qa-blocked` on the item
   (read-merge-write), plus a comment saying what happened. A tag moment is as real as a state
   moment: the verifier reads it the same way.

Never write a state name the live type does not list. A moment the project cannot represent either way is reported, not faked.

| Artifact | Object | Created by | Created in | Moved by → target | Terminal |
|---|---|---|---|---|---|
| **Story** | the requirement under test (`User Story` and its peers) | PO (external) | `backlog` | `/shift-left-testing` handoff: tags only (`shift-left-reviewed`), never a state · `/sprint-testing` Execution: `start_testing` → `in_test` · Reporting PASSED: `qa_sign_off` → `qa_approved` · Reporting FAILED (formal gate): `defect_reported` → `blocked` | released by the team, never by the harness |
| **Bug / Defect / Improvement** | the quality-issue type (a Defect or Improvement is a Bug with a classification tag, `defect-management-doctrine.md` Part 1) | `/sprint-testing` Reporting (filed) | `open` | dev owns `start_fixing` → `in_progress` … `fixed_and_deployed` → `ready_for_qa` · `/sprint-testing` retest PASSED: `retest_passed` → `closed` · regression after close: back to `ready_for_qa` or `open` | `closed` |
| **Product Epic** | the product container item | PO (external) | `backlog` | the harness never moves a product epic | done by the PO |
| **QA process epics** (QA Defect Management · QA Master Test Plan) | the QA bucket item, tagged `QA-Artifact` | project setup (`qa.qa_epics.*`) | `backlog` | never moved: permanent buckets, not work, so nobody "completes" one | n/a (stays wherever setup left it) |
| **Test Case (TC)** | the Test artifact | `/sprint-testing` Planning (per `testing.tc_creation_stage`) · `/test-documentation` Document | `draft` | authoring: `start_design` → `in_design`, `ready_to_run` → `ready` · `/test-documentation` Candidate verdict (signed): `approve_to_automate` → `candidate` · Manual verdict: `for_manual` → `manual` (from `ready`) · Deferred: stays `ready` · `/test-automation`: `start_automation` → `in_automation`, `create_pr` → `pull_request`, `merged` → `automated` (only once the code is on the production branch, not at a trunk or integration merge: `discovery-driven-doctrine.md` §6). The stage-to-field mapping is `test-documentation/references/tms-conventions.md` §5 | `automated` · `manual` · `deprecated` |
| **ATP** (Acceptance Test Plan) | the Story's plan artifact, `ATP: {US_ID}: {story title}` | `/shift-left-testing` Phase 3, or `/sprint-testing` Planning | n/a (the plan artifact carries no lifecycle state of its own) | refined in place at Planning end; it is complete when it carries the AC-to-TC matrix and the Test Analysis | the artifact (kept) |
| **ATR** (Acceptance Test Results) | the Story's results artifact, `ATR: {US_ID}: Story Testing` | `/sprint-testing` Planning (skeleton, with its Test Environment) | n/a | filled during Execution, finalized in Reporting after every run result is recorded AND the Story reached its done-category moment (`qa_approved` / `closed`). If the Story ends `blocked`, the ATR stays open so the retest appends a new dated section; it is finalized when the Story reaches done, or at the latest in the Sprint close sweep. An ATR waiting for the owner's deferral OK is exempt from the sweep | the artifact (kept) |
| **ATS** (Acceptance Test Suite) | the Story's coverage container, `ATS: {US_ID}: {story title}` | `/sprint-testing` Planning (suite-first, step ①) | n/a (a container has no state) | stays as the Story's grouping; `/sprint-testing` Reporting writes the fields it knows on its TCs and leaves the ROI-dependent ones empty on purpose (see below); `/test-documentation` writes them after the ROI verdict | long-lived |
| **STP** (Sprint Test Plan) | the sprint's plan artifact, `STP: Sprint#{N}: {objective}`, homed on the QA Master Test Plan bucket | `/sprint-testing` Session Start, first ticket of the sprint | n/a | a living planner: one writer rewrites it in place; progress is appended as separate `## STP log: Sprint#{N}: <id>` entries | the artifact (kept) |
| **FTP** (Feature Test Plan) | the feature's plan artifact, `FTP: {EPIC_ID}: {feature}`, homed on the feature Epic | `/sprint-testing` feature-test-planning | n/a | refined in place for the life of the feature | the artifact (kept) |
| **RTP** (Regression Test Plan) | the regression container, `RTP: {PROJECT\|module}: Regression Test Plan` | `/test-documentation` (promotion target) | n/a | membership grows with promotions; never "completed" while the product ships | long-lived |
| **MTP** (Master Test Plan) | the description of the QA Master Test Plan bucket | `/project-context` mode `test-plan` | n/a | the plan is read through the provider; never moved | n/a |
| **STR** (Sprint Test Results) | the sprint's results artifact, `STR: Sprint#{N}: Regression Testing`, homed on the QA Master Test Plan bucket | sprint close: `/sprint-testing` batch close or `/regression-testing`, whoever arrives first | n/a | written once the GO / CAUTION / NO-GO verdict exists; the other skill completes it | the artifact (kept) |
| **RTR** (Regression Test Results) | the run's results artifact, `RTR: {scope-id}: Regression Testing`, homed on the QA Master Test Plan bucket, plus the native Test Run where the provider has one | `/regression-testing` Phase 1, before the CI trigger (with its Test Environment) | n/a | finalized after the GO / CAUTION / NO-GO verdict is posted. One RTR per verdict: an environment re-run before the verdict reports into the same artifact; a re-run after a verdict is a new RTR | the artifact (kept) |
| **Re-Test record** | `ReTest: {bug id}: {summary}` on the Bug and on the repro Test Case | `/sprint-testing` bug retest | n/a | written after the repro Test's run is recorded PASSED/FAILED | the record (kept) |
| **Later-run record** (`ReTest: {STORY-ID}: {summary}`, the run of shift-right deferred cases) | `ReTest: {STORY-ID}: {summary}` on the Story and the Test Cases | `/sprint-testing`, when a deferred precondition arrives (`sprint-testing/references/shift-right-deferral.md` §6) | n/a | written after its runs are recorded. The finalized ATR is not reopened | the record (kept) |
| **Shift-right test plan** (`Shift-Right Test Plan: {sprint}`) | a task item in the QA Master Test Plan bucket, never a plan artifact | `/sprint-testing` Reporting, after a sign-off with deferrals (`shift-right-deferral.md` §5; assignee self) | whatever the create call lands on | stays open past sprint close while any row is neither `PASSED` nor `WITHDRAWN`; then closed through the §4 fallback | the done state chosen in §4 |
| **Precondition** | text in the Test Case description | `/test-documentation` | n/a | none | n/a |
| **Tech Story / Tech Debt** | the project's tech work item type (the requirement type carrying the `tech-story` / `tech-debt` tag where the process has no such type) | dev (external) | `to_do` | dev owns `start_working` / `ready` · `/sprint-testing` Reporting on a coverable tech item: `test_finished` → `automated` (the QA-verified terminal) or `complete` → `completed` when the item carried no test scope. An item with a deferred case has test scope: `test_finished` only, after `sprint-testing/references/shift-right-deferral.md` §2-4 | `completed` / `automated` |
| **Coverage Tech Story** (anchor of a discovery-driven Test, `discovery-driven-doctrine.md` §3) | as above | QA, after a person approves the gap | `to_do` | QA owns it: `start_working` → `in_progress` when its documentation starts · `ready` → `in_review` once its Tests are documented · `test_finished` → `automated` when they reach `automated`, or `complete` → `completed` when the gap closes with no automated Test (Manual / Deferred) | `automated` / `completed` |
| **`[QA] Shift-Left Review` task** | child task item of the Story | `/shift-left-testing` Phase 1 | `active` / the open state | handoff, after the exhaustive session annotations are posted on it: its closing state | closed |

A row is where the artifact must end up, which is not a promise that the move is free. A
mapped, available state can still be refused by the process's own rules (a required field, a
state-transition rule). That is §4.2, and it is not a reason to leave the artifact behind.

The ATS is the one Stage-1 artifact whose TCs are deliberately left unfinished by Reporting, and the
reason is the hand-off. Documenting the Tests that are real automation candidates is asynchronous
work that happens after sprint testing ends, so ATS TCs still at `ready` without a verdict say
Stage 4 is owed: the bridge between `/sprint-testing` and `/test-documentation`. Do not "fix" it by
writing provisional verdict fields in Stage 3. Reporting writes the fields it really knows;
`/test-documentation` writes the ROI-dependent ones (priority, automation status, tags).

### 1.1 Three edges that do not exist

Route around them and do not invent a state:

- **A Candidate review step.** No stage between `ready` and the verdict exists: a signed Candidate verdict
  goes straight from `ready` to `candidate`, a Manual verdict from `ready` to `manual`. A TC already at
  `candidate` demotes to `manual` by rewriting its tags and automation status.
- **A state for ATP, ATR, ATS, STP, FTP, RTP or Precondition.** Their homes are comments, containers or
  text: there is nothing to transition and nothing to leave behind.
- **A Story moved from `qa_approved` straight to released.** The release team owns that path. QA stops at
  `qa_approved`.

---

## 2. Ownership rule: set the assignee at CREATE

When the harness creates any QA work item (Test Case, the `[QA] Shift-Left Review` task, the
shift-right test plan task, a Bug), it sets the assignee field to the acting QA user, the authenticated
session identity. Containers, comments and plan documents carry the author the server records.

This is functional, not bookkeeping: an unassigned QA item is a blocker waiting to happen on the board.

On Story, Tech Story, Tech Debt and Bug work items the harness records the QA owner as the assignee of its
QA task (or the Bug it filed) per `defect-management-doctrine.md` Part 2, reading before writing and never
overwriting an existing owner. The QA owner records the QA who followed the work item (filled in
Shift-Left, kept for its whole life) and is distinct from the Story's own assignee field.

Before editing an artifact that already exists, read its assignee. If it is someone else, ask
the user before reassigning; taking ownership silently to make an edit go through is the move
to avoid. If the user declines, report the edit as blocked with the owner named.

The `System.AssignedTo` of a Story follows the dev model. When a Story reaches ready for QA the dev may move
it to the QA, and moments that put the QA in `System.AssignedTo` (`start_testing`, `qa_sign_off`) are
expected: the harness does not restore a previous owner. Canon: `defect-management-doctrine.md` Part 2.
None of this relaxes the artifact rule above: QA artifacts are assigned to the QA self at create time.

## 3. Parenting rule

Every Test Case lives in the project's test plan container under its Story's ATS, and every
coverage Tech Story (`discovery-driven-doctrine.md` §3) is a work item the TCs `test`. The STP, STR and RTR artifacts live on the **QA Master Test Plan**
Epic. Every Bug / Defect / Improvement goes under **QA Defect Management**. Never a product or dev epic.
Three axes stay separate: parent = QA bucket, link = source coverable, area = product module.
Canon: `defect-management-doctrine.md` Part 4. The container object of the selected provider is
`references/<provider>/test-management.md`.

---

## 4. Unmapped-state fallback protocol: never strand an artifact

A project that renamed its states, uses a synonym, or has a process template without the expected state
must not end up with silently un-moved artifacts. When a state write is needed:

1. Resolve the target against the type's live states (`references/<provider>/lifecycle.md` §4). A state that
   matches the moment: write it through the provider and move on.
2. No state matches: do not skip it silently and do not guess a value. List the type's live states and
   the transitions the process allows from the item's current state.
3. Pick the closest candidate by name, using the synonym table in §4.1, and present ONE
   `AskUserQuestion`:

   > `<id>` needs to reach **`<intended moment>`**, but work item type `<type>` has no state
   > named for it. Live states: **A** `<state>` · **B** `<state>` · **C** `<state>`.
   > Write **`<best guess>`**, or record the moment with the tag `<qa-tag>`?
   > *yes* / *pick another* / *use the tag* / *skip (leave it in `<current state>`)*

4. On yes, write it, record the executed update in the session `progress.md` checkpoint (and in the
   stage's Transition Trail where the skill keeps one), and note the mapping in `test-session-memory.md`
   so the next stage of the run resolves it at step 1.
5. On skip, the artifact stays where it is, and the stage's light verifier (§5) records that
   line as a stated N/A with the reason. A skip the user chose is fine. A skip nobody saw is
   the bug this file exists to prevent.
6. A state that exists but the server rejects the update (permission, a state-transition rule, a
   required field): report the exact error text, do not retry blindly, and follow §4.2. This
   differs from steps 2-5: the type is right and the process is gating the move.

### 4.1 Synonym table for step 3's best guess

| Intended moment | Common project names to match against |
|---|---|
| `in_test` | Testing · In QA · QA In Progress · Under Test · Active |
| `ready_for_qa` | QA Ready · To Test · Ready to Test · Awaiting QA · Resolved |
| `qa_approved` | QA Passed · Verified · Approved · QA Sign-Off · Tested · Closed |
| `closed` | Done · Resolved · Complete · Verified · Closed |
| `blocked` | BLOCKED · On Hold · Impediment |
| `ready` (Test Case) | Ready · Approved · Designed |
| `candidate` (Test Case) | Candidate · Automation Candidate · Approved for Automation |
| `automated` (Test Case) | Automated · Done |

A match is a suggestion to the user and never an automatic choice. Present it and wait.

### 4.2 A mapped state, gated by the process: it exists and the server still says no

§4 steps 2-5 cover a state the type does not have. This covers the commoner case: the state
exists and writing it returns a validation error (a required field the process enforces, or a rule that
only some roles may close an item).

1. Read the error in full. A validation names the fields it wants. A permission failure
   (`you do not have permission`, `the item is assigned to someone else`) is a different thing:
   check §2 first, since an artifact the acting user does not own is the commonest cause, and taking
   ownership to force an edit through needs the user's yes.
2. Fill what the stage legitimately knows, then re-write once. A required field the stage has
   real content for (the test outline it just authored, the automation type the ROI verdict
   already decided) is written and the update retried. This is the normal resolution and
   needs no user interaction.
3. Write only values the stage actually knows. A token-usage figure, a risk rating or a
   regression flag invented to satisfy a rule is fabricated data that outlives the session
   and is later read as QA's judgement.
4. Whatever is left goes to ONE `AskUserQuestion` naming the artifact, the target state, the
   exact fields the rule demands and which of them the stage cannot answer: *fill them
   together now* / *leave the artifact at `<current state>`* / *another route the user names*.
5. On leave, the light verifier (§5) takes that line as a stated N/A quoting the server's
   own words, never a blank and never the misleading "no state available".
6. Record it once per project, not once per artifact. A rule set this heavy is
   configuration, not an incident: note it in the session `progress.md` checkpoint the first
   time it fires so later stages of the same run expect it, and raise it with the team.

---

## 5. Light stage verifier: the closing checklist of every stage

Every workflow stage closes with this. "Light" means the agent answers each line from what it
already did or read during the stage, plus at most ONE extra read call (a single
`references/<provider>/lifecycle.md` §4 on the stage's primary id, to confirm state). It is not a
re-audit: it does not re-walk links it just created or re-read every artifact. Its job is to
catch the thing that was silently skipped.

```
Light stage verifier — <Stage name>
[ ] Artifacts exist — every artifact this stage owns, by KEY (not "created OK")
[ ] Links present — three-edge check per traceability-linking.md §10
[ ] States — each artifact in its expected state per artifact-lifecycle.md §1
    (name the update written, or the stated reason it was not)
[ ] Assignee set on every artifact CREATED this stage (§2)
[ ] Parent = the right QA process epic; components set (§3)
[ ] Fields / comments written (the body actually landed, not just the item: read back)
    (Shift-Left: the AI Effort tag set · the approval stage: the QTU comment
    written when a figure is available, cumulative across returns to QA (read the current
    value from the latest `QTU cycle` comment, add this cycle's measured delta, one
    `QTU cycle N: +x K (total y K) source=<harness|human>` comment, never overwrite).
    Empty is a valid stated N/A and never fails this verifier.
    Tokens are measured, never estimated.)
[ ] progress.md checkpoint appended (session-management.md §7)
[ ] Session footer printed in chat (session-footer-contract.md)
```

Answering rules. Every line is `YES` or a stated `N/A` with its reason; a blank line is a failed
verifier. Any `NO` makes the stage NEEDS REVISION per `stage-gates.md`: fix it or surface it
before advancing. An unmapped state the user chose to skip in §4 is a legitimate stated N/A;
an unmapped state nobody asked about is a `NO`.

A skill lists only its stage-specific lines inline (which artifacts, which states) and cites
this template for the rest; the eight lines above are not repeated per skill.

## With nobody at the keyboard

Three steps above wait for a person: asking before reassigning an artifact someone else owns
(§2), the `AskUserQuestion` for an unmapped state (§4 step 3), and the one for validator
fields the stage cannot answer (§4.2 step 4). Whether the question reaches a human at all is
decided by `decision-protocol.md`. When no person is present:

- A supervised worker sends the question to its conductor or launcher, which holds the gate,
  and waits for the answer.
- A routine with nobody: if the delegating brief names the transition or the reassignment, that
  brief is the approval and the step proceeds. Without one, the routine leaves the artifact
  where it is, records a stated N/A in the light verifier (§5) with the live states or
  the validator's fields quoted, reports it, and fires no transition and no reassignment.
