import type { ResultDetail } from './port.ts';

import { describe, expect, it } from 'bun:test';

import { buildResultComment, COMMENT_HEADING, ERROR_MAX_LENGTH, hasResultMarker, resultMarker } from './results-comment.ts';

const base: ResultDetail = {
  caseId: '12345',
  outcome: 'PASSED',
  runId: 'run-1',
  executedAt: '2024-05-01T10:00:00.000Z',
  durationMs: 1200,
  reference: 'tests/e2e/checkout.spec.ts:42 › pays with a saved card',
  error: null,
};

describe('buildResultComment', () => {
  it('writes the heading, the field table and the idempotency marker, byte for byte', () => {
    expect(buildResultComment(base)).toBe([
      '## Automated test result (KATA)',
      '',
      '| Field | Value |',
      '| --- | --- |',
      '| Outcome | PASSED |',
      '| Run id | run-1 |',
      '| Executed at | 2024-05-01T10:00:00.000Z |',
      '| Duration | 1200 ms |',
      '| Test | tests/e2e/checkout.spec.ts:42 › pays with a saved card |',
      '| Error | - |',
      '',
      '<!-- kata-atc-result run=run-1 -->',
    ].join('\n'));
  });

  it('keeps the heading the contracts document', () => {
    expect(COMMENT_HEADING).toBe('## Automated test result (KATA)');
    expect(buildResultComment(base).startsWith(`${COMMENT_HEADING}\n`)).toBe(true);
  });

  it('ends with the marker of its own run, and only that marker', () => {
    const text = buildResultComment({ ...base, runId: 'run-10' });
    expect(text.endsWith('<!-- kata-atc-result run=run-10 -->')).toBe(true);
    expect(text.includes('<!-- kata-atc-result run=run-1 -->')).toBe(false);
  });

  it('renders a missing duration, reference and error as an unknown cell', () => {
    const text = buildResultComment({ ...base, durationMs: null, reference: null, error: null });
    expect(text).toContain('| Duration | - |');
    expect(text).toContain('| Test | - |');
    expect(text).toContain('| Error | - |');
  });

  it('renders a zero duration as a measurement, not as unknown', () => {
    expect(buildResultComment({ ...base, durationMs: 0 })).toContain('| Duration | 0 ms |');
  });

  it('trims a long error to 500 characters and says so', () => {
    const text = buildResultComment({ ...base, outcome: 'FAILED', error: 'x'.repeat(2000) });
    expect(ERROR_MAX_LENGTH).toBe(500);
    expect(text).toContain(`| Error | ${'x'.repeat(500)}... |`);
    expect(text.includes('x'.repeat(501))).toBe(false);
  });

  it('keeps a long error table-safe: newlines and pipes never break the row', () => {
    const text = buildResultComment({ ...base, outcome: 'FAILED', error: 'expected | got\nactual <div>' });
    expect(text).toContain('| Error | expected \\| got actual <div> |');
  });

  it('keeps the table shape when a cell carries the separator', () => {
    const text = buildResultComment({ ...base, reference: 'a | b' });
    expect(text).toContain('| Test | a \\| b |');
  });
});

describe('hasResultMarker', () => {
  it('finds the whole marker in a serialized comment list', () => {
    expect(hasResultMarker({ comments: [{ text: buildResultComment(base) }] }, 'run-1')).toBe(true);
  });

  it('reads the marker the server escaped as HTML entities', () => {
    expect(hasResultMarker({ comments: [{ text: '&lt;!-- kata-atc-result run=run-1 --&gt;' }] }, 'run-1')).toBe(true);
  });

  it('never matches a shorter run id that prefixes the recorded one', () => {
    expect(hasResultMarker({ comments: [{ text: resultMarker('run-10') }] }, 'run-1')).toBe(false);
    expect(hasResultMarker({ comments: [{ text: resultMarker('run-1') }] }, 'run-10')).toBe(false);
  });

  it('is false for an empty or missing comment list', () => {
    expect(hasResultMarker(null, 'run-1')).toBe(false);
    expect(hasResultMarker({ comments: [] }, 'run-1')).toBe(false);
  });
});
