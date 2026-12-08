/**
 * @fileoverview Entry point of the sprint source layer (ADR-0019).
 *
 * `cli/sprint-board`, the Merge Line and the evidence page import from here: load the config,
 * build the source it names, take a snapshot.
 *
 * EVERY TRACKER-BACKED SOURCE READS THROUGH THE PORT. `azure-devops`, `jira-xray` and
 * `jira-native` are handed a `TrackerPort` — the ADO adapter or the Jira adapter of that modality
 * (`cli/lib/tracker/`) — and nothing in this directory names a tool, a JQL clause or a REST path.
 * The board's own options (`accelerate`, `dark`, `mode`, `baud`, `palette`) are the ADO source's,
 * and `none` stays the tickets-file source it always was.
 */

import type { JiraModality } from '../tracker/jira.ts';
import type { TrackerPort } from '../tracker/port.ts';
import type { AdoSourceOptions } from './ado.ts';
import type { BoardConfig } from './config.ts';
import type { NoneSourceOptions } from './none.ts';
import type { Transport } from './transport.ts';
import type { Source } from './types.ts';

import { createJiraTracker } from '../tracker/jira.ts';
import { createAdoSource } from './ado.ts';
import { fieldId } from './jira-common.ts';
import { createJiraNativeSource } from './jira-native.ts';
import { createJiraXraySource } from './jira-xray.ts';
import { createNoneSource } from './none.ts';
import { liveTransport } from './transport.ts';

export type { AdoSession } from '../tracker/azure-devops.ts';
export type { AdoSourceOptions } from './ado.ts';
export * from './config.ts';
export { CatalogStatusError } from './jira-common.ts';
export * from './status-map.ts';
export type { Transport } from './transport.ts';
export * from './types.ts';

export interface CreateSourceOptions extends NoneSourceOptions, AdoSourceOptions {
  /** Jira sources only; defaults to the live transport. */
  transport?: Transport
}

/** The Jira adapter of one modality, over the injected transport (or the live one). */
function jiraTracker(config: BoardConfig, options: CreateSourceOptions, modality: JiraModality): TrackerPort {
  if (options.tracker !== undefined) { return options.tracker; }
  const qaField = fieldId(config, 'qa_assignee');
  return createJiraTracker({
    transport: options.transport ?? liveTransport(),
    config,
    modality,
    extraFields: qaField === null ? [] : [qaField],
  });
}

export function createSource(config: BoardConfig, options: CreateSourceOptions = {}): Source {
  switch (config.source) {
    case 'none': return createNoneSource(config, options);
    case 'azure-devops': return createAdoSource(config, options);
    case 'jira-native': return createJiraNativeSource(config, jiraTracker(config, options, 'jira-native'));
    case 'jira-xray': return createJiraXraySource(config, jiraTracker(config, options, 'jira-xray'));
  }
}
