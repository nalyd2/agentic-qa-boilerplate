# Phase 4: Specification (Backlog Connection Check)

> Read this when running Phase 4, after Phase 3 is complete. Phase 4 proves the framework can reach the team's issue tracker and **writes no file**. Do not duplicate backlog content into the repo.

> Per-ticket PBI is not a Phase 4 output. `/sprint-testing` reads each work item through the MCP when it needs it and keeps only hand-authored local notes under `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/` (Module = Epic, 1:1). Azure DevOps stays the source of truth; there is no local mirror.

> The access recipe already exists. How the backlog is reached is framework doctrine in `agentic-qa-core/references/azure-devops/integration.md`, `.context/PBI/README.md` and `.agents/instructions/agent-local-context-pbi.md`. Phase 4 never writes `.context/PBI/README.md` or the committed `templates/`; it checks that the recipe works for this project.

---

## Golden rules

1. The issue tracker is the source of truth for tickets, so do not copy the backlog. `.context/PBI/` holds hand-authored local notes only, never an authored copy of a work item.
2. There is no tracker credential in `.env`. The Azure DevOps MCP server owns sign-in (an interactive browser prompt locally, `az login` in CI); `.env` carries only the non-secret `AZURE_DEVOPS_ORG`, `AZURE_DEVOPS_PROJECT`, `AZURE_DEVOPS_AUTH` and optional `AZURE_DEVOPS_TEST_PLAN_ID`. Never ask for, paste or store a token; if the user pastes one in chat, tell them to discard it. A 401 or 403 is a sign-in problem: ask them to sign in again and restart the session (Critical Rule #10).
3. Resolve `[ISSUE_TRACKER_TOOL]` through the AGENTS.md Tool Resolution table: for Azure DevOps it is the MCP (`wit_*`, `core_*`), with no CLI in between.
4. Open `package.json` and confirm each script below exists before quoting or running it.

---

## The check

> **Prerequisite**: the Azure DevOps MCP is connected (`agentic-qa-core/references/azure-devops/integration.md`).

1. **Tracker identified.** Take it from `.context/project-config.md` §Tools and Access (Phase 1), or ask once which tool manages the backlog. Azure DevOps goes through the MCP; GitHub Issues uses `gh issue`. Any other tracker has no dedicated skill here: record that as a discovery gap in `project-config.md`.
2. **Connection.** One read through `[ISSUE_TRACKER_TOOL]` proves sign-in and host:
   ```
   [ISSUE_TRACKER_TOOL] core_list_projects
   [ISSUE_TRACKER_TOOL] wit_work_item {action: get, project: $AZURE_DEVOPS_PROJECT, id: <any work item id>}
   ```
3. **Project.** `AZURE_DEVOPS_PROJECT` names a project `core_list_projects` returns. Fix a mismatch in `.env` (`bun run agents:setup`), not in a skill. An empty read is not proof of absence: a wrong `project` also returns nothing.
4. **Fields and states.** Run `wit_work_item` action `get_type` for each type the QA skills use (`Epic`, `User Story`, `Bug`, `Test Case`). A missing field or state is reported, never invented: the skills fall back to a structured comment or a tag (`agentic-qa-core/references/artifact-lifecycle.md` §1.0).
5. **Hierarchy.** Confirm the project's real hierarchy (Epic, User Story, Bug, and any custom type the team uses) with `wit_query` action `wiql` over the work item types. Do not hardcode work item types: a project may have no `Task` and a `Spike` instead.
6. **Test Plans (when `TMS_PROVIDER` is `azure-devops`).** `testplan` action `list_plans` returns the plan the project's suites live in (`AZURE_DEVOPS_TEST_PLAN_ID`, optional); none is a discovery gap for `/test-documentation`.

When nobody is present to answer step 1 or to confirm the completion ping, the autonomous paths in the "Waiting for a person" section of `SKILL.md` apply. The check itself only reads, so a routine can run it.

---

## Completion gate

- The MCP probe passes (steps 2 to 4), or the reason it cannot yet (no tracker access, the user has not signed in, non-Azure DevOps tracker) is recorded in `.context/project-config.md` `## Discovery Gaps` with the next step.
- `.context/PBI/README.md` and `.context/PBI/templates/` were not touched.
- No credential is pasted anywhere; env-var references only.

Emit the phase completion ping with the probe result and wait for user confirmation before the `project-context` handoff. KATA adaptation is out of scope here: `/test-framework-adaptation` owns it and runs after discovery outputs exist.

---

## Gotchas

- **Undocumented tickets.** Teams often open stories with "TBD" ACs or empty descriptions. If a sample of recent stories shows it, record the prevalence as a discovery gap: it is the shift-left opportunity for the QA role. Do not invent ACs.
- **Custom workflow states.** Every team renames states (`Ready for QA` versus `In QA` versus `Testing`). The state catalog is `wit_work_item` action `get_type`, never a hand-written diagram.
- **Permission gaps.** The QA user may lack permission to transition tickets. Surface it now as a discovery gap, not at the first sprint.
- **Secrets in examples.** Examples use env-var interpolation (`$AZURE_DEVOPS_PROJECT`), never literal values that identify the organization.

## When to re-run Phase 4

| Trigger | Action |
|---------|--------|
| New PM tool adopted | Re-run the whole check. |
| New required fields or work item types | Re-run steps 4 and 5 (`get_type`, WIQL). |
| Organization or project rename | Update `AZURE_DEVOPS_ORG` / `AZURE_DEVOPS_PROJECT` in `.env`, then re-run the check. |
