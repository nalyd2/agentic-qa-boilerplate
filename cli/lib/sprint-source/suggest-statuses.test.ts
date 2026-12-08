import type { AdoState } from '../tracker/azure-devops.ts';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { parse as parseYaml } from 'yaml';

import { resolveBoardConfig } from './config.ts';
import { applyStatusSuggestions, currentBuckets, suggestStatusBuckets } from './suggest-statuses.ts';

const REPO = join(import.meta.dir, '..', '..', '..');

/** The states of a work item type as `wit_work_item get_type` lists them, names and categories invented. */
const s = (category: string, name: string): AdoState => ({ name, category });
const STATES = {
  tickets: [
    s('Proposed', 'New'),
    s('InProgress', 'Ready for Dev'),
    s('InProgress', 'Active'),
    s('InProgress', 'Shift Left QA'),
    s('InProgress', 'Ready for QA'),
    s('InProgress', 'In Test'),
    s('InProgress', 'Blocked'),
    s('Resolved', 'Resolved'),
    s('Completed', 'QA Approved'),
    s('Completed', 'Closed'),
    s('Removed', 'Removed'),
    s('Completed', 'Cancelled'),
  ],
  bugs: [
    s('Proposed', 'New'),
    s('InProgress', 'Active'),
    s('InProgress', 'Deferred'),
    s('Resolved', 'Resolved'),
    s('InProgress', 'Ready for QA'),
    s('Completed', 'Closed'),
    s('Completed', 'Cannot Reproduce'),
    s('Completed', 'Duplicate'),
    s('Removed', 'Removed'),
  ],
};

const EMPTY = { tickets: {}, bugs: {} };
const bucketOf = (domain: string, name: string) => suggestStatusBuckets(STATES, EMPTY).find(x => x.domain === domain && x.slug === name)?.bucket;

describe('suggested buckets', () => {
  test('tickets: Completed is tested unless cancelled; Removed is dropped; Resolved and ready for / in QA are in test; shift-left is not', () => {
    expect(bucketOf('tickets', 'QA Approved')).toBe('tested');
    expect(bucketOf('tickets', 'Closed')).toBe('tested');
    expect(bucketOf('tickets', 'Cancelled')).toBe('dropped');
    expect(bucketOf('tickets', 'Removed')).toBe('dropped');
    expect(bucketOf('tickets', 'Blocked')).toBe('blocked');
    expect(bucketOf('tickets', 'Resolved')).toBe('in_test');
    expect(bucketOf('tickets', 'Ready for QA')).toBe('in_test');
    expect(bucketOf('tickets', 'In Test')).toBe('in_test');
    expect(bucketOf('tickets', 'Shift Left QA')).toBe('not_ready');
    expect(bucketOf('tickets', 'Ready for Dev')).toBe('not_ready');
    expect(bucketOf('tickets', 'New')).toBe('not_ready');
  });

  test('bugs: Completed is resolved unless it reads as not a defect; Resolved and ready for QA wait for their retest', () => {
    expect(bucketOf('bugs', 'Closed')).toBe('resolved');
    expect(bucketOf('bugs', 'Cannot Reproduce')).toBe('discarded');
    expect(bucketOf('bugs', 'Duplicate')).toBe('discarded');
    expect(bucketOf('bugs', 'Removed')).toBe('discarded');
    expect(bucketOf('bugs', 'Resolved')).toBe('fixed');
    expect(bucketOf('bugs', 'Ready for QA')).toBe('fixed');
    expect(bucketOf('bugs', 'Deferred')).toBe('open');
  });

  test('a state two work types share is suggested once per domain; a listed state is never moved', () => {
    const all = suggestStatusBuckets({ tickets: [...STATES.tickets, s('Removed', 'Removed')], bugs: [] }, EMPTY);
    expect(all.filter(x => x.domain === 'tickets' && x.slug === 'Removed')).toHaveLength(1);
    const some = suggestStatusBuckets(STATES, { tickets: { tested: ['Removed'], in_test: null }, bugs: {} });
    expect(some.find(x => x.slug === 'Removed' && x.domain === 'tickets')).toBeUndefined();
  });
});

describe('writing them into project.yaml', () => {
  test('on the shipped template (every bucket null) the result validates with no status left unbucketed', () => {
    const template = readFileSync(join(REPO, '.agents', 'project.schema.yaml'), 'utf8')
      .replace(/^ {2}wiql: null/m, '  wiql: SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'User Story\'');
    const suggestions = suggestStatusBuckets(STATES, currentBuckets(parseYaml(template)));
    const result = applyStatusSuggestions(template, suggestions);
    expect(result.ok).toBe(true);
    if (!result.ok) { return; }
    const before = template.split('\n');
    const after = result.text.split('\n');
    expect(after).toHaveLength(before.length);
    // only bucket lines changed, comments kept
    const changed = after.map((line, i) => [before[i], line]).filter(([a, b]) => a !== b);
    expect(changed.every(([a, b]) => a.replace(/null/, '') === b.replace(/\[[^\]]*\]/, ''))).toBe(true);
    expect(result.text).toContain('      in_test: [Ready for QA, In Test, Resolved] # in the test environment, QA\'s turn');
    const resolved = resolveBoardConfig(parseYaml(result.text), undefined, { AZURE_DEVOPS_PROJECT: 'Acme' });
    expect(resolved.state === 'invalid' ? resolved.errors : []).toEqual([]);
  });

  test('appends to a filled list without touching what is there', () => {
    const yaml = 'board:\n  statuses:\n    tickets:\n      tested: [QA Approved] # past the gate\n      dropped: [] # cancelled\n    bugs:\n      open: [open]\n';
    const result = applyStatusSuggestions(yaml, [
      { domain: 'tickets', slug: 'Fixed', name: 'Fixed', category: 'Completed', bucket: 'tested' },
      { domain: 'tickets', slug: 'Aborted', name: 'Aborted', category: 'Completed', bucket: 'dropped' },
    ]);
    expect(result).toEqual({ ok: true, applied: 2, text: 'board:\n  statuses:\n    tickets:\n      tested: [QA Approved, Fixed] # past the gate\n      dropped: [Aborted] # cancelled\n    bugs:\n      open: [open]\n' });
  });

  test('refuses a block list or a missing bucket key instead of guessing', () => {
    const block = 'board:\n  statuses:\n    tickets:\n      tested:\n        - qa_approved\n';
    expect(applyStatusSuggestions(block, [{ domain: 'tickets', slug: 'Fixed', name: 'Fixed', category: 'Completed', bucket: 'tested' }])).toMatchObject({ ok: false, error: expect.stringContaining('a block list') });
    const missing = 'board:\n  statuses:\n    tickets:\n      tested: []\n';
    expect(applyStatusSuggestions(missing, [{ domain: 'tickets', slug: 'Aborted', name: 'Aborted', category: 'Completed', bucket: 'dropped' }])).toMatchObject({ ok: false, error: expect.stringContaining('board.statuses.tickets.dropped: not found') });
  });
});
