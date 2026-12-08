# Azure DevOps integration: the tracker surface for `issue_tracker: azure-devops`

> Purpose: the one place that says which Azure DevOps MCP tool a QA workflow calls, with which `action`, and what the server cannot do. Loaded only when `.agents/project.yaml` selects `issue_tracker: azure-devops`. Every skill that reads a work item, documents a Test Case or records a result routes here. The skills call the tools directly; there is no CLI, no REST script and no local mirror in between.
> Use when: the selected provider is `azure-devops` and a QA workflow calls `[ISSUE_TRACKER_TOOL]` or `[TMS_TOOL]`. Load this before the first call.
> Companion references: `traceability.md` (link types, direction, verification), `publishing-gotchas.md` (what breaks when a body is written), `test-management.md` (the Test Plan / Suite / Test Case model), `../../test-documentation/references/azure-devops/test-management.md` (the artifact-authoring view of the same model).

---

## 1. One server, two tags

The server is `azure-devops` (package `@azure-devops/mcp`, launched through `scripts/ado-mcp.ts`, domains `core`, `work-items`, `test-plans`). Its tools appear as `mcp__azure-devops__<tool>` on every host. A skill resolves the tags like this:

| Tag | Resolves to | Used for |
|---|---|---|
| `[ISSUE_TRACKER_TOOL]` | `wit_*` and `core_*` tools | Reading stories and bugs, WIQL queries, creating and updating work items, comments, links, attachments |
| `[TMS_TOOL]` | `testplan*` tools | Test Plans, Test Suites, Test Cases, suite membership, reading build test results |

Nothing else resolves them: no other CLI, no REST script, no curl recipe. When the server is not connected, the point-of-use stop of `AGENTS.md` Critical Rule #10 applies: name the missing tool prefix and the `AZURE_DEVOPS_*` variable to check, and stop.

## 2. Authentication and configuration

The MCP server owns sign-in. Locally it opens an interactive browser sign-in on the first tool call; in CI it reuses an `az login` session (`AZURE_DEVOPS_AUTH` is `interactive` or `azcli`). A skill never asks for, stores or passes a token. A 401 or 403 on the first call is the credential case of Critical Rule #10: tell the user to sign in again (browser prompt, or `az login` in CI) and restart the session.

Non-secret settings, read by name only:

| Variable | Meaning |
|---|---|
| `AZURE_DEVOPS_ORG` | Organization name |
| `AZURE_DEVOPS_PROJECT` | Default project, passed as `project` on every call |
| `AZURE_DEVOPS_AUTH` | `interactive` (default) or `azcli` |
| `AZURE_DEVOPS_TEST_PLAN_ID` | Optional id of the Test Plan the project's suites live in, passed as `planId` |

`issue_tracker: azure-devops` in `.agents/project.yaml` is the config key that selects this integration; `TMS_PROVIDER: azure-devops` selects this TMS. Run `bunx varlock load --agent` to learn whether a variable is set; never print a value.

## 3. Tool map (real tools only)

| Need | Tool and `action` |
|---|---|
| Read one story, bug or Test Case | `wit_work_item` action `get` (`project`, `id`, `fields`, `expand`) |
| Read many | `wit_work_item` action `get_batch` (`ids`) |
| Read the discussion | `wit_work_item` action `list_comments` |
| Read history | `wit_work_item` action `list_revisions` |
| What is assigned to me, what is in an iteration | `wit_work_item` actions `my`, `list_for_iteration` |
| Learn a work item type's fields and states | `wit_work_item` action `get_type` |
| Find work items by criteria | `wit_query` action `wiql` (`wiql`, `top`); saved queries: actions `get`, `get_results` |
| Create or update a work item | `wit_work_item_write` actions `create`, `update`, `update_batch`, `add_child` |
| Add or edit a comment | `wit_work_item_comment_write` actions `add`, `update` (`format`: `Markdown` or `Html`) |
| Link or unlink two work items | `wit_work_item_link_write` actions `link`, `unlink` (`type`: `parent`, `child`, `related`, `tested by`, `tests`, and the other values the tool lists) |
| Attach evidence | `wit_work_item_attachment_upload` (`fileName`, `content`) then `wit_work_item_attachment_link` (`workItemId`, `attachmentUrl`, `comment`) |
| List plans, suites, cases | `testplan` actions `list_plans`, `list_suites`, `list_cases` |
| Create a Test Plan | `testplan_test_plan_write` action `create` |
| Create a Test Suite, add Test Cases to it | `testplan_test_suite_write` actions `create`, `add_test_cases` |
| Create a Test Case, update its steps | `testplan_test_case_write` actions `create`, `update_steps` |
| Read results of a CI build (read only) | `testplan_show_test_results_from_build_id` (`buildid`, `outcomes`) |
| Projects, teams, identities | `core_list_projects`, `core_list_project_teams`, `core_get_identity_ids` |

Do not invent a tool or an `action` that is not in this table. When a need is missing here, say so and stop; do not reach for REST.

## 4. Ids

A story, bug, Epic or Test Case is an Azure DevOps work item and its id is a plain integer (`12345`). `{US_ID}` in a Test Case title and the string in `@atc('<id>')` are that integer. There are no letters-and-dash style keys. A WIQL query returns ids; hand them to `get_batch` for the fields.

## 5. Reading

- One item with its acceptance criteria and links: `wit_work_item get` with `id`, `expand: relations`, and `fields` naming what the skill needs (`System.Title`, `System.State`, `System.Description`, `Microsoft.VSTS.Common.AcceptanceCriteria`, `System.Tags`, `System.AreaPath`, `System.IterationPath`). The field list differs per process template: run `get_type` once when a field is missing.
- A sprint backlog: `wit_work_item list_for_iteration`, or WIQL: `SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = 'User Story' AND [System.IterationPath] = @CurrentIteration ORDER BY [Microsoft.VSTS.Common.Priority]` through `wit_query wiql`.
- Test Cases of a story: WIQL over the links, or `testplan list_cases` on the story's suite.
- Always read the comments (`list_comments`) of a story before planning: acceptance clarifications and prior ATP/ATR live there.

There is no local mirror of the tracker. Read through the MCP each time; the session files under `.session/` hold only what the workflow produced.

## 6. Writing

- One write per call; read the item back (`wit_work_item get`) after any create, link or state change and check the result at the destination (Critical Rule #16). A success response describes the call, not the outcome.
- Comments use `format: Markdown`. Long structured bodies (ATP, ATR, bug evidence) are comments or the description field; see `publishing-gotchas.md`.
- State changes go through `wit_work_item_write update` on `System.State`. State names depend on the process template (Agile, Scrum, CMMI, Basic): read them with `wit_work_item get_type` before writing one, never from memory.
- Every created work item gets `System.AreaPath` and `System.IterationPath` set from the story it belongs to, so it shows up on the same board.

## 7. Results: what the MCP cannot do (read before reporting any result)

The Azure DevOps MCP has no tool to create a Test Run or to record a Test Result. The upstream feature requests were closed without one. So:

1. Results of an automated run are recorded on the Test Case work item as a structured comment (`wit_work_item_comment_write`, `format: Markdown`), with the outcome, environment, build or run link, date and the failing assertion when there is one. An evidence file (trace, screenshot) is attached with `wit_work_item_attachment_upload` then `wit_work_item_attachment_link`.
2. Native Test Runs and the Test Results tab come from the CI pipeline, which publishes the JUnit file Playwright already emits. The MCP can read them afterwards, never write them: `testplan_show_test_results_from_build_id`.
3. A manual execution is recorded the same way (structured comment on the Test Case, evidence attached). Never claim a Test Run was created or a result was "recorded in the Test Plan" when only a comment exists.

Comment shape (one per execution, newest last):

```markdown
## Test Result: PASSED | FAILED | NOT RUN
- Environment: <staging | ...>
- Run: <CI build link or "manual session <label>">
- Date: <YYYY-MM-DD>
- Evidence: <attachment name or none>
- Notes: <failure message, blocking bug id, or the reason for NOT RUN>
```

`PASSED` or `FAILED` only from a run observed in the environment the Test Case's precondition names; otherwise `NOT RUN` with the reason.

## 8. MCP wiring and parity

The server is committed in `.mcp.json`, `.pi/mcp.json`, `opencode.jsonc` and `.codex/config.toml`, started through `scripts/ado-mcp.ts` behind the `.env` loader. `bun run agents:compat:check` compares the four files; a server present in one host only fails by name. The launcher holds no credentials and implements no authentication. Adding, removing or repinning the server is a `/framework-development` change, not a QA-workflow action.

## 9. Gotchas

- A WIQL query is capped by `top`; page by narrowing the clause (iteration, area, date), not by repeating the call.
- Writing a field the work item type does not have fails the whole update: check `get_type` first.
- Linking the same pair twice fails; to fix a wrong direction unlink first, then link the right way round (`traceability.md` §4).
- A comment is append-only history for the team: edit one (`update`) only to correct your own latest comment, never to rewrite someone else's.
- An empty read is not proof of absence: an unauthorised or wrong `project` also returns nothing. Confirm the project with `core_list_projects` before concluding a story does not exist.

---

## 10. The connection probe (a project's first read)

What proves the wiring of an `azure-devops` project, in one short sequence, before any workflow relies on it:

```
[ISSUE_TRACKER_TOOL] core_list_projects                                  # sign-in works, the project is reachable
[ISSUE_TRACKER_TOOL] wit_work_item {action: get, project: $AZURE_DEVOPS_PROJECT, id: <any id>}
[ISSUE_TRACKER_TOOL] wit_work_item {action: get_type, project: $AZURE_DEVOPS_PROJECT, ...}   # Epic, User Story, Bug, Test Case
[ISSUE_TRACKER_TOOL] wit_query    {action: wiql, project: $AZURE_DEVOPS_PROJECT, wiql: <the work item types this project really has>}
[TMS_TOOL]           testplan     {action: list_plans}
```

- A 401 or 403 on the first call is the credential case (§2): sign in again and restart the session, never ask for a token.
- `AZURE_DEVOPS_PROJECT` must be one of the names `core_list_projects` returns; a mismatch is fixed in `.env`, never in a skill.
- Read the types live and write no state from memory: a project may have no `Task`, or a `Spike` instead of it.
- No plan from `list_plans` is a real gap for `/test-documentation`, not a failure of the probe.
- The probe writes no file and copies no backlog content.
