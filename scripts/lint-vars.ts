#!/usr/bin/env bun
/**
 * lint-vars.ts — validates the agentic variable system in this repo.
 *
 * Three variable syntaxes coexist:
 *   1. {{VAR_NAME}}   (UPPER_SNAKE_CASE) — project variable; MUST be declared in
 *                      `.agents/project.yaml`. Resolution rules:
 *                      - Flat key (e.g. PROJECT_NAME -> `project.project_name`):
 *                        the bare reference resolves to the flat YAML leaf.
 *                      - Env-scoped key (e.g. WEB_URL -> `environments[active_env].web_url`):
 *                        the bare reference resolves against the active environment
 *                        at AI runtime (session override > `testing.default_env`).
 *                        From the linter's perspective, "declared as env-scoped"
 *                        means the snake_case name appears under at least one
 *                        environment in `environments:`.
 *   2. {{environments.<env>.<var>}} — explicit env-scoped reference. Resolves
 *                      directly to `environments.<env>.<var>` regardless of
 *                      active env. The linter validates that <env> is a real
 *                      environment in the YAML AND that <var> exists under it.
 *   3. <<VAR_NAME>>   — session variable; computed at runtime, never declared.
 *                      We only count and info-log these.
 *
 * Exit code: 0 if no ERRORs, 1 otherwise. WARNs do not affect exit code.
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse as parseYaml } from 'yaml';

import { CHECKS_KEY, matchesAny, readChecks, refusedSkipPaths, unmatchedGlobs } from '../cli/lib/check-scope.ts';

// -----------------------------------------------------------------------------
// Configuration
// -----------------------------------------------------------------------------

const REPO_ROOT = join(import.meta.dir, '..');
const PROJECT_YAML = join(REPO_ROOT, '.agents', 'project.yaml');

// Directories to scan recursively.
const SCAN_ROOTS = [
  '.claude',
  '.agents/skills',
  'templates',
  '.context',
];

// Single root-level file to also scan.
const SCAN_FILES = [
  'AGENTS.md',
];

// Directories to skip outright while walking.
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'worktrees', // git worktrees under .claude/ are another branch's checkout — not this tree
  'PBI', // [SYNC] tracker data cache (work items pulled into .context/PBI), never contains {{VAR}} / <<VAR>> syntax. Skipping avoids walking thousands of synced .md files in mature projects.
  '.scratch',
  'tests',
  'api',
  'cli',
  'scripts',
  'config',
  'dist',
  'coverage',
  '.agents', // never lint our own source-of-truth
]);

/**
 * Variables no skill references with `{{...}}` because code reads them straight
 * from `project.yaml`. Each entry names the file and the text that proves it, so
 * an entry whose consumer is gone stops suppressing and the warning returns.
 */
const CODE_READ_VARS: Record<string, { file: string, needle: string }> = {
  PROVIDER: { file: 'cli/install.ts', needle: 'INSTALL_SECRETS_PROVIDER' },
  WEBAPP_DOMAIN: { file: 'scripts/agents-setup.ts', needle: 'webapp_domain' },
};

function readByCode(name: string): boolean {
  const reader = CODE_READ_VARS[name];
  if (!reader) { return false; }
  try { return readFileSync(join(REPO_ROOT, reader.file), 'utf8').includes(reader.needle); }
  catch { return false; }
}

// Allowlist: identifiers that look like variables but are documentation strings
// describing the syntax itself. Each entry is [variableName, fileSubstring] —
// the linter ignores matches where both conditions hold.
const DOC_META_ALLOWLIST: Array<[string, string]> = [
  // §Critical Rules rule 9: "Use [TAG_TOOL] pseudocode and {{VARIABLES}} for dynamic content"
  ['VARIABLES', 'AGENTS.md'],
  // §Project Variables bootstrap instruction explaining the {{VAR_NAME}} syntax
  ['VAR_NAME', 'AGENTS.md'],
  // §Context Loading Map: ".agents/project.yaml — `{{VAR}}` source-of-truth"
  ['VAR', 'AGENTS.md'],
  // §Tool Resolution pseudocode type list: "`{{PROJECT_VAR}}` (from `.agents/project.yaml`)"
  ['PROJECT_VAR', 'AGENTS.md'],
  // §3.5 Validate / §Verify checklist: the test-framework-adaptation workflow documents the
  // {{VAR}} syntax inside `bun run vars:check` shell comments. The prose lives in the
  // skill reference — keep the entry pinned to that path, not to a bare filename.
  ['VAR', 'test-framework-adaptation/references/adaptation-workflow.md'],
  // resend-cli (vendored community skill) reference docs use Resend's own
  // Handlebars-style triple-mustache {{{VAR_NAME}}} email-template placeholders —
  // third-party syntax unrelated to this repo's {{VAR}} project convention.
  // PROJECT_RE matches the inner {{VAR_NAME}} substring of {{{VAR_NAME}}}.
  ['VAR_NAME', 'resend-cli/references/templates.md'],
  ['NAME', 'resend-cli/references/workflows.md'],
  ['PLAN', 'resend-cli/references/workflows.md'],
];

// -----------------------------------------------------------------------------
// Step 1 — load declared project variables from .agents/project.yaml
// -----------------------------------------------------------------------------

interface DeclaredVars {
  /** Flat keys (top-level sections, NOT under `environments:`), upper-cased. */
  flat: Set<string>
  /** Env-scoped key names (union across all envs), upper-cased. */
  envScoped: Set<string>
  /** Environment names declared under `environments:` (lower-case as in YAML). */
  envNames: Set<string>
  /** Per-env catalog: { local: Set<"web_url","api_url",...>, staging: ... } (snake_case). */
  envCatalog: Map<string, Set<string>>
}

function loadDeclaredVariables(yamlPath: string): DeclaredVars {
  if (!existsSync(yamlPath)) {
    console.error(`FATAL: ${yamlPath} does not exist. Run Session 1 first.`);
    process.exit(1);
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(yamlPath, 'utf8'));
  }
  catch (err) {
    console.error(`FATAL: cannot parse ${yamlPath}: ${(err as Error).message}`);
    process.exit(1);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    console.error(`FATAL: ${yamlPath} must be a YAML mapping at the top level.`);
    process.exit(1);
  }
  const root = parsed as Record<string, unknown>;

  const flat = new Set<string>();
  const envScoped = new Set<string>();
  const envNames = new Set<string>();
  const envCatalog = new Map<string, Set<string>>();

  for (const [sectionName, sectionVal] of Object.entries(root)) {
    // `git_strategy` is read DIRECTLY by the git-flow-master skill — its leaves are NOT
    // {{VAR}} template variables, so they must not be harvested as declared vars.
    if (sectionName === 'git_strategy') { continue; }
    // `harnesses` is a top-level LIST read by the compatibility gates (ADR-0012),
    // not a {{VAR}} leaf.
    if (sectionName === 'harnesses') { continue; }
    // `board` is read directly by cli/lib/sprint-source/config.ts (ADR-0019),
    // not as {{VAR}} leaves: `timezone` must not become `{{TIMEZONE}}`.
    if (sectionName === 'board') { continue; }
    if (sectionName === CHECKS_KEY) { continue; }
    if (sectionName === 'environments') {
      // Nested: each child is an environment whose leaves are env-scoped vars.
      if (!sectionVal || typeof sectionVal !== 'object' || Array.isArray(sectionVal)) {
        console.error(`FATAL: ${yamlPath}: \`environments:\` must be a mapping.`);
        process.exit(1);
      }
      for (const [envName, envVal] of Object.entries(sectionVal as Record<string, unknown>)) {
        envNames.add(envName);
        const perEnv = new Set<string>();
        if (envVal && typeof envVal === 'object' && !Array.isArray(envVal)) {
          for (const leafKey of Object.keys(envVal)) {
            envScoped.add(leafKey.toUpperCase());
            perEnv.add(leafKey);
          }
        }
        envCatalog.set(envName, perEnv);
      }
      continue;
    }
    // Flat section: each SCALAR child is a flat {{VAR}} leaf. Nested-mapping leaves
    // (e.g. `qa.qa_epics`) are structured config read DIRECTLY by skills, not {{VAR}}
    // template variables, so they are NOT harvested as declared vars (same rationale
    // as the `git_strategy` carve-out above).
    if (sectionVal && typeof sectionVal === 'object' && !Array.isArray(sectionVal)) {
      for (const [leafKey, leafVal] of Object.entries(sectionVal as Record<string, unknown>)) {
        if (leafVal !== null && typeof leafVal === 'object') { continue; }
        flat.add(leafKey.toUpperCase());
      }
    }
  }

  return { flat, envScoped, envNames, envCatalog };
}

// -----------------------------------------------------------------------------
// Step 2 — recursive directory walk that respects skip-dirs and symlinks
// -----------------------------------------------------------------------------

function walkMarkdown(root: string, files: string[]): void {
  if (!existsSync(root)) { return; }

  let entries: string[];
  try {
    entries = readdirSync(root);
  }
  catch {
    return;
  }

  for (const name of entries) {
    const full = join(root, name);

    // lstat — do not follow symlinks. `.claude/skills` aliases the canonical
    // `.agents/skills` tree, which SCAN_ROOTS already includes directly.
    let stat;
    try {
      stat = lstatSync(full);
    }
    catch {
      continue;
    }
    if (stat.isSymbolicLink()) { continue; }

    if (stat.isDirectory()) {
      if (SKIP_DIRS.has(name)) { continue; }
      walkMarkdown(full, files);
    }
    else if (stat.isFile() && name.endsWith('.md')) {
      files.push(full);
    }
  }
}

function collectFiles(): string[] {
  const out: string[] = [];
  for (const r of SCAN_ROOTS) {
    walkMarkdown(join(REPO_ROOT, r), out);
  }
  for (const f of SCAN_FILES) {
    const full = join(REPO_ROOT, f);
    if (existsSync(full)) {
      const stat = lstatSync(full);
      if (!stat.isSymbolicLink()) { out.push(full); }
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Step 3 — scan each file for variable occurrences
// -----------------------------------------------------------------------------

interface ProjectVarHit {
  name: string // upper-case
  file: string
  line: number
}

interface ExplicitEnvHit {
  env: string // lowercase env name
  varName: string // lowercase snake_case
  file: string
  line: number
}

interface ScanResult {
  projectVarHits: ProjectVarHit[]
  explicitEnvHits: ExplicitEnvHit[]
  sessionVarNames: Set<string>
  sessionVarOccurrences: number
  metaSkippedCount: number
}

// IMPORTANT: matchers must be ordered so explicit env refs do NOT also match
// the bare-form regex. We scan EXPLICIT_ENV_RE first per line, mark covered
// columns, then scan PROJECT_RE while skipping covered ranges.
const PROJECT_RE = /\{\{([A-Z_][A-Z0-9_]*)\}\}/g;
const EXPLICIT_ENV_RE = /\{\{environments\.([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\}\}/g;
const SESSION_RE = /<<([A-Z_][A-Z0-9_]*)>>/g;

/**
 * Repo paths, always `/`-separated, whatever the platform.
 *
 * `walkMarkdown` builds paths with `join()`, which emits `\` on Windows — including
 * Windows-with-bash, where `process.platform` is still `win32` even though the shell
 * is not. Every pattern in this file is written with `/`, so an unnormalised compare
 * silently never matches there. Reported downstream (issue #26): the allowlist stopped
 * suppressing its entries and `vars:check` failed with 7 phantom UNDECLARED errors,
 * which blocks every commit through the pre-commit hook.
 */
function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

function isAllowlisted(varName: string, filePath: string): boolean {
  const normalized = toPosix(filePath);
  return DOC_META_ALLOWLIST.some(
    ([allowedName, fileSub]) => allowedName === varName && normalized.includes(toPosix(fileSub)),
  );
}

function scanFiles(files: string[]): ScanResult {
  const projectVarHits: ProjectVarHit[] = [];
  const explicitEnvHits: ExplicitEnvHit[] = [];
  const sessionVarNames = new Set<string>();
  let sessionVarOccurrences = 0;
  let metaSkippedCount = 0;

  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // --- explicit env refs first; remember their spans so PROJECT_RE skips them.
      // (PROJECT_RE matches UPPER_SNAKE only — explicit env refs are lowercase, so
      //  they cannot collide. We still tracked spans defensively.)
      EXPLICIT_ENV_RE.lastIndex = 0;
      for (;;) {
        const m = EXPLICIT_ENV_RE.exec(line);
        if (m === null) { break; }
        explicitEnvHits.push({ env: m[1], varName: m[2], file, line: i + 1 });
      }

      // --- bare project vars {{UPPER}}
      PROJECT_RE.lastIndex = 0;
      for (;;) {
        const m = PROJECT_RE.exec(line);
        if (m === null) { break; }
        const name = m[1];
        if (isAllowlisted(name, file)) {
          metaSkippedCount++;
          continue;
        }
        projectVarHits.push({ name, file, line: i + 1 });
      }

      // --- session vars
      SESSION_RE.lastIndex = 0;
      for (;;) {
        const m = SESSION_RE.exec(line);
        if (m === null) { break; }
        sessionVarNames.add(m[1]);
        sessionVarOccurrences++;
      }
    }
  }

  return {
    projectVarHits,
    explicitEnvHits,
    sessionVarNames,
    sessionVarOccurrences,
    metaSkippedCount,
  };
}

// -----------------------------------------------------------------------------
// Step 4 — produce report
// -----------------------------------------------------------------------------

function main(): void {
  const declared = loadDeclaredVariables(PROJECT_YAML);
  const files = collectFiles();
  const result = scanFiles(files);
  const checks = readChecks(REPO_ROOT);
  const skipPaths = checks.config.varsSkipPaths;
  const relFiles = files.map(file => relative(REPO_ROOT, file));
  const checksErrors = [
    ...checks.errors.varsCheck,
    ...refusedSkipPaths(skipPaths).map(glob => `checks.vars_check.skip_paths: ${glob} covers the framework surface (AGENTS.md, .agents/instructions/, REGISTRY.md or every skill); name one skill folder, e.g. .agents/skills/<slug>/**`),
    ...unmatchedGlobs(skipPaths, relFiles).map(glob => `checks.vars_check.skip_paths: ${glob} matches no scanned file (a folder needs /**)`),
  ];

  // Bare {{VAR}} validation: must be declared either as flat or env-scoped.
  const undeclared: ProjectVarHit[] = [];
  const skippedUndeclared: ProjectVarHit[] = [];
  const usedNames = new Set<string>();
  for (const hit of result.projectVarHits) {
    usedNames.add(hit.name);
    if (declared.flat.has(hit.name)) { continue; }
    if (declared.envScoped.has(hit.name)) { continue; }
    if (skipPaths.length > 0 && matchesAny(skipPaths, relative(REPO_ROOT, hit.file))) {
      skippedUndeclared.push(hit);
      continue;
    }
    undeclared.push(hit);
  }

  // Explicit env reference validation: env must exist; var must exist under it.
  const invalidExplicitEnv: ExplicitEnvHit[] = [];
  for (const hit of result.explicitEnvHits) {
    if (!declared.envNames.has(hit.env)) {
      invalidExplicitEnv.push(hit);
      continue;
    }
    const perEnv = declared.envCatalog.get(hit.env);
    if (!perEnv || !perEnv.has(hit.varName)) {
      invalidExplicitEnv.push(hit);
    }
  }

  // Declared-but-unused: a flat or env-scoped name that no skill references.
  // Note: explicit env refs (e.g. {{environments.local.web_url}}) DO count as
  //       a use of the env-scoped key (web_url -> WEB_URL).
  const explicitlyUsedEnvScoped = new Set<string>(
    result.explicitEnvHits.map(h => h.varName.toUpperCase()),
  );
  const allDeclared = new Set<string>([...declared.flat, ...declared.envScoped]);
  const declaredButUnused = [...allDeclared]
    .filter(d => !usedNames.has(d) && !explicitlyUsedEnvScoped.has(d) && !readByCode(d))
    .sort();

  const filesWithProjectHits = new Set(result.projectVarHits.map(h => h.file)).size;

  const totalErrors = undeclared.length + invalidExplicitEnv.length + checksErrors.length;

  // ----- output -----
  const envList = [...declared.envNames].sort().join(', ') || '(none)';
  const declaredTotal = declared.flat.size + declared.envScoped.size;

  console.log('Agents Lint Report');
  console.log('==================');
  console.log(`Scanned: ${files.length} files`);
  console.log(
    `Declared in project.yaml:        ${declared.flat.size} flat + ${declared.envScoped.size} env-scoped `
    + `(across ${declared.envNames.size} envs: ${envList}) = ${declaredTotal} variables`,
  );
  console.log('');

  console.log(`ERRORS (${totalErrors}):`);
  if (totalErrors === 0) {
    console.log('  <none>');
  }
  else {
    for (const hit of undeclared) {
      const rel = relative(REPO_ROOT, hit.file);
      console.log(`  - UNDECLARED: {{${hit.name}}} at ${rel}:${hit.line}`);
    }
    for (const message of checksErrors) {
      console.log(`  - CHECKS_CONFIG: ${message}`);
    }
    for (const hit of invalidExplicitEnv) {
      const rel = relative(REPO_ROOT, hit.file);
      const reason = !declared.envNames.has(hit.env)
        ? `unknown env '${hit.env}' (known: ${envList})`
        : `var '${hit.varName}' not present under environments.${hit.env}`;
      console.log(`  - UNDECLARED env reference: {{environments.${hit.env}.${hit.varName}}} at ${rel}:${hit.line}  (${reason})`);
    }
  }
  console.log('');

  const totalWarnings = declaredButUnused.length;
  console.log(`WARNINGS (${totalWarnings}):`);
  if (totalWarnings === 0) {
    console.log('  <none>');
  }
  else {
    for (const name of declaredButUnused) {
      console.log(`  - DECLARED_BUT_UNUSED: ${name}  (no occurrences in scanned files)`);
    }
  }
  console.log('');

  console.log('INFO:');
  console.log(`  - ${result.projectVarHits.length} bare {{VAR}} occurrences across ${filesWithProjectHits} files`);
  console.log(`  - ${result.explicitEnvHits.length} explicit {{environments.<env>.<var>}} occurrences (${invalidExplicitEnv.length} invalid)`);
  console.log(`  - ${result.sessionVarNames.size} distinct <<VAR>> session variables (${result.sessionVarOccurrences} occurrences)`);
  console.log(`  - ${result.metaSkippedCount} documentation meta-references skipped (allowlisted)`);
  if (skipPaths.length > 0) {
    console.log(`  - ${skippedUndeclared.length} undeclared bare {{VAR}} ignored in ${new Set(skippedUndeclared.map(h => h.file)).size} files (checks.vars_check.skip_paths)`);
  }

  process.exit(totalErrors > 0 ? 1 : 0);
}

// Guarded so a test can import the pure helpers without running the linter and
// calling process.exit. Same reason as scripts/git-policy.ts.
if (import.meta.main) { main(); }
