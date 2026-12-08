import { describe, expect, test } from 'bun:test';
import { resolveIssueTracker } from './issue-tracker.ts';
import { missingClisFor, skipTrackerPhase } from './tracker-gating.ts';

describe('skipTrackerPhase', () => {
  test.each([null, 'azure-devops', 'Azure DevOps', 'azure_devops', '', 'jira', 'Jira'])('%p keeps the tracker phase on', (raw) => {
    expect(skipTrackerPhase(resolveIssueTracker(raw), false)).toBe(false);
  });

  test('none and github skip it, and INSTALL_SKIP_TRACKER skips it on any tracker', () => {
    expect(skipTrackerPhase('none', false)).toBe(true);
    // A GitHub project's readiness is the `gh` row of the preflight, not this phase.
    expect(skipTrackerPhase('github', false)).toBe(true);
    expect(skipTrackerPhase('jira', true)).toBe(true);
    expect(skipTrackerPhase('azure-devops', true)).toBe(true);
  });

  test('a value outside the enum never runs the phase: it resolves to none, so it skips', () => {
    expect(skipTrackerPhase(resolveIssueTracker('Linear'), false)).toBe(true);
    expect(skipTrackerPhase(resolveIssueTracker('Jira Cloud'), false)).toBe(true);
  });
});

describe('missingClisFor', () => {
  const clis = { acli: 'missing', gh: 'missing', jq: 'ok' };

  test('acli is a Jira requirement only, gh a GitHub one, and Azure DevOps needs neither', () => {
    expect(missingClisFor('jira', clis)).toEqual(['acli']);
    expect(missingClisFor('github', clis)).toEqual(['gh']);
    expect(missingClisFor('azure-devops', clis)).toEqual([]);
    expect(missingClisFor('none', clis)).toEqual([]);
  });

  test('a CLI the selection does not ask for is never reported', () => {
    expect(missingClisFor('jira', { acli: 'ok', gh: 'missing' })).toEqual([]);
    expect(missingClisFor('azure-devops', { acli: 'missing', gh: 'missing' })).toEqual([]);
    expect(missingClisFor('none', { acli: 'missing', gh: 'missing' })).toEqual([]);
  });
});
