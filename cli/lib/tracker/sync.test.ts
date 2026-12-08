// Unit tests (bun test cli/lib/tracker); Playwright never collects this file because every project sets its own testMatch.

import type { ResultDetail, ResultsPort } from './port.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';

import { resolveResults } from './index.ts';
import { TrackerError } from './port.ts';
import { buildResultDetails, readRunReport, syncResults } from './sync.ts';

interface Execution {
  testId: string
  methodName: string
  className: string
  status: 'PASS' | 'FAIL' | 'SKIP'
  error: string | null
  executedAt: string
  duration: number
  softFail: boolean
  playwrightTestId?: string
}

function run(testId: string, overrides: Partial<Execution> = {}): Execution {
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

function record(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'pw-1',
    title: 'creates an order',
    testStatus: 'FAILED',
    cause: 'timeout',
    error: 'Test timeout of 60000ms exceeded.',
    durationMs: 60000,
    atcIds: [],
    ...overrides,
  };
}

interface FakePort {
  port: ResultsPort
  written: ResultDetail[]
  maxInFlight: () => number
}

/** A port that records what it was handed; options prove a pool bound and a single-entry failure. */
function fakePort(options: { failFor?: string, refuseFor?: string, delayMs?: number } = {}): FakePort {
  const written: ResultDetail[] = [];
  let inFlight = 0;
  let peak = 0;
  const delay = options.delayMs ?? 2;

  const port: ResultsPort = {
    async recordResult(detail) {
      inFlight++;
      peak = Math.max(peak, inFlight);
      try {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (options.refuseFor === detail.caseId) {
          throw new TrackerError('refused', `${detail.caseId} is not a Test Case of this tracker`);
        }
        if (options.failFor === detail.caseId) {
          throw new Error('server said no');
        }
        written.push(detail);
        return { written: true, skipped: false, reason: null };
      }
      finally {
        inFlight--;
      }
    },
  };
  return { port, written, maxInFlight: () => peak };
}

const ENV = { AUTO_SYNC: 'true', TMS_PROVIDER: 'azure-devops', AZURE_DEVOPS_PROJECT: 'Contoso' };

describe('buildResultDetails', () => {
  it('writes one entry per case, carrying run id, duration, error, executedAt and a class.method reference', () => {
    expect(buildResultDetails({
      runId: 'run-1',
      results: {
        12345: [run('12345', { duration: 40, executedAt: '2026-02-02T00:00:00.000Z' })],
        12346: [run('12346', { status: 'FAIL', error: 'boom', className: 'CartPage', methodName: 'addItem' })],
      },
    })).toEqual([
      {
        caseId: '12345',
        outcome: 'PASSED',
        runId: 'run-1',
        durationMs: 40,
        executedAt: '2026-02-02T00:00:00.000Z',
        reference: 'LoginPage.loginSuccessfully',
        error: null,
      },
      {
        caseId: '12346',
        outcome: 'FAILED',
        runId: 'run-1',
        durationMs: 12,
        executedAt: '2026-01-01T00:00:00.000Z',
        reference: 'CartPage.addItem',
        error: 'boom',
      },
    ]);
  });

  it('aggregates executions: any FAIL => FAILED (with the failing error), else any PASS => PASSED, else NOT RUN', () => {
    const details = buildResultDetails({
      runId: 'r',
      results: {
        1: [run('1'), run('1', { status: 'FAIL', error: 'first' }), run('1', { status: 'FAIL', error: 'last fail' }), run('1')],
        2: [run('2', { status: 'SKIP' }), run('2')],
        3: [run('3', { status: 'SKIP' })],
        4: [],
      },
    });
    expect(details.map(d => [d.caseId, d.outcome])).toEqual([
      ['1', 'FAILED'],
      ['2', 'PASSED'],
      ['3', 'NOT RUN'],
    ]);
    expect(details[0].error).toBe('last fail');
  });

  it('names a case with no class as its method alone, and falls back to opts.runId', () => {
    const details = buildResultDetails({ results: { 1: [run('1', { className: '' })] } }, { runId: 'fallback' });
    expect(details[0].reference).toBe('loginSuccessfully');
    expect(details[0].runId).toBe('fallback');
  });

  it('refuses a report with no run id at all: without one the write cannot be idempotent', () => {
    expect(() => buildResultDetails({ results: { 1: [run('1')] } })).toThrow('no runId');
  });
});

describe('readRunReport', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sync-report-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function write(name: string, body: unknown): string {
    const path = join(dir, name);
    writeFileSync(path, typeof body === 'string' ? body : JSON.stringify(body));
    return path;
  }

  it('reads the report and its sibling test-outcomes.json as one run', () => {
    write('atc_results.json', { runId: 'r1', results: { 1: [run('1')] } });
    const read = readRunReport(join(dir, 'atc_results.json'));
    expect(read.problems).toEqual([]);
    expect(read.runId).toBe('r1');
    expect(Object.keys(read.results)).toEqual(['1']);
  });

  it('adds the ATC a failed test started but never recorded', () => {
    write('test-outcomes.json', { runId: 'r1', generatedAt: 'g', records: [record({ atcIds: ['1', '2'] })] });
    const read = readRunReport(join(dir, 'atc_results.json'));
    expect(read.problems).toEqual([]);
    expect(read.results['2'][0]).toMatchObject({ status: 'FAIL' });
  });

  it('names a malformed report instead of throwing', () => {
    const bad = write('atc_results.json', '{ not json');
    expect(readRunReport(bad).problems).toEqual([expect.stringContaining(`unreadable report ${bad}`)]);
    const shapeless = write('atc_results.json', '[1, 2]');
    expect(readRunReport(shapeless).problems).toEqual([expect.stringContaining('no results map')]);
  });

  it('names a test-outcomes record with no atcIds list instead of throwing later', () => {
    const outcomes = write('test-outcomes.json', { runId: 'r1', generatedAt: 'g', records: [{ id: 'pw-2', testStatus: 'FAILED' }] });
    expect(readRunReport(join(dir, 'atc_results.json')).problems).toEqual([
      `unreadable report ${outcomes} (a record has no atcIds list)`,
    ]);
  });

  it('refuses a report from another run than test-outcomes.json', () => {
    write('atc_results.json', { runId: 'r0', results: { 1: [run('1')] } });
    write('test-outcomes.json', { runId: 'r1', generatedAt: 'g', records: [] });
    const read = readRunReport(join(dir, 'atc_results.json'));
    expect(read.problems).toEqual([expect.stringContaining('stale report')]);
    expect(read.results).toEqual({});
  });
});

describe('syncResults: the gates, before any write', () => {
  let dir: string;
  let reportPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sync-gates-'));
    reportPath = join(dir, 'atc_results.json');
    writeFileSync(reportPath, JSON.stringify({ runId: 'run-1', results: { 1: [run('1')] } }));
    spyOn(console, 'log').mockImplementation(() => {});
    spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const method of ['log', 'warn', 'error'] as const) {
      (console[method] as unknown as { mockRestore: () => void }).mockRestore();
    }
  });

  it('AUTO_SYNC off => [SKIP], exit 0, nothing written', async () => {
    const fake = fakePort();
    for (const autoSync of [undefined, 'false', '']) {
      const result = await syncResults({ env: { ...ENV, AUTO_SYNC: autoSync }, reportPath, port: fake.port });
      expect(result.success).toBe(true);
      expect(result.message).toBe('Sync disabled');
      expect(fake.written).toEqual([]);
    }
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[SKIP] TMS sync is OFF'));
  });

  it('TMS_PROVIDER=none (or unset) => [SKIP], exit 0: the project has no tracker', async () => {
    const fake = fakePort();
    for (const provider of ['none', '']) {
      const result = await syncResults({ env: { ...ENV, TMS_PROVIDER: provider }, reportPath, port: fake.port });
      expect(result.success).toBe(true);
      expect(result.message).toBe('No provider configured');
    }
    expect(fake.written).toEqual([]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[SKIP] TMS_PROVIDER'));
  });

  it('a provider that is not a tracker at all FAILS by name, never a silent no-op', async () => {
    const fake = fakePort();
    const result = await syncResults({ env: { ...ENV, TMS_PROVIDER: 'gitlab' }, reportPath, port: fake.port });
    expect(result.success).toBe(false);
    expect(result.failed).toBe(1);
    expect(result.message).toContain('TMS_PROVIDER is "gitlab"');
    expect(result.message).toContain('azure-devops, jira, xray, none');
    expect(fake.written).toEqual([]);
  });

  it('an entry point that honours fewer providers names only those it honours', async () => {
    const fake = fakePort();
    const result = await syncResults({
      env: { ...ENV, TMS_PROVIDER: 'jira' },
      reportPath,
      port: fake.port,
      supported: ['azure-devops', 'none'],
    });
    expect(result.success).toBe(false);
    expect(result.message).toContain('supported: azure-devops, none');
    expect(fake.written).toEqual([]);
  });

  it('the Jira providers are honoured by the shared sync', async () => {
    const fake = fakePort();
    for (const provider of ['jira', 'xray']) {
      const result = await syncResults({ env: { ...ENV, TMS_PROVIDER: provider }, reportPath, port: fake.port });
      expect(result.success).toBe(true);
      expect(fake.written.at(-1)?.caseId).toBe('1');
    }
  });

  it('azure-devops without AZURE_DEVOPS_PROJECT fails with a clear message and no writes', async () => {
    const fake = fakePort();
    const result = await syncResults({ env: { ...ENV, AZURE_DEVOPS_PROJECT: '' }, reportPath, port: fake.port });
    expect(result.success).toBe(false);
    expect(result.message).toContain('AZURE_DEVOPS_PROJECT is not set');
    expect(fake.written).toEqual([]);
  });

  it('a malformed, stale or atcIds-less report is refused whole: no write at all', async () => {
    const fake = fakePort();
    writeFileSync(reportPath, JSON.stringify({ results: 5 }));
    const shapeless = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(shapeless.success).toBe(false);
    expect(shapeless.message).toContain('no results map');

    writeFileSync(reportPath, JSON.stringify({ runId: 'r0', results: { 1: [run('1')] } }));
    writeFileSync(join(dir, 'test-outcomes.json'), JSON.stringify({ runId: 'r1', generatedAt: 'g', records: [] }));
    const stale = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(stale.success).toBe(false);
    expect(stale.message).toContain('stale report');

    writeFileSync(reportPath, JSON.stringify({ runId: 'r1', results: { 1: [run('1')] } }));
    writeFileSync(join(dir, 'test-outcomes.json'), JSON.stringify({ runId: 'r1', generatedAt: 'g', records: [{ id: 'pw-1' }] }));
    const noAtcIds = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(noAtcIds.success).toBe(false);
    expect(noAtcIds.message).toContain('a record has no atcIds list');

    expect(fake.written).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Nothing was written back'));
  });

  it('no report: warns and exits ok locally, fails in CI, no writes', async () => {
    const absent = join(dir, 'absent', 'atc_results.json');
    const local = fakePort();
    expect((await syncResults({ env: ENV, reportPath: absent, port: local.port })).success).toBe(true);
    expect(local.written).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[WARN] ATC report file not found'));
    const ci = fakePort();
    expect((await syncResults({ env: { ...ENV, CI: 'true' }, reportPath: absent, port: ci.port })).success).toBe(false);
    expect(ci.written).toEqual([]);
  });

  it('logs the optional Azure DevOps test plan id without using it in any call', async () => {
    await syncResults({ env: { ...ENV, AZURE_DEVOPS_TEST_PLAN_ID: '42' }, reportPath, port: fakePort().port });
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('test plan 42'));
  });
});

describe('syncResults: the write-back through the port', () => {
  let dir: string;
  let reportPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'sync-write-'));
    reportPath = join(dir, 'atc_results.json');
    spyOn(console, 'log').mockImplementation(() => {});
    spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const method of ['log', 'warn', 'error'] as const) {
      (console[method] as unknown as { mockRestore: () => void }).mockRestore();
    }
  });

  function report(results: Record<string, Execution[]>, runId = 'run-1'): void {
    writeFileSync(reportPath, JSON.stringify({ runId, results }));
  }

  it('hands every case to the port once, with the aggregate verdict', async () => {
    report({ 1: [run('1')], 2: [run('2', { status: 'FAIL', error: 'boom' })] });
    const fake = fakePort();
    const result = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(result).toMatchObject({ success: true, written: 2, skipped: 0, failed: 0 });
    expect(fake.written.map(d => [d.caseId, d.outcome])).toEqual([['1', 'PASSED'], ['2', 'FAILED']]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[SUMMARY] Sync: 2 written, 0 skipped, 0 failed'));
  });

  it('writes nothing for a case whose every execution was skipped, and says so', async () => {
    report({ 9: [run('9', { status: 'SKIP' })] });
    const fake = fakePort();
    expect(await syncResults({ env: ENV, reportPath, port: fake.port })).toMatchObject({ success: true, written: 0, skipped: 1 });
    expect(fake.written).toEqual([]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('[SKIP] 9: every execution was skipped'));
  });

  it('a refusal on one case is a failure for it only: the others are still written', async () => {
    report({ 'PROJ-1': [run('PROJ-1')], 'PROJ-2': [run('PROJ-2')], 'PROJ-3': [run('PROJ-3')] });
    const fake = fakePort({ refuseFor: 'PROJ-2' });
    const result = await syncResults({ env: { ...ENV, TMS_PROVIDER: 'xray' }, reportPath, port: fake.port });
    expect(result).toMatchObject({ success: false, written: 2, failed: 1 });
    expect(result.message).toContain('Wrote 2, skipped 0, failed 1 of 3');
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('PROJ-2 is not a Test Case'));
  });

  it('keeps at most 4 write-backs in flight', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => String(100 + i));
    report(Object.fromEntries(ids.map(id => [id, [run(id)]])));
    const fake = fakePort();
    const result = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(result.written).toBe(12);
    expect(fake.maxInFlight()).toBeLessThanOrEqual(4);
    expect(fake.maxInFlight()).toBeGreaterThan(1);
  });

  it('one failing entry never cancels the others in the pool', async () => {
    const ids = ['201', '202', '203', '204', '205', '206'];
    report(Object.fromEntries(ids.map(id => [id, [run(id)]])));
    const fake = fakePort({ failFor: '203' });
    const result = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(result).toMatchObject({ success: false, written: 5, failed: 1 });
  });

  it('reports no results without opening a port when the report carries none', async () => {
    report({});
    const fake = fakePort();
    const result = await syncResults({ env: ENV, reportPath, port: fake.port });
    expect(result).toMatchObject({ success: true, written: 0 });
    expect(result.message).toBe('No results to sync');
    expect(console.log).toHaveBeenCalledWith('[WARN] No ATC results to sync');
  });
});

describe('resolveResults: the port a sync resolves from the configuration', () => {
  const transport = {
    jira: async <T>(): Promise<T> => ({}) as T,
    xray: async <T>(): Promise<T> => ({}) as T,
  };
  const jiraOptions = {
    jira: {
      transport,
      config: { jiraHost: 'https://acme.atlassian.net', projectKey: 'PROJ', catalogs: { workflows: null, fields: null, linkTypes: null } },
    },
    env: {},
  };

  it('answers the Jira results port for both modalities and for the env name xray', () => {
    for (const source of ['jira-xray', 'jira-native', 'xray']) {
      expect(typeof resolveResults(source, jiraOptions).recordResult).toBe('function');
    }
  });

  it('answers the Azure DevOps port from the caller it was given', () => {
    const call = async (): Promise<unknown> => ({});
    expect(typeof resolveResults('azure-devops', { call, project: 'Contoso' }).recordResult).toBe('function');
  });

  it('answers none and an empty value with a port that records nothing instead of throwing', async () => {
    for (const source of ['none', '']) {
      expect(await resolveResults(source, {}).recordResult({ caseId: '1', outcome: 'PASSED', runId: 'r', executedAt: 'e', durationMs: 1, reference: null, error: null })).toEqual({
        written: false,
        skipped: true,
        reason: 'no tracker is configured',
      });
    }
  });

  it('still refuses an unknown value by name, and the Jira stack it was not given', () => {
    expect(() => resolveResults('gitlab', {})).toThrow(/"gitlab" is not a tracker source/);
    expect(() => resolveResults('jira', {})).toThrow(/"jira" is not a tracker source/);
    expect(() => resolveResults('jira-xray', {})).toThrow(TrackerError);
  });
});
