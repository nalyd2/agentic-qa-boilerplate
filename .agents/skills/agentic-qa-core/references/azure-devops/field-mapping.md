# Azure DevOps field mapping

> Purpose: the concrete field reference names a QA workflow writes on this provider, in one place: the fields of a QA work item, the defect field matrix, the Severity → Priority derivation and the area-path rules. The doctrines that consume it stay provider-neutral (`../../artifact-lifecycle.md`, `../../defect-management-doctrine.md`, `../../planning-ladder.md`); this file says what each field is called in Azure DevOps. Loaded only when the project selects `issue_tracker: azure-devops`.
> Use when: creating or updating a Test Case, a Bug, a Defect, an Improvement or a QA process Epic.
> Companion references: `integration.md` (tool map), `lifecycle.md` (states and tags), `test-management.md` (Test Plan / Suite / Test Case model), `../../../test-documentation/references/azure-devops/field-mapping.md` (the Test Case authoring view: steps, Description template, create calls).

---

## 1. Field reference names, per work item type

Field reference names differ per process template: confirm each with `wit_work_item` action `get_type` before the first write. A field the type lacks falls back to a structured section of the description or a comment, or a tag — a missing field never blocks the work.

### Test Case

| Concept | Azure DevOps field or call | Notes |
|---|---|---|
| Title | `System.Title` (`title`) | `{US_ID}: TC#: should <outcome> [<connector> <condition>] [given <precondition>]` |
| Steps | `testplan_test_case_write` `steps` | Manual TCs: each step with its expected result |
| Description | `System.Description` | HTML field (`publishing-gotchas.md` Gotcha 1) |
| Priority | `Microsoft.VSTS.Common.Priority` (`priority`) | 1 critical, 2 high, 3 medium, 4 low |
| Area path | `System.AreaPath` (`areaPath`) | Inherited from the Story; mandatory |
| Iteration path | `System.IterationPath` (`iterationPath`) | The Story's iteration |
| Coverage edge | `testsWorkItemId` at create, or `wit_work_item_link_write` `type: tests` | The Story id |
| Tags | `System.Tags` | One semicolon-separated string; read, change your tag, write back |
| Lifecycle | `System.State` | `Design`, `Ready`, `Closed` (verify with `get_type`) |
| Automation | `Microsoft.VSTS.TCM.AutomationStatus` | `Not Automated`, `Planned`, `Automated` |
| Automated test name | `Microsoft.VSTS.TCM.AutomatedTestName` | Spec path and test title once Automated |
| Assignee | `System.AssignedTo` | The acting QA user at create |

### Bug / Defect / Improvement

| Field | Azure DevOps field | Required | Source |
|---|---|---|---|
| Title | `System.Title` | ✅ | `<EPIC>: <AREA>: <what failed>` |
| Steps to repro | `Microsoft.VSTS.TCM.ReproSteps` (Basic: `System.Description`) | ✅ | authored (HTML field: `publishing-gotchas.md` Gotcha 1) |
| Actual result | section of the repro steps | ✅ | observed |
| Expected result | section of the repro steps | ✅ | per AC / correct behavior |
| Severity | `Microsoft.VSTS.Common.Severity` | ✅ | impact-based (§3) |
| Priority | `Microsoft.VSTS.Common.Priority` | ✅ | auto-derived from Severity (§3) |
| Area path | `System.AreaPath` | ✅ | affected product module (§4) |
| Root cause | tag `root-cause-<slug>` (or the process's own field when `get_type` shows one) | ✅* | set after diagnosis (*at-fix if unknown at filing) |
| Error type | tag `error-<functional\|visual\|...\|security>` | ✅ | functional / visual / ... / security |
| Test environment | section of the repro steps (the process's `Microsoft.VSTS.TCM.SystemInfo` when present) | ✅ | where reproduced |
| QA owner | `System.AssignedTo` | ✅ | self, never-overwrite |
| Evidence | attachments (`wit_work_item_attachment_upload` then `_link`) | ✅ | screenshots / traces / logs |
| Workaround | section of the repro steps | ➖ | if a mitigation exists |
| Fix (bugfix/hotfix) | section of the fix comment | ➖ | set at fix time |
| Parent | `parent` link | ✅ | QA process epic |
| Source link | `related` link (`predecessor` when it blocks) | ✅ | originating Story |

### QA process Epic

```
wit_work_item_write action=create workItemType=Epic
  fields: System.Title = "QA Defect Management", System.Tags = "QA-Artifact",
          System.AreaPath / System.IterationPath = from the project defaults
```

Every QA process Epic carries the `QA-Artifact` tag, applied at creation time. Adding it to an existing Epic is a one-field edit (read the tags, merge, write back).

### Bug / Defect / Improvement: the create call

```
wit_work_item_write action=create (or add_child under the QA Defect Management Epic)
  workItemType: Bug
  fields: System.Title, System.AreaPath, System.AssignedTo,
          Microsoft.VSTS.TCM.ReproSteps, Microsoft.VSTS.Common.Severity, Microsoft.VSTS.Common.Priority,
          System.Tags = <defect|improvement>; <root-cause-<slug>>; <error-<kind>>   (as §2 defines them)
```

Then the source Story edge with `wit_work_item_link_write` (`related`, or `predecessor` when the Bug blocks) and the evidence files with `wit_work_item_attachment_upload` then `wit_work_item_attachment_link` (`publishing-gotchas.md` Gotcha 6). Run the filing gate of `../../defect-management-doctrine.md` Part 9 before submitting each one, and read every created work item back before quoting its id.

## 2. Tags this provider carries

| Tag | Lives on | Meaning |
|---|---|---|
| `QA-Artifact` | every QA process Epic | A governance bucket, not a product module |
| `defect` / `improvement` | Bug | The classification of a Bug work item (a plain Bug carries neither) |
| `shift-left-reviewed`, `shift-left-{YYYY-MM-DD}` | Story | The pre-sprint pass ran, and when |
| `ai-effort-low\|medium\|high` | Story | AI-effort sizing |
| `regression`, `smoke`, `e2e`, `integration`, `functional` | Test Case | Scope |
| `automation-candidate`, `manual-only`, `automated` | Test Case | Automation intent and state |
| `regression-candidate` | Test Case | Promoted into the RTP suite |
| `root-cause-<slug>`, `error-<kind>`, `severity-trivial` | Bug | Classification carried when no field exists |
| `qa-ready`, `qa-in-test`, `qa-approved`, `qa-blocked` | any work item | A moment the type has no state for |
| `tech-story` / `tech-debt` | Story or Task | Where the process has no tech work item type |

## 3. Severity → Priority (auto-derive, override allowed)

`Microsoft.VSTS.Common.Priority` is set from `Microsoft.VSTS.Common.Severity` by this matrix. The QA may override it with a one-line justification when business urgency diverges from technical severity.

| Severity (`Microsoft.VSTS.Common.Severity`) | Priority (`Microsoft.VSTS.Common.Priority`) |
|---|---|
| `1 - Critical` | `1` |
| `2 - High` | `2` |
| `3 - Medium` | `3` |
| `4 - Low` | `4` |

The methodology's severities map onto these four levels: critica = `1 - Critical`, mayor = `2 - High`, moderada = `3 - Medium`, menor and trivial = `4 - Low` (a trivial item carries the tag `severity-trivial` to keep the distinction). A process template whose Severity picklist differs is read with `get_type`; never write a value the picklist does not list.

## 4. Area path: the native product-area field

`System.AreaPath` is the native Azure DevOps field that names the product area, and it is the grouping axis for quality metrics, WIQL filters and dashboards. It is mandatory on every Bug, Defect and Improvement and on every Test Case.

- **One area path node is one functional module of the application.** Area paths mirror the app's real surface (routes, features, bounded areas of the source: `/checkout/cart` becomes `Shop\Cart`, `/auth/login` becomes `Shop\Login`), not the planning taxonomy.
- **Area paths must pre-exist.** Azure DevOps rejects a path the project does not define, and the MCP exposes no tool to create one: area paths are administered in the project settings. When a needed node is missing, report it and use the closest existing parent; never invent a path string.
- **One area path per item.** Azure DevOps allows exactly one `System.AreaPath` per work item. When an issue genuinely spans areas, set the most-affected module and name the others in the description and as tags.

The doctrine the field serves — the module map, the prefix rule, the axes — is `../../defect-management-doctrine.md` Part 3.
