/**
 * @fileoverview Filling the `board:` block of `.agents/project.yaml` from setup:
 * the suggested status buckets, `[]` for every bucket left empty, and
 * `board.wiql`. Shared by `bun run agents:setup` and the installer, so both write
 * the block the same way.
 *
 * ALL OR NOTHING. Writing any bucket moves the block from "unconfigured" (an INFO
 * line, `board:check` exits 0) to validated, and a validated block also demands
 * `board.wiql` and the Azure DevOps project (`AZURE_DEVOPS_PROJECT`). So the
 * filled text is resolved with the same `resolveBoardConfig` `board:check` runs,
 * and is written only when it resolves `ok`: setup never turns a green
 * `board:check` red. Every line is rewritten in place; comments and every other
 * byte stay.
 *
 * The states a suggestion is made from are read LIVE from Azure DevOps
 * (`wit_work_item` action `get_type`, `readStates` in `./tracker/azure-devops.ts`):
 * no catalog file is synced any more, so with no Azure DevOps connection there is
 * nothing to suggest and the person fills `board.statuses` by hand.
 */

import type { StatusDomain, StatusSuggestion } from './sprint-source/suggest-statuses.ts';
import type { AdoState } from './tracker/azure-devops.ts';

import { parse as parseYaml } from 'yaml';

import { BUG_WORK_TYPES, PROJECT_YAML, resolveBoardConfig } from './sprint-source/config.ts';
import { applyStatusSuggestions, currentBuckets, suggestStatusBuckets } from './sprint-source/suggest-statuses.ts';

/**
 * The work item types each domain's states come from: the story types the board
 * lists, and the stock bug type every Azure DevOps process has (the same list
 * `board.bug_wiql` selects).
 */
export const STATUS_WORK_TYPES: Readonly<Record<StatusDomain, readonly string[]>> = {
  tickets: ['User Story', 'Tech Story'],
  bugs: BUG_WORK_TYPES,
};

/**
 * `readStates`' per-work-item-type result folded onto the two domains
 * `board.statuses` buckets. A state two work item types share is listed once, in
 * the order the types are declared; a type no domain reads is ignored.
 */
export function statesByDomain(byType: Record<string, readonly AdoState[]>): Record<StatusDomain, AdoState[]> {
  const read = (domain: StatusDomain): AdoState[] => {
    const seen = new Set<string>();
    const out: AdoState[] = [];
    for (const workItemType of STATUS_WORK_TYPES[domain]) {
      for (const state of byType[workItemType] ?? []) {
        if (seen.has(state.name)) { continue; }
        seen.add(state.name);
        out.push({ name: state.name, category: state.category });
      }
    }
    return out;
  };
  return { tickets: read('tickets'), bugs: read('bugs') };
}

/**
 * The sprint's stories of a project: the default `board.wiql`. Null without a
 * project, never `[System.TeamProject] = ''`; a quote in the name is doubled, as
 * WIQL requires.
 */
export function defaultBoardWiql(projectName: string | null | undefined): string | null {
  const name = (projectName ?? '').trim();
  if (name === '') { return null; }
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${name.replace(/'/g, '\'\'')}' AND [System.WorkItemType] = 'User Story' AND [System.IterationPath] = @CurrentIteration ORDER BY [System.Id]`;
}

export interface BoardStatusPlan {
  suggestions: StatusSuggestion[]
  /** One line saying why there is nothing to suggest; null when there is no reason to say anything. */
  note: string | null
  /** `board.wiql` is still null on a tracker board, so a filled block needs one. */
  needsWiql: boolean
}

/**
 * The states no bucket lists yet, each with a suggested bucket, or the one line
 * that says why there is nothing to suggest. `null` states means they were not
 * read from Azure DevOps. A `none` source buckets the strings of its own tickets
 * file, so it gets no suggestion.
 */
export function boardStatusPlan(rawText: string, states: Record<StatusDomain, readonly AdoState[]> | null): BoardStatusPlan {
  let root: unknown;
  try { root = parseYaml(rawText); }
  catch { return { suggestions: [], note: null, needsWiql: false }; }
  const board = (root as { board?: { source?: unknown, wiql?: unknown } } | null)?.board;
  if (board === undefined || board === null) {
    return { suggestions: [], note: 'board.statuses: .agents/project.yaml has no board: block, so no bucket can be suggested. `bun sync` inserts it, or copy it from .agents/project.schema.yaml.', needsWiql: false };
  }
  if (board.source === 'none') { return { suggestions: [], note: null, needsWiql: false }; }
  const needsWiql = board.wiql === null || board.wiql === undefined || String(board.wiql).trim() === '';
  if (states === null) {
    return { suggestions: [], note: 'board.statuses: the work item states were not read from Azure DevOps (AZURE_DEVOPS_ORG / AZURE_DEVOPS_PROJECT, or the sign-in, is missing), so no bucket can be suggested. Fill board.statuses by hand, then `bun run board:check`.', needsWiql };
  }
  return { suggestions: suggestStatusBuckets(states, currentBuckets(root)), note: null, needsWiql };
}

export type FillResult = { ok: true, text: string } | { ok: false, errors: string[] };

const indentOf = (line: string): number => line.length - line.trimStart().length;
const isContent = (line: string): boolean => line.trim() !== '' && !line.trimStart().startsWith('#');

/** The line of `key:` among the direct children of the line at `parent`; -1 when absent. */
function childLine(lines: string[], parent: number, key: string): number {
  const parentIndent = parent < 0 ? -1 : indentOf(lines[parent]);
  let childIndent: number | null = null;
  for (let i = parent + 1; i < lines.length; i++) {
    if (!isContent(lines[i])) { continue; }
    const indent = indentOf(lines[i]);
    if (indent <= parentIndent) { return -1; }
    childIndent ??= indent;
    if (indent === childIndent && lines[i].trimStart().startsWith(`${key}:`)) { return i; }
  }
  return -1;
}

/** `key: null  # comment` -> `key: <value>  # comment`; null when the line holds anything but null. */
function replaceNull(line: string, value: string): string | null {
  const m = line.match(/^(\s*[\w-]+:)[ \t]*(?:null|~)([ \t]+#.*)?$/);
  if (m === null) { return null; }
  return `${m[1]} ${value}${m[2] ?? ''}`;
}

/**
 * The accepted suggestions written, every ticket and bug bucket still `null` set
 * to `[]`, and `board.wiql` set when it was null and a query is given.
 * Pure text in, text out; validation is `fillBoardIfValid`.
 */
export function fillBoardBlock(text: string, opts: { suggestions: readonly StatusSuggestion[], wiql: string | null }): FillResult {
  let out = text;
  if (opts.suggestions.length > 0) {
    const applied = applyStatusSuggestions(out, opts.suggestions);
    if (!applied.ok) { return { ok: false, errors: [`board.statuses: ${applied.error}`] }; }
    out = applied.text;
  }
  const lines = out.split('\n');
  const board = lines.findIndex(l => /^board:[ \t]*(?:#.*)?$/.test(l));
  if (board < 0) { return { ok: false, errors: ['no top-level board: block in .agents/project.yaml'] }; }
  const statuses = childLine(lines, board, 'statuses');
  if (statuses < 0) { return { ok: false, errors: ['board.statuses: not found'] }; }
  for (const domain of ['tickets', 'bugs']) {
    const d = childLine(lines, statuses, domain);
    if (d < 0) { return { ok: false, errors: [`board.statuses.${domain}: not found`] }; }
    for (let i = d + 1; i < lines.length; i++) {
      if (!isContent(lines[i])) { continue; }
      if (indentOf(lines[i]) <= indentOf(lines[d])) { break; }
      const next = replaceNull(lines[i], '[]');
      if (next !== null) { lines[i] = next; }
    }
  }
  if (opts.wiql !== null && opts.wiql.trim() !== '') {
    const w = childLine(lines, board, 'wiql');
    if (w >= 0) {
      // A double-quoted single line: WIQL is long enough that the yaml writer would fold it
      // across lines, and a folded scalar cannot be spliced into one line here.
      const next = replaceNull(lines[w], JSON.stringify(opts.wiql.trim()));
      if (next !== null) { lines[w] = next; }
    }
  }
  return { ok: true, text: lines.join('\n') };
}

/**
 * `fillBoardBlock`, kept only when the result is a block `board:check` accepts.
 * `env` is the environment the block is validated against (the Azure DevOps
 * project it demands), so a caller can resolve against a snapshot of `.env`.
 */
export function fillBoardIfValid(
  text: string,
  opts: { suggestions: readonly StatusSuggestion[], wiql: string | null },
  env: Readonly<Record<string, string | undefined>> = process.env,
): FillResult {
  const filled = fillBoardBlock(text, opts);
  if (!filled.ok) { return filled; }
  let root: unknown;
  try { root = parseYaml(filled.text); }
  catch (err) { return { ok: false, errors: [`.agents/project.yaml would not parse: ${(err as Error).message}`] }; }
  const result = resolveBoardConfig(root, PROJECT_YAML, env);
  if (result.state === 'ok') { return filled; }
  return { ok: false, errors: result.state === 'invalid' ? result.errors : [result.reason] };
}
