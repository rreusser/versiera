/**
 * Points and drawings written one by one (`cpu-points`, `cpu-drawings`):
 * nothing is sampled, and nothing kept; their numbers are read from the
 * slots.
 */

import type { PointPlan } from '../analysis/plan.js';
import type { HoleTexts } from '../analysis/ir.js';
import { BrokenVertices, endRings } from './broken-vertices.js';
import type { PlaneKernel } from './kernels.js';
import { endLine, pushLine } from './line-vertices.js';
import type { DrawingOutput, SetOutput } from './outputs.js';
import type { SlotValues } from './slot-values.js';
import type { StageOf } from './stage-runner.js';

/**
 * Where a point is now. A real coordinate that is complex-typed is drawn
 * where it is real, and is `NaN` elsewhere (ticket 0213); a complex value
 * is its real and imaginary parts (D52 §3).
 */
const positionOf = (p: PointPlan, slots: SlotValues): readonly [number, number] =>
  'complex' in p ? slots.readComplex(p.complex) : [slots.readReal(p.x), slots.readReal(p.y)];

/** The least and the greatest of `values`, however many: a call takes only so many arguments. */
function ends(values: readonly number[]): [number, number] {
  let least = Infinity;
  let most = -Infinity;
  for (const v of values) {
    if (v < least) least = v;
    if (v > most) most = v;
  }
  return [least, most];
}

/**
 * A point or a finite point set (ticket 0077): each coordinate a constant
 * or a slot. A non-finite point is left out, and the next one starts a new polyline.
 */
export function readPoints(
  stage: StageOf<'cpu-points'>,
  slots: SlotValues,
  /** The cell's `display.omit` at a point (ticket 0487): not 0 leaves it out. */
  omit?: PlaneKernel
): SetOutput {
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  let gap = false;
  const members: number[] = [];
  stage.points.forEach((p, member) => {
    const [x, y] = positionOf(p, slots);
    if (!(Number.isFinite(x) && Number.isFinite(y)) || (omit && omit(x, y, slots.values) !== 0)) {
      gap = true;
      return;
    }
    if (gap && xs.length > 0) breakBefore.push(xs.length);
    gap = false;
    xs.push(x);
    ys.push(y);
    members.push(member);
  });
  let extent: SetOutput['extent'] = null;
  if (xs.length > 0) {
    extent = { x: ends(xs), y: ends(ys) };
  }
  return {
    cellId: stage.cellId,
    kind: 'points',
    xs: new Float64Array(xs),
    ys: new Float64Array(ys),
    breakBefore,
    extent,
    evals: stage.points.length,
    members: Uint32Array.from(members),
  };
}

/**
 * A drawing or a finite set of drawings (ticket 0465): each argument a
 * constant or a slot, read as `readPoints` reads coordinates.
 */
export function readDrawings(stage: StageOf<'cpu-drawings'>, slots: SlotValues): DrawingOutput {
  const polygon = stage.drawing === 'polygon';
  const values: number[] = [];
  const starts: number[] = [0];
  const contents: string[] = [];
  const templates: (readonly string[] | null)[] = [];
  const texts: (HoleTexts | null)[] = [];
  const members: number[] = [];
  const broken = new BrokenVertices();
  for (const [member, item] of stage.items.entries()) {
    const numbers: number[] = [];
    for (const p of item.positions) {
      numbers.push(...positionOf(p, slots));
    }
    if (stage.drawing === 'line') {
      pushLine(values, numbers, numbers.length);
      if (!endLine(values, starts[starts.length - 1])) continue;
      starts.push(values.length);
      members.push(member);
      continue;
    }
    if (polygon) {
      if (!broken.whole(numbers, numbers.length, item.padded)) continue;
      const from = values.length;
      for (const n of numbers) if (!Number.isNaN(n)) values.push(n);
      endRings(values, from);
      starts.push(values.length);
      members.push(member);
      continue;
    }
    for (const r of item.reals) numbers.push(slots.readReal(r));
    if (!numbers.every(Number.isFinite)) continue;
    // A placeholder's value may be anything (NaN prints); the text still draws.
    for (const h of item.holes ?? []) numbers.push(...slots.readComplex(h));
    values.push(...numbers);
    starts.push(values.length);
    members.push(member);
    if (item.content !== undefined) contents.push(item.content);
    templates.push(item.parts ?? null);
    texts.push(item.texts ?? null);
  }
  return {
    cellId: stage.cellId,
    drawing: stage.drawing,
    values: new Float64Array(values),
    starts,
    count: starts.length - 1,
    members: Uint32Array.from(members),
    ...(contents.length > 0 ? { contents } : {}),
    ...(templates.some(t => t !== null) ? { templates } : {}),
    ...(texts.some(t => t !== null) ? { texts } : {}),
    evals: stage.items.length,
    ...broken.output,
  };
}
