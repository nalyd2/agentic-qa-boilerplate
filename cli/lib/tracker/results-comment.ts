/**
 * @fileoverview The result comment: the one payload the results side writes on a Test Case when
 * the tracker has no tool to record a Test Run (`agentic-qa-core/references/azure-devops/integration.md`
 * §7).
 *
 * Pure: a heading, a field table and an idempotency marker, no I/O and no tracker. It lives in
 * `cli/` rather than next to the sync that first wrote it (`tests/utils/adoSync.ts`) because
 * `cli/` is import-closed and the adapter that records a result (`./azure-devops.ts`) may not
 * import from `tests/`. The bytes are the ones the AdoSync job has always produced: the board
 * reads the outcome back out of this table, so a change here is a change to that contract.
 */

import type { ResultDetail } from './port.ts';

export const COMMENT_HEADING = '## Automated test result (KATA)';
/** Longest error the table carries; the rest is cut and marked with `...`. */
export const ERROR_MAX_LENGTH = 500;
/** A cell with nothing to say. */
const UNKNOWN_CELL = '-';

export function resultMarker(runId: string): string {
  return `<!-- kata-atc-result run=${runId} -->`;
}

// The server may hand the comment back with the HTML marker escaped (JSON \u003c or &lt;).
const MARKER_ESCAPES: Array<[RegExp, string]> = [
  [/\\u003c/gi, '<'],
  [/\\u003e/gi, '>'],
  [/&lt;/gi, '<'],
  [/&gt;/gi, '>'],
];

function unescapeMarker(value: string): string {
  return MARKER_ESCAPES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), value);
}

/** One table cell: a cell never spans lines and never widens the table. */
function tableCell(value: string): string {
  return value.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function cell(value: string | null): string {
  return value === null || value === '' ? UNKNOWN_CELL : tableCell(value);
}

function errorCell(error: string | null): string {
  if (error === null || error === '') { return UNKNOWN_CELL; }
  return tableCell(error.length > ERROR_MAX_LENGTH ? `${error.slice(0, ERROR_MAX_LENGTH)}...` : error);
}

function durationCell(durationMs: number | null): string {
  return durationMs === null ? UNKNOWN_CELL : `${durationMs} ms`;
}

/** The seven values one result row carries, whatever vocabulary the tracker uses for them. */
export interface ResultTable {
  /** The verdict as the caller words it: `PASSED` on the port, `Passed` in the ADO sync's own table. */
  outcome: string
  runId: string
  executedAt: string
  durationMs: number | null
  reference: string | null
  error: string | null
}

/**
 * The Markdown comment one result row renders to; ends with the idempotency marker.
 *
 * The outcome is rendered VERBATIM, never mapped: the board reads it back out of this table, so a
 * caller that words it differently is changing that contract on purpose.
 */
export function renderResultComment(table: ResultTable): string {
  return [
    COMMENT_HEADING,
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| Outcome | ${table.outcome} |`,
    `| Run id | ${cell(table.runId)} |`,
    `| Executed at | ${cell(table.executedAt)} |`,
    `| Duration | ${durationCell(table.durationMs)} |`,
    `| Test | ${cell(table.reference)} |`,
    `| Error | ${errorCell(table.error)} |`,
    '',
    resultMarker(table.runId),
  ].join('\n');
}

/** The Markdown comment written on the Test Case; ends with the idempotency marker. */
export function buildResultComment(detail: ResultDetail): string {
  return renderResultComment(detail);
}

/**
 * Whether a comment list already carries this run's marker.
 *
 * Serialized on purpose: the comment list shape differs per server version, and the server may
 * escape the HTML marker. The WHOLE marker is compared, never its prefix: a recorded run-10
 * must not hide run-1 (or the other way round).
 */
export function hasResultMarker(payload: unknown, runId: string): boolean {
  return unescapeMarker(JSON.stringify(payload ?? null)).includes(resultMarker(runId));
}
