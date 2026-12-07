/**
 * @fileoverview A synthetic project for `project-context` mode `coverage`,
 * assembled in a directory the caller owns (a tmp dir in tests, a scratch dir
 * for a demo). The fixture files stay flat here so no gate mistakes them for
 * this repo's own `.agents/`, maps or manifest; `buildMiniRepo` lays them out.
 *
 * Every key, id and name is invented. What it does NOT hold is the TMS: the
 * test repository is read through the Azure DevOps MCP caller a test passes as
 * `Deps.call`, so this fixture project only has to be a project.
 */

import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FIXTURES = import.meta.dir;

export const PROJECT_YAML = `project:
  project_key: DEMO
git_strategy:
  branches:
    production: main
qa:
  qa_epics:
    test_repository_epic:
      key: '70'
`;

export const PLACEHOLDER_MAP = '<!-- placeholder: run project-context mode data to generate this map -->\n<!doctype html><html><head><title>Business data map</title></head><body></body></html>\n';

export interface MiniRepoOptions {
  /** Also write the e2e map (default true). */
  e2eMap?: boolean
  /** Also write the MTP cache (default true). */
  mtp?: boolean
  /** Also write the KATA manifest (default true). */
  manifest?: boolean
}

/** Lay the fixture project out under `dir`: a generated e2e map, a placeholder data map, no api skill. */
export function buildMiniRepo(dir: string, options: MiniRepoOptions = {}): void {
  const { e2eMap = true, mtp = true, manifest = true } = options;
  mkdirSync(join(dir, '.agents'), { recursive: true });
  writeFileSync(join(dir, '.agents', 'project.yaml'), PROJECT_YAML);

  const e2e = join(dir, '.agents', 'skills', 'business-e2e-context', 'references');
  mkdirSync(e2e, { recursive: true });
  if (e2eMap) { copyFileSync(join(FIXTURES, 'e2e-map.html'), join(e2e, 'business-e2e-map.html')); }
  else { writeFileSync(join(e2e, 'business-e2e-map.html'), PLACEHOLDER_MAP.replace('mode data', 'mode e2e')); }
  const data = join(dir, '.agents', 'skills', 'business-data-context', 'references');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'business-data-map.html'), PLACEHOLDER_MAP);

  if (manifest) { copyFileSync(join(FIXTURES, 'manifest.json'), join(dir, 'kata-manifest.json')); }
  if (mtp) {
    mkdirSync(join(dir, '.context', 'PBI', 'qa-artifacts'), { recursive: true });
    copyFileSync(join(FIXTURES, 'master-test-plan.md'), join(dir, '.context', 'PBI', 'qa-artifacts', 'master-test-plan.md'));
  }
}

/** A `git` stand-in that knows no repository: the manifest is read from the working tree. */
export const noGit = (): string | null => null;
