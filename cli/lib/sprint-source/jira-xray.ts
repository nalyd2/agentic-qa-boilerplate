/**
 * @fileoverview The `jira-xray` source: Jira with Xray Cloud, over the tracker port.
 *
 * A test case is a Test issue reached through the coverage cascade (`jira-common.ts`; here the
 * Test Plan rung reads Xray membership too, so `plans: true`). Its outcome is its run in the
 * ticket's OWN Test Executions (the ATR and any re-test execution linked to the ticket by the
 * coverage edge), never a run from an unrelated execution such as a regression or an old sprint.
 * When the test ran in several of them, the run of the most recently CREATED execution wins, even
 * when that run has not started: a re-planned TODO is newer than the PASSED it replaces, and
 * reading the old PASSED would be false coverage. That whole rule lives in the adapter
 * (`cli/lib/tracker/jira.ts`, `outcomesOf`), which is the one reader of Xray's GraphQL; a ticket
 * with no linked execution, or a test with no run in one, answers no status — NOT RUN.
 */

import type { TrackerPort } from '../tracker/port.ts';
import type { BoardConfig } from './config.ts';
import type { Source } from './types.ts';

import { createJiraSource } from './jira-common.ts';

export function createJiraXraySource(config: BoardConfig, tracker: TrackerPort): Source {
  return createJiraSource({ kind: 'jira-xray', config, tracker, plans: true });
}
