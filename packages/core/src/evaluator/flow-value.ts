/**
 * `flow(F, p, t)` as a value (D52 §8, ticket 1347): the state the field
 * carries the start to in time `t`, by the same stepper and tolerance as a
 * trajectory (`integrate.ts`, D46). A kernel calls it as `__flow` where it
 * reads a flow.
 *
 * The value is read from the flow's **canonical trajectory** (D57, ticket
 * 2184): the accepted steps from the start at time 0, whose sizes never
 * depend on the time asked for. The first step is `FLOW_FIRST_STEP`, not
 * the shorter of it and the time, and no step is cut to land on the time
 * (a drawn trajectory does both). So the steps taken for one time serve
 * every other: a reader keeps them, reads a time inside them by binary
 * search and one interpolant, and adds steps for a later one. The number
 * is the one a fresh integration gives, bit for bit.
 */

import {
  createDP45,
  evaluateInterpolant,
  type Derivative,
  type DP45,
} from '@versiera/mathlib/numerics';
import {
  FLOW_FIRST_STEP,
  FLOW_MAX_STEPS,
  FLOW_RTOL,
  FLOW_STATE_WEIGHT,
  integrateTrajectory,
} from './integrate.js';
import { sameValue } from './orbit-value.js';

/** Trajectories a reader keeps at most, and the numbers in them (8 MB). */
const KEPT_TRAJECTORIES = 256;
const KEPT_NUMBERS = 1 << 20;

/** One direction from the start: its steps so far, each `t0`, `dt` and an interpolant of `5n` numbers. */
class Direction {
  readonly records: number[] = [];
  private readonly stepper: DP45;
  private readonly scratch: Float64Array;
  /** Why no step can be added: the integrator gave up, or used its attempts. */
  private ended: 'stopped' | 'cap' | undefined;
  /** Past the cap: the state by the end time it was integrated to. */
  private readonly beyond = new Map<number, Float64Array>();

  constructor(
    private readonly field: Derivative,
    private readonly start: Float64Array,
    private readonly sign: 1 | -1
  ) {
    const n = start.length;
    const pooled = Math.min(n, 2);
    this.scratch = new Float64Array(5 * n);
    this.stepper = createDP45(n, field, {
      rtol: FLOW_RTOL,
      pooled,
      maxAttempts: FLOW_MAX_STEPS,
    });
    for (let i = 0; i < pooled; i++) this.stepper.weight[i] = FLOW_STATE_WEIGHT;
    if (!this.stepper.reset(0, start, sign * FLOW_FIRST_STEP)) this.ended = 'stopped';
  }

  /** The state at `time`, which has this direction's sign. */
  at(time: number): Float64Array {
    const { stepper, records, scratch, sign } = this;
    const n = this.start.length;
    const reach = Math.abs(time);
    while (this.ended === undefined && Math.abs(stepper.t) < reach) {
      const status = stepper.step(sign * Infinity);
      if (status !== 'accepted') {
        this.ended = status === 'cap' ? 'cap' : 'stopped';
        break;
      }
      stepper.interpolant(scratch);
      records.push(stepper.t0, stepper.dt);
      for (let k = 0; k < scratch.length; k++) records.push(scratch[k]);
    }
    if (Math.abs(stepper.t) < reach) return this.past(time);
    const size = 2 + 5 * n;
    let lo = 0;
    let hi = records.length / size - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (Math.abs(records[mid * size] + records[mid * size + 1]) < reach) lo = mid + 1;
      else hi = mid;
    }
    const at = lo * size;
    const out = new Float64Array(n);
    evaluateInterpolant(records, at + 2, n, (time - records[at]) / records[at + 1], out);
    return out;
  }

  /**
   * A time the steps do not reach. Where the field ends (a blow-up, the edge
   * of its domain), the steps shrink toward that time and never land on it:
   * a time within rounding of it is integrated to, and one past it is
   * `NaN`. Past the cap, a state that came to rest (D46 V4) is still there:
   * the time is integrated to the next power of two, so that the times
   * past the cap share a few integrations and none depends on another.
   */
  private past(time: number): Float64Array {
    const reach = Math.abs(time);
    if (this.ended === 'stopped') {
      const near = Math.abs(time - this.stepper.t) <= 1e-9 * Math.max(1, reach);
      return near ? this.fresh(time) : new Float64Array(this.start.length).fill(NaN);
    }
    const end = this.sign * 2 ** Math.ceil(Math.log2(reach));
    if (!Number.isFinite(end)) return this.fresh(time);
    let state = this.beyond.get(end);
    if (state === undefined) this.beyond.set(end, (state = this.fresh(end)));
    return Float64Array.from(state);
  }

  private fresh(time: number): Float64Array {
    const r = integrateTrajectory(this.field, this.start, [0, 0], { times: [time] });
    return r.at?.states?.[0] ?? new Float64Array(this.start.length).fill(NaN);
  }
}

/** A flow's canonical trajectory, both ways from its start (D57 F1, F5). */
class Kept {
  /** The field of the latest read: the same numbers, read by a kernel run that is not over. */
  field: Derivative;
  private forward: Direction | undefined;
  private backward: Direction | undefined;
  private readonly start: Float64Array;

  constructor(
    field: Derivative,
    readonly id: string,
    start: ArrayLike<number>,
    readonly reads: readonly unknown[]
  ) {
    this.field = field;
    this.start = Float64Array.from(start);
  }

  matches(id: string, start: ArrayLike<number>, reads: readonly unknown[]): boolean {
    if (id !== this.id || start.length !== this.start.length) return false;
    for (let i = 0; i < start.length; i++) if (!Object.is(start[i], this.start[i])) return false;
    return reads.length === this.reads.length && reads.every((r, i) => sameValue(r, this.reads[i]));
  }

  /** The numbers kept. */
  get size(): number {
    return (this.forward?.records.length ?? 0) + (this.backward?.records.length ?? 0);
  }

  at(time: number): Float64Array {
    if (time === 0) return Float64Array.from(this.start);
    if (!Number.isFinite(time)) return new Float64Array(this.start.length).fill(NaN);
    const field: Derivative = (t, y, out) => this.field(t, y, out);
    const way =
      time > 0
        ? (this.forward ??= new Direction(field, this.start, 1))
        : (this.backward ??= new Direction(field, this.start, -1));
    return way.at(time);
  }
}

/**
 * The state at `time` of the flow of `field` from `start` at time 0: as
 * long as `start`, `NaN` where the trajectory does not reach `time`
 * (it blew up, or the field is undefined on the way).
 */
export function flowState(field: Derivative, start: ArrayLike<number>, time: number): Float64Array {
  return new Kept(field, '', start, []).at(time);
}

/**
 * `flowState` for one kernel, its trajectories kept between reads (D57).
 * `id` names the field's code, and `reads` holds the value of everything
 * the field reads besides its state: with the start, all the trajectory
 * depends on. A slider the field reads is a new trajectory; the time is not.
 */
export type FlowReader = (
  field: Derivative,
  start: ArrayLike<number>,
  time: number,
  id: string,
  reads: readonly unknown[]
) => Float64Array;

export function createFlowReader(): FlowReader {
  /** The latest read last. */
  let kept: Kept[] = [];
  let numbers = 0;
  return (field, start, time, id, reads) => {
    let k = kept.length - 1;
    while (k >= 0 && !kept[k].matches(id, start, reads)) k--;
    let entry: Kept;
    if (k < 0) {
      entry = new Kept(field, id, start, reads);
      kept.push(entry);
    } else {
      entry = kept[k];
      entry.field = field;
      if (k < kept.length - 1) {
        kept.splice(k, 1);
        kept.push(entry);
      }
    }
    const before = entry.size;
    const state = entry.at(time);
    numbers += entry.size - before;
    if (kept.length > KEPT_TRAJECTORIES || (numbers > KEPT_NUMBERS && kept.length > 1)) {
      // The older half goes at once, so that a sweep of starts does not
      // move the whole list on every read.
      kept = kept.slice(kept.length >> 1);
      numbers = kept.reduce((sum, e) => sum + e.size, 0);
    }
    return state;
  };
}
