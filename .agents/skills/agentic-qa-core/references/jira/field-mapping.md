# Jira field mapping

> Purpose: the concrete Jira fields and slugs a QA workflow writes, in one place: the work types, the custom-field slugs, the product-area axis, the defect field matrix, the Severity → Priority derivation and the labels. The doctrines that consume it stay provider-neutral (`../../artifact-lifecycle.md`, `../../defect-management-doctrine.md`, `../../planning-ladder.md`); this file says what each field is called on Jira. Loaded only when the project selects a Jira-side provider.
> Use when: creating or updating a Test, a Bug, a Defect, an Improvement or a QA process Epic.
> Companion references: `integration.md` (§6 slug resolution), `lifecycle.md` (statuses and labels), `test-management.md` (artifact model), `../../../test-documentation/references/jira/field-mapping.md` (the Test authoring view: description template, create calls).

---

## 1. Slugs, never literal ids

Nothing writes a literal `customfield_NNNNN`, a literal status name or a literal project key. Everything resolves through a catalog, and an unresolved slug is a stop (never a literal fallback):

| Syntax | Resolves to | Catalog |
|---|---|---|
| `{{jira.<slug>}}` | a custom field id | `.agents/jira-fields.json` |
| `{{jira.status.<work_type>.<slug>}}` | a status name | `.agents/jira-workflows.json` |
| `{{jira.transition.<work_type>.<slug>}}` | a transition name | `.agents/jira-workflows.json` |
| `{{jira.work_type.<slug>}}` | an issue-type name | `.agents/jira-required.yaml` |
| `{{jira.link_types.<slug>.name}}` | a link-type name | `.agents/jira-link-types.json` |

A custom field that does not exist in the instance follows its declared `fallback:` in `.agents/jira-required.yaml`: a structured comment (`## <label>`) or an append to the description. Declare the fallback; never block on a missing field.

## 2. Work types

| Concept | Slug | Used for |
|---|---|---|
| Story | `{{jira.work_type.story}}` | The requirement under test |
| Epic | `{{jira.work_type.epic}}` | Product Epic and the QA-process Epics |
| Sub-task | `{{jira.work_type.subtask}}` | The `[QA] Shift-Left Review` task |
| Bug / Defect / Improvement | `{{jira.work_type.bug}}` / `.defect` / `.improvement` | Quality issues (three types, or one type plus the classification label where the instance has only one) |
| Test Case | `{{jira.work_type.test_case}}` | The Test |
| Test Plan | `{{jira.work_type.test_plan}}` | MTP / FTP / STP / ATP / RTP altitude |
| Test Execution | `{{jira.work_type.test_execution}}` | ATR / STR / RTR altitude |
| Re-test Execution | `{{jira.work_type.re_test_execution}}` | The re-test run after a fix |
| Test Set | `{{jira.work_type.test_set}}` | ATS / TS altitude |
| Precondition | `{{jira.work_type.precondition}}` | A reusable prerequisite |
| Tech story / Tech debt | `{{jira.work_type.tech_story}}` / `.tech_debt` | Tech work items |

## 3. The product-area axis: components

Jira's product-area axis is `components`, not a path:

- **Components are mandatory on every QA artifact** — every Test, Bug, Defect, Improvement, and every `Test Plan` / `Test Execution` / ATS, inherited from the source Story. The single exemption is the feature-level `TS:` set, which may span modules by design.
- They are **set at create time**. the CLI edit path has no component flag: it reports success and leaves them as they were. Correcting an existing issue routes through a REST `PUT` on the issue's `fields` (recipe in `acli/SKILL.md` §WORKAROUND), and the field is read back afterwards because that path also coerces silently.
- One module per issue is the convention; a component list is a list of modules, so keep it to the one the issue really touches and name the others in the description.

## 4. Test fields

| TC concept | Jira field | Notes |
|---|---|---|
| Title | `summary` | `{US_ID}: TC#: should <outcome> [<connector> <condition>] [given <precondition>]`, 255-character cap |
| Body | `description` (ADF) | The full TC documentation; the template is `../../../test-documentation/references/jira/test-management.md` §7 |
| Steps | Xray `Test Steps` / Gherkin field / Generic definition; in `jira-native`, a table inside the description | Xray drops steps passed on create: create bare, then add each step |
| Test type | Xray `Test Type` (Manual / Cucumber / Generic) | Fixed at creation; changing it means delete and recreate |
| Lifecycle | the Test's workflow status | Resolve by slug (`lifecycle.md` §2) |
| Execution outcome | `{{jira.test_status}}` (`jira-native`); the `Test Run` inside an Execution (`jira-xray`) | Two different axes; a cross-combination is legitimate |
| Priority | `priority` | `Critical` / `High` / `Medium` / `Low` |
| Labels | `labels` | Scope and automation intent |
| Parent bucket | Epic Link → `QA Test Repository` | The Test's QA bucket, never a product Epic |

## 5. Bug / Defect / Improvement fields

| Field | Slug | Required | Source |
|---|---|---|---|
| Title | `summary` | ✅ | `<EPIC>: <AREA>: <what failed>` |
| Steps to repro | `{{jira.repro_steps}}` (fallback: a description section) | ✅ | authored |
| Actual result | `{{jira.actual_result}}` | ✅ | observed |
| Expected result | `{{jira.expected_result}}` | ✅ | per AC / correct behavior |
| Severity | `{{jira.severity}}` | ✅ | impact-based (§6) |
| Priority | `priority` | ✅ | auto-derived from Severity (§6) |
| Components | `components` | ✅ | affected product module (§3) |
| Root cause | `{{jira.root_cause}}` (fallback: a label `root-cause-<slug>`) | ✅* | set after diagnosis (*at-fix if unknown at filing) |
| Error type | `{{jira.error_type}}` | ✅ | functional / visual / ... / security |
| Test environment | `{{jira.test_environment}}` | ✅ | where reproduced |
| QA owner | `{{jira.qa_assignee}}` | ✅ | self, never-overwrite |
| Evidence | `{{jira.evidence}}` (fallback: attachments) | ✅ | screenshots / traces / logs |
| Workaround | `{{jira.workaround}}` | ➖ | if a mitigation exists |
| Fix | `{{jira.fix}}` | ➖ | set at fix time |
| Parent | Epic Link → `QA Defect Management` | ✅ | QA process epic |
| Source link | `related` link (`blocks` when it blocks) | ✅ | originating Story |

## 6. Severity → Priority (auto-derive, override allowed)

Priority is set from Severity by this matrix. The QA may override it with a one-line justification when business urgency diverges from technical severity.

| Severity | Priority |
|---|---|
| `Critical` (critica) | `Highest` / `High` |
| `High` (mayor) | `High` / `Medium` |
| `Medium` (moderada) | `Medium` / `Low` |
| `Low` (menor and trivial) | `Low` / `Lowest` |

The instance's own picklist wins: read the field's allowed options (`.agents/jira-fields.json` records them) and never write a value the picklist does not list. A trivial item carries the label `severity-trivial` to keep the distinction the four-value axis cannot.

## 7. Labels this provider carries

| Label | Lives on | Meaning |
|---|---|---|
| `QA-Artifact` | every QA process Epic | A governance bucket, not a product module |
| `defect` / `improvement` | Bug | The classification where one issue type carries all three |
| `shift-left-reviewed`, `shift-left-{YYYY-MM-DD}` | Story | The pre-sprint pass ran, and when |
| `regression`, `smoke`, `e2e`, `integration`, `functional` | Test | Scope |
| `automation-candidate`, `manual-only`, `automated` | Test | Automation intent and state |
| `regression-candidate` | Test | Promoted into the RTP |
| `root-cause-<slug>`, `error-<kind>`, `severity-trivial` | Bug | Classification carried by a label |
| `qa-ready`, `qa-in-test`, `qa-approved`, `qa-blocked` | any issue | A moment the workflow has no status for |

Jira calls them labels, not tags; the read-merge-write rule is the same.
