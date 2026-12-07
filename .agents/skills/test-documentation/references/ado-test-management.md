# Azure DevOps Test Management reference

What Azure DevOps Test Plans provides, how the methodology's entities (US, ATS, ATP, ATR, TC, RTP) map onto it, the data flow from Playwright to Azure DevOps, what the MCP can and cannot do, and the configuration. Read it when resolving the TMS setup in `SKILL.md` §Phase 0, creating suites or Test Cases, or reporting results. How to write the tests themselves belongs to `test-automation`.

Tool names and `action` values come from `../../agentic-qa-core/references/ado-mcp-integration.md` §3; they are not repeated in full here.

---

## 1. The model

Azure DevOps keeps requirements, bugs and Test Cases as work items, and groups Test Cases in Test Suites inside a Test Plan. Coverage links between a Test Case and its requirement are built in (the `Tested By` / `Tests` relation).

| | Advantage | Cost |
|-|-----------|------|
| Native work items and Test Plans | Boards, queries (WIQL), area and iteration paths, history and permissions all apply to Test Cases | A process template (Agile, Scrum, CMMI, Basic) fixes the state names; read them, never assume |
| Direct `tests` link | Coverage is one edge, queryable from either end | Nothing aggregates results up per Story for you |
| MCP server | One authenticated tool surface for reads and writes, no REST glue | It cannot create Test Runs or record Test Results (§5) |

## 2. Objects (what the methodology uses)

| Object | Azure DevOps | Created by |
|--------|--------------|-----------|
| User Story | `User Story` work item (id = integer) | Product owner / `shift-left-testing` |
| Epic | `Epic` work item | Product owner |
| Bug | `Bug` work item | `sprint-testing` bug filing |
| Test Plan | The project's plan, `AZURE_DEVOPS_TEST_PLAN_ID` | Once per project (`testplan_test_plan_write` `create`, ask first) |
| ATS | Static Test Suite `ATS: {US_ID}: {story title}` in the plan | `testplan_test_suite_write` `create` |
| RTP | Static Test Suite `RTP: {PROJECT\|module}: Regression Test Plan` in the plan | `testplan_test_suite_write` `create`, first promotion |
| TC | `Test Case` work item | `testplan_test_case_write` `create` |
| ATP | Comment `## Acceptance Test Plan (ATP)` on the Story | `wit_work_item_comment_write` `add` |
| ATR | Comment `## Acceptance Test Results (ATR)` on the Story | `wit_work_item_comment_write` `add` |
| Result record | Comment `## Test Result: ...` on the Test Case, evidence attached | `wit_work_item_comment_write` `add`, `wit_work_item_attachment_upload` + `_link` |

The title grammar is in `tms-conventions.md` §2 and §3, the lifecycle in §5, the field mapping in `ado-field-mapping.md`.

A TC has no separate "Test Type" (Manual, Cucumber, Generic) in Azure DevOps. A Candidate keeps its Gherkin in the Description and is executed by its KATA ATC; a Manual TC keeps its steps in the structured steps field. Both are the same `Test Case` work item type.

## 3. Setup (once per project)

Ask the user before creating anything outside a Story. Check each item exists, create only what is missing:

1. The MCP server is connected and the variables are set by name (`AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_AUTH`, `AZURE_DEVOPS_TEST_PLAN_ID`; `bunx varlock load --agent`). Confirm the project with `core_list_projects`.
2. A Test Plan exists: `testplan` action `list_plans`. When `AZURE_DEVOPS_TEST_PLAN_ID` is empty and the user agrees, create one with `testplan_test_plan_write` action `create`, then ask the user to record its id in the variable.
3. The `Test Case` work item type has the fields the methodology writes (`wit_work_item` action `get_type`, `Test Case`): `System.Tags`, `Microsoft.VSTS.TCM.AutomationStatus`, `Microsoft.VSTS.TCM.AutomatedTestName`, `Microsoft.VSTS.Common.Priority`. A missing field is reported to the project administrator; the workflow does not invent a substitute.
4. Area paths exist for the product modules. Area and iteration paths are administered in Azure DevOps project settings; this skill reads them from the Story and reuses them.

## 4. Statuses (two, independent)

| Status | Lives on | Values |
|--------|----------|--------|
| Lifecycle | The Test Case (`System.State`, `Microsoft.VSTS.TCM.AutomationStatus`, tags) | `Design` / `Ready` / `Closed`; `Not Automated` / `Planned` / `Automated` (`tms-conventions.md` §5) |
| Execution result | A result comment on the Test Case; the native Test Run for CI runs | `PASSED` / `FAILED` / `NOT RUN` (comment); the Test Run's own outcomes |

The rollup of a Story's results (ATR) comes from the latest result comment of each of its Test Cases (and the CI Test Run when a pipeline published one), not from the lifecycle state.

## 5. The results limitation (read before reporting)

The MCP has no tool to create a Test Run or record a Test Result. Therefore:

- A manual or local result is a structured comment on the Test Case plus optional evidence (`ado-mcp-integration.md` §7). It does not appear in the Test Results tab.
- A native Test Run exists only when the CI pipeline publishes the JUnit file Playwright already emits. The MCP reads it afterwards: `testplan_show_test_results_from_build_id` (`project`, `buildid`, `outcomes`), read only.
- Say so in every report that mentions results. "Result recorded" means a comment; "Test Run" means CI published one.

## 6. Data flow: Playwright, per-ATC results, Azure DevOps

```
PLAYWRIGHT TEST EXECUTION
   test('12345: login flow', async ({ fixture }) => {
     await fixture.api.auth.loginWithValidCredentials({...});   // @atc('12346')
   });
          |
          | KataReporter.onEnd() writes
          v
reports/atc_results.json   (one record per ATC execution, keyed by the @atc id)
   "12346": [{ status: "PASS", duration: 1234, ... }]
          |
          | bun run test:sync  (CI)
          v
tests/utils/adoSync.ts   builds one result entry per @atc id, then calls the MCP (scripts/ado-mcp.ts)
          |
          v
AZURE DEVOPS (through MCP tools)
   Test Case 12346: structured comment "Test Result: PASSED" + optional evidence attachment
          |
          v   (separately, in the pipeline)
   Native Test Run: published from junit.xml by the CI pipeline; readable via testplan_show_test_results_from_build_id
```

Matching rule: the `@atc('<id>')` id is the Test Case work item id, a plain integer. A Playwright test can call several ATCs or none, so the sync writes one comment per `@atc` id and creates nothing; an id that does not resolve to a Test Case is an error reported by the sync. The `12345:` prefix in a test title is the Story id, for humans and grep only. See `test-automation/references/atc-tracing.md`.

## 7. Environment variables

| Variable | Purpose |
|----------|---------|
| `AZURE_DEVOPS_ORG` | Organization the MCP server connects to |
| `AZURE_DEVOPS_PROJECT` | Default project for every call |
| `AZURE_DEVOPS_AUTH` | `interactive` (browser sign-in, local) or `azcli` (`az login` session, CI) |
| `AZURE_DEVOPS_TEST_PLAN_ID` | Optional: the Test Plan the suites live in |
| `TMS_PROVIDER` | `azure-devops` or `none` |
| `AUTO_SYNC` | Whether `test:sync` runs automatically after a run |

All are non-secret. Authentication belongs to the MCP server (`ado-mcp-integration.md` §2); no workflow handles a token.

## 8. CI/CD integration (reference pattern)

```
Pipeline step 1: run Playwright with the JUnit and KataReporter reporters
Pipeline step 2: publish junit.xml with the platform's test-results publisher (native Test Run)
Pipeline step 3: bun run test:sync   (AZURE_DEVOPS_AUTH=azcli, an az login session)
                 -> a result comment per @atc id on its Test Case, evidence attached for failures
```

Step 2 is the CI platform's job and is where native Test Runs come from; step 3 is this repo's job and writes comments. Never describe step 3 as publishing a Test Run.

## 9. Common errors

| Symptom | Cause | Fix |
|---------|-------|-----|
| Server returns nothing / 401 / 403 | Not signed in, or wrong organization or project | Sign in again (browser prompt, or `az login` in CI), check `AZURE_DEVOPS_ORG` / `AZURE_DEVOPS_PROJECT` by name, restart the session (Critical Rule #10) |
| `add_test_cases` reports a missing Test Case | Wrong id, or the Test Case is in another project | Re-read the id with `wit_work_item get` |
| Update rejected for a field | The process template lacks the field, or the value is not allowed | `wit_work_item get_type`, then use an allowed value |
| TC created but coverage is empty | `testsWorkItemId` omitted or wrong | Add the `tests` link and read it back (`traceability-linking.md` §4) |
| Result comment on the wrong Test Case | `@atc` id mistyped | Fix the id in the code; correct the stray comment with a follow-up comment, never by rewriting history |
| Suite not found | Title mismatch, or the plan id is wrong | `testplan list_suites` and match the exact `ATS: {US_ID}: ...` title |
