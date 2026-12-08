# Phase 4: Specification (Backlog Connection Check)

> Read this when running Phase 4, after Phase 3 is complete. Phase 4 proves the framework can reach the team's issue tracker and **writes no file**. Do not duplicate backlog content into the repo.

> Per-ticket PBI is not a Phase 4 output. `/sprint-testing` reads each work item through the tracker's tool when it needs it and keeps only hand-authored local notes under `.context/PBI/epics/EPIC-<id>-<slug>/stories/STORY-<id>-<slug>/` (Module = Epic, 1:1). The tracker stays the source of truth; there is no local mirror.

> The access recipe already exists. How the backlog is reached is framework doctrine in `agentic-qa-core/references/<provider>/integration.md`, `.context/PBI/README.md` and `.agents/instructions/agent-local-context-pbi.md`. Phase 4 never writes `.context/PBI/README.md` or the committed `templates/`; it checks that the recipe works for this project.

---

## Golden rules

1. The issue tracker is the source of truth for tickets, so do not copy the backlog. `.context/PBI/` holds hand-authored local notes only, never an authored copy of a work item.
2. Where the selected provider's tool owns sign-in (Azure DevOps), there is no tracker credential in `.env`: the server signs in (an interactive browser prompt locally, `az login` in CI) and `.env` carries only its non-secret settings. Where it does not (Jira), the credentials are the provider's own variables, read by name only (`agentic-qa-core/references/jira/integration.md` §2). Never ask for, paste or store a token; if the user pastes one in chat, tell them to discard it. A 401 or 403 is a sign-in problem: ask them to sign in again and restart the session (Critical Rule #10).
3. Resolve `[ISSUE_TRACKER_TOOL]` through the AGENTS.md Tool Resolution table: the selected provider's own tool, as `agentic-qa-core/references/<provider>/integration.md` §1 resolves it, with no second path in between.
4. Open `package.json` and confirm each script below exists before quoting or running it.

---

## The check

> **Prerequisite**: the selected provider's tool is connected (`agentic-qa-core/references/<provider>/integration.md` §2).

1. **Tracker identified.** Take it from `.context/project-config.md` §Tools and Access (Phase 1), or ask once which tool manages the backlog. A provider the framework supports (`issue_tracker` in `.agents/project.yaml`) gets its own probe; a tracker with no provider here is recorded as a discovery gap in `project-config.md`, never faked.
2. **Connection.** One read through `[ISSUE_TRACKER_TOOL]` proves sign-in and host. The exact calls are the provider's: `agentic-qa-core/references/azure-devops/integration.md` §10, or `agentic-qa-core/references/jira/integration.md` §8.
3. **Project.** The provider's project setting names a project the tool can reach. Fix a mismatch in `.env` (`bun run agents:setup`), not in a skill. An empty read is not proof of absence: a wrong project also returns nothing.
4. **Fields and states.** Read each type the QA skills use (`Epic`, `User Story`, `Bug`, `Test Case`) live. A missing field or state is reported, never invented: the skills fall back to a structured comment or a tag (`agentic-qa-core/references/artifact-lifecycle.md` §1.0).
5. **Hierarchy.** Confirm the project's real hierarchy (Epic, User Story, Bug, and any custom type the team uses) with a query over the work item types. Do not hardcode work item types: a project may have no `Task` and a `Spike` instead.
6. **TMS (when `TMS_PROVIDER` is not `none`).** The TMS half returns the plan the project's suites live in; none is a discovery gap for `/test-documentation` (mechanics: `agentic-qa-core/references/<provider>/test-management.md`).

When nobody is present to answer step 1 or to confirm the completion ping, the autonomous paths in the "Waiting for a person" section of `SKILL.md` apply. The check itself only reads, so a routine can run it.

---

## Completion gate

- The probe passes (steps 2 to 4), or the reason it cannot yet (no tracker access, the user has not signed in, a tracker the framework has no provider for) is recorded in `.context/project-config.md` `## Discovery Gaps` with the next step.
- `.context/PBI/README.md` and `.context/PBI/templates/` were not touched.
- No credential is pasted anywhere; env-var references only.

Emit the phase completion ping with the probe result and wait for user confirmation before the `project-context` handoff. KATA adaptation is out of scope here: `/test-framework-adaptation` owns it and runs after discovery outputs exist.

---

## Gotchas

- **Undocumented tickets.** Teams often open stories with "TBD" ACs or empty descriptions. If a sample of recent stories shows it, record the prevalence as a discovery gap: it is the shift-left opportunity for the QA role. Do not invent ACs.
- **Custom workflow states.** Every team renames states (`Ready for QA` versus `In QA` versus `Testing`). The state catalog is the live work item type (mechanics: `agentic-qa-core/references/<provider>/lifecycle.md` §2), never a hand-written diagram.
- **Permission gaps.** The QA user may lack permission to transition tickets. Surface it now as a discovery gap, not at the first sprint.
- **Secrets in examples.** Examples use env-var interpolation (`$<the provider's project variable>`), never literal values that identify the organization.

## When to re-run Phase 4

| Trigger | Action |
|---------|--------|
| New PM tool adopted | Re-run the whole check. |
| New required fields or work item types | Re-run steps 4 and 5 (`get_type`, WIQL). |
| Organization or project rename | Update `AZURE_DEVOPS_ORG` / `AZURE_DEVOPS_PROJECT` in `.env`, then re-run the check. |
