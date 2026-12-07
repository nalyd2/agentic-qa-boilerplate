# Synthetic responses (evidence tracker adapter)

Hand-written replays of the Azure DevOps MCP tool results that
`cli/lib/evidence-page/tracker.ts` reads, trimmed to the fields it uses. They are SYNTHETIC:
no live call produced them (development never writes to a tracker), so every shape here
is an assumption about the tool output, never a captured payload. Ids, URLs and names are
invented.

Files (each carries a `_synthetic` note):

- `ado-bug-before.json`: `wit_work_item` action `get` with `expand: relations` for bug 7101,
  holding one unrelated attachment, one unrelated hyperlink and its parent link.
- `ado-attachment-upload.json`: the result of `wit_work_item_attachment_upload`.
- `ado-comments.json`: `wit_work_item` action `list_comments`.

The size of the thumbnail attachment is filled in by the test from the PNG it attaches
(`fixtures/demo/checkout-error.png`).

`jira-*.json` and `xray-*.json` are emptied (`{}`) leftovers of the removed Jira and Xray
adapter; nothing reads them and they can be deleted.
