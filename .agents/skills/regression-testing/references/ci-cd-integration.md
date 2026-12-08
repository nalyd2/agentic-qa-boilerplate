# CI/CD Integration: GitHub Actions for Regression Testing

Read this when configuring or changing workflows, debugging CI-only failures, tuning sharding or retries, wiring secrets, or cutting execution time.

---

## 1. Strategy matrix

| Trigger | Tests | Duration | Purpose |
|---------|-------|----------|---------|
| Pull request (`build.yml`) | Static checks + compile only, no test execution | short | Block PRs that break the framework build |
| Scheduled (`regression.yml`, see its `on.schedule`) | Full suite: integration + E2E, Allure report | long (read the last `gh run view` duration) | Regression + trend data |
| Scheduled (`smoke.yml`, see its `on.schedule`) | `@critical` smoke projects (`smoke-ui` + `smoke-api`) | short | Environment heartbeat |
| Manual (`sanity.yml`) | Targeted subset (`grep` \| `test_file`) | varies | Verify a fix or a suspect area |

Do not run the full E2E suite on every PR (too slow and costly), and fix flaky tests instead of ignoring them.

---

## 2. Workflow file layout

Read the shipped workflows, never quote them from memory (Critical Rule #11 covers workflows as much as scripts): `ls .github/workflows/` lists them. The test workflows with `workflow_dispatch` are the ones the regression-testing skill triggers via `gh workflow run`; the `pages-*` workflows are report and docs plumbing, not test suites.

---

## 3. PR workflow: the shipped `build.yml` (framework validation, no test execution)

The shipped PR gate deliberately runs no tests. It validates that the framework compiles and passes static checks, a smoke test for the test framework itself. Read `.github/workflows/build.yml` for the exact steps.

Key points:
- No test execution on PRs. Suite runs live in the scheduled `regression.yml` / `smoke.yml` and the manual `sanity.yml`.
- The env-prefixed pair for the selected `TEST_ENV` (`STAGING_USER_EMAIL` / `STAGING_USER_PASSWORD`) is optional here: `test:env:check` validates shape only and the env schema requires no project credential, so a fork PR with no secrets passes. URLs are not secrets: they resolve from `.agents/project.yaml` via `config/variables.ts`.
- `bunx --bun playwright test --list` catches broken imports and type errors in specs without spending CI minutes on browsers.

---

## 4. Daily regression: the shipped `regression.yml`

Runs daily at 00:00 UTC and on `workflow_dispatch` (with `environment` and `generate_allure` inputs). Read the real file; this is the shape, not a copy:

```
regression.yml
├── env: TEST_ENV = inputs.environment || 'staging'
│        LOCAL_USER_EMAIL / LOCAL_USER_PASSWORD       (secrets)
│        STAGING_USER_EMAIL / STAGING_USER_PASSWORD   (secrets)
│        TMS_PROVIDER = vars.TMS_PROVIDER || 'none'   (repo VARIABLE, not a secret)
│        AUTO_SYNC, AZURE_DEVOPS_ORG, AZURE_DEVOPS_PROJECT, AZURE_DEVOPS_AUTH=azcli,
│        AZURE_DEVOPS_TEST_PLAN_ID                    (repo VARIABLES, none is a secret)
├── job: integration   → bun run test:integration  → Sync Results to TMS → uploads integration-allure-results + integration-test-results + integration-atc-results
├── job: e2e           → bun run test:e2e          → Sync Results to TMS → uploads e2e-allure-results + e2e-test-results + e2e-atc-results
│       (the sync step is `bun run test:sync`, gated on AUTO_SYNC == 'true' AND
│        a selected TMS_PROVIDER; the shipped job is wired for `azure-devops` and
│        follows an `az login` step so that provider authenticates as `azcli`)
├── job: allure-report (if: always, unless generate_allure=false)
│       merges both allure-results dirs → merged-allure-results-<TEST_ENV>
│       generates + publishes the Allure report (same allurerc.mjs as local runs)
└── (no import job: the sync step above is the only write-back)
```

Key points:
- Credentials are the env-prefixed pairs (`LOCAL_*` / `STAGING_*`) matching `config/variables.ts`. There are no `TEST_USER_*` secrets and no URL secrets: `config.baseUrl` resolves from `.agents/project.yaml` by `TEST_ENV`.
- TMS sync runs off `AUTO_SYNC` + the selected `TMS_PROVIDER`, and the command honours every provider the configuration can select (`azure-devops`, `jira`, `xray`, `none`). The shipped workflow job is wired for `azure-devops`, where it holds no credential: the step authenticates through the Azure DevOps MCP server (`scripts/ado-mcp.ts`, which contains no auth logic), and in CI the server uses `--authentication azcli`, so it needs a prior `az login` (a federated credential, never a PAT or any stored token). A Jira-side project launches the same `bun run test:sync` from its own job, signing in the way `../../agentic-qa-core/references/jira/integration.md` §2 describes.
- One write-back leg exists. The `Sync Results to TMS` step inside each test job runs `bun run test:sync` after the Playwright process has exited (`reports/atc_results.json` is written by `KataReporter.onEnd()`, too late for anything inside the run), and it is `continue-on-error` so a TMS outage never turns a green suite red.
- **What the sync can and cannot record (verified limitation, per provider).** On Azure DevOps the server has no tool to create Test Runs or record Test Results. `bun run test:sync` therefore reads `reports/atc_results.json` and, through whichever result port the selection resolves, writes one structured record per Test Case whose id equals each `@atc` id: FAILED when any execution of that ATC failed (with retries on, a flaky ATC that failed once is FAILED), PASSED otherwise. On Azure DevOps that record is a comment (plus an optional evidence attachment); on a Jira project it is an Xray import or a `Test Status` write (`../../agentic-qa-core/references/jira/test-management.md` §5). An ATC whose test failed before the ATC could record a result (a timeout on a non-Playwright await) is still sent as FAILED, read from the `atcIds` of that test's record in `reports/test-outcomes.json` (uploaded in the same artifact). It does not create a Test Case, report a test that called no ATC, send an ATC that was only skipped at runtime (NOT RUN, ADR-0020), or write to an id the tracker does not know (the step fails without failing the job). Before anything is sent, an id that is not numeric, an unreadable report, or a report whose run id differs from its `test-outcomes.json` fails the step with one line naming it. `/test-documentation` creates a missing Test Case, behind a signed ROI verdict.
- Native Azure DevOps Test Runs (the run history under Test Plans) come from the CI pipeline's own JUnit publishing, which Playwright already emits, not from this sync and not from any MCP tool. `testplan_show_test_results_from_build_id` reads such a build's results back (read only). On a Jira project the run itself is the provider's: an Xray import writes it, `jira-native` keeps none.
- Before the first sync, every `@atc` id must be the id of an existing Test Case work item in the project (replace any placeholder id the template components carry): an unknown id is reported and skipped by the step.
- A run with `TMS_PROVIDER` `none` or `AUTO_SYNC` not `'true'` skips the sync by design and says so in the run summary. Regression, smoke and sanity all use the same step; nothing is passed to the workflows to pick a target (there is no execution key: the `@atc` id is the Test Case id). The RTR record `/regression-testing` writes before the trigger summarises the run; it is not a Test Run.
- The `allure-report` job runs `if: always()` so failures still produce a report; the Slack failure notification block exists but ships commented out.
- The artifact name the analysis phase downloads is `merged-allure-results-<TEST_ENV>`.

---

## Secrets in the published report

The published report is built from the Allure results, and they hold whatever a run printed or recorded. Two things keep credentials out of it.

- **No trace where a credential is sent.** The auth setup projects in `playwright.config.ts` and every spec that logs in declare `trace: 'off'` (`test-automation/references/e2e-patterns.md` §5).
- **`bun run report:scrub` before anything leaves the machine.** It replaces secrets in the text attachments of a results directory, in place. Each suite workflow runs it in the test job, after the tests and before the upload, and the upload is skipped when it fails. `allure:generate` and `allure:run` run it before they generate. Both publisher scripts (`scripts/ci/publish-allure-pages.ts` and `publish-allure-portal.ts`) run the same redaction on their `--results` directory before they generate, and a failure stops the publish.

**It only knows what the machine running it knows.** A secret is found by its shape, by the name beside it, or because this job or this machine holds its value. A value it does not hold, with no recognisable shape or name, passes. It does not open traces, images or videos, and it does not rewrite the `*-result.json` files, so an error message or a step title keeps what it holds. `allure:agent` and `allure:watch` read the results as they are. The Playwright HTML report and the `test-results` artifacts are not cleaned either.

---

## 5. Smoke + sanity: the shipped `smoke.yml` and `sanity.yml`

`smoke.yml` runs daily at 02:00 UTC and on `workflow_dispatch` (`environment` input):

- Same env block as regression (`TEST_ENV` selector + `LOCAL_*` / `STAGING_*` credential secrets).
- Single job: `bun run pw:install`, then `bun run test:smoke` (the `smoke-ui` + `smoke-api` Playwright projects, `@critical` tagged tests, one project per surface so a UI `storageState` never reaches an API test).
- Publishes its Allure report per environment; the run summary prints the published URL (`.../<TEST_ENV>/smoke/`).
- Its per-Test result comments link the smoke workflow run, so the skill keeps smoke and regression results apart, and a smoke run never writes into a regression RTR. The sync step follows the same `AUTO_SYNC` + `TMS_PROVIDER` gate as regression.

`sanity.yml` is `workflow_dispatch` only, with inputs for `environment`, test type, `grep` and `test_file`:

- Routes to `bun run test`, `bun run test:e2e`, or `bun run test:integration` with the optional `--grep` filter, or runs a single `test_file`.
- `grep` and `test_file` are mutually exclusive: passing both silently ignores one (see the skill's Gotchas).
- Uploads `sanity-playwright-report` + test-results artifacts; report publishing supports both the private Portal and GitHub Pages paths.
- Same TMS rule as smoke: its result comments link the sanity run and it never writes into a regression RTR, so a one-file sanity run never reads as a regression result.

The shipped workflows run single-worker (read the `strategy:` block, if any; see §6). The sharding recipes in §9 are the scaling path for a downstream project whose suite outgrows one runner.

---

## 6. Playwright config for CI

The shipped `playwright.config.ts` is the source of truth: read it, don't quote it from memory. The choices that carry weight, as rules:

- `forbidOnly` in CI, always. It stops `test.only()` slipping into main.
- `retries: 0` everywhere, local and CI: tests must be deterministic. A retry does not fix a flake, it hides it; the failure surfaces immediately and gets investigated, and the classification phase never has to unmask retry-passes.
- `workers: 1` + `fullyParallel: false`: the shipped suite runs serially. Raise parallelism only when tests are proven independent; scale via workflow-level sharding (§9) before per-runner workers.
- No `process.env` reads in the config: everything routes through `config/variables.ts` (single source of truth; URLs from `.agents/project.yaml`, credentials from env-prefixed `LOCAL_*` / `STAGING_*` vars).

> **Conscious divergence: enabling retries.** Some downstream projects deliberately set
> `retries: 1-2` in CI to stabilize a large legacy suite while it is being cleaned up. If
> you make that call, own its consequences: (1) a green run no longer means a stable
> suite, because a test that passes on retry is still flaky; (2) the Analyze phase must read
> Allure's retry data (`retriesCount > 0` on a `passed` result = a flake observation)
> and count retry-passes in the flakiness numerator:
> `effective_failure_rate = (failed + retried_passes) / total`
> (see `failure-classification.md` §5 "Retry-aware flakiness"); (3) `trace:
> 'on-first-retry'` starts earning its keep in CI too. Record the decision as an ADR
> (`.context/ADR/`), since it is a flake-policy decision. With the shipped `retries: 0`, none
> of this machinery applies: a retry-pass signal cannot occur.

---

## 7. package.json scripts

Read `package.json` directly before quoting any command (Critical Rule #11): script names drift, and this doc is not updated in lockstep. The script names CI leans on, their exact commands and flags, and the rest of the catalogue are in `package.json` and each workflow's `run:` steps.

---

## 8. Secrets and variables

Repository Settings, Secrets, Actions (the names match `config/variables.ts`; credentials are env-prefixed, one pair per environment):

| Secret | Value |
|--------|-------|
| `LOCAL_USER_EMAIL` / `LOCAL_USER_PASSWORD` | Test account for `TEST_ENV=local` |
| `STAGING_USER_EMAIL` / `STAGING_USER_PASSWORD` | Test account for `TEST_ENV=staging` |
| `AUTO_SYNC` | Master switch for the TMS write-back: `'true'` to enable. Gates the `Sync Results to TMS` step. Absent/anything else = every suite runs with sync off (the workflows default it to `'false'`). Not a credential: it can also live as a Repository Variable |
| `PORTAL_URL` / `PORTAL_PROJECT` / `PORTAL_API_KEY`, `R2_*` | Private report portal publishing (optional; see `references/private-hosting-setup.md`) |

### Variables (not secrets)

Repository Settings, Secrets and variables, Actions, **Variables** tab:

| Variable | Value |
|----------|-------|
| `TMS_PROVIDER` | `azure-devops` / `jira` / `xray` / `none` (default when unset). It must be a VARIABLE because a job-level `if:` can read `vars` but never `secrets` |
| `AZURE_DEVOPS_ORG` / `AZURE_DEVOPS_PROJECT` | On an `azure-devops` project: the organization and project the server connects to. Non-secret. A Jira-side project sets its own variables instead (`../../agentic-qa-core/references/jira/integration.md` §2) |
| `AZURE_DEVOPS_AUTH` | `azcli` in CI (the server uses the `az login` session). Never `pat` or `envvar` |
| `AZURE_DEVOPS_TEST_PLAN_ID` | Optional: the Test Plan id the sync scopes its Test Case lookups to |

`bun setup --variables` cannot push this one: that path only writes secrets (the variables flow pushes secrets only; check `cli/lib/variables-flow.ts`). Set these by hand in Settings, Secrets and variables, Actions, Variables.

There is **no `BASE_URL` / `API_BASE_URL` secret and no `TEST_USER_*` pair**: URLs are not secrets: they resolve from the versioned `.agents/project.yaml` through `config/variables.ts`, selected by `TEST_ENV`.

`TEST_ENV` itself is not a stored variable either: the workflows derive it from the `environment` dispatch input, defaulting to `staging`.

Do not copy local `.env` values into workflow YAML; reference `${{ secrets.NAME }}`.

---

## 9. Optimization playbook

### Sharding (parallel execution)

```yaml
strategy:
  matrix:
    shard: [1/4, 2/4, 3/4, 4/4]
steps:
  - run: bunx --bun playwright test --pass-with-no-tests --shard=${{ matrix.shard }}
```

4 shards = ~4x faster. `--pass-with-no-tests` is required: a shard that matches no test fails with "No tests found" without it. Merge reports at the end with `playwright merge-reports`; the blob reporter clears its output folder at the start of every run, so each shard uploads its own `blob-report/` as an artifact before anything else writes there. Playwright runs on the Bun runtime here (`bunx --bun`), the same as the `test*` scripts.

### Dependency caching

```yaml
- uses: actions/cache@v4
  with:
    path: ~/.cache/ms-playwright
    key: playwright-${{ runner.os }}-${{ hashFiles('bun.lock') }}
```

Saves 2-3 minutes per run.

### Fail-fast (when appropriate)

```yaml
strategy:
  fail-fast: true
  matrix:
    browser: [chromium, firefox, webkit]
```

Use fail-fast when browsers should behave identically and one failure implies the others will fail. Skip it in nightly runs, where you want full coverage even if one browser is broken.

### Path filters

```yaml
on:
  pull_request:
    paths:
      - 'tests/**'
      - 'config/**'
      - '!docs/**'
```

Skips the entire workflow on doc-only PRs.

---

## 10. Quality gates

In Settings, Branches, Branch protection:

- Require status checks to pass before merging.
- Select: `TestBuild Checks / Framework Validation` (the `build.yml` job).
- Require branches to be up to date before merging.

Result: no PR merges to `main` while the framework fails to compile or pass static checks; suite health is gated by the scheduled runs, not the PR.

---

## 11. Troubleshooting CI-only failures

### "Playwright browser installation failed"
Use `bunx playwright install --with-deps chromium`; the `--with-deps` flag installs system libraries.

### "Out of memory in CI"
Read the `workers` value in `playwright.config.ts`. If a downstream project raised it, drop it back down and shard at the workflow level (§9) instead of stacking workers on one runner.

### "Tests flaky in CI, pass locally"
Two knobs, in order:
1. Bump timeouts: read the `timeout` and `expect.timeout` values in `playwright.config.ts`, and widen per-test with `test.slow()` before touching globals.
2. Add explicit waits on navigations: `await page.waitForLoadState('networkidle')` (or, better, a deterministic `waitForResponse` on the request the page depends on).

Retries are not the fix: the doctrine is `retries: 0` (a retry hides the flake; see §6). If the test still fails intermittently after real waits, it is genuinely flaky, so surface it in the Analyze phase and schedule stabilization.

### "Artifacts not uploaded"
Add `if: always()`:
```yaml
- uses: actions/upload-artifact@v7
  if: always()
```
Without it, a failed test step aborts the job and skips artifact upload.

### "Secrets empty in forked PRs"
GitHub intentionally does not pass secrets to workflows from forked PRs. Mitigations:
- Mock API in integration tests (no secrets needed).
- Use `pull_request_target` for trusted operations only (security-sensitive, so review carefully).

### "gh workflow run succeeds but no run appears"
A race: `gh run list` queries before the run registers. `sleep 3-5` before listing the run ID.

---

## 12. Do / don't

### Do
- Run the build checks (`build.yml`) on every PR: fast feedback without spending CI minutes on suites.
- Let the scheduled `regression.yml` + `smoke.yml` carry suite execution; use `sanity.yml` for targeted verification.
- Use sharding for any E2E suite > 10 minutes.
- Cache `~/.cache/ms-playwright` and `node_modules`.
- Always upload artifacts with `if: always()`.
- Notify Slack on nightly failures only (PR noise is counterproductive).
- Keep secrets out of logs (`::add-mask::` if you must echo them).

### Don't
- Run full E2E on every PR.
- Ignore flaky tests: fix them or quarantine them with a tracking ticket.
- Skip cleanup between runs (test data pollution accumulates).
- Enable retries to "stabilize" the pipeline. The shipped doctrine is `retries: 0` (deterministic tests; a retry hides the flake); diverge only consciously, per the divergence box in §6.
- Upload sensitive data in artifacts (screenshots can contain PII).
- Hard-code credentials in workflow YAML.

---

## 13. Monitoring the workflow run (Background dispatch)

The CI run is long (read the last `gh run view` duration). Blocking the main thread on `gh run watch` wastes it, so a Monitor subagent watches while the main thread prepares. This section is the reference for the dispatch in the "Wait/monitor `gh run watch`" row of `regression-testing/SKILL.md` §"Subagent Dispatch Strategy".

When to use: every regression workflow that takes more than 5 minutes. For a short `smoke` run the dispatch overhead is borderline, so decide by actual wall time, not workflow name.

Dispatch (Background pattern). Briefing (follows the 7-component format from `agentic-qa-core/references/briefing-template.md`):

```
Goal: Watch GitHub Actions run <RUN_ID> until it terminates and report final status.
Context docs:
  - .github/workflows/regression.yml (workflow definition)
  - <PBI_FOLDER>/test-report-skeleton.md (where main thread is preparing the scaffold)
Skills to load: (none, uses the gh CLI directly)
Exact instructions:
  1. Run: gh run watch <RUN_ID> --exit-status
  2. Capture exit code and final status (success / failure / cancelled).
  3. Capture run duration (gh run view <RUN_ID> --json conclusion,createdAt,updatedAt).
  4. Capture count of failed tests if failure (gh run view <RUN_ID> --log-failed | grep -c "FAIL ").
Report format:
  JSON: { "runId": "<RUN_ID>", "status": "success|failure|cancelled", "exitCode": <int>, "durationSeconds": <int>, "failedTestCount": <int|null>, "logsAvailable": <bool> }
Rules:
  - Do not download artifacts (a separate Parallel dispatch).
  - Do not classify failures (a separate Parallel dispatch after the artifacts arrive).
  - On gh CLI auth failure: stop and report; do not retry.
```

While the Monitor runs, the main thread:
- Reads prior report skeleton from `.context/regression-history/`.
- Prepares the report header with run metadata already known (commit SHA, branch, workflow name).
- Loads classification rubric from `failure-classification.md` so it's ready when the run terminates.

On Monitor return:
- `status === "success"`: go to the artifact download (still Parallel, see SKILL.md §Subagent Dispatch Strategy) for the Allure and Playwright reports only. The classification step is skipped.
- `status === "failure"`: dispatch the Parallel artifact download, then the Parallel classification.
- `status === "cancelled"`: report to the user, stop, and wait for instruction.

### Fallback: polling when `gh run watch` is unavailable

If the runner doesn't support `gh run watch` (very old `gh` CLI, restricted network) or the watch errors out repeatedly, the Monitor subagent can fall back to polling, still inside the subagent and not on the main thread:

```bash
gh run view <RUN_ID> --json status,conclusion
# status: queued | in_progress | completed
# conclusion (only when completed): success | failure | cancelled | timed_out
```

Poll every 60-90 seconds. The Monitor owns this loop; the orchestrator stays free.

### Manual cancellation

If the user cancels the run mid-watch (`gh run cancel <RUN_ID>` from another terminal), the Monitor returns `status: "cancelled"`. The orchestrator surfaces this to the user and waits for direction; it does not re-trigger on its own.

### Race condition reminder

`gh workflow run` returns before the run is queryable. The orchestrator sleeps 3-5 seconds before listing the run ID (see §11 "gh workflow run succeeds but no run appears"). The Monitor dispatch happens after the run ID is captured, so it needs no sleep of its own.
