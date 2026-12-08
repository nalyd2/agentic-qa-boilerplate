/**
 * The installer's tracker phase is a SELECTION, not a provider (tracker-port S3/T6).
 *
 * What is pinned here, in order:
 *   - a project that selected Azure DevOps keeps today's copy, byte for byte;
 *   - a project that selected Jira runs the phase with `acli`, and every label it
 *     reads names Jira through `trackerName()`, never Azure DevOps;
 *   - `none` and `github` skip the phase and say so by name;
 *   - `INSTALL_SKIP_TRACKER=1` keeps its meaning for every selection.
 *
 * The phase's own verdicts (which CLIs a selection needs, whether the phase runs)
 * live in `cli/lib/tracker-gating.ts` and are pinned there.
 */

import type { NextStep } from './lib/ui/events.ts';

import { describe, expect, test } from 'bun:test';

import { credsPhaseBlurb, pendingTrackerStep, trackerPhaseBlurb, trackerSkipReason } from './install.ts';

const AZURE_BLURB_ES = 'Comprobamos que el servidor MCP de Azure DevOps tenga lo que necesita. No hay token: inicia sesión por su cuenta. [[mcp|Qué es?]]';
const AZURE_BLURB_EN = 'We check that the Azure DevOps MCP server has what it needs. There is no token: it signs in on its own. [[mcp|What is it?]]';
const AZURE_CREDS_ES = 'Las skills hablan con Azure DevOps a través de su servidor MCP, que inicia sesión por su cuenta. Te pedimos solo los nombres que se usan hoy; el resto lo cargas cuando lo necesites.';
const AZURE_CREDS_EN = 'The skills talk to Azure DevOps through its MCP server, which signs in on its own. We ask only for the names used today; the rest you add when you need it.';
const OTHER_CREDS_ES = 'Te pedimos solo las claves que se usan hoy; el resto lo cargas cuando lo necesites. Este proyecto no usa Azure DevOps.';
const OTHER_CREDS_EN = 'We ask only for the keys used today; the rest you add when you need it. This project does not use Azure DevOps.';

describe('installer tracker phase: the blurb names the SELECTED tracker', () => {
  test('azure-devops reads exactly what it read before the selection existed', () => {
    expect(trackerPhaseBlurb('azure-devops', 'es')).toBe(AZURE_BLURB_ES);
    expect(trackerPhaseBlurb('azure-devops', 'en')).toBe(AZURE_BLURB_EN);
  });

  test('jira announces the Atlassian CLI, never an Azure DevOps requirement', () => {
    for (const lang of ['es', 'en'] as const) {
      const blurb = trackerPhaseBlurb('jira', lang);
      expect(blurb).toContain('Jira');
      expect(blurb).toContain('acli');
      expect(blurb).not.toContain('Azure DevOps');
    }
  });

  test('github and none keep their own copy', () => {
    expect(trackerPhaseBlurb('github', 'es')).toBe('Este proyecto usa GitHub como tracker: comprobamos que gh pueda mover el tablero de GitHub Projects.');
    expect(trackerPhaseBlurb('github', 'en')).toBe('This project uses GitHub as its tracker: we check that gh can move the GitHub Projects board.');
    expect(trackerPhaseBlurb('none', 'es')).toBe('Este proyecto no usa tracker: no hay nada que conectar.');
    expect(trackerPhaseBlurb('none', 'en')).toBe('This project uses no tracker: there is nothing to connect.');
  });
});

describe('installer creds phase: the blurb follows the selection', () => {
  test('azure-devops reads exactly what it read before the selection existed', () => {
    expect(credsPhaseBlurb('azure-devops', 'es')).toBe(AZURE_CREDS_ES);
    expect(credsPhaseBlurb('azure-devops', 'en')).toBe(AZURE_CREDS_EN);
  });

  test('github and none keep their copy', () => {
    for (const tracker of ['github', 'none'] as const) {
      expect(credsPhaseBlurb(tracker, 'es')).toBe(OTHER_CREDS_ES);
      expect(credsPhaseBlurb(tracker, 'en')).toBe(OTHER_CREDS_EN);
    }
  });

  test('a jira project is never told it does not use Azure DevOps, and is told where its keys live', () => {
    const es = credsPhaseBlurb('jira', 'es');
    expect(es).not.toContain('no usa Azure DevOps');
    expect(es).toContain('Jira');
    expect(es).toContain('Atlassian');
    const en = credsPhaseBlurb('jira', 'en');
    expect(en).not.toContain('does not use Azure DevOps');
    expect(en).toContain('Jira');
    expect(en).toContain('Atlassian');
  });
});

describe('installer tracker phase: why it was skipped', () => {
  test('INSTALL_SKIP_TRACKER=1 keeps its meaning for every selection', () => {
    for (const tracker of ['jira', 'azure-devops', 'github', 'none'] as const) {
      expect(trackerSkipReason(tracker, true, 'es')).toBe('INSTALL_SKIP_TRACKER=1');
      expect(trackerSkipReason(tracker, true, 'en')).toBe('INSTALL_SKIP_TRACKER=1');
    }
  });

  test('the label names the selected tracker and never a provider nobody selected', () => {
    for (const lang of ['es', 'en'] as const) {
      const none = trackerSkipReason('none', false, lang);
      expect(none).toContain('issue_tracker: none');
      expect(none).toContain('none');
      expect(none).not.toContain('Azure DevOps');

      const github = trackerSkipReason('github', false, lang);
      expect(github).toContain('issue_tracker: github');
      expect(github).toContain('GitHub');
      expect(github).not.toContain('Azure DevOps');
    }
  });
});

describe('installer done report: the pending tracker step follows the selection', () => {
  test('azure-devops keeps the step and its exact wording', () => {
    const step = pendingTrackerStep('azure-devops', 'en')!;
    expect(step.title).toBe('Fill in your Azure DevOps organization');
    expect(step.text).toBe('The <code>azure-devops</code> MCP server needs <code>AZURE_DEVOPS_ORG</code> and <code>AZURE_DEVOPS_PROJECT</code> (just names, no token). Sign-in opens in your browser the first time a skill uses it.');
    expect(step.cmd).toBe('bun setup --variables');
    expect(pendingTrackerStep('azure-devops', 'es')!.title).toBe('Completa tu organización de Azure DevOps');
  });

  test('jira asks for the Atlassian CLI, never for an Azure DevOps name', () => {
    const step: NextStep = pendingTrackerStep('jira', 'en')!;
    expect(step.title).toContain('Atlassian CLI');
    expect(step.text).toContain('acli');
    expect(step.text).not.toContain('AZURE_DEVOPS_');
    expect(step.title).not.toContain('Azure DevOps');
    expect(pendingTrackerStep('jira', 'es')!.title).toContain('Atlassian');
  });

  test('a selection that skips the phase has no pending tracker step', () => {
    expect(pendingTrackerStep('github', 'en')).toBeNull();
    expect(pendingTrackerStep('none', 'en')).toBeNull();
  });
});
