# reports/ — generated output

Everything in this directory is **generated**. Every file here is owned by the producer listed next to it in the table below. Nothing here is a source of truth: the command that produced a file rebuilds it.

## Tier

`[LOCAL]` for every file, this README excepted.

```gitignore
.context/reports/*
!.context/reports/README.md
```

Verify with `git check-ignore -v .context/reports/<file>`.

**Why nothing here is committed.** Every file is rebuilt by the command that owns it, so committing them only produces conflicts between sessions that ran at different times. A three-way merge over a full-file rewrite means nothing. The corollary matters: a file here exists **only on the machine that generated it**. Nothing downstream may depend on one being present, and no skill may call a file in this directory "the committed deliverable" — it is not, and cannot be.

## Who writes what

| File | Producer | What it is |
|---|---|---|
| `regression-{env}-{date}.md` | `/regression-testing` | Suite run report + GO / CAUTION / NO-GO verdict |
| `test-framework-adaptation-plan.md` | `/test-framework-adaptation` | Adaptation plan, written before the approval gate |
| `test-map.html` | `bun run tests:map` | Coverage map rendered from whatever `.context/PBI/` folders exist on disk; no tracker call, so a tree no workflow populated reports gaps |
| `test-breakdown/{scope-slug}.json` + `.html` | `/test-automation explain` (JSON) + `bun run tests:explain:render` (HTML) | Plain-language breakdown of what the tests in one scope assert, with `file:line` for every assertion (slug rules: `test-automation/references/explain-tests.md`) |
| `COVERAGE-MATRIX-{scope}.md` | `/test-documentation` | AC → scenario → TC → verdict grid for one documentation session |
| `PRIORITIZATION-{scope}.md` | `/test-documentation` | ROI factors, score and Candidate / Manual / Deferred verdict per scenario |

`{scope}` is the session scope — the same value as `.session/test-documentation/<scope>/`: a work item id, a module slug, or `<YYYY-MM-DD>-adhoc`.

Adding a writer means adding a row here. A file in this directory whose producer is not listed is orphaned output.

## The sprint tracker that used to live here

`SPRINT-{N}-TESTING.md` was a local orchestration tracker written by `/sprint-testing` in what was then called batch mode. It is **retired**. It followed none of the session doctrine every other long-running skill follows — no frontmatter, no append-only rule, no archive policy — and it was regenerated wholesale after 24 hours behind a "warn + confirm overwrite" prompt, which quietly put hand-written wave notes at risk.

Its content moved to where each half belongs:

| What it held | Where it lives now |
|---|---|
| The queue: which issues, in what order, who took each | `.session/sprint-testing/sprint-<N>/plan.md` (session-management §6) |
| What happened, per closed issue | `.session/sprint-testing/sprint-<N>/progress.md` (append-only, §7) |
| Anything the TEAM needs, not just this machine | the **STP** comment on the `QA Master Test Plan` Epic in Azure DevOps; `plan.md` is the machine-local working copy of it |

The STP and the STR are not files. The STP is a titled comment on the `QA Master Test Plan` Epic and the STR
is a comment on the same Epic; the RTP is a Test Suite inside the project's Test Plan. Nothing mirrors any of
them onto disk: read the Epic's comments with `wit_work_item` action `list_comments` and the plan with
`testplan` action `list_suites` / `list_cases` (`agentic-qa-core/references/planning-ladder.md`). Use
`.session/sprint-testing/sprint-<N>/plan.md` and `progress.md` as the machine-local working copies, and the
comment as the copy the team reads.

## Related

- Ticket-level artifacts (ATP, ATS, ATR, Test Cases, evidence) → live work items in Azure DevOps, read through the `azure-devops` MCP server; `.context/PBI/` keeps only the committed `test-specs/` and the disposable scratch
- Project-wide test strategy → the `QA Master Test Plan` Epic description in Azure DevOps, read live, never cached on disk (ADR-0007)
- Test-architecture decisions → `.context/ADR/`, append-only and committed
