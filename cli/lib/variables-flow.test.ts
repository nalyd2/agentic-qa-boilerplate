/**
 * @fileoverview The `--variables` flow reads each manifest var from the source its spec
 * declares: `.env` for almost everything, `.agents/project.yaml` for the Atlassian host.
 *
 * The distinction is the point. `ATLASSIAN_URL` is deliberately NOT a `.env` entry (see
 * `cli/lib/variables-manifest.ts` → `VarValueSource`): reading it from `.env` makes it
 * look unset forever, so `--remote` skipped it in silence — a failure that reads exactly
 * like "not configured yet".
 */

import type { VarSpec } from './variables-manifest.ts';
import { describe, expect, test } from 'bun:test';

import { readVarValue, valueSourceLabelOf } from './variables-flow.ts';
import { VAR_MANIFEST } from './variables-manifest.ts';

function spec(overrides: Partial<VarSpec> & { name: string }): VarSpec {
  return {
    destinations: ['local'],
    secret: false,
    scope: 'core',
    usedBy: 'a consumer',
    required: false,
    critical: false,
    obtainHint: 'somewhere',
    note: 'a note',
    ...overrides,
  };
}

const envVar = spec({ name: 'ATLASSIAN_EMAIL' });
const yamlVar = spec({ name: 'ATLASSIAN_URL', destinations: ['github'], valueSource: 'atlassian-instance', required: true, critical: true });

describe('readVarValue', () => {
  test('an env-file var reads .env, trimmed, and an unset one reads empty', () => {
    expect(readVarValue(envVar, { ATLASSIAN_EMAIL: ' qa@acme.dev ' })).toBe('qa@acme.dev');
    expect(readVarValue(envVar, {})).toBe('');
  });

  test('the atlassian-instance var reads .agents/project.yaml, never a copy in .env', () => {
    // A stale .env copy must not shadow the versioned host: that shadowing is the failure
    // this whole value source exists to prevent.
    expect(readVarValue(yamlVar, { ATLASSIAN_URL: 'https://stale.example' }, () => 'https://acme.atlassian.net')).toBe('https://acme.atlassian.net');
    expect(readVarValue(yamlVar, {}, () => 'https://acme.atlassian.net')).toBe('https://acme.atlassian.net');
  });

  test('an unresolvable host reads empty, so the flow skips it instead of crashing or pushing a guess', () => {
    expect(readVarValue(yamlVar, { ATLASSIAN_URL: 'https://stale.example' }, () => null)).toBe('');
    expect(readVarValue(yamlVar, {}, () => '  ')).toBe('');
  });
});

describe('valueSourceLabelOf', () => {
  test('names the file each var is read from and written to', () => {
    expect(valueSourceLabelOf(envVar)).toBe('.env');
    expect(valueSourceLabelOf(yamlVar)).toBe('.agents/project.yaml');
  });

  test('the manifest declares exactly one yaml-sourced var, and it is the Atlassian host', () => {
    expect(VAR_MANIFEST.filter(s => valueSourceLabelOf(s) !== '.env').map(s => s.name)).toEqual(['ATLASSIAN_URL']);
  });
});
