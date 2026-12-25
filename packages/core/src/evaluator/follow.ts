/**
 * Members of a set followed along a continuous parameter (ticket 2564).
 *
 * `{ r : 0 <= t <= 1, r in roots(z^2 + t) }` is one curve per member, but
 * a set has no order: `roots` gives its members sorted, and at some `t`
 * two of them swap places. Joined by position, a curve would jump from one
 * root to the other there. `followMembers` finds, at any `t`, which member
 * continues each curve, so the curves are the same set joined correctly.
 *
 * It keeps *knots*, parameters where every curve's member is settled, on a
 * uniform grid. From one knot to the next each curve takes the member
 * nearest to where it was. That is trusted when no curve moved more than
 * `CONFIDENT` of the distance between it and any other, and the members
 * nearest to where the step before was taking them are the same; otherwise
 * the interval is halved. Two members that meet (a double root at `t0`, where
 * they part as ±√(t − t0)) fail the test at every step across `t0`, and
 * pass it on either side with steps in proportion to the distance from
 * `t0`, so halving closes in on it. At `MAX_DEPTH` the curves go to the
 * members nearest to where their last step was taking them: both ways of
 * joining are continuous there, and this one carries a crossing straight on.
 * So do curves that leave a knot where they met exactly.
 */

/** A member may move this share of its distance from the others in one step. */
const CONFIDENT = 0.3;
/** How many times an interval between knots is halved at most. */
const MAX_DEPTH = 24;
/** Members closer than this, relative to their size, are the same: either may go on. */
const SAME = 1e-12;

export interface FollowOptions {
  /** Members of the set. */
  count: number;
  /** Numbers per member. */
  width: number;
  /** Intervals of the uniform grid. */
  grid: number;
  /** Evaluations of the whole set to settle the knots with, the grid included. */
  budget: number;
}

interface Knot {
  t: number;
  /** Each curve's member's numbers, curve after curve. */
  at: Float64Array;
  /** Each curve's member. */
  order: Int32Array;
}

/**
 * Follow the members of a set over `range`. `members(t, out)` writes all
 * of them, `width` numbers each. The result gives each curve's member at
 * `t`; curve `k` starts as member `k`.
 */
export function followMembers(
  members: (t: number, out: Float64Array) => void,
  range: readonly [number, number],
  { count: n, width, grid, budget }: FollowOptions
): (t: number) => Int32Array {
  const [lo, hi] = range;
  let spent = 0;
  const read = (t: number): Float64Array => {
    const out = new Float64Array(n * width).fill(NaN);
    members(t, out);
    spent++;
    return out;
  };
  const distance = (a: Float64Array, i: number, b: Float64Array, j: number): number => {
    let d = 0;
    for (let c = 0; c < width; c++) d += (a[i * width + c] - b[j * width + c]) ** 2;
    return Math.sqrt(d);
  };
  const size = (a: Float64Array, i: number): number => {
    let d = 0;
    for (let c = 0; c < width; c++) d += a[i * width + c] ** 2;
    return Math.sqrt(d);
  };

  /** Each curve's member among `raw`: the nearest to `want`, the closest pairs first. */
  const match = (want: Float64Array, raw: Float64Array): Int32Array => {
    const order = new Int32Array(n).fill(-1);
    const taken = new Uint8Array(n);
    // Mostly each curve has its own nearest member, and that is all of it.
    let clash = false;
    for (let i = 0; i < n; i++) {
      let best = Infinity;
      for (let j = 0; j < n; j++) {
        const d = distance(want, i, raw, j);
        if (d < best) {
          best = d;
          order[i] = j;
        }
      }
      if (order[i] < 0 || taken[order[i]]) clash = true;
      else taken[order[i]] = 1;
    }
    if (!clash) return order;
    order.fill(-1);
    taken.fill(0);
    const pairs: [number, number, number][] = [];
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const d = distance(want, i, raw, j);
        if (Number.isFinite(d)) pairs.push([d, i, j]);
      }
    }
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    for (const [, i, j] of pairs) {
      if (order[i] >= 0 || taken[j]) continue;
      order[i] = j;
      taken[j] = 1;
    }
    // A member with no value (a root lost with the leading coefficient)
    // goes to a curve without one, in order.
    let free = 0;
    for (let i = 0; i < n; i++) {
      if (order[i] >= 0) continue;
      while (taken[free]) free++;
      order[i] = free;
      taken[free] = 1;
    }
    return order;
  };
  const placed = (raw: Float64Array, order: Int32Array): Float64Array => {
    const at = new Float64Array(n * width);
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < width; c++) at[i * width + c] = raw[order[i] * width + c];
    }
    return at;
  };
  /**
   * Whether two curves could have been exchanged between `a` and `b`. Two
   * at one place in `b` could not; two that leave one place in `a` (`tie`)
   * go on as they came.
   */
  const exchange = (a: Float64Array, b: Float64Array): 'no' | 'tie' | 'maybe' => {
    const moved = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      moved[i] = distance(a, i, b, i);
      // Without a value at one end only: where it comes or goes is in between.
      if (Number.isNaN(moved[i]) && Number.isNaN(size(a, i)) !== Number.isNaN(size(b, i))) {
        return 'maybe';
      }
    }
    let tie = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const before = distance(a, i, a, j);
        const after = distance(b, i, b, j);
        const same = SAME * (size(a, i) + size(b, i));
        if (after <= same) continue;
        if (before <= same) tie = true;
        else if (Math.max(moved[i], moved[j]) > CONFIDENT * Math.min(before, after)) return 'maybe';
      }
    }
    return tie ? 'tie' : 'no';
  };

  const start = read(lo);
  const knots: Knot[] = [{ t: lo, at: start, order: Int32Array.from({ length: n }, (_, k) => k) }];
  /** Where the last step was taking the curves, at `t`, carried on for `most` such steps. */
  const ahead = (t: number, most = Infinity): Float64Array => {
    const last = knots[knots.length - 1];
    const before = knots[knots.length - 2];
    const want = last.at.slice();
    if (!before) return want;
    const on = Math.min(most, (t - last.t) / (last.t - before.t));
    for (let k = 0; k < want.length; k++) {
      const to = want[k] + on * (want[k] - before.at[k]);
      if (Number.isFinite(to)) want[k] = to;
    }
    return want;
  };
  /** Whether two ways of joining differ by more than members at one place. */
  const exchanged = (p: Int32Array, q: Int32Array, raw: Float64Array): boolean =>
    p.some((j, i) => j !== q[i] && distance(raw, j, raw, q[i]) > SAME * 2 * size(raw, j));
  const advance = (t: number, raw: Float64Array, depth: number): void => {
    const last = knots[knots.length - 1];
    const order = match(last.at, raw);
    let onward = match(ahead(t), raw);
    let found = exchange(last.at, placed(raw, order));
    if (found === 'tie') found = exchange(last.at, placed(raw, onward));
    // A step from ±a to ∓a over a crossing looks like no step at all.
    else if (found === 'no' && exchanged(order, onward, raw)) found = 'maybe';
    const mid = last.t + (t - last.t) / 2;
    if (found === 'maybe') {
      if (depth < MAX_DEPTH && spent < budget && mid > last.t && mid < t) {
        advance(mid, read(mid), depth + 1);
        advance(t, raw, depth + 1);
        return;
      }
      onward = match(ahead(t, 2), raw);
    }
    knots.push({ t, at: placed(raw, onward), order: onward });
  };
  if (hi > lo) {
    for (let k = 1; k <= grid; k++) {
      const t = k === grid ? hi : lo + ((hi - lo) * k) / grid;
      advance(t, read(t), 0);
    }
  }

  const known = new Map<number, Int32Array>(knots.map(k => [k.t, k.order]));
  const want = new Float64Array(n * width);
  return (t: number): Int32Array => {
    const hit = known.get(t);
    if (hit) return hit;
    let a = 0;
    let b = knots.length - 1;
    while (b - a > 1) {
      const m = (a + b) >> 1;
      if (knots[m].t <= t) a = m;
      else b = m;
    }
    const p = knots[a];
    const q = knots[b];
    const s = q.t > p.t ? Math.min(1, Math.max(0, (t - p.t) / (q.t - p.t))) : 0;
    for (let k = 0; k < want.length; k++) {
      const v = p.at[k] + s * (q.at[k] - p.at[k]);
      want[k] = Number.isFinite(v) ? v : Number.isFinite(p.at[k]) ? p.at[k] : q.at[k];
    }
    const order = match(want, read(t));
    known.set(t, order);
    return order;
  };
}
