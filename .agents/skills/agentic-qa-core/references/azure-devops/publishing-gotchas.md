# Azure DevOps publishing gotchas

> **Purpose**: QA workflows write Markdown-shaped bodies (ATP, ATR, bug evidence, Test Case descriptions, result comments) into Azure DevOps. This file lists what breaks or reads badly at publish time, so a workflow avoids it before the first write. Loaded only when the project selects `issue_tracker: azure-devops`.
> **Use when**: a workflow is about to write a comment, a description or a Test Case body through the MCP, or a write came back wrong.
> **Companion references**: `integration.md` (tool map), `test-management.md` (comment-versus-field model), `sprint-testing/references/reporting-templates.md`, `sprint-testing/references/acceptance-test-planning.md`, `../../../test-documentation/references/azure-devops/field-mapping.md`, `shift-left-testing/references/atp-outline-template.md`.

---

## Gotcha 1: comments take Markdown, the description field is HTML

- **Symptom**: a description written as Markdown shows literal `**`, `|` and `#` characters on the work item.
- **Cause**: comments accept `format: Markdown` (`wit_work_item_comment_write`), but `System.Description` and the other long-text fields of a work item are HTML fields. Markdown written there is stored as plain text.
- **Rule**: put structured QA bodies (ATP, ATR, result records, bug evidence) in a **comment with `format: Markdown`**. When a body must live in the description (a bug report, a Test Case description), write HTML (`<h2>`, `<ul>`, `<table>`, `<code>`) or a short summary plus a link to the comment. After the first write of a new body shape, read it back and check how it renders before bulk-writing.

## Gotcha 2: Test Case steps are a structured field, not description text

- **Symptom**: steps pasted into the description are not executable in the Test Plan and are ignored by the run UI.
- **Rule**: manual steps go through `testplan_test_case_write` (`create` or `update_steps`, `steps`). The description carries the context (related story, ROI, variables, preconditions), not the step list. A Gherkin body for an automation candidate is stored in the description inside a code block, as the readable specification; the executable truth is the KATA ATC.

## Gotcha 3: tables and size

- Markdown tables are fine in comments; keep them under about 30 rows and put wider data in an attachment (`wit_work_item_attachment_upload`, then `wit_work_item_attachment_link`).
- Do not paste logs or full traces into a comment. Attach the file and quote the one failing line.

## Gotcha 4: mentions and ids

- `#12345` in a comment becomes a link to that work item: use it for references, never for a count or a step number (`#1`, `#2` link to unrelated items).
- `@name` mentions notify people. A workflow never mentions anyone unless the person asked for it.

## Gotcha 5: one body per write, verified after

- Update one work item per call, then read it back (`wit_work_item get`). When several items need the same change, use `update_batch` only for plain field values, never for long bodies.
- A rejected update changes nothing, but a half-finished sequence does: record which ids were written in `progress.md` so a resume does not duplicate comments.
- Do not retry a rejected write silently. Surface the raw error; a retry without a fix fails identically. With nobody present, report it to the launcher or in the run report.

## Gotcha 6: an image is an attachment, and nothing deletes it

- **Symptom**: an annotated screenshot is promised as "replaced" on the bug and the old one stays, or the image sits in the discussion instead of the report.
- **Cause**: an image is never inline Markdown here. It is an attachment (`wit_work_item_attachment_upload` with `fileName` and `content`, then `wit_work_item_attachment_link` with `workItemId`, `attachmentUrl` and a `comment`), and the MCP exposes **no attachment-delete tool**, so an earlier copy cannot be removed by a workflow.
- **Rule**: upload once, link once, and place the image where the reader looks. The bug's ONE thumbnail is appended at the END of its `System.Description` (never rewriting the text above it) once the evidence-page link is already in that description; a description that refuses the write falls back to a comment headed `Evidence` holding the image, and the output says so. Then read the bug back (`wit_work_item` action `get`) and confirm the attachment and its size plus the image in the description (or that comment): a mismatch is a failure, not a warning.
- **A corrected thumbnail takes a new file name.** Say so instead of promising a delete, and leave the earlier attachment for the person.

---

## Detection checklist

- Literal Markdown symbols in a description: Gotcha 1.
- Steps missing from the run UI: Gotcha 2.
- A comment that links to the wrong item: Gotcha 4.
- Two identical comments after a resume: Gotcha 5.
- A "replaced" image that is still there, or two thumbnails on one bug: Gotcha 6.
