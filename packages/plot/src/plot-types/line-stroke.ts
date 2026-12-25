/**
 * A line's corners and ends as its display gives them (ticket 2379):
 * `line-join`, `line-cap` and `line-miter-limit`, for every line the
 * line renderer strokes. The display is already checked and filled with
 * the declared defaults; a layer used outside the Plot gets them here.
 */

import type { Display } from '../declarative/spec.js';
import type { LineStroke } from '../render/webgpu/data-lines.js';

const JOINS: readonly string[] = ['round', 'miter', 'bevel'];
const CAPS: readonly string[] = ['round', 'butt', 'square'];

export function readStroke(display: Display): LineStroke {
  const join = display['line-join'];
  const cap = display['line-cap'];
  const limit = display['line-miter-limit'];
  return {
    join: (typeof join === 'string' && JOINS.includes(join) ? join : 'round') as LineStroke['join'],
    cap: (typeof cap === 'string' && CAPS.includes(cap) ? cap : 'round') as LineStroke['cap'],
    miterLimit: typeof limit === 'number' && Number.isFinite(limit) && limit >= 1 ? limit : 4,
  };
}
