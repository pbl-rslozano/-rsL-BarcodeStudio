/**
 * Node-side raw encoder function (main process / tests).
 * Wraps bwip-js so the shared geometry code stays environment-independent.
 */
import type { RawFn, RawEntry } from '../shared/geometry';

// bwip-js v4 node entry (CommonJS).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const bwipjs = require('bwip-js/node');

export const rawFnNode: RawFn = (bcid: string, text: string, opts?: Record<string, unknown>): RawEntry[] =>
  bwipjs.raw(bcid, text, opts ?? {}) as RawEntry[];
