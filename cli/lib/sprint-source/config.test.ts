import type { BoardConfigResult, Catalogs } from './config.ts';
import { readFileSync } from 'node:fs';

import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';

import { parse as parseYaml } from 'yaml';
import { DEFAULT_TEST_STATUSES, deriveBugWiql, loadBoardConfig, resolveBoardConfig, sourceFromIssueTracker } from './config.ts';

import { SOURCE_KINDS } from './types.ts';

const ENV = { AZURE_DEVOPS_ORG: 'acme-org', AZURE_DEVOPS_PROJECT: 'Acme Store', AZURE_DEVOPS_TEST_PLAN_ID: '77' };
const STORY_WIQL = 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.WorkItemType] = \'User Story\' AND [System.IterationPath] = @CurrentIteration';

/** A filled azure-devops project yaml; `board` overrides merge into the board block. */
function project(board: Record<string, unknown> | null = {}, rest: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    project: { project_name: 'Acme Store' },
    issue_tracker: { issue_tracker: 'azure-devops' },
    testing: { default_env: 'staging' },
    git_strategy: { branches: { production: 'main' }, policy: { require_pr_reviews: 2 } },
    ...rest,
    board: board === null
      ? null
      : {
          source: 'auto',
          wiql: STORY_WIQL,
          statuses: {
            tickets: { not_ready: ['New', 'Active'], in_test: ['Resolved'], tested: ['Closed'], blocked: ['Blocked'], dropped: ['Removed'] },
            bugs: { open: ['New', 'Active'], fixed: ['Resolved'], resolved: ['Closed'], discarded: ['Rejected'] },
          },
          ...board,
        },
  };
}

const resolve = (root: Record<string, unknown>, env: Record<string, string | undefined> = ENV): BoardConfigResult => resolveBoardConfig(root, undefined, env);

function ok(result: BoardConfigResult): Extract<BoardConfigResult, { state: 'ok' }> {
  if (result.state !== 'ok') { throw new Error(`expected ok, got ${result.state}: ${JSON.stringify(result)}`); }
  return result;
}

function invalid(result: BoardConfigResult): string[] {
  if (result.state !== 'invalid') { throw new Error(`expected invalid, got ${result.state}`); }
  return result.errors;
}

describe('board config: derived values come from their existing homes', () => {
  test('key pattern, env, mainline, approvals, host, project, plan and source are read, never stored', () => {
    const { config, derived } = ok(resolve(project()));
    expect(config.ticketKeyPattern.source).toBe('^\\d+$');
    expect(config.environment).toBe('staging');
    expect(config.mainline).toBe('main');
    expect(config.requiredApprovals).toBe(2);
    expect(config.trackerHost).toBe('https://dev.azure.com/acme-org');
    expect(config.adoProject).toBe('Acme Store');
    expect(config.testPlanId).toBe('77');
    expect(config.source).toBe('azure-devops');
    expect(config.brand.name).toBe('Acme Store');
    expect(config.evidenceHosts).toEqual(['claude.ai']);
    expect(config.statuses.tests).toEqual(Object.fromEntries(Object.entries(DEFAULT_TEST_STATUSES).map(([k, v]) => [k, [...v]])) as typeof config.statuses.tests);
    const from = Object.fromEntries(derived.map(d => [d.key, d.from]));
    expect(from['board.source']).toBe('issue_tracker.issue_tracker (board.source: auto)');
    expect(from['board.ticket_key_pattern']).toBe('Azure DevOps work item ids');
    expect(from.adoProject).toBe('AZURE_DEVOPS_PROJECT');
    expect(from.mainline).toBe('git_strategy.branches.production');
    expect(from.requiredApprovals).toBe('git_strategy.policy.require_pr_reviews');
  });

  test('the default pattern is a work item id: digits only', () => {
    const { config } = ok(resolve(project()));
    expect(config.ticketKeyPattern.test('12345')).toBe(true);
    expect(config.ticketKeyPattern.test('UPEX-101')).toBe(false);
  });

  test('auto follows issue_tracker: none and github read the tickets file, azure-devops and jira read their tracker', () => {
    expect(sourceFromIssueTracker('azure-devops')).toBe('azure-devops');
    expect(sourceFromIssueTracker(null)).toBe('azure-devops');
    expect(sourceFromIssueTracker('none')).toBe('none');
    expect(sourceFromIssueTracker(' GitHub ')).toBe('none');
    expect(sourceFromIssueTracker('jira')).toBe('jira-native');
    expect(sourceFromIssueTracker('jira', 'bun xray')).toBe('jira-xray');
  });

  test('an explicit pattern overrides the default', () => {
    const { config } = ok(resolve(project({ ticket_key_pattern: '^(ACME|OPS)-\\d+$' })));
    expect(config.ticketKeyPattern.test('OPS-4')).toBe(true);
  });

  test('no organization means no tracker host; the test plan is optional', () => {
    const { config } = ok(resolve(project(), { AZURE_DEVOPS_PROJECT: 'Acme Store' }));
    expect(config.trackerHost).toBeNull();
    expect(config.testPlanId).toBeNull();
  });
});

describe('board config: unconfigured is a state, not an error', () => {
  test('no block', () => {
    expect(resolve(project(null)).state).toBe('unconfigured');
  });

  test('the shipped template (every bucket null)', () => {
    const template = project({
      statuses: {
        tickets: { not_ready: null, in_test: null, tested: null, blocked: null, dropped: null },
        bugs: { open: null, fixed: null, resolved: null, discarded: null },
      },
    });
    expect(resolve(template).state).toBe('unconfigured');
  });

  test('the real template of this repo resolves as unconfigured', () => {
    const schema = parseYaml(readFileSync(join(import.meta.dir, '..', '..', '..', '.agents', 'project.schema.yaml'), 'utf8')) as Record<string, unknown>;
    expect(resolve(schema).state).toBe('unconfigured');
  });
});

describe('board config: every error names its key path', () => {
  test('a half-filled status map', () => {
    const errors = invalid(resolve(project({ statuses: { tickets: { not_ready: ['New'] }, bugs: { open: ['New'] } } })));
    expect(errors).toContain('board.statuses.tickets.tested: not filled (list its statuses, or [] when none belong there)');
    expect(errors).toContain('board.statuses.bugs.resolved: not filled (list its statuses, or [] when none belong there)');
  });

  test('a state listed in two buckets', () => {
    const errors = invalid(resolve(project({
      statuses: {
        tickets: { not_ready: ['Active'], in_test: ['Active'], tested: ['Closed'], blocked: [], dropped: [] },
        bugs: { open: ['New'], fixed: [], resolved: ['Closed'], discarded: [] },
      },
    })));
    expect(errors).toEqual(['board.statuses.tickets: "Active" is listed in both not_ready and in_test; a status belongs to exactly one bucket']);
  });

  test('a misspelled key is an error, never "unconfigured"', () => {
    const typo = project(null);
    typo.board = { source: 'auto', statuse: { tickets: { in_test: ['Resolved'] } } };
    expect(invalid(resolve(typo))).toEqual(['board.statuse: unknown key (expected one of: source, tickets_file, wiql, bug_wiql, ticket_key_pattern, qa_owner_field, timezone, statuses, people, evidence, brand)']);
    const nested = invalid(resolve(project({ evidence: { allowed_host: ['claude.ai'] }, brand: { logo: null, colour: 'red' }, people: [{ name: 'Rowan QA', langauge: 'en' }] })));
    expect(nested).toEqual([
      'board.evidence.allowed_host: unknown key (expected one of: allowed_hosts)',
      'board.brand.colour: unknown key (expected one of: name, logo)',
      'board.people[0].langauge: unknown key (expected one of: name, role, language, tracker)',
    ]);
    const statusTypo = project({ statuses: { tickets: {}, bugs: {}, test: {} } });
    expect(invalid(resolve(statusTypo))).toEqual(['board.statuses.test: unknown key (expected one of: tickets, bugs, tests)']);
  });

  test('the Jira-era keys are rejected, not read', () => {
    const errors = invalid(resolve(project({ jql: 'project = ACME', bug_jql: null })));
    expect(errors.some(e => e.startsWith('board.jql: unknown key'))).toBe(true);
    expect(errors.some(e => e.startsWith('board.bug_jql: unknown key'))).toBe(true);
  });

  test('a typo in a bucket name', () => {
    const errors = invalid(resolve(project({
      statuses: {
        tickets: { not_ready: ['New'], in_tests: [], in_test: ['Resolved'], tested: ['Closed'], blocked: [], dropped: [] },
        bugs: { open: ['New'], fixed: [], resolved: ['Closed'], discarded: [] },
      },
    })));
    expect(errors[0]).toMatch(/^board\.statuses\.tickets\.in_tests: unknown bucket/);
  });

  test('an azure-devops source with no query and no project is UNCONFIGURED, and says what to set', () => {
    // The shipped default is `source: auto` with no query: a board nobody has set up yet is a
    // state, not a broken config, so `board:check` reports it and the gates stay green.
    const result = resolve(project({ wiql: null }), {});
    expect(result.state).toBe('unconfigured');
    if (result.state !== 'unconfigured') { return; }
    expect(result.reason).toContain('board.wiql');
    expect(result.reason).toContain('AZURE_DEVOPS_PROJECT');
  });

  test('bad timezone, evidence host with a scheme, duplicate person, unknown source', () => {
    const errors = invalid(resolve(project({
      source: 'linear',
      timezone: 'Mars/Olympus',
      evidence: { allowed_hosts: ['https://claude.ai'] },
      people: [{ name: 'Rowan QA' }, { name: 'Rowan QA' }],
    })));
    expect(errors).toContain(`board.source: expected auto | ${SOURCE_KINDS.join(' | ')}`);
    expect(errors).toContain('board.timezone: "Mars/Olympus" is not an IANA time zone (e.g. America/New_York)');
    expect(errors.some(e => e.includes('must be a bare host name'))).toBe(true);
    expect(errors).toContain('board.people[1].name: "Rowan QA" is listed twice');
  });

  test('a test plan id that is not digits', () => {
    expect(invalid(resolve(project(), { ...ENV, AZURE_DEVOPS_TEST_PLAN_ID: 'plan-7' }))).toEqual(['AZURE_DEVOPS_TEST_PLAN_ID: "plan-7" is not a test plan id (digits only)']);
  });

  test('an invalid key pattern', () => {
    expect(invalid(resolve(project({ ticket_key_pattern: '(' })))[0]).toStartWith('board.ticket_key_pattern: not a valid regular expression');
  });
});

describe('board config: the sprint\'s bug query', () => {
  test('derived from board.wiql: its one work item type clause swapped, else the bug type ANDed on before ORDER BY', () => {
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'User Story\' AND [System.State] <> \'Removed\'')).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] IN (\'Bug\') AND [System.State] <> \'Removed\'');
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] IN (\'User Story\', \'Task\') AND [System.State] = \'New\'')).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] IN (\'Bug\') AND [System.State] = \'New\'');
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE [System.IterationPath] = @CurrentIteration ORDER BY [System.Id]')).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.IterationPath] = @CurrentIteration AND [System.WorkItemType] IN (\'Bug\') ORDER BY [System.Id]');
  });

  test('not derived when a rewrite could widen or invert the query', () => {
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE ([System.WorkItemType] = \'User Story\' OR [System.Tags] CONTAINS \'qa\')')).toBeNull();
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE NOT [System.WorkItemType] = \'Epic\'')).toBeNull();
    expect(deriveBugWiql('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'User Story\' AND [System.WorkItemType] <> \'Bug\' AND [System.WorkItemType] = \'Task\'')).toBeNull();
  });

  test('board.bug_wiql wins; the derived one is printed with its source; an underivable one warns', () => {
    const derived = ok(resolve(project({})));
    expect(derived.config.bugWiql).toBe(STORY_WIQL.replace('= \'User Story\'', 'IN (\'Bug\')'));
    expect(derived.derived).toContainEqual({ key: 'board.bug_wiql', value: derived.config.bugWiql, from: 'board.wiql' });
    expect(ok(resolve(project({ bug_wiql: 'SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'Bug\'' }))).config.bugWiql).toBe('SELECT [System.Id] FROM WorkItems WHERE [System.WorkItemType] = \'Bug\'');
    const orWiql = ok(resolve(project({ wiql: 'SELECT [System.Id] FROM WorkItems WHERE ([System.State] = \'New\' OR [System.State] = \'Active\') AND [System.WorkItemType] = \'User Story\'' })));
    expect(orWiql.config.bugWiql).toBeNull();
    expect(orWiql.warnings.some(w => w.startsWith('board.bug_wiql: board.wiql has an OR / NOT'))).toBe(true);
  });
});

describe('board config: one block, two trackers (the selection is configuration)', () => {
  const CATALOGS: Catalogs = {
    workflows: {
      story: { jira_issue_type: { name: 'Story' }, statuses: { to_do: { name: 'To Do' }, in_test: { name: 'In Test' }, done: { name: 'Done' }, aborted: { name: 'Aborted' } } },
      bug: { jira_issue_type: { name: 'Bug' }, statuses: { open: { name: 'Open' }, closed: { name: 'Closed' }, rejected: { name: 'Rejected' } } },
    },
    fields: { test_status: { id: 'customfield_1', options: { passed: '1', failed: '2' } } },
    linkTypes: { test: { name: 'Test' } },
  };
  const JQL = 'project = ACME AND sprint in openSprints() AND issuetype = Story';

  /** A filled jira project yaml; `board`/`tracker` overrides merge into the block and the tracker. */
  function jiraProject(board: Record<string, unknown> = {}, tracker: Record<string, unknown> = {}, tmsCli: unknown = 'acli'): Record<string, unknown> {
    return {
      project: { project_name: 'Acme Store', project_key: 'ACME' },
      issue_tracker: { issue_tracker: 'jira', atlassian_url: 'https://acme.atlassian.net', ...tracker },
      testing: { default_env: 'staging', tms_cli: tmsCli },
      git_strategy: { branches: { production: 'main' }, policy: { require_pr_reviews: 2 } },
      board: {
        source: 'auto',
        jql: JQL,
        statuses: {
          tickets: { not_ready: ['to_do'], in_test: ['in_test'], tested: ['done'], blocked: [], dropped: ['aborted'] },
          bugs: { open: ['open'], fixed: [], resolved: ['closed'], discarded: ['rejected'] },
        },
        ...board,
      },
    };
  }
  const resolveJira = (root: Record<string, unknown>): BoardConfigResult => resolveBoardConfig(root, CATALOGS);

  test('issue_tracker: jira resolves to the jira adapter, from its own homes', () => {
    const result = resolveBoardConfig(jiraProject(), CATALOGS);
    const { config, derived } = ok(result);
    expect(config.source).toBe('jira-native');
    expect(config.jiraHost).toBe('https://acme.atlassian.net');
    expect(config.jql).toBe(JQL);
    expect(config.projectKey).toBe('ACME');
    expect(config.ticketKeyPattern.source).toBe('^ACME-\\d+$');
    expect(config.bugJql).toBe('project = ACME AND sprint in openSprints() AND issuetype in ("Bug")');
    expect(config.catalogs.workflows).toBe(CATALOGS.workflows);
    expect(config.statuses.tests['NOT RUN']).toEqual(['TODO', 'EXECUTING', 'ABORTED', 'n_r']);
    const from = Object.fromEntries(derived.map(d => [d.key, d.from]));
    expect(from['board.source']).toBe('issue_tracker.issue_tracker (board.source: auto)');
    expect(from.jiraHost).toBe('issue_tracker.atlassian_url');
    expect(from['board.ticket_key_pattern']).toBe('project.project_key');
    expect(from['board.bug_jql']).toBe('board.jql');
  });

  test('testing.tms_cli picks the Jira modality, and an explicit source overrides the tracker', () => {
    expect(ok(resolveJira(jiraProject({}, {}, 'bun xray'))).config.source).toBe('jira-xray');
    expect(ok(resolveJira(jiraProject({}, {}, null))).config.source).toBe('jira-native');
    const adoRoot = jiraProject({ source: 'jira-xray' }, {}, 'acli');
    expect(ok(resolveJira(adoRoot)).config.source).toBe('jira-xray');
  });

  test('a tracker that is neither jira nor azure-devops fails by name, never silently', () => {
    const errors = invalid(resolveBoardConfig(jiraProject({}, { issue_tracker: 'linear' }), CATALOGS));
    expect(errors).toContain('issue_tracker.issue_tracker: "linear" is not a supported tracker (expected jira | azure-devops | github | none)');
  });

  test('a key only the other provider reads is named against the resolved source', () => {
    const underAdo = invalid(resolve(project({ jql: 'project = ACME' })));
    expect(underAdo.some(e => e.startsWith('board.jql: unknown key for the azure-devops source'))).toBe(true);
    const underJira = invalid(resolveBoardConfig(jiraProject({ wiql: STORY_WIQL, qa_owner_field: 'Custom.QAOwner' }), CATALOGS));
    expect(underJira).toContain('board.wiql: unknown key for the jira-native source (expected one of: source, tickets_file, jql, bug_jql, ticket_key_pattern, timezone, statuses, people, evidence, brand)');
    expect(underJira).toContain('board.qa_owner_field: unknown key for the jira-native source (expected one of: source, tickets_file, jql, bug_jql, ticket_key_pattern, timezone, statuses, people, evidence, brand)');
  });

  test('a jira board with no query, no site or no workflow catalog says what is missing', () => {
    const noQuery = resolveBoardConfig(jiraProject({ jql: null }), CATALOGS);
    expect(noQuery.state).toBe('unconfigured');
    if (noQuery.state === 'unconfigured') { expect(noQuery.reason).toContain('board.jql'); }
    const noSite = resolveBoardConfig(jiraProject({}, { atlassian_url: null }), CATALOGS);
    expect(noSite.state).toBe('unconfigured');
    if (noSite.state === 'unconfigured') { expect(noSite.reason).toContain('issue_tracker.atlassian_url'); }
    expect(invalid(resolveBoardConfig(jiraProject(), { workflows: null, fields: null }))).toContain('.agents/jira-workflows.json is missing: the jira-native source names statuses by its workflow slugs (run `bun run jira:sync-workflows`)');
  });

  test('a status slug no catalog declares is an error, and no ticket key pattern without a project key', () => {
    const foreignSlug = invalid(resolveJira(jiraProject({ statuses: { tickets: { not_ready: ['open'], in_test: [], tested: [], blocked: [], dropped: [] }, bugs: { open: ['open'], fixed: [], resolved: [], discarded: [] } } })));
    expect(foreignSlug).toContain('board.statuses.tickets.not_ready: "open" is not a status of the story / tech_story work types in .agents/jira-workflows.json');
    const noProjectKey = jiraProject();
    (noProjectKey.project as Record<string, unknown>).project_key = null;
    expect(invalid(resolveJira(noProjectKey))).toContain('board.ticket_key_pattern: null and project.project_key is unset; fill one of them');
  });
});

describe('board config: loading from a checkout', () => {
  test('the maintainer copy of this repo resolves without errors', () => {
    const result = loadBoardConfig(join(import.meta.dir, '..', '..', '..'), ENV);
    expect(result.state === 'invalid' ? result.errors : []).toEqual([]);
  });

  test('a checkout without project.yaml is invalid, naming the path', () => {
    expect(invalid(loadBoardConfig(join(import.meta.dir, 'fixtures'), ENV))[0]).toContain('.agents/project.yaml not found');
  });
});
