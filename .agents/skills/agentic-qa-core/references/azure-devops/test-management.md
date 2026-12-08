# Azure DevOps test-management model

> Purpose: how the QA artifact model and the planning ladder are realized on Azure DevOps: which object carries each altitude, why comments and suites rather than work items, and what the server cannot create. Loaded only when the project selects `issue_tracker: azure-devops` (`TMS_PROVIDER: azure-devops`). The model itself is provider-neutral (`../../planning-ladder.md` §2-§4, `../../artifact-lifecycle.md` §1); this file says how Azure DevOps holds it.
> Use when: creating a plan-altitude artifact (MTP / FTP / STP / ATP / RTP), a runner (STR / ATR / RTR), or asking where an artifact lives.
> Companion references: `integration.md` (tool map and the results limitation), `lifecycle.md`, `field-mapping.md`, `../../../test-documentation/references/azure-devops/test-management.md` (Test Plan / Suite / Test Case authoring view).

---

## 1. Comments and suites, never work items

Platform constraint, stated once: **Azure DevOps has no Test Plan work item the MCP can create for QA plans and runs, and the MCP creates no Test Runs** (`integration.md` §7). A plan or a runner is therefore realized as a structured **comment** on a work item, a **Test Suite** inside the project's Test Plan, or the work item description — never as a work item of its own.

This is the one place the QA ladder's realization differs by provider: on Jira, plans and executions are real issues (`../../../agentic-qa-core/references/jira/test-management.md` §2). The rule that does not differ: one home per artifact, found by its title.

## 2. The realization table

| Altitude | Artifact | Azure DevOps object |
|---|---|---|
| Product | **MTP** Master Test Plan | the `## Master Test Plan` section of the `QA Master Test Plan` `Epic` description |
| Feature / Epic | **FTP** Feature Test Plan | comment on the feature Epic, heading `FTP: {EPIC_ID}: {feature}` |
| Sprint | **STP** Sprint Test Plan | comment on the MTP Epic, heading `STP: Sprint#{N}: {objective}` |
| Sprint | **STR** Sprint Test Results | comment on the MTP Epic, heading `STR: Sprint#{N}: Regression Testing` |
| User Story | **ATP** Acceptance Test Plan | comment on the Story, heading `## Acceptance Test Plan (ATP)` |
| User Story | **ATR** Acceptance Test Results | comment on the Story, heading `## Acceptance Test Results (ATR)` |
| User Story (coverage) | **ATS** Acceptance Test Suite | static Test Suite `ATS: {US_ID}: {story title}` in the project's Test Plan, **mandatory** per Story |
| Product (regression) | **RTP** Regression Test Plan | static Test Suite `RTP: {PROJECT\|module}: Regression Test Plan`, long-lived |
| Product (regression) | **RTR** Regression Test Results | comment on the MTP Epic, heading `RTR: {scope-id}: Regression Testing` |
| Feature grouping | **TS** feature-level suite | static Test Suite `TS: {EPIC id\|module}: Validate {feature}`, optional |
| — | Test Case | `Test Case` work item |
| — | Precondition | text in the Test Case description |

The full title grammar is `../../planning-ladder.md` §3. The title, not an id, is the lookup key: find-or-create matches the exact comment heading (`wit_work_item list_comments`) or the exact suite name (`testplan list_suites`).

## 3. Consequences of the comment model

- There is no ATP or ATR work item, so there is no Story-to-ATP or Story-to-ATR edge to create or verify (`traceability.md` §2).
- A comment has no state, no assignee and no transition. The lifecycle rows that would move such an artifact do not exist on this provider (`lifecycle.md` §1).
- A suite has no state either. It is never "completed": a regression run never closes the plan it ran from.
- A comment is append-only history: a living planner (the STP) is rewritten in place by one writer, and progress is appended as separate dated comments.
- Coverage does not flow through a suite or a comment. The Test Case's own `tests` edge to the Story is coverage; the ATS organises execution (`traceability.md` §2).

## 4. Results

The MCP records no Test Run and no Test Result. A runner (STR / ATR / RTR) is a narrative comment that summarises results; each execution result is also a structured comment on the Test Case (`integration.md` §7). Native Test Runs come only from the CI pipeline's JUnit publishing and are read back with `testplan_show_test_results_from_build_id`.

Say "result recorded as a comment" in reports, never "Test Run created" (`../../planning-ladder.md` §0 goal 5).

## 5. Setup (once per project)

1. The MCP server is connected and the variables are set by name (`AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_AUTH`, `AZURE_DEVOPS_TEST_PLAN_ID`; `bunx varlock load --agent`). Confirm the project with `core_list_projects`.
2. A Test Plan exists: `testplan` action `list_plans`. When `AZURE_DEVOPS_TEST_PLAN_ID` is empty and the user agrees, create one with `testplan_test_plan_write` action `create`, then ask the user to record its id.
3. The QA process Epics exist and carry `QA-Artifact` (`qa.qa_epics.*` in `.agents/project.yaml`); `../../defect-management-doctrine.md` Part 4 owns the find-or-create.
4. Area paths exist for the product modules; they are administered in the project settings and this skill reuses the Story's.

## 6. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| Server returns nothing / 401 / 403 | Not signed in, or wrong organization or project | Sign in again (browser prompt, or `az login` in CI), check `AZURE_DEVOPS_ORG` / `AZURE_DEVOPS_PROJECT` by name, restart the session (Critical Rule #10) |
| `add_test_cases` reports a missing Test Case | Wrong id, or the Test Case is in another project | Re-read the id with `wit_work_item get` |
| Update rejected for a field | The process template lacks the field, or the value is not allowed | `wit_work_item get_type`, then use an allowed value |
| TC created but coverage is empty | `testsWorkItemId` omitted or wrong | Add the `tests` link and read it back (`traceability.md` §3) |
| Suite not found | Title mismatch, or the plan id is wrong | `testplan list_suites` and match the exact `ATS: {US_ID}: ...` title |
