/**
 * `agents:setup` asks for the tracker, and the tracker is a SELECTION (tracker-port S3/T6):
 * the walk must not write free text into `.agents/project.yaml` and leave the doctor to
 * discover it later. What is pinned here:
 *
 *   - an unknown answer re-prompts and names every accepted id;
 *   - an accepted answer is written as its canonical id (`JIRA` -> `jira`);
 *   - the non-interactive path still seeds `issue_tracker` from `ISSUE_TRACKER`, and an
 *     unknown value there fails by name instead of landing in the yaml.
 */

import { afterEach, describe, expect, test } from 'bun:test';

import { FLAT_FIELDS, promptFlatField, validateField } from './agents-setup.ts';

const originalStderrWrite = process.stderr.write.bind(process.stderr);
const stderrLines: string[] = [];

afterEach(() => {
  process.stderr.write = originalStderrWrite;
  stderrLines.length = 0;
});

function captureStderr(): void {
  process.stderr.write = (chunk: string | Uint8Array): boolean => {
    stderrLines.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
    return true;
  };
}

const TRACKER_FIELD = FLAT_FIELDS.find(field => field.key === 'issue_tracker')!;

describe('agents:setup tracker field', () => {
  test('the field is the selection, seeded from ISSUE_TRACKER in non-interactive mode', () => {
    expect(TRACKER_FIELD).toEqual({ section: 'issue_tracker', key: 'issue_tracker', envVar: 'ISSUE_TRACKER', validator: 'issue_tracker' });
  });

  test.each([
    ['jira', 'jira'],
    ['JIRA', 'jira'],
    [' azure-devops ', 'azure-devops'],
    ['Azure DevOps', 'azure-devops'],
    ['github', 'github'],
    ['none', 'none'],
  ])('answer %p is accepted as %p', (raw, expected) => {
    expect(validateField('issue_tracker', raw)).toEqual({ ok: true, value: expected });
  });

  test.each(['linear', 'Jira Cloud', 'gitlab'])('answer %p is rejected and every accepted id is named', (raw) => {
    const result = validateField('issue_tracker', raw);
    expect(result.ok).toBe(false);
    expect(result.error).toContain(`"${raw.trim()}" is not one of`);
    for (const id of ['jira', 'azure-devops', 'github', 'none']) {
      expect(result.error).toContain(id);
    }
  });

  test('an unknown answer is re-asked until it is one of the four ids', async () => {
    captureStderr();
    const asked: string[] = [];
    const answers = ['linear', 'jira'];
    const value = await promptFlatField(TRACKER_FIELD, '', null, [], async (message) => {
      asked.push(message);
      return answers.shift()!;
    });

    expect(value).toBe('jira');
    expect(asked).toHaveLength(2);
    const errors = stderrLines.join('');
    expect(errors).toContain('"linear" is not one of');
    expect(errors).toContain('jira | azure-devops | github | none');
  });

  test('an accepted answer is asked once, canonicalised', async () => {
    captureStderr();
    const asked: string[] = [];
    const value = await promptFlatField(TRACKER_FIELD, '', null, [], async (message) => {
      asked.push(message);
      return 'Azure DevOps';
    });

    expect(value).toBe('azure-devops');
    expect(asked).toHaveLength(1);
    expect(stderrLines.join('')).toBe('');
  });

  test('an empty answer still means "kept as null" and asks nothing twice', async () => {
    const asked: string[] = [];
    const value = await promptFlatField(TRACKER_FIELD, '', null, [], async (message) => {
      asked.push(message);
      return '';
    });

    expect(value).toBeNull();
    expect(asked).toHaveLength(1);
  });
});
