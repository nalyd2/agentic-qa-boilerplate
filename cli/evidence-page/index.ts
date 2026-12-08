#!/usr/bin/env bun
/**
 * evidence-page CLI — build, extract, record and demo the evidence page (ADR-0021, ADR-0022).
 *
 *   bun run evidence build   --pack <pack.json> [--pack <pack2.json>] [--out <index.html>] [--thumb <png>] [--case <id>]
 *                            [--repo <root>] [--bug-pack <BUG>=<pack.json>] [--max-mb N] [--host claude-artifact|local] [--json]
 *   bun run evidence extract --page <page.html> --out <pack.json>
 *   bun run evidence record  --pack <pack.json> --url <url>
 *   bun run evidence attach  --pack <bug pack.json> | --key <BUG> --png <png>  [--replace]
 *                            [--source jira-xray|jira-native|azure-devops|none] [--dry-run] [--json]
 *   bun run evidence link    --pack <pack.json> | --key <ID> --url <url>  [--case <id>]
 *                            [--source jira-xray|jira-native|azure-devops|none] [--dry-run] [--json]
 *   bun run evidence demo    [--out <dir>]
 *
 * CONTRACT
 * --------
 *   - The builder is the `evidence-artifact` skill's `scripts/build.py` (Python 3.9+
 *     and Pillow). Every command that needs it checks both first and, when one is
 *     missing, exits 1 with ONE line naming what to install.
 *   - `build` validates the pack, refuses secrets, burns redactions and writes ONE
 *     page (or, with --thumb, the bug's thumbnail) and prints the host step: for the
 *     default `claude-artifact` host, the exact Artifact tool call the agent makes
 *     (the CLI cannot publish: that is a harness tool); for `local`, the page path
 *     the report links. It never publishes anything.
 *   - `record` stores the URL the Artifact tool returned on the pack; only a host in
 *     `board.evidence.allowed_hosts` is accepted, and a second URL for an already
 *     published pack is refused.
 *   - `attach` puts a bug's ONE thumbnail on its tracker item and shows it in an
 *     `Evidence` comment, and `link` references the published page from the item
 *     (`cli/lib/evidence-page/tracker.ts`); an optional `--case` also comments the TC
 *     deep link. `none` writes nothing. Every write is read back before the command
 *     says done. Both go through the tracker port (`cli/lib/tracker/`): the adapter
 *     `board.source` selects owns the tool calls, the request and the credentials, so
 *     no provider is named here.
 *     An earlier thumbnail of the bug (same name, other bytes, so possibly
 *     unredacted) is refused rather than appended beside the new one: no adapter
 *     removes an attachment, so `--replace` is accepted but removes nothing and a
 *     person removes it from the work item.
 *     `--dry-run` prints every operation of a first run, sends nothing and never prints a
 *     read-back as done (`--json`: `dryRun: true, sent: false`).
 *   - The ticket id pattern and the allowed hosts come from the `board:` block when
 *     it is configured, else the generic work item id shape and the shipped hosts.
 *     The tracker is `--source`, else `board.source` (which `issue_tracker` and
 *     `testing.tms_cli` decide when the board block leaves it `auto`); a project with
 *     no tracker at all writes nothing and says so.
 *   - Exit codes: 0 done, 1 invalid pack / refused secret / size / URL / missing Python /
 *     tracker error or read-back mismatch, 2 usage.
 */

import type { AdoMcpSession, AdoToolCaller } from '../lib/ado-mcp-client.ts';
import type { EvidenceHost } from '../lib/evidence-page/hosts.ts';
import type { Pack } from '../lib/evidence-page/pack.ts';
import type { EvidenceTracker, TrackerResult } from '../lib/evidence-page/tracker.ts';
import type { BoardConfig, SourceKind } from '../lib/sprint-source/index.ts';
import type { JiraBoardSlice } from '../lib/tracker/jira.ts';
import type { TrackerPort } from '../lib/tracker/port.ts';

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { parse as parseYaml } from 'yaml';

import { connectAdoMcp } from '../lib/ado-mcp-client.ts';
import { DEMO_OUT, writeDemo } from '../lib/evidence-page/demo.ts';
import { describePage, EVIDENCE_HOSTS, evidenceUrlError, publishEvidence, recordPublication } from '../lib/evidence-page/hosts.ts';
import { GENERIC_TICKET_KEY } from '../lib/evidence-page/pack.ts';
import { buildError, buildWarnings, pythonPreflight, runBuildPy } from '../lib/evidence-page/python.ts';
import { createEvidenceTracker, dryRunPort, noneEvidenceTracker } from '../lib/evidence-page/tracker.ts';
import { DEFAULT_EVIDENCE_HOSTS, loadBoardConfig, PROJECT_YAML, SOURCE_KINDS, sourceFromIssueTracker } from '../lib/sprint-source/index.ts';
import { liveTransport } from '../lib/sprint-source/transport.ts';
import { resolveTracker } from '../lib/tracker/index.ts';
import { checkoutRoots } from '../lib/worktree.ts';

const USAGE = `Usage: bun run evidence <command> [options]

  build    --pack <pack.json>   validate the pack and build its page (repeat --pack for one review page)
           [--out <index.html>] default: <pack dir>/evidence-artifact/index.html (a bug: .../evidence-artifact/<BUG>/index.html)
           [--thumb <png>]      bug pack: write its tracker thumbnail instead of the page
           [--case <id>]        with --thumb: the case to take the screenshot from
           [--repo <root>]      relative image paths resolve against it (default: the primary checkout, also from a worktree)
           [--bug-pack B=<pack>] the bug's own pack, to check a story's RETEST pill (default: beside the story pack, else the bug's PBI folder)
           [--max-mb N]         page size limit, default 14, at most 16
           [--host H]           claude-artifact (default) | local
           [--json]             one machine-readable line on stdout
  extract  --page <page.html> --out <pack.json>
                                recover the pack(s) embedded in a built or published page
  record   --pack <pack.json> --url <url>
                                store the URL the Artifact tool returned
  attach   --pack <bug pack.json> | --key <BUG> --png <png>
                                attach the bug's thumbnail to its work item and show it in an
                                Evidence comment, read back
           [--replace]          accepted, and removes nothing: no adapter removes an attachment,
                                so an earlier thumbnail of this bug is refused either way and a
                                person removes it from the work item
  link     --pack <pack.json> | --key <ID> --url <url>
                                link the published page from the work item (a URL reference), read back
           [--case <id>]        with a pack: also comment the deep link <page>#<ID>.<case>
                                (the case must be one of the pack's)
           (attach, link) [--source ${SOURCE_KINDS.join('|')}] [--dry-run] print the operations, send nothing
  demo     [--out <dir>]        build synthetic story, bug and review pages (default ${DEMO_OUT})

build, extract, record and demo need Python 3.9+ and Pillow (python3 -m pip install pillow).`;

interface ProjectEvidenceConfig {
  ticketKeyPattern: RegExp
  allowedHosts: readonly string[]
  /** The tracker `attach` / `link` write to: `board.source` (else what `issue_tracker` selects), or nothing. */
  source: SourceKind
  /** The resolved board when it is readable: the Jira adapter reads its host, project key and catalogs from it. */
  board: BoardConfig | null
  /** What the project declares when the board block is not readable: the source's fallback and the Jira slice. */
  declared: DeclaredProject
  note: string | null
}

/** What `.agents/project.yaml` names when its `board:` block cannot be read. */
interface DeclaredProject {
  /** `issue_tracker.issue_tracker`; `null` when the file or the key is missing. */
  tracker: string | null
  /** `project.project_key`: the Jira project and the Azure DevOps project a call names. */
  projectKey: string | null
  /** `testing.tms_cli`: the Jira modality when `issue_tracker` says `jira`. */
  tmsCli: string | null
}

const at = (root: unknown, path: string): string | null => {
  let node = root;
  for (const key of path.split('.')) {
    if (typeof node !== 'object' || node === null) { return null; }
    node = (node as Record<string, unknown>)[key];
  }
  return typeof node === 'string' ? node : null;
};

/** The project's own declaration, read only when the board block cannot answer (`sourceFromIssueTracker` decides). */
function declaredProject(): DeclaredProject {
  const path = join(process.cwd(), PROJECT_YAML);
  if (!existsSync(path)) { return { tracker: null, projectKey: null, tmsCli: null }; }
  try {
    const root = parseYaml(readFileSync(path, 'utf8')) as unknown;
    return {
      tracker: at(root, 'issue_tracker.issue_tracker'),
      projectKey: at(root, 'project.project_key'),
      tmsCli: at(root, 'testing.tms_cli'),
    };
  }
  catch {
    return { tracker: null, projectKey: null, tmsCli: null };
  }
}

function projectConfig(): ProjectEvidenceConfig {
  const result = loadBoardConfig(process.cwd());
  const declared = declaredProject();
  if (result.state === 'ok') {
    return { ticketKeyPattern: result.config.ticketKeyPattern, allowedHosts: result.config.evidenceHosts, source: result.config.source, board: result.config, declared, note: null };
  }
  // Without a readable board block the project's own selection still decides: `issue_tracker` (and the
  // modality `testing.tms_cli` names), the same resolution `board.source: auto` performs.
  const note = result.state === 'invalid'
    ? `the board: block is invalid (run bun run board:check); using the generic work item id shape and ${DEFAULT_EVIDENCE_HOSTS.join(', ')}`
    : null;
  const source = sourceFromIssueTracker(declared.tracker, declared.tmsCli);
  return { ticketKeyPattern: GENERIC_TICKET_KEY, allowedHosts: DEFAULT_EVIDENCE_HOSTS, source, board: null, declared, note };
}

function usage(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

function display(path: string): string {
  const rel = relative(process.cwd(), path);
  return rel.startsWith('..') ? path : rel;
}

/**
 * Relative image paths resolve against the PRIMARY checkout: a fleet worker runs in a worktree, the evidence lives in
 * the primary's `.context/PBI/` (`checkoutRoots`, `.agents/README.md` "Checkout roots"). build.py also accepts an
 * absolute path inside the worktree it runs from.
 */
function defaultRepo(): string {
  return checkoutRoots()?.primaryRoot ?? process.cwd();
}

/** The pack as JSON, unvalidated: build.py validates. `null` when it cannot be read. */
function readPack(packPath: string): Pack | null {
  try {
    const raw = JSON.parse(readFileSync(packPath, 'utf8'));
    return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Pack : null;
  }
  catch {
    return null;
  }
}

/** `<pack dir>/evidence-artifact/index.html`; a bug pack: `<pack dir>/evidence-artifact/<BUG>/index.html`. */
export function defaultPagePath(packPath: string, pack: Pick<Pack, 'kind' | 'ticket'>): string {
  const base = join(dirname(resolve(packPath)), 'evidence-artifact');
  return pack.kind === 'bug' ? join(base, pack.ticket.id, 'index.html') : join(base, 'index.html');
}

// A demo pack carries synthetic DEMO- keys: build and record it with the shape `demo` built it with
function keyPatternFor(packPath: string | undefined, projectPattern: RegExp): RegExp {
  return packPath !== undefined && resolve(packPath).startsWith(resolve(DEMO_OUT) + sep) ? GENERIC_TICKET_KEY : projectPattern;
}

function preflightOrExit(json: boolean): void {
  const missing = pythonPreflight();
  if (missing !== null) {
    if (json) {
      console.log(JSON.stringify({ ok: false, errors: [missing], warnings: [] }));
    }
    else {
      console.error(`✗ ${missing}`);
    }
    process.exit(1);
  }
}

function fail(json: boolean, label: string, error: string, warnings: string[]): number {
  if (json) {
    console.log(JSON.stringify({ ok: false, errors: [error], warnings }));
  }
  else {
    console.error(`✗ ${label}: not built`);
    console.error(`  ✗ ${error}`);
    warnings.forEach(w => console.error(`  ⚠ ${w}`));
  }
  return 1;
}

function runBuild(values: Record<string, string | string[] | boolean | undefined>, config: ProjectEvidenceConfig, json: boolean): number {
  const packPaths = (values.pack as string[] | undefined) ?? [];
  if (packPaths.length === 0) {
    usage('build needs --pack <pack.json>');
  }
  const host = (values.host as string | undefined) ?? 'claude-artifact';
  if (!(EVIDENCE_HOSTS as readonly string[]).includes(host)) {
    usage(`--host must be one of ${EVIDENCE_HOSTS.join(' | ')}`);
  }
  if (values['max-mb'] !== undefined && !Number.isFinite(Number(values['max-mb']))) {
    usage('--max-mb must be a number');
  }
  const thumb = values.thumb as string | undefined;
  if (thumb !== undefined && packPaths.length !== 1) {
    usage('--thumb takes exactly one --pack');
  }
  if (packPaths.length > 1 && values.out === undefined) {
    usage('several packs build ONE review page: give --out <index.html>');
  }
  preflightOrExit(json);

  const first = readPack(packPaths[0]);
  if (first === null) {
    return fail(json, display(packPaths[0]), `${packPaths[0]}: cannot read the pack (not one JSON object)`, []);
  }
  const keyPattern = keyPatternFor(packPaths[0], config.ticketKeyPattern);
  const common = [
    '--key-pattern',
    keyPattern.source,
    '--repo',
    (values.repo as string | undefined) ?? defaultRepo(),
    ...((values['bug-pack'] as string[] | undefined) ?? []).flatMap(b => ['--bug-pack', b]),
  ];

  if (thumb !== undefined) {
    const result = runBuildPy(['--pack', packPaths[0], '--thumb', thumb, ...(values.case === undefined ? [] : ['--case', values.case as string]), ...common]);
    if (result.code !== 0) {
      return fail(json, display(packPaths[0]), buildError(result), buildWarnings(result));
    }
    if (json) {
      console.log(JSON.stringify({ ok: true, thumbnail: resolve(thumb), warnings: buildWarnings(result) }));
    }
    else {
      console.log(`✓ thumbnail: ${result.stdout.trim()}`);
      buildWarnings(result).forEach(w => console.log(`  ⚠ ${w}`));
    }
    return 0;
  }

  const out = resolve((values.out as string | undefined) ?? defaultPagePath(packPaths[0], first));
  const args = [...packPaths.flatMap(p => ['--pack', p]), '--out', out, ...common];
  if (values['max-mb'] !== undefined) {
    args.push('--max-mb', String(values['max-mb']));
  }
  if (host === 'local') {
    args.push('--standalone');
  }
  const result = runBuildPy(args);
  const warnings = buildWarnings(result);
  if (result.code !== 0) {
    return fail(json, display(packPaths[0]), buildError(result), warnings);
  }

  const description = describePage(first);
  const publish = packPaths.length === 1
    ? publishEvidence(out, first.artifact?.url, host as EvidenceHost, { packPath: display(packPaths[0]), kind: first.kind, description })
    : publishEvidence(out, undefined, host as EvidenceHost, { packPath: display(packPaths[0]), kind: 'story' });
  if (json) {
    console.log(JSON.stringify({ ok: true, page: out, line: result.stdout.trim(), warnings, ref: publish.ref, agentStep: publish.agentStep ?? null }));
    return 0;
  }
  console.log(`✓ page: ${display(result.stdout.trim())}`);
  warnings.forEach(w => console.log(`  ⚠ ${w}`));
  if (publish.agentStep === undefined) {
    console.log(`→ local host: link ${publish.ref.location} in the report`);
  }
  else if (packPaths.length > 1) {
    console.log('→ a review page of several packs is for reading locally; publish each pack\'s own page');
  }
  else {
    console.log('→ agent step (the CLI does not publish):');
    publish.agentStep.instructions.forEach(line => console.log(`  - ${line}`));
  }
  return 0;
}

function runExtract(values: Record<string, string | string[] | boolean | undefined>): number {
  const page = values.page as string | undefined;
  const out = values.out as string | undefined;
  if (page === undefined || out === undefined) {
    usage('extract needs --page <page.html> and --out <pack.json>');
  }
  preflightOrExit(false);
  const result = runBuildPy(['--extract', page, '--out', out]);
  if (result.code !== 0) {
    console.error(`✗ ${buildError(result)}`);
    return 1;
  }
  console.log(`✓ ${result.stdout.trim()}`);
  return 0;
}

function runRecord(values: Record<string, string | string[] | boolean | undefined>, config: ProjectEvidenceConfig): number {
  const packPath = (values.pack as string[] | undefined)?.[0];
  const url = values.url as string | undefined;
  if (packPath === undefined || url === undefined) {
    usage('record needs --pack <pack.json> and --url <url>');
  }
  preflightOrExit(false);
  const pack = readPack(packPath);
  if (pack === null) {
    console.error(`✗ ${packPath}: cannot read the pack (not one JSON object)`);
    return 1;
  }
  const check = runBuildPy(['--check', '--pack', packPath, '--key-pattern', keyPatternFor(packPath, config.ticketKeyPattern).source]);
  if (check.code !== 0) {
    console.error(`✗ ${display(packPath)}: invalid pack`);
    console.error(`  ✗ ${buildError(check)}`);
    return 1;
  }
  const recorded = recordPublication(pack, url, { allowedHosts: config.allowedHosts, pagePath: display(defaultPagePath(packPath, pack)) });
  if (!recorded.ok) {
    console.error(`✗ ${recorded.error}`);
    return 1;
  }
  writeFileSync(packPath, `${JSON.stringify(recorded.pack satisfies Pack, null, 2)}\n`);
  console.log(`✓ recorded ${url} on ${display(packPath)}; the next build republishes to it`);
  return 0;
}

// ---------------------------------------------------------------------------
// attach / link: the tracker side (cli/lib/evidence-page/tracker.ts)
// ---------------------------------------------------------------------------

/** The bug's tracker thumbnail, where `build --thumb` writes it by default. */
export function defaultThumbPath(packPath: string, pack: Pick<Pack, 'kind' | 'ticket'>): string {
  return join(dirname(defaultPagePath(packPath, pack)), `${pack.ticket.id}-thumbnail.png`);
}

interface TrackerTarget { key: string, pack: Pack | null, packPath?: string }

function trackerTarget(values: Record<string, string | string[] | boolean | undefined>, command: string): TrackerTarget {
  const packPaths = (values.pack as string[] | undefined) ?? [];
  if (packPaths.length > 1) {
    usage(`${command} takes one --pack`);
  }
  const key = values.key as string | undefined;
  if (packPaths.length === 1) {
    const pack = readPack(packPaths[0]);
    if (pack === null || typeof pack.ticket?.id !== 'string') {
      usage(`${packPaths[0]}: cannot read the pack's ticket.id`);
    }
    if (key !== undefined && key !== pack.ticket.id) {
      usage(`--key ${key} is not the pack's ticket ${pack.ticket.id}`);
    }
    return { key: pack.ticket.id, pack, packPath: packPaths[0] };
  }
  if (key === undefined) {
    usage(`${command} needs --pack <pack.json> or --key <KEY>`);
  }
  return { key, pack: null };
}

function trackerSource(values: Record<string, string | string[] | boolean | undefined>, config: ProjectEvidenceConfig): SourceKind {
  const flag = values.source as string | undefined;
  if (flag === undefined) {
    return config.source;
  }
  if (!(SOURCE_KINDS as readonly string[]).includes(flag)) {
    usage(`--source must be one of ${SOURCE_KINDS.join(' | ')}`);
  }
  return flag as SourceKind;
}

interface TrackerRun { operation: 'attach' | 'link', source: SourceKind, dryRun: boolean, config: ProjectEvidenceConfig }

interface MadeTracker {
  tracker: EvidenceTracker
  /** The source the tracker resolved to: printed with a dry run, so the selection is never a guess. */
  kind: SourceKind
  calls: string[] | null
  /** Releases the MCP session a live run opened; a dry run and `none` have nothing to close. */
  close: () => Promise<void>
}

/**
 * The Azure DevOps MCP session, opened on the FIRST tool call and not before: a Jira project
 * resolves to an adapter (or a refusal) that never calls it, so it costs no server, no sign-in
 * and no timeout. `close` is safe on a session that never opened.
 */
function lazyAdoSession(): { call: AdoToolCaller, close: () => Promise<void> } {
  let opening: Promise<AdoMcpSession> | null = null;
  let session: AdoMcpSession | null = null;
  const call: AdoToolCaller = async (tool, args) => {
    opening ??= connectAdoMcp();
    session = await opening;
    return session.call(tool, args);
  };
  return { call, close: async () => { await session?.close(); } };
}

/**
 * The Jira slice of the resolution: the resolved board block when the project has one (its host,
 * project key and the three `.agents/jira-*.json` mirrors), else the declared project key and no
 * catalogs — the adapter's own fallbacks answer, and a missing mirror fails by name only where a
 * Jira-only member (`link`, a transition) reads one.
 */
function jiraSlice(config: ProjectEvidenceConfig): JiraBoardSlice {
  if (config.board !== null) { return config.board; }
  return {
    jiraHost: null,
    projectKey: config.declared.projectKey,
    catalogs: { workflows: null, fields: null, linkTypes: null },
  };
}

/** The Azure DevOps project a call names: `.env` first (a per-run override), then the project's own key. */
function adoProject(config: ProjectEvidenceConfig): string {
  return (process.env.AZURE_DEVOPS_PROJECT ?? '').trim() || config.declared.projectKey || '';
}

/**
 * The tracker for one command, resolved from the configured source: `none` writes nothing, a dry
 * run answers from memory, and a live run asks `resolveTracker` for the adapter of that source.
 * A missing project or credentials is a result (exit 1, one line or one JSON line), never an
 * unhandled throw.
 */
async function tracker(spec: TrackerRun): Promise<MadeTracker | { error: string }> {
  const nothingToClose = async (): Promise<void> => {};
  if (spec.source === 'none') {
    return { tracker: noneEvidenceTracker(), kind: 'none', calls: null, close: nothingToClose };
  }
  if (spec.dryRun) {
    const io = dryRunPort(spec.source);
    return { tracker: createEvidenceTracker(io.port, { dryRun: true }), kind: spec.source, calls: io.calls, close: nothingToClose };
  }
  const ado = lazyAdoSession();
  try {
    const port: TrackerPort = resolveTracker(spec.source, {
      call: ado.call,
      project: adoProject(spec.config),
      jira: { transport: liveTransport(), config: jiraSlice(spec.config) },
    });
    return { tracker: createEvidenceTracker(port), kind: spec.source, calls: null, close: ado.close };
  }
  catch (err) {
    await ado.close();
    return { error: (err as Error).message };
  }
}

function report(result: TrackerResult, json: boolean, dryRun: boolean, calls: string[] | null, done: string[], kind: SourceKind): number {
  if (json) {
    // A dry run is never reported as a real write: `dryRun` and `sent: false` travel with `ok`
    console.log(JSON.stringify({ ok: result.ok, tracker: kind, dryRun, sent: !dryRun, lines: result.lines, ...(result.error === undefined ? {} : { error: result.error }), ...(dryRun && calls !== null ? { calls } : {}), ...(result.ok && !dryRun ? { next: done } : {}) }));
    return result.ok ? 0 : 1;
  }
  if (dryRun && calls !== null) {
    console.log(`DRY RUN (${kind}): nothing sent, nothing read back. The operations of a first run (a live run reads first and may skip some):`);
    calls.forEach((call, i) => console.log(`  ${i + 1}. ${call}`));
  }
  result.lines.forEach(line => console.log(`${result.ok || line !== result.lines.at(-1) ? '✓' : '·'} ${line}`));
  if (!result.ok) {
    console.error(`✗ ${result.error}`);
    return 1;
  }
  if (!dryRun) {
    done.forEach(line => console.log(`→ ${line}`));
  }
  return 0;
}

async function runAttach(values: Record<string, string | string[] | boolean | undefined>, config: ProjectEvidenceConfig, json: boolean): Promise<number> {
  const target = trackerTarget(values, 'attach');
  const png = (values.png as string | undefined) ?? (target.pack !== null && target.packPath !== undefined ? defaultThumbPath(target.packPath, target.pack) : undefined);
  if (png === undefined) {
    usage('attach needs --png <png> with --key (or a --pack, whose thumbnail path build --thumb writes)');
  }
  if (target.pack !== null && target.pack.kind !== 'bug') {
    usage(`attach takes a bug's pack: ${target.key} is a ${target.pack.kind} pack (its page is linked with link)`);
  }
  if (!keyPatternFor(target.packPath, config.ticketKeyPattern).test(target.key)) {
    usage(`${target.key} does not match the ticket key pattern ${config.ticketKeyPattern.source}`);
  }
  if (!existsSync(png)) {
    console.error(`✗ ${png}: no thumbnail yet; build it with bun run evidence build --pack <bug pack> --thumb ${png}`);
    return 1;
  }
  const source = trackerSource(values, config);
  const dryRun = values['dry-run'] === true;
  // `--replace` removes nothing: no adapter removes an attachment, so an earlier thumbnail of
  // this bug is refused either way and a person removes it from the work item.
  const replace = values.replace === true;
  const made = await tracker({ operation: 'attach', source, dryRun, config });
  if ('error' in made) {
    return report({ ok: false, lines: [], error: made.error }, json, dryRun, null, [], source);
  }
  const { tracker: t, calls, close, kind } = made;
  let result: TrackerResult;
  try {
    result = await t.attachThumbnail(target.key, resolve(png), { replace });
  }
  finally {
    await close();
  }
  const ticket = target.pack?.ticket;
  const board = `bun run board bug ${ticket?.parent ?? '<ticket>'} ${target.key} --title ${JSON.stringify(ticket?.title ?? '<title>')} --severity ${ticket?.severity ?? '<Critical|High|Medium|Low>'} --evidence-embedded --by worker`;
  const next = source === 'none' || !result.embedded
    ? []
    : [`the image is attached to ${target.key} and shown in its "Evidence" comment (its Description is never edited): say so in the report, then: ${board}`];
  return report(result, json, dryRun, calls, next, kind);
}

async function runLink(values: Record<string, string | string[] | boolean | undefined>, config: ProjectEvidenceConfig, json: boolean): Promise<number> {
  const target = trackerTarget(values, 'link');
  const url = (values.url as string | undefined) ?? target.pack?.artifact?.url;
  if (url === undefined) {
    usage(target.pack === null ? 'link needs --url <url> with --key' : `${target.key}'s pack has no artifact.url yet: publish, then bun run evidence record`);
  }
  if (!keyPatternFor(target.packPath, config.ticketKeyPattern).test(target.key)) {
    usage(`${target.key} does not match the ticket key pattern ${config.ticketKeyPattern.source}`);
  }
  const urlError = evidenceUrlError(url, config.allowedHosts);
  if (urlError !== null) {
    console.error(`✗ ${urlError}`);
    return 1;
  }
  const source = trackerSource(values, config);
  // The TC deep link comment names a case of this pack, or the link would open nothing.
  const caseId = values.case as string | undefined;
  if (caseId !== undefined && target.pack !== null) {
    const ids = [...(target.pack.tcs ?? []), ...(target.pack.bugs ?? [])].map(c => c.id);
    if (!ids.includes(caseId)) {
      usage(`case ${caseId} is not in ${target.key}'s pack (${ids.join(', ') || 'no cases'}); pass --case <id>`);
    }
  }
  const dryRun = values['dry-run'] === true;
  const made = await tracker({ operation: 'link', source, dryRun, config });
  if ('error' in made) {
    return report({ ok: false, lines: [], error: made.error }, json, dryRun, null, [], source);
  }
  const { tracker: t, calls, close, kind } = made;
  let result: TrackerResult;
  try {
    result = await t.linkEvidence(target.key, { url }, caseId === undefined ? undefined : { caseId });
  }
  finally {
    await close();
  }
  return report(result, json, dryRun, calls, [], kind);
}

function runDemo(values: Record<string, string | string[] | boolean | undefined>): number {
  preflightOrExit(false);
  const out = resolve((values.out as string | undefined) ?? DEMO_OUT);
  // The demo folder is its own root: image paths are relative to it, wherever --out points
  const root = out;
  const { story, bug } = writeDemo(out, root);
  // Synthetic DEMO- keys: validated with the generic shape, never the project's own pattern. Opened from disk: standalone documents
  const common = ['--key-pattern', GENERIC_TICKET_KEY.source, '--repo', root];
  const bugPack = readPack(bug) as Pack;
  const steps: Array<[string, string[]]> = [
    ['story page', ['--pack', story, '--out', defaultPagePath(story, readPack(story) as Pack), '--standalone', ...common]],
    ['bug page', ['--pack', bug, '--out', defaultPagePath(bug, bugPack), '--standalone', ...common]],
    ['bug thumbnail', ['--pack', bug, '--thumb', join(dirname(defaultPagePath(bug, bugPack)), `${bugPack.ticket.id}-thumbnail.png`), ...common]],
    ['review page', ['--pack', story, bug, '--out', join(out, 'review', 'index.html'), '--standalone', ...common]],
  ];
  let failed = 0;
  for (const [label, args] of steps) {
    const result = runBuildPy(args);
    if (result.code === 0) {
      console.log(`✓ ${label}: ${display(result.stdout.trim())}`);
    }
    else {
      failed++;
      console.error(`✗ ${label}: ${buildError(result)}`);
    }
  }
  console.log(`Open the pages from disk; nothing was published. Packs: ${display(story)}, ${display(bug)}`);
  return failed === 0 ? 0 : 1;
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === '--help' || command === '-h') {
    console.log(USAGE);
    return command === undefined ? 2 : 0;
  }
  let values: Record<string, string | string[] | boolean | undefined>;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        'pack': { type: 'string', multiple: true },
        'out': { type: 'string' },
        'thumb': { type: 'string' },
        'case': { type: 'string' },
        'repo': { type: 'string' },
        'bug-pack': { type: 'string', multiple: true },
        'page': { type: 'string' },
        'max-mb': { type: 'string' },
        'host': { type: 'string' },
        'json': { type: 'boolean' },
        'url': { type: 'string' },
        'key': { type: 'string' },
        'png': { type: 'string' },
        'source': { type: 'string' },
        'dry-run': { type: 'boolean' },
        'replace': { type: 'boolean' },
      },
      strict: true,
      allowPositionals: false,
    }));
  }
  catch (err) {
    usage((err as Error).message);
  }

  const config = projectConfig();
  if (config.note !== null && values.json !== true) {
    console.error(`⚠ ${config.note}`);
  }
  switch (command) {
    case 'build':
      return runBuild(values, config, values.json === true);
    case 'extract':
      return runExtract(values);
    case 'record':
      return runRecord(values, config);
    case 'attach':
      return runAttach(values, config, values.json === true);
    case 'link':
      return runLink(values, config, values.json === true);
    case 'demo':
      return runDemo(values);
    default:
      usage(`unknown command ${JSON.stringify(command)}`);
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
