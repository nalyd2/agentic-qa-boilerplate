# Post-promotion `merged` pass (mode `post-promotion`)

Load only for mode `post-promotion`. The pass moves a TC from the Pull Request stage to Automated once its test code is on the production branch, and does only that: no Analyze, no ROI, no new Test, no verdict change. Canon:
`../../agentic-qa-core/references/discovery-driven-doctrine.md` §6. Stage names and their the tracker mapping: `tms-conventions.md` §5.

`/git-flow-master` calls it when a promotion into the production branch merges ("Promotion landed on
`<production>`: run the post-promotion `merged` pass"). Under a single-branch strategy the ticket PR merges straight into the production branch and nothing hands the pass off, so run it on request after the merge. The `/test-automation` light stage verifier is the backstop: it finds a TC left at the Pull Request stage with its spec already on the production branch.

> This pass updates and comments on Test Case work items through the MCP. It needs no confirmation when a person, a launcher or a delegating brief asked for it; a routine with none of those stops before step 5 and reports.

## 1. Inputs

| Input | Read from |
|---|---|
| The production branch | `git_strategy.branches.production` in `.agents/project.yaml` |
| The TCs to check | every Test Case with tag `pr-open`; an argument after the mode (a Story, a coverage Tech Story or a module) narrows it |
| Where each TC's code lives | the `automation-plan.md` that names the TC, under the committed `test-specs/` tree, as it reads on the production branch |

## 2. Steps

0. (Optional) If step 4 would otherwise wait on the next scheduled suite run and the project ships a
   `sanity.yml` workflow, dispatch it now for the TC's spec and let it finish: `gh workflow run sanity.yml
   --ref <production> -f environment=staging -f test_type=e2e -f test_file=<spec path>`. Skip when no
   `sanity.yml` workflow exists, or when CI timing already works for this project.
1. `git fetch origin <production>`.
2. List the TCs with `[ISSUE_TRACKER_TOOL] query` action `wiql`:
   `SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = 'Test Case' AND [the tag or label field] CONTAINS 'pr-open'`
   (add `AND [System.TeamProject] = @project`), then read them with `[ISSUE_TRACKER_TOOL]` action `get_batch`.
3. For each TC, both checks on `origin/<production>`:
   - **The ATC**: `git show origin/<production>:kata-manifest.json` lists an ATC whose id is the TC's work item id.
   - **The spec file**: `git grep -l <TC_ID> origin/<production> -- '<test-specs path>'` finds the
     automation plan; the test file it names exists, `git cat-file -e origin/<production>:<spec path>`.
   Check presence by path and not by commit ancestry, because a squash promotion rewrites the commits.
4. CI is green on the production branch: the suite workflow's latest run on `<production>` at or after the
   commit that carries the spec concluded `success` (`gh run list --branch <production> --json databaseId,conclusion,headSha`).
   With no run found, or a red one, the TC stays at the Pull Request stage and the report says why.
5. Both checks and CI pass: `[ISSUE_TRACKER_TOOL] update` action `update` on the TC with
   `the automation status = Automated`, `Microsoft.VSTS.TCM.AutomatedTestName` = the spec path and test title, and `the tag or label field` rewritten
   with `+automated -automation-candidate -in-automation -pr-open` (read the tags first, change only those). Then
   a `[ISSUE_TRACKER_TOOL]` comment write (`format: Markdown`): `Automated: <spec path> on origin/<production>@<short sha>, CI <run url>`. A field or state
   the process template lacks follows `../../agentic-qa-core/references/artifact-lifecycle.md` §4.
6. Read every updated TC back with `[ISSUE_TRACKER_TOOL]` action `get` and confirm the automation status and the tags
   (Critical Rule #16). A successful write call does not prove the field; the read-back does.

## 3. What this pass does not do

- It does not mark a TC Automated for a merge into an integration branch or a suite trunk (`branches.integration`,
  `branches.ephemeral_pattern`), because that TC is not automated yet.
- It does not touch a TC at any other stage, change a verdict or edit a Test body.
- It runs no git writes: it reads `origin/<production>` and never commits, merges or pushes.
- It does not create a Test Run or a Test Result: the native runs come from the CI pipeline's JUnit publish (`../../agentic-qa-core/references/integration.md` §7).

## 3.1 Exception: automated with documented local execution

A TC that cannot run in CI by design (not because it is flaky or unfinished) still takes steps 1 to 3 and 5 to 6
unchanged: both checks on `origin/<production>` must pass. Step 4 reads the suite workflow for the cases CI does
run. Step 5's comment is then the fixed one: `Automated with documented local execution: <spec path> on
origin/<production>@<short sha>. CI cannot run it because <limitation>. Local run, supervised by a person: <exact
command>`. A TC that could run in CI is not eligible. Canon: `../../agentic-qa-core/references/discovery-driven-doctrine.md` §6.

## 4. Report

Report one table, then the light stage verifier lines that apply (`../../agentic-qa-core/references/artifact-lifecycle.md` §5):

```
| TC | Spec path | On <production> | CI | Action |
|----|-----------|-----------------|----|--------|
| <TC_ID> | tests/e2e/<module>/<file>.test.ts | yes | <run id> success | Automated, read back |
| <TC_ID> | (not found) | no | n/a | stays at Pull Request |
```
