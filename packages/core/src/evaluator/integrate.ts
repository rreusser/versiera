/**
 * Trajectories of `flow(F, p, t)` (ADR D46 V2–V7, ticket 1071): the
 * adapter between a plot's compiled field kernel and the plain
 * Dormand–Prince stepper in `numerics/dp45.ts`.
 *
 * - **Tolerance (V2, ticket 2431).** `FLOW_RTOL` of each component's
 *   scale. A drawn component's scale is the drawing's extent so far (the
 *   drawn point's box: the first two components, or `project`'s point;
 *   through a projection, over how far the component moves the drawn
 *   point), so its error is a fixed fraction of a pixel wherever the
 *   curve is, and never depends on the view. Only `FLOW_STATE_WEIGHT` of
 *   its own size counts, against rounding. One far smaller than the drawing
 *   is held to its own size and extent instead, so a state that starts
 *   at 1e-12 grows at the right time (ticket 2593). A component that is not drawn
 *   keeps `max(|state|, extent so far)` on its own axis.
 * - **Both directions (V6).** From the start at `t = 0` forward to the
 *   range's end and backward to its start, joined into one polyline in
 *   increasing `t`. A range that does not contain 0 is integrated to
 *   from 0 without being drawn.
 * - **Stops (V4).** The end of the range; *at rest*, when the state
 *   can't move a sixteenth of a pixel at `SWEEP_PLOT_PX` across the
 *   extent in the time left even at its current speed, and no component
 *   is growing toward such a distance, or near a sink
 *   when the linearized field bounds the motion left below that
 *   (ticket 1180, `sinkDistance`; near one the step is capped so the
 *   state keeps decaying, ticket 1280, `sinkStepCap`); *undefined*, a
 *   field that is not finite however short the step; *blow-up*, a step
 *   that underflows; *cap*, `FLOW_MAX_STEPS` attempts or the stage's
 *   share of evaluations. There is no stop at the view's edge.
 * - **Vertices (V5).** After the integration, with the extent known,
 *   each accepted step is split by its continuous extension into
 *   `⌈√(s / 0.25 px)⌉` pieces, `s` its sagitta in pixels at
 *   `SWEEP_PLOT_PX` across the extent along each axis (the curve's own
 *   width for x, its own height for y, the shorter counted as at least
 *   1/64 of the longer), or across twice the extent
 *   reached by then when that is smaller (ticket 1242). Stepped times are read from the
 *   same dense output; the integrator never shortens a step to land on
 *   them.
 *
 * The stop reasons are an open set of strings: D46 amendment A1 (ticket
 * 1108) adds user-written events, located inside a step through the same
 * interpolants.
 */

import { createDP45, evaluateInterpolant, type Derivative } from '@versiera/mathlib/numerics';
import { SWEEP_PLOT_PX } from './sample-parametric.js';

/** The relative tolerance (D46 V2), of the drawing's extent so far. */
export const FLOW_RTOL = 1e-6;
/**
 * The state's own size's share of the tolerance's scale (D46 V2, ticket
 * 2431): a component's error is never asked to resolve less than
 * `FLOW_RTOL · FLOW_STATE_WEIGHT` of its size (10⁻¹², a few thousand
 * rounding units), where its rounding would decide the step.
 */
export const FLOW_STATE_WEIGHT = 1e-6;
/** Attempts, accepted and rejected, per trajectory (D46 V2). */
export const FLOW_MAX_STEPS = 8192;
/** The first step's largest size (D46 V2: `min(|b − a|, 0.1)`). */
export const FLOW_FIRST_STEP = 0.1;
/** *At rest* (V4): the distance, in pixels at `SWEEP_PLOT_PX`, the state can't cover. */
export const FLOW_REST_PX = 1 / 16;
/** A component whose speed has grown this many steps in a row is taken to keep growing (V4). */
const GROWING_STEPS = 3;
/** The shorter of a curve's two extents counts as at least this fraction's inverse of the longer (V5). */
const FLOW_VERTEX_ASPECT = 64;
/** A step's vertices (V5): pieces until each one's sagitta is this many pixels. */
export const FLOW_VERTEX_PX = 0.25;
/**
 * A step's vertices (V5, ticket 1242) are placed at `SWEEP_PLOT_PX`
 * across `FLOW_VERTEX_REACH` times the extent its direction has reached
 * `FLOW_VERTEX_LOOKAHEAD` steps past it, when that is finer than across
 * the whole curve's extent.
 */
export const FLOW_VERTEX_REACH = 2;
export const FLOW_VERTEX_LOOKAHEAD = 2;
/** At most this many pieces per accepted step. */
export const FLOW_MAX_PIECES = 64;

/**
 * Why one direction of a trajectory ended. `end`: it reached the end of
 * its range. The others are V4's early stops. Open-ended: events (ticket
 * 1108) add their own.
 */
export type FlowStopReason = 'end' | 'rest' | 'undefined' | 'blow-up' | 'cap' | (string & {});

export interface FlowStop {
  reason: FlowStopReason;
  /** Where it stopped: the time, and the last state where the field was defined. */
  t: number;
  x: number;
  y: number;
  /** Attempts in this direction, for the cap's message. */
  steps: number;
  /** The end of the range in this direction. */
  target: number;
}

export interface TrajectoryResult {
  /** The vertices, in increasing `t`, finite. Empty with `times`. */
  ts: number[];
  xs: number[];
  ys: number[];
  /**
   * The drawn point at time `t`, written to `out[0]`, `out[1]`, from the
   * dense output: no evaluation of the field (ticket 1181). `NaN` where
   * the trajectory did not reach `t`. Absent with `times`.
   */
  pointAt?: (t: number, out: Float64Array) => void;
  /** The scale the vertices were placed at, at the least: pixels per unit along x and y. */
  scale: readonly [number, number];
  /** With `times`: the state at each, `NaN` where the trajectory did not reach it. */
  at?: { xs: number[]; ys: number[]; states?: Float64Array[] };
  /** One per direction integrated, backward first. */
  stops: FlowStop[];
  evals: number;
}

/**
 * Called after each accepted step, during the run: the step's start
 * `t0`, its signed length `dt` and its dense output (`5n` numbers, read
 * with `evaluateInterpolant`; valid only during the call). Returning
 * `false` stops this direction with reason `stop`. Locating an event
 * inside a step would go through this (`docs/research/events-and-crossings.md`).
 */
export type StepObserver = (
  t0: number,
  dt: number,
  interpolant: Float64Array
) => boolean | void | { stop: FlowStopReason };

export interface TrajectoryOptions {
  /** Evaluations of the field at most (the stage's share of `FLOW_MAX_EVALS`). */
  maxEvals?: number;
  /** Attempts per trajectory, both directions together; `FLOW_MAX_STEPS` by default. */
  maxSteps?: number;
  /** The relative tolerance; `FLOW_RTOL` by default. */
  rtol?: number;
  /** See `StepObserver`. */
  onStep?: StepObserver;
  /** Instead of vertices, the state at these times. */
  times?: readonly number[];
  /**
   * What is drawn of the state (ticket 1347): writes the drawn point of
   * `state` at time `t` into `out` (two numbers). Vertices are placed by
   * the drawn point's sagitta, and `xs`, `ys` (and `at`) are drawn
   * points. Absent: the state itself, which then has two components.
   */
  project?: (t: number, state: Float64Array, out: Float64Array) => void;
  /**
   * Whether the *at rest* stop applies (V4); true by default. A drawn
   * point that reads the time keeps moving when the state rests.
   */
  rest?: boolean;
}

/** One direction's accepted steps: per step `t0`, `dt`, then the interpolant (`5n` numbers). */
interface Run {
  records: number[];
  stop: FlowStop;
}

/** DP45 with FSAL: six new evaluations per attempt. */
const EVALS_PER_ATTEMPT = 6;

/**
 * The trajectory of `field` from `start` at `t = 0` over `range` (or at
 * `options.times`). `field(t, state, out)` writes `F` at the state.
 */
export function integrateTrajectory(
  field: Derivative,
  start: ArrayLike<number>,
  range: readonly [number, number],
  options: TrajectoryOptions = {}
): TrajectoryResult {
  // The state's length (ticket 1347): two for a field of the plane.
  const N = start.length;
  const RECORD = 2 + 5 * N;
  const SCRATCH = new Float64Array(5 * N);
  const project = options.project;
  const restStop = options.rest !== false;
  const out: TrajectoryResult = {
    ts: [],
    xs: [],
    ys: [],
    scale: [Infinity, Infinity],
    stops: [],
    evals: 0,
  };
  const times = options.times;
  let [a, b] = times ? [0, 0] : range;
  for (const time of times ?? []) {
    if (!Number.isFinite(time)) continue;
    if (time < a) a = time;
    if (time > b) b = time;
  }
  const nan = () => {
    if (times) out.at = { xs: times.map(() => NaN), ys: times.map(() => NaN) };
    return out;
  };
  for (let i = 0; i < N; i++) if (!Number.isFinite(start[i])) return nan();
  if (!(Number.isFinite(a) && Number.isFinite(b)) || b < a) return nan();

  const maxEvals = options.maxEvals ?? Infinity;
  const maxSteps = options.maxSteps ?? FLOW_MAX_STEPS;
  const onStep = options.onStep;
  // The tolerance's scale (V2, ticket 2431). A drawn component's error is
  // measured against the drawing's extent so far, what a pixel is a
  // fraction of, and only a millionth of its own size; a component that
  // is not drawn against its own size and extent, as before. Unprojected,
  // the first two components are the drawn point, pooled in the stepper
  // (with the trial state, so a first step from one point has a scale).
  // Projected, `drawnScales` sets the scales after each accepted state.
  const pooled = project ? 0 : Math.min(N, 2);
  const stepper = createDP45(N, field, {
    rtol: options.rtol ?? FLOW_RTOL,
    pooled,
    own: true,
  });
  for (let i = 0; i < pooled; i++) stepper.weight[i] = FLOW_STATE_WEIGHT;
  const drawnBox = new Float64Array(4);
  const drawnAt = new Float64Array(2);
  const drawnMoved = new Float64Array(2);
  const nudged = new Float64Array(N);
  /**
   * With `project`: grow the drawn points' box by the stepper's state, and
   * per component, from how far a nudge to it moves the drawn point (`s`
   * per unit), measure its error against the drawn extent over `s`: the
   * error that moves the drawn point by `FLOW_RTOL` of the drawing. A
   * component the drawn point does not move with is not drawn.
   */
  const drawnScales = (first: boolean) => {
    if (!project) return;
    const y = stepper.y;
    project(stepper.t, y, drawnAt);
    const [px, py] = drawnAt;
    if (!(Number.isFinite(px) && Number.isFinite(py))) return;
    if (first || !(drawnBox[0] <= drawnBox[1])) {
      drawnBox[0] = drawnBox[1] = px;
      drawnBox[2] = drawnBox[3] = py;
    } else {
      drawnBox[0] = Math.min(drawnBox[0], px);
      drawnBox[1] = Math.max(drawnBox[1], px);
      drawnBox[2] = Math.min(drawnBox[2], py);
      drawnBox[3] = Math.max(drawnBox[3], py);
    }
    const drawn = Math.max(drawnBox[1] - drawnBox[0], drawnBox[3] - drawnBox[2]);
    const around = Math.max(drawn, Math.abs(px), Math.abs(py), 1e-12);
    for (let i = 0; i < N; i++) nudged[i] = y[i];
    for (let i = 0; i < N; i++) {
      const delta = 1e-7 * Math.max(around, Math.abs(y[i]), stepper.hi[i] - stepper.lo[i]);
      const moved = y[i] + delta;
      nudged[i] = moved;
      project(stepper.t, nudged, drawnMoved);
      nudged[i] = y[i];
      const s = Math.hypot(drawnMoved[0] - px, drawnMoved[1] - py) / (moved - y[i]);
      const isDrawn = s > 0 && Number.isFinite(s);
      stepper.common[i] = isDrawn ? drawn / s : 0;
      stepper.weight[i] = isDrawn ? FLOW_STATE_WEIGHT : 1;
    }
  };
  const box = { x0: start[0], x1: start[0], y0: start[1], y1: start[1] };
  /** The state's extent so far, over every component (for N = 2, the box's). */
  const sLo = Float64Array.from(start);
  const sHi = Float64Array.from(start);
  const runs: { backward?: Run; forward?: Run } = {};
  let attempts = 0;
  let probeEvals = 0;
  for (const target of [a < 0 ? a : 0, b > 0 ? b : 0]) {
    if (target === 0) continue;
    const records: number[] = [];
    const first = Math.sign(target) * Math.min(Math.abs(target), FLOW_FIRST_STEP);
    const stop = (reason: FlowStopReason): FlowStop => ({
      reason,
      t: stepper.t,
      x: stepper.y[0],
      y: stepper.y[1],
      steps: stepper.attempts,
      target,
    });
    let ended: FlowStop;
    // The last two accepted states and their fields, for the sink test.
    let known = 0;
    let probes = 0;
    // Each component's speed a step ago, and for how many steps it has grown.
    const slower = new Float64Array(N);
    const grown = new Int32Array(N);
    const sign = Math.sign(target);
    if (!stepper.reset(0, start, first)) {
      out.evals += stepper.evals;
      ended = stop('undefined');
    } else {
      drawnScales(true);
      const capAttempts = Math.max(0, maxSteps - attempts);
      for (;;) {
        // At rest (V4): it can't move a visible amount in the time left.
        let extent = 0;
        for (let i = 0; i < N; i++) {
          extent = Math.max(
            extent,
            Math.max(sHi[i], stepper.hi[i]) - Math.min(sLo[i], stepper.lo[i])
          );
        }
        const f = stepper.f;
        // Not `Math.hypot`: it is several times slower in V8, and this runs every step.
        let speed2 = 0;
        for (let i = 0; i < N; i++) speed2 += f[i] * f[i];
        const speed = Math.sqrt(speed2);
        const rest = (FLOW_REST_PX * extent) / SWEEP_PLOT_PX;
        if (stepper.t === target) {
          ended = stop('end');
          break;
        }
        // Within the next step of the target, it steps there and ends
        // rather than stopping at rest a hair short (ticket 2222).
        const near = Math.abs(target - stepper.t) <= Math.abs(stepper.h);
        const ahead = Math.abs(target - stepper.t);
        // A component that has grown for some steps will not stay slow: it
        // leaves a saddle exponentially (ticket 2593).
        let leaving = false;
        for (let i = 0; i < N; i++) {
          const v = Math.abs(f[i]);
          const rate = Math.log(v / slower[i]) / Math.abs(stepper.dt);
          grown[i] = known > 0 && slower[i] > 0 && rate > 0 ? grown[i] + 1 : 0;
          slower[i] = v;
          if (grown[i] >= GROWING_STEPS && (v * Math.expm1(rate * ahead)) / rate > rest) {
            leaving = true;
          }
        }
        if (restStop && !near && !leaving && speed * ahead <= rest) {
          ended = stop('rest');
          break;
        }
        // At rest near a sink (ticket 1180): the speed alone says nothing
        // about a state that is still converging, so near a stable
        // equilibrium the remaining motion is bounded through the field's
        // Jacobian instead, read from the last three states' secants.
        const d =
          N === 2 && restStop && known >= 2 ? sinkDistance(stepper.y, f, HISTORY, sign) : undefined;
        if (d !== undefined && d.bound <= FLOW_SINK_CAP_PX * (rest / FLOW_REST_PX)) {
          // Within a pixel of a sink, no step on which DP45 damps the sink's
          // modes at less than half their true rate (ticket 1280): past it,
          // a weakly damped spiral hovers where DP45's amplification is 1.
          const cap = sinkStepCap(d, Math.abs(stepper.h));
          if (cap < Math.abs(stepper.h)) stepper.h = sign * cap;
        }
        if (d !== undefined && !near && probes < FLOW_SINK_PROBES && d.bound <= rest) {
          const room = maxEvals - out.evals - stepper.evals - probeEvals;
          if (room >= SINK_TIMES.length) {
            probes++;
            probeEvals += SINK_TIMES.length;
            if (settled(field, d, stepper.t, target, rest / 8)) {
              ended = stop('rest');
              break;
            }
          }
        }
        for (let i = 0; i < 4; i++) HISTORY[4 + i] = HISTORY[i];
        HISTORY[0] = stepper.y[0];
        HISTORY[1] = stepper.y[1];
        HISTORY[2] = f[0];
        HISTORY[3] = f[1];
        known++;
        // The step cap, and the evaluations left (an attempt costs at most six).
        const room = Math.floor((maxEvals - out.evals - stepper.evals) / EVALS_PER_ATTEMPT);
        stepper.maxAttempts = Math.min(capAttempts, stepper.attempts + Math.max(0, room));
        const status = stepper.step(target);
        // A first step that fails at any size starts on a jump of the field
        // (ticket 2593): its error and its extent shrink alike. Give it the
        // scale of the first step's length, at the slower of the speeds
        // here and just past the jump.
        if (status === 'underflow' && records.length === 0 && stepper.least === 0) {
          for (let i = 0; i < N; i++) nudged[i] = stepper.y[i] + 1e-6 * first * f[i];
          const past = new Float64Array(N);
          field(stepper.t + 1e-6 * first, nudged, past);
          probeEvals++;
          const size = (v: Float64Array) => v.reduce((s, x) => Math.max(s, Math.abs(x)), 0);
          stepper.least = Math.min(size(f), size(past)) * Math.abs(first);
          stepper.h = first;
          if (stepper.least > 0 && Number.isFinite(stepper.least)) continue;
        }
        if (status === 'accepted') {
          stepper.least = 0;
          drawnScales(false);
          records.push(stepper.t0, stepper.dt);
          stepper.interpolant(SCRATCH);
          for (let k = 0; k < 5 * N; k++) records.push(SCRATCH[k]);
          const seen = onStep?.(stepper.t0, stepper.dt, SCRATCH);
          if (seen === false || (typeof seen === 'object' && seen !== null)) {
            ended = stop(typeof seen === 'object' ? seen.stop : 'stop');
            break;
          }
          if (stepper.t === target) {
            ended = stop('end');
            break;
          }
          continue;
        }
        ended = stop(status === 'underflow' ? 'blow-up' : status);
        break;
      }
      out.evals += stepper.evals;
    }
    out.evals += probeEvals;
    probeEvals = 0;
    attempts += stepper.attempts;
    box.x0 = Math.min(box.x0, stepper.lo[0]);
    box.x1 = Math.max(box.x1, stepper.hi[0]);
    box.y0 = Math.min(box.y0, stepper.lo[1]);
    box.y1 = Math.max(box.y1, stepper.hi[1]);
    for (let i = 0; i < N; i++) {
      sLo[i] = Math.min(sLo[i], stepper.lo[i]);
      sHi[i] = Math.max(sHi[i], stepper.hi[i]);
    }
    const run = { records, stop: ended };
    if (target < 0) runs.backward = run;
    else runs.forward = run;
  }
  if (runs.backward) out.stops.push(runs.backward.stop);
  if (runs.forward) out.stops.push(runs.forward.stop);

  // How far each way it got; past a rest stop the state stays put.
  const reached = (run: Run | undefined, sign: number): number => {
    if (!run) return 0;
    const s = run.stop;
    if (s.reason === 'end' || s.reason === 'rest') return sign > 0 ? Infinity : -Infinity;
    return s.t;
  };
  const tLo = reached(runs.backward, -1);
  const tHi = reached(runs.forward, 1);
  const state = new Float64Array(N);
  /** The drawn point: the state's first two components, or `project`'s. */
  const point = new Float64Array(2);
  const draw = (tau: number) => {
    if (project) project(tau, state, point);
    else {
      point[0] = state[0];
      point[1] = state[1];
    }
  };
  /** The state at `tau` into `state`, inside what was integrated; false outside it. */
  const stateAt = (tau: number): boolean => {
    if (tau < tLo || tau > tHi) return false;
    if (tau === 0) {
      for (let i = 0; i < N; i++) state[i] = start[i];
      return true;
    }
    const run = tau > 0 ? runs.forward : runs.backward;
    const rec = run?.records ?? [];
    const steps = rec.length / RECORD;
    if (steps === 0) {
      for (let i = 0; i < N; i++) state[i] = start[i];
      return true;
    }
    // Binary search for the step whose span holds `tau` (|t| grows with the index).
    const mag = Math.abs(tau);
    let lo = 0;
    let hi = steps - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const end = Math.abs(rec[mid * RECORD] + rec[mid * RECORD + 1]);
      if (end < mag) lo = mid + 1;
      else hi = mid;
    }
    const at = lo * RECORD;
    const t0 = rec[at];
    const dt = rec[at + 1];
    // Past the last step (a rest stop): the state where it rested.
    const s = Math.min(1, Math.max(0, (tau - t0) / dt));
    evaluateInterpolant(rec, at + 2, N, s, state);
    return true;
  };

  if (times) {
    const xs: number[] = [];
    const ys: number[] = [];
    const states: Float64Array[] = [];
    for (const tau of times) {
      const ok = Number.isFinite(tau) && stateAt(tau);
      if (ok) draw(tau);
      xs.push(ok ? point[0] : NaN);
      ys.push(ok ? point[1] : NaN);
      states.push(ok ? Float64Array.from(state) : new Float64Array(N).fill(NaN));
    }
    out.at = { xs, ys, states };
    return out;
  }

  out.pointAt = (tau, to) => {
    const ok = stateAt(tau);
    if (ok) draw(tau);
    to[0] = ok ? point[0] : NaN;
    to[1] = ok ? point[1] : NaN;
  };

  // Vertices (V5): the drawn span, its ends exactly, each step split by its sagitta.
  const lo = Math.max(a, tLo);
  const hi = Math.min(b, tHi);
  if (!(lo <= hi)) return out;
  /** The drawn points' extent at the start and every step's end (with `project`). */
  const drawnExtent = (): [number, number] => {
    for (let i = 0; i < N; i++) state[i] = start[i];
    draw(0);
    let [x0, x1, y0, y1] = [point[0], point[0], point[1], point[1]];
    for (const run of [runs.backward, runs.forward]) {
      const rec = run?.records ?? [];
      for (let at = 0; at < rec.length; at += RECORD) {
        evaluateInterpolant(rec, at + 2, N, 1, state);
        draw(rec[at] + rec[at + 1]);
        if (!(Number.isFinite(point[0]) && Number.isFinite(point[1]))) continue;
        x0 = Math.min(x0, point[0]);
        x1 = Math.max(x1, point[0]);
        y0 = Math.min(y0, point[1]);
        y1 = Math.max(y1, point[1]);
      }
    }
    return [x1 - x0, y1 - y0];
  };
  /**
   * Pixels per unit along x and along y. A curve is drawn in a view
   * that fits it, so each axis is measured against the curve's own
   * extent along that axis: rays 200 km long that rise and fall 4 km
   * are as curved on screen as a circle, and measured against the
   * longer extent alone their turning points drew as corners. The
   * shorter extent counts as at least `1 / FLOW_VERTEX_ASPECT` of the
   * longer, so a nearly straight curve is not split to resolve a
   * wiggle no view of the whole curve would show.
   */
  const axisScales = (ex: number, ey: number, floorX: number, floorY: number): [number, number] => {
    const most = Math.max(ex, ey);
    if (!(most > 0 && Number.isFinite(most))) return [floorX, floorY];
    const least = most / FLOW_VERTEX_ASPECT;
    return [
      Math.max(floorX, SWEEP_PLOT_PX / Math.max(ex, least)),
      Math.max(floorY, SWEEP_PLOT_PX / Math.max(ey, least)),
    ];
  };
  const [extentX, extentY] = project ? drawnExtent() : [box.x1 - box.x0, box.y1 - box.y0];
  const [perUnitX, perUnitY] = axisScales(extentX, extentY, 0, 0);
  if (perUnitX > 0 && perUnitY > 0) out.scale = [perUnitX, perUnitY];
  /**
   * Per step, pixels per unit (ticket 1242). Across the whole curve's
   * extent, a trajectory that blows up (10¹¹ wide) or runs over many
   * views would draw the part a reader looks at with its step endpoints
   * alone. A step was integrated at the extent reached so far (V2), so
   * it is drawn at about that scale: `SWEEP_PLOT_PX` across
   * `FLOW_VERTEX_REACH` times this direction's extent from the start to
   * `FLOW_VERTEX_LOOKAHEAD` steps past the step (the lookahead keeps the
   * first steps, whose reach is their own size, from being split
   * finely), never coarser than across the whole extent. A curve that
   * fits the view keeps its vertices (D46's table: at most +7 %).
   */
  const scales = (rec: number[]): Float64Array => {
    const steps = rec.length / RECORD;
    const reach = new Float64Array(2 * steps);
    for (let i = 0; i < N; i++) state[i] = start[i];
    draw(0);
    let x0 = point[0];
    let x1 = point[0];
    let y0 = point[1];
    let y1 = point[1];
    for (let k = 0; k < steps; k++) {
      if (k + 1 < steps) {
        for (let i = 0; i < N; i++) state[i] = rec[(k + 1) * RECORD + 2 + i];
      } else {
        evaluateInterpolant(rec, k * RECORD + 2, N, 1, state);
      }
      draw(rec[k * RECORD] + rec[k * RECORD + 1]);
      if (point[0] < x0) x0 = point[0];
      if (point[0] > x1) x1 = point[0];
      if (point[1] < y0) y0 = point[1];
      if (point[1] > y1) y1 = point[1];
      reach[2 * k] = x1 - x0;
      reach[2 * k + 1] = y1 - y0;
    }
    const out = new Float64Array(2 * steps);
    for (let k = 0; k < steps; k++) {
      const ahead = 2 * Math.min(steps - 1, k + FLOW_VERTEX_LOOKAHEAD);
      const [sx, sy] = axisScales(
        FLOW_VERTEX_REACH * reach[ahead],
        FLOW_VERTEX_REACH * reach[ahead + 1],
        perUnitX,
        perUnitY
      );
      out[2 * k] = sx;
      out[2 * k + 1] = sy;
    }
    return out;
  };
  /** Keep the drawn point of `state` at `tau`, unless it repeats the last (at rest, an equilibrium). */
  const keep = (tau: number) => {
    draw(tau);
    if (!(Number.isFinite(point[0]) && Number.isFinite(point[1]))) return;
    const n = out.xs.length;
    if (n > 0 && out.xs[n - 1] === point[0] && out.ys[n - 1] === point[1]) return;
    out.ts.push(tau);
    out.xs.push(point[0]);
    out.ys.push(point[1]);
  };
  if (stateAt(lo)) keep(lo);
  /** Step `k`'s pieces (V5): `m` of them, each to a quarter pixel of sagitta. */
  const pieces = (rec: number[], at: number, perUnitX: number, perUnitY: number): number => {
    const t0 = rec[at];
    const dt = rec[at + 1];
    evaluateInterpolant(rec, at + 2, N, 0.5, state);
    draw(t0 + dt / 2);
    const mx = point[0];
    const my = point[1];
    // At s = 0 the state is the record's first numbers.
    for (let i = 0; i < N; i++) state[i] = rec[at + 2 + i];
    draw(t0);
    const ax = point[0];
    const ay = point[1];
    evaluateInterpolant(rec, at + 2, N, 1, state);
    draw(t0 + dt);
    const sx = (mx - (ax + point[0]) / 2) * perUnitX;
    const sy = (my - (ay + point[1]) / 2) * perUnitY;
    const sag = Math.sqrt(sx * sx + sy * sy);
    return Math.min(FLOW_MAX_PIECES, Math.max(1, Math.ceil(Math.sqrt(sag / FLOW_VERTEX_PX))));
  };
  /** The state at step-fraction `s` of the step at `at`, kept if `tau` is inside the drawn span. */
  const piece = (rec: number[], at: number, s: number, tau: number) => {
    if (!(tau > lo && tau < hi)) return;
    evaluateInterpolant(rec, at + 2, N, s, state);
    keep(tau);
  };
  // Backward steps, latest first in the records: in increasing t, the
  // last step first, each from its far end (s = 1) toward 0. A step's
  // s = 0 is the next step's s = 1, or the start.
  const back = runs.backward?.records ?? [];
  const backScales = scales(back);
  for (let at = back.length - RECORD; at >= 0; at -= RECORD) {
    const t0 = back[at];
    const dt = back[at + 1];
    const m = pieces(back, at, backScales[(2 * at) / RECORD], backScales[(2 * at) / RECORD + 1]);
    for (let j = m; j >= 1; j--) piece(back, at, j / m, j === m ? t0 + dt : t0 + (j / m) * dt);
  }
  if (0 > lo && 0 < hi) {
    for (let i = 0; i < N; i++) state[i] = start[i];
    keep(0);
  }
  const fwd = runs.forward?.records ?? [];
  const fwdScales = scales(fwd);
  for (let at = 0; at < fwd.length; at += RECORD) {
    const t0 = fwd[at];
    const dt = fwd[at + 1];
    const m = pieces(fwd, at, fwdScales[(2 * at) / RECORD], fwdScales[(2 * at) / RECORD + 1]);
    for (let j = 1; j <= m; j++) piece(fwd, at, j / m, j === m ? t0 + dt : t0 + (j / m) * dt);
  }
  if (hi > lo && stateAt(hi)) keep(hi);
  return out;
}

/** `y₋₁`, `F(y₋₁)`, `y₋₂`, `F(y₋₂)`: the sink test's secants. */
const HISTORY = new Float64Array(8);
const PROBE = new Float64Array(2);
const PROBE_STATE = new Float64Array(2);

/**
 * The step is capped near a sink (ticket 1280) once the linear model
 * bounds the motion left below this many pixels at `SWEEP_PLOT_PX`.
 */
export const FLOW_SINK_CAP_PX = 1;
/** Sink tests whose equilibrium is checked with the field, per direction, at most. */
export const FLOW_SINK_PROBES = 4;
/** Where between now (0) and the end (1) a sink's equilibrium is checked. */
const SINK_TIMES = [0, 0.382, 1];

/** A sink's linear model at the current state: its equilibrium and Jacobian. */
interface Sink {
  /** The eigenvalues of `σJ`: `re ± im·i` (spiral, `im > 0`) or `re ± im` (node, `im ≤ 0`, `−im` the half-gap). */
  re: number;
  im: number;
  /** The equilibrium `y* = y − J⁻¹F`. */
  x: number;
  y: number;
  /** `J⁻¹`, row-major. */
  inv: [number, number, number, number];
  /** Bound on how far the state can still move: `(G + 1) ‖y − y*‖`. */
  bound: number;
}

/**
 * The distance from the state `y` to a stable equilibrium of the
 * linearized field, if the secants of the last three states say there is
 * one (ticket 1180), and how far the state can still move toward or
 * around it.
 *
 * `J` is the secant Jacobian through `(y, F)` and the two states before
 * it in `history`: exact for a linear field, since each `F` is the field
 * at the integrated state itself. With `sign` the direction of time, the
 * flow is a sink when `σJ` has trace < 0 and determinant > 0. Then
 * `y(t) − y* = e^{σJt}(y − y*)`, and for a 2 × 2 matrix with eigenvalues
 * `a ± b` (`b` real or imaginary)
 * `e^{Kt} = e^{at}(cosh(bt) I + sinh(bt)/b M)`, `M = K − aI`. For a
 * spiral (`b = iω`) `M/ω` squares to `−I`, so `cos I + sin M/ω` turns
 * points along similar ellipses and `‖e^{Kt}‖ ≤ G = ‖M‖₂/ω` (1 for a
 * normal `K`); for a node `e^{at} sinh(bt)/b ≤ 1/(e(|a| − b))`, so
 * `G = 1 + ‖M‖₂/(e(|a| − b))`. The state stays within `(G + 1) ‖y − y*‖`
 * of where it is. `undefined` when the secants are
 * nearly parallel (they can't resolve `J`) or the flow is not a sink.
 */
function sinkDistance(
  y: Float64Array,
  f: Float64Array,
  history: Float64Array,
  sign: number
): Sink | undefined {
  const a0 = y[0] - history[0];
  const a1 = y[1] - history[1];
  const fa0 = f[0] - history[2];
  const fa1 = f[1] - history[3];
  const b0 = history[0] - history[4];
  const b1 = history[1] - history[5];
  const fb0 = history[2] - history[6];
  const fb1 = history[3] - history[7];
  const D = a0 * b1 - a1 * b0;
  // Secants within ~3° of parallel don't resolve the Jacobian.
  if (!(Math.abs(D) > 0.05 * Math.sqrt((a0 * a0 + a1 * a1) * (b0 * b0 + b1 * b1)))) {
    return undefined;
  }
  const j00 = (fa0 * b1 - fb0 * a1) / D;
  const j01 = (fb0 * a0 - fa0 * b0) / D;
  const j10 = (fa1 * b1 - fb1 * a1) / D;
  const j11 = (fb1 * a0 - fa1 * b0) / D;
  const trace = sign * (j00 + j11);
  const det = j00 * j11 - j01 * j10;
  if (!(trace < 0 && det > 0)) return undefined;
  const inv: [number, number, number, number] = [j11 / det, -j01 / det, -j10 / det, j00 / det];
  const dx = inv[0] * f[0] + inv[1] * f[1];
  const dy = inv[2] * f[0] + inv[3] * f[1];
  const dist = Math.sqrt(dx * dx + dy * dy);
  const a = trace / 2;
  const disc = a * a - det;
  const m00 = sign * j00 - a;
  const m11 = sign * j11 - a;
  // ‖M‖₂ of the 2 × 2 `M = K − aI`, from its Frobenius norm and determinant.
  const frob = m00 * m00 + j01 * j01 + j10 * j10 + m11 * m11;
  const mdet = m00 * m11 - sign * sign * j01 * j10;
  const norm = Math.sqrt((frob + Math.sqrt(Math.max(0, frob * frob - 4 * mdet * mdet))) / 2);
  const G =
    disc < 0 ? Math.max(1, norm / Math.sqrt(-disc)) : 1 + norm / (Math.E * (-a - Math.sqrt(disc)));
  const bound = (G + 1) * dist;
  if (!Number.isFinite(bound)) return undefined;
  return {
    re: a,
    im: disc < 0 ? Math.sqrt(-disc) : -Math.sqrt(disc),
    x: y[0] - dx,
    y: y[1] - dy,
    inv,
    bound,
  };
}

/**
 * `log |R(hλ)| − Re(hλ)/2`, `R` DP45's stability polynomial
 * `1 + z + z²/2 + z³/6 + z⁴/24 + z⁵/120 + z⁶/600` (the fifth-order
 * solution's, which the stepper keeps): above 0, a step of `h` damps the
 * mode `e^{λt}` at less than half its true rate.
 */
function underDamped(h: number, re: number, im: number): number {
  const x = h * re;
  const y = h * im;
  // Horner in complex arithmetic.
  let pr = 1 / 600;
  let pi = 0;
  for (const c of [1 / 120, 1 / 24, 1 / 6, 1 / 2, 1, 1]) {
    const qr = pr * x - pi * y + c;
    pi = pr * y + pi * x;
    pr = qr;
  }
  return 0.5 * Math.log(pr * pr + pi * pi) - x / 2;
}

/**
 * The largest step, at most `h`, on which DP45 damps each of the sink's
 * modes at no less than half its true rate (ticket 1280). Near the
 * imaginary axis DP45 amplifies, `|R(iy)| > 1` past `y ≈ 1`, so with weak
 * damping the error controller, free to grow the step as the state
 * shrinks, settles where the numerical amplification is 1: the state stops
 * decaying and hovers. Capped here, it keeps decaying to *at rest*. `h`
 * itself when it passes; else the bisected boundary below it.
 */
function sinkStepCap(sink: Sink, h: number): number {
  const modes: [number, number][] =
    sink.im > 0
      ? [[sink.re, sink.im]]
      : [
          [sink.re - sink.im, 0],
          [sink.re + sink.im, 0],
        ];
  let cap = h;
  for (const [re, im] of modes) {
    if (!(underDamped(cap, re, im) > 0)) continue;
    // From 0, where the true damping wins, to `cap`, where it does not.
    let lo = 0;
    let hi = cap;
    for (let k = 0; k < 40 && hi - lo > 1e-3 * hi; k++) {
      const mid = (lo + hi) / 2;
      if (underDamped(mid, re, im) > 0) hi = mid;
      else lo = mid;
    }
    cap = lo;
  }
  return cap;
}

/**
 * Whether the sink's equilibrium is one of the field's, now and for the
 * rest of the range: at a few times from `t` to `target`, the field at
 * `y*` moves the equilibrium by at most `tol`. This catches a linear
 * model the field's curvature spoils and a forced field whose
 * equilibrium moves with the time.
 */
function settled(field: Derivative, sink: Sink, t: number, target: number, tol: number): boolean {
  PROBE_STATE[0] = sink.x;
  PROBE_STATE[1] = sink.y;
  const [i00, i01, i10, i11] = sink.inv;
  for (const s of SINK_TIMES) {
    field(t + s * (target - t), PROBE_STATE, PROBE);
    const dx = i00 * PROBE[0] + i01 * PROBE[1];
    const dy = i10 * PROBE[0] + i11 * PROBE[1];
    if (!(Math.sqrt(dx * dx + dy * dy) <= tol)) return false;
  }
  return true;
}
