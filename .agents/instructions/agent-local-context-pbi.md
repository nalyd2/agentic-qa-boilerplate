---
id: local-context-pbi
title: 'Local context: Azure DevOps is the source of truth, .context/PBI/ holds only local QA files'
load_when: 'Azure DevOps work item reads, the .context/PBI/ folder, ATP / ATR / TC files, a ticket folder, Test Plans, Test Suites, work item sync'
triggers: ['\.context/PBI', '\bPBI\b', '\bazure ?devops\b', '\bwork ?items?\b', '\bwiql\b', '\bepic\b', '\bATS\b', '\btest-specs\b', '(?<![\w/.-])#\d{2,}\b', '\btest ?(?:plan|suite)s?\b', '\bhydrat', '\bsprint sync\b', '\b(?:work ?items?|ticket|bug|story|epic|defect|test ?(?:case|plan|suite)|atc)\s*#?\d{2,}\b']
paths: ['.context/PBI/']
---

# Local context (PBI)

## 9. LOCAL CONTEXT (PBI)

Azure DevOps is the source of truth for every work item (Epic, Story, Bug, Test Case) and for the Test Plan. The agent reads and writes it through the `azure-devops` MCP server (`agentic-qa-core/references/azure-devops/integration.md`); there is no CLI, no REST script and no local mirror to hydrate. `.context/PBI/` holds only what a workflow authors locally: the committed `test-specs/` and the disposable per-story scratch. An id in any path or title is the work item id, a plain integer (`12345`). (binding: `/sprint-testing`)

**Two tiers.** Every path under `.context/PBI/` is exactly one of these, so check before creating a file:

| Tier | Source of truth | In git? | Recovered by |
|---|---|---|---|
| `[COMMIT]` | This repo | Yes | `git checkout` |
| `[LOCAL]` | Nothing durable | No | Not recovered, disposable by design |

A `[LOCAL]` file may be hand-written, but nothing downstream may depend on it existing, because it lives only on the machine that made it. A skill that needs the content on another machine puts it in the work item (description, comment or attachment). `test-session-memory.md` is not in this tree: it lives at `.session/sprint-testing/<scope>/`.

**Gitignore ladder.** Git cannot re-include a file whose parent directory is excluded, so the ignore rules descend one level at a time: `.context/*` is ignored by default, the files this repo owns are re-included by name, and the PBI part has one exclude and one re-include per level down to `epics/*/test-specs/`. The lines are in the `.context/` block of `.gitignore`. Collapsing them into a plain `.context/PBI/` silently drops `test-specs/` from version control. After any change, run `git check-ignore -v` on a `test-specs/` file (must not be ignored) and on a `stories/.../context.md` (must be ignored).

**QA-process parenting (three axes).** In Azure DevOps every Bug (a Defect or Improvement is a Bug with a classification tag) parents to the QA process Epic "QA Defect Management", and never to a product or dev Epic. Plan-level comments (STP, STR, RTR) hang from the Epic "QA Master Test Plan". Test Cases need no Epic bucket: they live in the project's Test Plan (`AZURE_DEVOPS_TEST_PLAN_ID`), grouped by Test Suite, including the per-Story `ATS: {US_ID}: <title>` suite. The three axes stay separate: parent is the QA bucket, the work item link is the source Story, the area path is the product module. The Epic ids are cached in `.agents/project.yaml` under `qa.qa_epics.<name>.id`. Canon: `agentic-qa-core/references/defect-management-doctrine.md` and `planning-ladder.md`. (binding: `/sprint-testing`)

**Canonical tree** (Epic-centric; `<ID>` = work item id, `<slug>` from the title):

```
.context/PBI/
  README.md                                      [COMMIT] tier rules + gitignore ladder
  templates/                                     [COMMIT] skeletons
  epics/EPIC-<ID>-<slug>/
    test-specs/                                  [COMMIT] automation plans, versioned with the test code
      ROADMAP.md  PROGRESS.md
      <ID>/ spec.md  automation-plan.md  atc/*.md
    stories/STORY-<ID>-<slug>/
      context.md                                 [LOCAL] notes about the repo, not the ticket
      evidence/                                  [LOCAL] screenshots
      shift-left-refinement.md                   [LOCAL] staging buffer for the shift-left publish
```

**What not to hand-write.** The Story, its acceptance criteria, the ATP and ATR and the Test Cases are work items: read them from Azure DevOps each time and write changes back there, then read the item back. A local copy of one is a stale copy. If a file holds information the work item does not, author it locally and pick its tier: `[COMMIT]` when another machine needs it, `[LOCAL]` when only this session does.

**Module context.** Skills append a `## Module Context (QA)` section to the Epic description, reading first and never overwriting the PO's text. The description field exists on every work item type, so this works on any process template.

**One ATP per Story.** The pre-sprint ATP is authored by `/shift-left-testing` into the Story (description section or comment, per the skill) before any Test Plan item exists. `/sprint-testing` Stage 1 refines that same ATP into the executable superset, so there is no draft title variant. The pre-sprint pass is marked by the `shift-left-reviewed` and `shift-left-{YYYY-MM-DD}` tags.

**Cold clone.** A fresh checkout has an almost empty `.context/PBI/` (the README, `templates/`, the committed `test-specs/`), which is the intended state. Nothing needs rebuilding: the first MCP call signs in (interactive browser, or `az login` with `AZURE_DEVOPS_AUTH=azcli`) and reads live. Someone without Azure DevOps access can still review `test-specs/`, run the suite and work on framework code, but cannot do per-ticket QA.

**Entry points.** `/sprint-testing` reads the work item through the MCP, explains the story and explores the code. To resume, `/test-automation` reads `PROGRESS.md` and `ROADMAP.md`, re-runs its TC source gate, and picks up where it stopped.

**Project-wide context** (Level 1, generated) is read with `bun run context:map <slug>`, never raw. The Master Test Plan is not here: `project-context` mode `test-plan` writes it to the `QA Master Test Plan` Epic description in Azure DevOps.

```
.agents/skills/business-data-context/references/business-data-map.html   (project-context mode data)
.agents/skills/business-api-context/references/business-api-map.html     (project-context mode api)
.agents/skills/business-e2e-context/references/business-e2e-map.html     (project-context mode e2e)
.agents/skills/business-domain-context/references/business-domain-map.html (project-discovery Phase 1)
.agents/skills/infra-context/references/infra-map.html                   (project-discovery Phases 2-3)
api/schemas/                                 (bun run api:sync)
```
