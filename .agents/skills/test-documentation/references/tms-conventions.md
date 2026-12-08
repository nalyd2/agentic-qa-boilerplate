# TMS Conventions: Naming, Formats, Fields, Labels, ROI

The rulebook for documenting tests in the tracker (the provider `.agents/project.yaml` selects; its fields and statuses are in `../<provider>/test-management.md` and `../../agentic-qa-core/references/<provider>/field-mapping.md`). Read it when you name a TC, pick a format (Gherkin or Traditional), set fields, move a TC through its lifecycle, choose tags or score ROI. Titles, tags and ID formats here are parsed by later stages, so copy the literals exactly.

---

## 1. Central principle

Document only tests that are already validated. The TMS tracks tests and protects against regressions; it is not where you explore, because documenting behavior you have not confirmed creates maintenance debt.

```
Explore (validate feature)   ->   Analyze (classify scenarios)   ->   Document (create TMS artifacts)
     ^                                                                        |
     |                                                                        v
     +--- NEVER document here                                 Document ONLY stable tests here
```

### When to create a TC

| Situation | Action | Reason |
|-----------|--------|--------|
| Feature explored and stable | Create TC | Behavior confirmed; documentation is reliable |
| Feature has critical open bugs | Wait for fixes | Documenting unstable behavior creates maintenance debt |
| Before any exploration | Do not document | You do not know what the system actually does yet |
| Bug fix verified | Create regression TC | Prevent recurrence |
| Hotfix deployed | Create smoke TC | Critical path must be continuously validated |

If you cannot confidently describe the expected behavior, the feature is not ready for TMS documentation.

---

## 2. TC naming convention (mandatory)

### Format (all tools, all modalities)

The prefix is always the User Story work item id (`{US_ID}`, a plain integer), never the Test Suite id.

```
{US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]
```

> Membership in the Story's ATS suite is written with `[TMS_TOOL] membership write` action `add_test_cases` and never goes in the TC title (`../../agentic-qa-core/references/traceability-linking.md` §9).

### Components

| Component | What it is | Examples |
|-----------|-----------|----------|
| `US_ID` | User Story ID (always the prefix) | `12345` |
| `TC#` | Sequential TC number | `TC1`, `TC2`, `TC3` |
| `CORE` | Expected outcome (verb + object), phrased after `should` | `grant access`, `reject login`, `cap input` |
| `CONDITIONAL` | Optional connector clause (`when …` / `if …`) plus optional `given …` | `when credentials are valid`, `if password is incorrect`, `when cart is empty given a logged-in user` |

### Examples by test type

| Type | CORE | CONDITIONAL | Full title |
|------|------|-------------|-----------|
| Positive | grant access | when credentials are valid | `12345: TC1: should grant access when credentials are valid` |
| Negative | reject login | if password is incorrect | `12345: TC2: should reject login if password is incorrect` |
| Boundary | cap input | when exceeding 50 chars | `12345: TC3: should cap input when exceeding 50 chars` |
| Edge | block checkout | when cart is empty given a logged-in user | `12345: TC4: should block checkout when cart is empty given a logged-in user` |

### Anti-patterns (reject)

| Wrong | Right | Why |
|-------|-------|-----|
| `Login test` | `12345: TC1: should grant access when credentials are valid` | Missing ID, TC#, outcome, condition |
| `Login - error` | `12345: TC2: should show auth error when password is incorrect` | Too vague |
| `TC1: Test form` | `12345: TC1: should submit form when all fields are filled` | Missing ID; outcome not specific |
| `should work correctly` | `12345: TC1: should grant access when credentials are valid` | No concrete outcome and no condition. The word "should" is not the problem |

### Code-side naming (KATA)

The same TC, when implemented in code, uses:

```
test('12345: should <behavior> when <condition>', ...)
```

The prefix is the Story's work item id (for example `12345`), not an invented one. The `@atc('<test case id>')` decorator carries the Test Case's own work item id (a plain integer such as `@atc('12346')`), and that shared id is what makes traceability work end to end.

---


---

## 3. Naming for other TMS artifact types

All Plans and Suites follow one grammar:

```
{ACRONYM}: {scope-id}: {descriptor}
```

- `ACRONYM`: `ATS` (Acceptance Test Suite, per Story, mandatory) · `RTP` (Regression Test Plan, product altitude, long-lived) · `ReTest` (re-test run record: a bug's fix verification, or a Story's later run of shift-right deferred cases). `ATP` and `ATR` name the structured comments on the Story (`## Acceptance Test Plan (ATP)`, `## Acceptance Test Results (ATR)`), not work items. `FTP`, `STP`, `STR` and `RTR` name recap documents authored by the skills (`sprint-testing/references/reporting-templates.md`); the tracker holds no object for them.
- `scope-id`: the work item id of the thing under test at that altitude (Story id, feature Epic id), `Sprint#{N}`, or the project or module for the product-altitude RTP.
- `descriptor`: human-readable text that embeds the testing term where required (`Story Testing`, `Regression Testing`).

| Artifact | the tracker object | Format | Example |
|----------|---------------------|--------|---------|
| User Story | `User Story` work item | id (integer) | `12345` |
| ATP: Story Test Plan | Structured comment on the Story | `## Acceptance Test Plan (ATP)` | the comment header |
| ATR: Story Test Results | Structured comment on the Story | `## Acceptance Test Results (ATR)` | the comment header |
| ATS: Acceptance Test Suite (per Story, mandatory) | Static Test Suite in the Test Plan | `ATS: {US_ID}: {story title}` | `ATS: 12345: Apply discount at checkout` |
| RTP: Regression Test Plan (product altitude, long-lived) | Static Test Suite `RTP` in the Test Plan (or a Test Plan of its own, `[TMS_TOOL] plan write create`) | `RTP: {PROJECT\|module}: Regression Test Plan` | `RTP: Bunkai: Regression Test Plan` |
| Feature grouping (optional) | Static Test Suite | `TS: {EPIC id\|module}: Validate {feature}` | `TS: 12300: Validate checkout` |
| ReTest record | Structured comment on the Test Case or Story | `ReTest: {bug id\|story id}: {summary}` | `ReTest: 12400: Does not show error when entering incorrect password` |
| Precondition | Text in the Test Case description (steps to reach the state) | `{COMPONENT}: {required state}` | `Payment: Authenticated user with a saved card` |

Notes:

- The Test Plan is the project container (the project's plan or container). Every ATS and the RTP are suites inside it; create a suite with `[TMS_TOOL] membership write` action `create` (`parentSuiteId`, `name`) only after `[TMS_TOOL] list_suites` shows none with that title.
- Tests (TCs) are `Test Case` work items. Scope (Story, feature, Sprint) travels on the `tests` link and the iteration path; product area travels on the area path (`areaPath` on `[TMS_TOOL] case write`), inherited from the source Story and mandatory.
- The ATS is mandatory per Story, even with a single TC, and holds all the Story's TCs. Coverage is the direct `tests` link of each TC, not the suite (`../../agentic-qa-core/references/traceability-linking.md` §3).
- `Validate` stays the feature-level grouping word (consistent with the code `describe()` law); the `TS:` prefix adds the altitude signal on top. The per-Story `ATS:` mirrors the Story title instead.

---

## 4. TC required fields

Every TC in the TMS has these fields populated. Field names are the selected provider's (`../<provider>/field-mapping.md`); read the live type definition through `[ISSUE_TRACKER_TOOL]` when one is missing from your process template.

### Always required

| Field | Purpose | Example |
|-------|---------|---------|
| Id (`System.Id`) | Unique identifier, auto-generated; also the `@atc` id | `12346` |
| Title (`System.Title`) | TC name following the naming convention | `12345: TC1: should ...` |
| Steps (`[TMS_TOOL] case write` `steps`) | Manual steps and expected results | See §6 |
| Description | Full TC template: related Story, ROI, Gherkin or notes, Variables, Preconditions (`field-mapping.md` §3) | |
| State (`the lifecycle state`) | Lifecycle: `Design`, `Ready`, `Closed` (§5) | `Ready` |
| Automation status (`the automation status`) | `Not Automated`, `Planned`, `Automated` (§5) | `Planned` |
| Priority (`Microsoft.VSTS.Common.Priority`) | 1 to 4 | `1` |
| Tags (`the tag or label field`) | Classification tags (§8) | `regression; smoke; e2e` |
| Area path (`System.AreaPath`) | Affected product module, mandatory | `Bunkai\Payments` |
| Iteration path (`System.IterationPath`) | The Story's iteration | `Bunkai\Sprint 30` |
| Tested story (`tests` link) | Coverage edge to the Story (or the coverage Tech Story), written with the coverage edge at create | `12345` |
| Suite membership | Member of the Story's ATS | `ATS: 12345: ...` |

### Conditional

| Field | When required | Purpose |
|-------|--------------|---------|
| Linked Bug | When the TC is blocked by a bug | Bug work item linked `related`; the TC's result comment says `blocked by #id` |
| Automation comment | When the TC is a Candidate | Justification: ROI score, reasoning (the ROI comment, §9) |
| Test data | When the test needs specific data | Inputs, preconditions, DB state |

### Lifecycle state vs execution result

These are two independent things with two independent lifecycles. Mixing them is the most common cause of bad dashboards and stale triage decisions.

| Dimension | Lifecycle (State + Automation status) | Execution result |
|-----------|----------------------------|-----------------------------|
| Lives on | The Test Case work item | A structured result comment on the Test Case; the native Test Run and Test Results tab for CI runs |
| Answers | "Where is this TC in its documentation / automation lifecycle?" | "Did the TC pass the last time we ran it?" |
| Values | `Design` / `Ready` / `Closed`; `Not Automated` / `Planned` / `Automated` | `PASSED` / `FAILED` / `NOT RUN` (comment); `Passed` / `Failed` / `NotExecuted` and so on (CI Test Runs) |
| Changed by | QA analyst, QA engineer (manual updates) | A human runner (comment), or the CI pipeline's JUnit publish (Test Run) |
| Persists across runs | Yes (long-lived state) | No (each run carries its own result; history is the comment trail and the CI runs) |
| Used by | Planning, ROI prioritization, automation intake | Regression reporting, GO / NO-GO, CI health |

What this means for reporting:

- "TC is `Automated`" (lifecycle) is compatible with "last CI run `Failed`" (result): the TC is live in CI, but its last run failed.
- Results are recorded in the terms of the selected provider (`../../agentic-qa-core/references/<provider>/test-management.md` §5): where the tool cannot create a Test Run, a result produced outside CI is a recorded entry on the Test Case and native Test Runs come from the CI pipeline's publish; where it can, the results import writes them.
- A TC in `Design` never has a result, because it has not been executed yet.
- When a skill says "Test Status: NOT RUN / PASSED / FAILED", it means the latest result comment on the Test Case.

---

## 5. Lifecycle

> Source of truth: the Test Case work item type of your process template. Read its states and fields with `[ISSUE_TRACKER_TOOL]` action `get_type` before writing one, and never write a state or field from memory. The lifecycle names below are the methodology's; this table maps each to the tracker state, automation status and tag.

### The full lifecycle

```
Draft -> In Design -> Ready -+-- manual verdict  --> Manual
                             |
                             +-- signed Candidate --> Candidate -> In Automation -> Pull Request -> Automated

Any stage -> Deprecated (feature removed)  -- recover --> Draft
```

### Stage mapping

| Stage | `the lifecycle state` | `the automation status` | Tags added |
|-------|----------------|-------------------------------------|------------|
| Draft | Design | Not Automated | none |
| In Design | Design | Not Automated | none |
| Ready | Ready | Not Automated | none |
| Manual | Ready | Not Automated | `manual-only` |
| Candidate | Ready | Planned | `automation-candidate` |
| In Automation | Ready | Planned | `automation-candidate`, `in-automation` |
| Pull Request | Ready | Planned | `automation-candidate`, `pr-open` |
| Automated | Ready | Automated | `automated` (`automation-candidate`, `in-automation` and `pr-open` removed); `Microsoft.VSTS.TCM.AutomatedTestName` set to the spec file and test title |
| Deprecated | Closed | unchanged | `deprecated` |

A TC moves with `[ISSUE_TRACKER_TOOL] update` action `update` (`id`, `fields`). Tags are one semicolon-separated field (`the tag or label field`): read it first, change only your tag, write the whole value back.

### Stage definitions

| Stage | Description | Entry | Exit |
|-------|-------------|-------|------|
| Draft | Newly created, placeholder | TC created | Steps / Gherkin writing begins |
| In Design | Steps being written | Draft + linked story | Steps reviewable |
| Ready | Documented and complete | Steps reviewed | Manual or automation decision |
| Manual | Manual regression only | Not an automation candidate | Can be reconsidered later |
| Candidate | Approved for automation | Positive ROI, verdict signed | Automation begins |
| In Automation | ATC being implemented | Developer starts coding | PR created |
| Pull Request | Code submitted, awaiting merge | PR opened | Code on the production branch |
| Automated | Running in CI/CD | Code on the production branch (`../../agentic-qa-core/references/discovery-driven-doctrine.md` §6) | Final (unless deprecated) |
| Deprecated | Obsolete | Feature removed | Can be recovered (state back to `Design`) |

### Rules

1. No skipping: Draft cannot jump to Automated.
2. Backward moves are one stage at a time, plus "any stage to Deprecated".
3. Manual is not a dead end. It can later move to Candidate or Automated if ROI changes.
4. Automated is the goal, so move as many TCs there as is reasonable.
5. Automated is set only when the spec is on the production branch (`post-promotion` mode, `post-promotion-pass.md`).

---

## 6. TC formats: Gherkin vs Traditional

Two formats are supported. The automation path decides which one a TC gets.

### Format selection rule

| Criterion | Gherkin | Traditional |
|-----------|---------|-------------|
| Automation candidate | Yes | No |
| Steps deterministic | Yes | May vary |
| Expected results exact | Yes | Subjective |
| Requires human judgment | No | Yes |

### Gherkin (for Candidates, the high-quality pattern)

```gherkin
Feature: User Login

  Background:
    Given the system is in initial state

  @critical @smoke @regression @automation-candidate @{US_ID}
  Scenario Outline: should <outcome> <connector> <condition>
    """
    Bugs covered: {BUG-ID1}, {BUG-ID2}
    Related Story: {US_ID}
    Priority: Critical
    ROI Score: 5.2
    """

    # === PRECONDITIONS (tester / script builds them) ===
    Given a <entity> exists with <identifier> in the database
    And <entity> has <quantity> <elements> where <quantity> <condition>
    And the user <authentication_state>

    # === ACTION ===
    When the user navigates to "<route>"
    And the user <main_action>

    # === VALIDATIONS ===
    Then <ui_element> is displayed with format "<expected_format>"
    And <additional_validation>

    # === EQUIVALENT PARTITIONS ===
    Examples: Happy path
      | entity | identifier | quantity | elements | condition | authentication_state | route | main_action | ui_element | expected_format | additional_validation |
      | ...    | ...        | ...      | ...      | ...       | ...                  | ...   | ...         | ...        | ...             | ...                   |

    Examples: Edge case
      | ... |

    Examples: Singular vs plural
      | ... |
```

Required elements:

| Element | Purpose |
|---------|---------|
| `Background` | Common context reused across scenarios |
| `Scenario Outline` + `Examples` | Parameterization; one per equivalence partition |
| Named `Examples:` | Clear partition labels (Happy path, Edge case, ...) |
| `<variables>` | Placeholders; never hardcoded values |
| `# === comments ===` | Visual structure (Preconditions / Action / Validations / Partitions) |
| `"""` docstring | Metadata: bugs, story, priority, ROI |
| Multi-tag | Priority + scope + automation + story ID |

### Traditional (for Manual TCs)

```
| Step | Action                | Test Data        | Expected Result         |
|------|----------------------|------------------|--------------------------|
| 1    | Navigate to /login    | -                | Login form visible       |
| 2    | Enter email           | user@example.com | Field shows entered val  |
| 3    | Enter password        | Password123!     | Field is masked          |
| 4    | Click Submit          | -                | Redirect to dashboard    |
| 5    | Verify welcome message| -                | "Welcome, User" visible  |
```

Use Traditional for visual or subjective verification, exploratory elements, or a TC explicitly marked `manual-only`.

### When to use which Gherkin construct

| Construct | Use when |
|-----------|----------|
| Simple `Scenario` | Only 1 case, no variations |
| `Scenario Outline` + `Examples` | Multiple equivalence partitions |
| `Background` | Several scenarios share preconditions |

---

## 7. Variable pattern (mandatory for Gherkin)

Keep real data out of TCs. Tests run repeatedly over the project's life and production and staging data changes, so use variables that describe the type of data.

### Placeholder style (mandatory)

Variable placeholders in scenario steps are `{snake_case}` in curly braces: `{user_id}`, `{order_amount}`, `{discount_code}`. The one exception is a short uppercase symbol for a count or index (`{N}`), kept terse by convention. Scenario steps hold no hardcoded values; every value a step consumes is referenced by its `{snake_case}` name and resolved through the Variables table below. This differs from the `<column>` angle-bracket syntax a `Scenario Outline` binds to its `Examples:` columns: angle brackets name a per-row Examples value, curly braces name a Variables-table lookup (see the `Examples:` vs `Variables` note below).

### When to use a specific value

Only when the acceptance criterion itself defines the value:

```gherkin
# CORRECT - business rule defines the limit
Then the field must accept maximum 500 characters

# CORRECT - format is part of the requirement
Then the rating is displayed in "X.X/5.0" format
```

### Before vs after

```gherkin
# WRONG - hardcoded
Given a mentor exists with user_id "550e8400-e29b-41d4-a716-446655440000"
And the mentor has 23 reviews with average rating 4.7/5.0

# CORRECT - variable pattern
Given a verified mentor exists with {mentor_id} in the database
And the mentor has {N} reviews where {N} > 0
And the average rating {average} = sum of ratings / {N}
```

### Variables table (mandatory in TC Description)

> `Examples:` and `Variables` are two different tables. The `Examples:` table (in
> the Gherkin §"Gherkin") supplies the varying data values per equivalence
> partition, meaning what changes in each parameterized run (the artifact-economy
> lever, doctrine §"Part 2.5"). The `Variables` table (here, in the Description)
> explains how to obtain each variable at runtime (the SQL or source query) and
> does not vary per run. Rule of thumb: a value that changes the case is an
> `Examples` column; a value you must look up to run the case is a `Variables`
> row. A parameterized TC typically has both.

Every TC with variables includes a table explaining how to obtain each one:

```
| Variable     | Description                  | How to obtain                                                              |
|--------------|------------------------------|----------------------------------------------------------------------------|
| {mentor_id}  | Verified mentor UUID         | SELECT id FROM profiles WHERE role='mentor' AND is_verified=true LIMIT 1   |
| {N}          | Review count                 | SELECT COUNT(*) FROM reviews WHERE subject_id = {mentor_id}                |
| {average}    | Average rating               | SELECT AVG(rating) FROM reviews WHERE subject_id = {mentor_id}             |
```

### Benefits

- The TC does not need updates when data changes.
- It works in local, staging and QA.
- The tester sees what data they need.
- Scripts can parameterize it dynamically.

---

## 8. Tags and classification

Tags are the `the tag or label field` field of the Test Case.

### Required (scope, at least one)

| Tag | Meaning | When to apply |
|-----|---------|--------------|
| `smoke` | Critical path, must always pass | Core user journeys: login, checkout, main navigation. Aim for 10-20% of the suite. |
| `regression` | Full regression suite | Any stable, documented TC |
| `e2e` | End-to-end user journey | Tests spanning multiple features/modules |
| `integration` | API-level integration | Tests validating API contracts between services |
| `functional` | Isolated functional | Form validation, single-unit behavior |

### Automation status (applied during the lifecycle)

| Tag | Meaning | When applied |
|-----|---------|--------------|
| `automation-candidate` | Marked for automation | After positive ROI and a signed verdict |
| `regression-candidate` | Promoted into the RTP suite | On promotion (Phase 3) |
| `manual-only` | Cannot or should not be automated | Human judgment / visual / physical |
| `automated` | Implemented in code | After PR merged and test runs in CI (a case CI cannot run by design is the exception: `../../agentic-qa-core/references/discovery-driven-doctrine.md` §6) |

### Priority

Priority is the native `Microsoft.VSTS.Common.Priority` field: `1` critical, `2` high, `3` medium, `4` low. Do not duplicate it as a tag.

### Rules

1. Every TC gets `regression` unless it is explicitly throwaway or exploratory-only.
2. `smoke` is reserved for critical business path TCs.
3. `e2e` and `integration` describe type, not priority. A TC can be both `smoke` and `e2e`.
4. `manual-only` and `automated` are mutually exclusive.
5. `automation-candidate` is removed once the TC becomes `automated` or returns to `manual-only`.

---

## 9. ROI formula and automation decision

### The formula

```
ROI = (Frequency x Impact x Stability) / (Effort x Dependencies) / 10
```

The trailing `/ 10` is a normalization constant, not a sixth factor. Raw, the quotient over 1-5 factors spans `0.04 .. 125`; normalized it spans `0.004 .. 12.5`, which is the scale every threshold and worked example below reads on. Always divide by 10. A neutral all-3s scenario scores `(3x3x3)/(3x3)/10 = 0.3` → Defer, consistent with "most scenarios should be Deferred".

Each factor scored 1-5:

| Factor | 1 | 2 | 3 | 4 | 5 |
|--------|---|---|---|---|---|
| Frequency (how often run) | Yearly / rarely | Every release | Every sprint | Daily | Every PR / commit |
| Impact (if it fails) | Cosmetic | Minor inconvenience | Degrades UX | Blocks feature | Revenue / core business |
| Stability (of the flow) | Very volatile, active dev | Unstable | Moderate, changes every sprint | Stable, minor changes | Unchanged for months |
| Effort (to automate) | Trivial (minutes) | Low (hours) | Moderate (1-2 days) | High (several days) | Very high (week+) |
| Dependencies | None / self-contained | 1-2 simple | 3-4 | 5+ | Complex externals |

Effort and Dependencies are divisors, so a higher score is worse.

### ROI decision thresholds (strict)

| Score | Decision | Action |
|-------|----------|--------|
| > 5.0 | Automate | Excellent ROI; include in regression |
| 3.0 - 5.0 | Automate with caution | Evaluate if a simpler alternative exists |
| 1.5 - 3.0 | Case by case | Prior bug? Critical flow? If no, defer |
| 0.5 - 1.5 | Probably defer | Include only if prior bug, and only as **Manual** — not as Candidate; otherwise Defer |
| < 0.5 | Defer | Not worth the maintenance cost |

The thresholds are strict on purpose. Every test has a maintenance cost, most bugs do not recur after the first fix, and a few well-chosen tests beat many low-value ones.

The `0.5-1.5` prior-bug rescue never promotes a TC to Candidate: that rescue is reserved for `1.5-3.0` (SKILL.md Phase 2, "Three outcomes"). A `0.5-1.5` scenario with a prior bug is documented as a Manual TC in the manual regression suite; without a prior bug it is Deferred.

### Component value bonus (reusability)

```
Component Value = Base ROI x (1 + 0.2 x N)
```

where `N` = number of E2E flows that reuse the TC. A moderate-ROI atomic like `authenticateSuccessfully` can cross out of the defer bands purely through reuse (base ROI 2.0, reused in 3+ flows: `2.0 x 1.6 = 3.2` -> Automate with caution).

`N` is a qualitative heuristic, not a measurement, and nothing in this repo tracks it. The formula above illustrates the shape of the bonus; it is not arithmetic you can look up. Three rules:

1. Estimate `N` qualitatively from the ATP and the feature map (how many documented flows plausibly pass through this step), never from a grep.
2. Cap the bonus at `N = 3` (max multiplier `x1.6`), so an estimate you cannot verify cannot triple a score.
3. Record the estimate in the ROI comment alongside the five factors, for example `Reuse: N~3 (estimated from ATP: login, checkout, profile-edit). Bonus x1.6.` An unrecorded bonus cannot be audited.

### The ROI comment and its signature

Every Candidate and Manual TC carries one ROI comment, written when its verdict transition fires. The last line is the person's signature, copied from their answer. The agent never writes it on its own behalf.

```
ROI: F4 x I5 x S4 / (E2 x D2) / 10 = 2.0 (+ prior bug #7044) -> Candidate
Band: 1.5-3.0 | In-band: yes
Reuse: N~2 (estimated from ATP: checkout, refund). Bonus x1.4.
Verdict signed: <person>, <where>, <YYYY-MM-DD>
```

`Band` names the row of the "ROI decision thresholds (strict)" table the score falls in, and `In-band?` is `yes` when the verdict matches what that band and its rule (prior bug, critical flow) allow, `no` when it does not — a Candidate verdict on a `0.5-1.5` score is always `no`, since that band's rescue only reaches Manual. A batch sign-off (§"The sign-only pass") rejects any verdict carrying `In-band: no` back to Prioritize instead of signing it.

`<where>` names something a reader can check, not a bare channel name:

| The person answered through | `<where>` is |
|---|---|
| a work item comment of their own | that comment's id or URL |
| the `mkd` decision deck | the path of the saved Result JSON or of the decision record (`.session/decisions/<topic>-<date>.json`, `agentic-qa-core/references/decision-protocol.md`) |
| the question tool | the path of the decision record the answer was saved to |

How the signature is collected follows `AGENTS.md` §2: a batch of verdicts to react to point by point goes in the `mkd` decision deck, a single verdict through the question tool. Only an attended session writes the line. A subagent, a fleet worker or a routine lists the verdicts as pending in its report, and the session talking to the person collects them.

`/test-automation`'s TC source gate reads this line from the Test Case's comments (`[ISSUE_TRACKER_TOOL]` action `list_comments`) and counts it only when the comment's created and modified timestamps both predate the automation run, so a signature cannot be written and used inside the same run.

#### The sign-only pass

This pass is for a Candidate (or Manual) TC whose verdict is recorded but unsigned, typically one created before the signature rule. It runs in mode `document`, in an attended session, and re-scores nothing:

1. Show the person each TC with its recorded ROI comment (factors, score, verdict), as a batch in the `mkd` deck or one by one through the question tool.
2. For each verdict the person confirms, add a new comment on the TC: the recorded `ROI:` line copied unchanged, then `Verdict signed:` with a checkable `<where>`. Leave the old comment unedited, since an edit moves its `updated` timestamp and hides what was recorded.
3. A verdict the person changes is not a sign-only case: run Prioritize for that TC.
4. Read each comment back through `[ISSUE_TRACKER_TOOL]` action `list_comments` (Critical Rule #16).

The gate reads the latest comment that carries `Verdict signed:`.

### Phase 0 filter (applied before ROI)

For every candidate, answer three questions:

1. Does it protect against future regressions? If it was a one-time validation (typo, pluralization, rarely-touched code), defer.
2. Are there prior bugs? If yes, prioritize even at moderate ROI.
3. Is it app-level or feature-level? XSS, a11y, performance and responsive are app-level suites, not per-feature TCs.

Phase 0 fails -> Deferred. Phase 0 passes -> apply ROI.

### Risk matrix (sanity cross-check)

|                       | High probability | Medium | Low |
|-----------------------|------------------|--------|-----|
| High impact | P1 Critical | P2 High | P3 Medium |
| Medium impact | P2 High | P3 Medium | P4 Low |
| Low impact | P3 Medium | P4 Low | P5 Optional |

| Priority | Meaning | Automation urgency | CI/CD behavior |
|----------|---------|---------------------|----------------|
| P1 Critical | System unusable if this fails | Automate immediately | Runs on every commit (smoke) |
| P2 High | Major feature broken | Automate this sprint | Runs on PR merge |
| P3 Medium | Feature degraded, workaround exists | When capacity allows | Runs nightly or pre-release |
| P4 Low | Minor inconvenience | Evaluate ROI first | Runs weekly / on-demand |
| P5 Optional | Nice-to-have | Keep manual unless trivial | Manual regression only |

### Marking a Candidate in the TMS

```
[ISSUE_TRACKER_TOOL] update action=update id={TC_ID}
  fields: the automation status = Planned
          the tag or label field = <existing tags>; automation-candidate
[ISSUE_TRACKER_TOOL] comment write action=add workItemId={TC_ID} format=Markdown
  text: "ROI assessment: Frequency=4, Impact=5, Stability=4, Effort=2, Dependencies=1. ROI=4.0. Prior bug: #7044. High-frequency critical path, low effort to automate."
```

Read the Test Case back afterwards and check the field and the tag landed (Critical Rule #16).

---

## 10. TC identity: one TC, multiple assertions

A TC is defined by Precondition + Action. All expected results from the same (precondition, action) pair belong to the same TC.

```
Same TC (multiple assertions):
  Precondition: valid credentials + active account
  Action:       submit login
  Expected:     - redirect to dashboard
                - auth token in response
                - user profile accessible via /auth/me
                - session cookie set
                - welcome message shows user's name

Different TCs (preconditions differ):
  TC-A: Precondition = valid credentials      -> Action = submit login -> Expected = success
  TC-B: Precondition = locked account         -> Action = submit login -> Expected = 423 error
  TC-C: Precondition = invalid credentials    -> Action = submit login -> Expected = 401 error
```

Splitting one (precondition, action) pair into five "check panel A", "check panel B" ... TCs is the canonical anti-pattern.

### Equivalence Partitioning

Inputs producing the same output -> one parameterized TC (Scenario Outline + Examples).
Inputs producing different outputs -> separate TCs.

Example: all invalid credentials (wrong email, wrong password, empty fields) producing 401 -> one parameterized TC `loginWithInvalidCredentials`. Locked account producing 423 -> separate TC.

### Boundary Value Analysis (required wherever a range or limit exists)

Test at the edges of equivalence classes: `min-1 · min · min+1` and `max-1 · max · max+1`, plus zero, empty, null and overflow. 7 chars (just below an 8-min) and 65 chars (just above a 64-max) are interesting; 30 chars in the middle of the valid range is not. EP without BVA misses off-by-one defects, so when an AC names a numeric range, string length, collection size, date window, quota or pagination limit, boundary TCs are mandatory.

### State-Transition (required for stateful entities)

When an entity has a status or lifecycle (draft → submitted → approved; cart → paid → shipped; active → locked → closed), derive one TC per valid transition and one per invalid transition (a trigger fired in a state that should reject it, for example "approve an already-closed item → rejected"). Defects concentrate in the invalid transitions, so testing only the target state is not enough.

### Decision Tables (required when 2+ conditions interact)

When the outcome depends on a combination of conditions (role × feature-flag × account-status), build a decision table: enumerate the condition combinations, collapse impossible or equivalent columns, and derive one TC per surviving rule. Cover the combinations the AC leaves unmentioned too.

### Pairwise / combinatorial (required when 3+ combinable factors)

When 3+ independent factors each have multiple values (browser × locale × plan × payment-method), the full grid explodes. Use all-pairs selection, covering every pair of factor-values at least once, and log that pairwise was applied so the reduction is visible instead of a silent cap.

> Full canon + worked example: `agentic-qa-core/references/test-design-doctrine.md`. The techniques decide the TC set; ROI (SKILL.md Phase 2) then decides which TCs are Candidate, Manual or Deferred.

---


---

## 11. Traceability links

### Every TC must have

| Link | Type | When |
|------|------|------|
| User Story | `tests` (TC to Story), written with the coverage edge at create | Always. This is the coverage edge. |
| ATS suite | Membership (`[TMS_TOOL] membership write` action `add_test_cases`) | Always. The ATS holds all the Story's TCs |
| Acceptance Criterion | Reference in the Description and in the ATP's AC-to-TC matrix | Always |
| Bug (if blocked) | `related` link plus a `blocked by #id` line in the result comment | When a bug prevents execution |

The ATP and the ATR are comments on the Story and hold the AC-to-TC matrix and the results summary; they need no link from the TC.

### Test repository

The permanent test repository is the project's Test Plan (the project's plan or container) with one ATS suite per Story and one RTP suite for the promoted regression set. Resolve the plan before creating a TC:

```
[TMS_TOOL] action=list_plans project={the project}
[TMS_TOOL] action=list_suites project=... planId={plan id}
```

If no plan exists, ask the user before creating one (`[TMS_TOOL] plan write` action `create`). A supervised worker leaves the creation to its conductor, and a routine with nobody present creates it only when the delegating brief covers it, otherwise reports the missing plan and stops (`../../agentic-qa-core/references/decision-protocol.md`).

Typical structure:

```
TEST PLAN: <project> Test Plan
  |-- ATS: 12345: Apply discount at checkout     (all TCs of that Story)
  |-- ATS: 12350: Pay with credit card
  +-- RTP: <project>: Regression Test Plan       (promoted regression-worthy TCs only)
```

---

## 12. CI/CD result rules

Automated results become native Test Runs only through the CI pipeline, and only from CI, so local runs do not pollute the Test Plan:

```
1. EXECUTE — Playwright runs tests with @atc decorators
2. REPORT  — JUnit XML plus reports/atc_results.json
3. PUBLISH — the pipeline publishes the JUnit file (native Test Run; the MCP cannot create one)
4. RECORD  — test:sync writes a structured result comment (+ optional evidence) on each Test Case work item, through the MCP
5. NOTIFY  — the team sees the Test Run in the tracker and the comment on the Test Case
```

### Rules

1. Record results only from CI, never from local runs.
2. Record on main or staging only, because feature branch results are ephemeral.
3. Include build context: every result comment carries build id or link, environment and date.
4. A recording failure must not break the CI pipeline.
5. Say honestly what was written: a comment is not a Test Run.

### Pseudocode

```
[TMS_TOOL] build-results read project=... buildid={CI build id}     # read the native Test Run summary (read only)

[ISSUE_TRACKER_TOOL] comment write action=add workItemId={TC_ID} format=Markdown      # the result record per Test Case
  text: "## Test Result: PASSED
         - Environment: staging
         - Run: <CI build link>
         - Date: <YYYY-MM-DD>"
```

---

## 13. Best practices

### Do

- Create TCs after the feature is stable and validated.
- Add every TC to its Story's ATS, give it the `tests` link and the AC reference.
- Use Gherkin for automatable TCs and Traditional (steps) for manual ones.
- Evaluate ROI before marking candidates.
- Keep the Test Plan as the single source of truth for the regression set.
- Move stages sequentially, following the lifecycle.
- Include test data and variables in the Description.
- Review TCs periodically and deprecate obsolete ones.
- Treat TCs as reusable components (atomic TCs compose into E2E flows).

### Don't

Each item below breaks a rule stated earlier in this file:

- Create TCs before exploring the feature, without a suite, or without the `tests` link to a requirement.
- Skip lifecycle stages (for example Draft directly to Automated).
- Automate without evaluating ROI first.
- Duplicate TCs for the same scenario (same precondition + action = same TC).
- Leave state stale after automating (update the TC when the PR merges).
- Use generic summaries like `"Login test"` instead of the naming convention.
- Record local test runs on the Test Cases.

---

## 14. Reference implementation: the tracker Test Plans

| Convention | the tracker implementation |
|------------|-----------------------------|
| TC id | Work item id (integer) |
| TC type | `Test Case` work item |
| Lifecycle | `the lifecycle state` + `the automation status` + tags |
| Test repository | The Test Plan the project's plan or container and its suites |
| Execution results | CI JUnit publish (native Test Run) + structured comment on the Test Case |
| Tooling | the selected provider's tool, resolved through `[ISSUE_TRACKER_TOOL]` and `[TMS_TOOL]` (`../../agentic-qa-core/references/<provider>/integration.md` §3) |

Other TMS tools apply the same naming, tagging, lifecycle and ROI conventions; only the underlying object types differ.
