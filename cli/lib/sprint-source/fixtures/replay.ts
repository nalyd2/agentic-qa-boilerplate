/**
 * @fileoverview Replays the synthetic recorded Azure DevOps MCP responses (`fixtures/recorded/`,
 * see its README) through an injected tool caller. Shared by the source's own tests and the sprint
 * board's `sync` tests, so neither starts the MCP server. Any call it does not know fails loudly.
 */

import type { AdoToolCaller } from '../../ado-mcp-client.ts';
import type { BoardConfig } from '../config.ts';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { resolveBoardConfig } from '../config.ts';

const RECORDED = join(import.meta.dir, 'recorded');
export const recorded = (name: string): unknown => JSON.parse(readFileSync(join(RECORDED, name), 'utf8'));

/** Every work item the recorded files hold, by id: what one expanded `get` of that id answers. */
function itemPool(): Map<string, Record<string, unknown>> {
  const pool = new Map<string, Record<string, unknown>>();
  for (const name of ['work-items-tickets.json', 'work-items-tickets-with-103.json', 'work-items-untracked.json', 'work-items-tests.json', 'work-items-candidates.json', 'work-items-bugs.json', 'work-items-orphan.json']) {
    const data = recorded(name);
    const rows = Array.isArray(data) ? data : ((data as { value?: unknown[] }).value ?? []);
    for (const row of rows) {
      if (row !== null && typeof row === 'object' && 'id' in row) { pool.set(String((row as { id: unknown }).id), row as Record<string, unknown>); }
    }
  }
  return pool;
}

export const NOW = new Date('2026-01-14T16:00:00Z');
export const ENV = { AZURE_DEVOPS_ORG: 'acme-org', AZURE_DEVOPS_PROJECT: 'Acme Store', AZURE_DEVOPS_TEST_PLAN_ID: '77' };
export const SPRINT_WIQL = 'SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'User Story\' AND [System.IterationPath] = @CurrentIteration';
export const BUG_WIQL = 'SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] IN (\'Bug\') AND [System.IterationPath] = @CurrentIteration';

export function configFor(board: Record<string, unknown> = {}, env: Record<string, string | undefined> = ENV): BoardConfig {
  const result = resolveBoardConfig({
    issue_tracker: { issue_tracker: 'azure-devops' },
    board: {
      source: 'auto',
      wiql: SPRINT_WIQL,
      qa_owner_field: 'Custom.QAOwner',
      statuses: {
        tickets: { not_ready: ['New', 'Active'], in_test: ['Resolved'], tested: ['Closed'], blocked: ['Blocked'], dropped: ['Removed'] },
        bugs: { open: ['New', 'Active'], fixed: ['Resolved'], resolved: ['Closed'], discarded: [] },
      },
      ...board,
    },
  }, undefined, env);
  if (result.state !== 'ok') { throw new Error(`config: ${JSON.stringify(result)}`); }
  return result.config;
}

/** Replays the recorded responses; any other call fails the test. `calls` logs every call. */
export function replay(options: { raw?: boolean, comments?: Record<string, unknown>, wiqlRows?: unknown } = {}): AdoToolCaller & { calls: string[] } {
  const calls: string[] = [];
  const answer = (tool: string, args: Record<string, unknown>): unknown => {
    const ids = Array.isArray(args.ids) ? (args.ids as number[]).join(',') : '';
    if (tool === 'wit_query' && args.action === 'wiql') {
      if (args.wiql === SPRINT_WIQL) { return options.wiqlRows ?? recorded('wiql-sprint.json'); }
      if (args.wiql === BUG_WIQL) { return recorded('wiql-bugs.json'); }
    }
    if (tool === 'wit_work_item' && args.action === 'get_batch') {
      if (ids === '101,102') { return recorded('work-items-tickets.json'); }
      if (ids === '101,102,103') { return recorded('work-items-tickets-with-103.json'); }
      if (ids === '103') { return (recorded('work-items-untracked.json') as unknown[]).slice(0, 1); }
      if (ids === '103,104') { return recorded('work-items-untracked.json'); }
      if (ids === '201,202,203') { return recorded('work-items-tests.json'); }
      if (ids === '301,400,302') { return recorded('work-items-candidates.json'); }
      if (ids === '301,302') { return recorded('work-items-bugs.json'); }
      if (ids === '301,400') { return (recorded('work-items-candidates.json') as unknown[]).slice(0, 2); }
    }
    // The links: one expanded `get` per item, the only read the pinned server applies `expand` to.
    if (tool === 'wit_work_item' && args.action === 'get' && typeof args.expand === 'string') {
      const item = itemPool().get(String(args.id));
      if (item !== undefined) { return item; }
    }
    if (tool === 'wit_work_item' && args.action === 'list_comments') {
      const id = String(args.workItemId ?? args.id);
      return options.comments?.[id] ?? recorded(`comments-${id}.json`);
    }
    if (tool === 'wit_work_item' && args.action === 'get_type') { return recorded(args.workItemType === 'Bug' ? 'type-bug.json' : 'type-user-story.json'); }
    if (tool === 'testplan' && args.action === 'list_plans') { return recorded('testplan-plans.json'); }
    if (tool === 'testplan' && args.action === 'list_suites' && args.planId === 77) { return recorded('testplan-suites.json'); }
    if (tool === 'testplan' && args.action === 'list_cases' && args.planId === 77 && args.suiteId === 5) { return recorded('testplan-cases-suite-5.json'); }
    // Suite 4 is static and suite 6 is requirement-based on a work item the board does not track.
    if (tool === 'testplan' && args.action === 'list_cases' && args.planId === 77 && args.suiteId === 4) { return { testCases: [] }; }
    if (tool === 'testplan' && args.action === 'list_cases' && args.planId === 77 && args.suiteId === 6) { return recorded('testplan-cases-suite-6.json'); }
    throw new Error(`unexpected call ${tool} ${JSON.stringify(args)}`);
  };
  const call = (async (tool: string, args: Record<string, unknown>) => {
    calls.push(`${tool} ${JSON.stringify(args)}`);
    const data = answer(tool, args);
    return options.raw ? { content: [{ type: 'text', text: JSON.stringify(data) }] } : data;
  }) as AdoToolCaller & { calls: string[] };
  call.calls = calls;
  return call;
}
