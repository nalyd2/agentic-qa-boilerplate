/**
 * @fileoverview Entry point of the sprint source layer (ADR-0019).
 *
 * `cli/sprint-board`, the Merge Line and the evidence page import from here:
 * load the config, build the source it names, take a snapshot.
 */

import type { AdoSourceOptions } from './ado.ts';
import type { BoardConfig } from './config.ts';
import type { NoneSourceOptions } from './none.ts';
import type { Source } from './types.ts';

import { createAdoSource } from './ado.ts';
import { createNoneSource } from './none.ts';

export type { AdoSession, AdoSourceOptions } from './ado.ts';
export * from './config.ts';
export { TicketsFileError } from './none.ts';
export * from './status-map.ts';
export * from './types.ts';

export interface CreateSourceOptions extends NoneSourceOptions, AdoSourceOptions {}

export function createSource(config: BoardConfig, options: CreateSourceOptions = {}): Source {
  switch (config.source) {
    case 'none': return createNoneSource(config, options);
    case 'azure-devops': return createAdoSource(config, options);
  }
}
