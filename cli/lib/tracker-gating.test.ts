import { describe, expect, test } from 'bun:test';
import { resolveIssueTracker } from './issue-tracker.ts';
import { missingClisFor, skipTrackerPhase } from './tracker-gating.ts';

describe('skipTrackerPhase', () => {
  test.each([null, 'azure-devops', 'Azure DevOps', 'azure_devops', ''])('%p keeps the Azure DevOps phase on', (raw) => {
    expect(skipTrackerPhase(resolveIssueTracker(raw), false)).toBe(false);
  });

  test('github, none and an unknown tracker skip it, and INSTALL_SKIP_TRACKER skips it on any tracker', () => {
    expect(skipTrackerPhase('github', false)).toBe(true);
    expect(skipTrackerPhase('none', false)).toBe(true);
    // A value outside the enum never falls back to a tracker nobody chose (the removed `jira` lands here).
    expect(skipTrackerPhase(resolveIssueTracker('jira'), false)).toBe(true);
    expect(skipTrackerPhase(resolveIssueTracker('Linear'), false)).toBe(true);
    expect(skipTrackerPhase('azure-devops', true)).toBe(true);
  });
});

describe('missingClisFor', () => {
  const clis = { acli: 'missing', gh: 'missing', jq: 'ok' };

  test('gh is required on a GitHub board only, and a stale acli entry never counts', () => {
    expect(missingClisFor('github', clis)).toEqual(['gh']);
    expect(missingClisFor('azure-devops', clis)).toEqual([]);
    expect(missingClisFor('none', clis)).toEqual([]);
  });
});
