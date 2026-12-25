/**
 * The states of one `iterate`, `orbit` or `fold`, kept between reads
 * (ticket 2601). Member `k` of an orbit is the state after `k` steps, so a
 * kernel that draws all of them would take every member's steps from the
 * start: quadratic in the length. A kernel that reads several calls this
 * as `__orbit` instead of running a loop for each: the states so far are
 * kept, and a later member takes only the steps that are missing.
 */

import { stepCount } from '../analysis/type.js';
import type { StepCounter } from './steps.js';

/** A component of the state, as the kernel computes with it: a number, or a `{ re, im }` box. */
type Component = unknown;

/** Write the state after `s`, its steps so far `k`, to `out`; true where the condition stops it at `s`. */
export type OrbitStep = (s: readonly Component[], k: number, out: Component[]) => boolean;

/** The state after `count` steps; `NaN`s past `most` of them, or where it is no count (`stepCount`). */
export type OrbitStates = (count: number, most: number) => readonly Component[];

/**
 * The orbit of `start` under `step`. `id` names the step's code and
 * `reads` holds the value of everything it reads besides its state: with
 * the start, all that the states depend on. `none` is the state that says
 * there is none.
 */
export type OrbitReader = (
  step: OrbitStep,
  start: readonly Component[],
  id: string,
  reads: readonly unknown[],
  none: readonly Component[]
) => OrbitStates;

/** Orbits a reader keeps at most: those of a drag's trial position beside the drawn ones. */
const KEPT_ORBITS = 16;

interface Kept {
  id: string;
  /** The start, then what the step reads. */
  given: readonly unknown[];
  states: (readonly Component[])[];
  /** The condition held at the last state. */
  stopped: boolean;
}

/** The same number, real or complex, or the same anything else. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const [x, y] = [a, b] as { re?: unknown; im?: unknown }[];
  return typeof x.re === 'number' && Object.is(x.re, y.re) && Object.is(x.im, y.im);
}

export function createOrbitReader(steps: StepCounter): OrbitReader {
  /** The latest read last. */
  const kept: Kept[] = [];
  return (step, start, id, reads, none) => {
    const given = [...start, ...reads];
    const same = (o: Kept) =>
      o.id === id &&
      o.given.length === given.length &&
      o.given.every((v, i) => sameValue(v, given[i]));
    let k = kept.length - 1;
    while (k >= 0 && !same(kept[k])) k--;
    const orbit: Kept = k < 0 ? { id, given, states: [start], stopped: false } : kept[k];
    if (k < 0 || k < kept.length - 1) {
      if (k >= 0) kept.splice(k, 1);
      kept.push(orbit);
      if (kept.length > KEPT_ORBITS) kept.shift();
    }
    const { states } = orbit;
    return (count, most) => {
      const n = stepCount(count);
      if (!(n <= most)) {
        steps.past ||= n > most;
        return none;
      }
      const from = states.length - 1;
      if (n > from && !orbit.stopped) {
        if (steps.left <= 0) return none;
        for (let i = from; i < n; i++) {
          const next = new Array<Component>(start.length);
          if (step(states[i], i, next)) {
            orbit.stopped = true;
            break;
          }
          states.push(next);
        }
        // What was added, against the stage run's budget (ticket 2599).
        const added = states.length - 1 - from;
        if ((steps.left -= added) <= 0) steps.end(n);
      }
      return states[Math.min(n, states.length - 1)];
    };
  };
}
