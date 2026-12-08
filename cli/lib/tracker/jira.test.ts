import type { Catalogs } from '../sprint-source/config.ts';
import type { Transport } from '../sprint-source/transport.ts';
import type { ContractCase, ContractFactory, ContractFixture } from './contract.ts';
import type { JiraIssue } from './jira.ts';

import { describe, expect, it } from 'bun:test';

import { trackerContractTests } from './contract.ts';
import { resolveResults, resolveTracker } from './index.ts';
import { createJiraTracker } from './jira.ts';
import { TrackerError } from './port.ts';

/**
 * Everything below is SYNTHETIC: no live Jira site and no Xray cloud produced these payloads.
 * Their SHAPES are the ones the restored stack reads — a Jira issue as
 * `{ id, key, fields: { summary, status: { name }, issuetype: { name }, labels, description, updated } }`,
 * a JQL search as `{ issues, isLast }`, a comment list as `{ comments }`, a workflow as
 * `{ transitions: [{ id, name, to: { name } }] }`, Xray's plan/set membership as
 * `{ tests: { total, results: [{ issueId, jira: { key } }] } }` — so the fake answers what the
 * adapter will meet live without a network, an Xray token or an Atlassian login.
 */

const PROJECT = 'SAMPLE';
const HOST = 'https://sample.atlassian.net';
/** A key of the other tracker's shape: not a Jira key, so every method must refuse it. */
const MALFORMED_ID = 'not-a-key';

const FIXTURE: ContractFixture = {
  case: 'SAMPLE-21',
  otherCase: 'SAMPLE-22',
  nonCase: 'SAMPLE-12',
  item: 'SAMPLE-13',
  missing: 'SAMPLE-999',
  malformed: MALFORMED_ID,
  plan: 'PLAN-1',
  suite: 'SUITE-1',
  caseType: 'Test',
  stepText: 'Open checkout',
  query: 'project = SAMPLE AND issuetype = Story',
  tag: 'regression',
  text: 'pays with a saved card',
  iteration: 'Sprint 4',
  ownerField: 'customfield_10200',
  coverageKind: 'tests',
};

/** The three mirrors the restored stack reads names through (`.agents/jira-*.json`). */
const CATALOGS: Catalogs = {
  workflows: {
    story: {
      jira_issue_type: { name: 'Story' },
      statuses: { new: { name: 'New' }, active: { name: 'Active' }, closed: { name: 'Closed' } },
    },
    bug: {
      jira_issue_type: { name: 'Bug' },
      statuses: { open: { name: 'In Progress' }, closed: { name: 'Closed' } },
    },
    test_case: {
      jira_issue_type: { name: 'Test' },
      statuses: { todo: { name: 'TODO' }, passed: { name: 'PASSED' }, failed: { name: 'FAILED' } },
    },
    test_plan: {
      jira_issue_type: { name: 'Test Plan' },
      statuses: { open: { name: 'Open' } },
    },
    test_set: {
      jira_issue_type: { name: 'Test Set' },
      statuses: { open: { name: 'Open' } },
    },
  },
  fields: {
    test_status: { id: 'customfield_10101', name: 'Test Status', options: { passed: '101', failed: '102' } },
    sprint: { id: 'customfield_10020', name: 'Sprint' },
    qa_assignee: { id: 'customfield_10200', name: 'QA Owner' },
  },
  linkTypes: {
    test: { name: 'Test' },
    relates: { name: 'Relates' },
    child: { name: 'Child' },
    parent: { name: 'Parent' },
  },
};

interface FakeIssue {
  key: string
  id: string
  type: string
  title: string
  state: string
  labels: string[]
  description: unknown
  updated: string
  created?: string
  priority?: string
  assignee?: string
  components?: string[]
  /** The configured QA-owner field (`customfield_10200`). */
  owner?: string
  /** The `test_status` option id (`customfield_10101`), the jira-native outcome. */
  testStatus?: string
  /** The sprint the issue sits in, as JQL's `sprint = "…"` matches it. */
  sprint?: string
}

/** The issues a `test` link joins: the source issue carries the link outward to each target. */
const TEST_LINKS: Record<string, string[]> = { 'SAMPLE-21': ['SAMPLE-13'] };

const SEED: FakeIssue[] = [
  {
    key: 'SAMPLE-12',
    id: '1012',
    type: 'Bug',
    title: 'Checkout keeps a stale cart',
    state: 'In Progress',
    labels: ['regression'],
    description: null,
    updated: '2024-05-02T09:00:00.000+0000',
  },
  {
    key: 'SAMPLE-13',
    id: '1013',
    type: 'Story',
    title: 'Pay with a saved card',
    state: 'Active',
    labels: ['checkout'],
    description: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pay with the saved card.' }] }] },
    updated: '2024-05-02T09:10:00.000+0000',
    created: '2024-04-30T08:00:00.000+0000',
    priority: 'High',
    assignee: 'Avery Dev',
    components: ['Checkout'],
    owner: 'Rowan QA',
  },
  {
    key: 'EXEC-1',
    id: '1041',
    type: 'Test Execution',
    title: 'ATR: checkout',
    state: 'Open',
    labels: [],
    description: null,
    updated: '2024-05-02T09:55:00.000+0000',
    created: '2024-05-02T09:00:00.000+0000',
  },
  {
    key: 'EXEC-2',
    id: '1042',
    type: 'Test Execution',
    title: 'Retest: checkout',
    state: 'Open',
    labels: [],
    description: null,
    updated: '2024-05-03T09:55:00.000+0000',
    created: '2024-05-03T09:00:00.000+0000',
  },
  {
    key: 'SAMPLE-21',
    id: '1021',
    type: 'Test',
    title: '13: TC1: pays with a saved card',
    state: 'TODO',
    labels: ['regression'],
    description: null,
    updated: '2024-05-02T09:20:00.000+0000',
    sprint: 'Sprint 4',
    testStatus: '101',
  },
  {
    key: 'SAMPLE-22',
    id: '1022',
    type: 'Test',
    title: '13: TC2: rejects an expired card',
    state: 'TODO',
    labels: [],
    description: null,
    updated: '2024-05-02T09:30:00.000+0000',
    sprint: 'Sprint 4',
  },
  {
    key: 'PLAN-1',
    id: '1001',
    type: 'Test Plan',
    title: 'RTP: sample regression',
    state: 'Open',
    labels: [],
    description: null,
    updated: '2024-05-02T09:40:00.000+0000',
  },
  {
    key: 'SUITE-1',
    id: '1002',
    type: 'Test Set',
    title: 'ATS: checkout',
    state: 'Open',
    labels: [],
    description: null,
    updated: '2024-05-02T09:50:00.000+0000',
  },
];

/** Jira key -> the numeric issueId Xray addresses it by. */
const XRAY_IDS: Record<string, string> = {
  'SAMPLE-21': '2001',
  'SAMPLE-22': '2002',
  'PLAN-1': '1001',
  'SUITE-1': '1002',
  'EXEC-1': '1041',
  'EXEC-2': '1042',
};

/** Xray runs: the test's status inside one execution, the pair `getTestRuns` answers. */
const RUNS = [
  { status: 'PASSED', startedOn: '2024-05-02T10:00:00Z', finishedOn: '2024-05-02T10:05:00Z', test: '1021', execution: '1041' },
  // The newer execution re-planned the case: NOT RUN is the honest reading, not the old PASSED.
  { status: 'TODO', startedOn: null, finishedOn: null, test: '1021', execution: '1042' },
];

/** Xray plan issueId -> the Test issueIds it holds. */
const PLAN_MEMBERS: ReadonlyMap<string, string[]> = new Map([['1001', ['2001', '2002']]]);
/** Xray set issueId -> the Test issueIds it holds. */
const SET_MEMBERS: ReadonlyMap<string, string[]> = new Map([['1002', ['2001']]]);

/** What a container holds when the membership is read as Jira links (the jira-native modality). */
const MEMBERSHIPS: Record<string, string[]> = { 'PLAN-1': ['SAMPLE-21', 'SAMPLE-22'], 'SUITE-1': ['SAMPLE-21'] };

const TRANSITIONS = [
  { id: '11', name: 'Start', to: { name: 'Active' } },
  { id: '31', name: 'Close', to: { name: 'Closed' } },
];

interface XrayStep {
  id: string
  action: string
  data: string
  result: string
}

interface SentCall {
  kind: 'rest' | 'xray'
  op: string
  path: string
  body: unknown
}

interface FakeJira {
  transport: Transport
  /** One `rest:METHOD path` / `xray:Operation` string per call, in order. */
  calls: string[]
  sent: SentCall[]
  issueOf: (key: string) => FakeIssue
  commentsOf: (key: string) => unknown[]
  linkPayloads: unknown[]
  attachments: Array<{ key: string, name: string, bytes: number }>
  remoteLinksOf: (key: string) => Array<{ id: number, object: { url: string, title: string } }>
  stepsOf: (key: string) => XrayStep[]
  upload: (key: string, file: { name: string, bytes: Uint8Array }) => Promise<string>
}

interface FakeOptions {
  project?: string
  /** Makes every Jira REST call fail, the way a signed-out session does. */
  restError?: string
  /** Makes a Test Set answer more members than one Xray read returns. */
  oversizedSuite?: boolean
}

function fakeJira(options: FakeOptions = {}): FakeJira {
  const project = options.project ?? PROJECT;
  const calls: string[] = [];
  const sent: SentCall[] = [];
  const issues = new Map(SEED.map(issue => [issue.key, { ...issue, labels: [...issue.labels] }]));
  const xrayIds = new Map(Object.entries(XRAY_IDS));
  const comments = new Map<string, unknown[]>();
  const linkPayloads: unknown[] = [];
  const attachments: Array<{ key: string, name: string, bytes: number }> = [];
  /** The `attachment` field of an issue: Jira answers the files of an item there. */
  const files = new Map<string, Array<{ id: string, filename: string, size: number | null, content: string }>>([
    ['SAMPLE-13', [{ id: '7201', filename: 'SAMPLE-13-before.png', size: 48211, content: `${HOST}/rest/api/3/attachment/content/7201` }]],
  ]);
  /** The remote links of an issue: what `POST /issue/{key}/remotelink` writes and `GET` reads back. */
  const remoteLinks = new Map<string, Array<{ id: number, object: { url: string, title: string } }>>();
  const steps = new Map<string, XrayStep[]>([['2001', [
    { id: 's-1', action: 'Open checkout', data: '', result: 'The saved card is offered' },
    { id: 's-2', action: 'Pay', data: '', result: 'The order is confirmed' },
  ]]]);
  let nextId = 900;

  const issueOrThrow = (key: string): FakeIssue => {
    const issue = issues.get(key);
    if (issue === undefined) { throw new Error(`Jira REST /rest/api/3/issue/${key} failed: 404 Not Found`); }
    return issue;
  };

  /** Every `issuelinks` row of an issue: the container membership and the `test` links, both ways. */
  const linksOf = (key: string): unknown[] => {
    const member = (targets: string[], from: 'inwardIssue' | 'outwardIssue', issueKey: string): unknown[] => {
      const linked = issues.get(issueKey);
      return linked === undefined
        ? []
        : [{ type: { name: 'Test' }, [from]: { id: linked.id, key: linked.key, fields: { issuetype: { name: linked.type }, summary: linked.title } } }];
    };
    const outward = [...(MEMBERSHIPS[key] ?? []), ...(TEST_LINKS[key] ?? [])].flatMap(target => member([target], 'inwardIssue', target));
    const inward = Object.keys(TEST_LINKS).filter(source => (TEST_LINKS[source] ?? []).includes(key)).flatMap(source => member([source], 'outwardIssue', source));
    return [...outward, ...inward];
  };

  const allFields = (issue: FakeIssue): Record<string, unknown> => ({
    summary: issue.title,
    status: { name: issue.state },
    issuetype: { name: issue.type },
    labels: issue.labels,
    description: issue.description,
    updated: issue.updated,
    issuelinks: linksOf(issue.key),
    attachment: files.get(issue.key) ?? [],
    customfield_10020: issue.sprint === undefined ? [] : [{ name: issue.sprint, state: 'active' }],
    created: issue.created ?? null,
    priority: issue.priority === undefined ? null : { name: issue.priority },
    assignee: issue.assignee === undefined ? null : { displayName: issue.assignee },
    components: (issue.components ?? []).map(name => ({ name })),
    customfield_10101: issue.testStatus === undefined ? null : { id: issue.testStatus, value: 'display' },
    customfield_10200: issue.owner === undefined ? null : { displayName: issue.owner },
  });

  const issueJson = (issue: FakeIssue, wanted: unknown): JiraIssue => {
    const all = allFields(issue);
    const names = Array.isArray(wanted) ? wanted.map(String) : Object.keys(all);
    const picked: Record<string, unknown> = {};
    for (const name of names) {
      if (name in all) { picked[name] = all[name]; }
    }
    return { id: issue.id, key: issue.key, fields: picked as JiraIssue['fields'] };
  };

  const keysMatching = (jql: string): string[] => {
    const listed = /key in \(([^)]*)\)/i.exec(jql);
    if (listed !== null) {
      return listed[1].split(',').map(part => part.trim().replaceAll('"', '')).filter(key => issues.has(key));
    }
    const single = /key\s*=\s*"?(\w+-\d+)"?/i.exec(jql);
    if (single !== null) { return issues.has(single[1]) ? [single[1]] : []; }
    let candidates = [...issues.values()];
    const listedTypes = /issuetype\s+in\s+\(([^)]*)\)/i.exec(jql);
    if (listedTypes !== null) {
      const wanted = listedTypes[1].split(',').map(part => part.trim().replaceAll('"', '').toLowerCase());
      candidates = candidates.filter(issue => wanted.includes(issue.type.toLowerCase()));
    }
    const type = /issuetype\s*=\s*("[^"]*"|\S+)/i.exec(jql);
    if (type !== null) {
      const wanted = type[1].replaceAll('"', '').trim().toLowerCase();
      candidates = candidates.filter(issue => issue.type.toLowerCase() === wanted);
    }
    const label = /labels\s*=\s*"([^"]*)"/i.exec(jql);
    if (label !== null) { candidates = candidates.filter(issue => issue.labels.includes(label[1])); }
    const sprint = /sprint\s*=\s*"([^"]*)"/i.exec(jql);
    if (sprint !== null) { candidates = candidates.filter(issue => issue.sprint === sprint[1]); }
    const free = /text\s*~\s*"([^"]*)"/i.exec(jql);
    if (free !== null) { candidates = candidates.filter(issue => issue.title.toLowerCase().includes(free[1].toLowerCase())); }
    return candidates.map(issue => issue.key);
  };

  const fieldNamesOf = (path: string): string[] => {
    const asked = /fields=([^&]*)/.exec(path);
    return asked === null ? [] : asked[1].split(',').map(name => name.trim()).filter(Boolean);
  };

  const restCall = (path: string, body: unknown): unknown => {
    if (options.restError !== undefined) { throw new Error(`Jira REST ${path} failed: ${options.restError}`); }
    const [pathname] = path.split('?');
    const record = body !== null && typeof body === 'object' ? body as Record<string, unknown> : {};
    const segments = pathname.split('/');

    if (pathname.startsWith('/rest/api/3/project/')) {
      const key = decodeURIComponent(segments[5] ?? '');
      if (key.toLowerCase() !== project.toLowerCase()) { throw new Error(`Jira REST ${path} failed: 404 Not Found`); }
      return { id: '1', key: project, name: 'Sample project' };
    }

    if (pathname === '/rest/api/3/search/jql') {
      return {
        issues: keysMatching(String(record.jql ?? '')).map(key => issueJson(issueOrThrow(key), record.fields)),
        isLast: true,
      };
    }

    if (pathname === '/rest/api/3/issue' && body !== undefined) {
      const fields = (record.fields ?? {}) as Record<string, unknown>;
      const key = `${project}-${nextId++}`;
      const created: FakeIssue = {
        key,
        id: String(nextId),
        type: String((fields.issuetype as { name?: string } | undefined)?.name ?? ''),
        title: String(fields.summary ?? ''),
        state: 'Open',
        labels: Array.isArray(fields.labels) ? fields.labels.map(String) : [],
        description: null,
        updated: '2024-05-02T12:00:00.000+0000',
      };
      issues.set(key, created);
      return { id: created.id, key, self: `${HOST}/rest/api/3/issue/${key}` };
    }

    if (segments[4] === 'issue' && segments[6] === 'comment') {
      const key = segments[5];
      issueOrThrow(key);
      if (body === undefined) { return { comments: comments.get(key) ?? [], total: (comments.get(key) ?? []).length }; }
      const written = { id: String((comments.get(key) ?? []).length + 1), body: record.body };
      comments.set(key, [...(comments.get(key) ?? []), written]);
      return written;
    }

    if (segments[4] === 'issue' && segments[6] === 'transitions') {
      const issue = issueOrThrow(segments[5]);
      if (body === undefined) { return { transitions: TRANSITIONS.filter(one => one.to.name !== issue.state) }; }
      const wanted = String((record.transition as { id?: string } | undefined)?.id ?? '');
      const transition = TRANSITIONS.find(one => one.id === wanted);
      if (transition === undefined) { throw new Error(`Jira REST ${path} failed: 400 no such transition`); }
      issue.state = transition.to.name;
      return null;
    }

    if (segments[4] === 'issue' && segments[6] === 'remotelink') {
      const key = segments[5];
      issueOrThrow(key);
      const rows = remoteLinks.get(key) ?? [];
      if (body === undefined) { return rows; }
      const object = (record.object ?? {}) as { url?: string, title?: string };
      const written = { id: 7400 + rows.length + 1, object: { url: String(object.url ?? ''), title: String(object.title ?? '') } };
      remoteLinks.set(key, [...rows, written]);
      return { id: written.id, self: `${HOST}/rest/api/3/issue/${key}/remotelink/${written.id}` };
    }

    if (pathname === '/rest/api/3/issueLink') {
      linkPayloads.push(record);
      return { id: `link-${linkPayloads.length}` };
    }

    if (segments[4] === 'issue') {
      return issueJson(issueOrThrow(decodeURIComponent(segments[5] ?? '')), fieldNamesOf(path));
    }

    throw new Error(`the adapter called an undocumented Jira path: ${path}`);
  };

  const graphqlCall = (query: string, variables: Record<string, unknown>): unknown => {
    const membersOf = (ids: string[]): unknown[] => ids.map(issueId => ({
      issueId,
      jira: { key: [...xrayIds.entries()].find(([, id]) => id === issueId)?.[0] ?? '', summary: 'member' },
    }));

    if (query.includes('getTestRuns(')) {
      const testIds = Array.isArray(variables.testIssueIds) ? (variables.testIssueIds as unknown[]).map(String) : [];
      const execIds = Array.isArray(variables.testExecIssueIds) ? (variables.testExecIssueIds as unknown[]).map(String) : [];
      const matched = RUNS.filter(run => testIds.includes(run.test) && execIds.includes(run.execution));
      const start = Number(variables.start ?? 0);
      const limit = Number(variables.limit ?? 100);
      return {
        getTestRuns: {
          total: matched.length,
          results: matched.slice(start, start + limit).map(run => ({
            status: { name: run.status },
            startedOn: run.startedOn,
            finishedOn: run.finishedOn,
            test: { issueId: run.test },
            testExecution: { issueId: run.execution },
          })),
        },
      };
    }

    if (query.includes('getTestPlan(')) {
      const members = PLAN_MEMBERS.get(String(variables.issueId)) ?? [];
      return { getTestPlan: { tests: { total: members.length, results: membersOf(members) } } };
    }

    if (query.includes('getTestSet(')) {
      const members = SET_MEMBERS.get(String(variables.issueId)) ?? [];
      const answered = options.oversizedSuite === true ? [...members, '2002'] : members;
      return { getTestSet: { tests: { total: options.oversizedSuite === true ? 101 : answered.length, results: membersOf(answered) } } };
    }

    if (query.includes('getTests(')) {
      const jql = String(variables.jql ?? '');
      const key = /key\s*=\s*"([^"]+)"/.exec(jql)?.[1] ?? '';
      const issueId = xrayIds.get(key);
      if (issueId === undefined) { return { getTests: { results: [] } }; }
      return { getTests: { results: [{ issueId, steps: steps.get(issueId) ?? [], jira: { key, summary: issues.get(key)?.title } }] } };
    }

    if (query.includes('createTest(')) {
      const jira = (variables.jira ?? {}) as { fields?: { summary?: string } };
      const key = `${project}-${nextId++}`;
      const issueId = String(2000 + nextId);
      xrayIds.set(key, issueId);
      issues.set(key, {
        key,
        id: String(nextId),
        type: 'Test',
        title: String(jira.fields?.summary ?? ''),
        state: 'TODO',
        labels: [],
        description: null,
        updated: '2024-05-02T12:00:00.000+0000',
      });
      steps.set(issueId, []);
      return { createTest: { test: { issueId, testType: { name: 'Manual' }, jira: { key, summary: jira.fields?.summary } }, warnings: [] } };
    }

    if (query.includes('addTestStep(')) {
      const issueId = String(variables.issueId);
      const step = variables.step as { action?: string, data?: string, result?: string };
      const created: XrayStep = { id: `s-${(steps.get(issueId) ?? []).length + 1}`, action: String(step.action ?? ''), data: String(step.data ?? ''), result: String(step.result ?? '') };
      steps.set(issueId, [...(steps.get(issueId) ?? []), created]);
      return { addTestStep: created };
    }

    if (query.includes('deleteTestStep(')) {
      const issueId = String(variables.issueId);
      const stepId = String(variables.stepId);
      steps.set(issueId, (steps.get(issueId) ?? []).filter(one => one.id !== stepId));
      return { deleteTestStep: true };
    }

    throw new Error(`the adapter sent an Xray document the fake does not answer: ${String(query).slice(0, 60)}`);
  };

  const transport: Transport = {
    async jira<T>(path: string, body?: unknown): Promise<T> {
      calls.push(`rest:${body === undefined ? 'GET' : 'POST'} ${path}`);
      sent.push({ kind: 'rest', op: body === undefined ? 'GET' : 'POST', path, body });
      return restCall(path, body) as T;
    },
    async xray<T>(query: string, variables: Record<string, unknown>): Promise<T> {
      const op = /\b(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? 'unknown';
      calls.push(`xray:${op}`);
      sent.push({ kind: 'xray', op, path: op, body: variables });
      return graphqlCall(query, variables) as T;
    },
  };

  return {
    transport,
    calls,
    sent,
    issueOf: issueOrThrow,
    commentsOf: (key: string) => comments.get(key) ?? [],
    linkPayloads,
    attachments,
    remoteLinksOf: (key: string) => remoteLinks.get(key) ?? [],
    stepsOf: (key: string) => steps.get(xrayIds.get(key) ?? '') ?? [],
    async upload(key, file) {
      attachments.push({ key, name: file.name, bytes: file.bytes.length });
      return `${HOST}/secure/attachment/${attachments.length}/${file.name}`;
    },
  };
}

const make: ContractFactory = (options = {}): ContractCase => {
  const jira = fakeJira({ project: options.project ?? PROJECT });
  return {
    port: createJiraTracker({
      transport: jira.transport,
      config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS },
      project: options.project,
      extraFields: [FIXTURE.ownerField],
      uploadAttachment: options.project === '' ? undefined : jira.upload,
    }),
    calls: jira.calls,
    fixture: FIXTURE,
  };
};

interface TrackerOptions {
  catalogs?: Catalogs
  modality?: 'jira-xray' | 'jira-native'
  fake?: FakeOptions
  /** Build the adapter with no injected uploader, the state a project with no override is in. */
  withoutUpload?: boolean
  /** The multipart upload's own door: the host, the Basic header and a fake endpoint. */
  upload?: { auth: () => { baseUrl: string, header: string }, fetch?: typeof fetch }
}

function tracker(options: TrackerOptions = {}) {
  const jira = fakeJira(options.fake);
  const port = createJiraTracker({
    transport: jira.transport,
    config: { jiraHost: HOST, projectKey: PROJECT, catalogs: options.catalogs ?? CATALOGS },
    modality: options.modality,
    uploadAttachment: options.withoutUpload === true ? undefined : jira.upload,
    upload: options.upload,
  });
  return { jira, port };
}

function opNames(jira: FakeJira): string[] {
  return jira.sent.map(call => call.op);
}

describe('createJiraTracker', () => {
  it('names the modality it serves', () => {
    expect(tracker().port.name).toBe('jira-xray');
    expect(tracker({ modality: 'jira-native' }).port.name).toBe('jira-native');
  });

  it('health reads the configured Jira project, and names the site the Transport resolves', async () => {
    const { jira, port } = tracker();
    expect(await port.health()).toEqual({
      ok: true,
      project: PROJECT,
      detail: `the Jira project "${PROJECT}" is readable as "Sample project" on ${HOST}`,
    });
    expect(jira.sent).toEqual([{ kind: 'rest', op: 'GET', path: `/rest/api/3/project/${PROJECT}`, body: undefined }]);
  });

  it('health fails by name when the site does not hold the configured project', async () => {
    const jira = fakeJira({ project: 'OTHER' });
    const port = createJiraTracker({
      transport: jira.transport,
      config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS },
    });
    const health = await port.health();
    expect(health.ok).toBe(false);
    expect(health.project).toBe(PROJECT);
    expect(health.detail).toContain('404');
  });

  it('health reports a failing site instead of throwing and needs no call without a project', async () => {
    const jira = fakeJira({ restError: 'unauthorized' });
    const port = createJiraTracker({
      transport: jira.transport,
      config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS },
    });
    expect((await port.health()).detail).toContain('unauthorized');

    const unset = tracker();
    const bare = createJiraTracker({
      transport: unset.jira.transport,
      config: { jiraHost: HOST, projectKey: '', catalogs: CATALOGS },
    });
    const health = await bare.health();
    expect(health.ok).toBe(false);
    expect(health.detail).toContain('project.project_key');
    expect(unset.jira.calls).toEqual([]);
  });

  it('readItems reads the keys it is given in one JQL search, with the documented fields', async () => {
    const { jira, port } = tracker();
    const items = await port.readItems(['SAMPLE-21', 'SAMPLE-13']);
    expect(jira.sent).toEqual([{
      kind: 'rest',
      op: 'POST',
      path: '/rest/api/3/search/jql',
      body: { jql: 'key in (SAMPLE-21, SAMPLE-13) ORDER BY key', fields: ['summary', 'status', 'issuetype', 'labels', 'description', 'updated', 'created', 'priority', 'assignee', 'components', 'issuelinks', 'customfield_10020'], maxResults: 100 },
    }]);
    const story = items.find(item => item.id === 'SAMPLE-13');
    expect(story).toEqual({
      id: 'SAMPLE-13',
      type: 'Story',
      title: 'Pay with a saved card',
      state: 'Active',
      tags: ['checkout'],
      areaPath: null,
      description: 'Pay with the saved card.',
      updatedAt: '2024-05-02T09:10:00.000Z',
      createdAt: '2024-04-30T08:00:00.000Z',
      priority: 'High',
      iteration: null,
      assignedTo: 'Avery Dev',
      component: 'Checkout',
      links: ['SAMPLE-21'],
      edges: [{ id: 'SAMPLE-21', kind: 'tests' }],
      extra: {},
    });
    expect(items.find(item => item.id === 'SAMPLE-21')!.links).toEqual(['SAMPLE-13']);
  });

  it('queryItems sends the JQL it was given, and the fields a caller names', async () => {
    const { jira, port } = tracker();
    const items = await port.queryItems(FIXTURE.query, ['summary']);
    expect((jira.sent[0].body as { jql: string }).jql).toBe(FIXTURE.query);
    expect((jira.sent[0].body as { fields: string[] }).fields).toEqual(['summary']);
    expect(items.map(item => item.id)).toEqual(['SAMPLE-13']);
  });

  it('searchItems assembles the JQL of each criterion, resolving the port\'s canonical Test Case', async () => {
    const { jira, port } = tracker();
    const byType = await port.searchItems({ type: 'Test Case' });
    expect((jira.sent[0].body as { jql: string }).jql).toBe('project = "SAMPLE" AND issuetype in ("Test") ORDER BY key');
    expect(byType.map(item => item.id)).toEqual(['SAMPLE-21', 'SAMPLE-22']);

    const byTag = await port.searchItems({ tag: FIXTURE.tag });
    expect((jira.sent.at(-1)!.body as { jql: string }).jql).toBe('project = "SAMPLE" AND labels = "regression" ORDER BY key');
    expect(byTag.map(item => item.id)).toContain(FIXTURE.case);
    expect(byTag.map(item => item.id)).not.toContain(FIXTURE.otherCase);

    const byIteration = await port.searchItems({ iteration: FIXTURE.iteration });
    expect((jira.sent.at(-1)!.body as { jql: string }).jql).toBe('project = "SAMPLE" AND sprint = "Sprint 4" ORDER BY key');
    expect(byIteration.map(item => item.id)).toEqual(['SAMPLE-21', 'SAMPLE-22']);

    const byText = await port.searchItems({ text: FIXTURE.text });
    expect((jira.sent.at(-1)!.body as { jql: string }).jql).toBe('project = "SAMPLE" AND text ~ "pays with a saved card" ORDER BY key');
    expect(byText.map(item => item.id)).toEqual(['SAMPLE-21']);
  });

  it('searchItems caps at the limit it is given, and refuses an empty search before any call', async () => {
    const { jira, port } = tracker();
    expect((await port.searchItems({ type: 'Test', limit: 1 })).map(item => item.id)).toEqual(['SAMPLE-21']);
    const before = jira.calls.length;
    const empty = await refusal(port.searchItems({}));
    expect(empty.code).toBe('refused');
    expect(empty.message).toContain('criterion');
    expect(jira.calls.slice(before)).toEqual([]);

    const limit = await refusal(port.searchItems({ type: 'Test', limit: 0 }));
    expect(limit.code).toBe('refused');
    expect(limit.message).toContain('limit');
  });

  it('refuses an empty query before any call, naming what a query is on this tracker', async () => {
    const { jira, port } = tracker();
    const error = await refusal(port.queryItems('  '));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('JQL');
    expect(jira.calls).toEqual([]);
  });

  it('statesOf reads the work type\'s statuses out of the workflow mirror', async () => {
    const { jira, port } = tracker();
    expect(await port.statesOf('Test')).toEqual(['TODO', 'PASSED', 'FAILED']);
    expect(jira.calls).toEqual([]);
  });

  it('statesOf fails by name without the workflow mirror, and for a type it does not hold', async () => {
    const withoutCatalog = tracker({ catalogs: { ...CATALOGS, workflows: null } });
    const missing = await refusal(withoutCatalog.port.statesOf('Test'));
    expect(missing.code).toBe('unconfigured');
    expect(missing.message).toContain('.agents/jira-workflows.json');

    const unknown = await refusal(tracker().port.statesOf('Epic'));
    expect(unknown.code).toBe('refused');
    expect(unknown.message).toContain('Epic');
  });

  it('listCases reads the Test Plan\'s Xray membership, then the issues behind it', async () => {
    const { jira, port } = tracker();
    const cases = await port.listCases({ planId: FIXTURE.plan });
    expect(opNames(jira)).toEqual(['GET', 'SprintTestPlanTests', 'POST']);
    expect(cases.map(one => one.id)).toEqual(['SAMPLE-21', 'SAMPLE-22']);
    expect(cases[0].testPlanId).toBe(FIXTURE.plan);
    expect(cases[0].steps).toBeNull();
  });

  it('listCases narrows to one Test Set', async () => {
    const { jira, port } = tracker();
    const cases = await port.listCases({ planId: FIXTURE.plan, suiteId: FIXTURE.suite });
    expect(opNames(jira)).toEqual(['GET', 'GetTestSet', 'POST']);
    expect(cases.map(one => one.id)).toEqual(['SAMPLE-21']);
  });

  it('listCases refuses a Test Set bigger than one Xray read rather than truncating it', async () => {
    const { port } = tracker({ fake: { oversizedSuite: true } });
    const error = await refusal(port.listCases({ suiteId: FIXTURE.suite }));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('101');
  });

  it('listCases fails by name when no plan and no set is named', async () => {
    const { jira, port } = tracker();
    const error = await refusal(port.listCases({}));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('planId');
    expect(jira.calls).toEqual([]);
  });

  it('listCases on jira-native reads the membership the only way that modality holds it: the test link', async () => {
    const { jira, port } = tracker({ modality: 'jira-native' });
    const cases = await port.listCases({ planId: FIXTURE.plan });
    expect(opNames(jira)).toEqual(['POST', 'POST']);
    expect(cases.map(one => one.id)).toEqual(['SAMPLE-21', 'SAMPLE-22']);
  });

  it('readCase reads the issue and the Xray steps behind it', async () => {
    const { jira, port } = tracker();
    const found = await port.readCase(FIXTURE.case);
    expect(opNames(jira)).toEqual(['GET', 'GetTest']);
    expect(found?.steps).toBe('1. Open checkout|The saved card is offered\n2. Pay|The order is confirmed');
    expect(found?.testPlanId).toBeNull();
  });

  it('readCase on jira-native returns no steps: that modality has no step container', async () => {
    const { jira, port } = tracker({ modality: 'jira-native' });
    expect((await port.readCase(FIXTURE.case))?.steps).toBeNull();
    expect(opNames(jira)).toEqual(['GET']);
  });

  it('readCase refuses an issue that is not a Test, naming both types', async () => {
    const { port } = tracker();
    const error = await refusal(port.readCase(FIXTURE.nonCase));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"Bug"');
    expect(error.message).toContain('"Test"');
  });

  it('createCase creates the Test, then adds the steps one by one (Xray drops them on create)', async () => {
    const { jira, port } = tracker();
    const created = await port.createCase({ title: '13: TC9: created by the adapter', steps: '1. Open checkout|The saved card is offered' });
    expect(opNames(jira)).toEqual(['CreateTest', 'AddTestStep', 'GET', 'GetTest']);
    expect((jira.sent[0].body as { jira: { fields: { project: { key: string }, summary: string } } }).jira.fields).toEqual({
      summary: '13: TC9: created by the adapter',
      project: { key: PROJECT },
    });
    expect(created.type).toBe(FIXTURE.caseType);
    expect(created.title).toBe('13: TC9: created by the adapter');
    expect(created.steps).toBe('1. Open checkout|The saved card is offered');
    expect(jira.stepsOf(created.id)).toHaveLength(1);
  });

  it('createCase refuses the Azure DevOps-only fields instead of guessing a Jira meaning', async () => {
    const { jira, port } = tracker();
    for (const field of ['areaPath', 'iterationPath', 'priority'] as const) {
      const error = await refusal(port.createCase({ title: '13: TC10: refused', [field]: field === 'priority' ? 2 : 'SAMPLE\\Checkout' }));
      expect(error.code).toBe('refused');
      expect(error.message).toContain(field);
    }
    expect(jira.calls).toEqual([]);
  });

  it('createCase on jira-native creates the Test issue through Jira REST, and refuses steps it would drop', async () => {
    const { jira, port } = tracker({ modality: 'jira-native' });
    const created = await port.createCase({ title: '13: TC11: created natively' });
    expect(opNames(jira)).toEqual(['POST', 'GET']);
    expect((jira.sent[0].body as { fields: { issuetype: { name: string } } }).fields.issuetype).toEqual({ name: 'Test' });
    expect(created.title).toBe('13: TC11: created natively');
    expect(created.type).toBe('Test');

    const before = jira.calls.length;
    const error = await refusal(port.createCase({ title: '13: TC12: with steps', steps: '1. a|b' }));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('jira-native');
    expect(jira.calls.slice(before)).toEqual([]);
  });

  it('updateCaseSteps replaces the Xray steps: the old ones go, the new ones arrive', async () => {
    const { jira, port } = tracker();
    await port.updateCaseSteps(FIXTURE.case, '1. Pay with the saved card|The order is confirmed\n2. Reload|The cart is empty');
    expect(opNames(jira)).toEqual([
      'GetTest',
      'DeleteTestStep',
      'DeleteTestStep',
      'AddTestStep',
      'AddTestStep',
      'GetTest',
    ]);
    expect(jira.stepsOf(FIXTURE.case).map(one => `${one.action}|${one.result}`)).toEqual([
      'Pay with the saved card|The order is confirmed',
      'Reload|The cart is empty',
    ]);
    expect((await port.readCase(FIXTURE.case))?.steps).toBe('1. Pay with the saved card|The order is confirmed\n2. Reload|The cart is empty');
  });

  it('updateCaseSteps on jira-native fails by name: a plain Jira issue holds no steps', async () => {
    const { jira, port } = tracker({ modality: 'jira-native' });
    const error = await refusal(port.updateCaseSteps(FIXTURE.case, '1. a|b'));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('jira-native');
    expect(jira.calls).toEqual([]);
  });

  it('updateCaseSteps refuses an empty step list', async () => {
    const error = await refusal(tracker().port.updateCaseSteps(FIXTURE.case, '  '));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('steps');
  });

  it('comment posts an ADF body, the only shape a Jira Cloud v3 comment takes', async () => {
    const { jira, port } = tracker();
    await port.comment(FIXTURE.item, '## Ready for review\n\nWritten by the adapter.');
    const body = jira.sent[0].body as { body: { type: string, content: Array<{ content: Array<{ type: string, text?: string }> }> } };
    expect(jira.sent[0].path).toBe(`/rest/api/3/issue/${FIXTURE.item}/comment`);
    expect(body.body.type).toBe('doc');
    expect(body.body.content).toHaveLength(2);
    expect(body.body.content[0].content[0].text).toBe('## Ready for review');
  });

  it('attach posts the bytes as multipart/form-data with the no-check header, and returns the URL Jira answers', async () => {
    const sent: Array<{ url: string, init: RequestInit }> = [];
    const endpoint = (async (url: string, init: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify([{ id: '7202', filename: 'evidence.png', size: 4, content: `${HOST}/rest/api/3/attachment/content/7202` }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const { jira, port } = tracker({ withoutUpload: true, upload: { auth: () => ({ baseUrl: HOST, header: 'Basic dGVzdDp0b2tlbg==' }), fetch: endpoint } });
    const bytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47]);
    const url = await port.attach(FIXTURE.item, { name: 'evidence.png', bytes });

    expect(url).toBe(`${HOST}/rest/api/3/attachment/content/7202`);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`${HOST}/rest/api/3/issue/${FIXTURE.item}/attachments`);
    expect(sent[0].init.method).toBe('POST');
    expect(sent[0].init.headers).toEqual({ 'Authorization': 'Basic dGVzdDp0b2tlbg==', 'X-Atlassian-Token': 'no-check' });
    expect(sent[0].init.body).toBeInstanceOf(FormData);
    const file = (sent[0].init.body as FormData).get('file') as unknown as File;
    expect(file.name).toBe('evidence.png');
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    expect(jira.calls).toEqual([]);
  });

  it('attach answers the attachment id when the site answers no content URL', async () => {
    const endpoint = (async () => new Response(JSON.stringify([{ id: '7203' }]), { status: 200 })) as unknown as typeof fetch;
    const { port } = tracker({ withoutUpload: true, upload: { auth: () => ({ baseUrl: HOST, header: 'Basic x' }), fetch: endpoint } });
    expect(await port.attach(FIXTURE.item, { name: 'evidence.png', bytes: new Uint8Array([1]) })).toBe('7203');
  });

  it('attach refuses by name when neither an uploader nor Jira credentials exist', async () => {
    const { jira, port } = tracker({
      withoutUpload: true,
      upload: { auth: () => { throw new Error('Jira credentials are not set: ATLASSIAN_EMAIL and ATLASSIAN_API_TOKEN (see .env.example), or run `bun xray auth login` with --jira-* flags.'); } },
    });
    const error = await refusal(port.attach(FIXTURE.item, { name: 'evidence.png', bytes: new Uint8Array([1]) }));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('ATLASSIAN_EMAIL');
    expect(error.message).toContain('ATLASSIAN_API_TOKEN');
    expect(jira.calls).toEqual([]);
  });

  it('attach reports an upload the site rejected, naming the status and the site\'s own text', async () => {
    const endpoint = (async () => new Response('{"errorMessages":["Issue does not exist"]}', { status: 404 })) as unknown as typeof fetch;
    const { port } = tracker({ withoutUpload: true, upload: { auth: () => ({ baseUrl: HOST, header: 'Basic x' }), fetch: endpoint } });
    const error = await refusal(port.attach(FIXTURE.item, { name: 'evidence.png', bytes: new Uint8Array([1]) }));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('404');
    expect(error.message).toContain('Issue does not exist');
  });

  it('attach returns the URL the injected uploader reports, the override a caller can still take', async () => {
    const { jira, port } = tracker();
    const url = await port.attach(FIXTURE.item, { name: 'evidence.png', bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47]) });
    expect(url).toBe(`${HOST}/secure/attachment/1/evidence.png`);
    expect(jira.attachments).toEqual([{ key: FIXTURE.item, name: 'evidence.png', bytes: 4 }]);
  });

  it('the trail reads the files, the comments and the references the issue carries', async () => {
    const { jira, port } = tracker();
    await port.comment(FIXTURE.item, '## Evidence\n\n![SAMPLE-13-before.png](https://acme.example/content/7201)');
    const trail = await port.trail!.read(FIXTURE.item);

    expect(trail.attachments).toEqual([
      { name: 'SAMPLE-13-before.png', url: `${HOST}/rest/api/3/attachment/content/7201`, size: 48211 },
    ]);
    expect(trail.comments).toEqual(['## Evidence\n\n![SAMPLE-13-before.png](https://acme.example/content/7201)']);
    expect(trail.references).toEqual([]);
    expect(jira.sent.map(call => `${call.op} ${call.path}`)).toEqual([
      `POST /rest/api/3/issue/${FIXTURE.item}/comment`,
      `GET /rest/api/3/issue/${FIXTURE.item}?fields=attachment`,
      `GET /rest/api/3/issue/${FIXTURE.item}/comment`,
      `GET /rest/api/3/issue/${FIXTURE.item}/remotelink`,
    ]);
  });

  it('the trail reports an item that carries nothing as empty, never as an error', async () => {
    const { port } = tracker();
    expect(await port.trail!.read(FIXTURE.case)).toEqual({ attachments: [], comments: [], references: [] });
  });

  it('the trail references a URL, and reads it back from the remote links', async () => {
    const { jira, port } = tracker();
    await port.trail!.reference(FIXTURE.item, { url: 'https://claude.ai/artifact/0000aaaa-7001', title: 'Evidence page' });
    expect(jira.sent[0].path).toBe(`/rest/api/3/issue/${FIXTURE.item}/remotelink`);
    expect(jira.sent[0].body).toEqual({ object: { url: 'https://claude.ai/artifact/0000aaaa-7001', title: 'Evidence page' } });
    expect((await port.trail!.read(FIXTURE.item)).references).toEqual(['https://claude.ai/artifact/0000aaaa-7001']);
  });

  it('the trail refuses a malformed key and an empty reference, before any call', async () => {
    const { jira, port } = tracker();
    const malformed = await refusal(port.trail!.read(FIXTURE.malformed));
    expect(malformed.code).toBe('refused');
    expect(malformed.message).toContain(FIXTURE.malformed);
    const empty = await refusal(port.trail!.reference(FIXTURE.item, { url: '  ' }));
    expect(empty.code).toBe('refused');
    expect(empty.message).toContain('URL');
    expect(jira.calls).toEqual([]);
  });

  it('the trail reports a key the site does not hold as not-found', async () => {
    const { port } = tracker();
    const error = await refusal(port.trail!.read(FIXTURE.missing));
    expect(error.code).toBe('not-found');
    expect(error.message).toContain(FIXTURE.missing);
  });

  it('link writes the catalogued link type, with the covered issue as the object', async () => {
    const { jira, port } = tracker();
    await port.link(FIXTURE.case, FIXTURE.item, 'tests');
    expect(jira.sent[0].path).toBe('/rest/api/3/issueLink');
    expect(jira.linkPayloads).toEqual([{
      type: { name: 'Test' },
      outwardIssue: { key: FIXTURE.item },
      inwardIssue: { key: FIXTURE.case },
    }]);
  });

  it('link writes the catalogued link type of every kind, in the direction the kind names', async () => {
    const { jira, port } = tracker();
    await port.link(FIXTURE.case, FIXTURE.item, 'tests');
    await port.link(FIXTURE.item, FIXTURE.case, 'tested-by');
    await port.link(FIXTURE.case, FIXTURE.item, 'related');
    await port.link(FIXTURE.case, FIXTURE.item, 'parent');
    await port.link(FIXTURE.case, FIXTURE.item, 'child');
    expect(jira.linkPayloads).toEqual([
      { type: { name: 'Test' }, outwardIssue: { key: FIXTURE.item }, inwardIssue: { key: FIXTURE.case } },
      { type: { name: 'Test' }, outwardIssue: { key: FIXTURE.item }, inwardIssue: { key: FIXTURE.case } },
      { type: { name: 'Relates' }, outwardIssue: { key: FIXTURE.item }, inwardIssue: { key: FIXTURE.case } },
      { type: { name: 'Parent' }, outwardIssue: { key: FIXTURE.case }, inwardIssue: { key: FIXTURE.item } },
      { type: { name: 'Child' }, outwardIssue: { key: FIXTURE.item }, inwardIssue: { key: FIXTURE.case } },
    ]);
  });

  it('link names a kind the instance does not declare, before any call', async () => {
    const withoutHierarchy = tracker({
      catalogs: { ...CATALOGS, linkTypes: { test: { name: 'Test' }, relates: { name: 'Relates' } } },
    });
    const error = await refusal(withoutHierarchy.port.link(FIXTURE.case, FIXTURE.item, 'parent'));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('.agents/jira-link-types.json');
    expect(withoutHierarchy.jira.calls).toEqual([]);
  });

  it('link fails by name without the link type mirror', async () => {
    const { port } = tracker({ catalogs: { ...CATALOGS, linkTypes: null } });
    const error = await refusal(port.link(FIXTURE.case, FIXTURE.item, 'tests'));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('.agents/jira-link-types.json');
  });

  it('writeState walks the workflow transition that reaches the state, catalog slug included', async () => {
    const { jira, port } = tracker();
    await port.writeState(FIXTURE.item, 'closed');
    expect(jira.sent.map(call => `${call.op} ${call.path}`)).toEqual([
      `GET /rest/api/3/issue/${FIXTURE.item}/transitions`,
      `POST /rest/api/3/issue/${FIXTURE.item}/transitions`,
    ]);
    expect(jira.sent[1].body).toEqual({ transition: { id: '31' } });
    expect(jira.issueOf(FIXTURE.item).state).toBe('Closed');
  });

  it('writeState refuses a state the workflow cannot reach, naming the ones it can', async () => {
    const { jira, port } = tracker();
    const error = await refusal(port.writeState(FIXTURE.item, 'Done'));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('Done');
    expect(error.message).toContain('Closed');
    expect(jira.calls).toHaveLength(1);
  });

  it('recordResult writes the shared result comment, and refuses a non-Test with the id named', async () => {
    const { jira, port } = tracker();
    const detail = {
      caseId: FIXTURE.case,
      outcome: 'FAILED' as const,
      runId: 'run-42',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: 1500,
      reference: 'tests/e2e/checkout.spec.ts:42 › pays with a saved card',
      error: 'expected 201, got 500',
    };
    expect(await port.recordResult(detail)).toEqual({ written: true, skipped: false, reason: null });
    expect(jira.sent[2].body).toEqual({ body: expect.objectContaining({ type: 'doc' }) });
    expect(jira.commentsOf(FIXTURE.case)[0]).toBeDefined();

    const refused = await refusal(port.recordResult({ ...detail, caseId: FIXTURE.nonCase }));
    expect(refused.code).toBe('refused');
    expect(refused.message).toContain(FIXTURE.nonCase);
  });

  it('recordResult reports a missing Test as not-found, never as a written result', async () => {
    const { jira, port } = tracker();
    const error = await refusal(port.recordResult({
      caseId: FIXTURE.missing,
      outcome: 'PASSED',
      runId: 'run-1',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: null,
      reference: null,
      error: null,
    }));
    expect(error.code).toBe('not-found');
    expect(error.message).toContain(FIXTURE.missing);
    expect(jira.commentsOf(FIXTURE.missing)).toEqual([]);
  });

  it('reports a failing site as unavailable, never as an empty read', async () => {
    const jira = fakeJira({ restError: 'unauthorized' });
    const port = createJiraTracker({
      transport: jira.transport,
      config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS },
    });
    const error = await refusal(port.queryItems(FIXTURE.query));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('unauthorized');
  });
});

describe('resolveTracker and resolveResults over Jira', () => {
  const jiraOptions = () => {
    const jira = fakeJira();
    return {
      jira,
      options: {
        jira: {
          transport: jira.transport,
          config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS },
          uploadAttachment: jira.upload,
        },
      },
    };
  };

  it('resolves both Jira modalities to the Jira adapter, and the results side with it', () => {
    const { options } = jiraOptions();
    expect(resolveTracker('jira-xray', options).name).toBe('jira-xray');
    expect(resolveTracker('jira-native', options).name).toBe('jira-native');
    expect(typeof resolveResults('jira-xray', options).recordResult).toBe('function');
  });

  it('fails by name when the Jira stack was not resolved with it', () => {
    const error = refusalOf(() => resolveTracker('jira-xray', {}));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('jira-xray');
    expect(error.message).toContain('transport');
  });

  it('keeps none and an unknown value exactly as they were', () => {
    expect(() => resolveTracker('none', {})).toThrow(/no tracker/);
    const error = refusalOf(() => resolveTracker('jira', {}));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"jira"');
  });
});

trackerContractTests('jira', make);

/** Awaits a call that must refuse and returns the `TrackerError` it refused with. */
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

/** The same, for a call that refuses before it returns a promise. */
function refusalOf(attempt: () => unknown): TrackerError {
  try {
    attempt();
  }
  catch (error) {
    if (error instanceof TrackerError) { return error; }
    throw error;
  }
  throw new Error('expected a refusal, but the call resolved');
}

describe('the outcome of a Test, the port\'s way', () => {
  it('reads a run only inside the executions it is scoped to', async () => {
    const { port } = tracker();
    const scoped = await port.outcomesOf!(['SAMPLE-21', 'SAMPLE-22'], { within: ['EXEC-1'] });
    expect(scoped).toEqual({
      'SAMPLE-21': { status: 'PASSED', at: '2024-05-02T10:05:00Z' },
      'SAMPLE-22': { status: null, at: null },
    });
    expect(await port.outcomesOf!(['SAMPLE-21'], { within: ['SAMPLE-999'] })).toEqual({ 'SAMPLE-21': { status: null, at: null } });
  });

  it('lets the newest execution win, even when its run never started', async () => {
    const { port } = tracker();
    // EXEC-2 was created after EXEC-1 and re-planned the case: reading the old PASSED would be
    // false coverage, so the re-planned TODO is the answer.
    const outcomes = await port.outcomesOf!(['SAMPLE-21'], { within: ['EXEC-1', 'EXEC-2'] });
    expect(outcomes).toEqual({ 'SAMPLE-21': { status: 'TODO', at: null } });
  });

  it('returns a run status raw, whatever a project calls it', async () => {
    const { jira } = tracker();
    const custom: Transport = {
      jira: jira.transport.jira,
      xray: async <T>(query: string, variables: Record<string, unknown>) => (query.includes('getTestRuns(')
        ? { getTestRuns: { total: 1, results: [{ status: { name: 'RETEST' }, finishedOn: '2024-05-02T10:00:00Z', test: { issueId: '1021' }, testExecution: { issueId: '1041' } }] } } as T
        : jira.transport.xray<T>(query, variables)),
    };
    const port = createJiraTracker({ transport: custom, config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS } });
    expect(await port.outcomesOf!(['SAMPLE-21'], { within: ['EXEC-1'] })).toEqual({ 'SAMPLE-21': { status: 'RETEST', at: '2024-05-02T10:00:00Z' } });
  });

  it('pages a run read that answers a full page with no total', async () => {
    const { jira } = tracker();
    const filler = Array.from({ length: 100 }, (_, i) => ({ status: { name: 'FAILED' }, finishedOn: '2024-05-02T10:00:00Z', test: { issueId: `9${i}` }, testExecution: { issueId: '1041' } }));
    const pages = [filler, [{ status: { name: 'PASSED' }, finishedOn: '2024-05-02T10:05:00Z', test: { issueId: '1021' }, testExecution: { issueId: '1041' } }]];
    let runCalls = 0;
    const paged: Transport = {
      jira: jira.transport.jira,
      xray: async <T>(query: string, variables: Record<string, unknown>) => {
        if (!query.includes('getTestRuns(')) { return jira.transport.xray<T>(query, variables); }
        runCalls += 1;
        return { getTestRuns: { results: pages[Number(variables.start ?? 0) / 100] ?? [] } } as T;
      },
    };
    const port = createJiraTracker({ transport: paged, config: { jiraHost: HOST, projectKey: PROJECT, catalogs: CATALOGS } });
    expect(await port.outcomesOf!(['SAMPLE-21'], { within: ['EXEC-1'] })).toEqual({ 'SAMPLE-21': { status: 'PASSED', at: '2024-05-02T10:05:00Z' } });
    expect(runCalls).toBe(2);
  });

  it('reads the jira-native outcome from the test_status field, as its option slug', async () => {
    const { port } = tracker({ modality: 'jira-native' });
    expect(await port.outcomesOf!(['SAMPLE-21', 'SAMPLE-22'])).toEqual({
      'SAMPLE-21': { status: 'passed', at: null },
      'SAMPLE-22': { status: null, at: null },
    });
  });

  it('refuses the jira-native outcome by name when the field is not catalogued', async () => {
    const { port } = tracker({ modality: 'jira-native', catalogs: { ...CATALOGS, fields: { sprint: { id: 'customfield_10020' } } } });
    const error = await refusal(port.outcomesOf!(['SAMPLE-21']));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('test_status');
  });
});
