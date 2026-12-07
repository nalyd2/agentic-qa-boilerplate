/**
 * @fileoverview The tracker side of the evidence page: put a bug's ONE thumbnail
 * into Azure DevOps and link a published page from a work item (ADR-0021, its
 * tracker amendment; the `evidence-artifact` skill, `references/workflow.md` §3-§4).
 *
 *   attachThumbnail(BUG, png)   the PNG attached to the bug work item and shown
 *                               in an `Evidence` comment (Markdown image), read back
 *   linkEvidence(ID, page)      a Hyperlink relation on the work item (a retest
 *                               republishes to the same URL: one link, never two)
 *
 * Every call is a tool of the Azure DevOps MCP server (`@azure-devops/mcp`), made
 * through an injected `AdoToolCaller` (the shared client, `cli/lib/ado-mcp-client.ts`):
 * there is no REST client, no token and no sign-in code here.
 *
 *   wit_work_item                   action get (relations) and list_comments: the read-backs
 *   wit_work_item_attachment_upload the PNG (base64), returns the attachment URL
 *   wit_work_item_attachment_link   the attachment on the work item
 *   wit_work_item_comment_write     the `Evidence` comment and the TC deep-link comment
 *   wit_work_item_link_write        the remote link (type hyperlink)
 *
 * LIMITS of the MCP, stated rather than worked around: no tool deletes an attachment,
 * so a different earlier thumbnail of the same name is refused (a person removes it);
 * the Description is never edited, so the image lives in the `Evidence` comment.
 *
 * `none` writes nothing and says where the thumbnail and the link live. Every write
 * is read back at its destination (Rule #16) and a mismatch is an error naming what
 * is missing. `--dry-run` runs the same code against an in-memory Azure DevOps that
 * only records the calls.
 */

import type { AdoToolCaller } from '../ado-mcp-client.ts';

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

// ============================================================================
// SHAPES
// ============================================================================

export const TRACKER_KINDS = ['azure-devops', 'none'] as const;
export type TrackerKind = (typeof TRACKER_KINDS)[number];

/** An Azure DevOps work item id: digits only, the same shape as `@atc('<id>')`. */
export const WORK_ITEM_ID = /^\d+$/;

export interface TrackerResult {
  ok: boolean
  /** What was written, skipped and read back, in order, one line each. */
  lines: string[]
  error?: string
  /** attach: the thumbnail is shown in the work item's `Evidence` comment and read back. */
  embedded?: boolean
  /** attach: the image is in a comment, not in the Description (the MCP edits no Description here). Always true when embedded. */
  fellBack?: boolean
  /** Simulated (`--dry-run`): nothing was sent and nothing was read back. */
  dryRun?: boolean
}

export interface AttachOptions {
  /**
   * Kept for the CLI flag. The Azure DevOps MCP has no tool that removes an attachment, so
   * an earlier thumbnail (same name, other bytes) is refused either way and a person removes it.
   */
  replace?: boolean
}

export interface TrackerOptions {
  /** The Azure DevOps project that holds the work items (`AZURE_DEVOPS_PROJECT`). */
  project: string
  /** The caller only records the calls: result lines say so, never claim a read-back, and nothing counts as embedded. */
  dryRun?: boolean
}

export interface LinkOptions {
  /** The Test Case the evidence is for: its deep link `<page>#<id>.<case>` is added to the work item as a comment. */
  caseId?: string
}

export interface EvidenceTracker {
  readonly kind: TrackerKind
  attachThumbnail: (bugId: string, pngPath: string, options?: AttachOptions) => Promise<TrackerResult>
  linkEvidence: (targetId: string, page: { url: string, title?: string }, options?: LinkOptions) => Promise<TrackerResult>
}

interface AdoRelation { rel?: string, url?: string, attributes?: { name?: string, resourceSize?: number | string, comment?: string } }
interface AdoComment { id?: number | string, text?: string }
interface AdoWorkItem { id?: number | string, relations?: AdoRelation[], fields?: Record<string, unknown> }

const PNG_MAGIC = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_MAGIC.every((b, i) => bytes[i] === b);
}

/** The page URL without its fragment: a deep link and the page share one remote link. */
export function evidencePageUrl(url: string): string {
  return url.split('#')[0];
}

/** The TC deep link line the workflow adds to a work item (`workflow.md` §3 step 6). */
export function deepLinkLine(url: string, ticketId: string, caseId: string): string {
  return `Evidence: ${evidencePageUrl(url)}#${ticketId}.${caseId}`;
}

/** The structured comment that shows the thumbnail: the `Evidence` heading and one image. */
export function evidenceCommentText(name: string, attachmentUrl: string): string {
  return `## Evidence\n\n![${name}](${attachmentUrl})`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The work item an MCP `get` returned: a bare item, or one wrapped as `{ workItem }`. Null when it is empty. */
function workItemOf(result: unknown): AdoWorkItem | null {
  if (!isObject(result)) { return null; }
  if (isObject(result.workItem)) { return result.workItem as AdoWorkItem; }
  return Object.keys(result).length === 0 ? null : result as AdoWorkItem;
}

function relationsOf(result: unknown): AdoRelation[] {
  const item = workItemOf(result);
  return Array.isArray(item?.relations) ? item.relations.filter(isObject) as AdoRelation[] : [];
}

/** The comment texts a `list_comments` returned: a bare array or `{ comments: [...] }`. */
function commentTexts(result: unknown): string[] {
  const list = Array.isArray(result) ? result : isObject(result) && Array.isArray(result.comments) ? result.comments : [];
  return (list as AdoComment[]).filter(isObject).map(c => String(c.text ?? ''));
}

function attachmentsNamed(relations: AdoRelation[], name: string): AdoRelation[] {
  return relations.filter(r => r.rel === 'AttachedFile' && r.attributes?.name === name);
}

function sizeOf(relation: AdoRelation): number | null {
  const size = Number(relation.attributes?.resourceSize);
  return relation.attributes?.resourceSize === undefined || Number.isNaN(size) ? null : size;
}

function uploadedUrl(result: unknown): string {
  const url = typeof result === 'string' ? result : isObject(result) ? result.url : undefined;
  if (typeof url !== 'string' || url === '') { throw new Error('the attachment upload returned no URL'); }
  return url;
}

function readPng(pngPath: string): Uint8Array {
  if (!existsSync(pngPath)) { throw new Error(`${pngPath}: no such file (build it with bun run evidence build --pack <bug pack> --thumb <png>)`); }
  const bytes = new Uint8Array(readFileSync(pngPath));
  if (!isPng(bytes)) { throw new Error(`${pngPath}: not a PNG by its bytes`); }
  return bytes;
}

function requireId(id: string): number {
  if (!WORK_ITEM_ID.test(id)) { throw new Error(`${JSON.stringify(id)} is not an Azure DevOps work item id (digits only, e.g. 12345)`); }
  return Number(id);
}

// ============================================================================
// FACTORY
// ============================================================================

export function createEvidenceTracker(kind: TrackerKind, call: AdoToolCaller, options: TrackerOptions): EvidenceTracker {
  if (kind === 'none') { return noneTracker(); }
  const { project } = options;
  const dryRun = options.dryRun === true;
  /** A write line; in a dry run it says nothing was sent. */
  const wrote = (lines: string[], text: string) => lines.push(dryRun ? `(dry run, not sent) ${text}` : text);
  /** A read-back line; a dry run never claims one. */
  const readBack = (lines: string[], text: string) => lines.push(dryRun ? `DRY RUN: read-back not performed (a live run checks that ${text})` : `read-back OK: ${text}`);

  const getItem = async (id: number): Promise<AdoWorkItem> => {
    const item = workItemOf(await call('wit_work_item', { action: 'get', project, id, expand: 'relations' }));
    if (item === null) { throw new Error(`work item ${id} not found in project ${project}`); }
    return item;
  };
  const getRelations = async (id: number): Promise<AdoRelation[]> => relationsOf(await getItem(id));
  const getComments = async (id: number): Promise<string[]> => commentTexts(await call('wit_work_item', { action: 'list_comments', project, id }));
  const addComment = async (id: number, text: string) => call('wit_work_item_comment_write', { action: 'add', project, workItemId: id, format: 'Markdown', text });

  return {
    kind,

    async attachThumbnail(bugId, pngPath) {
      const lines: string[] = [];
      try {
        const bytes = readPng(pngPath);
        const name = basename(pngPath);
        const id = requireId(bugId);

        // 1. what the bug already holds: attachments and comments
        const before = await getRelations(id);
        const named = attachmentsNamed(before, name);
        const earlier = named.filter(r => sizeOf(r) !== null && sizeOf(r) !== bytes.length);
        if (earlier.length > 0) {
          throw new Error(`${bugId}: an earlier thumbnail of this bug is attached (${earlier.map(r => `${r.attributes?.name} ${sizeOf(r)} bytes`).join(', ')}); it may be unredacted, and the Azure DevOps MCP has no tool that removes an attachment: remove it from the work item by hand, then rerun`);
        }

        let url: string;
        const same = named[0];
        if (same?.url !== undefined) {
          url = same.url;
          lines.push(`${bugId}: ${name} is already attached`);
        }
        else {
          // 2. upload, then link it on the work item
          const base64 = Buffer.from(bytes).toString('base64');
          url = uploadedUrl(await call('wit_work_item_attachment_upload', { project, fileName: name, content: base64 }));
          await call('wit_work_item_attachment_link', { project, workItemId: id, attachmentUrl: url, comment: 'Evidence thumbnail' });
          wrote(lines, `${bugId}: attached ${name} (${bytes.length} bytes)`);
        }

        // 3. the Evidence comment that shows it, unless one already does
        if ((await getComments(id)).some(text => text.includes(url))) {
          lines.push(`${bugId}: the thumbnail is already in an "Evidence" comment, nothing written`);
        }
        else {
          await addComment(id, evidenceCommentText(name, url));
          wrote(lines, `${bugId}: thumbnail posted in an "Evidence" comment`);
        }

        // 4. read back at the destination
        const after = await getRelations(id);
        const back = attachmentsNamed(after, name);
        if (back.length === 0) { throw new Error(`read-back: ${bugId} holds no attachment named ${name}`); }
        if (!back.some(r => sizeOf(r) === null || sizeOf(r) === bytes.length)) { throw new Error(`read-back: ${bugId} ${name} is ${back.map(r => sizeOf(r)).join(' / ')} bytes, the file is ${bytes.length}`); }
        if (!(await getComments(id)).some(text => text.includes(url))) { throw new Error(`read-back: no comment on ${bugId} shows ${url}`); }
        readBack(lines, `${bugId} holds ${name} (${bytes.length} bytes) and the image is in its Evidence comment`);
        return { ok: true, lines, embedded: !dryRun, fellBack: true, ...(dryRun ? { dryRun } : {}) };
      }
      catch (err) {
        return { ok: false, lines, error: (err as Error).message, ...(dryRun ? { dryRun } : {}) };
      }
    },

    async linkEvidence(targetId, page, linkOptions = {}) {
      const lines: string[] = [];
      try {
        const id = requireId(targetId);
        const pageUrl = evidencePageUrl(page.url);
        const hyperlinks = (relations: AdoRelation[]) => relations.filter(r => r.rel === 'Hyperlink' && r.url !== undefined && evidencePageUrl(r.url) === pageUrl);

        if (hyperlinks(await getRelations(id)).length > 0) {
          lines.push(`${targetId}: ${pageUrl} is already linked, nothing written`);
        }
        else {
          await call('wit_work_item_link_write', { action: 'link', project, id, type: 'hyperlink', url: page.url });
          wrote(lines, `${targetId}: hyperlink -> ${page.url} (a republish to the same URL adds no second link)`);
        }
        const found = hyperlinks(await getRelations(id));
        if (found.length === 0) { throw new Error(`read-back: ${targetId} has no hyperlink to ${pageUrl}`); }
        readBack(lines, `${targetId} links ${pageUrl}`);

        if (linkOptions.caseId !== undefined) {
          const line = deepLinkLine(page.url, targetId, linkOptions.caseId);
          if ((await getComments(id)).some(text => text.split('\n').includes(line))) {
            lines.push(`${targetId}: a comment already carries ${line}`);
          }
          else {
            await addComment(id, line);
            wrote(lines, `${targetId}: comment ${line}`);
          }
          if (!(await getComments(id)).some(text => text.split('\n').includes(line))) { throw new Error(`read-back: no comment on ${targetId} carries ${line}`); }
          readBack(lines, `${targetId} has a comment with ${line}`);
        }
        return { ok: true, lines, ...(dryRun ? { dryRun } : {}) };
      }
      catch (err) {
        return { ok: false, lines, error: (err as Error).message, ...(dryRun ? { dryRun } : {}) };
      }
    },
  };
}

function noneTracker(): EvidenceTracker {
  return {
    kind: 'none',
    async attachThumbnail(bugId, pngPath) {
      try {
        readPng(pngPath);
      }
      catch (err) {
        return { ok: false, lines: [], error: (err as Error).message };
      }
      return { ok: true, lines: [`no tracker (board.source none): nothing attached to ${bugId}; the thumbnail stays at ${pngPath} and the report links it`], embedded: false };
    },
    async linkEvidence(targetId, page) {
      return { ok: true, lines: [`no tracker (board.source none): nothing linked on ${targetId}; the link lives in the pack's artifact.url and on the board (bun run board evidence-artifact ${targetId} ${page.url} --by worker)`] };
    },
  };
}

// ============================================================================
// DRY RUN: the same code against an in-memory Azure DevOps that records every call
// ============================================================================

export interface DryRunIO { call: AdoToolCaller, calls: string[] }

export interface DryRunSeed {
  /** The bug starts with an earlier thumbnail of this name (other bytes) attached, so the refusal prints. */
  earlier?: { bugKey: string, filename: string }
}

/** Long base64 payloads are printed by size, never inline. */
function printable(args: Record<string, unknown>): string {
  return JSON.stringify(args, (key, value) => (key === 'content' && typeof value === 'string' && value.length > 120 ? `<base64, ${value.length} chars>` : value));
}

/**
 * An empty Azure DevOps: every work item starts with no attachment, no comment, no link. So
 * the dry run prints the calls of a first run; a live run reads first and may skip some.
 * Responses are the shapes the MCP tools return, trimmed to the fields the tracker reads
 * (SYNTHETIC: no live call produced them).
 */
export function dryRunIO(seed: DryRunSeed = {}): DryRunIO {
  const calls: string[] = [];
  interface State { relations: AdoRelation[], comments: AdoComment[] }
  const items = new Map<number, State>();
  const item = (id: number): State => {
    let state = items.get(id);
    if (state === undefined) {
      state = { relations: [], comments: [] };
      items.set(id, state);
    }
    return state;
  };
  if (seed.earlier !== undefined && WORK_ITEM_ID.test(seed.earlier.bugKey)) {
    item(Number(seed.earlier.bugKey)).relations.push({ rel: 'AttachedFile', url: '<earlier attachment url>', attributes: { name: seed.earlier.filename, resourceSize: 0 } });
  }
  const uploads = new Map<string, { fileName: string, size: number }>();

  const call: AdoToolCaller = async (tool, args) => {
    calls.push(`${tool} ${printable(args)}`);
    const id = Number(args.id ?? args.workItemId);
    if (tool === 'wit_work_item' && args.action === 'get') {
      const state = item(id);
      return { id, fields: {}, ...(args.expand === 'relations' ? { relations: state.relations } : {}) };
    }
    if (tool === 'wit_work_item' && args.action === 'list_comments') { return { comments: item(id).comments }; }
    if (tool === 'wit_work_item_attachment_upload') {
      const url = `<attachment url of ${String(args.fileName)}>`;
      uploads.set(url, { fileName: String(args.fileName), size: Buffer.from(String(args.content), 'base64').length });
      return { url };
    }
    if (tool === 'wit_work_item_attachment_link') {
      const upload = uploads.get(String(args.attachmentUrl));
      item(id).relations.push({ rel: 'AttachedFile', url: String(args.attachmentUrl), attributes: { name: upload?.fileName, resourceSize: upload?.size, comment: String(args.comment ?? '') } });
      return { id };
    }
    if (tool === 'wit_work_item_comment_write') {
      item(id).comments.push({ id: item(id).comments.length + 1, text: String(args.text) });
      return { id };
    }
    if (tool === 'wit_work_item_link_write') {
      item(id).relations.push({ rel: 'Hyperlink', url: String(args.url) });
      return { id };
    }
    return {};
  };
  return { call, calls };
}

// ============================================================================
// LIVE
// ============================================================================

export interface LiveTracker { call: AdoToolCaller, project: string, close: () => Promise<void> }

/**
 * Connects to the Azure DevOps MCP server (the shared client starts `scripts/ado-mcp.ts`,
 * which owns the organization and the sign-in). The project is checked BEFORE the first
 * call, so a run never writes half of its steps. Never needs a token.
 */
export async function liveTrackerIO(env: Record<string, string | undefined> = process.env): Promise<LiveTracker> {
  const project = (env.AZURE_DEVOPS_PROJECT ?? '').trim();
  if (project === '') {
    throw new Error('AZURE_DEVOPS_PROJECT is not set: name the Azure DevOps project in .env (see .env.example), then restart the agent session.');
  }
  const { connectAdoMcp } = await import('../ado-mcp-client.ts');
  const session = await connectAdoMcp({ env });
  return { call: session.call, project, close: session.close };
}
