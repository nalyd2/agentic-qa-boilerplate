import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';

import {
  computeGaps,
  groupByComponent,
  loadPbiTree,
  parseHeaderField,
  parseIssueTitle,
  parseSyncedName,
  parseTestMarkdown,
  parseWorkItemField,
  statusTone,
} from './tests-map.ts';

// ============================================================================
// FIXTURE BUILDERS — synthetic markdown in the shape of a work item
// exporter for Azure DevOps. Deliberately NOT a live cache,
// which changes on every refresh.
// ============================================================================

function testMd(over: { key?: string, summary?: string, status?: string, components?: string } = {}): string {
  return [
    `# TEST: ${over.summary ?? 'TC1: should log in'}`,
    '',
    `**Work Item:** [${over.key ?? '7010'}](https://dev.azure.com/org/project/_workitems/edit/${over.key ?? '7010'})`,
    `**Status:** ${over.status ?? 'AUTOMATED'}`,
    `**Components:** ${over.components ?? 'None'}`,
    '',
    '---',
    '',
    '## Test Description',
    '',
    'steps here',
    '',
  ].join('\n');
}

function issueMd(title: string, key: string, status: string): string {
  return [
    `# ${title}`,
    '',
    `**Work Item:** [${key}](https://dev.azure.com/org/project/_workitems/edit/${key})`,
    `**Status:** ${status}`,
    '',
  ].join('\n');
}

describe('parseHeaderField', () => {
  test('extracts a bold-label header line', () => {
    expect(parseHeaderField('**Status:** In Design\n', 'Status')).toBe('In Design');
  });

  test('returns null when the label is absent', () => {
    expect(parseHeaderField('# Title\n\nbody', 'Status')).toBeNull();
  });

  test('does not match the label mid-line', () => {
    expect(parseHeaderField('see **Status:** ok', 'Status')).toBeNull();
  });
});

describe('parseWorkItemField', () => {
  test('splits key and url out of the markdown link', () => {
    const { key, url } = parseWorkItemField('**Work Item:** [7006](https://x.net/browse/7006)');
    expect(key).toBe('7006');
    expect(url).toBe('https://x.net/browse/7006');
  });

  test('tolerates a bare key with no link', () => {
    expect(parseWorkItemField('**Work Item:** 7006')).toEqual({ key: '7006', url: null });
  });
});

describe('parseSyncedName', () => {
  test('splits prefix, numeric work item id, and slug', () => {
    expect(parseSyncedName('EPIC-7001-tenancy-identity'))
      .toEqual({ prefix: 'EPIC', key: '7001', slug: 'tenancy-identity' });
  });

  test('handles a name with no slug', () => {
    expect(parseSyncedName('TEST-10250')).toEqual({ prefix: 'TEST', key: '10250', slug: '' });
  });

  test('S6: a Jira-style key is not a work item id', () => {
    expect(parseSyncedName('TEST-PROJ-250-x')).toBeNull();
    expect(parseSyncedName('EPIC-BK-1')).toBeNull();
  });

  test('rejects the _orphans bucket and other non-synced names', () => {
    expect(parseSyncedName('_orphans')).toBeNull();
    expect(parseSyncedName('templates')).toBeNull();
    expect(parseSyncedName('stories')).toBeNull();
  });
});

describe('parseIssueTitle', () => {
  test('strips the generator prefix from an epic heading', () => {
    expect(parseIssueTitle('# EPIC: Tenancy & Identity\n\nbody')).toBe('Tenancy & Identity');
  });

  test('strips only the first prefix from a TEST heading with inner colons', () => {
    // Lazy match: "TEST: " goes, "7006: TC1: ..." stays — that IS the summary.
    expect(parseIssueTitle('# TEST: 7006: TC1: should switch\n')).toBe('7006: TC1: should switch');
  });

  test('leaves a story heading with no prefix untouched', () => {
    expect(parseIssueTitle('# TMS-Workspace | Switch between workspaces')).toBe('TMS-Workspace | Switch between workspaces');
  });
});

describe('parseTestMarkdown', () => {
  test('parses the full generated header', () => {
    const parsed = parseTestMarkdown(testMd({ key: '10250', status: 'AUTOMATED', components: 'Tenancy & Identity, Billing' }), 'TEST-10250-x.md');
    expect(parsed.key).toBe('10250');
    expect(parsed.summary).toBe('TC1: should log in');
    expect(parsed.status).toBe('AUTOMATED');
    expect(parsed.components).toEqual(['Tenancy & Identity', 'Billing']);
    expect(parsed.url).toContain('/_workitems/edit/10250');
  });

  test('"None" components normalize to an empty list', () => {
    expect(parseTestMarkdown(testMd({ components: 'None' }), 'TEST-7010-a.md').components).toEqual([]);
  });

  test('falls back to the filename key and Unknown status on a degenerate file', () => {
    const parsed = parseTestMarkdown('just prose, no headers', 'TEST-10999-mystery.md');
    expect(parsed.key).toBe('10999');
    expect(parsed.status).toBe('Unknown');
    expect(parsed.summary).toBe('TEST-10999-mystery');
    expect(parsed.components).toEqual([]);
  });
});

describe('statusTone', () => {
  test('maps statuses case-insensitively onto the palette', () => {
    expect(statusTone('AUTOMATED')).toBe('good');
    expect(statusTone('Deprecated')).toBe('bad');
    expect(statusTone('Draft')).toBe('warn');
    expect(statusTone('Candidate')).toBe('neutral');
  });
});

// ============================================================================
// TREE LOADING + GAPS — synthetic tree in a tmpdir
// ============================================================================

function buildSyntheticTree(): string {
  const root = mkdtempSync(join(tmpdir(), 'tests-map-'));
  const epicA = join(root, 'epics', 'EPIC-7001-checkout');
  const covered = join(epicA, 'stories', 'STORY-7002-pay-with-card');
  const uncovered = join(epicA, 'stories', 'STORY-7003-refund');
  const epicB = join(root, 'epics', 'EPIC-7004-search'); // stories, zero tests
  const bare = join(epicB, 'stories', 'STORY-7005-filter');
  const epicC = join(root, 'epics', 'EPIC-7006-empty-shell'); // no stories

  mkdirSync(join(covered, 'test-cases'), { recursive: true });
  mkdirSync(uncovered, { recursive: true });
  mkdirSync(bare, { recursive: true });
  mkdirSync(join(epicC, 'stories'), { recursive: true });
  mkdirSync(join(root, 'epics', '_orphans', 'tests'), { recursive: true });
  mkdirSync(join(root, 'bugs', 'BUG-7050-broken-total', 'test-cases'), { recursive: true });

  writeFileSync(join(epicA, 'epic.md'), issueMd('EPIC: Checkout', '7001', 'In Progress'));
  writeFileSync(join(covered, 'story.md'), issueMd('Pay with card', '7002', 'Done'));
  writeFileSync(join(covered, 'test-cases', 'TEST-7010-happy-path.md'), testMd({ key: '7010', components: 'Checkout' }));
  writeFileSync(join(covered, 'test-cases', 'TEST-7011-declined.md'), testMd({ key: '7011', status: 'Draft' }));
  writeFileSync(join(uncovered, 'story.md'), issueMd('Refund', '7003', 'Ready For QA'));
  writeFileSync(join(epicB, 'epic.md'), issueMd('EPIC: Search', '7004', 'Planning'));
  writeFileSync(join(bare, 'story.md'), issueMd('Filter', '7005', 'Backlog'));
  writeFileSync(join(epicC, 'epic.md'), issueMd('EPIC: Empty Shell', '7006', 'Planning'));
  writeFileSync(join(root, 'epics', '_orphans', 'tests', 'TEST-7040-loose.md'), testMd({ key: '7040', status: 'DEPRECATED' }));
  writeFileSync(join(root, 'bugs', 'BUG-7050-broken-total', 'bug.md'), issueMd('Broken total', '7050', 'Closed'));
  writeFileSync(join(root, 'bugs', 'BUG-7050-broken-total', 'test-cases', 'TEST-7051-regression.md'), testMd({ key: '7051', components: 'Checkout' }));

  return root;
}

describe('loadPbiTree + computeGaps', () => {
  const root = buildSyntheticTree();
  const model = loadPbiTree(root);
  if (!model) { throw new Error('synthetic tree failed to load'); }
  const gaps = computeGaps(model);

  test('materializes the Epic -> Story -> Test hierarchy', () => {
    expect(model.epics.map(e => e.key)).toEqual(['7001', '7004', '7006']);
    const checkout = model.epics[0];
    expect(checkout.title).toBe('Checkout');
    expect(checkout.stories).toHaveLength(2);
    expect(checkout.stories[0].tests.map(t => t.key)).toEqual(['7010', '7011']);
  });

  test('collects orphans and bug-covered tests separately', () => {
    expect(model.orphanTests.map(t => t.key)).toEqual(['7040']);
    expect(model.otherCoverables).toEqual([
      expect.objectContaining({ kind: 'bugs', key: '7050', title: 'Broken total' }),
    ]);
  });

  test('records the repo-relative path of each test file', () => {
    expect(model.orphanTests[0].relPath).toBe(join('epics', '_orphans', 'tests', 'TEST-7040-loose.md'));
  });

  test('flags the story with no test-cases', () => {
    expect(gaps.storiesWithoutTests.map(g => g.story.key)).toEqual(['7003', '7005']);
  });

  test('flags the epic whose stories have zero tests, not the covered one', () => {
    expect(gaps.epicsWithoutTests.map(e => e.key)).toEqual(['7004']);
  });

  test('flags the epic with no stories at all', () => {
    expect(gaps.epicsWithoutStories.map(e => e.key)).toEqual(['7006']);
  });

  test('counts component-less tests across stories, bugs and orphans', () => {
    expect(gaps.testsWithoutComponent.map(t => t.key).sort()).toEqual(['7011', '7040']);
  });

  test('groupByComponent pins the unassigned bucket first', () => {
    const groups = groupByComponent([
      ...model.epics.flatMap(e => e.stories.flatMap(s => s.tests)),
      ...model.orphanTests,
    ]);
    expect([...groups.keys()][0]).toBe('(no component)');
    expect(groups.get('Checkout')?.map(t => t.key)).toEqual(['7010']);
  });

  rmSync(root, { recursive: true, force: true });
});

describe('loadPbiTree on an empty or absent tree', () => {
  test('an absent root yields null, not a throw', () => {
    expect(loadPbiTree(join(tmpdir(), 'tests-map-does-not-exist'))).toBeNull();
  });

  test('a hollow tree (dirs but no synced issues) yields null', () => {
    const root = mkdtempSync(join(tmpdir(), 'tests-map-hollow-'));
    mkdirSync(join(root, 'epics'), { recursive: true });
    expect(loadPbiTree(root)).toBeNull();
    rmSync(root, { recursive: true, force: true });
  });
});
