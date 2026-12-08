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

/**
 * The edge an item carries, as the port's own vocabulary: the five a QA workflow writes
 * (`agentic-qa-core/references/traceability-linking.md` §2), never the tracker's relation name.
 *
 * `tests` / `tested-by` is the coverage edge (the subject tests, or is tested by, the target);
 * `related`, `child` and `parent` are the rest of the graph. An adapter maps every relation type
 * it knows onto one of them, so a consumer classifies an edge by `kind` and by the TARGET's work
 * item type — never by a provider's link name.
 */
export interface TrackerEdge {
  /** The id of the other side, in the tracker's own shape. */
  id: string
  kind: LinkKind
}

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
  /** ISO timestamp of the creation; `null` when the tracker reported none. */
  createdAt?: string | null
  /**
   * The tracker's priority, as the tracker shows it (`1` on Azure DevOps, `High` on Jira): a
   * board displays it, never computes with it. `null` when the item holds none; absent only on
   * an adapter that does not read it.
   */
  priority?: string | null
  /**
   * The iteration the item sits in, as the tracker names it: the iteration path on Azure DevOps
   * (`Acme Store\\Sprint 7`), the sprint name on Jira (`Sprint 7`). Absent on an adapter that
   * reads none.
   */
  iteration?: string | null
  /** The display name of the person the tracker assigns it to; `null` = unassigned. */
  assignedTo?: string | null
  /**
   * The tracker's component when it has one (the first component on Jira): the classification a
   * board shows as its module. `null` on Azure DevOps, whose leaf area path answers the same
   * question and is read from `areaPath` instead.
   */
  component?: string | null
  /**
   * The ids this item is linked to, whatever the link TYPE is (`tests`, `related`, a parent
   * edge, an attachment-free work item relation). Every edge id is here; `edges` adds the kind.
   * A consumer that classifies them later — the coverage inventory does it by work item type —
   * must not care which tracker they came from, so no link name reaches this field.
   */
  links: string[]
  /**
   * The typed twin of `links`: the same ids, in the same order, each with the port's kind. Only
   * the edges the adapter can name a kind for appear here (a hyperlink or an attachment names no
   * work item); a consumer that has to tell a coverage edge from a related one reads this.
   *
   * Absent on an adapter that reads no kinds, and a consumer that needs to classify an edge must
   * refuse by name rather than count zero.
   */
  edges?: TrackerEdge[]
  /**
   * The extra fields the adapter was CONFIGURED to read (`extraFields`), by the exact name it was
   * asked with (an Azure DevOps field reference, a Jira custom field id). A key the tracker
   * reported nothing for is absent. The board's QA-owner field is the one reader today.
   */
  extra?: Record<string, string>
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
  /**
   * The coverable the suite this case was listed through is built on, in the port's own words
   * (`requirement`): a membership read names it, a `readCase` does not. `null` when the tracker
   * links no coverable to the suite (Jira holds none) or when the case came from a plain read.
   */
  requirement?: string | null
}

/**
 * What a tracker recorded about one Test Case's last execution.
 *
 * `status` is the tracker's own raw value (`PASSED`, `TODO`, `passed`), never a bucket: folding it
 * is the consumer's status map. `at` is the ISO instant the result was recorded (a comment, a run),
 * `null` when the tracker records none — a board then falls back to the item's own change date.
 */
export interface TrackerOutcome {
  status: string | null
  at: string | null
}

/**
 * Where the results of a read must have been recorded.
 *
 * `within` names the containers that scope the answer (a ticket's Test Executions on Jira, where the
 * same Test can pass in one execution and be re-planned in another). A tracker whose results are
 * not container-scoped — an Azure DevOps result is a comment on the Test Case itself — records them
 * all, and this option names nothing it has to narrow.
 */
export interface OutcomeScope {
  within?: readonly string[]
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

/**
 * A file attached to a work item: what a read-back can name and prove.
 *
 * `size` is the bytes the tracker itself reports (`null` when it reports none), which is how an
 * earlier thumbnail of the same name — and possibly unredacted — is told from the one a run wrote.
 */
export interface TrackerAttachment {
  /** The file name the tracker stored; the name an earlier thumbnail is recognized by. */
  name: string
  /** The tracker's own URL for the file; it is what a comment shows. */
  url: string
  size: number | null
}

/**
 * What a work item carries besides its own fields, in the port's own vocabulary.
 *
 * The evidence page leaves three things on an item — a file, a comment that shows it, and a URL
 * reference — and proves each one by reading it back (Rule #16). No provider name reaches a
 * field: an attachment is a name, a URL and a size; a comment is its plain text; a reference is
 * the URL it points at, whatever the tracker calls that thing.
 */
export interface ItemTrail {
  /** The files attached to the item, oldest first. */
  attachments: TrackerAttachment[]
  /** The item's comments as the plain text they were written with, oldest first. */
  comments: string[]
  /** The URLs the item references (a published page), oldest first. */
  references: string[]
}

/**
 * The trail capability: read what an item carries, and reference a URL from it.
 *
 * It is a capability, not the port's core: reading items, cases and results needs none of it, and
 * a port that cannot answer it must not pretend a file landed. That is why `TrackerPort.trail`
 * is optional — and why the evidence publisher refuses by name instead of writing half its
 * steps against a tracker that has no trail.
 */
export interface TrailPort {
  /** The files, comments and references one item carries; `not-found` when the id names nothing. */
  read: (id: string) => Promise<ItemTrail>
  /** References a URL from the item (a published page); `read` gives it back. */
  reference: (id: string, reference: { url: string, title?: string }) => Promise<void>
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
  /**
   * The last result recorded for each Test Case given, keyed by the id asked for; a case with no
   * result at all is present with `{ status: null, at: null }`. `scope` narrows it to the
   * executions that belong to one ticket on the trackers that record per execution.
   *
   * It is a CAPABILITY, like `trail`: both shipped adapters answer it (the contract suite proves
   * it), and a consumer that needs an outcome — the sprint board's test column — must refuse by
   * name on a port that does not, never read it as "nothing ran".
   */
  outcomesOf?: (tests: readonly string[], scope?: OutcomeScope) => Promise<Record<string, TrackerOutcome>>
  /** `null` when the id names no work item at all. */
  readCase: (id: string) => Promise<TrackerCase | null>
  createCase: (input: CaseInput) => Promise<TrackerCase>
  updateCaseSteps: (id: string, steps: string) => Promise<void>
  comment: (id: string, body: string) => Promise<void>
  /** Uploads the file and attaches it to the item; returns the tracker's URL for it. */
  attach: (id: string, file: { name: string, bytes: Uint8Array }) => Promise<string>
  link: (from: string, to: string, kind: LinkKind) => Promise<void>
  writeState: (id: string, state: string) => Promise<void>
  /** What the item carries: its files, its comments and the URLs it references (`TrailPort`). */
  trail?: TrailPort
}

/**
 * The results side: an Azure DevOps structured comment on the Test Case, an Xray import or
 * test execution on Jira. A run already recorded is skipped, never written twice.
 */
export interface ResultsPort {
  recordResult: (detail: ResultDetail) => Promise<{ written: boolean, skipped: boolean, reason: string | null }>
}
