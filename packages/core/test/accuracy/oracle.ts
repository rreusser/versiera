/**
 * The oracle of the accuracy batteries (ticket 2578): where a curve truly
 * is, pixel by pixel, from a JavaScript function in f64 by brute force,
 * and how ink differs from it. `battery.ts` scores the evaluator's
 * polylines with it; `spikes/accuracy-2026-12/oracle.mts` scores pictures.
 *
 * A `Ref` is `{ kind, f }` with `f` JavaScript source:
 *   explicit    `x => y`              a graph y = f(x)
 *   implicit    `(x, y) => v`         the zero set of f
 *   parametric  `t => [x, y]`, `t: [a, b]`
 *
 * It shares nothing with the samplers on purpose: no adaptive grid, no
 * budget. An explicit graph is refined between neighbors until they are
 * half a pixel apart or the gap is at f64's limit (then it is a jump and
 * nothing joins them); a column that cannot be resolved in `CAP`
 * evaluations is a band from its lowest to its highest value. An implicit
 * curve is a sign change on a lattice `sub` points per pixel, kept when
 * bisection finds a root rather than a pole.
 */

export interface Ref {
  kind: 'explicit' | 'implicit' | 'parametric';
  /** JavaScript source of the function. */
  f: string;
  t?: [number, number];
  /** Implicit: lattice points per pixel side (default 3). */
  sub?: number;
  /** Pixels a drawn pixel may be from the truth (default 2.5), and the truth from ink (default 2.5). */
  tol?: number;
}
export interface Frame {
  rect: { x: number; y: number; width: number; height: number };
  xRange: [number, number];
  yRange: [number, number];
  dpr: number;
}
/** Evaluations per pixel column of an explicit graph, and per parametric curve. */
const CAP = 10000;
const PARAMETRIC_CAP = 4_000_000;

/** The truth as a mask over the plot rect, in device pixels. */
export function truth(
  ref: Ref,
  frame: Frame
): { mask: Uint8Array; W: number; H: number; saturated: number } {
  const W = Math.round(frame.rect.width * frame.dpr);
  const H = Math.round(frame.rect.height * frame.dpr);
  const [x0, x1] = frame.xRange;
  const [y0, y1] = frame.yRange;
  const mask = new Uint8Array(W * H);
  const f = new Function(`return (${ref.f})`)();
  const rowOf = (y: number) => ((y1 - y) / (y1 - y0)) * H;
  const colOf = (x: number) => ((x - x0) / (x1 - x0)) * W;
  const mark = (c: number, r: number) => {
    const ci = Math.floor(c);
    const ri = Math.floor(r);
    if (ci >= 0 && ci < W && ri >= 0 && ri < H) mask[ri * W + ci] = 1;
  };
  let saturated = 0;
  if (ref.kind === 'explicit') {
    const g = (x: number) => {
      const v = f(x);
      return typeof v === 'number' ? v : NaN;
    };
    const N0 = 64;
    for (let c = 0; c < W; c++) {
      const xa = x0 + (c / W) * (x1 - x0);
      const xb = x0 + ((c + 1) / W) * (x1 - x0);
      let evals = 0;
      let lo = Infinity;
      let hi = -Infinity;
      const see = (r: number) => {
        if (r < lo) lo = r;
        if (r > hi) hi = r;
      };
      const stack: [number, number, number, number, number][] = [];
      let px = xa;
      let py = rowOf(g(xa));
      for (let i = 1; i <= N0; i++) {
        const x = i === N0 ? xb : xa + (i / N0) * (xb - xa);
        const r = rowOf(g(x));
        stack.push([px, py, x, r, 0]);
        px = x;
        py = r;
      }
      let capped = false;
      while (stack.length) {
        const [ax, ar, bx, br, depth] = stack.pop()!;
        const af = Number.isFinite(ar);
        const bf = Number.isFinite(br);
        if (!af && !bf) continue;
        if (af && bf) {
          if ((ar < -2 && br < -2) || (ar > H + 2 && br > H + 2)) continue;
          if (Math.abs(ar - br) <= 0.5) {
            mark(c, ar);
            mark(c, br);
            see(ar);
            see(br);
            continue;
          }
        }
        const mx = (ax + bx) / 2;
        if (depth >= 46 || mx === ax || mx === bx) {
          // A jump or a domain edge at f64's limit: the ends, nothing between.
          if (af) {
            mark(c, ar);
            see(ar);
          }
          if (bf) {
            mark(c, br);
            see(br);
          }
          continue;
        }
        if (++evals > CAP) {
          capped = true;
          if (af) see(ar);
          if (bf) see(br);
          continue;
        }
        const mr = rowOf(g(mx));
        stack.push([ax, ar, mx, mr, depth + 1], [mx, mr, bx, br, depth + 1]);
      }
      if (capped) {
        saturated++;
        for (let r = Math.max(0, Math.floor(lo)); r <= Math.min(H - 1, Math.floor(hi)); r++)
          mask[r * W + c] = 1;
      }
    }
  } else if (ref.kind === 'parametric') {
    const [ta, tb] = ref.t ?? [0, 1];
    const at = (t: number): [number, number] => {
      const p = f(t);
      return [colOf(p[0]), rowOf(p[1])];
    };
    const PIECES = 20000;
    type Span = [number, [number, number], number, [number, number], number];
    /** What is left to look at in each piece of `t`. */
    let open: Span[][] = [];
    let pt = ta;
    let pp = at(ta);
    for (let i = 1; i <= PIECES; i++) {
      const t = i === PIECES ? tb : ta + (i / PIECES) * (tb - ta);
      const p = at(t);
      open.push([[pt, pp, t, p, 0]]);
      pt = t;
      pp = p;
    }
    const out = (p: [number, number]): number =>
      (p[0] < -2 ? 1 : 0) | (p[0] > W + 2 ? 2 : 0) | (p[1] < -2 ? 4 : 0) | (p[1] > H + 2 ? 8 : 0);
    const ends = ([, a, , b]: Span): void => {
      if (Number.isFinite(a[0]) && Number.isFinite(a[1])) mark(a[0], a[1]);
      if (Number.isFinite(b[0]) && Number.isFinite(b[1])) mark(b[0], b[1]);
    };
    // In rounds, each an equal share of the budget per open piece: a curve
    // too long for the budget is then looked at evenly, not at one end of `t`.
    let left = PARAMETRIC_CAP;
    while (open.length > 0 && left > 0) {
      const share = Math.max(1, Math.min(400, Math.floor(left / open.length)));
      open = open.filter(stack => {
        let evals = 0;
        while (stack.length > 0 && evals < share) {
          const span = stack.pop()!;
          const [at0, a, bt0, b, depth] = span;
          const af = Number.isFinite(a[0]) && Number.isFinite(a[1]);
          const bf = Number.isFinite(b[0]) && Number.isFinite(b[1]);
          if (!af && !bf) continue;
          if (af && bf && out(a) & out(b)) continue;
          const mt = (at0 + bt0) / 2;
          const close = af && bf && Math.hypot(a[0] - b[0], a[1] - b[1]) <= 0.5;
          if (close || depth >= 46 || mt === at0 || mt === bt0) {
            ends(span);
            continue;
          }
          evals++;
          const m = at(mt);
          stack.push([at0, a, mt, m, depth + 1], [mt, m, bt0, b, depth + 1]);
        }
        left -= evals;
        return stack.length > 0;
      });
    }
    if (open.length > 0) saturated = 1;
    for (const stack of open) stack.forEach(ends);
  } else {
    const S = ref.sub ?? 3;
    const nx = W * S + 1;
    const ny = H * S + 1;
    const xs = Float64Array.from({ length: nx }, (_, i) => x0 + (i / (nx - 1)) * (x1 - x0));
    const ys = Float64Array.from({ length: ny }, (_, j) => y1 - (j / (ny - 1)) * (y1 - y0));
    const v = new Float64Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = f(xs[i], ys[j]);
    /** Whether the sign change of f between two points is a root (f shrinks toward it), not a pole. */
    const root = (
      ax: number,
      ay: number,
      av: number,
      bx: number,
      by: number,
      bv: number
    ): boolean => {
      if (av === 0 || bv === 0) return true;
      const start = Math.max(Math.abs(av), Math.abs(bv));
      for (let k = 0; k < 60; k++) {
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if ((mx === ax && my === ay) || (mx === bx && my === by)) break;
        const mv = f(mx, my);
        if (!Number.isFinite(mv)) return false;
        if (mv === 0) return true;
        if (mv > 0 === av > 0) [ax, ay, av] = [mx, my, mv];
        else [bx, by, bv] = [mx, my, mv];
      }
      // A root's bracket ends near 0; a jump's or a pole's does not shrink.
      // Not nearer than this: at f64's limit a step of x alone moves f by
      // a few thousandths of what a lattice step does (a unit circle at
      // 1e6, in a view 1e-4 wide).
      return Math.max(Math.abs(av), Math.abs(bv)) <= 0.05 * start;
    };
    const edge = (i0: number, j0: number, i1: number, j1: number) => {
      const a = v[j0 * nx + i0];
      const b = v[j1 * nx + i1];
      if (!Number.isFinite(a) || !Number.isFinite(b)) return;
      if (a === 0 || b === 0 || a > 0 !== b > 0) {
        if (!root(xs[i0], ys[j0], a, xs[i1], ys[j1], b)) return;
        // The crossing by linear interpolation, to pick the pixel.
        const s = a === b ? 0.5 : a / (a - b);
        mark((i0 + s * (i1 - i0)) / S - 1e-9, (j0 + s * (j1 - j0)) / S - 1e-9);
      }
    };
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (i + 1 < nx) edge(i, j, i + 1, j);
        if (j + 1 < ny) edge(i, j, i, j + 1);
      }
  }
  return { mask, W, H, saturated };
}

/** Ink per pixel of the plot rect, 0 to 1, for lines `lineWidth` CSS px wide, drawn from f64. */
export function strokeInk(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  breakBefore: readonly number[],
  frame: Frame,
  lineWidth = 2
): Float32Array {
  const W = Math.round(frame.rect.width * frame.dpr);
  const H = Math.round(frame.rect.height * frame.dpr);
  const [x0, x1] = frame.xRange;
  const [y0, y1] = frame.yRange;
  const ink = new Float32Array(W * H);
  const half = (lineWidth * frame.dpr) / 2;
  const pad = half + 1;
  const starts = new Set(breakBefore);
  for (let i = 1; i < xs.length; i++) {
    if (starts.has(i)) continue;
    let ax = ((xs[i - 1] - x0) / (x1 - x0)) * W;
    let ay = ((y1 - ys[i - 1]) / (y1 - y0)) * H;
    let bx = ((xs[i] - x0) / (x1 - x0)) * W;
    let by = ((y1 - ys[i]) / (y1 - y0)) * H;
    // Clip to the rect and a stroke's reach around it (Liang and Barsky).
    const dx = bx - ax;
    const dy = by - ay;
    let s0 = 0;
    let s1 = 1;
    const clip = (p: number, q: number): void => {
      if (p === 0) {
        if (!(q >= 0)) s1 = -1;
      } else if (p < 0) s0 = Math.max(s0, q / p);
      else s1 = Math.min(s1, q / p);
    };
    clip(-dx, ax + pad);
    clip(dx, W + pad - ax);
    clip(-dy, ay + pad);
    clip(dy, H + pad - ay);
    if (!(s0 <= s1)) continue;
    [ax, ay, bx, by] = [ax + s0 * dx, ay + s0 * dy, ax + s1 * dx, ay + s1 * dy];
    const ux = bx - ax;
    const uy = by - ay;
    const len2 = ux * ux + uy * uy;
    // Step along the longer side; across it, cover the stroke's reach.
    const steep = Math.abs(uy) > Math.abs(ux);
    const [m0, m1] = steep ? [ay, by] : [ax, bx];
    const across = pad * Math.SQRT2;
    const last = Math.min(steep ? H - 1 : W - 1, Math.floor(Math.max(m0, m1) + pad));
    for (let m = Math.max(0, Math.floor(Math.min(m0, m1) - pad)); m <= last; m++) {
      const s = m1 === m0 ? 0 : Math.min(1, Math.max(0, (m + 0.5 - m0) / (m1 - m0)));
      const at = steep ? ax + s * ux : ay + s * uy;
      const end = Math.min(steep ? W - 1 : H - 1, Math.floor(at + across));
      for (let n = Math.max(0, Math.floor(at - across)); n <= end; n++) {
        const c = steep ? n : m;
        const r = steep ? m : n;
        const px = c + 0.5 - ax;
        const py = r + 0.5 - ay;
        const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (px * ux + py * uy) / len2));
        const d = Math.hypot(px - t * ux, py - t * uy);
        const cover = Math.min(1, half + 0.5 - d);
        const k = r * W + c;
        if (cover > ink[k]) ink[k] = cover;
      }
    }
  }
  return ink;
}

export interface Score {
  /** Pixels the true curve passes through, and pixels with solid ink. */
  true: number;
  ink: number;
  /** True pixels with no ink within `tol`. */
  missing: number;
  /** True pixels with no ink on them: a band's holes, or a thin line a pixel off. */
  bare: number;
  /** Solid ink with no truth within `tol`. */
  extra: number;
  /** Columns (or curves) the truth ran out of evaluations on. */
  saturated: number;
}

/** Why a pixel counts, for a diff picture. */
export type Verdict = 'hit' | 'ink' | 'bare' | 'missing' | 'extra' | 'empty';

/** Ink against the truth, over the plot rect without a 3 px margin (a stroke is clipped at the edge). */
export function score(
  ink: Float32Array,
  t: ReturnType<typeof truth>,
  tol = 2.5,
  each?: (column: number, row: number, verdict: Verdict) => void
): Score {
  const { mask, W, H, saturated } = t;
  const R = Math.ceil(tol);
  const near = (a: ArrayLike<number>, c: number, r: number, min: number): boolean => {
    for (let dr = -R; dr <= R; dr++)
      for (let dc = -R; dc <= R; dc++) {
        if (dr * dr + dc * dc > tol * tol) continue;
        const cc = c + dc;
        const rr = r + dr;
        if (cc < 0 || cc >= W || rr < 0 || rr >= H) continue;
        if (a[rr * W + cc] > min) return true;
      }
    return false;
  };
  const out: Score = { true: 0, ink: 0, missing: 0, bare: 0, extra: 0, saturated };
  const M = 3;
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const real = mask[r * W + c] === 1;
      const d = ink[r * W + c];
      const inside = c >= M && c < W - M && r >= M && r < H - M;
      let verdict: Verdict = d > 0.2 ? (real ? 'hit' : 'ink') : real ? 'bare' : 'empty';
      if (real) {
        out.true++;
        if (inside && d <= 0.2) out.bare++;
        if (inside && d <= 0.2 && !near(ink, c, r, 0.2)) {
          out.missing++;
          verdict = 'missing';
        }
      }
      if (d > 0.5) {
        out.ink++;
        if (inside && !real && !near(mask, c, r, 0)) {
          out.extra++;
          verdict = 'extra';
        }
      }
      each?.(c, r, verdict);
    }
  return out;
}
