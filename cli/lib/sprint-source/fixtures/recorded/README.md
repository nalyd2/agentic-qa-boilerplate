# Recorded Azure DevOps MCP responses (SYNTHETIC)

These files are **synthetic**: they were written by hand to the shape the Azure DevOps MCP tools
(`wit_query`, `wit_work_item`, `testplan`) return, not recorded from a live organization. Every id,
name and date is invented (the project is "Acme Store", the organization "acme-org"). `ado.test.ts`
replays them through an injected tool caller, so no test starts the MCP server or opens a socket.

| File | Tool call it stands for |
|---|---|
| `wiql-sprint.json` | `wit_query` `wiql` of the sprint's ticket query: 101, 102, 103 |
| `wiql-bugs.json` | `wit_query` `wiql` of the sprint's bug query: 301, 302 |
| `work-items-tickets.json` | `wit_work_item` `get_batch` with fields for 101, 102, plus the `get` `expand: relations` of each (a bare array) |
| `work-items-tickets-with-103.json` | the same for 101, 102, 103 (`{ count, value }` wrapper) |
| `work-items-untracked.json` | `get_batch` with fields for the sprint rows the board does not track: 103, 104 |
| `work-items-tests.json` | `get_batch` with fields for the Test Cases 201, 202, 203 |
| `work-items-candidates.json` | `get_batch` with fields for the items 101 links to plus a bug the board asked for: 301, 400, 302 |
| `work-items-bugs.json` | `get_batch` with fields for the sprint's bug rows |
| `work-items-orphan.json` | `get_batch` with fields for the case of suite 6, a work item the board does not track (999) |
| `testplan-plans.json` / `testplan-suites.json` / `testplan-cases-suite-5.json` | `testplan` `list_plans` / `list_suites` / `list_cases` (suite 5 is requirement-based on 102) |
| `comments-<id>.json` | `wit_work_item` `list_comments` of a Test Case; the `Outcome:` line is the structured result `test:sync` writes |
| `type-user-story.json` / `type-bug.json` | `wit_work_item` `get_type`: the states and their categories |

The comment wrapper (`comments`), the list wrappers (`value`) and the relation urls follow the Azure DevOps
REST resources the server wraps. If a live probe shows another shape, change the fixture and `ado.ts`'s
tolerant readers together.

The links of a ticket are read with one `get` per item carrying `expand: relations`: the pinned server
(`@azure-devops/mcp` 2.11.1) applies `expand` to `get` only, so a `get_batch` asked for relations answers
none. `replay.ts` answers that `get` from the id of the same synthetic rows, and never from a batch.
