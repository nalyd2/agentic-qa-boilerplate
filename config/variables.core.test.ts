/**
 * @fileoverview `validateTmsEnvironment` — the selection as the validator sees it (S3).
 *
 * The tracker is a SELECTION, not a stack: a project that selects `azure-devops`
 * must never be asked for an `XRAY_*` / `ATLASSIAN_*` value, and one that selects
 * `xray` or `jira` must never be asked for an `AZURE_DEVOPS_*` one. The other
 * provider is not misconfigured, it is simply not this project's tracker.
 *
 * Every case injects its own env snapshot, so nothing here reads the developer's
 * `.env` (the module does load it at import, as the runtime does), touches the
 * network, or depends on the machine.
 */

import { describe, expect, test } from 'bun:test';

import { TMS_PROVIDERS, validateTmsEnvironment } from './variables.core';

type Snapshot = Parameters<typeof validateTmsEnvironment>[0];

/** A snapshot with every credential of every provider left empty. */
function emptyCredentials(): Snapshot {
  return {
    AUTO_SYNC: 'true',
    XRAY_CLIENT_ID: '',
    XRAY_CLIENT_SECRET: '',
    ATLASSIAN_URL: '',
    ATLASSIAN_EMAIL: '',
    ATLASSIAN_API_TOKEN: '',
    AZURE_DEVOPS_ORG: '',
    AZURE_DEVOPS_PROJECT: '',
    AZURE_DEVOPS_AUTH: '',
  };
}

const snapshot = (provider: string, over: Partial<Snapshot> = {}): Snapshot => ({
  ...emptyCredentials(),
  TMS_PROVIDER: provider,
  ...over,
});

/**
 * Per provider: the exact messages an EMPTY configuration produces, and the
 * variable prefixes that belong to a DIFFERENT provider (never to be mentioned).
 */
const SELECTED = [
  {
    provider: 'xray',
    expected: [
      'XRAY_CLIENT_ID is required when AUTO_SYNC=true and TMS_PROVIDER=xray',
      'XRAY_CLIENT_SECRET is required when AUTO_SYNC=true and TMS_PROVIDER=xray',
    ],
    foreign: ['ATLASSIAN_', 'AZURE_DEVOPS_'],
  },
  {
    provider: 'jira',
    expected: [
      'The Atlassian host is required when AUTO_SYNC=true and TMS_PROVIDER=jira. '
      + 'It is NOT an env var: set `issue_tracker.atlassian_url` in .agents/project.yaml '
      + '(`bun run agents:setup`), then check it with `bun run --silent jira:url`.',
      'ATLASSIAN_EMAIL is required when AUTO_SYNC=true and TMS_PROVIDER=jira',
      'ATLASSIAN_API_TOKEN is required when AUTO_SYNC=true and TMS_PROVIDER=jira',
    ],
    foreign: ['XRAY_', 'AZURE_DEVOPS_'],
  },
  {
    provider: 'azure-devops',
    expected: [
      'AZURE_DEVOPS_ORG is required when AUTO_SYNC=true and TMS_PROVIDER=azure-devops (the organization name, e.g. "contoso" for dev.azure.com/contoso)',
      'AZURE_DEVOPS_PROJECT is required when AUTO_SYNC=true and TMS_PROVIDER=azure-devops',
    ],
    foreign: ['XRAY_', 'ATLASSIAN_'],
  },
] as const;

/** A configuration that satisfies its provider, for the positive control. */
const COMPLETE: Record<string, Partial<Snapshot>> = {
  'xray': { XRAY_CLIENT_ID: 'client-id', XRAY_CLIENT_SECRET: 'client-secret' },
  'jira': { ATLASSIAN_URL: 'https://acme.atlassian.net', ATLASSIAN_EMAIL: 'qa@example.test', ATLASSIAN_API_TOKEN: 'token' },
  'azure-devops': { AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_PROJECT: 'MyProject', AZURE_DEVOPS_AUTH: 'azcli' },
};

describe('validateTmsEnvironment: one provider at a time', () => {
  test('an empty selection asks only for its own variables, never another provider\'s', () => {
    for (const { provider, expected, foreign } of SELECTED) {
      const errors = validateTmsEnvironment(snapshot(provider));
      expect(errors).toEqual([...expected]);
      for (const marker of foreign) {
        expect(errors.filter(e => e.includes(marker))).toEqual([]);
      }
    }
  });

  test('a configuration that satisfies its provider produces no message at all', () => {
    for (const [provider, values] of Object.entries(COMPLETE)) {
      expect(validateTmsEnvironment(snapshot(provider, values))).toEqual([]);
    }
  });

  test('TMS_PROVIDER=none asks for nothing, whatever else is empty', () => {
    expect(validateTmsEnvironment(snapshot('none'))).toEqual([]);
    expect(validateTmsEnvironment({ AUTO_SYNC: 'true' })).toEqual([]);
  });

  test('AUTO_SYNC=false asks for nothing, for every value the selection declares', () => {
    for (const provider of TMS_PROVIDERS) {
      expect(validateTmsEnvironment(snapshot(provider, { AUTO_SYNC: 'false' }))).toEqual([]);
    }
  });

  test('an unsupported value fails by name, whatever AUTO_SYNC says', () => {
    for (const provider of ['ado', 'jira-cloud', 'Xray', 'azure']) {
      const expected = [`Unknown TMS_PROVIDER: ${provider}. Valid values: ${TMS_PROVIDERS.join(', ')}`];
      expect(validateTmsEnvironment(snapshot(provider))).toEqual(expected);
      expect(validateTmsEnvironment(snapshot(provider, { AUTO_SYNC: 'false' }))).toEqual(expected);
    }
  });

  test('the named error lists all four values, including the two the old stack did not know', () => {
    const [message] = validateTmsEnvironment(snapshot('ado'));
    expect(message).toBe('Unknown TMS_PROVIDER: ado. Valid values: xray, jira, azure-devops, none');
  });

  test('azure-devops rejects a token-based auth by name, and accepts both documented methods', () => {
    const ado = { AZURE_DEVOPS_ORG: 'contoso', AZURE_DEVOPS_PROJECT: 'MyProject' };
    for (const auth of ['interactive', 'azcli']) {
      expect(validateTmsEnvironment(snapshot('azure-devops', { ...ado, AZURE_DEVOPS_AUTH: auth }))).toEqual([]);
    }
    const errors = validateTmsEnvironment(snapshot('azure-devops', { ...ado, AZURE_DEVOPS_AUTH: 'pat' }));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('AZURE_DEVOPS_AUTH must be one of interactive | azcli: got "pat".');
  });

  test('an omitted TMS_PROVIDER behaves as the default, none, and never as azure-devops', () => {
    expect(validateTmsEnvironment({ AUTO_SYNC: 'true' })).toEqual([]);
    expect(validateTmsEnvironment({ AUTO_SYNC: 'true', TMS_PROVIDER: '' })).toEqual([]);
  });
});
