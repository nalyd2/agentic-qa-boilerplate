# Jira field mapping and Test authoring

> Purpose: how this skill writes a Test on Jira — the field mapping per modality, the create and promote calls as pseudocode over the resolution tags, and where the full Description template lives. Read it when creating or promoting a TC on a Jira-side project (`issue_tracker: jira`, or `TMS_PROVIDER: jira | xray`). The provider-neutral rules (identity, naming, ROI, verdicts) are in `../../SKILL.md`; the artifact model is `test-management.md`; the field vocabulary is `../../../agentic-qa-core/references/jira/field-mapping.md`.
> Companion references: `test-management.md` (entities, modalities, linking order), `../../../agentic-qa-core/references/jira/integration.md` (slug resolution, reads, writes), `../tms-conventions.md` (§5 lifecycle, §9 ROI).

---

## 1. One model, two modalities

Jira holds the Test as an issue; the modality decides what carries steps, runs and the coverage panel.

| TC concept | `jira-native` | `jira-xray` |
|---|---|---|
| Test issue | the `Test` work type | the `Test` work type, registered in Xray by creating it through `[TMS_TOOL]` |
| Steps | a table inside the Description | the Xray steps field, added after create |
| Gherkin | a fenced block in the Description | the Xray Gherkin field |
| Test type | no native concept; inferred from the Description format | `Manual` / `Cucumber` / `Generic`, fixed at creation |
| Coverage | the ATS issue link, or the Story link when no ATS exists | the ATS issue link plus the Xray-internal membership |

A Test created through the issue tracker alone does not register in Xray's internal index: under `jira-xray` every Test is created through `[TMS_TOOL]`.

## 2. Creating a Test (per modality)

`[ISSUE_TRACKER_TOOL]` is `/acli`; `[TMS_TOOL]` is `/acli` under `jira-native` and `/xray-cli` under `jira-xray`. The literal syntax belongs to those skills.

```
[TMS_TOOL]  create Test                      # jira-xray: type Cucumber or Generic, gherkin/definition, labels, components
   or
[ISSUE_TRACKER_TOOL] create issue            # jira-native: type Test, summary, priority, labels, components, epic link
      summary:   {US_ID}: TC#: should <expected outcome> [<connector> <condition>] [given <precondition>]
      priority:  {Critical|High|Medium|Low}
      labels:    [regression, {scope}, {automation-candidate|manual-only}]
      components:[{module}]                  # mandatory: the product-area axis
      epic:      {QA Test Repository epic}   # the QA bucket, never a product epic

[ISSUE_TRACKER_TOOL] update issue            # the full Description template (§3) — required in both modalities
[TMS_TOOL]  add step                          # jira-xray Manual only: one call per step; steps passed on create are dropped

# Set-first membership: the ATS issue link in both modalities, plus the Xray-internal membership under jira-xray
[ISSUE_TRACKER_TOOL] link Test -> ATS         # coverage slug; the ATS's own link to the Story is what covers it
[TMS_TOOL]  add to Test Set                   # jira-xray only

[ISSUE_TRACKER_TOOL] transition               # start design -> READY (names resolved by slug)
```

`components` must be set at create time: the CLI edit path cannot write them and reports success while leaving them unchanged.

## 3. The Description template

The Description carries the whole TC in both modalities, because the Xray steps field is minimal. The template is the same one the neutral doctrine defines (Related Story, Priority / ROI, Prior bugs covered, Test Design with Preconditions / Action / Expected Results / Gherkin, Variables, Implementation Code, Architecture, Available Test IDs, Refinement Notes); the literal skeleton is `test-management.md` §7 (a sibling in this folder).

Format it for a Jira rich-text field: a table for the step-to-expected grid, nested lists for multi-level preconditions, a panel for a critical assumption. Read `../../../agentic-qa-core/references/jira/publishing-gotchas.md` before the first write: the field takes ADF, and two converter/API edges fail silently until an HTTP 400.

## 4. Fields this skill writes

| Purpose | Field | Notes |
|---|---|---|
| Title | `summary` | The canonical `{US_ID}: TC#: should ...` form; 255-character cap |
| Body | `description` (ADF) | §3 template |
| Lifecycle | the Test's workflow status | Resolve the transition by slug (`../tms-conventions.md` §5) |
| Result | the `Test Run` inside an Execution (Xray); the `Test Status` field (`jira-native`) | Two axes, never mixed |
| Priority | `priority` | Native field, never a label |
| Scope and intent | `labels` | `regression`, `smoke`, `e2e`, `integration`, `automation-candidate`, `manual-only`, `regression-candidate` |
| Product area | `components` | Mandatory, at create |
| QA bucket | Epic Link | `QA Test Repository` for a Test |

Concrete slugs (`{{jira.<slug>}}`, `{{jira.status.<work_type>.<slug>}}`) resolve through `.agents/jira-fields.json` and `.agents/jira-workflows.json`; the full table is `../../../agentic-qa-core/references/jira/field-mapping.md` §1-§4.

## 5. Promotion into the RTP

```
[ISSUE_TRACKER_TOOL] update issue   # 1. re-derive the canonical summary and verify it FIRST
[ISSUE_TRACKER_TOOL] update issue   # 2. label regression-candidate
[TMS_TOOL]  add to Test Plan        # 3. add the Test to the RTP (Xray); jira-native uses the plan issue's test list
```

Order matters: a wrongly titled Test must never reach the RTP or carry the candidate label. The rule and its why are `../../SKILL.md` §"Title on promotion".

## 6. Operations map (promote and enrich)

| Operation | Tool |
|---|---|
| Re-derive and rewrite the title | `[ISSUE_TRACKER_TOOL]` (the summary is an issue field; no TMS call updates it) |
| Apply `regression-candidate` and the verdict labels | `[ISSUE_TRACKER_TOOL]` (labels are an issue field) |
| Add the Test to the feature `TS:` set or to the RTP | `[TMS_TOOL]` |
| Enrich manual steps | `[TMS_TOOL]` |
| Enrich the Gherkin / definition / test type | `[TMS_TOOL]` |
| Record the ROI comment | `[ISSUE_TRACKER_TOOL]` |

Every operation resolves through one of the two tags: the title and the labels through the issue tracker, membership and content enrichment through the TMS. Under `jira-xray` the order is title first, then membership and labels.

## 7. Local cache

After creation, `bun run jira:sync-issues get <STORY_KEY>` materializes each linked Test into the Story's `.context/PBI/` folder as a read-only `[SYNC]` mirror. This skill creates and links the Test, then reads the materialized file; it never hand-writes one. Everything the cache must show has to land in the Test issue itself.
