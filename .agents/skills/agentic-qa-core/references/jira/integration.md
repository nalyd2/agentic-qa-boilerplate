# Jira integration: the tracker surface for a Jira-side selection

> Purpose: the one place that says which tool a QA workflow calls on Jira, how a read differs from a write, which ids it sees and what it may not claim. Loaded only when `.agents/project.yaml` selects `issue_tracker: jira`, or `TMS_PROVIDER: jira | xray`.
> Use when: a Jira-side QA workflow calls `[ISSUE_TRACKER_TOOL]` or `[TMS_TOOL]`. Load this before the first call.
> Companion references: `test-management.md` (artifact model), `field-mapping.md`, `lifecycle.md`, `traceability.md`, `publishing-gotchas.md`, `../../acli-integration.md` (the QA-side plug for `/acli`), `../../mcp-atlassian-optin.md` (the opt-in MCP variant), `../../../acli/SKILL.md` and `../../../xray-cli/SKILL.md` (the tool owners), `../../../test-documentation/references/jira-setup.md` (one-time project setup).

---

## 1. Two tags, two tool owners

| Tag | Resolves to | Used for |
|---|---|---|
| `[ISSUE_TRACKER_TOOL]` | `/acli` (the Atlassian CLI skill) | Stories, Bugs, Epics, comments, transitions, links, custom fields |
| `[TMS_TOOL]` | `/acli` in modality `jira-native`; `/xray-cli` in modality `jira-xray` | Tests, Test Plans, Test Sets, Test Executions, Preconditions, result imports |

`acli/SKILL.md` owns the command syntax and `xray-cli/SKILL.md` owns the Xray syntax; this file owns which one to load and why, and `../../acli-integration.md` owns the QA-specific slug and read/write rules. A workflow skill cites the tags, never the binary.

The Atlassian MCP server is opt-in only (`../../mcp-atlassian-optin.md`); a project that has not opted in uses the CLI path. A missing credential or an unreachable tool is the point-of-use stop of `AGENTS.md` Critical Rule #10: name the variable and stop.

## 2. Authentication and configuration

Sign-in belongs to the tool, never to a workflow. The site host is `.agents/project.yaml` → `issue_tracker.atlassian_url`, read with `bun run --silent jira:url` (not an environment variable). The account and token are `ATLASSIAN_EMAIL` and `ATLASSIAN_API_TOKEN`; Xray Cloud adds `XRAY_CLIENT_ID` and `XRAY_CLIENT_SECRET`. All are read by name only: `bunx varlock load --agent` reports presence, and a value is never printed, stored or passed.

## 3. Ids: letters and a dash

A Story, Bug, Test, Test Set or Test Execution is a Jira issue whose id is a **key** (`PROJ-101`), not an integer. `{US_ID}` in a Test title and the string in `@atc('PROJ-101')` are that key. An id in a URL is not the key, and a numeric id is not usable in a link or a `testKey`.

## 4. Reading: the sync, not `acli view`

A detailed read (custom fields, acceptance criteria, ATP, ATR, description, comments) goes through the materializer:

```
bun run jira:sync-issues get <KEY> [--include-comments]      # one issue
bun run jira:sync-issues jql "<query>"                       # many issues
```

then read the synced `.md` under `.context/PBI/`. The reason is mechanical: a trivial single-issue read through `[ISSUE_TRACKER_TOOL]` returns `null` for `customfield_*`. The sync resolves every slug, converts ADF to Markdown and writes per-field files, so it is the one canonical read path. The script is read-only.

a trivial single-issue read through `[ISSUE_TRACKER_TOOL]` / `search` stays fine for a trivial lookup (summary, status, a key list) and for JQL searches that need no custom field. The synced files are a `[SYNC]` mirror: never hand-author them (`.agents/instructions/agent-local-context-pbi.md`).

## 5. Writing

All mutations go through the tool, never through the sync script:

- create, transition, comment, link, assign, custom-field update: `/acli` (§5);
- Tests, Test Sets, Test Executions, Preconditions and result imports in modality `jira-xray`: `/xray-cli`.

Two mechanics that are not obvious and cost a real cycle each:

1. **Capture the key of what you created.** `acli` decorates its success line and `/xray-cli` prints colour codes around the key; pass `--json` and read the `key` field, or take the bare `KEY <PROJ-123>` line the Xray CLI emits. A create whose key was not captured leaves an orphan artifact nothing downstream can link.
2. **Update one rich-text field per call.** Batched ADF custom-field updates are rejected wholesale (`publishing-gotchas.md` Gotcha 2).

Read the issue back after any create, transition or link and check the result at the destination (Critical Rule #16). A success code describes the call, not the outcome.

## 6. Slugs, never literal field ids

Nothing in a workflow writes a literal `customfield_NNNNN`, a literal status name or a literal project key. Everything resolves through `.agents/project.yaml` and the catalogs (`field-mapping.md` §1):

| Syntax | Resolves to | Catalog |
|---|---|---|
| `{{PROJECT_KEY}}` | the project key | `.agents/project.yaml` |
| `{{jira.<slug>}}` | a custom field id | `.agents/jira-fields.json` |
| `{{jira.status.<work_type>.<slug>}}` | a status name | `.agents/jira-workflows.json` |
| `{{jira.transition.<work_type>.<slug>}}` | a transition name | `.agents/jira-workflows.json` |
| `{{jira.work_type.<slug>}}` | an issue-type name | `.agents/jira-required.yaml` |

A slug that does not resolve is a stop, never a literal fallback: report the missing entry and re-run the matching sync script (`bun run jira:sync-fields`, `bun run jira:sync-workflows`).

## 7. What this provider can and cannot claim

- With Xray, a native `Test Run` exists and a results import writes it (`../../../test-documentation/references/jira/xray-platform.md` §6). Without Xray, Jira keeps no run history per Test: the latest outcome is the Test's `Test Status` field plus a comment per run.
- A Test Type cannot be changed after creation (Manual ↔ Cucumber means delete and recreate).
- A Test Execution does not auto-close; an open one skews metrics until it is transitioned.
- Rate limits are real (Jira Cloud, roughly ten requests per second per user): bulk creation is throttled, and bulk endpoints are preferred where the tool exposes them.

---

## 8. The connection probe (a project's first read)

What proves the wiring of a Jira-side project, in one short sequence, before any workflow relies on it:

```
bun run --silent jira:url                 # the site host from .agents/project.yaml, not an environment variable
/acli <one trivial read, e.g. a JQL search or a view>   # sign-in works; a 401 is Critical Rule #10
bun run jira:sync-fields                  # .agents/jira-fields.json regenerated from the instance
bun run jira:sync-workflows               # .agents/jira-workflows.json regenerated (statuses and transitions)
bun run jira:sync-link-types              # .agents/jira-link-types.json regenerated
bun run jira:check                        # every required slug of .agents/jira-required.yaml exists in the instance
```

- The work types the QA skills use resolve through `{{jira.work_type.<slug>}}` (`.agents/jira-required.yaml`); an unresolved slug is a stop, never a literal fallback (§6).
- Under `jira-xray`, the TMS half is `/xray-cli` authenticated once, then one project read; under `jira-native` it is a `Test` issue read through `/acli`.
- A field, status or link type the instance lacks is a real gap for the owning skill (`test-documentation/references/jira-setup.md`), never invented here.
- The probe writes no file of its own and copies no backlog content; the sync scripts are read-only against the tracker.
