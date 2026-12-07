/**
 * @fileoverview `scripts/lint-vars.ts` validates `{{VAR}}`, `{{environments.<env>.<var>}}` and
 * `<<VAR>>` only. The tracker-specific `{{jira.*}}` syntax and its catalogs are gone: the linter
 * must neither need a tracker manifest on disk nor flag text shaped like the old references.
 */

import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

const REPO = resolve(import.meta.dir, '..');
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) { rmSync(root, { recursive: true, force: true }); }
});

function fixture(skill: string): string {
  const root = mkdtempSync(join(tmpdir(), 'lint-vars-tracker-'));
  roots.push(root);
  const write = (rel: string, text: string): void => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  write('.agents/project.yaml', 'project:\n  project_name: demo\nenvironments:\n  local:\n    web_url: x\n');
  write('AGENTS.md', '# Agents\nName {{PROJECT_NAME}} at {{environments.local.web_url}}.\n');
  write('.agents/skills/demo/SKILL.md', skill);
  for (const rel of ['scripts/lint-vars.ts', 'cli/lib/check-scope.ts']) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    copyFileSync(join(REPO, rel), join(root, rel));
  }
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'));
  return root;
}

function run(root: string): { code: number, out: string } {
  const result = Bun.spawnSync(['bun', 'scripts/lint-vars.ts'], { cwd: root, stdout: 'pipe', stderr: 'pipe' });
  return { code: result.exitCode ?? 1, out: result.stdout.toString() + result.stderr.toString() };
}

describe('vars:check without a tracker manifest', () => {
  test('lints clean with no .agents/*.json or *.yaml tracker catalog on disk', () => {
    const { code, out } = run(fixture('# Demo\nOpen {{PROJECT_NAME}}.\n'));
    expect(code).toBe(0);
    expect(out).toContain('ERRORS (0):\n  <none>\n');
    expect(out).not.toContain('FATAL');
  });

  test('text shaped like the retired {{jira.<slug>}} syntax is not a variable and not an error', () => {
    const { code, out } = run(fixture('# Demo\nOld {{jira.severity}} and {{jira.work_type.story}} text, {{PROJECT_NAME}}.\n'));
    expect(code).toBe(0);
    expect(out).toContain('ERRORS (0):\n  <none>\n');
  });

  test('an undeclared UPPER_SNAKE reference is still an error', () => {
    const { code, out } = run(fixture('# Demo\nTypo {{PROJCT_NAME}}.\n'));
    expect(code).toBe(1);
    expect(out).toContain('  - UNDECLARED: {{PROJCT_NAME}} at .agents/skills/demo/SKILL.md:2');
  });
});
