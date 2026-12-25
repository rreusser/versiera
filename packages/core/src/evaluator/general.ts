/**
 * The general path (D54 §4, ticket 1348): every collection drawn by
 * evaluating its members one at a time to the evaluator's plain outputs,
 * `SetOutput` points or lines with breaks and `DrawingOutput` items.
 *
 * - A member is one assignment of the stepped parameters (the last
 *   fastest), evaluated on its own.
 * - An interval is sampled uniformly, `samples` points from end to end
 *   (an open end moves inside, as the sweep's does).
 * - A `flow` is integrated from its start to each time on its own
 *   (`flowState`, the flow value of ticket 1347): no integration is
 *   shared between times or members.
 *
 * The specialized sweeps in `sweep-*.ts` and `flow-sweep.ts` are fast
 * paths beside this one: adaptive sampling, one integration serving every
 * time of a trajectory. They must draw the same picture; the tests compare
 * them (`general.test.ts`). The planner never chooses this path: the debug
 * option `generalPaths` (`CompileOptions`) does, for those tests.
 */

import type { Stage, SweepDrawing, ValuePlan } from '../analysis/plan.js';
import { sweepStride } from '../analysis/plan.js';
import { assignments, cutShort, memberCount, parameterValues, type Cut } from './assignments.js';
import { RING_BREAK } from '../analysis/drawings.js';
import { BrokenVertices, endRings, isInfinitePoint } from './broken-vertices.js';
import { endLine, pushLine } from './line-vertices.js';
import { flowState } from './flow-value.js';
import type { SweepAttributeKernel, SweepKernel, SweepOmitKernel } from './kernels.js';
import { insetOpenEnds } from './sample-parametric.js';
import { sweepRegion } from './region.js';
import type { DrawingOutput, SetOutput } from './outputs.js';

type SweepStage = Extract<Stage, { kind: 'cpu-sample-sweep' }>;

/** A sweep stage's kernels, as `instantiateKernels` gives them. */
export interface GeneralKernels {
  run: SweepKernel;
  /** A flow's field (D46), over `[...state, ...parameters]`. */
  flow?: SweepKernel;
  /** A flow's whole start, when it does not have two components (ticket 1347). */
  begin?: SweepKernel;
  /** What is drawn of a flow's state (ticket 1347). */
  project?: SweepKernel;
  omit?: SweepOmitKernel;
  attributes?: readonly { property: string; run: SweepAttributeKernel }[];
}

/** The most members, and samples per member, the general path evaluates. */
export const GENERAL_MAX_EVALS = 1 << 18;

/**
 * A sweep stage drawn by the general path, or undefined for an output
 * this path does not cover (a polygon whose vertex list mixes sets and
 * single vertices, which is one drawing, not a collection).
 */
export function generalSweep(
  stage: SweepStage,
  kernels: GeneralKernels,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  samples: number
): { set: Omit<SetOutput, 'cellId'> } | { drawing: DrawingOutput } | undefined {
  const output = stage.output;
  if (output.kind === 'vertices' && output.sets) return undefined;
  // A region (ticket 1356) is sampled on a fixed lattice, the same on
  // every path: there is no faster one to compare.
  if (output.kind === 'region') {
    return { set: sweepRegion(stage, kernels.run, u, read, kernels.omit) };
  }
  if (stage.flow && !kernels.flow) return undefined;
  // Curves joined by following a set's members (ticket 2564): one path has it.
  if (stage.follow) return undefined;
  const params = stage.parameters;
  const b = new Float64Array(params.length);
  const steps = (i: number) => parameterValues(params[i], read, GENERAL_MAX_EVALS).values;
  const flow = stage.flow;
  const timeAt =
    flow && 'parameter' in flow.time
      ? params.findIndex(p => p.symbol === (flow.time as { parameter: string }).parameter)
      : -1;
  const along = output.kind === 'curves' ? params.findIndex(p => p.symbol === output.along) : -1;
  // The members: every assignment of the stepped parameters. With a flow
  // drawn as points, the time is one of them.
  const stepped = params.map((_, i) => i).filter(i => i !== along);
  const members: Float64Array[] = [];
  // Each curve takes `samples` evaluations, and one is drawn whole or not at all.
  const most = along < 0 ? GENERAL_MAX_EVALS : Math.floor(GENERAL_MAX_EVALS / samples);
  assignments(stepped, params, steps, b, () => {
    members.push(new Float64Array(b));
    return members.length < most;
  });
  const cut = cutShort(members.length, memberCount(stepped, params, read));

  if (output.kind === 'drawings' || output.kind === 'vertices') {
    return { drawing: drawings(stage, kernels, u, members, cut) };
  }

  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  const attributes = kernels.attributes ?? [];
  const attributeValues = attributes.map(() => [] as number[]);
  const point = new Float64Array(2);
  let evals = 0;
  /** Keep a point; `fresh` starts a new polyline. False when it is left out. */
  const emit = (m: Float64Array, x: number, y: number, fresh: boolean, omitted: boolean) => {
    if (!(Number.isFinite(x) && Number.isFinite(y)) || omitted) return false;
    if (fresh && xs.length > 0 && breakBefore[breakBefore.length - 1] !== xs.length) {
      breakBefore.push(xs.length);
    }
    xs.push(x);
    ys.push(y);
    attributes.forEach((a, i) => attributeValues[i].push(a.run(m, u)));
    return true;
  };
  const omittedAt = (m: Float64Array, x: number, y: number): boolean => {
    if (!kernels.omit) return false;
    point[0] = x;
    point[1] = y;
    return kernels.omit(m, u, point) !== 0;
  };

  // A member's point: the element, or a flow's state at the member's time.
  const out = new Float64Array(2);
  const evaluate = flow
    ? flowPoint(stage, kernels, u, read, timeAt)
    : (m: Float64Array): readonly [number, number] => {
        out[0] = NaN;
        out[1] = NaN;
        kernels.run(m, u, out);
        return [out[0], out[1]];
      };

  if (output.kind === 'points') {
    let gap = false;
    for (const m of members) {
      const [x, y] = evaluate(m);
      evals++;
      // A point set keeps its own `omit` in its kernel; a flow's is here.
      gap = !emit(m, x, y, gap, flow ? omittedAt(m, x, y) : false);
    }
    return { set: finish('points') };
  }

  // Curves: each member's interval, sampled uniformly from end to end.
  const p = params[along];
  const range = insetOpenEnds(
    [read(p.start), read(p.end)],
    { openStart: p.openStart === true, openEnd: p.openEnd === true },
    samples - 1
  );
  for (const m of members) {
    let fresh = true;
    for (let k = 0; k < samples; k++) {
      m[along] =
        k === samples - 1 ? range[1] : range[0] + ((range[1] - range[0]) * k) / (samples - 1);
      const [x, y] = evaluate(m);
      evals++;
      fresh = !emit(m, x, y, fresh, omittedAt(m, x, y));
    }
  }
  return { set: finish('lines') };

  function finish(kind: 'points' | 'lines'): Omit<SetOutput, 'cellId'> {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      x0 = Math.min(x0, xs[i]);
      x1 = Math.max(x1, xs[i]);
      y0 = Math.min(y0, ys[i]);
      y1 = Math.max(y1, ys[i]);
    }
    return {
      kind,
      xs: new Float64Array(xs),
      ys: new Float64Array(ys),
      breakBefore,
      extent: xs.length > 0 ? { x: [x0, x1], y: [y0, y1] } : null,
      evals,
      ...cut,
      ...(attributes.length > 0
        ? {
            attributes: Object.fromEntries(
              attributes.map((a, i) => [a.property, new Float64Array(attributeValues[i])])
            ),
          }
        : {}),
      ...(flow ? { stops: [] } : {}),
    };
  }
}

/**
 * The point a flow's member draws (D46, tickets 1071, 1347): its start at
 * time 0, carried by the field to the member's time on its own, then
 * projected when the cell draws something other than the state.
 */
function flowPoint(
  stage: SweepStage,
  kernels: GeneralKernels,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  timeAt: number
): (m: Float64Array) => readonly [number, number] {
  const flow = stage.flow!;
  const n = flow.state.length;
  const params = stage.parameters;
  const fb = new Float64Array(n + params.length);
  const start = new Float64Array(Math.max(2, n));
  const out = new Float64Array(2);
  const fixed = 'value' in flow.time ? read(flow.time.value) : NaN;
  return m => {
    const time = timeAt >= 0 ? m[timeAt] : fixed;
    // The start reads the parameters at time 0.
    if (timeAt >= 0) m[timeAt] = 0;
    start.fill(NaN);
    (kernels.begin ?? kernels.run)(m, u, start);
    if (timeAt >= 0) m[timeAt] = time;
    for (let i = 0; i < params.length; i++) fb[n + i] = m[i];
    const field = (t: number, y: Float64Array, o: Float64Array) => {
      for (let i = 0; i < n; i++) fb[i] = y[i];
      if (timeAt >= 0) fb[n + timeAt] = t;
      kernels.flow!(fb, u, o);
    };
    const state = flowState(field, start.subarray(0, n), time);
    if (!kernels.project) return [state[0], state[1]];
    for (let i = 0; i < n; i++) fb[i] = state[i];
    if (timeAt >= 0) fb[n + timeAt] = time;
    out[0] = NaN;
    out[1] = NaN;
    kernels.project(fb, u, out);
    return [out[0], out[1]];
  };
}

/**
 * Appends one element's numbers to `values`, and says whether it is
 * drawn: each of its first `geometry` numbers is finite (the rest are
 * placeholders, which may be anything). `broken` notes a polygon that a
 * vertex keeps from being drawn.
 */
export function pushElement(
  values: number[],
  out: Float64Array,
  geometry: number,
  drawing: SweepDrawing | undefined,
  broken: BrokenVertices
): boolean {
  if (drawing?.kind === 'line') {
    const from = values.length;
    pushLine(values, out, geometry);
    return endLine(values, from);
  }
  if (drawing?.kind === 'polygon') {
    if (geometry === 2 && out[0] === RING_BREAK) {
      values.push(out[0], out[1]);
      return true;
    }
    if (!broken.whole(out, geometry, drawing.padded)) return false;
    const from = values.length;
    for (let k = 0; k < geometry; k++) if (!Number.isNaN(out[k])) values.push(out[k]);
    // `polygon(S)` over a range gives one vertex, and its caller ends it.
    if (geometry > 2) endRings(values, from);
    return true;
  }
  for (let k = 0; k < geometry; k++) if (!Number.isFinite(out[k])) return false;
  for (const v of out) values.push(v);
  return true;
}

/**
 * A collection of drawings by the general path: each member evaluated on
 * its own to one drawing's numbers, or for `polygon(S)`, to one vertex.
 */
function drawings(
  stage: SweepStage,
  kernels: GeneralKernels,
  u: Float64Array,
  members: readonly Float64Array[],
  cut: { cut?: Cut }
): DrawingOutput {
  const stride = sweepStride(stage);
  // A set of `polygon(S)` (ticket 2500): the first `polygons` parameters
  // pick the polygon, the others step its vertices; each is a drawing.
  const polygons = stage.output.kind === 'vertices' ? (stage.output.polygons ?? 0) : 0;
  const vertices = stage.output.kind === 'vertices' && polygons === 0;
  const geometry = stride - 2 * (stage.drawing?.holes?.length ?? 0);
  const attributes = vertices ? [] : (kernels.attributes ?? []);
  const attributeValues = attributes.map(() => [] as number[]);
  const out = new Float64Array(stride);
  const values: number[] = [];
  const starts: number[] = [0];
  // The polygon a member's vertex belongs to: its set parameters' values.
  const same = (a: Float64Array, c: Float64Array) => {
    for (let i = 0; i < polygons; i++) if (!Object.is(a[i], c[i])) return false;
    return true;
  };
  const line = stage.drawing?.kind === 'line';
  const end = line ? endLine : endRings;
  let groupStart = 0;
  const broken = new BrokenVertices();
  // Whether a vertex of the polygon so far was infinite.
  let bad = false;
  members.forEach((m, j) => {
    out.fill(NaN);
    kernels.run(m, u, out);
    broken.step(out[0]);
    if (line && (vertices || polygons > 0)) pushLine(values, out, geometry);
    else if (pushElement(values, out, geometry, stage.drawing, broken)) {
      if (!vertices && polygons === 0) {
        starts.push(values.length);
        attributes.forEach((a, i) => attributeValues[i].push(a.run(m, u)));
      }
    } else if ((vertices || polygons > 0) && !bad && isInfinitePoint(out[0], out[1])) {
      broken.note(out[0], out[1]);
      bad = true;
    }
    const next = members[j + 1];
    if (polygons > 0 && (next === undefined || !same(m, next))) {
      if (bad) values.length = groupStart;
      end(values, groupStart);
      bad = false;
      broken.start();
      if (values.length > groupStart) {
        starts.push(values.length);
        attributes.forEach((a, i) => attributeValues[i].push(a.run(m, u)));
      }
      groupStart = values.length;
    }
  });
  if (vertices && bad) values.length = 0;
  if (vertices) end(values, 0);
  if (vertices) starts.push(values.length);
  const count = starts.length - 1;
  const content = stage.drawing?.content;
  const parts = stage.drawing?.holes ? stage.drawing.parts : undefined;
  return {
    cellId: stage.cellId,
    drawing: stage.drawing?.kind ?? 'polygon',
    values: new Float64Array(values),
    starts,
    count,
    ...(content !== undefined ? { contents: Array.from({ length: count }, () => content) } : {}),
    ...(parts ? { templates: Array.from({ length: count }, () => parts) } : {}),
    ...(stage.drawing?.texts
      ? { texts: Array.from({ length: count }, () => stage.drawing!.texts!) }
      : {}),
    evals: members.length,
    ...cut,
    ...broken.output,
    ...(attributes.length > 0
      ? {
          attributes: Object.fromEntries(
            attributes.map((a, i) => [a.property, new Float64Array(attributeValues[i])])
          ),
        }
      : {}),
  };
}
