/**
 * @fileoverview The TMS half of the coverage test inventory, read THROUGH THE TRACKER PORT
 * (`cli/lib/tracker/port.ts`): every Test Case of the project, what it covers, whether it is in
 * the regression repository, and the coverage Tech Stories that already exist.
 *
 * No provider is named here: the port's `searchItems` finds the cases, `readItems` reads the
 * items they link to, `listCases` reads the regression plan's membership, and the same
 * `searchItems` finds the anchors by tag. Which tracker answers is the adapter's business, so
 * this file works on Azure DevOps and on Jira without a single `if` on the provider.
 *
 * One source, two layers: a Test Case is a work item, the coverables it covers are the ids it is
 * linked to (`TrackerItem.links`), the ATS is a Test Suite and the regression repository is the
 * `RTP:` plan's membership (or, when the plan cannot be read, the `regression` tags). A linked
 * item is classified by WORK ITEM TYPE, never by link type name, so the same inventory reads
 * both trackers.
 *
 * It reuses no sprint `Source`: a snapshot is sprint tickets, this is the whole repository, and
 * it must work on a project with no `board:` block.
 */

import type { TrackerPort } from '../tracker/port.ts';
import type { Anchor } from './types.ts';

import { TEST_CASE_TYPE } from '../tracker/port.ts';
import { COVERAGE_LABEL, gapIdsIn } from './propose.ts';
import { compareIds } from './types.ts';

/** Work types a Test may cover; a project that names them differently overrides `coverableTypes`. */
export const COVERABLE_WORK_TYPES = ['Story', 'Bug', 'Defect', 'Improvement', 'Task', 'Feature'] as const;

/** Tags that put a Test in the regression repository (`test-documentation` promotion). */
export const REGRESSION_LABELS: ReadonlySet<string> = new Set(['regression', 'regression-candidate']);
/** The long-lived Regression Test Plan's name prefix (`test-documentation` "the RTP handoff"). */
export const RTP_PREFIX = 'RTP:';
/** Tag a Test Case carries when it is deprecated instead of deleted. */
export const DEPRECATED_SLUG = 'deprecated';
/** Test Case states that are not an approved Test yet (a project overrides them). */
export const DEFAULT_DESIGN_STATES: ReadonlySet<string> = new Set(['new', 'design']);

export interface TmsTest {
  key: string
  title: string
  /** Lower-cased tracker state; null when the state could not be read. */
  status: string | null
  labels: string[]
  components: string[]
  coverables: string[]
  /** null = the plan membership could not be read and no regression tag says yes. */
  in_regression: boolean | null
  updated: string | null
}

export interface TmsInventory {
  tests: TmsTest[]
  anchors: Anchor[]
  warnings: string[]
}

export interface TmsReadOptions {
  /** The tracker the inventory reads through; the resolve seam picks the adapter. */
  tracker: TrackerPort
  /** Test Plan other writers treat as the regression repository; null reads tags only. */
  testPlanId?: string | null
  /** The work types a Test may cover; defaults to `COVERABLE_WORK_TYPES`. */
  coverableTypes?: readonly string[]
  /** Test Case states that are not an approved Test yet. */
  designStates?: ReadonlySet<string>
}

const slug = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, '_');

/** The plain text of an HTML/rich-text field, or of a plain string. */
export function htmlText(node: unknown): string {
  if (typeof node === 'string') { return node.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(); }
  if (!node || typeof node !== 'object') { return ''; }
  return '';
}

/** Kept for callers that still import the ADF reader name; ADO's rich text is HTML. */
export const adfText = htmlText;

export async function readTmsInventory(options: TmsReadOptions): Promise<TmsInventory> {
  const { tracker } = options;
  const coverableTypes = new Set(options.coverableTypes ?? COVERABLE_WORK_TYPES);
  // Accepted for API compatibility with the Jira inventory and the `context-coverage` caller, which
  // passes its design set; no adapter models an `in_design` field yet, so it is deliberately unused
  // here instead of pretending to classify states.
  const _designStates = options.designStates ?? DEFAULT_DESIGN_STATES;
  const warnings: string[] = [];

  const issues = await tracker.searchItems({ type: TEST_CASE_TYPE });
  const testIds = new Set(issues.map(issue => issue.id));

  // One extra read classifies every linked work item, so a Test Suite leg and a coverable leg
  // are told apart by work item type instead of by link type name.
  const linkedIds = [...new Set(issues.flatMap(issue => issue.links))].filter(id => !testIds.has(id));
  const linked = new Map((await tracker.readItems(linkedIds)).map(item => [item.id, item]));

  let regression: Set<string> | null = new Set<string>();
  if (options.testPlanId) {
    try { regression = new Set((await tracker.listCases({ planId: options.testPlanId })).map(one => one.id)); }
    catch (err) {
      regression = null;
      warnings.push(`Test Plan ${options.testPlanId} membership not read (${(err as Error).message}): a Test without a regression tag reads as unknown, not outside regression`);
    }
  }

  const tests = issues.map((issue): TmsTest => {
    const coverables = new Set<string>();
    for (const linkedId of issue.links) {
      const target = linked.get(linkedId);
      if (target && coverableTypes.has(target.type)) { coverables.add(linkedId); }
    }
    if (issue.state === '') { warnings.push(`${issue.id}: state not read (no System.State in the response)`); }
    return {
      key: issue.id,
      title: issue.title || issue.id,
      status: issue.state === '' ? null : slug(issue.state),
      labels: [...issue.tags].sort(compareIds),
      components: (issue.areaPath ?? '').split('\\').filter(Boolean).slice(-1),
      coverables: [...coverables].sort(compareIds),
      in_regression: issue.tags.some(tag => REGRESSION_LABELS.has(slug(tag))) || (regression === null ? null : regression.has(issue.id)),
      updated: issue.updatedAt,
    };
  });

  const anchors = (await tracker.searchItems({ tag: COVERAGE_LABEL }))
    .map((anchor): Anchor => ({ key: anchor.id, title: anchor.title || anchor.id, gap_ids: gapIdsIn(htmlText(anchor.description)).sort(compareIds) }));

  return { tests, anchors, warnings };
}

/** Test Case states that are not an approved Test yet: the design set, by state name. */
export function designStatusSlugs(designStates: Iterable<string> = DEFAULT_DESIGN_STATES): Set<string> {
  return new Set([...designStates].map(slug));
}
