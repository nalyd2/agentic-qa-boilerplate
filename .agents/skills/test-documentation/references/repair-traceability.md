# Traceability fix

Repairs broken TMS traceability between User Story, ATS suite and Test Cases by rebuilding the canonical coverage edges in the tracker.

**Input:** $ARGUMENTS
(Story work item id to fix, e.g. `12345`.)

---

## When to use

- Story shows no coverage in its Test view despite having TCs
- Story has no ATS suite, or the ATS is missing some of its TCs
- TCs exist for the Story with no `tests` link to it, or the link points the wrong way
- The ATP / ATR comments are missing from the Story
- TC names do not follow the `{US_ID}: TC#: should ...` convention
- Traceability audit shows broken or missing links

## Traceability model

Coverage is the direct edge. Each TC must resolve to its Story by the `tests` link and be a member of the Story's ATS suite.

```
① TC --tests--> Story                  (coverage edge, mandatory)
② TC ∈ ATS suite                       (membership, mandatory; organises execution, covers nothing)
③ no ① edge                            (ORPHAN -> repair by writing the edge)
```

Two layers, kept apart (`../../agentic-qa-core/references/traceability-linking.md` §3 and §9):

- Work item links. The `tests` link (reverse relation `Microsoft.VSTS.Common.TestedBy-Reverse` on the Test Case, forward `TestedBy-Forward` on the Story) carries coverage. A coverage Tech Story (`../../agentic-qa-core/references/discovery-driven-doctrine.md` §3) is a coverable: a TC reaching it is not an orphan. The ATP and ATR are comments on the Story, so there is no link to repair for them.
- Suite membership. `TC ∈ ATS` is `[TMS_TOOL] membership write` action `add_test_cases`, not a link. A TC in the ATS with no `tests` edge is uncovered; a TC with the edge outside the ATS is covered but not run with its siblings.

## Naming conventions

| Artifact | Format |
|----------|--------|
| ATS | `ATS: {US_ID}: {story title}` |
| ATP | comment header `## Acceptance Test Plan (ATP)` |
| ATR | comment header `## Acceptance Test Results (ATR)` |
| TC | `{US_ID}: TC#: should ...` |

Title grammar canon: `sprint-testing/references/acceptance-test-planning.md`.

---

## Workflow

### Step 1: Fetch the Story and its current artifacts

```
[ISSUE_TRACKER_TOOL] action=get id={from $ARGUMENTS} expand=relations
[ISSUE_TRACKER_TOOL] action=list_comments id={from $ARGUMENTS}
```

Extract the Story's title, its tested-by relations (the TCs it knows) and whether the ATP / ATR comments exist.

```
[TMS_TOOL] action=list_suites planId={plan id}        # find ATS: {US_ID}: ...
[TMS_TOOL] action=list_cases planId={plan id} suiteId={ATS suite id}
```

List every TC in the ATS. For each TC id (from the Story's relations and from the suite), read it back with `[ISSUE_TRACKER_TOOL] action=get_batch ids=[...] expand=relations` and note its `tests` relation.

### Step 2: Audit

Classify every TC:

| # | Check | Expected |
|---|-------|----------|
| ① | The ATS exists, named `ATS: {US_ID}: {story title}` | Yes |
| ① | Every TC has a `tests` relation pointing at the Story | Yes |
| ② | Every TC of the Story is a member of the ATS | Yes |
| — | The Story's tested-by list equals the ATS membership | Yes |
| ③ | A TC with no path to the Story | ORPHAN, repair required |
| — | The ATP and ATR comments exist on the Story | Yes |
| — | Names match conventions (table above) | Yes |

Report every issue found before changing anything.

### Step 3: Present the fix plan

List each issue and the proposed fix, then wait for the person's confirmation before changing any TMS artifact. Without a person (supervised worker, routine), follow `agentic-qa-core/references/decision-protocol.md`: the launcher holds the gate, or a delegating brief that covers the repair approves it. With neither, stop here and report the audit and the plan, because the fixes write to the tracker.

Common fixes:

| Issue | Fix |
|-------|-----|
| No ATS for the Story | `[TMS_TOOL] membership write` action `create` (`name: ATS: {US_ID}: {story title}`), then `add_test_cases` with all the Story's TCs |
| TC not a member of the ATS | `[TMS_TOOL] membership write` action `add_test_cases` |
| TC has no `tests` edge | `[ISSUE_TRACKER_TOOL] link write` action `link`, `id` = the TC, `type` = `tests`, target the Story |
| Edge points the wrong way | Four steps: read the relation, `unlink` it, `link` it the right way round, read back (`traceability-linking.md` §4) |
| Story's tested-by list and ATS disagree | Add the missing side: a suite member with no edge gets the edge; a related TC missing from the suite gets `add_test_cases` |
| ATP / ATR comment missing | Add it with a `[ISSUE_TRACKER_TOOL]` comment write (`format: Markdown`) from the session or the sprint artifacts, never invented |
| Name does not follow convention | `[ISSUE_TRACKER_TOOL] update` action `update` on `System.Title` |

### Step 4: Apply the fixes

One fix per call, read back after each (Critical Rule #16):

```
[ISSUE_TRACKER_TOOL] link write action=link project=... id={tc-id} type=tests ... target={story id}
[ISSUE_TRACKER_TOOL] action=get id={tc-id} expand=relations
```

### Step 5: Verify

Re-run the audit from Step 2 and read the result back from the tracker. Done when every TC resolves at ① and ②, the Story's tested-by list equals the ATS membership, and the ATP / ATR comments exist.

### Step 6: Report

```markdown
## Traceability Fixed: #{STORY-ID}

### Issues Found
- {issue 1}
- {issue 2}

### Fixes Applied
- {fix 1}
- {fix 2}

### Current State
| Artifact | ID | Name | Edge / membership OK |
|----------|----|------|----------------------|
| ATS | {suite id} | ATS: {US_ID}: {story title} | holds N TCs |
| TC | {id} | {US_ID}: TC1: should ... | ① tests Story, ② member of ATS |
```

## Rules

- Audit before fixing, because what looks broken is often not.
- Get the fix plan confirmed (Step 3) before modifying any TMS artifact.
- Repair toward the direct `tests` edge plus ATS membership; never replace coverage with suite membership alone.
- Use the `tests` / `tested by` link types as the tool lists them; do not invent a type.
- Verify all links and membership after applying fixes.
- Tool references (`[TMS_TOOL]`, `[ISSUE_TRACKER_TOOL]`) resolve through `../../agentic-qa-core/references/integration.md`.
