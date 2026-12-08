import type { AdoToolCaller } from '../ado-mcp-client.ts';
import type { ContractCase, ContractFactory, ContractFixture } from './contract.ts';

import { describe, expect, it } from 'bun:test';

import { createAzureDevOpsTracker } from './azure-devops.ts';
import { trackerContractTests } from './contract.ts';
import { resolveResults, resolveTracker } from './index.ts';
import { TrackerError } from './port.ts';
import { buildResultComment } from './results-comment.ts';

/**
 * Everything below is SYNTHETIC: no live Azure DevOps call produced these payloads. Their
 * SHAPES are the ones the pinned server (`@azure-devops/mcp@2.11.1`) returns — a work item as
 * `{ id, fields: { '<System.Field>': value } }`, `list_comments` as `{ count, comments }`,
 * `testplan list_*` as `testSuites` / `testCases`, `createAttachment` as `{ id, url }`, a WIQL
 * result as `{ workItems: [{ id }] }` — so the fake answers what the adapter will meet live
 * without a network, an MCP spawn or a token.
 */

const PROJECT = 'sample-project';
/** A key of the other tracker's shape: not an Azure DevOps id, so every method must refuse it. */
const MALFORMED_ID = 'ABC-21';

const FIXTURE: ContractFixture = {
  case: '21',
  otherCase: '22',
  nonCase: '12',
  item: '13',
  missing: '999999',
  malformed: MALFORMED_ID,
  plan: '77',
  suite: '501',
  caseType: 'Test Case',
  stepText: 'Open checkout',
  query: 'SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'User Story\'',
  tag: 'regression',
  text: 'pays with a saved card',
  iteration: 'sample-project\\Sprint 4',
  ownerField: 'Custom.QAOwner',
  coverageKind: 'related',
};

interface SeedItem {
  type: string
  title: string
  state: string
  tags: string
  area: string
  description?: string
  changed: string
  steps?: string
  iteration?: string
  created?: string
  priority?: number
  /** `System.AssignedTo`, as the API answers an identity. */
  assigned?: { displayName: string }
  /** The configured extra field the board reads its QA owner from (`ExtraFields`). */
  owner?: { displayName: string }
  /** The work item ids this item is linked to, the way `relations` reports them. */
  relations?: number[]
}

function escapeXml(value: string): string {
  const entities: Record<string, string> = { '<': '&lt;', '>': '&gt;', '&': '&amp;', '\'': '&apos;', '"': '&quot;' };
  return value.replace(/[<>&'"]/g, character => entities[character]);
}

/** The step envelope the server writes into `Microsoft.VSTS.TCM.Steps` (mirrored, not invented). */
function stepsXml(steps: Array<[string, string]>): string {
  const body = steps
    .map(([action, expected], index) => `<step id="${index + 1}" type="ActionStep"><parameterizedString isformatted="true">${escapeXml(action)}</parameterizedString><parameterizedString isformatted="true">${escapeXml(expected)}</parameterizedString></step>`)
    .join('');
  return `<steps id="0" last="${steps.length}">${body}</steps>`;
}

/** The port's plain step form, turned into the stored envelope: what the server does with `steps`. */
function stepsToXml(steps: string): string {
  const pairs = steps
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map((line) => {
      const [action = '', expected = ''] = line.split('|').map(part => part.trim());
      return [action.replace(/^\d+\.\s*/, ''), expected] as [string, string];
    });
  return stepsXml(pairs);
}

/** The result comment the fake already holds on work item 21, so `outcomesOf` has one to read. */
const SEEDED_RESULT_COMMENT = '**Outcome:** PASSED\n\nRun 4411';

const SEED: Record<string, SeedItem> = {
  12: {
    type: 'Bug',
    title: 'Checkout keeps a stale cart',
    state: 'Active',
    tags: 'regression',
    area: 'sample-project\\Checkout',
    description: '<div>The cart survives sign-out.</div>',
    changed: '2024-05-02T09:00:00Z',
  },
  13: {
    type: 'User Story',
    title: 'Pay with a saved card',
    state: 'Active',
    tags: 'checkout',
    area: 'sample-project\\Checkout',
    changed: '2024-05-02T09:10:00Z',
    created: '2024-04-30T08:00:00Z',
    iteration: 'sample-project\\Sprint 4',
    priority: 1,
    assigned: { displayName: 'Avery Dev' },
    owner: { displayName: 'Rowan QA' },
  },
  21: {
    type: 'Test Case',
    title: '13: TC1: pays with a saved card',
    state: 'Design',
    tags: 'regression; candidate',
    area: 'sample-project\\Checkout',
    changed: '2024-05-02T09:20:00Z',
    steps: stepsXml([['Open checkout', 'The saved card is offered'], ['Pay', 'The order is confirmed']]),
    iteration: 'sample-project\\Sprint 4',
    relations: [13],
  },
  22: {
    type: 'Test Case',
    title: '13: TC2: rejects an expired card',
    state: 'Ready',
    tags: 'candidate',
    area: 'sample-project\\Checkout',
    changed: '2024-05-02T09:30:00Z',
    iteration: 'sample-project\\Sprint 4',
  },
};

interface SentCall {
  tool: string
  args: Record<string, unknown>
}

interface FakeAdo {
  project: string
  call: AdoToolCaller
  /** One `tool:action` string per call, in order; the bare tool name for a tool with no action. */
  calls: string[]
  sent: SentCall[]
  commentsOf: (id: string) => string[]
  itemOf: (id: string) => SeedItem
  links: Array<{ id: number, linkToId: number, type: string }>
  uploads: Array<{ fileName: string, bytes: number }>
}

interface FakeOptions {
  project?: string
  /** The projects `core_list_projects` returns; defaults to the adapter's own project. */
  projects?: string[]
  /** Makes `core_list_projects` fail, the way a signed-out session does. */
  projectsError?: string
}

function fakeAdo(options: FakeOptions = {}): FakeAdo {
  const project = options.project ?? PROJECT;
  const projects = options.projects ?? [PROJECT];
  const calls: string[] = [];
  const sent: SentCall[] = [];
  const items = new Map(Object.entries(SEED).map(([id, seed]) => [id, { ...seed }]));
  // 21 carries the structured result `test:sync` writes; 22 was never run.
  const comments = new Map<string, string[]>([['21', [SEEDED_RESULT_COMMENT]]]);
  const commentDates = new Map<string, string[]>([['21', ['2024-05-02T10:30:00Z']]]);
  const links: Array<{ id: number, linkToId: number, type: string }> = [];
  const uploads: Array<{ fileName: string, bytes: number }> = [];
  /** The `AttachedFile` relations of a work item, newest last: what a trail read reports. */
  const attachedFiles = new Map<string, Array<{ name: string, url: string, size: number }>>();
  /** The `Hyperlink` relations of a work item: the URLs it references. */
  const hyperlinks = new Map<string, string[]>();
  let nextId = 900;

  const itemOrThrow = (id: string): SeedItem => {
    const item = items.get(id);
    if (item === undefined) { throw new Error(`TF401232: Work item ${id} does not exist.`); }
    return item;
  };

  const fieldsOf = (id: string, item: SeedItem): Record<string, unknown> => ({
    'System.Id': Number(id),
    'System.WorkItemType': item.type,
    'System.Title': item.title,
    'System.State': item.state,
    'System.Tags': item.tags,
    'System.AreaPath': item.area,
    'System.IterationPath': item.iteration ?? null,
    'System.Description': item.description ?? null,
    'System.ChangedDate': item.changed,
    'System.CreatedDate': item.created ?? null,
    'System.AssignedTo': item.assigned ?? null,
    'Microsoft.VSTS.Common.Priority': item.priority ?? null,
    'Custom.QAOwner': item.owner ?? null,
    'Microsoft.VSTS.TCM.Steps': item.steps ?? null,
  });

  /**
   * One work item as the tool answers it: `expand` carries every field plus `relations` (the only
   * way the pinned server reports links), `fields` narrows the answer to the names asked for.
   */
  const workItemOf = (id: string, args: Record<string, unknown>): { id: number, fields: Record<string, unknown>, relations?: Array<Record<string, unknown>> } => {
    const item = itemOrThrow(id);
    const all = fieldsOf(id, item);
    if (args.expand !== undefined && args.expand !== null) {
      return {
        id: Number(id),
        fields: all,
        relations: [
          ...(item.relations ?? []).map(linked => ({ rel: 'System.LinkTypes.Related', url: `https://dev.azure.com/sample/_apis/wit/workItems/${linked}` })),
          ...(attachedFiles.get(id) ?? []).map(file => ({ rel: 'AttachedFile', url: file.url, attributes: { name: file.name, resourceSize: file.size } })),
          ...(hyperlinks.get(id) ?? []).map(url => ({ rel: 'Hyperlink', url })),
        ],
      };
    }
    const wanted = args.fields;
    if (!Array.isArray(wanted)) { return { id: Number(id), fields: all }; }
    const picked: Record<string, unknown> = {};
    for (const name of wanted) {
      if (typeof name === 'string' && name in all) { picked[name] = all[name]; }
    }
    return { id: Number(id), fields: picked };
  };

  /** The seed rows a WIQL answers: one filter per criterion clause, then `top` rows. */
  const wiqlIds = (wiql: string, top: unknown): number[] => {
    const filters: Array<(item: SeedItem) => boolean> = [];
    const type = /\[System\.WorkItemType\] = '([^']*)'/.exec(wiql);
    if (type !== null) { filters.push(item => item.type === type[1]); }
    const tag = /\[System\.Tags\] CONTAINS '([^']*)'/.exec(wiql);
    if (tag !== null) { filters.push(item => (item.tags ?? '').split(';').map(one => one.trim()).includes(tag[1])); }
    const iteration = /\[System\.IterationPath\] UNDER '([^']*)'/.exec(wiql);
    if (iteration !== null) { filters.push(item => (item.iteration ?? '').toLowerCase().startsWith(iteration[1].toLowerCase())); }
    const title = /\[System\.Title\] CONTAINS '([^']*)'/.exec(wiql);
    if (title !== null) { filters.push(item => item.title.toLowerCase().includes(title[1].toLowerCase())); }
    const ids = Object.entries(SEED).filter(([, item]) => filters.every(matches => matches(item))).map(([id]) => Number(id));
    return typeof top === 'number' ? ids.slice(0, top) : ids;
  };

  const commentList = (id: string): { count: number, comments: Array<{ id: number, text: string }> } => {
    const texts = comments.get(id) ?? [];
    const dates = commentDates.get(id) ?? [];
    return { count: texts.length, comments: texts.map((text, index) => ({ id: index + 1, text, createdDate: dates[index] ?? '2024-05-02T10:30:00Z' })) };
  };

  const call: AdoToolCaller = async (tool, args) => {
    calls.push(typeof args.action === 'string' ? `${tool}:${args.action}` : tool);
    sent.push({ tool, args });

    if (tool === 'core_list_projects') {
      if (options.projectsError !== undefined) { throw new Error(options.projectsError); }
      return projects.map(name => ({ id: `project-${name}`, name }));
    }

    if (tool === 'wit_work_item') {
      const action = String(args.action);
      if (action === 'get') { return workItemOf(String(args.id), args); }
      if (action === 'get_batch') {
        const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
        return ids.filter(id => items.has(id)).map(id => workItemOf(id, args));
      }
      if (action === 'get_type') {
        return {
          name: String(args.workItemType),
          states: [
            { name: 'New', category: 'Proposed' },
            { name: 'Active', category: 'InProgress' },
            { name: 'Design', category: 'Proposed' },
            { name: 'Ready', category: 'InProgress' },
            { name: 'Closed', category: 'Completed' },
          ],
        };
      }
      if (action === 'list_comments') {
        itemOrThrow(String(args.workItemId));
        return commentList(String(args.workItemId));
      }
      throw new Error(`unexpected wit_work_item action: ${action}`);
    }

    if (tool === 'wit_query') {
      const ids = wiqlIds(String(args.wiql), args.top);
      return {
        queryType: 'flat',
        queryResultType: 'workItem',
        asOf: '2024-05-02T10:00:00Z',
        columns: [{ referenceName: 'System.Id', name: 'ID' }],
        workItems: ids.map(id => ({ id, url: `https://dev.azure.com/sample/_apis/wit/workItems/${id}` })),
      };
    }

    if (tool === 'testplan') {
      const action = String(args.action);
      if (action === 'list_suites') {
        // 501 is requirement-based on 13 (a top-level suite); 502 is static inside it.
        return { testSuites: [{ id: 501, name: 'ATS: 13', requirementId: 13, children: [{ id: 502, name: 'ATS: 13 nested' }] }] };
      }
      if (action === 'list_plans') {
        return { value: [{ id: 77, name: 'Regression' }] };
      }
      if (action === 'list_cases') {
        const bySuite: Record<string, number[]> = { 501: [21], 502: [22] };
        return { testCases: (bySuite[String(args.suiteId)] ?? []).map(id => ({ workItem: { id, name: `case ${id}` }, pointAssignments: [] })) };
      }
      throw new Error(`unexpected testplan action: ${action}`);
    }

    if (tool === 'testplan_test_case_write') {
      const action = String(args.action);
      if (action === 'create') {
        const id = String(nextId++);
        items.set(id, {
          type: 'Test Case',
          title: String(args.title),
          state: 'Design',
          tags: '',
          area: String(args.areaPath ?? 'sample-project'),
          changed: '2024-05-02T11:00:00Z',
          steps: args.steps === undefined ? undefined : stepsToXml(String(args.steps)),
        });
        return { id: Number(id), fields: fieldsOf(id, items.get(id)!) };
      }
      if (action === 'update_steps') {
        itemOrThrow(String(args.id)).steps = stepsToXml(String(args.steps));
        return { id: Number(args.id), fields: fieldsOf(String(args.id), itemOrThrow(String(args.id))) };
      }
      throw new Error(`unexpected testplan_test_case_write action: ${action}`);
    }

    if (tool === 'wit_work_item_comment_write') {
      const id = String(args.workItemId);
      itemOrThrow(id);
      comments.set(id, [...(comments.get(id) ?? []), String(args.text)]);
      return { id: comments.get(id)!.length, text: String(args.text) };
    }

    if (tool === 'wit_work_item_attachment_upload') {
      const bytes = Buffer.from(String(args.content), 'base64').length;
      uploads.push({ fileName: String(args.fileName), bytes });
      return { id: `attachment-${uploads.length}`, url: `https://dev.azure.com/sample/_apis/wit/attachments/attachment-${uploads.length}?fileName=${encodeURIComponent(String(args.fileName))}` };
    }

    if (tool === 'wit_work_item_attachment_link') {
      itemOrThrow(String(args.workItemId));
      const url = String(args.attachmentUrl);
      const upload = uploads.find(one => url.includes(one.fileName));
      attachedFiles.set(String(args.workItemId), [...(attachedFiles.get(String(args.workItemId)) ?? []), { name: upload?.fileName ?? '', url, size: upload?.bytes ?? 0 }]);
      return { attachmentUrl: url, workItemId: Number(args.workItemId) };
    }

    if (tool === 'wit_work_item_link_write') {
      if (args.type === 'hyperlink' && typeof args.url === 'string') {
        const id = String(args.id);
        itemOrThrow(id);
        hyperlinks.set(id, [...(hyperlinks.get(id) ?? []), args.url]);
        return { id: Number(id) };
      }
      const updates = Array.isArray(args.updates) ? args.updates as Array<Record<string, unknown>> : [];
      for (const update of updates) {
        links.push({ id: Number(update.id), linkToId: Number(update.linkToId), type: String(update.type) });
      }
      return links.map(link => ({ id: link.id }));
    }

    if (tool === 'wit_work_item_write') {
      const updates = Array.isArray(args.updates) ? args.updates as Array<Record<string, unknown>> : [];
      const item = itemOrThrow(String(args.id));
      for (const update of updates) {
        if (update.path === '/fields/System.State') { item.state = String(update.value); }
      }
      return { id: Number(args.id), fields: fieldsOf(String(args.id), item) };
    }

    throw new Error(`the adapter called an undocumented tool: ${tool}`);
  };

  return {
    project,
    call,
    calls,
    sent,
    commentsOf: (id: string) => comments.get(id) ?? [],
    itemOf: (id: string) => itemOrThrow(id),
    links,
    uploads,
  };
}

const make: ContractFactory = (options = {}): ContractCase => {
  const ado = fakeAdo({ project: options.project ?? PROJECT });
  return {
    port: createAzureDevOpsTracker({ call: ado.call, project: options.project ?? PROJECT, testPlanId: FIXTURE.plan, extraFields: [FIXTURE.ownerField] }),
    calls: ado.calls,
    fixture: FIXTURE,
  };
};

function tracker() {
  const ado = fakeAdo();
  return {
    ado,
    port: createAzureDevOpsTracker({ call: ado.call, project: PROJECT, testPlanId: FIXTURE.plan, extraFields: [FIXTURE.ownerField] }),
  };
}

function lastCall(ado: FakeAdo): SentCall {
  return ado.sent[ado.sent.length - 1];
}

describe('createAzureDevOpsTracker', () => {
  it('names the source it implements', () => {
    expect(tracker().port.name).toBe('azure-devops');
  });

  it('health reads core_list_projects filtered by the configured project', async () => {
    const { ado, port } = tracker();
    expect(await port.health()).toEqual({
      ok: true,
      project: PROJECT,
      detail: `core_list_projects lists "${PROJECT}"`,
    });
    expect(ado.sent).toEqual([{ tool: 'core_list_projects', args: { projectNameFilter: PROJECT } }]);
  });

  it('health fails by name when the org lists another project', async () => {
    const ado = fakeAdo({ projects: ['another-project'] });
    const port = createAzureDevOpsTracker({ call: ado.call, project: PROJECT });
    const health = await port.health();
    expect(health.ok).toBe(false);
    expect(health.project).toBe(PROJECT);
    expect(health.detail).toContain(`no project named "${PROJECT}"`);
    expect(health.detail).toContain('another-project');
  });

  it('health reports a failing server instead of throwing', async () => {
    const ado = fakeAdo({ projectsError: 'Azure DevOps MCP tool returned an error: unauthorized' });
    const port = createAzureDevOpsTracker({ call: ado.call, project: PROJECT });
    const health = await port.health();
    expect(health.ok).toBe(false);
    expect(health.detail).toContain('unauthorized');
  });

  it('health needs no tool call when no project is configured', async () => {
    const ado = fakeAdo();
    const port = createAzureDevOpsTracker({ call: ado.call, project: '  ' });
    const health = await port.health();
    expect(health.ok).toBe(false);
    expect(health.detail).toContain('AZURE_DEVOPS_PROJECT');
    expect(ado.calls).toEqual([]);
  });

  it('readItems reads each item expanded, so its links come with it', async () => {
    const { ado, port } = tracker();
    const items = await port.readItems(['21', '13']);
    expect(ado.sent).toEqual([
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 21, expand: 'Relations' } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 13, expand: 'Relations' } },
    ]);
    expect(items.map(item => item.id)).toEqual(['21', '13']);
    expect(items[0]).toEqual({
      id: '21',
      type: 'Test Case',
      title: '13: TC1: pays with a saved card',
      state: 'Design',
      tags: ['regression', 'candidate'],
      areaPath: 'sample-project\\Checkout',
      description: null,
      updatedAt: '2024-05-02T09:20:00Z',
      createdAt: null,
      priority: null,
      iteration: 'sample-project\\Sprint 4',
      assignedTo: null,
      component: null,
      links: ['13'],
      edges: [{ id: '13', kind: 'related' }],
      extra: {},
    });
    expect(items[1].links).toEqual([]);
    expect(items[1].priority).toBe('1');
    expect(items[1].assignedTo).toBe('Avery Dev');
    expect(items[1].extra).toEqual({ 'Custom.QAOwner': 'Rowan QA' });
    expect(items[1].createdAt).toBe('2024-04-30T08:00:00Z');
  });

  it('queryItems runs the WIQL, then reads the ids it returned', async () => {
    const { ado, port } = tracker();
    const items = await port.queryItems(FIXTURE.query);
    expect(ado.sent).toEqual([
      { tool: 'wit_query', args: { action: 'wiql', project: PROJECT, wiql: FIXTURE.query, top: 1000 } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 13, expand: 'Relations' } },
    ]);
    expect(items.map(item => item.id)).toEqual(['13']);
  });

  it('queryItems reads the fields a caller names, and their links alongside', async () => {
    const { ado, port } = tracker();
    const items = await port.queryItems(FIXTURE.query, ['System.Id', 'System.Title']);
    expect(ado.sent.slice(1)).toEqual([
      { tool: 'wit_work_item', args: { action: 'get_batch', project: PROJECT, ids: [13], fields: ['System.Id', 'System.Title'] } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 13, expand: 'Relations' } },
    ]);
    expect(items[0].links).toEqual([]);
  });

  it('searchItems assembles the WIQL of each criterion and folds the rows it returns', async () => {
    const { ado, port } = tracker();
    /** The WIQL the adapter sent from `from` onwards: a read follows it with its `get` calls. */
    const wiqlSince = (from: number): string | undefined => ado.sent.slice(from).find(call => call.tool === 'wit_query')?.args.wiql as string | undefined;

    const byType = await port.searchItems({ type: 'Test Case' });
    expect(ado.sent[0]).toEqual({
      tool: 'wit_query',
      args: {
        action: 'wiql',
        project: PROJECT,
        wiql: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = \'Test Case\' ORDER BY [System.Id]',
        top: 1000,
      },
    });
    expect(byType.map(item => item.id)).toEqual(['21', '22']);

    const beforeTag = ado.sent.length;
    const byTag = await port.searchItems({ tag: FIXTURE.tag });
    expect(wiqlSince(beforeTag)).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS \'regression\' ORDER BY [System.Id]');
    expect(byTag.map(item => item.id)).toContain(FIXTURE.case);

    const beforeIteration = ado.sent.length;
    const byIteration = await port.searchItems({ iteration: FIXTURE.iteration });
    expect(wiqlSince(beforeIteration)).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.IterationPath] UNDER \'sample-project\\Sprint 4\' ORDER BY [System.Id]');
    expect(byIteration.map(item => item.id)).toContain(FIXTURE.case);

    const beforeText = ado.sent.length;
    const byText = await port.searchItems({ text: FIXTURE.text });
    expect(wiqlSince(beforeText)).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Title] CONTAINS \'pays with a saved card\' ORDER BY [System.Id]');
    expect(byText.map(item => item.id)).toEqual([FIXTURE.case]);
  });

  it('searchItems joins every criterion it is given, and caps at the limit it is given', async () => {
    const { ado, port } = tracker();
    const items = await port.searchItems({ type: 'Test Case', tag: FIXTURE.tag, limit: 1 });
    expect(ado.sent[0].args).toEqual({
      action: 'wiql',
      project: PROJECT,
      wiql: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = \'Test Case\' AND [System.Tags] CONTAINS \'regression\' ORDER BY [System.Id]',
      top: 1,
    });
    expect(items.map(item => item.id)).toEqual([FIXTURE.case]);
  });

  it('searchItems refuses an empty search and a limit that is not a row count, before any call', async () => {
    const { ado, port } = tracker();
    const empty = await refusal(port.searchItems({}));
    expect(empty.code).toBe('refused');
    expect(empty.message).toContain('criterion');

    const limit = await refusal(port.searchItems({ type: 'Test Case', limit: 0 }));
    expect(limit.code).toBe('refused');
    expect(limit.message).toContain('limit');
    expect(ado.calls).toEqual([]);
  });

  it('statesOf reads the work item type definition', async () => {
    const { ado, port } = tracker();
    expect(await port.statesOf('Test Case')).toEqual(['New', 'Active', 'Design', 'Ready', 'Closed']);
    expect(ado.sent).toEqual([{
      tool: 'wit_work_item',
      args: { action: 'get_type', project: PROJECT, workItemType: 'Test Case' },
    }]);
  });

  it('listCases walks the plan\'s suites, in order, and reads the cases once', async () => {
    const { ado, port } = tracker();
    const cases = await port.listCases({ planId: FIXTURE.plan });
    expect(ado.sent).toEqual([
      { tool: 'testplan', args: { action: 'list_suites', project: PROJECT, planId: 77 } },
      { tool: 'testplan', args: { action: 'list_cases', project: PROJECT, planId: 77, suiteId: 501 } },
      { tool: 'testplan', args: { action: 'list_cases', project: PROJECT, planId: 77, suiteId: 502 } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 21, expand: 'Relations' } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 22, expand: 'Relations' } },
    ]);
    expect(cases.map(one => one.id)).toEqual(['21', '22']);
    expect(cases[0].testPlanId).toBe(FIXTURE.plan);
    expect(cases[0].steps).toBeNull();
    // 501 is requirement-based on 13; 502 is static, so its case names no requirement.
    expect(cases.map(one => one.requirement)).toEqual(['13', null]);
  });

  it('listCases narrows to one suite when one is named', async () => {
    const { ado, port } = tracker();
    const cases = await port.listCases({ planId: FIXTURE.plan, suiteId: FIXTURE.suite });
    expect(ado.sent).toEqual([
      { tool: 'testplan', args: { action: 'list_cases', project: PROJECT, planId: 77, suiteId: 501 } },
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 21, expand: 'Relations' } },
    ]);
    expect(cases.map(one => one.id)).toEqual(['21']);
  });

  it('listCases falls back to the configured test plan', async () => {
    const { ado, port } = tracker();
    await port.listCases({});
    expect(ado.sent[0]).toEqual({ tool: 'testplan', args: { action: 'list_suites', project: PROJECT, planId: 77 } });
  });

  it('listCases reads every plan the project holds when none is named or configured', async () => {
    const ado = fakeAdo();
    const port = createAzureDevOpsTracker({ call: ado.call, project: PROJECT });
    const cases = await port.listCases({});
    expect(ado.sent[0]).toEqual({ tool: 'testplan', args: { action: 'list_plans', project: PROJECT } });
    expect(cases.map(one => one.id)).toEqual(['21', '22']);
  });

  it('listCases refuses a suite with no plan: a suite lives inside one', async () => {
    const ado = fakeAdo();
    const port = createAzureDevOpsTracker({ call: ado.call, project: PROJECT });
    const error = await refusal(port.listCases({ suiteId: FIXTURE.suite }));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('AZURE_DEVOPS_TEST_PLAN_ID');
    expect(ado.calls).toEqual([]);
  });

  it('readCase reads the Test Case with its steps, normalized to the port\'s plain form', async () => {
    const { ado, port } = tracker();
    const found = await port.readCase('21');
    expect(ado.sent).toEqual([{
      tool: 'wit_work_item',
      args: { action: 'get', project: PROJECT, id: 21, expand: 'Relations' },
    }]);
    expect(found?.steps).toBe('1. Open checkout|The saved card is offered\n2. Pay|The order is confirmed');
    expect(found?.testPlanId).toBe(FIXTURE.plan);
    expect(found?.links).toEqual(['13']);
  });

  it('readCase refuses an id that names another work item type', async () => {
    const { port } = tracker();
    const error = await refusal(port.readCase('12'));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"Bug"');
    expect(error.message).toContain('not a "Test Case"');
  });

  it('refuses an id that is not an Azure DevOps id, by name and before any call', async () => {
    const { ado, port } = tracker();
    const error = await refusal(port.readItems([MALFORMED_ID]));
    expect(error.code).toBe('refused');
    expect(error.message).toContain(MALFORMED_ID);
    expect(error.message).toContain('digits');
    expect(ado.calls).toEqual([]);
  });

  it('createCase writes the documented create call', async () => {
    const { ado, port } = tracker();
    const created = await port.createCase({
      title: '13: TC3: pays with a new card',
      steps: '1. Open checkout|The saved card is offered',
      priority: 2,
      areaPath: 'sample-project\\Checkout',
      iterationPath: 'sample-project\\Sprint 4',
    });
    expect(ado.sent).toEqual([{
      tool: 'testplan_test_case_write',
      args: {
        action: 'create',
        project: PROJECT,
        title: '13: TC3: pays with a new card',
        steps: '1. Open checkout|The saved card is offered',
        priority: 2,
        areaPath: 'sample-project\\Checkout',
        iterationPath: 'sample-project\\Sprint 4',
      },
    }]);
    expect(created.id).toBe('900');
    expect(created.type).toBe('Test Case');
  });

  it('createCase sends nothing for the fields a caller leaves out', async () => {
    const { ado, port } = tracker();
    await port.createCase({ title: '13: TC4: minimal' });
    expect(lastCall(ado).args).toEqual({ action: 'create', project: PROJECT, title: '13: TC4: minimal' });
  });

  it('updateCaseSteps writes the documented update_steps call', async () => {
    const { ado, port } = tracker();
    const steps = '1. Pay with the saved card|The order is confirmed';
    await port.updateCaseSteps('21', steps);
    expect(ado.sent).toEqual([{
      tool: 'testplan_test_case_write',
      args: { action: 'update_steps', project: PROJECT, id: 21, steps },
    }]);
  });

  it('comment posts a Markdown comment', async () => {
    const { ado, port } = tracker();
    await port.comment('13', '## Ready for review');
    expect(ado.sent).toEqual([{
      tool: 'wit_work_item_comment_write',
      args: { action: 'add', project: PROJECT, workItemId: 13, format: 'Markdown', text: '## Ready for review' },
    }]);
  });

  it('attach uploads the bytes as base64, then links the returned URL', async () => {
    const { ado, port } = tracker();
    const bytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47]);
    const url = await port.attach('12', { name: 'evidence.png', bytes });
    expect(ado.sent).toEqual([
      { tool: 'wit_work_item_attachment_upload', args: { project: PROJECT, fileName: 'evidence.png', content: 'iVBORw==' } },
      { tool: 'wit_work_item_attachment_link', args: { project: PROJECT, workItemId: 12, attachmentUrl: url, comment: 'Evidence: evidence.png' } },
    ]);
    expect(ado.uploads).toEqual([{ fileName: 'evidence.png', bytes: 4 }]);
    expect(url).toContain('attachment-1');
  });

  it('the trail reads the files, comments and references one item carries', async () => {
    const { ado, port } = tracker();
    await port.comment('13', 'Reproduced on staging, build 2026.10.24-3.');
    const url = await port.attach('13', { name: 'evidence.png', bytes: new Uint8Array([0x89, 0x50, 0x4E, 0x47]) });
    await port.trail!.reference('13', { url: 'https://claude.ai/artifact/0000aaaa-7001' });

    const trail = await port.trail!.read('13');
    expect(trail.attachments).toEqual([{ name: 'evidence.png', url, size: 4 }]);
    expect(trail.comments).toEqual(['Reproduced on staging, build 2026.10.24-3.']);
    expect(trail.references).toEqual(['https://claude.ai/artifact/0000aaaa-7001']);
    expect(ado.sent.slice(-2)).toEqual([
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 13, expand: 'Relations' } },
      { tool: 'wit_work_item', args: { action: 'list_comments', project: PROJECT, workItemId: 13 } },
    ]);
  });

  it('the trail writes a URL reference the way the tool documents a hyperlink', async () => {
    const { ado, port } = tracker();
    await port.trail!.reference('13', { url: 'https://claude.ai/artifact/0000aaaa-7001', title: 'ignored by the tool' });
    expect(ado.sent).toEqual([{
      tool: 'wit_work_item_link_write',
      args: { action: 'link', project: PROJECT, id: 13, type: 'hyperlink', url: 'https://claude.ai/artifact/0000aaaa-7001' },
    }]);
    expect(ado.links).toEqual([]);
  });

  it('the trail reports an item that carries nothing as empty, never as an error', async () => {
    const { port } = tracker();
    expect(await port.trail!.read('22')).toEqual({ attachments: [], comments: [], references: [] });
  });

  it('the trail reads the comments the work item really holds, in order', async () => {
    const { port } = tracker();
    await port.comment('13', 'first');
    await port.comment('13', 'second');
    expect((await port.trail!.read('13')).comments).toEqual(['first', 'second']);
  });

  it('the trail reports an id the tracker does not hold as not-found', async () => {
    const { port } = tracker();
    const error = await refusal(port.trail!.read(FIXTURE.missing));
    expect(error.code).toBe('not-found');
    expect(error.message).toContain(FIXTURE.missing);
  });

  it('the trail refuses a malformed id and an empty reference URL, before any call', async () => {
    const { ado, port } = tracker();
    const malformed = await refusal(port.trail!.read(MALFORMED_ID));
    expect(malformed.code).toBe('refused');
    expect(malformed.message).toContain('digits');
    const empty = await refusal(port.trail!.reference('13', { url: ' ' }));
    expect(empty.code).toBe('refused');
    expect(empty.message).toContain('URL');
    expect(ado.calls).toEqual([]);
  });

  it('the trail fails by name while the project is unset', async () => {
    const ado = fakeAdo();
    const port = createAzureDevOpsTracker({ call: ado.call, project: '' });
    const error = await refusal(port.trail!.read('13'));
    expect(error.code).toBe('unconfigured');
    expect(error.message).toContain('AZURE_DEVOPS_PROJECT');
    expect(ado.calls).toEqual([]);
  });

  it('link writes the real link type of every kind, on one update', async () => {
    const { ado, port } = tracker();
    await port.link('21', '13', 'tests');
    expect(ado.links).toEqual([{ id: 21, linkToId: 13, type: 'tests' }]);

    await port.link('13', '21', 'tested-by');
    await port.link('12', '13', 'related');
    await port.link('12', '13', 'child');
    await port.link('12', '13', 'parent');
    expect(ado.links.slice(1)).toEqual([
      { id: 13, linkToId: 21, type: 'tested by' },
      { id: 12, linkToId: 13, type: 'related' },
      { id: 12, linkToId: 13, type: 'child' },
      { id: 12, linkToId: 13, type: 'parent' },
    ]);
    expect(ado.sent.at(-1)).toEqual({
      tool: 'wit_work_item_link_write',
      args: { action: 'link', project: PROJECT, updates: [{ id: 12, linkToId: 13, type: 'parent' }] },
    });
  });

  it('writeState writes System.State, the field the process template reads', async () => {
    const { ado, port } = tracker();
    await port.writeState('13', 'Closed');
    expect(ado.sent).toEqual([{
      tool: 'wit_work_item_write',
      args: {
        action: 'update',
        project: PROJECT,
        id: 13,
        updates: [{ op: 'replace', path: '/fields/System.State', value: 'Closed' }],
      },
    }]);
    expect(ado.itemOf('13').state).toBe('Closed');
  });

  it('recordResult reads the type, checks the marker, then writes the built comment', async () => {
    const { ado, port } = tracker();
    const detail = {
      caseId: '21',
      outcome: 'FAILED' as const,
      runId: 'run-42',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: 1500,
      reference: 'tests/e2e/checkout.spec.ts:42 › pays with a saved card',
      error: 'expected 201, got 500',
    };
    expect(await port.recordResult(detail)).toEqual({ written: true, skipped: false, reason: null });

    expect(ado.sent).toEqual([
      { tool: 'wit_work_item', args: { action: 'get', project: PROJECT, id: 21, fields: ['System.WorkItemType'] } },
      { tool: 'wit_work_item', args: { action: 'list_comments', project: PROJECT, workItemId: 21 } },
      { tool: 'wit_work_item_comment_write', args: { action: 'add', project: PROJECT, workItemId: 21, format: 'Markdown', text: buildResultComment(detail) } },
    ]);
    // 21 carries the result the fake seeded; the run writes the second one.
    expect(ado.commentsOf('21')).toEqual([SEEDED_RESULT_COMMENT, buildResultComment(detail)]);
  });

  it('recordResult skips a run already recorded, without a second comment', async () => {
    const { ado, port } = tracker();
    const detail = {
      caseId: '21',
      outcome: 'PASSED' as const,
      runId: 'run-42',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: 900,
      reference: null,
      error: null,
    };
    await port.recordResult(detail);
    const before = ado.sent.length;

    const again = await port.recordResult(detail);
    expect(again.written).toBe(false);
    expect(again.skipped).toBe(true);
    expect(again.reason).toContain('run-42');
    expect(ado.sent.slice(before).map(one => `${one.tool}:${String(one.args.action)}`)).toEqual([
      'wit_work_item:get',
      'wit_work_item:list_comments',
    ]);
    expect(ado.commentsOf('21')).toEqual([SEEDED_RESULT_COMMENT, buildResultComment(detail)]);
  });

  it('recordResult refuses a work item that is not a Test Case', async () => {
    const { ado, port } = tracker();
    const error = await refusal(port.recordResult({
      caseId: '12',
      outcome: 'PASSED',
      runId: 'run-1',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: null,
      reference: null,
      error: null,
    }));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"Bug"');
    expect(ado.commentsOf('12')).toEqual([]);
  });

  it('recordResult fails by name on an id the tracker does not hold', async () => {
    const { port } = tracker();
    const error = await refusal(port.recordResult({
      caseId: '999999',
      outcome: 'PASSED',
      runId: 'run-1',
      executedAt: '2024-05-02T12:00:00.000Z',
      durationMs: null,
      reference: null,
      error: null,
    }));
    expect(error.code).toBe('not-found');
    expect(error.message).toContain('999999');
  });

  it('readCase reports a failing server as unavailable, never as an absent case', async () => {
    const ado = fakeAdo();
    const port = createAzureDevOpsTracker({
      call: async (tool, args) => {
        if (tool === 'wit_work_item') { throw new Error('Azure DevOps MCP tool returned an error: unauthorized'); }
        return ado.call(tool, args);
      },
      project: PROJECT,
    });
    const error = await refusal(port.readCase('21'));
    expect(error.code).toBe('unavailable');
    expect(error.message).toContain('unauthorized');
  });
});

describe('resolveTracker and resolveResults', () => {
  const options = () => {
    const ado = fakeAdo();
    return { ado, options: { call: ado.call, project: PROJECT, testPlanId: FIXTURE.plan } };
  };

  it('resolves the azure-devops adapter', () => {
    const { options: built } = options();
    expect(resolveTracker('azure-devops', built).name).toBe('azure-devops');
    expect(typeof resolveResults('azure-devops', built).recordResult).toBe('function');
  });

  it('fails by name for a tracker this build does not carry yet', () => {
    for (const source of ['jira-xray', 'jira-native']) {
      const { options: built } = options();
      const error = refusalOf(() => resolveTracker(source, built));
      expect(error.code).toBe('unconfigured');
      expect(error.message).toContain(source);
      expect(() => resolveTracker(source, built)).toThrow(TrackerError);
    }
  });

  it('says there is no adapter for none, and names an unknown value', () => {
    const { options: built } = options();
    expect(() => resolveTracker('none', built)).toThrow(/no tracker/);
    const error = refusalOf(() => resolveTracker('jira', built));
    expect(error.code).toBe('refused');
    expect(error.message).toContain('"jira"');
  });
});

trackerContractTests('azure-devops', make);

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
