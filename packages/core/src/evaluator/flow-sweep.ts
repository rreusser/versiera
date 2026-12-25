/**
 * A `cpu-sample-sweep` stage with a flow (D46 V2–V7, ticket 1071): each
 * trajectory integrated from its start (`integrate.ts`), and the stops
 * it reports (V4).
 *
 * - `curves`: one polyline per combination of the stepped parameters,
 *   over the time parameter's range, the vertices from the dense output.
 *   `display.omit` cuts it at its edge, bisected in the time on the dense
 *   output (ticket 1181), as a sampled curve's is (`omit-edges.ts`).
 * - `points`: the state at each stepped time, or at the cell's one time,
 *   one point per element of the parameters' product (the last fastest),
 *   as a stepped set's points. One integration per combination of the
 *   other parameters serves all its times.
 *
 * The evaluations are shared: an even share is `FLOW_MAX_EVALS /
 * trajectories`, and a trajectory may use up to twice that while each
 * one still waiting keeps half, so one that ends early leaves its
 * remainder to the rest. The integration never reads the view. A view
 * that looks closer than a trajectory's own scale has more vertices placed
 * where it looks, from the dense output: no evaluation of the field
 * (ticket 2577).
 */

import type { Diagnostic } from '../analysis/input.js';
import type { FlowPlan, Stage, ValuePlan } from '../analysis/plan.js';
import { pairedIndex } from '../analysis/plan.js';
import { assignments, cutShort, memberCount, parameterValues, type Cut } from './assignments.js';
import type { Derivative } from '@versiera/mathlib/numerics';
import { integrateTrajectory, type FlowStop, type TrajectoryResult } from './integrate.js';
import { clipOmittedCurve } from './omit-edges.js';
import {
  addedAmong,
  needsOwnSamples,
  refineForView,
  type CurvePoints,
  type PlaneWindow,
  type RefinedSamples,
} from './refine-for-view.js';
import type { SweepAttributeKernel, SweepKernel, SweepOmitKernel } from './kernels.js';

/** What `flowSweep` returns: a set output (without `cellId`) and what stopped early. */
export interface FlowSweepResult {
  kind: 'points' | 'lines';
  xs: Float64Array;
  ys: Float64Array;
  breakBefore: readonly number[];
  extent: { x: readonly [number, number]; y: readonly [number, number] } | null;
  evals: number;
  /** `lines`: evaluations of `display.omit` (ticket 1181), when the cell has one. */
  omitEvals?: number;
  /** When there are more trajectories or points than are drawn (ticket 2605). */
  cut?: Cut;
  attributes?: Readonly<Record<string, Float64Array>>;
  /** The member each point belongs to, beside `xs` (ticket 2312): a trajectory's index, or a point's element. */
  members: Uint32Array;
  /** `lines`: the time at each point, beside `xs` (ticket 2313). */
  parameters?: Float64Array;
  /** How each trajectory ended, per direction integrated (backward first), in product order. */
  stops: readonly FlowReport[];
}

/** One reported stop: where the trajectory started, and how it ended. */
export interface FlowReport {
  start: readonly [number, number];
  stop: FlowStop;
}

/** The stops V4 reports; *the end* and *at rest* are normal. */
/**
 * Evaluations of the field per flow stage at most, shared by a family.
 * A field of a few elementary functions costs about 140 ns an
 * evaluation, so a stage that uses all of it takes about 140 ms: slow
 * for a drag, fine for a picture. The other sweeps keep
 * `SWEEP_MAX_EVALS`.
 */
export const FLOW_MAX_EVALS = 1 << 20;
/** Vertices added for a view at most, per stage and per trajectory. */
export const FLOW_VIEW_VERTICES = 1 << 18;
export const FLOW_VIEW_VERTICES_EACH = 1 << 14;
const REPORTED = new Set(['undefined', 'blow-up', 'cap']);

export function flowSweep(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' }> & { flow: FlowPlan },
  kernels: {
    start: SweepKernel;
    field: SweepKernel;
    project?: SweepKernel;
    omit?: SweepOmitKernel;
  },
  u: Float64Array,
  read: (v: ValuePlan) => number,
  maxEvals: number,
  attributes: readonly { property: string; run: SweepAttributeKernel }[] = [],
  /** The trajectories integrated before, to keep, and where to place more vertices. */
  kept?: { trajectories: TrajectoryResult[]; window?: PlaneWindow }
): FlowSweepResult {
  const flow = stage.flow;
  const params = stage.parameters;
  const n = flow.state.length;
  const time = flow.time;
  const timeAt = 'parameter' in time ? params.findIndex(p => p.symbol === time.parameter) : -1;
  const b = new Float64Array(params.length);
  const fb = new Float64Array(n + params.length);
  const start = new Float64Array(Math.max(2, n));
  const point = new Float64Array(2);
  const field: Derivative = (t, y, o) => {
    for (let i = 0; i < n; i++) fb[i] = y[i];
    if (timeAt >= 0) fb[n + timeAt] = t;
    kernels.field(fb, u, o);
  };
  // What is drawn of the state (ticket 1347), when it is not the state.
  const projectKernel = kernels.project;
  const options = projectKernel
    ? {
        project: (t: number, y: Float64Array, o: Float64Array) => {
          for (let i = 0; i < n; i++) fb[i] = y[i];
          if (timeAt >= 0) fb[n + timeAt] = t;
          projectKernel(fb, u, o);
        },
        ...(flow.restless ? { rest: false } : {}),
      }
    : {};
  /** The start's components, as many as the state's. */
  const begin = () => Array.from(start.subarray(0, n));

  /** A stepped parameter's values. */
  const steps = (i: number) => parameterValues(params[i], read, maxEvals).values;
  /** Every assignment of `which` (the last fastest), into `b`; `visit` false stops. */
  const product = (which: readonly number[], visit: () => boolean): void =>
    assignments(which, params, steps, b, visit);
  // A paired parameter (ticket 1347) takes its lead's position.
  const lead = pairedIndex(params);

  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  const attributeValues = attributes.map(() => [] as number[]);
  const stops: FlowReport[] = [];
  const members: number[] = [];
  const ts: number[] = [];
  let member = 0;
  /** Evaluations made, and those the trajectories took when they were integrated. */
  let evals = 0;
  let spent = 0;
  /** The points only this view needs, which do not count toward the extent. */
  const inner: number[] = [];
  let omitEvals = 0;
  let cut: { cut?: Cut } = {};
  /** `display.omit` at a point, at the parameters in `b`. */
  const omitted = (x: number, y: number): boolean => {
    if (!kernels.omit) return false;
    point[0] = x;
    point[1] = y;
    return kernels.omit(b, u, point) !== 0;
  };
  /** Keep a point; `fresh` starts a new polyline. False when it is not finite. */
  const emit = (x: number, y: number, fresh: boolean): boolean => {
    if (!(Number.isFinite(x) && Number.isFinite(y))) return false;
    if (fresh && xs.length > 0 && breakBefore[breakBefore.length - 1] !== xs.length) {
      breakBefore.push(xs.length);
    }
    xs.push(x);
    ys.push(y);
    members.push(member);
    ts.push(timeAt >= 0 ? b[timeAt] : NaN);
    for (let i = 0; i < attributes.length; i++) attributeValues[i].push(attributes[i].run(b, u));
    return true;
  };
  /** The start at the parameters in `b`, into `start`; false when it is not finite. */
  const startAt = (): boolean => {
    if (timeAt >= 0) b[timeAt] = 0;
    start.fill(NaN);
    kernels.start(b, u, start);
    for (let i = 0; i < params.length; i++) fb[n + i] = b[i];
    for (let i = 0; i < n; i++) if (!Number.isFinite(start[i])) return false;
    return true;
  };
  const report = (s: readonly FlowStop[]) => {
    for (const stop of s) stops.push({ start: [start[0], start[1]], stop });
  };

  const others = params.map((_, i) => i).filter(i => i !== timeAt);
  let combos = 0;
  product(others, () => ++combos < maxEvals);
  /**
   * A trajectory's share of the evaluations. An even share is
   * `maxEvals / trajectories`. A trajectory may use up to twice that,
   * as long as every one still waiting keeps half an even share: one
   * that ends early (it comes to rest, or its field goes to zero)
   * leaves what it did not use to the others, whether it runs before
   * them or after. A set whose trajectories each fit an even share
   * draws as it did with a fixed one, and the total never passes
   * `maxEvals`.
   */
  const even = maxEvals / Math.max(1, combos);
  let waiting = combos;
  const share = (): number => {
    waiting--;
    const spare = maxEvals - spent - (Math.max(0, waiting) * even) / 2;
    return Math.max(2, Math.floor(Math.min(2 * even, spare)));
  };

  const curves = stage.output.kind === 'curves' && timeAt >= 0;
  if (curves) {
    const range: [number, number] = [read(params[timeAt].start), read(params[timeAt].end)];
    let trajectory = 0;
    product(others, () => {
      if (spent >= maxEvals) return false;
      member = trajectory++;
      const mine = share();
      if (!startAt()) return true;
      let r = kept?.trajectories[member];
      if (!r) {
        r = integrateTrajectory(field, begin(), range, { maxEvals: mine, ...options });
        evals += r.evals;
        if (kept) kept.trajectories[member] = r;
      }
      spent += r.evals;
      report(r.stops);
      // An open end of the time (`0 < t`, ticket 1338) is not drawn.
      const from = params[timeAt].openStart && r.ts[0] === range[0] ? 1 : 0;
      const to =
        params[timeAt].openEnd && r.ts[r.ts.length - 1] === range[1] ? r.ts.length - 1 : undefined;
      const vertices = {
        ts: r.ts.slice(from, to),
        xs: r.xs.slice(from, to),
        ys: r.ys.slice(from, to),
        breakBefore: [] as number[],
      };
      let line: CurvePoints = vertices;
      let fine: RefinedSamples | undefined;
      const window = kept?.window;
      if (window && r.pointAt && needsOwnSamples(window.scale, r.scale)) {
        const most = Math.min(FLOW_VIEW_VERTICES_EACH, Math.floor(FLOW_VIEW_VERTICES / combos));
        line = fine = refineForView(r.pointAt, { ...vertices, scale: r.scale }, window, most);
      }
      if (kernels.omit && r.pointAt) {
        const c = clipOmittedCurve(
          line.ts,
          line.xs,
          line.ys,
          line.breakBefore,
          r.pointAt,
          (t, x, y) => {
            b[timeAt] = t;
            return omitted(x, y);
          },
          maxEvals
        );
        omitEvals += c.omitEvals;
        line = c;
      }
      const added = fine && addedAmong(fine, line.ts);
      // The next vertex that starts a polyline: the breaks are in order.
      let next = 0;
      for (let k = 0; k < line.ts.length; k++) {
        const fresh = k === 0 || k === line.breakBefore[next];
        while (line.breakBefore[next] <= k) next++;
        b[timeAt] = line.ts[k];
        if (added?.[k]) inner.push(xs.length);
        emit(line.xs[k], line.ys[k], fresh);
      }
      return true;
    });
    cut = cutShort(trajectory, memberCount(others, params, read));
    return finish('lines');
  }

  // Points: the state at each stepped time, or at the cell's one time.
  const times = timeAt >= 0 ? steps(timeAt) : [read((flow.time as { value: ValuePlan }).value)];
  /** Per combination of the other parameters, in their product order: the state at each time. */
  const states: { xs: number[]; ys: number[] }[] = [];
  product(others, () => {
    if (spent >= maxEvals) return false;
    const mine = share();
    if (!startAt()) {
      states.push({ xs: times.map(() => NaN), ys: times.map(() => NaN) });
      return true;
    }
    const r = integrateTrajectory(field, begin(), [0, 0], {
      maxEvals: mine,
      times,
      ...options,
    });
    evals += r.evals;
    spent += r.evals;
    report(r.stops);
    states.push(r.at ?? { xs: times.map(() => NaN), ys: times.map(() => NaN) });
    return true;
  });
  // Every element in the product order of all the parameters.
  let gap = false;
  const all = params.map((_, i) => i);
  cut = cutShort(states.length * times.length, memberCount(all, params, read));
  const lists = all.map(i => (i === timeAt ? times : steps(i)));
  const span = lists.map((l, i) => (lead[i] === i ? l.length : 1));
  if (states.length > 0 && lists.every(l => l.length > 0)) {
    const idx = all.map(() => 0);
    for (let element = 0; ; element++) {
      member = element;
      for (let i = 0; i < lists.length; i++) b[i] = lists[i][idx[lead[i]]];
      // The index of this element's combination of the other parameters.
      let combo = 0;
      for (const i of others) combo = combo * span[i] + idx[i];
      const s = states[combo];
      const k = timeAt >= 0 ? idx[timeAt] : 0;
      if (s) gap = omitted(s.xs[k], s.ys[k]) || !emit(s.xs[k], s.ys[k], gap);
      let i = idx.length - 1;
      while (i >= 0 && ++idx[i] >= span[i]) idx[i--] = 0;
      if (i < 0) break;
    }
  }
  return finish('points');

  function finish(kind: 'points' | 'lines'): FlowSweepResult {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let skip = 0;
    for (let i = 0; i < xs.length; i++) {
      if (i === inner[skip]) {
        skip++;
        continue;
      }
      if (xs[i] < x0) x0 = xs[i];
      if (xs[i] > x1) x1 = xs[i];
      if (ys[i] < y0) y0 = ys[i];
      if (ys[i] > y1) y1 = ys[i];
    }
    return {
      kind,
      xs: new Float64Array(xs),
      ys: new Float64Array(ys),
      breakBefore,
      extent: xs.length > 0 ? { x: [x0, x1], y: [y0, y1] } : null,
      evals,
      ...(kernels.omit && kind === 'lines' ? { omitEvals } : {}),
      ...cut,
      members: new Uint32Array(members),
      ...(kind === 'lines' ? { parameters: new Float64Array(ts) } : {}),
      ...(attributes.length > 0
        ? {
            attributes: Object.fromEntries(
              attributes.map((a, i) => [a.property, new Float64Array(attributeValues[i])])
            ),
          }
        : {}),
      stops,
    };
  }
}

/** A number in a stop's message: four significant digits, a true minus sign. */
function num(v: number): string {
  const text = String(Number(v.toPrecision(4)));
  return text.startsWith('-') ? `−${text.slice(1)}` : text;
}

/** One stop's message (D46 V4). */
export function flowStopMessage(r: FlowReport): string {
  const from = `the trajectory from (${num(r.start[0])}, ${num(r.start[1])})`;
  const s = r.stop;
  switch (s.reason) {
    case 'undefined':
      return `${from} stops at t = ${num(s.t)}: the field is not defined at (${num(s.x)}, ${num(s.y)})`;
    case 'blow-up':
      return `${from} blows up near t = ${num(s.t)}`;
    case 'cap':
      return `${from} stopped after ${s.steps} steps at t = ${num(s.t)} of ${num(s.target)}; a shorter time draws it whole`;
    default:
      return `${from} stops at t = ${num(s.t)} (${s.reason})`;
  }
}

/**
 * A stage's reported stops as diagnostics (D46 V4): the first of each
 * kind, with how many more of that kind ("and 4 more"). *Undefined* and
 * *blow-up* are `info`, the cap a `warning`.
 */
export function flowStopDiagnostics(cellId: string, stops: readonly FlowReport[]): Diagnostic[] {
  const byKind = new Map<string, FlowReport[]>();
  for (const r of stops) {
    if (!REPORTED.has(r.stop.reason)) continue;
    const list = byKind.get(r.stop.reason) ?? [];
    list.push(r);
    byKind.set(r.stop.reason, list);
  }
  return [...byKind].map(([reason, list]) => ({
    severity: reason === 'cap' ? ('warning' as const) : ('info' as const),
    phase: 'plan' as const,
    message: flowStopMessage(list[0]) + (list.length > 1 ? `, and ${list.length - 1} more` : ''),
    code: 'flow-stopped' as const,
    cellId,
  }));
}
