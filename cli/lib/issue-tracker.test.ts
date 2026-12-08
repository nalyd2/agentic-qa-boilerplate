import { describe, expect, test } from 'bun:test';

import { describeIssueTracker, ISSUE_TRACKERS, issueTrackerOf, parseGhAuthStatus, readIssueTrackerValue, resolveIssueTracker, validateIssueTrackerAnswer } from './issue-tracker.ts';

describe('resolveIssueTracker', () => {
  test.each([
    [null, 'azure-devops'],
    [undefined, 'azure-devops'],
    ['', 'azure-devops'],
    ['   ', 'azure-devops'],
    ['azure-devops', 'azure-devops'],
    ['Azure DevOps', 'azure-devops'],
    ['AZURE_DEVOPS', 'azure-devops'],
    ['jira', 'jira'],
    ['Jira', 'jira'],
    [' JIRA ', 'jira'],
    ['github', 'github'],
    ['GitHub', 'github'],
    [' GITHUB ', 'github'],
    ['none', 'none'],
    ['None', 'none'],
  ] as const)('%p resolves to %p', (raw, expected) => {
    expect(resolveIssueTracker(raw)).toBe(expected);
  });

  test('a non-string value is not a tracker: it resolves to none and is flagged, never to a tracker nobody chose', () => {
    expect(describeIssueTracker(42)).toEqual({ tracker: 'none', raw: '42', recognized: false });
    expect(describeIssueTracker(true)).toEqual({ tracker: 'none', raw: 'true', recognized: false });
    expect(describeIssueTracker({ github: true })).toEqual({ tracker: 'none', raw: '{"github":true}', recognized: false });
    expect(resolveIssueTracker(42)).toBe('none');
  });

  test('text outside the enum never falls back to a tracker: it resolves to none and is flagged as unrecognized', () => {
    expect(describeIssueTracker('GitHub Issues')).toEqual({ tracker: 'none', raw: 'GitHub Issues', recognized: false });
    expect(describeIssueTracker('Linear')).toEqual({ tracker: 'none', raw: 'Linear', recognized: false });
    expect(describeIssueTracker('Azure DevOps')).toEqual({ tracker: 'azure-devops', raw: 'Azure DevOps', recognized: true });
    expect(describeIssueTracker(null)).toEqual({ tracker: 'azure-devops', raw: null, recognized: true });
  });

  test('both provider ids are recognized, and text outside the enum is still named, never guessed', () => {
    for (const raw of ['jira', 'Jira', ' JIRA ']) {
      expect(describeIssueTracker(raw)).toEqual({ tracker: 'jira', raw, recognized: true });
    }
    for (const raw of ['Jira Cloud', 'Atlassian Jira (company-managed)', 'Linear', 'GitHub Issues', 'ado']) {
      expect(describeIssueTracker(raw)).toEqual({ tracker: 'none', raw, recognized: false });
    }
    expect(ISSUE_TRACKERS).toEqual(['jira', 'azure-devops', 'github', 'none']);
    expect((ISSUE_TRACKERS as readonly string[]).includes('jira')).toBe(true);
    expect((ISSUE_TRACKERS as readonly string[]).includes('azure-devops')).toBe(true);
  });
});

describe('validateIssueTrackerAnswer', () => {
  test('the enum, any case or spelling, is written as its lower-case id', () => {
    expect(validateIssueTrackerAnswer(' GitHub ')).toEqual({ ok: true, value: 'github' });
    expect(validateIssueTrackerAnswer('Azure DevOps')).toEqual({ ok: true, value: 'azure-devops' });
    expect(validateIssueTrackerAnswer(' Jira ')).toEqual({ ok: true, value: 'jira' });
    expect(validateIssueTrackerAnswer('none')).toEqual({ ok: true, value: 'none' });
  });

  test('text outside the enum is refused with the enum named, never written', () => {
    expect(validateIssueTrackerAnswer('Linear')).toEqual({ ok: false, error: '"Linear" is not one of jira | azure-devops | github | none.' });
    expect(validateIssueTrackerAnswer('Jira Cloud')).toEqual({ ok: false, error: '"Jira Cloud" is not one of jira | azure-devops | github | none.' });
    expect(validateIssueTrackerAnswer('GitHub Issues').ok).toBe(false);
    expect(validateIssueTrackerAnswer('  ')).toEqual({ ok: false, error: 'Cannot be empty.' });
  });
});

describe('readIssueTrackerValue', () => {
  const yaml = (leaf: string): string => `project:\n  project_name: x\n\nissue_tracker:\n${leaf}\n  issue_tracker_cli: gh\n  github:\n    issue_tracker: decoy\n\ntesting:\n  issue_tracker: decoy\n`;

  test('reads the leaf of the issue_tracker block only', () => {
    expect(readIssueTrackerValue(yaml('  issue_tracker: github'))).toBe('github');
    expect(readIssueTrackerValue(yaml('  issue_tracker: \'GitHub\' # picked by bun setup'))).toBe('GitHub');
    expect(readIssueTrackerValue(yaml('  issue_tracker: "Azure DevOps"'))).toBe('Azure DevOps');
  });

  test('null, ~, empty and a missing block read as null', () => {
    expect(readIssueTrackerValue(yaml('  issue_tracker: null # TODO: fill per project'))).toBeNull();
    expect(readIssueTrackerValue(yaml('  issue_tracker: ~'))).toBeNull();
    expect(readIssueTrackerValue(yaml('  issue_tracker:'))).toBeNull();
    expect(readIssueTrackerValue('project:\n  project_name: x\n')).toBeNull();
    expect(readIssueTrackerValue('')).toBeNull();
  });

  test('issueTrackerOf resolves what it reads', () => {
    expect(issueTrackerOf(yaml('  issue_tracker: none')).tracker).toBe('none');
    expect(issueTrackerOf(yaml('  issue_tracker: null')).tracker).toBe('azure-devops');
    expect(issueTrackerOf(yaml('  issue_tracker: jira'))).toEqual({ tracker: 'jira', raw: 'jira', recognized: true });
    expect(issueTrackerOf(yaml('  issue_tracker: Linear'))).toEqual({ tracker: 'none', raw: 'Linear', recognized: false });
  });
});

describe('parseGhAuthStatus', () => {
  const two = [
    'github.com',
    '  ✓ Logged in to github.com account first (keyring)',
    '  - Active account: false',
    '  - Token scopes: \'gist\', \'project\', \'repo\'',
    '',
    '  ✓ Logged in to github.com account second (keyring)',
    '  - Active account: true',
    '  - Git operations protocol: https',
    '  - Token scopes: \'gist\', \'read:org\', \'repo\', \'workflow\'',
  ].join('\n');

  test('reads the active account, not the first one', () => {
    expect(parseGhAuthStatus(two)).toEqual({ account: 'second', scopes: ['gist', 'read:org', 'repo', 'workflow'], hasProjectScope: false });
  });

  test('sees the project scope on the active account', () => {
    const out = two.replace('\'read:org\', \'repo\', \'workflow\'', '\'project\', \'repo\'');
    expect(parseGhAuthStatus(out).hasProjectScope).toBe(true);
  });

  test('a single account without the Active line is the active one', () => {
    const out = 'github.com\n  ✓ Logged in to github.com account solo (oauth_token)\n  - Token scopes: \'project\', \'repo\'\n';
    expect(parseGhAuthStatus(out)).toEqual({ account: 'solo', scopes: ['project', 'repo'], hasProjectScope: true });
  });

  test('no scope line (an env token) and no session read as unknown', () => {
    expect(parseGhAuthStatus('github.com\n  ✓ Logged in to github.com account ci (GH_TOKEN)\n  - Active account: true\n')).toEqual({ account: 'ci', scopes: null, hasProjectScope: null });
    expect(parseGhAuthStatus('You are not logged into any GitHub hosts. To log in, run: gh auth login')).toEqual({ account: null, scopes: null, hasProjectScope: null });
  });

  test('a failed account block is its own block, and a failed active account reads as signed out', () => {
    const out = [
      'github.com',
      '  ✓ Logged in to github.com account good (keyring)',
      '  - Active account: false',
      '  - Token scopes: \'project\'',
      '',
      '  X Failed to log in to github.com account bad (keyring)',
      '  - Active account: true',
      '  - The token in keyring is invalid.',
    ].join('\n');
    expect(parseGhAuthStatus(out)).toEqual({ account: null, scopes: null, hasProjectScope: null });
  });

  test('stderr-only output (older gh) parses the same', () => {
    const stderrOnly = '\ngithub.com\n  ✓ Logged in to github.com account solo (keyring)\n  - Active account: true\n  - Token scopes: \'project\'\n';
    expect(parseGhAuthStatus(stderrOnly).hasProjectScope).toBe(true);
  });

  test('another host does not count', () => {
    const out = 'ghe.acme.dev\n  ✓ Logged in to ghe.acme.dev account x (keyring)\n  - Active account: true\n  - Token scopes: \'project\'\n';
    expect(parseGhAuthStatus(out).hasProjectScope).toBeNull();
  });
});
