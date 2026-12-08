# Product Backlog Items (PBI)

Per-epic and per-story QA workspace shared by `/shift-left-testing`, `/sprint-testing`, `/test-documentation`, and `/test-automation`.

> **Azure DevOps is the source of truth and nothing mirrors it onto this disk.** A Story, a Bug, an Epic, a Test Case, a Test Plan and its Test Suites are work items, read live through the `azure-devops` MCP server on every use. This tree holds only what a workflow authors locally: the committed automation plans and the disposable per-session scratch. Ownership rules live in `.agents/instructions/agent-local-context-pbi.md`; which tool serves which call is `.agents/skills/agentic-qa-core/references/azure-devops/integration.md`.

## Two tiers, two lifecycles

Everything under `.context/PBI/` is one of two things. Getting the tier wrong is the most common mistake here, so check this table before creating any file.

| Tier | Source of truth | In git? | Recovered by |
|---|---|---|---|
| **`[COMMIT]`** | This repo | **Yes** | `git checkout` |
| **`[LOCAL]`** | Nothing durable | No | Not recovered. It is disposable by design. |

`[LOCAL]` files are safe to hand-write, but nothing downstream may *depend* on one being present: it exists only on the machine that created it. A skill that needs the content on another machine writes it to the work item instead (a description section, a comment, or an attachment), because that is where the next session will read it.

## Layout (canonical, Epic-centric)

```
.context/PBI/
  README.md                                       [COMMIT] this file
  templates/                                      [COMMIT] skeletons; do not edit per-project
  epics/EPIC-<ID>-<slug>/
    test-specs/                                   [COMMIT] automation plans — versioned with the test code
      ROADMAP.md  PROGRESS.md
      <scope>/ spec.md  automation-plan.md  atc/*.md
    stories/STORY-<ID>-<slug>/
      context.md                                  [LOCAL] session notes about the repo, not the ticket
      evidence/                                   [LOCAL] screenshots, traces, logs
      shift-left-refinement.md                    [LOCAL] staging buffer for the shift-left publish
```

`<ID>` is a work item id, a plain integer (`12345`), never a letters-and-dash key; `<slug>` is `kebab-case` from the title. `<scope>` names one plan inside the Epic's `test-specs/`: the ticket id, the module slug (`AUTH-T01-user-session-validation`, the shipped example) or the regression slug (`.agents/skills/test-automation/references/planning-playbook.md`). Every Story lives under its Epic's `stories/` (Module = Epic, 1:1).

**Nothing else is created here.** There is no `story.md`, no `bug.md`, no `acceptance-test-plan.md`, no `test-cases/`, no `test-plans/` and no `test-executions/`: those are work items and Test Plan objects, and a local copy of one is a stale copy from the moment it is written. Read the item, write back to it, then read it again (Critical Rule #16).

**Session state is not in this tree.** `.session/<skill>/<scope>/` holds `plan.md`, `progress.md` and, per issue, a `test-session-memory.md` (`.agents/skills/agentic-qa-core/references/session-management.md`), because a resume reads those files and no work item can stand in for them.

## Reading the tracker (the only path)

| Need | Call |
|---|---|
| One Epic, Story, Bug or Test Case | `wit_work_item` action `get` (`project`, `id`, `fields`, `expand`) |
| Several at once | `wit_work_item` action `get_batch` (`ids`) |
| The discussion: ATP, ATR, QA refinements, result records | `wit_work_item` action `list_comments` |
| A backlog or a sprint slice | `wit_query` action `wiql` |
| The project's plan, its suites, their cases | `testplan` actions `list_plans`, `list_suites`, `list_cases` |
| The states and fields a work item type really has | `wit_work_item` action `get_type` |

Writes stay just as direct: `testplan_test_case_write` for a Test Case and its steps, `wit_work_item_comment_write` for an ATP / ATR / result comment or an attached artifact, `wit_work_item_link_write` with type `tests` or `tested by` for the coverage edge between a Test Case and its Story.

Two consequences worth stating plainly:

- **States come from the work item type, never from a file.** The process template (Agile, Scrum, CMMI, Basic) decides the state names, so read them with `get_type` before writing one. There is no catalog in this repo to consult.
- **The MCP creates no Test Run and records no Test Result.** A result is a structured comment on the Test Case, optionally with evidence attached; a native Test Run exists only when the CI pipeline publishes JUnit. Never describe a comment as a Test Run. Detail: `ado-mcp-integration.md` §7.

## The planning ladder has no files here

The MTP, FTP, STP, ATP, RTP, STR, ATR, RTR and ATS rungs are **not** materialized on disk as `.md` files. Each one is a titled comment on a work item, or a static Test Suite inside the project's Test Plan; a reader finds it with `list_comments` or `list_suites` and matches the title grammar. The object per rung, its home and the order the rungs are created in: `.agents/skills/agentic-qa-core/references/planning-ladder.md`. Suites and Test Case fields: `.agents/skills/test-documentation/references/azure-devops/test-management.md`.

The coverage edge is the same one: a Story shows coverage when its Test Cases carry the `tests` link to it, and a populated suite without that link leaves the story uncovered (`.agents/skills/agentic-qa-core/references/traceability-linking.md` §3).

## Why `test-specs/` is committed and everything around it is not

`spec.md`, `automation-plan.md` and `atc/*.md` describe the **test code**, not the ticket. Their real source of truth is `tests/components/**` plus `kata-manifest.json`, and their link to the tracker already exists through the `@atc('12345')` decorator in the code, whose argument is the Test Case work item id. They must version in the same commit as the code they produce, or a reviewer cannot contrast plan against implementation. Authoring rules: `.agents/skills/test-automation/references/planning-playbook.md`.

The `<ID>` in an `atc/` filename is a Test Case work item id, which makes the file look like a tracker artifact. It is not. The Test Case holds the **test case** (steps, data, expected result); the `atc/*.md` holds **how to implement it in KATA** (locators, helpers, EP/BVA partitions). Two documents, same id, different owners.

Rule of thumb: if a PM could read it and have an opinion, it belongs in the work item. If it talks about locators and fixtures, it belongs in git.

## What the `.gitignore` actually does

This tree is one rung of the `.context/` ladder: `.context/*` is ignored by default and `.context/PBI/` is negated back in, then the whole tree is excluded again and three things are negated back in. Git cannot re-include a file whose parent directory is excluded, so the rules walk down level by level (the full block, including the rungs above this one, is in `.gitignore`):

```gitignore
.context/*
!.context/PBI/
.context/PBI/*
!.context/PBI/README.md
!.context/PBI/templates/
!.context/PBI/epics/
.context/PBI/epics/*
!.context/PBI/epics/*/
.context/PBI/epics/*/*
!.context/PBI/epics/*/test-specs/
```

Collapsing that ladder (to a plain `.context/PBI/`, or by dropping the `!.context/PBI/` rung) silently drops `test-specs/` from version control. If you touch it, verify with `git check-ignore -v <path>` on both a `test-specs/` file (must NOT be ignored) and a `stories/.../context.md` (must be ignored).

## Cold clone

A fresh clone has an almost-empty `.context/PBI/` — this README, `templates/`, and whatever `test-specs/` the team committed. That is the intended state, not a broken checkout, and there is nothing to hydrate: the first MCP call signs in (an interactive browser prompt, or an existing `az login` session when `AZURE_DEVOPS_AUTH` is `azcli`) and reads live.

Someone without Azure DevOps access can still read and review `test-specs/`, run the test suite and work on framework code, but cannot do per-ticket QA. That is an Azure DevOps permissions question, not a repo one.

## The bundled example

`.context/PBI/epics/EPIC-UPEX-100-authentication/test-specs/` is a worked example that travels with the boilerplate, not a live backlog: its Story and Test Case labels (`UPEX-…`) are illustrative, and no work item behind them exists. A real project's `atc/` files and decorators carry integer Test Case ids.

## Conventions

- **Ids**: the work item id, a plain integer. An Epic folder is `EPIC-<ID>-<slug>`, a Story folder `STORY-<ID>-<slug>`.
- **Names**: `kebab-case` for file names, `EPIC-` / `STORY-` prefixes on the folders, `<scope>` on the spec folder and `<ID>` on the `atc/` files.
- **Evidence**: `evidence/` holds screenshots and logs. `[LOCAL]` — evidence that proves a bug is attached to the Bug work item, and the rest is disposable. Naming and retention: `.agents/skills/agentic-qa-core/references/evidence-conventions.md`.
