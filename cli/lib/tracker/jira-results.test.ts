// Unit tests (bun test cli/lib/tracker): a fake fetch stands in for Xray Cloud and Jira REST, so no test opens a socket.

import type { ResultDetail } from './port.ts';
import { describe, expect, it } from 'bun:test';

import { createJiraResults } from './jira-results.ts';
import { TrackerError } from './port.ts';

interface Call {
  url: string
  method: string
  body: unknown
  headers: Record<string, string>
}

type Handler = (call: Call) => { status?: number, body?: unknown } | Promise<{ status?: number, body?: unknown }>;

/** A fetch that never touches the network; every call is recorded and answered by `handler`. */
function fakeFetch(handler: Handler): { fetch: typeof fetch, calls: Call[] } {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const call: Call = {
      url: String(input),
      method: init.method ?? 'GET',
      body: init.body === undefined ? null : JSON.parse(String(init.body)),
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const answer = await handler(call);
    const payload = answer.body === undefined ? null : JSON.stringify(answer.body);
    return new Response(payload, { status: answer.status ?? (payload === null ? 204 : 200) });
  };
  return { fetch: impl as typeof fetch, calls };
}

function detail(overrides: Partial<ResultDetail> = {}): ResultDetail {
  return {
    caseId: 'PROJ-1',
    outcome: 'PASSED',
    runId: 'run-1',
    executedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 12,
    reference: 'LoginPage.loginSuccessfully',
    error: null,
    ...overrides,
  };
}

const XRAY = { clientId: 'cid', clientSecret: 'secret', projectKey: 'PROJ', testExecutionKey: 'PROJ-99', testPlanKey: '' };
const JIRA = { url: 'https://acme.atlassian.net', user: 'qa@acme.test', apiToken: 'token', testStatusField: 'customfield_10001' };
const RUN = { environment: 'staging', buildId: '42' };

/** Answers the Xray Cloud auth + import endpoints and the Jira REST reads, so a test states only its own deviation. */
function xrayHandler(overrides: Handler | null = null): Handler {
  return async (call) => {
    const custom = overrides === null ? null : await overrides(call);
    if (custom !== null) { return custom; }
    if (call.url.endsWith('/api/v2/authenticate')) { return { body: 'xray-token' }; }
    if (call.url.endsWith('/api/v2/import/execution')) { return { body: { key: 'PROJ-100' } }; }
    if (call.url.includes('/rest/api/3/issue/') && call.url.endsWith('fields=issuetype')) {
      return { body: { fields: { issuetype: { name: 'Test Execution' } } } };
    }
    return { body: {} };
  };
}

describe('createJiraResults: the xray modality', () => {
  it('authenticates once, then imports into the configured Test Execution', async () => {
    const fake = fakeFetch(xrayHandler());
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, jira: JIRA, run: RUN, fetch: fake.fetch });

    expect(await port.recordResult(detail())).toEqual({ written: true, skipped: false, reason: null });
    expect(await port.recordResult(detail({ caseId: 'PROJ-2', outcome: 'FAILED', error: 'boom' })))
      .toEqual({ written: true, skipped: false, reason: null });

    expect(fake.calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'GET https://acme.atlassian.net/rest/api/3/issue/PROJ-99?fields=issuetype',
      'POST https://xray.cloud.getxray.app/api/v2/authenticate',
      'POST https://xray.cloud.getxray.app/api/v2/import/execution',
      'POST https://xray.cloud.getxray.app/api/v2/import/execution',
    ]);
    expect(fake.calls[1].body).toEqual({ client_id: 'cid', client_secret: 'secret' });
    expect(fake.calls[2].headers.Authorization).toBe('Bearer xray-token');
    expect(fake.calls[2].body).toEqual({
      testExecutionKey: 'PROJ-99',
      tests: [
        {
          testKey: 'PROJ-1',
          status: 'PASSED',
          comment: expect.stringContaining('KATA ATC: LoginPage.loginSuccessfully'),
        },
      ],
    });
    const failed = (fake.calls[3].body as { tests: { testKey: string, status: string, comment: string }[] }).tests[0];
    expect(failed.testKey).toBe('PROJ-2');
    expect(failed.status).toBe('FAILED');
    expect(failed.comment).toContain('Error:\nboom');
  });

  it('mints ONE Test Execution when no execution key is set, and puts every later result in it', async () => {
    const fake = fakeFetch(xrayHandler());
    const port = createJiraResults({
      modality: 'jira-xray',
      xray: { ...XRAY, testExecutionKey: '', testPlanKey: 'PROJ-7' },
      run: RUN,
      fetch: fake.fetch,
    });

    await port.recordResult(detail());
    await port.recordResult(detail({ caseId: 'PROJ-2' }));

    const imports = fake.calls.filter(c => c.url.endsWith('/import/execution'));
    expect(imports).toHaveLength(2);
    expect(imports[0].body).toMatchObject({
      info: {
        project: 'PROJ',
        summary: 'RTR: Build#42: Regression Testing',
        testEnvironments: ['staging'],
        testPlanKey: 'PROJ-7',
      },
      tests: [{ testKey: 'PROJ-1', status: 'PASSED' }],
    });
    expect((imports[0].body as { testExecutionKey?: string }).testExecutionKey).toBeUndefined();
    expect(imports[1].body).toMatchObject({ testExecutionKey: 'PROJ-100', tests: [{ testKey: 'PROJ-2' }] });
  });

  it('refuses a Test Execution key that is a Test Plan, before spending an import on it', async () => {
    const fake = fakeFetch(async call => (call.url.endsWith('fields=issuetype')
      ? { body: { fields: { issuetype: { name: 'Test Plan' } } } }
      : { body: 'xray-token' }));
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, jira: JIRA, run: RUN, fetch: fake.fetch });

    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('PROJ-99');
    expect(error.message).toContain('Test Execution');
    expect(fake.calls.map(c => c.url)).toEqual(['https://acme.atlassian.net/rest/api/3/issue/PROJ-99?fields=issuetype']);
  });

  it('imports anyway when the target is a plain Test, and when its type cannot be read', async () => {
    for (const answer of [
      { body: { fields: { issuetype: { name: 'Test' } } } },
      { status: 401, body: {} },
    ]) {
      const fake = fakeFetch(async call => (call.url.endsWith('fields=issuetype')
        ? answer
        : call.url.endsWith('/authenticate') ? { body: 'xray-token' } : { body: { key: 'PROJ-100' } }));
      const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, jira: JIRA, run: RUN, fetch: fake.fetch });
      expect(await port.recordResult(detail())).toEqual({ written: true, skipped: false, reason: null });
    }
  });

  it('reports a refused authentication as unavailable, never a silent skip', async () => {
    const fake = fakeFetch(async call => (call.url.endsWith('fields=issuetype')
      ? { body: { fields: { issuetype: { name: 'Test Execution' } } } }
      : { status: 401, body: { error: 'bad credentials' } }));
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, jira: JIRA, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('authentication failed');
  });

  it('reports a refused import as unavailable, naming the case', async () => {
    const fake = fakeFetch(async call => (call.url.endsWith('/authenticate')
      ? { body: 'xray-token' }
      : call.url.endsWith('/import/execution') ? { status: 400, body: { error: 'no such test' } } : { body: { fields: { issuetype: { name: 'Test Execution' } } } }));
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('PROJ-1');
    expect(error.message).toContain('no such test');
  });

  it('refuses an id that is not a Jira key before any call', async () => {
    const fake = fakeFetch(xrayHandler());
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail({ caseId: '12345' })));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"12345"');
    expect(fake.calls).toEqual([]);
  });

  it('refuses a missing run id: without one the write is not identifiable', async () => {
    const fake = fakeFetch(xrayHandler());
    const port = createJiraResults({ modality: 'jira-xray', xray: XRAY, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail({ runId: '' })));
    expect(error.code).toBe('refused');
    expect(fake.calls).toEqual([]);
  });
});

describe('createJiraResults: the jira-native modality', () => {
  it('writes the test_status field, then the ADF execution comment', async () => {
    const fake = fakeFetch(async call => (call.method === 'PUT' ? { status: 204 } : { body: { id: 'c1' } }));
    const port = createJiraResults({ modality: 'jira-native', jira: JIRA, run: RUN, fetch: fake.fetch });

    expect(await port.recordResult(detail({ outcome: 'FAILED', error: 'boom' })))
      .toEqual({ written: true, skipped: false, reason: null });

    expect(fake.calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'PUT https://acme.atlassian.net/rest/api/3/issue/PROJ-1',
      'POST https://acme.atlassian.net/rest/api/3/issue/PROJ-1/comment',
    ]);
    expect(fake.calls[0].body).toEqual({ fields: { customfield_10001: { value: 'FAIL' } } });
    expect(fake.calls[0].headers.Authorization).toBe(`Basic ${btoa('qa@acme.test:token')}`);
    const comment = fake.calls[1].body as { body: { content: { type: string, content?: { text?: string }[] }[] } };
    expect(comment.body.content[0].content?.[0].text).toContain('FAIL');
    const text = JSON.stringify(comment.body);
    expect(text).toContain('Environment: staging');
    expect(text).toContain('Build: 42');
    expect(text).toContain('Error:\\nboom');
  });

  it('writes PASS for a passed run', async () => {
    const fake = fakeFetch(async call => (call.method === 'PUT' ? { status: 204 } : { body: {} }));
    const port = createJiraResults({ modality: 'jira-native', jira: JIRA, run: RUN, fetch: fake.fetch });
    await port.recordResult(detail());
    expect(fake.calls[0].body).toEqual({ fields: { customfield_10001: { value: 'PASS' } } });
  });

  it('names the catalog command instead of guessing the field id', async () => {
    const fake = fakeFetch(async () => ({ body: {} }));
    const port = createJiraResults({ modality: 'jira-native', jira: { ...JIRA, testStatusField: '' }, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('jira:sync-fields');
    expect(fake.calls).toEqual([]);
  });

  it('surfaces a refused field write instead of reporting a success nobody can see', async () => {
    const fake = fakeFetch(async () => ({ status: 400, body: { error: 'field not on screen' } }));
    const port = createJiraResults({ modality: 'jira-native', jira: JIRA, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('PROJ-1');
    expect(error.message).toContain('field not on screen');
  });
});

describe('createJiraResults: the structured comment is the fallback, never a silent downgrade', () => {
  it('records the structured comment when the modality is not configured and a comment writer was given', async () => {
    const fake = fakeFetch(async () => ({ body: {} }));
    const posted: { caseId: string, body: string }[] = [];
    const port = createJiraResults({
      modality: 'jira-xray',
      xray: { ...XRAY, clientId: '', clientSecret: '' },
      run: RUN,
      comment: async (caseId, body) => { posted.push({ caseId, body }); },
      fetch: fake.fetch,
    });

    expect(await port.recordResult(detail())).toEqual({ written: true, skipped: false, reason: null });
    expect(posted).toHaveLength(1);
    expect(posted[0].caseId).toBe('PROJ-1');
    expect(posted[0].body).toContain('## Automated test result (KATA)');
    expect(posted[0].body).toContain('<!-- kata-atc-result run=run-1 -->');
    expect(fake.calls).toEqual([]);
  });

  it('falls back for jira-native too when the test status field is unknown', async () => {
    const fake = fakeFetch(async () => ({ body: {} }));
    const posted: string[] = [];
    const port = createJiraResults({
      modality: 'jira-native',
      jira: { ...JIRA, testStatusField: '' },
      run: RUN,
      comment: async (_caseId, body) => { posted.push(body); },
      fetch: fake.fetch,
    });
    await port.recordResult(detail());
    expect(posted).toHaveLength(1);
    expect(fake.calls).toEqual([]);
  });

  it('refuses by name when the modality is not configured and no comment writer exists', async () => {
    const fake = fakeFetch(async () => ({ body: {} }));
    const port = createJiraResults({ modality: 'jira-xray', xray: { ...XRAY, clientId: '', clientSecret: '' }, run: RUN, fetch: fake.fetch });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('XRAY_CLIENT_ID');
    expect(error.message).toContain('XRAY_CLIENT_SECRET');
    expect(fake.calls).toEqual([]);
  });

  it('refuses by name for jira-native without Atlassian credentials', async () => {
    const fake = fakeFetch(async () => ({ body: {} }));
    const port = createJiraResults({
      modality: 'jira-native',
      jira: { ...JIRA, user: '', apiToken: '' },
      run: RUN,
      fetch: fake.fetch,
    });
    const error = await refusal(port.recordResult(detail()));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('ATLASSIAN_EMAIL');
    expect(error.message).toContain('ATLASSIAN_API_TOKEN');
  });
});

async function refusal(attempt: Promise<unknown>): Promise<TrackerError> {
  try {
    await attempt;
  }
  catch (error) {
    if (error instanceof TrackerError) { return error; }
    throw error;
  }
  throw new Error('expected a refusal, but the call resolved');
}
