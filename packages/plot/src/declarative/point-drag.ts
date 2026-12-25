/**
 * Draggable points (ticket 0494): which drawn points a pointer can drag,
 * which one is under the pointer, and what the drag sets.
 *
 * A drag moves *editable values* (D60 E3, E4; ticket 2377): a slider (an
 * editable real with a range), or a number of an editable literal, such
 * as `P[0]` and `P[1]` of `P := (1, 2)` or `L[2][0]` of a list of points
 * (math plans each as a slider with no range, ticket 2375). Each is named
 * here by its symbol's name: a slider's own name, `P[0]`, `re(w)`.
 *
 * A point is draggable on an axis when that coordinate *is* an editable
 * value: `(a, b)` drags both `a` and `b`, a drawn editable point `P`
 * drags `P[0]` and `P[1]`, each member of a drawn editable list drags its
 * own numbers, the tracer `(a, sin(a))` drags `a` along x and its y
 * follows, `(a, 2)` slides horizontally. Ticket 0720: a coordinate
 * *computed* from editable values (`2 * a`, the polar point
 * `(r * cos(t), r * sin(t))`, the midpoint `(P + Q) / 2`) drags them
 * too, through `solveDrag`: a few damped Gauss-Newton steps on the values
 * the point reads, with the Jacobian by finite differences, clamped to
 * their ranges (a number of a literal has none), so the point goes as
 * near the pointer as the values allow. A coordinate that reads no
 * editable value (a constant, or only `time`) is fixed. A point that
 * reads none at all is not draggable. Only `cpu-points` stages (a point,
 * a finite point set) qualify: their coordinates are each a constant or
 * a uniform slot, so the plan says directly which slot a coordinate is,
 * and a derived slot lists the values it reads. Ticket 0750: a complex
 * element (`{ a + b*i, }`, D52 §3) is one complex slot, so its x and y
 * are that slot's real and imaginary parts (`part`), each reading the
 * slot's values, and its drag solves (the Plot writes a drawn editable
 * complex number directly, D60 E3).
 *
 * Everything here is pure, so the hit-testing and the inversion are
 * unit-tested without a canvas (`test/point-drag.test.ts`). The Plot
 * wires it to `attachInteractions`' `drag` hooks.
 */

import type { Plan, PointPlan, SlotId, ValuePlan } from '@versiera/core/analysis';
import { isLogTransform } from './slider-transform.js';

/** One coordinate of a draggable point. */
export interface HandleAxis {
  /** How to read the coordinate's current value. */
  value: ValuePlan;
  /**
   * The editable value the coordinate is, by name: a slider (`a`), or a
   * number of an editable literal (`P[0]`; D60 E3, ticket 2377).
   */
  editable?: string;
  /**
   * Ticket 0720: the editable values a computed coordinate reads, by
   * name, when it reads any. Absent with `editable` absent: the
   * coordinate is fixed.
   */
  reads?: readonly string[];
  /**
   * Ticket 0750: which part of a complex value the coordinate is (0 the
   * real part, 1 the imaginary), for a complex point. Absent: a real value.
   */
  part?: 0 | 1;
}

/**
 * A coordinate's current value: a constant, or the slot at its layout
 * offset in `slots` (the evaluator's, or a trial copy from `slotsAt`).
 * A complex value gives its `part`; a real constant's imaginary part is 0.
 */
export function readAxis(
  a: HandleAxis,
  slots: ArrayLike<number>,
  offsets: Readonly<Record<SlotId, number>>
): number {
  const v = a.value;
  const part = a.part ?? 0;
  if (v.kind === 'slot') return slots[offsets[v.slot] + part];
  const c = v.value;
  if (typeof c === 'number') return part === 0 ? c : 0;
  return part === 0 ? c.re : c.im;
}

/** A point a drag can move: element `index` of cell `cellId`'s points. */
export interface PointHandle {
  cellId: string;
  index: number;
  x: HandleAxis;
  y: HandleAxis;
  /**
   * Ticket 0720: the editable values a drag solves for, when a computed
   * coordinate reads one that is not itself a coordinate (`(2 * a, b)`:
   * `a` and `b`; `(P + Q) / 2`: the numbers of `P` and `Q`). Absent: each
   * coordinate that is an editable value takes the pointer's value on
   * its axis directly (ticket 0494, D60 E3), so the tracer `(a, sin(a))`
   * drags along x and a drawn editable point follows the pointer.
   */
  solve?: readonly string[];
}

/**
 * An editable value's range, as `SliderState` holds it; a number of an
 * editable literal has none, `-Infinity` to `Infinity` (D60 E2).
 */
export interface SliderRange {
  min: number;
  max: number;
  step?: number;
  /** The slider's transform: a drag reads only whether it is the logarithm. */
  transform?: string;
}

/**
 * How far a value at `v` can be expected to go, for a difference step
 * and a pixel size. On a log scale it is `v`'s own size: a millionth of
 * the width of `1e-6..1e6` would pass over most of the range.
 */
function rangeWidth({ min, max, transform }: SliderRange, v: number): number {
  if (!Number.isFinite(max - min)) return Math.max(1, Math.abs(v));
  return isLogTransform(transform)
    ? Math.min(max - min, Math.abs(v) * Math.log(ratio(min, max)))
    : max - min;
}

/** The value a fraction `f` along a range that has ends. */
function valueAlong({ min, max, transform }: SliderRange, f: number): number {
  return isLogTransform(transform) ? min * (max / min) ** f : min + f * (max - min);
}

/** How many times the end farther from zero is the nearer one. */
const ratio = (min: number, max: number) => Math.max(max / min, min / max);

/**
 * The draggable points of `plan`'s `cpu-points` stages, in cell order
 * then element order. `editableOf(slot)` names the editable value a
 * slider slot holds (undefined for a derived or host slot, an invalid
 * slider, or a number no drag may move, such as a checkbox's);
 * `drags` (ticket 2219) is a cell's `point-drags`: the only values its
 * handles drive. A value left out is held, so a coordinate that reads
 * no listed value is fixed, and a point that reads none has no handle;
 * `cells`, when given, limits the result to those cell ids.
 */
export function pointHandles(
  plan: Plan,
  editableOf: (slot: SlotId) => string | undefined,
  cells?: ReadonlySet<string>,
  drags?: ReadonlyMap<string, readonly string[]>
): PointHandle[] {
  const out: PointHandle[] = [];
  // A derived slot's reads are symbols; name the ones that are editable.
  const editableOfSymbol = new Map<string, string>();
  const derivedReads = new Map<SlotId, readonly string[]>();
  for (const slot of plan.slots) {
    if (slot.source.kind !== 'slider') continue;
    const name = editableOf(slot.id);
    if (name !== undefined) editableOfSymbol.set(slot.source.symbol, name);
  }
  for (const slot of plan.slots) {
    if (slot.source.kind !== 'derived') continue;
    const names = slot.source.reads.flatMap(s => editableOfSymbol.get(s) ?? []);
    if (names.length > 0) derivedReads.set(slot.id, names);
  }
  const complexSlots = new Set(plan.slots.filter(s => s.type === 'complex').map(s => s.id));
  const axis = (value: ValuePlan, only: readonly string[] | undefined): HandleAxis => {
    if (value.kind !== 'slot') return { value };
    const editable = editableOf(value.slot);
    if (editable !== undefined) {
      return !only || only.includes(editable) ? { value, editable } : { value };
    }
    const reads = driven(derivedReads.get(value.slot), only);
    return reads === undefined ? { value } : { value, reads };
  };
  for (const stage of plan.stages) {
    if (stage.kind !== 'cpu-points') continue;
    if (cells && !cells.has(stage.cellId)) continue;
    const only = drags?.get(stage.cellId);
    stage.points.forEach((p: PointPlan, index) => {
      if (!('x' in p) && !(p.complex.kind === 'slot' && !complexSlots.has(p.complex.slot))) {
        // Ticket 0750: a complex point is one slot, never a slider slot (a
        // slider is real), so it drags by solving for what it reads.
        const v = p.complex;
        if (v.kind !== 'slot') return;
        const reads = driven(derivedReads.get(v.slot), only);
        if (reads === undefined) return;
        out.push({
          cellId: stage.cellId,
          index,
          x: { value: v, reads, part: 0 },
          y: { value: v, reads, part: 1 },
          solve: reads,
        });
        return;
      }
      // A real number is a point on the real axis (ticket 2686): `a` drags as `(a, 0)`.
      const x = axis('x' in p ? p.x : p.complex, only);
      const y = axis('x' in p ? p.y : { kind: 'constant', value: 0 }, only);
      if (!moves(x) && !moves(y)) return;
      const direct = new Set([x.editable, y.editable].filter(n => n !== undefined));
      const read = [...(x.reads ?? []), ...(y.reads ?? [])];
      const handle: PointHandle = { cellId: stage.cellId, index, x, y };
      if (read.some(n => !direct.has(n))) handle.solve = [...new Set([...direct, ...read])];
      out.push(handle);
    });
  }
  return out;
}

/** Ticket 2219: the values of `reads` a handle drives, or undefined when none. */
function driven(
  reads: readonly string[] | undefined,
  only: readonly string[] | undefined
): readonly string[] | undefined {
  if (!reads || !only) return reads;
  const kept = reads.filter(n => only.includes(n));
  return kept.length > 0 ? kept : undefined;
}

/** A handle placed on screen: its center and grab radius, canvas CSS pixels. */
export interface PlacedHandle {
  px: number;
  py: number;
  radius: number;
}

/**
 * The handle under the pointer at (x, y): the nearest whose radius holds
 * the pointer, or null. On a tie the earlier wins, so the first cell (drawn
 * on top, D39) takes the drag.
 */
export function pickHandle(handles: readonly PlacedHandle[], x: number, y: number): number | null {
  let best: number | null = null;
  let bestD = Infinity;
  handles.forEach((h, i) => {
    const d = Math.hypot(h.px - x, h.py - y);
    if (d <= h.radius && d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/** Extra grab distance past the marker's edge, CSS px: a mouse, a finger. */
export const GRAB_SLOP_PX = { mouse: 4, touch: 12 } as const;
/** The smallest grab radius, CSS px, so a tiny marker can still be caught. */
export const MIN_GRAB_RADIUS_PX = { mouse: 6, touch: 20 } as const;

/** The grab radius of a marker of diameter `size` (CSS px). */
export function grabRadius(size: number, touch: boolean): number {
  const kind = touch ? 'touch' : 'mouse';
  return Math.max(size / 2 + GRAB_SLOP_PX[kind], MIN_GRAB_RADIUS_PX[kind]);
}

/**
 * The value a drag to coordinate `v` sets: clamped to the range,
 * and with a `step` snapped to `min + k·step` the way a range input
 * snaps (the largest such value not above `max`). With `min` and `step`
 * short decimals the value is the decimal it stands for, so `0.1 · 3` is
 * `0.3`; otherwise (a step of 1/3) it is `min + k·step` to the last bit
 * (ticket 2595).
 *
 * Ticket 2420: with no `step`, a drag that gives `pixel`, the size of one
 * device pixel in this value at the current view, rounds the value to
 * the screen's precision (`roundToScreen`) before clamping, so a drag
 * writes `1.25`, not `1.2500000000000002`. A declared `step` wins.
 */
export function sliderValueAt(v: number, range: SliderRange, pixel?: number): number {
  const { min, max, step } = range;
  const clamp = (x: number) => Math.min(max, Math.max(min, x));
  if (step !== undefined && step > 0 && Number.isFinite(step)) {
    const top = Math.floor((max - min) / step + 1e-9);
    const k = Math.min(top, Math.max(0, Math.round((clamp(v) - min) / step)));
    const places = Math.max(decimalPlaces(min), decimalPlaces(step));
    const value = min + k * step;
    return Math.min(max, places <= 100 ? Number(value.toFixed(places)) : value);
  }
  return clamp(pixel === undefined ? v : roundToScreen(v, pixel));
}

/** The decimal places `v` is written with; infinite past 12 significant digits, which no one types. */
function decimalPlaces(v: number): number {
  const [digits, exponent] = v.toExponential().split('e');
  const after = digits.split('.')[1]?.length ?? 0;
  return after > 11 ? Infinity : Math.max(0, after - Number(exponent));
}

/**
 * Ticket 2420: `v` rounded to the screen's precision: to a multiple of
 * the largest power of ten not above `pixel`, the size of one device
 * pixel in `v`'s units. Where neighboring pixels are 1.002 and 1.003, a
 * value is written with three decimals. The result is the double
 * nearest that decimal, so it prints with no float noise. `v` comes back
 * as it is when `pixel` is not a positive finite size, or when the step
 * is finer than `v`'s own precision.
 */
export function roundToScreen(v: number, pixel: number): number {
  if (!Number.isFinite(v) || !(pixel > 0) || !Number.isFinite(pixel)) return v;
  const e = Math.floor(Math.log10(pixel));
  let r: number;
  if (e >= 0) {
    const q = 10 ** e;
    r = Math.round(v / q) * q;
  } else {
    // Divide by an exact power of ten: k / 10^n is the double nearest the decimal.
    const m = 10 ** -e;
    if (!(Math.abs(v) * m < 2 ** 53)) return v;
    r = Math.round(v * m) / m;
  }
  return r === 0 ? 0 : r;
}

/**
 * Ticket 2420: the size of one device pixel in each value a solve set:
 * how far the value moves while the point moves one device pixel on
 * screen, from the point's motion per unit of the value at `values` (a
 * forward difference, stepping inward from a range end). `scale` is CSS
 * px per data unit, as `DragProblem`'s; `dpr` device px per CSS px. A
 * value that does not move the point there takes `fallback`.
 *
 * Where the point turns back (`(L * cos(t), 0)` at `t = pi`) it hardly
 * moves with the value, and that size is huge: rounding to it would set
 * `t` to 0, the other end. So the size is never past the range's width,
 * and is cut by tens until half of it either way moves the point no more
 * than a device pixel (ticket 2664).
 */
export function solvedPixelSizes(
  problem: Pick<DragProblem, 'at' | 'ranges' | 'scale'>,
  values: readonly number[],
  dpr: number,
  fallback: number
): number[] {
  const p = { ...problem, ...onSteps(problem) };
  const [x0, y0] = p.at(values);
  return values.map((v, j) => {
    const { min, max } = p.ranges[j];
    const width = rangeWidth(p.ranges[j], v);
    let h = Math.max(1e-7 * width, 1e-9 * Math.abs(v), 1e-12);
    if (v + h > max) h = -h;
    const w = [...values];
    w[j] += h;
    const [x1, y1] = p.at(w);
    const cssPerUnit = Math.hypot((x1 - x0) * p.scale[0], (y1 - y0) * p.scale[1]) / Math.abs(h);
    let size = 1 / (cssPerUnit * dpr);
    if (!(size > 0 && Number.isFinite(size))) return fallback;
    size = Math.min(size, width);
    // Two distances each way, so that a periodic point is not caught at a full turn.
    const far = [-0.5, -0.31, 0.31, 0.5];
    const moved = (by: number) => {
      if (v + by < min || v + by > max) return 0;
      w[j] = v + by;
      const [x, y] = p.at(w);
      return Math.hypot((x - x0) * p.scale[0], (y - y0) * p.scale[1]) * dpr;
    };
    for (let i = 0; i < 16 && far.some(f => moved(f * size) > 1); i++) size /= 10;
    return size;
  });
}

/** Whether a drag can move a coordinate: it is an editable value or reads one. */
function moves(a: HandleAxis): boolean {
  return a.editable !== undefined || a.reads !== undefined;
}

/**
 * The hover cursor over a handle: both axes free, or one. A computed
 * coordinate is free when the drag solves (`solve`); otherwise it
 * follows the value the other axis drives (the tracer drags along x).
 */
export function handleCursor(h: Pick<PointHandle, 'x' | 'y' | 'solve'>): string {
  const free = (a: HandleAxis) => (h.solve ? moves(a) : a.editable !== undefined);
  if (free(h.x) && free(h.y)) return 'move';
  return free(h.x) ? 'ew-resize' : 'ns-resize';
}

/** What `solveDrag` solves (ticket 0720). */
export interface DragProblem {
  /** The point's (x, y), data units, at these values (one per range). */
  at(values: readonly number[]): readonly [number, number];
  /** The current values: where the solve starts. */
  start: readonly number[];
  ranges: readonly SliderRange[];
  /** The pointer, data units. */
  target: readonly [number, number];
  /** CSS px per data unit along x and y, so the fit is measured on screen. */
  scale: readonly [number, number];
}

/**
 * Ticket 2764: the point's position with each value that has a `step` read
 * at its steps only, the values `sliderValueAt` gives. Between two steps
 * the position is on the line through theirs. A point is often defined
 * only at the steps (`airyaizero(n)`), or constant between them
 * (`floor(n)`, `L[n]`), and then has no derivative to solve with. With
 * several stepped values the interpolation is over a simplex, which is
 * continuous and evaluates one point more than there are values between
 * steps. The ranges come back ending at their last step.
 */
function onSteps(p: Pick<DragProblem, 'at' | 'ranges'>): Pick<DragProblem, 'at' | 'ranges'> {
  const tops = p.ranges.map(({ min, max, step }) =>
    step !== undefined && step > 0 && Number.isFinite(step) && Number.isFinite(max - min)
      ? Math.floor((max - min) / step + 1e-9)
      : undefined
  );
  if (tops.every(top => top === undefined)) return p;
  const valueOf = (j: number, k: number) =>
    sliderValueAt(p.ranges[j].min + k * p.ranges[j].step!, p.ranges[j]);
  const known = new Map<string, readonly [number, number]>();
  const read = (v: readonly number[]) => {
    const key = v.join();
    let xy = known.get(key);
    if (!xy) known.set(key, (xy = p.at(v)));
    return xy;
  };
  const at = (values: readonly number[]): readonly [number, number] => {
    const v = [...values];
    const between: { j: number; k: number; f: number }[] = [];
    tops.forEach((top, j) => {
      if (top === undefined) return;
      const { min, step } = p.ranges[j];
      const u = Math.min(top, Math.max(0, (v[j] - min) / step!));
      const near = Math.round(u);
      const k = Math.abs(u - near) < 1e-9 ? near : Math.floor(u);
      v[j] = valueOf(j, k);
      if (u - k >= 1e-9) between.push({ j, k, f: u - k });
    });
    let from = read(v);
    let [x, y] = from;
    for (const { j, k, f } of between.sort((a, b) => b.f - a.f)) {
      v[j] = valueOf(j, k + 1);
      const to = read(v);
      x += f * (to[0] - from[0]);
      y += f * (to[1] - from[1]);
      from = to;
    }
    return [x, y];
  };
  const ranges = p.ranges.map((r, j) => {
    const top = tops[j];
    return top === undefined ? r : { ...r, max: valueOf(j, top) };
  });
  return { at, ranges };
}

/** Gauss-Newton iterations per start. */
export const DRAG_SOLVE_ITERATIONS = 24;
/** A fit within this many CSS px is done. */
export const DRAG_SOLVE_TOLERANCE_PX = 1e-6;

/**
 * The values that put the point nearest the pointer, on screen
 * (ticket 0720): damped Gauss-Newton (Levenberg-Marquardt) from the
 * current values, the Jacobian by forward differences, each trial
 * clamped to the values' ranges. The current values start the solve,
 * so a drag follows one branch continuously (a polar point's angle does
 * not jump by 2π). When that start stalls short of the pointer (a polar
 * point at r = 0, where the angle has no effect), a few starts across
 * the ranges are tried too, and the best fit wins; a start other than
 * the current values must fit clearly better to win. The values come
 * back unsnapped: the caller applies `sliderValueAt`, with each value's
 * `solvedPixelSizes` (ticket 2420).
 *
 * Ticket 2377: a number of an editable literal has no range (D60 E2),
 * `-Infinity` to `Infinity`. Its difference step follows its magnitude,
 * and the extra starts keep it at its current value, since a range with
 * no ends has no fractions.
 *
 * Ticket 2764: a value with a `step` is evaluated at its steps only
 * (`onSteps`), so a point defined at integers drags.
 */
export function solveDrag(problem: DragProblem): number[] {
  const p = { ...problem, ...onSteps(problem) };
  const n = p.start.length;
  const clamp = (v: number[]) =>
    v.map((x, j) => Math.min(p.ranges[j].max, Math.max(p.ranges[j].min, x)));
  const residual = (v: readonly number[]): [number, number] => {
    const [x, y] = p.at(v);
    return [(x - p.target[0]) * p.scale[0], (y - p.target[1]) * p.scale[1]];
  };
  const cost = (r: readonly number[]) =>
    Number.isFinite(r[0]) && Number.isFinite(r[1]) ? r[0] * r[0] + r[1] * r[1] : Infinity;

  const descend = (from: readonly number[]): { v: number[]; c: number } => {
    let v = clamp([...from]);
    let r = residual(v);
    let c = cost(r);
    let lambda = 1e-3;
    let nu = 2;
    for (let it = 0; it < DRAG_SOLVE_ITERATIONS && c > DRAG_SOLVE_TOLERANCE_PX ** 2; it++) {
      if (!Number.isFinite(c)) break;
      // Forward differences, stepping inward from a range end.
      const J: [number, number][] = [];
      for (let j = 0; j < n; j++) {
        const { max } = p.ranges[j];
        const width = rangeWidth(p.ranges[j], v[j]);
        let h = Math.max(1e-7 * width, 1e-9 * Math.abs(v[j]), 1e-12);
        if (v[j] + h > max) h = -h;
        const w = [...v];
        w[j] += h;
        const rw = residual(w);
        J.push([(rw[0] - r[0]) / h, (rw[1] - r[1]) / h]);
      }
      // A variable at a range end that the gradient pushes outward is held.
      const g = J.map(col => col[0] * r[0] + col[1] * r[1]);
      const free = v.map(
        (x, j) =>
          J[j].some(d => d !== 0 && Number.isFinite(d)) &&
          !(x <= p.ranges[j].min && g[j] > 0) &&
          !(x >= p.ranges[j].max && g[j] < 0)
      );
      const idx = free.flatMap((f, j) => (f ? [j] : []));
      if (idx.length === 0) break;
      let improved = false;
      for (let tries = 0; tries < 8; tries++) {
        const cols = idx.map(j => J[j]);
        const step = lmStep(cols, g, idx, lambda);
        if (!step) break;
        const next = [...v];
        idx.forEach((j, k) => (next[j] += step[k]));
        const w = clamp(next);
        const rw = residual(w);
        const cw = cost(rw);
        // The fit the linear model predicted, for the gain ratio.
        const jd = [0, 0];
        idx.forEach((j, k) => {
          const d = w[j] - v[j];
          jd[0] += cols[k][0] * d;
          jd[1] += cols[k][1] * d;
        });
        const predicted =
          -2 * idx.reduce((sum, j) => sum + g[j] * (w[j] - v[j]), 0) - jd[0] ** 2 - jd[1] ** 2;
        if (cw < c) {
          const moved = w.some((x, j) => x !== v[j]);
          const rho = predicted > 0 ? (c - cw) / predicted : 0;
          // Nielsen's update: keep the damping a step that overshot needed.
          lambda = Math.max(lambda * Math.max(1 / 3, 1 - (2 * rho - 1) ** 3), 1e-12);
          nu = 2;
          const gain = c - cw;
          v = w;
          r = rw;
          c = cw;
          improved = moved && gain > 1e-14 * Math.max(c, 1);
          break;
        }
        lambda *= nu;
        nu *= 2;
      }
      if (!improved) break;
    }
    return { v, c };
  };

  const first = descend(p.start);
  if (first.c <= DRAG_SOLVE_TOLERANCE_PX ** 2 || n > 3) return first.v;
  let best = first;
  const fractions = [0.25, 0.5, 0.75];
  const starts: number[][] = [[]];
  for (let j = 0; j < n; j++) {
    const { min, max } = p.ranges[j];
    const next: number[][] = [];
    const at = Number.isFinite(max - min)
      ? fractions.map(f => valueAlong(p.ranges[j], f))
      : [p.start[j]];
    for (const s of starts) for (const x of at) next.push([...s, x]);
    starts.splice(0, starts.length, ...next);
  }
  for (const s of starts) {
    const tried = descend(s);
    // On the screen, 0.5 px closer, so an unreachable pointer keeps the drag's branch.
    if (Math.sqrt(tried.c) < Math.sqrt(best.c) - 0.5) best = tried;
  }
  return best.v;
}

/**
 * One damped Gauss-Newton step on the free variables: solve
 * `(JᵀJ + λ·diag(JᵀJ) + λ·I) δ = −Jᵀr` (as many rows as the values a
 * point reads). `cols` are the Jacobian's columns, `g` the
 * gradient `Jᵀr` by variable index.
 */
function lmStep(
  cols: readonly (readonly [number, number])[],
  g: readonly number[],
  idx: readonly number[],
  lambda: number
): number[] | null {
  const m = cols.length;
  const A = cols.map((ci, i) =>
    cols.map((cj, j) => {
      const d = ci[0] * cj[0] + ci[1] * cj[1];
      return i === j ? d * (1 + lambda) + lambda : d;
    })
  );
  const b = idx.map(j => -g[j]);
  return solveLinear(A, b, m);
}

/** Gaussian elimination with partial pivoting; null when singular. */
function solveLinear(A: number[][], b: number[], m: number): number[] | null {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let i = c + 1; i < m; i++) if (Math.abs(M[i][c]) > Math.abs(M[piv][c])) piv = i;
    if (!(Math.abs(M[piv][c]) > 0)) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let i = c + 1; i < m; i++) {
      const f = M[i][c] / M[c][c];
      for (let k = c; k <= m; k++) M[i][k] -= f * M[c][k];
    }
  }
  const x = new Array<number>(m).fill(0);
  for (let i = m - 1; i >= 0; i--) {
    let sum = M[i][m];
    for (let k = i + 1; k < m; k++) sum -= M[i][k] * x[k];
    x[i] = sum / M[i][i];
  }
  return x.every(Number.isFinite) ? x : null;
}
