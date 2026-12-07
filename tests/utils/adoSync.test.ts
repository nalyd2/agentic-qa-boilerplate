// Unit tests (bun test tests/utils); Playwright never collects this file because every project sets its own testMatch.

import type { AtcRun } from '@utils/adoSync';
import type { OutcomeRecord } from '@utils/testOutcomes';
import type { AdoToolCaller } from '@/cli/lib/ado-mcp-client';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addUnfinishedAtcs,
  buildAdoResultEntries,
  buildCommentText,
  ERROR_MAX_LENGTH,
  readRunReport,
  resultMarker,
  syncResults,
  UNFINISHED_METHOD,
} from '@utils/adoSync';

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';

function run(testId: string, overrides: Partial<AtcRun> = {}): AtcRun {
  return {
    testId,
    methodName: 'loginSuccessfully',
    className: 'LoginPage',
    status: 'PASS',
    error: null,
    executedAt: '2026-01-01T00:00:00.000Z',
    duration: 12,
    softFail: false,
    ...overrides,
  };
}

function record(overrides: Partial<OutcomeRecord> = {}): OutcomeRecord {
  return {
    id: 'pw-1',
    title: 'creates an order',
    titlePath: ['', 'e2e', 'orders.test.ts', 'creates an order'],
    file: 'tests/e2e/orders.test.ts',
    line: 1,
    project: 'e2e',
    class: 'failed',
    testStatus: 'FAILED',
    cause: 'timeout',
    rootTestId: null,
    attempts: 1,
    flaky: false,
    durationMs: 60000,
    atcIds: [],
    knownDefect: null,
    skipReason: null,
    error: 'Test timeout of 60000ms exceeded.',
    actionItem: null,
    ...overrides,
  };
}

describe('buildAdoResultEntries', () => {
  it('writes one entry per Test Case, carrying run id, duration, error and executedAt', () => {
    const entries = buildAdoResultEntries({
      runId: 'run-1',
      results: {
        12345: [run('12345', { duration: 40, executedAt: '2026-02-02T00:00:00.000Z' })],
        12346: [run('12346', { status: 'FAIL', error: 'boom', className: 'CartPage', methodName: 'addItem' })],
      },
    });
    expect(entries).toEqual([
      {
        testCaseId: '12345',
        outcome: 'Passed',
        runId: 'run-1',
        className: 'LoginPage',
        methodName: 'loginSuccessfully',
        executions: 1,
        duration: 40,
        error: null,
        executedAt: '2026-02-02T00:00:00.000Z',
      },
      {
        testCaseId: '12346',
        outcome: 'Failed',
        runId: 'run-1',
        className: 'CartPage',
        methodName: 'addItem',
        executions: 1,
        duration: 12,
        error: 'boom',
        executedAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('aggregates executions: any FAIL => Failed (with the failing error), else any PASS => Passed, else NotExecuted', () => {
    const entries = buildAdoResultEntries({
      runId: 'r',
      results: {
        1: [run('1'), run('1', { status: 'FAIL', error: 'first' }), run('1', { status: 'FAIL', error: 'last fail' }), run('1')],
        2: [run('2', { status: 'SKIP' }), run('2')],
        3: [run('3', { status: 'SKIP' }), run('3', { status: 'SKIP' })],
      },
    });
    expect(entries.map(e => [e.testCaseId, e.outcome, e.executions])).toEqual([
      ['1', 'Failed', 4],
      ['2', 'Passed', 2],
      ['3', 'NotExecuted', 2],
    ]);
    expect(entries[0].error).toBe('last fail');
  });

  it('falls back to opts.runId and refuses a report with no run id at all', () => {
    expect(buildAdoResultEntries({ results: { 1: [run('1')] } }, { runId: 'fallback' })[0].runId).toBe('fallback');
    expect(() => buildAdoResultEntries({ results: { 1: [run('1')] } })).toThrow('no runId');
  });
});

describe('buildCommentText', () => {
  const base = buildAdoResultEntries({ runId: 'run-9', results: { 1: [run('1', { status: 'FAIL', error: 'a | b\nline2' })] } })[0];

  it('is a structured Markdown comment ending with the idempotency marker', () => {
    const text = buildCommentText(base);
    expect(text.startsWith('## Automated test result (KATA)\n')).toBe(true);
    expect(text).toContain('| Outcome | Failed |');
    expect(text).toContain('| Run id | run-9 |');
    expect(text).toContain('| Executed at | 2026-01-01T00:00:00.000Z |');
    expect(text).toContain('| Duration | 12 ms |');
    expect(text).toContain('| Test | LoginPage.loginSuccessfully |');
    expect(text).toContain('| Error | a \\| b line2 |');
    expect(text.endsWith('<!-- kata-atc-result run=run-9 -->')).toBe(true);
    expect(resultMarker('run-9')).toBe('<!-- kata-atc-result run=run-9 -->');
  });

  it('trims the error to 500 characters', () => {
    const text = buildCommentText({ ...base, error: 'x'.repeat(2000) });
    const cell = text.split('\n').find(l => l.startsWith('| Error | '))!;
    expect(cell).toBe(`| Error | ${'x'.repeat(ERROR_MAX_LENGTH)}... |`);
  });

  it('shows a dash when there is no error', () => {
    expect(buildCommentText({ ...base, error: null })).toContain('| Error | - |');
  });
});

interface Call { tool: string, args: Record<string, unknown> }

function fakeCaller(handlers: { type?: string, comments?: unknown, failOn?: string } = {}): { caller: AdoToolCaller, calls: Call[] } {
  const calls: Call[] = [];
  const caller: AdoToolCaller = async (tool, args) => {
    calls.push({ tool, args });
    if (handlers.failOn === tool) { throw new Error('server said no'); }
    if (tool === 'wit_work_item' && args.action === 'get') {
      return { id: Number(args.id), fields: { 'System.WorkItemType': handlers.type ?? 'Test Case', 'System.Title': 'T' } };
    }
    if (tool === 'wit_work_item' && args.action === 'list_comments') {
      return handlers.comments ?? { comments: [] };
    }
    return 'ok';
  };
  return { caller, calls };
}

interface ConcurrentCaller {
  caller: AdoToolCaller
  attempts: string[]
  maxInFlight: () => number
}

/** Records how many calls overlap, so a pool can be proven bounded; every call takes a tick. */
function concurrentCaller(options: { failCommentFor?: string } = {}): ConcurrentCaller {
  let inFlight = 0;
  let peak = 0;
  const attempts: string[] = [];
  const caller: AdoToolCaller = async (tool, args) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    const id = String(args.id ?? args.workItemId ?? '');
    attempts.push(`${tool}:${id}`);
    try {
      await new Promise(resolve => setTimeout(resolve, 2));
      if (tool === 'wit_work_item' && args.action === 'get') {
        return { id: Number(id), fields: { 'System.WorkItemType': 'Test Case', 'System.Title': 'T' } };
      }
      if (tool === 'wit_work_item' && args.action === 'list_comments') {
        return { comments: [] };
      }
      if (tool === 'wit_work_item_comment_write' && options.failCommentFor === id) {
        throw new Error('server said no');
      }
      return 'ok';
    }
    finally {
      inFlight--;
    }
  };
  return { caller, attempts, maxInFlight: () => peak };
}

describe('syncResults', () => {
  let dir: string;
  let reportPath: string;
  const env = { AUTO_SYNC: 'true', TMS_PROVIDER: 'azure-devops', AZURE_DEVOPS_PROJECT: 'Contoso' };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ado-sync-'));
    reportPath = join(dir, 'atc_results.json');
    spyOn(console, 'log').mockImplementation(() => {});
    spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    (console.log as unknown as { mockRestore: () => void }).mockRestore();
    (console.warn as unknown as { mockRestore: () => void }).mockRestore();
    (console.error as unknown as { mockRestore: () => void }).mockRestore();
  });

  function report(results: Record<string, AtcRun[]>, runId = 'run-1'): void {
    writeFileSync(reportPath, JSON.stringify({ runId, generatedAt: 'g', summary: {}, results }));
  }

  it('reads the project, checks the Test Case, checks comments, then adds the Markdown comment (exact tool calls)', async () => {
    report({ 12345: [run('12345')] });
    const { caller, calls } = fakeCaller();

    const result = await syncResults(caller, { env, reportPath });

    expect(result).toMatchObject({ success: true, written: 1, skipped: 0, failed: 0 });
    expect(calls).toEqual([
      { tool: 'wit_work_item', args: { action: 'get', project: 'Contoso', id: '12345', fields: ['System.WorkItemType', 'System.Title'] } },
      { tool: 'wit_work_item', args: { action: 'list_comments', project: 'Contoso', id: '12345' } },
      {
        tool: 'wit_work_item_comment_write',
        args: {
          action: 'add',
          project: 'Contoso',
          workItemId: 12345,
          format: 'Markdown',
          text: buildCommentText(buildAdoResultEntries({ runId: 'run-1', results: { 12345: [run('12345')] } })[0]),
        },
      },
    ]);
    expect(typeof calls[2].args.workItemId).toBe('number');
  });

  it('does not write when the marker for this run is already in the comments (also when the server escapes it)', async () => {
    report({ 12345: [run('12345')] });
    for (const comments of [
      { comments: [{ id: 1, text: 'x\n<!-- kata-atc-result run=run-1 -->' }] },
      { comments: [{ id: 1, text: '&lt;!-- kata-atc-result run=run-1 --&gt;' }] },
    ]) {
      const { caller, calls } = fakeCaller({ comments });
      const result = await syncResults(caller, { env, reportPath });
      expect(result).toMatchObject({ success: true, written: 0, skipped: 1 });
      expect(calls.map(c => c.tool)).toEqual(['wit_work_item', 'wit_work_item']);
    }
  });

  it('writes again when the existing marker belongs to another run', async () => {
    report({ 12345: [run('12345')] });
    const { caller, calls } = fakeCaller({ comments: { comments: [{ text: '<!-- kata-atc-result run=run-0 -->' }] } });
    expect((await syncResults(caller, { env, reportPath })).written).toBe(1);
    expect(calls.at(-1)?.tool).toBe('wit_work_item_comment_write');
  });

  it('never mistakes a run id that is a prefix of the recorded one, in either order', async () => {
    const cases = [
      { runId: 'run-1', recorded: 'run-10' },
      { runId: 'run-10', recorded: 'run-1' },
    ];
    for (const { runId, recorded } of cases) {
      report({ 12345: [run('12345')] }, runId);
      const { caller, calls } = fakeCaller({ comments: { comments: [{ id: 1, text: `<!-- kata-atc-result run=${recorded} -->` }] } });
      const result = await syncResults(caller, { env, reportPath });
      expect(result).toMatchObject({ success: true, written: 1, skipped: 0 });
      expect(calls.at(-1)?.tool).toBe('wit_work_item_comment_write');
    }
  });

  it('skips a work item that is not a Test Case, with a warning and no write', async () => {
    report({ 777: [run('777')] });
    const { caller, calls } = fakeCaller({ type: 'User Story' });
    const result = await syncResults(caller, { env, reportPath });
    expect(result).toMatchObject({ success: true, written: 0, skipped: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('"User Story", not a "Test Case"'));
  });

  it('AUTO_SYNC off => no calls, success', async () => {
    report({ 12345: [run('12345')] });
    for (const autoSync of [undefined, 'false', '']) {
      const { caller, calls } = fakeCaller();
      const result = await syncResults(caller, { env: { ...env, AUTO_SYNC: autoSync }, reportPath });
      expect(result.success).toBe(true);
      expect(calls).toEqual([]);
    }
  });

  it('TMS_PROVIDER=none (or unset) => no calls, success: the project has no tracker', async () => {
    report({ 12345: [run('12345')] });
    const { caller, calls } = fakeCaller();
    expect((await syncResults(caller, { env: { ...env, TMS_PROVIDER: 'none' }, reportPath })).success).toBe(true);
    expect((await syncResults(caller, { env: { ...env, TMS_PROVIDER: '' }, reportPath })).success).toBe(true);
    expect(calls).toEqual([]);
  });

  it('an explicitly configured provider this sync cannot honour FAILS by name, never a silent no-op', async () => {
    // A repo that ran the baseline with Jira must not get a green build and zero write-back.
    report({ 12345: [run('12345')] });
    const { caller, calls } = fakeCaller();
    const result = await syncResults(caller, { env: { ...env, TMS_PROVIDER: 'jira' }, reportPath });
    expect(result.success).toBe(false);
    expect(result.failed).toBe(1);
    expect(result.message).toContain('TMS_PROVIDER is "jira"');
    expect(result.message).toContain('supported: azure-devops, none');
    expect(calls).toEqual([]);
  });

  it('a missing AZURE_DEVOPS_PROJECT fails with a clear message and no calls', async () => {
    report({ 12345: [run('12345')] });
    const { caller, calls } = fakeCaller();
    const result = await syncResults(caller, { env: { ...env, AZURE_DEVOPS_PROJECT: '' }, reportPath });
    expect(result.success).toBe(false);
    expect(result.message).toContain('AZURE_DEVOPS_PROJECT is not set');
    expect(calls).toEqual([]);
  });

  it('rejects an id that is not digits => no calls, failure', async () => {
    report({ 'UPEX-101': [run('UPEX-101')], '12 3': [run('12 3')], '1e3': [run('1e3')] });
    const { caller, calls } = fakeCaller();
    const result = await syncResults(caller, { env, reportPath });
    expect(result).toMatchObject({ success: false, written: 0, failed: 3 });
    expect(calls).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"UPEX-101"'));
  });

  it('syncs the valid ids even when another id is rejected', async () => {
    report({ 'UPEX-101': [run('UPEX-101')], '5': [run('5')] });
    const { caller, calls } = fakeCaller();
    const result = await syncResults(caller, { env, reportPath });
    expect(result).toMatchObject({ success: false, written: 1, failed: 1 });
    expect(calls.every(c => c.args.id === '5' || c.args.workItemId === 5)).toBe(true);
  });

  it('writes nothing for an ATC whose every execution was skipped', async () => {
    report({ 9: [run('9', { status: 'SKIP' })] });
    const { caller, calls } = fakeCaller();
    expect(await syncResults(caller, { env, reportPath })).toMatchObject({ success: true, written: 0, skipped: 1 });
    expect(calls).toEqual([]);
  });

  it('a tool error on one Test Case is a failure for it only', async () => {
    report({ 1: [run('1')], 2: [run('2')] });
    const { caller, calls } = fakeCaller({ failOn: 'wit_work_item_comment_write' });
    const result = await syncResults(caller, { env, reportPath });
    expect(result).toMatchObject({ success: false, written: 0, failed: 2 });
    expect(calls.filter(c => c.tool === 'wit_work_item_comment_write')).toHaveLength(2);
  });

  it('keeps at most 4 write-backs in flight, with one verdict each', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => String(100 + i));
    report(Object.fromEntries(ids.map(id => [id, [run(id)]])));
    const { caller, attempts, maxInFlight } = concurrentCaller();

    const result = await syncResults(caller, { env, reportPath });

    expect(result).toMatchObject({ success: true, written: 12, skipped: 0, failed: 0 });
    expect(maxInFlight()).toBeLessThanOrEqual(4);
    expect(maxInFlight()).toBeGreaterThan(1);
    expect(attempts.filter(c => c.startsWith('wit_work_item_comment_write:'))).toHaveLength(12);
  });

  it('one failing entry never cancels the others in the pool', async () => {
    const ids = ['201', '202', '203', '204', '205', '206'];
    report(Object.fromEntries(ids.map(id => [id, [run(id)]])));
    const { caller, attempts } = concurrentCaller({ failCommentFor: '203' });

    const result = await syncResults(caller, { env, reportPath });

    expect(result).toMatchObject({ success: false, written: 5, failed: 1 });
    expect(attempts.filter(c => c.startsWith('wit_work_item_comment_write:'))).toHaveLength(6);
  });

  it('a test-outcomes record without atcIds is a named problem, not a throw', async () => {
    report({ 1: [run('1')] });
    writeFileSync(
      join(dir, 'test-outcomes.json'),
      JSON.stringify({ runId: 'run-1', generatedAt: 'g', records: [{ id: 'pw-1', title: 't', testStatus: 'FAILED', class: 'failed' }] }),
    );
    const { caller, calls } = fakeCaller();

    const result = await syncResults(caller, { env, reportPath });

    expect(result.success).toBe(false);
    expect(result.message).toBe(`unreadable report ${join(dir, 'test-outcomes.json')} (a record has no atcIds list)`);
    expect(calls).toEqual([]);
  });

  it('logs the optional test plan id without using it in any call', async () => {
    report({ 1: [run('1')] });
    const { caller, calls } = fakeCaller();
    await syncResults(caller, { env: { ...env, AZURE_DEVOPS_TEST_PLAN_ID: '42' }, reportPath });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('test plan 42'));
    expect(JSON.stringify(calls)).not.toContain('"planId"');
  });

  it('no report: warns and exits ok locally, fails in CI, no calls', async () => {
    const local = fakeCaller();
    expect((await syncResults(local.caller, { env, reportPath })).success).toBe(true);
    expect(local.calls).toEqual([]);
    const ci = fakeCaller();
    expect((await syncResults(ci.caller, { env: { ...env, CI: 'true' }, reportPath })).success).toBe(false);
    expect(ci.calls).toEqual([]);
  });

  it('a stale report (another run than test-outcomes.json) is refused, no calls', async () => {
    report({ 1: [run('1')] }, 'r0');
    writeFileSync(join(dir, 'test-outcomes.json'), JSON.stringify({ runId: 'r1', generatedAt: 'g', records: [] }));
    const { caller, calls } = fakeCaller();
    const result = await syncResults(caller, { env, reportPath });
    expect(result.success).toBe(false);
    expect(result.message).toContain('stale report');
    expect(calls).toEqual([]);
  });
});

describe('an ATC that never finished is recorded as Failed', () => {
  it('adds a FAIL for an ATC a failed test started but never recorded', () => {
    const merged = addUnfinishedAtcs(
      { 7121: [run('7121', { playwrightTestId: 'pw-1' })] },
      { generatedAt: '2026-01-01T00:00:00.000Z', records: [record({ atcIds: ['7121', '7122'] })] },
    );
    expect(merged['7121']).toHaveLength(1);
    expect(merged['7122'][0]).toMatchObject({ status: 'FAIL', methodName: UNFINISHED_METHOD, playwrightTestId: 'pw-1' });
    const entries = buildAdoResultEntries({ runId: 'r', results: merged });
    expect(entries.find(e => e.testCaseId === '7122')).toMatchObject({ outcome: 'Failed' });
    expect(entries.find(e => e.testCaseId === '7122')?.error).toContain('ATC did not finish');
  });

  it('ties a finished execution to its own test: a pass elsewhere does not cover the hang', () => {
    const merged = addUnfinishedAtcs(
      { 7123: [run('7123', { playwrightTestId: 'pw-other' })] },
      { generatedAt: 'g', records: [record({ id: 'pw-1', atcIds: ['7123'] })] },
    );
    expect(buildAdoResultEntries({ runId: 'r', results: merged })).toEqual([expect.objectContaining({ testCaseId: '7123', outcome: 'Failed' })]);
  });

  it('ignores passed and skipped tests', () => {
    expect(addUnfinishedAtcs({}, {
      generatedAt: 'g',
      records: [
        record({ class: 'passed', testStatus: 'PASSED', atcIds: ['7124'] }),
        record({ class: 'skipped', testStatus: 'NOT RUN', atcIds: ['7125'] }),
      ],
    })).toEqual({});
  });
});

describe('readRunReport: one run, read whole or refused', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ado-run-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function write(name: string, body: unknown): string {
    const path = join(dir, name);
    writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body));
    return path;
  }

  it('uses the sibling test-outcomes.json, even with no atc_results.json, and its run id', () => {
    write('test-outcomes.json', { runId: 'r1', generatedAt: 'g', records: [record({ atcIds: ['7131'] })] });
    const read = readRunReport(join(dir, 'atc_results.json'));
    expect(read.problems).toEqual([]);
    expect(read.runId).toBe('r1');
    expect(Object.keys(read.results)).toEqual(['7131']);
  });

  it('names a malformed report instead of throwing', () => {
    const bad = write('atc_results.json', '{ not json');
    expect(readRunReport(bad).problems).toEqual([expect.stringContaining(`unreadable report ${bad}`)]);
    const shapeless = write('atc_results.json', '[1, 2]');
    expect(readRunReport(shapeless).problems).toEqual([expect.stringContaining('no results map')]);
  });

  it('names a test-outcomes record with no atcIds list instead of throwing later', () => {
    const outcomes = write('test-outcomes.json', {
      runId: 'r1',
      generatedAt: 'g',
      records: [record({ atcIds: ['1'] }), { id: 'pw-2', testStatus: 'FAILED', class: 'failed' }],
    });
    expect(readRunReport(join(dir, 'atc_results.json')).problems).toEqual([
      `unreadable report ${outcomes} (a record has no atcIds list)`,
    ]);
  });
});
