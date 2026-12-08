import type { CollectResult, GapList } from '../cli/lib/behaviour-coverage/types.ts';
import type { TrackerCase, TrackerItem, TrackerPort } from '../cli/lib/tracker/port.ts';
import type { Deps } from './context-coverage.ts';

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { buildMiniRepo, FIXTURES, noGit } from '../cli/lib/behaviour-coverage/fixtures/mini-repo.ts';
import { COVERAGE_LABEL } from '../cli/lib/behaviour-coverage/propose.ts';
import { NO_BEHAVIOUR_SOURCE, readManifest, run, seedFromMap } from './context-coverage.ts';

let repo: string;
let outDir: string;
let out: string;
let err: string;
const io = { out: (s: string) => { out += s; }, err: (s: string) => { err += s; } };
const NOW = new Date('2026-01-14T16:00:00Z');
/** Restored after every test: the suite reads the project name from the environment first. */
const ENV_PROJECT = process.env.AZURE_DEVOPS_PROJECT;

/**
 * The synthetic test repository, in the tracker PORT's terms: `11` is an ATC in the manifest and
 * tagged regression; `12` is a manual Test whose only link is the Test Suite `31` (a suite is
 * not a coverable); `13` reaches Story `2` through its own link; `14` is Deprecated; `16` says
 * Automated with no ATC; `17` is still in Design; ATC `15` has no Test. Tech Story `51` anchors
 * the gap `e2e#feature-catalog/BR-003`.
 */
interface WorkItem {
  id: number
  type: string
  title: string
  state?: string
  tags?: string
  area?: string
  changed?: string
  description?: string
  links?: number[]
}

const WORK_ITEMS: WorkItem[] = [
  { id: 11, type: 'Test Case', title: 'Order total subtracts the discount', state: 'Automated', tags: 'regression', area: 'Demo\\Billing', changed: '2026-01-12T10:00:00.000+0000', links: [1] },
  { id: 12, type: 'Test Case', title: 'Checkout confirms the paid total', state: 'Manual', area: 'Demo\\Billing', changed: '2026-01-12T11:00:00.000+0000', links: [31] },
  { id: 13, type: 'Test Case', title: 'Apply a coupon at checkout', state: 'Ready', area: 'Demo\\Billing', changed: '2026-01-12T12:00:00.000+0000', links: [2] },
  { id: 14, type: 'Test Case', title: 'Out-of-stock products are hidden', state: 'Deprecated', tags: 'regression', area: 'Demo\\Catalog', changed: '2026-01-11T09:00:00.000+0000' },
  { id: 16, type: 'Test Case', title: 'Saved search survives a sign-out', state: 'Automated', area: 'Demo\\Catalog', changed: '2026-01-11T10:00:00.000+0000' },
  { id: 17, type: 'Test Case', title: 'Saving a search needs a signed-in buyer', state: 'Design', area: 'Demo\\Catalog', changed: '2026-01-13T08:00:00.000+0000' },
  { id: 1, type: 'Story', title: 'Checkout' },
  { id: 2, type: 'Story', title: 'Catalog browsing' },
  { id: 31, type: 'Test Suite', title: 'Checkout suite' },
  {
    id: 51,
    type: 'Tech Story',
    title: 'Coverage: Catalog: Search results hide products that are out of stock',
    tags: COVERAGE_LABEL,
    description: '<div>Anchors regression coverage.</div><div>coverage-gap-id: e2e#feature-catalog/BR-003</div>',
  },
];

const TEST_CASES = WORK_ITEMS.filter(w => w.type === 'Test Case');

function asItem(one: WorkItem): TrackerItem {
  return {
    id: String(one.id),
    type: one.type,
    title: one.title,
    state: one.state ?? '',
    tags: (one.tags ?? '').split(';').map(tag => tag.trim()).filter(Boolean),
    areaPath: one.area ?? null,
    description: one.description ?? null,
    updatedAt: one.changed ?? null,
    createdAt: null,
    priority: null,
    iteration: null,
    assignedTo: null,
    component: null,
    links: (one.links ?? []).map(String),
    edges: [],
    extra: {},
  };
}

/**
 * A fake tracker port over the fixture repository: the two searches `collect` makes, the read of
 * the ids they link to, and nothing else. `calls` records `search:<criteria>` and `read:<ids>`.
 */
function fakeTracker(overrides: Partial<TrackerPort> = {}): { calls: string[], port: TrackerPort } {
  const calls: string[] = [];
  const port: TrackerPort = {
    name: 'fake',
    health: async () => ({ ok: true, project: 'DEMO', detail: 'the fake tracker answers' }),
    readItems: async (ids) => {
      calls.push(`read:${ids.join(',')}`);
      return WORK_ITEMS.filter(one => ids.includes(String(one.id))).map(asItem);
    },
    queryItems: async () => { throw new Error('the coverage inventory does not run a raw query'); },
    searchItems: async (criteria) => {
      calls.push(`search:${Object.entries(criteria).map(([key, value]) => `${key}=${String(value)}`).join('&')}`);
      if (criteria.tag === COVERAGE_LABEL) { return WORK_ITEMS.filter(one => (one.tags ?? '').split(';').map(tag => tag.trim()).includes(COVERAGE_LABEL)).map(asItem); }
      if (criteria.type === 'Test Case') { return TEST_CASES.map(asItem); }
      return [];
    },
    statesOf: async () => [],
    listCases: async (ref): Promise<TrackerCase[]> => { calls.push(`listCases:${ref.planId ?? ''}`); return []; },
    readCase: async () => null,
    createCase: async () => { throw new Error('the coverage inventory never creates a case'); },
    updateCaseSteps: async () => { throw new Error('the coverage inventory never writes steps'); },
    comment: async () => { throw new Error('the coverage inventory never comments'); },
    attach: async () => { throw new Error('the coverage inventory never attaches'); },
    link: async () => { throw new Error('the coverage inventory never links'); },
    writeState: async () => { throw new Error('the coverage inventory never writes a state'); },
    ...overrides,
  };
  return { calls, port };
}

let tracker: { calls: string[], port: TrackerPort };
const deps = (now = NOW): Deps => ({ tracker: tracker.port, git: noGit, now: () => now });
const read = <T>(name: string): T => JSON.parse(readFileSync(join(outDir, name), 'utf8')) as T;
const cli = async (argv: string[], d: Deps = deps()) => run([...argv, '--root', repo, '--out-dir', outDir], repo, io, d);

beforeEach(() => {
  tracker = fakeTracker();
  delete process.env.AZURE_DEVOPS_PROJECT;
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'coverage-')));
  outDir = join(repo, 'out');
  out = '';
  err = '';
});
afterEach(() => {
  if (ENV_PROJECT !== undefined) { process.env.AZURE_DEVOPS_PROJECT = ENV_PROJECT; }
  rmSync(repo, { recursive: true, force: true });
});

describe('collect -> classify -> propose on the fixture project', () => {
  beforeEach(() => { buildMiniRepo(repo); });

  test('collect reads the map seed, the manifest and the TMS inventory', async () => {
    expect(await cli(['collect'])).toBe(0);
    const c = read<CollectResult>('collect.json');
    expect(c.sources.maps.map(m => [m.map, m.state])).toEqual([['e2e', 'generated'], ['api', 'no-skill'], ['data', 'placeholder']]);
    expect(c.seed.map(s => s.id)).toEqual([
      'e2e#feature-billing',
      'e2e#feature-billing/BR-001',
      'e2e#feature-billing/BR-002',
      'e2e#feature-billing/FEAT-001',
      'e2e#feature-catalog',
      'e2e#feature-catalog/BR-003',
      'e2e#feature-catalog/BR-004',
      'e2e#feature-catalog/FEAT-002',
    ]);
    expect(c.seed.find(s => s.id === 'e2e#feature-billing/FEAT-001')!.title).toBe('Checkout');
    expect(c.tests.map(t => [t.key, t.kind, t.in_tms, t.deprecated])).toEqual([
      ['11', 'automated', true, false],
      ['12', 'manual', true, false],
      ['13', 'manual', true, false],
      ['14', 'manual', true, true],
      ['15', 'automated', false, false],
      ['16', 'manual', true, false],
      ['17', 'manual', true, false],
    ]);
    expect(c.tests.find(t => t.key === '17')!.in_design).toBe(true);
    expect(c.tests.find(t => t.key === '13')!.coverables).toEqual(['2']);
    expect(c.tests.find(t => t.key === '12')!.coverables).toEqual([]);
    expect(c.sources.tms).toEqual({ modality: 'azure-devops', state: 'read', reason: null });
    expect(c.sources.manifest).toMatchObject({ state: 'read', ref: 'working-tree', production: 'main' });
    expect(c.warnings).toEqual([
      '16: TMS status is automated but no ATC with this id is in the manifest at working-tree: counted as manual',
      'ATC 15 (tests/components/api/OrdersApi.ts) has no Test in the TMS',
    ]);
    expect(c.anchors.map(a => a.key)).toEqual(['51']);
  });

  test('classify buckets the fixture judgments, orders the gaps and writes the run history', async () => {
    await cli(['collect']);
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    expect(await cli(['classify'])).toBe(0);
    const list = read<GapList>('gap-list.json');
    expect(list.denominators.buckets).toEqual({ 'automated': 1, 'manual-only': 1, 'weak': 1, 'uncovered': 2 });
    expect(list.gaps).toEqual(['e2e#feature-billing/BR-002', 'e2e#feature-catalog/BR-003', 'e2e#feature-catalog/BR-004']);
    expect(list.unjudged_seed).toEqual(['e2e#feature-catalog/FEAT-002']);
    expect(list.behaviours.find(b => b.id === 'e2e#feature-catalog/BR-003')!.tech_story).toBe('51');
    expect(list.behaviours.find(b => b.id === 'e2e#feature-billing/BR-002')!.covered_by[0].outside_regression).toBe(true);
    expect(readdirSync(join(outDir, 'runs'))).toEqual([`${list.run_id}.json`]);
    const md = readFileSync(join(outDir, 'gap-list.md'), 'utf8');
    expect(md).toContain('| 1 | CRITICAL (Checkout and payment) | weak | Billing |');
    expect(md).toContain('The business-data-context map is placeholder');
    expect(md).toContain('MTP flow "Saved searches" is not a row or heading of the MTP cache');
    expect(md).toContain('**1 behaviour not judged yet (structured rule ids): this list is incomplete.**');
    expect(md).toContain('`17` (not counted, outside regression)');
    expect(list.behaviours.find(b => b.id === 'e2e#feature-catalog/BR-004')!.covered_by[0].reason).toContain('still in design');
    expect(list.warnings.some(w => w.includes('stale detection is off'))).toBe(false);
    expect(out).toContain('automated 1 · manual-only 1 · weak 1 · uncovered 2 · gaps 3');
  });

  test('a second run diffs against the first', async () => {
    await cli(['collect']);
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    await cli(['classify']);
    const judgments = read<{ behaviours: Array<{ id: string, covered_by: unknown[] }> }>('judgments.json');
    judgments.behaviours.find(b => b.id === 'e2e#feature-catalog/BR-004')!.covered_by = [{ test: '11', verdict: 'exercises', evidence: 'asserts the sign-in guard' }];
    writeFileSync(join(outDir, 'judgments.json'), JSON.stringify(judgments));
    expect(await cli(['classify'], deps(new Date('2026-01-21T16:00:00Z')))).toBe(0);
    const list = read<GapList>('gap-list.json');
    expect(list.diff.previous_run).toBe('20260114T160000Z');
    expect(list.diff.closed).toEqual([{ id: 'e2e#feature-catalog/BR-004', from: 'uncovered', to: 'automated' }]);
    expect(readdirSync(join(outDir, 'runs'))).toHaveLength(2);
  });

  test('propose writes dry-run payloads and skips the anchored gap', async () => {
    await cli(['collect']);
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    await cli(['classify']);
    expect(await cli(['propose', '--grain', 'gap'])).toBe(0);
    expect(readdirSync(join(outDir, 'proposals')).sort()).toEqual([
      '01-e2e-feature-billing-br-002.json',
      '01-e2e-feature-billing-br-002.md',
      '02-e2e-feature-catalog-br-004.json',
      '02-e2e-feature-catalog-br-004.md',
    ]);
    expect(out).toContain('DRY RUN, nothing was created');
    expect(out).toContain('skipped e2e#feature-catalog/BR-003: already anchored by 51');
    const p = JSON.parse(readFileSync(join(outDir, 'proposals', '01-e2e-feature-billing-br-002.json'), 'utf8')) as { payload: Record<string, unknown> };
    expect(p.payload).toMatchObject({ projectKey: 'DEMO', type: 'Tech Story', parentIssueId: '70', labels: ['coverage-gap'] });
  });

  test('without the TMS, a manual claim nobody can verify does not count: gaps are an upper bound', async () => {
    expect(await cli(['collect', '--tms', 'none'])).toBe(0);
    expect(read<CollectResult>('collect.json').sources.tms).toEqual({ modality: 'none', state: 'unavailable', reason: '--tms none: manifest only' });
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    expect(await cli(['classify'])).toBe(0);
    const list = read<GapList>('gap-list.json');
    // Only 11 is an ATC in the manifest; every manual claim stays unverified and the behaviour stays a gap.
    expect(list.denominators.buckets).toEqual({ 'automated': 1, 'manual-only': 0, 'weak': 0, 'uncovered': 4 });
    expect(list.denominators.gaps_upper_bound).toBe(true);
    expect(list.behaviours.find(b => b.id === 'e2e#feature-billing/FEAT-001')!.covered_by[0]).toMatchObject({ test: '12', counted: false, verified: false, reason: 'not verified: TMS not read' });
    const md = readFileSync(join(outDir, 'gap-list.md'), 'utf8');
    expect(md).toContain('| manual-only | unknown (not measured: TMS not read) |');
    expect(md).toContain('| **gaps** (weak + uncovered) | 4, upper bound: manual coverage not verified (TMS not read) |');
    expect(md).toContain('`12` (unverified, not counted)');
    expect(md).toContain('`manual-only` was not measured: TMS not read (--tms none: manifest only)');
    out = '';
    expect(await cli(['propose', '--grain', 'gap'])).toBe(0);
    expect(out).toContain('the TMS was not read: these gaps are an upper bound, manual coverage was not verified');
  });

  test('reviewer repro: a nonexistent key and a deprecated-only behaviour under --tms none stay gaps', async () => {
    expect(await cli(['collect', '--tms', 'none'])).toBe(0);
    const judgments = JSON.parse(readFileSync(join(FIXTURES, 'judgments.json'), 'utf8')) as { behaviours: Array<{ id: string, covered_by: unknown[] }> };
    judgments.behaviours.find(b => b.id === 'e2e#feature-catalog/BR-004')!.covered_by = [{ test: '99', verdict: 'exercises', evidence: 'invented' }];
    writeFileSync(join(outDir, 'judgments.json'), JSON.stringify(judgments));
    expect(await cli(['classify'])).toBe(0);
    const list = read<GapList>('gap-list.json');
    expect(list.gaps).toContain('e2e#feature-catalog/BR-004');
    expect(list.gaps).toContain('e2e#feature-catalog/BR-003');
    expect(list.tests.map(t => t.key)).toEqual(['11']);
  });

  test('a map edit after judging marks the judgment stale', async () => {
    const map = join(repo, '.agents', 'skills', 'business-e2e-context', 'references', 'business-e2e-map.html');
    writeFileSync(map, readFileSync(map, 'utf8').replace('minus the discount', 'minus the discount and the gift card'));
    await cli(['collect']);
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    expect(await cli(['classify'])).toBe(0);
    const list = read<GapList>('gap-list.json');
    // The rule row changed, and so did the feature block that holds it.
    expect(list.behaviours.filter(b => b.stale).map(b => b.id)).toEqual(['e2e#feature-billing/BR-001', 'e2e#feature-billing/FEAT-001']);
    expect(readFileSync(join(outDir, 'gap-list.md'), 'utf8')).toContain('- `e2e#feature-billing/BR-001`: its map text changed');
  });

  test('no judgment yet: the gap list says nothing is classified, never "No gaps"', async () => {
    await cli(['collect']);
    writeFileSync(join(outDir, 'judgments.json'), JSON.stringify({ schema_version: 1, behaviours: [] }));
    expect(await cli(['classify'])).toBe(0);
    const md = readFileSync(join(outDir, 'gap-list.md'), 'utf8');
    expect(md).toContain('**8 behaviours not judged yet: nothing is classified, this is not a clean slate.**');
    expect(md).not.toContain('No gaps among the judged behaviours.');
  });

  test('a TMS failure is stated as the reason, never an empty inventory', async () => {
    const failing = fakeTracker({ searchItems: async () => { throw new Error('AZURE_DEVOPS_ORG is not set: sign in is the server\'s own'); } });
    expect(await cli(['collect'], { ...deps(), tracker: failing.port })).toBe(0);
    expect(read<CollectResult>('collect.json').sources.tms).toEqual({ modality: 'azure-devops', state: 'unavailable', reason: 'AZURE_DEVOPS_ORG is not set: sign in is the server\'s own' });
  });

  test('an invalid judgment is rejected with every error, and nothing is written', async () => {
    await cli(['collect']);
    writeFileSync(join(outDir, 'judgments.json'), JSON.stringify({ schema_version: 1, behaviours: [{ id: 'e2e#nope', title: 't', module: 'm', risk: null, covered_by: [{ test: '99', verdict: 'exercises', evidence: 'x' }] }] }));
    expect(await cli(['classify'])).toBe(1);
    expect(err).toContain('no section `nope`');
    expect(err).toContain('99 is not in the test inventory');
    expect(existsSync(join(outDir, 'gap-list.json'))).toBe(false);
  });
});

describe('degradation', () => {
  test('every map a placeholder: a stated note and exit 2, from collect and from classify, with no TMS read', async () => {
    buildMiniRepo(repo, { e2eMap: false });
    expect(await cli(['collect'])).toBe(2);
    expect(err).toContain(NO_BEHAVIOUR_SOURCE);
    expect(tracker.calls).toEqual([]);
    expect(read<CollectResult>('collect.json').sources.tms.reason).toBe('not read: no business map is generated, so there is nothing to cross the tests with');
    err = '';
    expect(await cli(['classify'])).toBe(2);
    expect(err).toContain(NO_BEHAVIOUR_SOURCE);
  });

  test('no Azure DevOps project: the TMS is not read and the header says why', async () => {
    buildMiniRepo(repo);
    writeFileSync(join(repo, '.agents', 'project.yaml'), 'project:\n  project_key:\n');
    // No tracker injected: the configured tracker resolves live and refuses by name, before any call.
    await cli(['collect'], { git: noGit, now: () => NOW });
    expect(read<CollectResult>('collect.json').sources.tms.reason).toBe('AZURE_DEVOPS_PROJECT is not set: the azure-devops tracker needs the project name (see .env.example), then restart the agent session.');
  });

  test('issue_tracker: none states that there is no test repository to read', async () => {
    buildMiniRepo(repo);
    writeFileSync(join(repo, '.agents', 'project.yaml'), 'project:\n  project_key: DEMO\nissue_tracker:\n  issue_tracker: none\n');
    await cli(['collect']);
    expect(read<CollectResult>('collect.json').sources.tms).toEqual({ modality: 'none', state: 'unavailable', reason: 'not read: issue_tracker is none, so this project has no test repository to read' });
    expect(tracker.calls).toEqual([]);
  });

  test('no manifest, no MTP cache: automated is unknown and every row is unranked', async () => {
    buildMiniRepo(repo, { manifest: false, mtp: false });
    await cli(['collect']);
    copyFileSync(join(FIXTURES, 'judgments.json'), join(outDir, 'judgments.json'));
    // 11 is no longer an ATC, so it is a manual TMS Test: still a valid key.
    expect(await cli(['classify'])).toBe(0);
    const list = read<GapList>('gap-list.json');
    expect(list.sources.manifest.state).toBe('missing');
    expect(list.behaviours.every(b => b.risk === null)).toBe(true);
    expect(readFileSync(join(outDir, 'gap-list.md'), 'utf8')).toContain('`automated` was not measured: no KATA manifest');
  });
});

describe('the manifest at production', () => {
  test('read from the branch when the root is the checkout root', () => {
    buildMiniRepo(repo);
    const calls: string[][] = [];
    const git = (_root: string, args: string[]): string | null => {
      calls.push(args);
      if (args[1] === '--show-toplevel') { return `${repo}\n`; }
      if (args[0] === 'rev-parse') { return args[3] === 'origin/main^{commit}' ? 'abcdef0123456789\n' : null; }
      return JSON.stringify({ components: { api: [{ relativePath: 'x.ts', atcs: [{ id: '90', method: 'm', line: 1 }] }] } });
    };
    const { source, atcs } = readManifest(repo, 'main', git);
    expect(source).toEqual({ state: 'read', ref: 'origin/main@abcdef012345', production: 'main', warning: null });
    expect([...atcs.keys()]).toEqual(['90']);
    expect(calls.at(-1)).toEqual(['show', 'origin/main:kata-manifest.json']);
  });

  test('a root inside a repository reads its own working-tree copy, never the repository\'s branch', () => {
    buildMiniRepo(repo);
    const parent = join(repo, '..');
    const git = (_root: string, args: string[]): string | null => (args[1] === '--show-toplevel' ? parent : 'should not be read');
    const { source, atcs } = readManifest(repo, 'main', git);
    expect(source.ref).toBe('working-tree');
    expect(source.warning).toContain('not `main`');
    expect([...atcs.keys()].sort()).toEqual(['11', '15']);
  });
});

describe('arguments', () => {
  test('propose needs a grain, an unknown command or flag is rejected', async () => {
    mkdirSync(outDir, { recursive: true });
    expect(await cli(['propose'])).toBe(1);
    expect(err).toContain('propose needs --grain gap or --grain module');
    expect(await cli(['scan'])).toBe(1);
    expect(await cli(['collect', '--tms', 'xray'])).toBe(1);
    expect(await run(['--help'], repo, io)).toBe(0);
  });
});

describe('map seed', () => {
  test('a feature\'s hash follows its whole block, a rule\'s hash its own row', () => {
    const html = readFileSync(join(FIXTURES, 'e2e-map.html'), 'utf8');
    const before = seedFromMap('e2e', html).seed;
    const after = seedFromMap('e2e', html.replace('<td>Stable</td>', '<td>Beta</td>')).seed;
    const hash = (seed: typeof before, id: string) => seed.find(s => s.id === id)!.hash;
    expect(hash(after, 'e2e#feature-billing/FEAT-001')).not.toBe(hash(before, 'e2e#feature-billing/FEAT-001'));
    expect(hash(after, 'e2e#feature-billing/BR-001')).toBe(hash(before, 'e2e#feature-billing/BR-001'));
    expect(before.find(s => s.id === 'e2e#feature-billing/BR-002')!.title).toBe('A coupon code is rejected once it has expired');
  });
});
