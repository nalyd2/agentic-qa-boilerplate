# Azure DevOps field mapping, TC creation and the Description template

How a Test Case is written into Azure DevOps with the MCP: the field mapping, the Description template, the create and promote calls, and the checklist. Read it when creating or promoting a TC, or when the Description must be filled. Platform concepts: `ado-test-management.md`. Conventions: `tms-conventions.md`.

### Tool tags used here

| Tag | Resolves to |
|-----|-------------|
| `[ISSUE_TRACKER_TOOL]` | `wit_*` tools |
| `[TMS_TOOL]` | `testplan*` tools |

Details and the verified `action` values: `../../agentic-qa-core/references/ado-mcp-integration.md` §3.

---

## 1. One model

There is one modality. Azure DevOps Test Plans holds the TCs, suites and links; the MCP server `azure-devops` is the only tool. There is no plugin to detect and no fallback storage: the ATP and ATR are comments on the Story, the TC is a `Test Case` work item, the ATS is a suite.

## 2. Entity creation, in order (Set-first)

```
1. Find-or-create the Story's ATS suite
     testplan action=list_suites planId={AZURE_DEVOPS_TEST_PLAN_ID}      # match title "ATS: {US_ID}: {story title}"
     testplan_test_suite_write action=create planId=... parentSuiteId={plan root or feature suite} name="ATS: {US_ID}: {story title}"
2. Find-or-create the ATP comment on the Story   (wit_work_item action=list_comments; add only when absent)
     wit_work_item_comment_write action=add workItemId={STORY_ID} format=Markdown text="## Acceptance Test Plan (ATP) ..."
3. For each TC:
     testplan_test_case_write action=create project=... title="{US_ID}: TC#: should ..." priority={1-4}
         areaPath={Story area} iterationPath={Story iteration} testsWorkItemId={STORY_ID} steps=[...]   # steps for Manual TCs
     wit_work_item_write action=update id={TC_ID} fields={Description, Tags, AutomationStatus}
     testplan_test_suite_write action=add_test_cases planId=... suiteId={ATS suite id} testCaseIds=[{TC_ID}]
     wit_work_item action=get id={TC_ID} expand=relations                 # read back: the tests relation to the Story
4. The ATR comment is written at the end of execution (reporting), not at creation time.
```

Verification and the repair of a wrong edge: `../../agentic-qa-core/references/traceability-linking.md` §4, §9, §10.

## 3. Field mapping

| Concept | Azure DevOps field or call | Notes |
|---------|----------------------------|-------|
| Title | `System.Title` (`title`) | `{US_ID}: TC#: should <outcome> [<connector> <condition>] [given <precondition>]`, max 255 chars |
| Steps | `testplan_test_case_write` `steps` (`create`, `update_steps`) | Manual TCs: each step with its expected result |
| Description | `System.Description` | HTML (`ado-publishing-gotchas.md` Gotcha 1): the full template of §4 |
| Priority | `Microsoft.VSTS.Common.Priority` (`priority`) | 1 critical, 2 high, 3 medium, 4 low |
| Area | `System.AreaPath` (`areaPath`) | Inherited from the Story; mandatory (product module) |
| Iteration | `System.IterationPath` (`iterationPath`) | The Story's iteration |
| Coverage link | `testsWorkItemId` at create, or `wit_work_item_link_write` `type: tests` | The Story id |
| Tags | `System.Tags` | One semicolon-separated string; read, change your tag, write back |
| Lifecycle | `System.State` | `Design`, `Ready`, `Closed` (verify with `get_type`) |
| Automation | `Microsoft.VSTS.TCM.AutomationStatus` | `Not Automated`, `Planned`, `Automated` |
| Automated test name | `Microsoft.VSTS.TCM.AutomatedTestName` | Spec path and test title once Automated |
| Result | Comment `## Test Result: ...` | `ado-mcp-integration.md` §7 |

## 4. Description template (full TC documentation)

The Description carries the whole TC (the steps field only holds executable steps). Paste it after the Test Case is created, with `wit_work_item_write` action `update` on `System.Description`. It is an HTML field, so write the template as HTML (headings, lists, tables); the Markdown skeleton below shows the content, not the markup. Add richness where it helps the reader, not as decoration.

```
## Related Story
#{US_ID}: <Story Title>

## Priority / ROI
- Priority: {1|2|3|4}
- ROI score: {number} (Frequency x Impact x Stability / Effort x Dependencies / 10, the `/ 10` normalization; see `tms-conventions.md` §9)
- Outcome: {Candidate|Manual|Deferred}

## Prior bugs covered
- #{BUG_ID}: <one-line summary>
- (none) if first time

## Test Design

### Preconditions
- <precondition 1>
- <precondition 2>

### Action
<single sentence: what the user does>

### Expected Results (assertions of this TC: same precondition+action)
- <assertion 1>
- <assertion 2>
- <assertion 3>

### Gherkin (if Candidate)
```gherkin
@{priority} @regression @automation-candidate @{US_ID}
Scenario Outline: should <outcome> <connector> <condition>
  Given <entity> exists with <identifier>
  When the user <main_action>
  Then <assertion 1>
  And <assertion 2>

  Examples:
    | var1 | var2 |
    | ...  | ...  |
```

## Variables
| Variable | How to obtain |
|----------|---------------|
| `{mentor_id}` | `SELECT id FROM mentors WHERE active = true LIMIT 1` |
| `{session_token}` | From login response `.token` |

## Implementation Code (filled by test-automation)
| Layer | File |
|-------|------|
| API component | `tests/components/api/MentorsApi.ts` |
| UI component | `tests/components/ui/MentorsPage.ts` |
| Test file | `tests/e2e/mentorsListing.test.ts` |
| Fixture | `tests/components/TestFixture.ts` |

## Architecture
{E2E / Integration / UI-only}: follows KATA layers.

## Available Test IDs (UI)
- `[data-testid="mentor-list"]`
- `[data-testid="mentor-card"]`
- `[data-testid="review-count"]`

## Refinement Notes
<Discrepancies found when grep'ing the code against the ATP. Empty if none.>
```

Notes:

- Use variables, not hardcoded data: `{mentor_id}`, never a literal UUID. The Variables table says how to produce real values at runtime.
- The Implementation Code table is empty at documentation time; `test-automation` fills it after the code lands.
- Refinement Notes records ATP-versus-code discrepancies (routes renamed, text format changes, missing APIs). It is mandatory whenever source-code validation found such discrepancies.

## 5. Creating a TC: pseudocode by type

### Manual (steps)

```
testplan_test_case_write action=create
  project: {AZURE_DEVOPS_PROJECT}
  title: {US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]
  priority: {1-4}
  areaPath: {from the Story}
  iterationPath: {from the Story}
  testsWorkItemId: {STORY_ID}                # the coverage edge, written with the create
  steps: [{action, expectedResult}, ...]     # one per step; update later with action=update_steps

wit_work_item_write action=update id={TC_ID}
  fields: System.Description = {full template of §4}
          System.Tags = "regression; manual-only"
          Microsoft.VSTS.TCM.AutomationStatus = Not Automated
```

### Automation candidate (Gherkin in the Description, ATC executes it)

```
testplan_test_case_write action=create ... (same call; steps may stay empty or carry the high-level flow)

wit_work_item_write action=update id={TC_ID}
  fields: System.Description = {full template of §4, including the Gherkin}
          System.Tags = "regression; automation-candidate; e2e; critical-path"
          Microsoft.VSTS.TCM.AutomationStatus = Planned          # only after the verdict is signed (tms-conventions.md §9)
```

### Suite membership and read-back (both types)

```
testplan_test_suite_write action=add_test_cases planId=... suiteId={ATS suite id} testCaseIds=[{TC_ID}]
testplan action=list_cases planId=... suiteId={ATS suite id}         # confirm the id is listed
wit_work_item action=get id={TC_ID} expand=relations                 # confirm the tests relation to the Story
```

## 6. Stage-4 promote + enrich: tool resolution map

When the sprint TC already exists (`/sprint-testing` Stage 1 created it), Stage 4 promotes and enriches it instead of creating a second one:

| Operation | Tool |
|-----------|------|
| Find the sprint TCs of the Story | `testplan action=list_cases` on the ATS suite, then `wit_work_item action=get_batch` |
| Re-derive and rewrite the title | `wit_work_item_write action=update`, `System.Title` (title is not a steps field) |
| Enrich Gherkin, variables, refinement notes | `wit_work_item_write action=update`, `System.Description` |
| Raise manual steps to repeatable detail | `testplan_test_case_write action=update_steps` |
| Add the TC to the RTP suite | `testplan_test_suite_write action=add_test_cases` with the RTP `suiteId` |
| Apply `regression-candidate` and the verdict tags | `wit_work_item_write action=update`, `System.Tags` (read first, write whole value) |
| Record the ROI comment | `wit_work_item_comment_write action=add`, `format: Markdown` |

Order on promotion: title first, then verify it, then tags and RTP membership (`SKILL.md` §"Title on promotion").

## 7. Test Plan and suites

- The Test Plan is the project's container; create one only after asking (`testplan_test_plan_write` action `create`).
- ATS: mandatory per Story, created with `testplan_test_suite_write` action `create` before the first TC (Set-first).
- RTP: one long-lived suite per project (or module) holding the promoted regression TCs. Created lazily on the first promotion, after asking the user.
- Feature grouping `TS:` suites are optional; ask before creating one. Only promoted, regression-worthy Tests (Candidate or Manual) go into it.

## 8. CI/CD results flow

Automated results: the pipeline publishes JUnit (native Test Run); `bun run test:sync` then writes one result comment per `@atc` id on its Test Case (`ado-test-management.md` §6, §8). Manual results: the tester or the skill writes the same comment by hand. Evidence goes through `wit_work_item_attachment_upload` and `_link`. A comment is not a Test Run, and this is stated wherever results are reported.

## 9. Gotchas

- `testsWorkItemId` writes the coverage edge at create: omit it and the TC is an orphan until `wit_work_item_link_write` adds the `tests` link. Read the relations back either way.
- The steps field and the Description are different fields: steps are executable, the Description is documentation.
- A title over 255 characters is rejected or truncated; shorten the CONDITIONAL part.
- `System.Tags` is a single string: writing only your tag erases the others. Read, merge, write.
- State, automation-status and tag changes are independent calls; a failed second call leaves the first applied. Read the TC back after the whole set.

## 10. Completeness checklist (per TC, before moving to Ready)

- [ ] Title follows `{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]` with no anti-patterns. On a promoted sprint TC, check the live title, not the one you intended at create time (`SKILL.md` §"Title on promotion")
- [ ] Traced to the Story: `tests` relation present (read back) and member of the Story's ATS suite
- [ ] Area path set to the affected product module (mandatory)
- [ ] Iteration path matches the Story
- [ ] Priority set
- [ ] Tags include scope (regression/smoke/e2e/integration) and automation intent (automation-candidate or manual-only)
- [ ] Description uses the full template from §4 (no skeletons or TODOs)
- [ ] Variables table present if Gherkin references placeholders
- [ ] Prior bugs covered section filled (or "none")
- [ ] Refinement Notes filled if source-code validation found discrepancies
- [ ] Manual TC: steps present with expected results
- [ ] Optional feature `TS:` suite membership per promotion
- [ ] State = `Ready` (or Manual / Candidate once the decision is made)

## 11. Anti-patterns to reject

- Title like `Login test`, `Login - error` or `TC1: Test form`: each lacks the prefix, the TC#, CORE and CONDITIONAL.
- A Description that is a bullet list of actions with no expected results. Every step needs an expected result, or use Gherkin.
- Hardcoded data (UUIDs, emails, passwords) in Gherkin. Use `{variable}` plus the Variables table.
- Splitting assertions into separate TCs ("TC1: check panel A appears", "TC2: check panel B appears") when precondition and action are identical. That is one TC with several assertions.
- Cross-cutting concerns as TCs ("Mobile responsive", "XSS prevention", "Performance", "Accessibility"). Validate them inside other TCs or in an app-level suite.
- Creating TCs before the ATS suite exists, which leaves the TC outside any suite. Follow the Set-first order in §2.
- A TC with no `tests` relation. Suite membership alone is not coverage.
- A Test Case with no Description. Skipping the update leaves a TC with minimal context, so populate the full template.
- Calling a result comment a Test Run.
