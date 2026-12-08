# Defect-Management Doctrine: classifying, reporting, and owning quality issues

> Shared doctrine, cited by `sprint-testing`, `test-documentation`, `test-automation` and `regression-testing`. It decides how a quality issue is classified (Bug, Defect or Improvement), which fields a report carries, who owns it (the QA owner) and which QA process epic it hangs from. Whenever a skill files a quality report or picks up a work item to test, this file is the authority. Cite it from a skill instead of copying it.

A quality issue can surface mid-sprint, mid-regression, mid-automation or mid-documentation, and the rules below are the same wherever it is filed. How to write the report body (templates, repro steps, evidence capture) lives in each skill's own references.

**This file is provider-neutral.** It says which concept every quality issue carries and why. The concrete field, the product-area axis and the write calls of the selected provider are `references/<provider>/field-mapping.md` and `references/<provider>/integration.md` §6; this file names a concept where that provider names a field.

---

## Part 1: Issue-type classification (Bug vs Defect vs Improvement)

Pick the type before filing. All three are the project's quality-issue work type, distinguished by a classification tag or the type itself (`defect`, `improvement`; a Bug carries none). They share one lifecycle but mean different things, and a wrong type corrupts the metrics built on them (defect-escape rate, pre-release containment, enhancement backlog).

### The decision rule (binding)

```
Q1. Does the behavior violate an acceptance criterion, explicit OR implied
    (a reasonable-quality expectation a correct system must meet)?
Q2. Is the affected feature ALREADY live in a superior environment
    (production / anything above Staging, visible to the end user)?
```

| Q1: violates an AC? | Q2: feature live above Staging? | Type |
|---|---|---|
| Yes | Yes, an end user can hit it | **Bug** |
| Yes | No, Staging or below, still pre-release | **Defect** |
| No, works as designed; no AC required it; it is an enhancement | n/a | **Improvement** |

### What decides Bug vs Defect

> Classification follows the **lifecycle stage of the FEATURE**, not the
> environment where you happened to find the problem.

A failure reproduced on `localhost` or in `qa` in a feature only just merged to lower environments is a Defect of a recently implemented story, wherever you observed it. A failure in a feature already live in production is a Bug even if you first saw it in Staging.

- A Bug escaped the sprint quality gate: every released feature is presumed to have passed it.
- A Defect is found before the feature crosses Staging. It is the normal output of sprint testing, contained and not escaped.
- An Improvement is not a broken criterion. The system behaves as designed, but a test beyond the AC (`test-design-doctrine.md`, Principle 2: ACs are the floor, not the ceiling) reveals a desirable change, or the AC was never specified correctly. It can be functional or non-functional. It is proposed work, handled like a story but carrying the defect-report schema.

### Cross-story exploration

You are testing Story A and trip over a failure that belongs to Story B. Check B's lifecycle stage. If B is in the same sprint or still pre-release, file a Defect against B and link B as the source. If B's feature is already in production, file a Bug.

### The Improvement bridge

When a test beyond the AC exposes a gap because the AC was under-specified or absent, the right artifact is an Improvement: the system did not violate a criterion that was ever defined. The usual signature is a root cause of `requirement_error` or `working_as_designed`. The Improvement proposes the missing behavior and, where useful, that the source Story's AC set be extended. Widening the Story's ACs quietly after the fact loses the proposal, so file the Improvement and let it be tracked.

### Reclassification safety net

Something filed as Bug or Defect that turns out to be an enhancement is re-tagged `improvement` (read the tags, merge, write back) or re-filed as an Improvement. A genuine working-as-designed report closes to the process's done or rejected state, chosen through the unmapped-state protocol (`artifact-lifecycle.md` §4), with a comment saying why. These moves are a fallback; classify correctly up front.

---

## Part 2: QA owner (the quality owner of the issue)

The QA owner records which QA followed an issue and answers for it. The tracker has no dedicated field for it, so two things carry it: the assignee of the `[QA] Shift-Left Review` task of a Story (set in Shift-Left, kept for the Story's life), and the assignee of every Bug the QA files. It differs from the creator, because the person who raised an issue is often not the one who retests it. It also differs from the Story's own assignee, which follows the dev model: it names the current holder and moves to the QA when the Story reaches ready for QA. The QA task's assignee survives every later reassignment of the Story.

### Scope

It is recorded for every Story, tech story and tech debt QA takes (on its QA task) and on every Bug, Defect and Improvement QA files. Test Cases carry their own assignee set at create (`artifact-lifecycle.md` §2) and live in the project's case container (Part 4).

### When to set it (binding)

- During Shift-Left, the first QA pickup of a Story (the refinement pass) sets the QA task's assignee to that QA. It stays for the Story's whole life, and the dev reads it to know whom to assign when the Story is deployed (ready for QA).
- On first pickup to test, only if still empty: a Story (or tech story, tech debt) that reached testing without a Shift-Left pass gets a QA task assigned to the QA taking it, at `start_testing`.
- On filing any Bug, Defect or Improvement, set the assignee to the QA who files (the same authenticated identity creating the report).

### Who is "the QA" (binding)

> The QA owner is the **authenticated user of the MCP session** doing the work:
> you assign *yourself*. There is no identity variable to configure. It is whoever's
> account the selected tracker integration is signed in as, exactly as that account
> becomes the creator of anything it creates. The provider reference names the call that
> resolves the identity when a write needs it (`references/<provider>/integration.md` §2).

### Never-overwrite (binding)

If the QA owner is already set to another person, leave it. Each issue has its own QA owner, and overwriting it destroys accountability and metrics.

- Replace an existing QA owner only when the user explicitly instructs it with a reason (for example, the assigned QA cannot run the test and hands the issue over). Record the handover rationale.
- Mechanically this is read-before-write (Part 6): read the current value, and write only if it is empty or on an explicit, justified override.

### The Story's assignee follows the dev model (binding)

When a Story reaches ready for QA, the dev moves the assignee field to the QA. Moments that put the QA in the assignee field (`start_testing`, `qa_sign_off`) are therefore expected, and the harness does not restore a previous owner after them.

1. The assignee changing is no reason to overwrite the QA owner. The QA task answers "who followed this Story", the Story field answers "who holds it now".
2. A Story in testing whose assignee is still someone else is not fixed silently. Note it in the report and ask before reassigning.
3. A mismatch is never solved by leaving the QA owner empty.

---

## Part 3: Area path (the affected product area)

The **product area** is the field (or component axis) of the selected provider that names the product area, and it is the grouping axis for quality metrics, saved queries and dashboards. Its concrete name on each provider is `references/<provider>/field-mapping.md` §3-§4. It is mandatory on every Bug, Defect and Improvement and on every Test Case.

- **Convention (binding): one area path node is one functional module of the application.** Area paths mirror the app's real surface (routes, features, bounded areas of the source: `/checkout/cart` becomes `Shop\Cart`, `/auth/login` becomes `Shop\Login`), not the planning taxonomy. They are deliberately finer than product Epics: an Epic is a unit of work, an area path is a unit of the running system, and a filter is only as useful as it is discriminating. Set the area path to the area the issue or test touches. A quality item inherits the area path of the Story it came from unless the failing module is a different one.
- **An area path may be declared ahead of the code.** A feature under refinement has Stories, ACs and often Test Cases before it has a route, and all of them need somewhere to hang. Declare the node when the module becomes a known part of the product, and treat the source as evidence of what exists, not as the gate.
- **Area values must pre-exist.** The tracker rejects an area the project does not define, and the integration exposes no call to create one: areas (paths or components) are administered in the project settings. Populating them is an admin task. The AI may propose the module map; a human approves it and creates the nodes. When a needed node is missing, report it and use the closest existing parent; never invent a path string.
- **The module map comes from two inputs:** the app's source (what exists) and the backlog's Epics and Stories (what is coming). Source alone drops every planned module, and that shows up later as an issue nobody can classify.
- **Prefix nodes with the product name when the product's domain vocabulary overlaps QA's** (a conditional recommendation, not a blanket rule). A test-management product has features named Tests, Runs and Bugs, so a node called `Tests` is ambiguous between the product feature and the QA artifacts about it. `Bunkai Tests` and `Bunkai Runs` remove the doubt. An e-commerce site has no such overlap, and there the prefix is noise. When the AI detects the overlap while proposing a plan, it raises it with the user and does not apply the prefix silently.
- **One area value per item** where the provider allows exactly one. When an issue genuinely spans areas, set the most-affected module and name the others in the description and as tags; where the provider carries a list of components, keep it to the module the issue really touches.
- The area path answers "what part of the product broke". That is a different axis from `parent` ("which QA bucket tracks it", Part 4), so keep them apart.

---

## Part 4: QA process epics & the three-axis model

Bugs, Defects and Improvements are QA process artifacts, not product backlog. Parenting them to a product or development Epic pollutes story-level roadmap and burndown metrics. They hang from a dedicated QA process epic instead, and the other two axes carry their product area and source.

### The three axes

```
parent              ->  QA PROCESS EPIC      ("which QA bucket tracks this")
work item link      ->  SOURCE story/feature ("what this came from", traceability)
area path           ->  PRODUCT module       ("what part of the product it affects")
```

- `parent` is the QA process epic (below), never a product or dev epic.
- The link points to the originating Story or feature: `related` for a defect found against a Story, `predecessor` when it blocks the Story, `tests` for a Test Case covering a Story (`traceability-linking.md` §2-§3). The Test Case's coverage link to the Story is the coverage-bearing edge; the ATP and ATR artifacts are administrative. Traceability lives here, not in the parent.
- The area axis is the affected product area (Part 3).

### The QA process epics

| Epic | Holds | Project-configured name |
|---|---|---|
| **Master Test Plan epic** | the Master Test Plan (its description) and the STP / STR / RTR comments | `qa.qa_epics.master_test_plan_epic.name`, "QA Master Test Plan" |
| **Defect epic** | every **Bug / Defect / Improvement** | `qa.qa_epics.defect_epic.name`, "QA Defect Management" |

- The Master Test Plan epic is the home of the plan-level artifacts (`planning-ladder.md` §1.1). Its description carries the Master Test Plan itself as the source of truth, read through the provider (`references/<provider>/integration.md` §5), plus a pointer to the official QA team repository. It is linked (`related`) to the Defect epic.
- Test Cases need no epic bucket: they live in the project's case container, grouped by container. The per-Story ATS is mandatory, one per Story even for a single Test Case, and its member Test Cases inherit the Story's product area. Only the optional feature-level `TS: {EPIC|module}: Validate {feature}` container is exempt from a single-Story scope, since it may cross modules (smoke, regression, feature grouping).
- Epic identity (name and id) is configured per project in `.agents/project.yaml` under `qa.qa_epics:`. Skill content never hardcodes it. Resolve by the configured name; the resolver finds or creates the epic and caches the id.

#### Every QA process epic carries the `QA-Artifact` tag (binding)

Apply it at creation time, on every QA process epic. It tells tooling and readers that the item is a QA bucket and not a product module, and it keeps these Epics out of product roadmap queries. The `QA ` name prefix is a weaker signal because it misfires on a product Epic legitimately named "QA Tooling"; a saved query excludes process epics by tag or label, not by prefix.

The creation call, with the provider's own field names, is `references/<provider>/field-mapping.md`.

Adding the tag to an existing Epic is a one-field edit (read the tags, merge, write back).

### Find-or-create (binding setup behavior)

Before filing a Bug, Defect or Improvement, resolve the relevant process epic by its configured name:

1. **Exists:** parent the new issue to it and cache its id into `.agents/project.yaml` `qa.qa_epics.<epic>` when that value is still `null` or stale. Discovery without cache-back is the measured failure (ADR-0006): every Epic existed in the tracker while every cached id was `null`, so each session re-discovered them or read the `null` as "absent" and proposed duplicates. Leaving the value `null` after a successful lookup is a defect.
2. **Absent:** create it once as the project's QA process epic, write the project's defect-management strategy summary into the epic description, record its id into `.agents/project.yaml` `qa.qa_epics.<epic>`, then parent. This is a one-time bootstrap, not a per-issue action.

> The QA process epics are excluded from product-module reporting: they are
> process buckets, never an area path of the product (Part 3).

---

## Part 5: Mandatory field matrix

A rich report is not optional polish. These fields are the defect-management metrics (saved queries, dashboards, escape and containment rates), and a report that skips them is incomplete. This table is the per-work-type obligation and the only place it is stated. Field reference names differ per provider and per process template: confirm each against the live type before the first write, and read `references/<provider>/field-mapping.md` for the concrete name of every row below. A field the type lacks follows the fallback below and stays required here.

| Field | Concept | Required | Source |
|---|---|---|---|
| Title | the issue title | ✅ | `<EPIC>: <AREA>: <what failed>` |
| Steps to repro | the repro-steps field, or a description section | ✅ | authored (a rich-text field: `references/<provider>/publishing-gotchas.md` Gotcha 1) |
| Actual result | section of the repro steps, or its own field | ✅ | observed |
| Expected result | section of the repro steps, or its own field | ✅ | per AC / correct behavior |
| Severity | the severity field | ✅ | impact-based (Part 5.1) |
| Priority | the priority field | ✅ | auto-derived from Severity (Part 5.1) |
| Product area | the area or component axis (Part 3) | ✅ | affected product module |
| Root cause | the root-cause field, or a tag/label `root-cause-<slug>` | ✅* | set after diagnosis (*at-fix if unknown at filing) |
| Error type | the error-type field, or a tag/label `error-<functional\|visual\|...\|security>` | ✅ | functional / visual / ... / security |
| Test environment | a repro-steps section, or its own field | ✅ | where reproduced |
| QA owner | the assignee axis (Part 2) | ✅ | self, never-overwrite |
| Evidence | the evidence field, or attachments | ✅ | screenshots / traces / logs |
| Workaround | section of the repro steps | ➖ | if a mitigation exists |
| Fix (bugfix/hotfix) | section of the fix comment, or its own field | ➖ | set at fix time |
| Parent | the parent relation | ✅ | QA process epic (Part 4) |
| Source link | the reference relation (the blocking one when it blocks) | ✅ | originating Story (Part 4) |

A required field the work item type lacks falls back to a structured section in the repro steps or a comment, or a tag where the table says so. A missing field never blocks the filing.

### Part 5.1: Severity to Priority (auto-derive, override allowed)

Priority is set from Severity by this matrix. The QA may override it with a one-line justification when business urgency diverges from technical severity (a trivial typo in the landing hero may warrant a higher priority).

| Severity | Priority |
|---|---|
| Critical | 1 / Highest |
| High | 2 / High |
| Medium | 3 / Medium |
| Low | 4 / Low |

Methodology severities map onto these four levels: critica = Critical, mayor = High, moderada = Medium, menor and trivial = Low (a trivial item carries the tag or label `severity-trivial` to keep the distinction). Each provider's own picklist and the mapping onto its values are `references/<provider>/field-mapping.md`; never write a value the picklist does not list.

---

## Part 6: Write mechanics (the tracker's tools, no bespoke tooling)

Filing uses the selected tracker's own tool surface; there is no special defect-management binary and no REST fallback. Read `references/<provider>/integration.md` first: it owns the tool map and the results limitation. What holds on every provider:

- **Create** the issue with the classification, the fields of the matrix above and the QA process epic as its parent, then read it back and check each field landed (Critical Rule #16).
- **Link** the issue to its source Story with the reference relation, or the blocking relation when it blocks, and verify the direction (`traceability-linking.md` §4).
- **Evidence** is attached through the provider's attachment path (`references/<provider>/integration.md` §3).
- **Never-overwrite (Part 2) is read-before-write.** Read the issue's current assignee (or the QA task's) before setting it, and write only when it is empty or on an explicit, justified handover.
- **Find-or-create the QA process epic** (Part 4): query for the item with the configured name and the `QA-Artifact` tag or label, and create it only when absent.

---

## Part 7: Where this fires (per skill)

- `/sprint-testing` is the primary filer. It sets the QA task's assignee when a Story is taken into testing (Stage 1) and the Shift-Left pass left it empty, classifies and files Bug, Defect and Improvement with the full matrix in Stage 3, parents to the Defect epic and links to the source Story.
- `/regression-testing` classifies a regression failure and files it in the tracker (Bug if the feature is live above Staging, Defect if pre-release) with the full matrix, not as a GitHub issue.
- `/test-automation`, on exposing a real product issue, classifies it, delegates the filing (carrying the classification and fields) and records the id.
- `/test-documentation` files no Bugs. It creates every Test Case in the project's case container under its Story's ATS (Part 4), sets the product area, and may raise an Improvement when a test beyond the AC reveals an under-specified AC (Part 1).

---

## Part 8: Anti-patterns (the drift this doctrine stops)

```
[x] Bug/Defect/Improvement parented to a product/dev Epic     -> QA process epic (Part 4)
[x] Default or empty area path on a quality report             -> mandatory (Part 3)
[x] Overwriting an existing QA owner silently                 -> never-overwrite (Part 2)
[x] Typing Bug vs Defect by when/where it was found, not by the feature's
    lifecycle stage                                            -> Part 1
[x] Widening a Story's ACs silently after a test finds a gap  -> file an Improvement
[x] Reporting "% of ACs verified" as completeness            -> see test-design-doctrine.md
```

---

## Part 9: Filing gate (the checklist)

Run before submitting any Bug, Defect or Improvement. A report that cannot answer YES (or a justified N/A) to each item is not done.

```
[ ] TYPE  Classified Bug vs Defect vs Improvement by feature lifecycle, not by
          where it was found? (Part 1)
[ ] OWNER QA owner set to me, and I did NOT overwrite an existing owner? (Part 2)
[ ] AREA  Area path set to the affected product module (pre-existing)? (Part 3)
[ ] EPIC  Parented to the QA process epic (found-or-created), NOT a product epic? (Part 4)
[ ] LINK  Linked to the source Story/feature for traceability, direction read back? (Part 4)
[ ] FIELD Severity + Priority(auto) + Error Type + Environment + Actual/Expected
          + Evidence all filled (or fallback section)? (Part 5)
[ ] ROOT  Root cause set now, or flagged to set at fix time? (Part 5)
```

---

## With nobody at the keyboard

The general rule is in `decision-protocol.md`. Where this doctrine waits for a person:

- **A Story in testing whose assignee is still someone else (Part 2):** a present person is asked before any reassignment. A supervised worker asks its conductor. A routine leaves it and notes the mismatch in the report.
- **Replacing an existing QA owner (Part 2):** needs an explicit instruction with a reason, from the user or from the conductor. A routine changes it only when the delegating brief names the handover.
- **Area path plan and product-name prefix (Part 3):** a person approves the map and the prefix and creates the nodes, and a conductor does for a worker. A routine writes the proposed plan to its report and applies nothing.
