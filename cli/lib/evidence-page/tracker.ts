/**
 * @fileoverview The tracker side of the evidence page: put a bug's ONE thumbnail into the
 * configured tracker and link a published page from a work item (ADR-0021, its tracker
 * amendment; the `evidence-artifact` skill, `references/workflow.md` §3-§4).
 *
 *   attachThumbnail(BUG, png)   the PNG attached to the bug's work item and shown
 *                               in an `Evidence` comment (Markdown image), read back
 *   linkEvidence(ID, page)      a URL reference on the work item (a retest
 *                               republishes to the same URL: one link, never two)
 *
 * EVERY call is a member of the tracker port (`cli/lib/tracker/port.ts`), so no provider is
 * named in this file: `attach` uploads the file and links it on the item, `comment` writes the
 * `Evidence` comment, `trail.reference` writes the page's URL and `trail.read` is the read-back
 * (the files, the comments and the references the item carries). The adapter behind the port
 * owns the tool call, the request and the credentials; `board.source` — never this file —
 * decides which tracker answers.
 *
 * LIMITS of the port, stated rather than worked around: no adapter removes an attachment, so a
 * different earlier thumbnail of the same name is refused (a person removes it); nothing here
 * edits the item's description, so the image lives in the `Evidence` comment.
 *
 * `none` writes nothing and says where the thumbnail and the link live. Every write is read
 * back at its destination (Rule #16) and a mismatch is an error naming what is missing.
 * `--dry-run` runs the same code against an in-memory tracker that only records the operations.
 */

import type { SourceKind } from '../sprint-source/types.ts';
import type { ItemTrail, TrackerPort } from '../tracker/port.ts';

import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { SOURCE_KINDS } from '../sprint-source/types.ts';
import { TrackerError } from '../tracker/port.ts';

// ============================================================================
// SHAPES
// ============================================================================

/** Every tracker the configuration can select; `none` writes nothing. */
export const TRACKER_KINDS = SOURCE_KINDS;
export type TrackerKind = SourceKind;

export interface TrackerResult {
  ok: boolean
  /** What was written, skipped and read back, in order, one line each. */
  lines: string[]
  error?: string
  /** attach: the thumbnail is shown in the work item's `Evidence` comment and read back. */
  embedded?: boolean
  /** attach: the image is in a comment, not in the item's description (this path edits none). Always true when embedded. */
  fellBack?: boolean
  /** Simulated (`--dry-run`): nothing was sent and nothing was read back. */
  dryRun?: boolean
}

export interface AttachOptions {
  /**
   * Kept for the CLI flag. No adapter removes an attachment, so an earlier thumbnail (same
   * name, other bytes) is refused either way and a person removes it.
   */
  replace?: boolean
}

export interface TrackerOptions {
  /** The port only records the operations: result lines say so, never claim a read-back, and nothing counts as embedded. */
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

const PNG_MAGIC = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_MAGIC.every((b, i) => bytes[i] === b);
}

/** The page URL without its fragment: a deep link and the page share one remote reference. */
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

function readPng(pngPath: string): Uint8Array {
  if (!existsSync(pngPath)) { throw new Error(`${pngPath}: no such file (build it with bun run evidence build --pack <bug pack> --thumb <png>)`); }
  const bytes = new Uint8Array(readFileSync(pngPath));
  if (!isPng(bytes)) { throw new Error(`${pngPath}: not a PNG by its bytes`); }
  return bytes;
}

/** The files a read-back sees under one name: what the earlier-thumbnail rule and the proof read. */
function filesNamed(trail: ItemTrail, name: string): ItemTrail['attachments'] {
  return trail.attachments.filter(file => file.name === name);
}

// ============================================================================
// FACTORY
// ============================================================================

/**
 * The evidence tracker over the port the configured source resolved to.
 *
 * The port's trail is what a read-back needs, so a port that does not carry one is refused here,
 * once, instead of writing half its steps and claiming them: `TrackerPort.trail` is a
 * capability, and this is the consumer that requires it. The `kind` it reports is the adapter's
 * own name — the source it serves — so a caller prints the tracker it actually ran on.
 */
export function createEvidenceTracker(port: TrackerPort, options: TrackerOptions = {}): EvidenceTracker {
  const trail = port.trail;
  if (trail === undefined) {
    throw new TrackerError('unavailable', `${port.name} cannot report what a work item carries (its files, its comments and its references): the evidence page reads every write back, so this tracker cannot publish it.`);
  }
  const dryRun = options.dryRun === true;
  /** A write line; in a dry run it says nothing was sent. */
  const wrote = (lines: string[], text: string) => lines.push(dryRun ? `(dry run, not sent) ${text}` : text);
  /** A read-back line; a dry run never claims one. */
  const readBack = (lines: string[], text: string) => lines.push(dryRun ? `DRY RUN: read-back not performed (a live run checks that ${text})` : `read-back OK: ${text}`);

  return {
    kind: port.name as TrackerKind,

    async attachThumbnail(bugId, pngPath) {
      const lines: string[] = [];
      try {
        const bytes = readPng(pngPath);
        const name = basename(pngPath);

        // 1. what the bug already holds: attachments and comments
        const before = await trail.read(bugId);
        const named = filesNamed(before, name);
        const earlier = named.filter(file => file.size !== null && file.size !== bytes.length);
        if (earlier.length > 0) {
          throw new Error(`${bugId}: an earlier thumbnail of this bug is attached (${earlier.map(file => `${file.name} ${file.size} bytes`).join(', ')}); it may be unredacted, and a tracker has no tool that removes an attachment: remove it from the work item by hand, then rerun`);
        }

        let url: string;
        const same = named[0];
        if (same !== undefined) {
          url = same.url;
          lines.push(`${bugId}: ${name} is already attached`);
        }
        else {
          // 2. upload the bytes and attach them to the work item, in one port call
          url = await port.attach(bugId, { name, bytes });
          wrote(lines, `${bugId}: attached ${name} (${bytes.length} bytes)`);
        }

        // 3. the Evidence comment that shows it, unless one already does
        if (before.comments.some(text => text.includes(url))) {
          lines.push(`${bugId}: the thumbnail is already in an "Evidence" comment, nothing written`);
        }
        else {
          await port.comment(bugId, evidenceCommentText(name, url));
          wrote(lines, `${bugId}: thumbnail posted in an "Evidence" comment`);
        }

        // 4. read back at the destination
        const after = await trail.read(bugId);
        const back = filesNamed(after, name);
        if (back.length === 0) { throw new Error(`read-back: ${bugId} holds no attachment named ${name}`); }
        if (!back.some(file => file.size === null || file.size === bytes.length)) { throw new Error(`read-back: ${bugId} ${name} is ${back.map(file => file.size).join(' / ')} bytes, the file is ${bytes.length}`); }
        if (!after.comments.some(text => text.includes(url))) { throw new Error(`read-back: no comment on ${bugId} shows ${url}`); }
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
        const pageUrl = evidencePageUrl(page.url);
        const mine = (urls: string[]) => urls.filter(url => evidencePageUrl(url) === pageUrl);

        // 1. what the item already references, and what it already says
        const before = await trail.read(targetId);
        if (mine(before.references).length > 0) {
          lines.push(`${targetId}: ${pageUrl} is already linked, nothing written`);
        }
        else {
          await trail.reference(targetId, { url: page.url, ...(page.title === undefined ? {} : { title: page.title }) });
          wrote(lines, `${targetId}: reference -> ${page.url} (a republish to the same URL adds no second link)`);
        }
        if (mine((await trail.read(targetId)).references).length === 0) { throw new Error(`read-back: ${targetId} has no hyperlink to ${pageUrl}`); }
        readBack(lines, `${targetId} links ${pageUrl}`);

        if (linkOptions.caseId !== undefined) {
          const line = deepLinkLine(page.url, targetId, linkOptions.caseId);
          if (before.comments.some(text => text.split('\n').includes(line))) {
            lines.push(`${targetId}: a comment already carries ${line}`);
          }
          else {
            await port.comment(targetId, line);
            wrote(lines, `${targetId}: comment ${line}`);
          }
          if (!(await trail.read(targetId)).comments.some(text => text.split('\n').includes(line))) { throw new Error(`read-back: no comment on ${targetId} carries ${line}`); }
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

/** A tracker that writes nothing: `board.source none`, and every line says where the file and the link live. */
export function noneEvidenceTracker(): EvidenceTracker {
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
// DRY RUN: the same code against an in-memory tracker that records every operation
// ============================================================================

export interface DryRunIO { port: TrackerPort, calls: string[] }

export interface DryRunSeed {
  /** The bug starts with an earlier thumbnail of this name (other bytes) attached, so the refusal prints. */
  earlier?: { bugKey: string, filename: string }
}

interface DryRunItem {
  attachments: Array<{ name: string, url: string, size: number | null }>
  comments: string[]
  references: string[]
}

/**
 * An empty tracker of the selected source: every item starts with no attachment, no comment and
 * no reference, so the dry run prints the operations of a first run — a live run reads first and
 * may skip some. The record answers with the same state a real tracker would, so the code path
 * is the one a live run takes, and every operation is printed as one line.
 */
export function dryRunPort(source: TrackerKind, seed: DryRunSeed = {}): DryRunIO {
  const calls: string[] = [];
  const items = new Map<string, DryRunItem>();
  const item = (id: string): DryRunItem => {
    let state = items.get(id);
    if (state === undefined) {
      state = { attachments: [], comments: [], references: [] };
      items.set(id, state);
    }
    return state;
  };
  if (seed.earlier !== undefined) {
    item(seed.earlier.bugKey).attachments.push({ name: seed.earlier.filename, url: '<earlier attachment url>', size: 0 });
  }
  const record = (operation: string, args: Record<string, unknown>): void => {
    calls.push(`${operation} ${JSON.stringify(args)}`);
  };
  /** A dry run contacts no tracker, so an operation this path never performs refuses instead of answering an empty value. */
  const notRun = (operation: string) => async (): Promise<never> => {
    throw new TrackerError('refused', `a dry run contacts no tracker: ${operation} was not performed and cannot answer`);
  };

  const port: TrackerPort = {
    name: source,

    health: async () => ({ ok: true, project: '', detail: 'a dry run contacts no tracker, so nothing was checked' }),
    readItems: notRun('readItems'),
    queryItems: notRun('queryItems'),
    searchItems: notRun('searchItems'),
    statesOf: notRun('statesOf'),
    listCases: notRun('listCases'),
    readCase: notRun('readCase'),
    createCase: notRun('createCase'),
    updateCaseSteps: notRun('updateCaseSteps'),
    link: notRun('link'),
    writeState: notRun('writeState'),

    async attach(id, file) {
      const url = `<attachment url of ${file.name}>`;
      item(id).attachments.push({ name: file.name, url, size: file.bytes.length });
      record('attach', { id, fileName: file.name, bytes: file.bytes.length });
      return url;
    },

    async comment(id, body) {
      item(id).comments.push(body);
      record('comment', { id, text: body });
    },

    trail: {
      async read(id): Promise<ItemTrail> {
        record('trail', { id });
        const state = item(id);
        return { attachments: [...state.attachments], comments: [...state.comments], references: [...state.references] };
      },
      async reference(id, reference): Promise<void> {
        item(id).references.push(reference.url);
        record('reference', { id, url: reference.url });
      },
    },
  };

  return {
    port,
    calls,
  };
}
