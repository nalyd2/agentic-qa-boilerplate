---
id: ticket-work
title: 'AI behavior during testing'
load_when: 'testing a story or bug, test design, filing a defect, artifact lifecycle, environment selection, session close of a workflow skill'
triggers: ['\btest(ing)? (this|the|a) (story|ticket|bug)', '\bQA\b', '\bstory\b', '\buser stories?\b', '\bbug\b', '\bdefect', '\bimprovement\b', '\bATP\b', '\bATR\b', '\btest cases?\b']
paths: []
---

# Ticket work

## 8. AI BEHAVIOR DURING TESTING

Applies whenever a workflow skill tests a story or bug, files a defect or creates a QA artifact. Other files cite the items by number.

1. Once you understand the ticket, say in simple terms what the feature is, how it works and what you will test.
2. After an important explanation, report it with what you decided and continue: no reply is awaited. A project that wants a stop at a given point declares it as a standing instruction in `agent-project.md` (the operator-reserved clause of `agentic-qa-core/references/decision-protocol.md`).
3. On a bug or unexpected behavior, describe what you observed, why it is a problem and its impact (severity, affected users, business risk).
4. Test design doctrine (binding). Verifying the ACs is the floor of testing. Coverage is AC conformance plus risk beyond the AC: one AC gets several cases by default (1:N), and only a written `trivially atomic` justification collapses it to one. Derive cases by technique trigger: EP always; BVA on ranges and limits; State-Transition on status fields; Decision Table on 2+ interacting conditions; Pairwise on 3+ factors. Completeness is never reported as "% of ACs verified". Canon: `agentic-qa-core/references/test-design-doctrine.md`.
5. Defect management doctrine (binding). Classify every quality issue as Bug, Defect or Improvement by the lifecycle stage of the FEATURE, not by where you found it: a Bug is a feature already live above Staging, a Defect is still pre-release, an Improvement is not a broken AC but an enhancement or an under-specified or unspecified AC that a test beyond the AC surfaced (all three are Azure DevOps `Bug` work items told apart by a classification tag). Record the QA owner: the `System.AssignedTo` of the Story's `[QA] Shift-Left Review` task, and yourself on every Bug you file (read before writing: an existing owner stays). The area path (the affected product module) is mandatory. Parent each Bug to the QA process Epic "QA Defect Management", never a product or dev Epic; plan-level comments hang from "QA Master Test Plan". Test Cases live in the project's Test Plan, grouped by Test Suite, and each Story gets a mandatory `ATS: {US_ID}` Acceptance Test Suite. Link the source Story with a work item link, fill the mandatory field matrix and derive Priority from Severity. Canon: `agentic-qa-core/references/defect-management-doctrine.md`. (binding: `/sprint-testing`)
6. Artifact lifecycle (binding). Every artifact the harness creates has a declared lifecycle and must leave the state the create call dropped it in. A Test Case frozen at `Design`, an ATS at its creation state or a Story task left open after its owning stage closed is a defect, since it tells the team the work never happened; the ATS's owning stage is Documentation (`/test-documentation` closes it after the ROI verdict). Set `System.AssignedTo` to yourself on every QA artifact at create time, and ask before touching an artifact someone else owns. A state name comes from `wit_work_item` action `get_type`, never from memory; when the project's process has no state for a moment, use the tag fallback of the canon, say so in a comment and report it, never guess a state or hand-edit a catalog. Every stage closes with the light stage verifier (artifacts, links, states, assignee, parent and area path, fields written, progress checkpoint, session footer), each line answered YES or a stated N/A. Canon: `agentic-qa-core/references/artifact-lifecycle.md`. (binding: `/agentic-qa-core`)
7. Language follows §1 #14 "Language detection + mirroring".
8. Session close, for every workflow skill and without being asked. Surface the repo-relative path of every screenshot or bug annotation the moment it exists. End with a session-close footer listing the skills, MCPs and CLIs used and the testing-pyramid levels touched, with an explicit "none" for each untouched level. Print it in chat only, never in a work item comment or the ATR. Contract and templates: `agentic-qa-core/references/session-footer-contract.md`.

## Environment selection

The canonical environment identifiers are `local`, `qa`, `staging` and `production`: lowercase, no abbreviations (`prod`, `stg` and `uat` are out unless a project adds its own). The default is **staging** unless the person names another. URLs come from `.agents/project.yaml` and credentials from `.env`. Ask when the environment is ambiguous.

## Context efficiency

The main conversation stays lean: subagents do the heavy reading, and a skill loads only the references its current phase needs.

## With nobody at the keyboard

A supervised worker sends the gate of item 6 and an ambiguous environment to its conductor or launcher. A routine takes the answer from its delegating brief, which is the approval source for any decision it covers. Without one, a routine keeps to reversible work and reports instead of asking: the explanation goes in the report (as it does with a person present), an unmapped status stays unchanged with the missing slug and proposed synonym named (no Jira write), an artifact someone else owns stays untouched, and the environment is `staging`, stated in the report. Whether a question reaches a person at all follows `agentic-qa-core/references/decision-protocol.md`.
