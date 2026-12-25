/**
 * Where on a drawing a pick hit lies (D59 P1, ticket 2313): what each
 * layer's `locate` answers, from what it last drew. The geometry is
 * math's (`nearestOnLines`, `nearestPoint`), a field's value the
 * evaluator's (`fieldValue`); nothing here evaluates.
 */

import {
  nearestOnLines,
  nearestPoint,
  type DrawingOutput,
  type LocateSamples,
} from '@versiera/core/evaluator';
import type { CellStage } from '../declarative/layer.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';

/** The nearest point on the member's polylines, and its parameter where they have one. */
export function locateOnLines(samples: LocateSamples, q: PickQuery): PickDetail | null {
  const found = nearestOnLines(samples, q.at[0], q.at[1], q.scale, q.member);
  if (!found) return null;
  return {
    point: found.point,
    ...(found.parameter !== undefined ? { parameter: found.parameter } : {}),
  };
}

/** The member's own point, of a set of points. */
export function locatePoint(samples: LocateSamples, q: PickQuery): PickDetail | null {
  const found = nearestPoint(samples, q.at[0], q.at[1], q.scale, q.member);
  return found ? { point: found.point } : null;
}

/** A text's or a TeX label's own point: its anchor, its first position. */
export function locateAnchor(out: DrawingOutput, q: PickQuery): PickDetail | null {
  const k = out.members ? out.members.indexOf(q.member) : q.member;
  if (k < 0 || k >= out.count) return null;
  const i = out.starts[k];
  const x = out.values[i];
  const y = out.values[i + 1];
  return Number.isFinite(x) && Number.isFinite(y) ? { point: [x, y] } : null;
}

/** A field's value at the position: a number, or `[re, im]` with its modulus and argument. */
export function locateField(source: CellStage, q: PickQuery): PickDetail | null {
  const stage = source.stage;
  if (stage.kind !== 'gpu-field') return null;
  const v = source.evaluator.fieldValue(stage.cellId, q.at[0], q.at[1]);
  if (!v) return null;
  const point: [number, number] = [q.at[0], q.at[1]];
  if (stage.valueType === 'real') return { point, value: v[0] };
  return {
    point,
    value: [v[0], v[1]],
    modulus: Math.hypot(v[0], v[1]),
    argument: Math.atan2(v[1], v[0]),
  };
}

/** Whether the samples are of more than one member (`Layer.isCollection`, ticket 2315). */
export function severalMembers(members: ArrayLike<number> | undefined): boolean {
  if (!members) return false;
  for (let i = 1; i < members.length; i++) if (members[i] !== members[0]) return true;
  return false;
}
