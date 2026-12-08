import type { AdoState } from './tracker/azure-devops.ts';

import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { parse as parseYaml } from 'yaml';

import { boardStatusPlan, defaultBoardWiql, fillBoardBlock, fillBoardIfValid, statesByDomain, STATUS_WORK_TYPES } from './board-setup.ts';
import { resolveBoardConfig } from './sprint-source/config.ts';

/**
 * A blank board block, owned by this test: every bucket null, no query yet, and a comment on
 * every line `fillBoardBlock` rewrites. It is NOT read from `.agents/project.schema.yaml`,
 * whose values follow whatever the project filled in (a copy with `source: none` is a
 * perfectly valid project state and says nothing about this behaviour).
 */
const TEMPLATE = `project:
  project_name: Fixture Shop
board:
  source: auto # auto | azure-devops | none
  tickets_file: .context/sprint/tickets.yaml # read by the none source only
  wiql: null # WIQL ticket query for the azure-devops source
  bug_wiql: null # null = derived from wiql
  ticket_key_pattern: null # null = derived ^\\d+$
  timezone: null # null = the machine's zone
  statuses:
    tickets:
      not_ready: null # not in the test environment yet
      in_test: null # QA's turn
      tested: null # past the QA gate
      blocked: null # e.g. [blocked]
      dropped: null # cancelled, never counted as tested
    bugs:
      open: null # the defect still exists
      fixed: null # fixed, waiting for its retest
      resolved: null # retested and closed
      discarded: null # not a defect after all
    tests:
      PASSED: [PASSED]
      FAILED: [FAILED]
      NOT RUN: [NOT RUN]
      BLOCKED: [BLOCKED]
      DEFERRED: []
`;
void join;
/** The Azure DevOps project every work item call names; the block demands one. */
const ENV = { AZURE_DEVOPS_PROJECT: 'Fixture Shop' };

/** Invented states of this process: there is no blocked and no removed state at all. */
const s = (name: string, category: string): AdoState => ({ name, category });
const STATES: Record<'tickets' | 'bugs', AdoState[]> = {
  tickets: [s('New', 'Proposed'), s('Ready For QA', 'InProgress'), s('In Test', 'InProgress'), s('Done', 'Completed')],
  bugs: [s('New', 'Proposed'), s('Closed', 'Completed')],
};

describe('defaultBoardWiql', () => {
  test('the current iteration of a project\'s stories, and nothing without a project', () => {
    expect(defaultBoardWiql('Fixture Shop')).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = \'Fixture Shop\' AND [System.WorkItemType] = \'User Story\' AND [System.IterationPath] = @CurrentIteration ORDER BY [System.Id]');
    expect(defaultBoardWiql(null)).toBeNull();
    expect(defaultBoardWiql('  ')).toBeNull();
    // WIQL escapes a quote in a string literal by doubling it.
    expect(defaultBoardWiql('O\'Brien')).toContain('[System.TeamProject] = \'O\'\'Brien\'');
  });
});

describe('statesByDomain', () => {
  test('folds the work item types onto the two domains, each state once', () => {
    expect(STATUS_WORK_TYPES).toEqual({ tickets: ['User Story', 'Tech Story'], bugs: ['Bug'] });
    const folded = statesByDomain({
      'User Story': [s('New', 'Proposed'), s('Done', 'Completed')],
      'Tech Story': [s('New', 'Proposed'), s('Ready For QA', 'InProgress')],
      'Bug': [s('New', 'Proposed'), s('Closed', 'Completed')],
      'Test Case': [s('Design', 'InProgress')],
    });
    expect(folded.tickets.map(x => x.name)).toEqual(['New', 'Done', 'Ready For QA']);
    expect(folded.bugs.map(x => x.name)).toEqual(['New', 'Closed']);
    // A type no domain reads is ignored, and a type the process lacks is empty, never a crash.
    expect(statesByDomain({})).toEqual({ tickets: [], bugs: [] });
  });
});

describe('boardStatusPlan', () => {
  test('suggests every state no bucket holds and says a wiql is still needed', () => {
    const plan = boardStatusPlan(TEMPLATE, STATES);
    expect(plan.note).toBeNull();
    expect(plan.needsWiql).toBe(true);
    expect(plan.suggestions.map(x => `${x.domain}.${x.name}->${x.bucket}`)).toEqual([
      'tickets.New->not_ready',
      'tickets.Ready For QA->in_test',
      'tickets.In Test->in_test',
      'tickets.Done->tested',
      'bugs.New->open',
      'bugs.Closed->resolved',
    ]);
  });

  test('states that were not read from Azure DevOps get the one line, not silence', () => {
    const plan = boardStatusPlan(TEMPLATE, null);
    expect(plan.suggestions).toEqual([]);
    expect(plan.note).toContain('not read from Azure DevOps');
    expect(plan.note).toContain('AZURE_DEVOPS_PROJECT');
    expect(plan.needsWiql).toBe(true);
  });

  test('a yaml with no board: block names the block and how to get it', () => {
    const plan = boardStatusPlan('project:\n  project_name: Fixture Shop\n', STATES);
    expect(plan.suggestions).toEqual([]);
    expect(plan.note).toContain('has no board: block');
    expect(plan.note).toContain('bun sync');
    expect(plan.note).toContain('.agents/project.schema.yaml');
  });

  test('a none board buckets its own strings, so no state is suggested and no query is asked for', () => {
    const plan = boardStatusPlan('board:\n  source: none\n  statuses:\n    tickets: {}\n    bugs: {}\n', STATES);
    expect(plan.suggestions).toEqual([]);
    expect(plan.note).toBeNull();
    expect(plan.needsWiql).toBe(false);
  });
});

describe('fillBoardBlock', () => {
  test('writes the suggestions, [] in every bucket left null, the wiql; every other line stays', () => {
    const plan = boardStatusPlan(TEMPLATE, STATES);
    const r = fillBoardBlock(TEMPLATE, { suggestions: plan.suggestions, wiql: defaultBoardWiql('Fixture Shop') });
    expect(r.ok).toBe(true);
    if (!r.ok) { return; }
    const board = (parseYaml(r.text) as { board: { wiql: string, statuses: Record<string, Record<string, string[]>> } }).board;
    expect(board.wiql).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = \'Fixture Shop\' AND [System.WorkItemType] = \'User Story\' AND [System.IterationPath] = @CurrentIteration ORDER BY [System.Id]');
    expect(board.statuses.tickets).toEqual({ not_ready: ['New'], in_test: ['Ready For QA', 'In Test'], tested: ['Done'], blocked: [], dropped: [] });
    expect(board.statuses.bugs).toEqual({ open: ['New'], fixed: [], resolved: ['Closed'], discarded: [] });
    // Only the board lines changed, each keeping its comment.
    const before = TEMPLATE.split('\n');
    const after = r.text.split('\n');
    expect(after).toHaveLength(before.length);
    const changed = after.filter((line, i) => line !== before[i]);
    expect(changed).toHaveLength(10);
    expect(changed.every(line => line.includes(' # '))).toBe(true);
  });
});

describe('fillBoardIfValid: setup never turns board:check red', () => {
  test('with a project and a query the filled block resolves ok', () => {
    const plan = boardStatusPlan(TEMPLATE, STATES);
    const r = fillBoardIfValid(TEMPLATE, { suggestions: plan.suggestions, wiql: defaultBoardWiql('Fixture Shop') }, ENV);
    expect(r.ok).toBe(true);
    if (!r.ok) { return; }
    expect(resolveBoardConfig(parseYaml(r.text), undefined, ENV).state).toBe('ok');
  });

  test('without the query and the project nothing is written, and the errors say what to fill', () => {
    const plan = boardStatusPlan(TEMPLATE, STATES);
    const r = fillBoardIfValid(TEMPLATE, { suggestions: plan.suggestions, wiql: null }, {});
    expect(r.ok).toBe(false);
    if (r.ok) { return; }
    expect(r.errors.join('\n')).toContain('board.wiql');
    expect(r.errors.join('\n')).toContain('AZURE_DEVOPS_PROJECT');
  });
});
