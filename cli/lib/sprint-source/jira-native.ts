/**
 * @fileoverview The `jira-native` source: Jira without Xray, over the tracker port.
 *
 * A test case is an issue of the catalogued test work type (`test_case` in
 * `.agents/jira-workflows.json`) reached through the coverage cascade (`jira-common.ts`), and its
 * outcome is the `test_status` field, which the adapter reads and resolves to its catalogued
 * option slug (`passed` / `failed` / `n_r` / `blocked` or whatever options the project added), so
 * the raw status the board maps is the slug an empty field never has: a test nobody ran answers
 * no status at all, which is NOT RUN.
 *
 * There is no Test Plan membership to read in this modality — a plain Jira Plan holds its tests
 * as links, which is the cascade's direct rung — so `plans: false` tells `createJiraSource` not to
 * walk that rung.
 */

import type { TrackerPort } from '../tracker/port.ts';
import type { BoardConfig } from './config.ts';
import type { Source } from './types.ts';

import { createJiraSource } from './jira-common.ts';

export function createJiraNativeSource(config: BoardConfig, tracker: TrackerPort): Source {
  return createJiraSource({ kind: 'jira-native', config, tracker, plans: false });
}
