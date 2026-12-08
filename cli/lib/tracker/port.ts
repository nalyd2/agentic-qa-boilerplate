/**
 * @fileoverview The tracker port: the ONE seam every consumer of a tracker depends on
 * (the `tracker-port` feature, decision "abstraction with adapters").
 *
 * Two narrow interfaces, never one leaky one: `TrackerPort` reads and writes work items and
 * Test Cases, `ResultsPort` records one execution. Jira/Xray, Jira-native and Azure DevOps
 * each implement them behind `resolveTracker` (`./index.ts`), so the sprint board, the
 * coverage inventory, the evidence page and the result write-back never switch on the
 * provider name.
 *
 * This file holds no I/O and imports nothing: normalized types plus the error every adapter
 * refuses with. The vocabulary of `ResultOutcome` is the board's (`sprint-source/types.ts`
 * `TEST_STATUSES`, ADR-0019), so a case counted by the board and a case counted by a result
 * write-back are the same five values.
 */

/** A work item as the port sees it, whatever the tracker calls it. */
export interface TrackerItem {
  /** The tracker's own id as a string: digits on Azure DevOps, `PROJ-123` on Jira. */
  id: string
  /** The tracker's own type name (`User Story`, `Bug`, `Test Case`; `Story` on Jira). */
  type: string
  title: string
  /** The state as the tracker shows it (`Active`, `Closed`); empty when the tracker reported none. */
  state: string
  tags: string[]
  areaPath: string | null
  /** The tracker's rich-text description as stored; `null` when it is empty. */
  description: string | null
  /** ISO timestamp of the last change; `null` when the tracker reported none. */
  updatedAt: string | null
  /**
   * The ids this item is linked to, whatever the link TYPE is (`tests`, `related`, a parent
   * edge, an attachment-free work item relation). A consumer that classifies them later — the
   * coverage inventory does it by work item type — must not care which tracker they came from,
   * so no link name reaches this field.
   */
  links: string[]
}

/**
 * What to search for, in the port's own words: a semantic criterion set, NEVER a query string.
 * Each adapter assembles its own WIQL or JQL from it, so a consumer never learns a query syntax.
 *
 * `type` is a work item type as the tracker spells it, plus the one canonical name the port
 * owns: `TEST_CASE_TYPE` (`Test Case`) names the Test Case type on every tracker — a Jira
 * project calls it `Test` and resolves the canonical name through its own catalog. `tag` is a
 * label (`labels` on Jira, `System.Tags` on Azure DevOps). `iteration` is the iteration path on
 * Azure DevOps and the sprint name on Jira (the only iteration a Jira issue holds). `text` is a
 * full-text-ish match: the title on Azure DevOps, Jira's own `text` search. `limit` is the most
 * rows the caller will take — a caller that sets it accepts a partial answer; without it the
 * adapter refuses rather than truncating at its own ceiling.
 */
export interface SearchCriteria {
  type?: string
  tag?: string
  iteration?: string
  text?: string
  limit?: number
}

/** The port's canonical name for the Test Case type; every adapter resolves it to its own. */
export const TEST_CASE_TYPE = 'Test Case';

/**
 * A Test Case, plus the two fields only a TMS has.
 *
 * `steps` is the port's own plain form, one `N. action|expected` line per step: the same
 * string `createCase` and `updateCaseSteps` take, so a read never hands back a
 * process-template payload a caller has to parse. It is `null` when the case has none and
 * when the read was a suite listing, which carries membership and not the body.
 */
export interface TrackerCase extends TrackerItem {
  steps: string | null
  testPlanId: string | null
}

/** What `createCase` writes: a title is required, every other field is the caller's to set. */
export interface CaseInput {
  title: string
  steps?: string
  priority?: number
  areaPath?: string
  iterationPath?: string
}

/** The five edges a QA workflow writes (`agentic-qa-core/references/traceability-linking.md` §2). */
export type LinkKind = 'tests' | 'tested-by' | 'related' | 'child' | 'parent';

/** One execution's verdict, in the vocabulary the board folds on (ADR-0019). */
export type ResultOutcome = 'PASSED' | 'FAILED' | 'NOT RUN' | 'BLOCKED' | 'DEFERRED';

/** One execution, as the results side records it. */
export interface ResultDetail {
  /** The Test Case (or Test) the result belongs to. */
  caseId: string
  outcome: ResultOutcome
  /** Identifies the run; it is what makes the write idempotent, so it is never optional. */
  runId: string
  executedAt: string
  durationMs: number | null
  /** The test that ran (`spec.ts:12 › title`), rendered in the comment's `Test` row; `null` = not stated. */
  reference: string | null
  /** The failure message; the comment builder trims it. `null` = none. */
  error: string | null
}

/** Why a method refused: a consumer tells the four cases apart by `code`, never by its message. */
export type TrackerErrorCode = 'unconfigured' | 'not-found' | 'refused' | 'unavailable';

/**
 * Every refusal leaves a port through this class.
 *
 * `unconfigured` — the tracker, its project or its plan is not set; the caller skips and says
 * so. `not-found` — the id names nothing in the tracker. `refused` — the request is not
 * something this tracker does (an id of the wrong shape, a result recorded on something that
 * is not a Test Case, an empty query): the caller has a bug, and the message names the value.
 * `unavailable` — the tracker answered with an error; retrying or signing in may help.
 */
export class TrackerError extends Error {
  constructor(readonly code: TrackerErrorCode, message: string) {
    super(message);
    this.name = 'TrackerError';
  }
}

export interface TrackerPort {
  /** The source this adapter implements (`azure-devops`, `jira-xray`, `jira-native`), for logs. */
  readonly name: string
  /** One read that proves the tracker answers and the configured project exists. */
  health: () => Promise<{ ok: boolean, project: string, detail: string }>
  readItems: (ids: string[]) => Promise<TrackerItem[]>
  queryItems: (query: string, fields?: string[]) => Promise<TrackerItem[]>
  /** The items that match every criterion given; an empty search is refused, never widened. */
  searchItems: (criteria: SearchCriteria) => Promise<TrackerItem[]>
  /** The states a work item type can hold, for a board bucket map or a transition. */
  statesOf: (type: string) => Promise<string[]>
  listCases: (ref: { planId?: string, suiteId?: string }) => Promise<TrackerCase[]>
  /** `null` when the id names no work item at all. */
  readCase: (id: string) => Promise<TrackerCase | null>
  createCase: (input: CaseInput) => Promise<TrackerCase>
  updateCaseSteps: (id: string, steps: string) => Promise<void>
  comment: (id: string, body: string) => Promise<void>
  /** Returns the tracker's URL for the uploaded file. */
  attach: (id: string, file: { name: string, bytes: Uint8Array }) => Promise<string>
  link: (from: string, to: string, kind: LinkKind) => Promise<void>
  writeState: (id: string, state: string) => Promise<void>
}

/**
 * The results side: an Azure DevOps structured comment on the Test Case, an Xray import or
 * test execution on Jira. A run already recorded is skipped, never written twice.
 */
export interface ResultsPort {
  recordResult: (detail: ResultDetail) => Promise<{ written: boolean, skipped: boolean, reason: string | null }>
}
