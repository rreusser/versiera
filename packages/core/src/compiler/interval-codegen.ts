/**
 * Interval code for an implicit curve (performance spike, December 2026):
 * the stage's expression evaluated over a box instead of at a point.
 *
 * `intervalSource` returns the source of
 *
 *     (xa, xb, ya, yb, u) => boolean
 *
 * true only when the expression is proven to have no zero on the box
 * `[xa, xb] × [ya, yb]`. The contour (`contourZero`'s `noZero`) does not
 * evaluate the grid far from every box that may hold a zero.
 *
 * Two proofs, the second tried when the first fails:
 *
 * 1. The natural extension: each operation applied to bounds of its
 *    arguments. Its bounds on the expression exclude 0.
 * 2. The centered form: `f(p) = f(c) + ∇f(ξ) · (p − c)` for a point `ξ`
 *    of the box, `c` its center, so `|f(p) − f(c)| ≤ |∂f/∂x| rx + |∂f/∂y| ry`
 *    with the partial derivatives bounded over the box the same way. The
 *    natural extension treats two mentions of a variable as unrelated,
 *    so `(z − A) / (z − B)` is bounded loosely however flat it is; this
 *    error falls with the square of the box's size, not with the size.
 *
 * A proof, so every step errs wide:
 *
 * - A node the generator does not know (a conditional, a reduction, a
 *   function with no rule below) is unbounded. The box is not pruned;
 *   nothing is wrong. A root that is one makes no source. A complex
 *   value is a rectangle: bounds on its real and on its imaginary part.
 * - Where a function has no value on part of the box (`sqrt` of a
 *   negative, `log` of one), the first proof's bounds are over the part
 *   where it has: no zero is drawn where there is no value. The second
 *   needs a value and a bounded derivative on all of the box: a
 *   derivative is unbounded on a box that leaves the domain, crosses a
 *   pole or a jump (`floor`). Where a function has a corner (`abs`,
 *   `min`) its derivative is bounded by both sides': the inequality
 *   holds for a Lipschitz function.
 * - Where such a function is computed over the complex numbers it has a
 *   value outside its real domain too. Nothing is proven for a box that
 *   leaves the domain; inside it the value is the real one.
 * - Each operation's bounds move outward by a few units in the last
 *   place (`dn`, `up`), which covers rounding and the library functions'
 *   errors. A NaN bound becomes an infinite one.
 *
 * The rules read `Math`, not the registry: a registry function with a
 * rule here is the `Math` function of that name (`builtin-real.ts`),
 * which `intervalSource` checks by evaluating it.
 */

import type { Capable } from '../analysis/capability.js';
import type { DrawnProgram } from '../analysis/drawable.js';
import type { Node, NodeId } from '../analysis/ir.js';
import { LONG_CHAIN } from '../analysis/ir.js';
import type { Plan, SlotId, Stage } from '../analysis/plan.js';
import type { SlotLayout } from '../analysis/slot-layout.js';
import type { SymbolId } from '../analysis/symbols.js';
import type { OperationRegistry } from '@versiera/mathlib';

/**
 * The helpers every interval kernel closes over. A result is two numbers,
 * left in `L` and `H` so no call allocates.
 */
const PRELUDE = /* js */ `
  let L = 0, H = 0;
  const E = 4.5e-16, T = 5e-324, PI = Math.PI, TWO_PI = 2 * Math.PI, HALF_PI = Math.PI / 2;
  // Outward by about two units in the last place. NaN (and an infinity
  // on the wrong side) is unbounded.
  const dn = x => { const r = x - (Math.abs(x) * E + T); return r === r ? r : -Infinity; };
  const up = x => { const r = x + (Math.abs(x) * E + T); return r === r ? r : Infinity; };
  const all = () => { L = -Infinity; H = Infinity; };
  const add = (a, b, c, d) => { L = dn(a + c); H = up(b + d); };
  const mul = (a, b, c, d) => {
    let l, h;
    if (a >= 0) {
      if (c >= 0) { l = a * c; h = b * d; } else if (d <= 0) { l = b * c; h = a * d; } else { l = b * c; h = b * d; }
    } else if (b <= 0) {
      if (c >= 0) { l = a * d; h = b * c; } else if (d <= 0) { l = b * d; h = a * c; } else { l = a * d; h = a * c; }
    } else if (c >= 0) { l = a * d; h = b * d; }
    else if (d <= 0) { l = b * c; h = a * c; }
    else { l = Math.min(a * d, b * c); h = Math.max(a * c, b * d); }
    L = dn(l); H = up(h);
  };
  // c · [a, b], c a number.
  const scl = (c, a, b) => {
    if (c >= 0) { L = dn(c * a); H = up(c * b); } else { L = dn(c * b); H = up(c * a); }
  };
  // 1 / [a, b], over the part of it that is not 0.
  const inv = (a, b) => {
    if (a > 0 || b < 0) { L = dn(1 / b); H = up(1 / a); }
    else if (a === 0 && b > 0) { L = dn(1 / b); H = Infinity; }
    else if (b === 0 && a < 0) { L = -Infinity; H = up(1 / a); }
    else all();
  };
  // [a, b] ** n, n a non-negative integer.
  const ipow = (a, b, n) => {
    if (n === 0) { L = 1; H = 1; }
    else if (n === 1) { L = a; H = b; }
    else if (n === 2) {
      if (a >= 0) { L = dn(a * a); H = up(b * b); }
      else if (b <= 0) { L = dn(b * b); H = up(a * a); }
      else { const m = Math.max(-a, b); L = 0; H = up(m * m); }
    }
    else if (n % 2 === 1 || a >= 0) { L = dn(Math.pow(a, n)); H = up(Math.pow(b, n)); }
    else if (b <= 0) { L = dn(Math.pow(b, n)); H = up(Math.pow(a, n)); }
    else { L = 0; H = up(Math.pow(Math.max(-a, b), n)); }
  };
  // [a, b] ** p, p a positive non-integer: defined where the base is not negative.
  const rpow = (a, b, p) => {
    if (!(b >= 0)) { all(); return; }
    L = Math.max(0, dn(Math.pow(Math.max(a, 0), p))); H = up(Math.pow(b, p));
  };
  // An increasing function over [a, b] ∩ [lo, hi], its domain (closed or
  // not: outside it the function has no value, at an open end it is
  // unbounded and \`f\` returns the infinity).
  const inc = (f, a, b, lo, hi) => {
    if (!(b >= lo && a <= hi)) { all(); return; }
    L = dn(f(Math.max(a, lo))); H = up(f(Math.min(b, hi)));
  };
  const dec = (f, a, b, lo, hi) => {
    if (!(b >= lo && a <= hi)) { all(); return; }
    L = dn(f(Math.min(b, hi))); H = up(f(Math.max(a, lo)));
  };
  // An even function increasing in |x|.
  const even = (f, a, b) => {
    const m = Math.max(Math.abs(a), Math.abs(b));
    L = a <= 0 && b >= 0 ? dn(f(0)) : dn(f(Math.min(Math.abs(a), Math.abs(b))));
    H = up(f(m));
  };
  // Whether [a, b] holds a point c + k * period, with slack toward yes.
  const hits = (a, b, c, period) => {
    const s = 1e-9 * (1 + Math.abs(a) + Math.abs(b));
    return c + Math.ceil((a - s - c) / period) * period <= b + s;
  };
  const sin = (a, b) => {
    if (!(b - a < TWO_PI)) { L = -1; H = 1; return; }
    const p = Math.sin(a), q = Math.sin(b);
    L = hits(a, b, -HALF_PI, TWO_PI) ? -1 : Math.max(-1, dn(Math.min(p, q)));
    H = hits(a, b, HALF_PI, TWO_PI) ? 1 : Math.min(1, up(Math.max(p, q)));
  };
  const cos = (a, b) => {
    if (!(b - a < TWO_PI)) { L = -1; H = 1; return; }
    const p = Math.cos(a), q = Math.cos(b);
    L = hits(a, b, PI, TWO_PI) ? -1 : Math.max(-1, dn(Math.min(p, q)));
    H = hits(a, b, 0, TWO_PI) ? 1 : Math.min(1, up(Math.max(p, q)));
  };
  const tan = (a, b) => {
    if (!(b - a < PI) || hits(a, b, HALF_PI, PI)) { all(); return; }
    L = dn(Math.tan(a)); H = up(Math.tan(b));
  };

  // Derivatives: bounds of f′ over [a, b], unbounded unless f has a value
  // and a derivative on all of it.
  const neg = () => { const t = L; L = -H; H = -t; };
  const d_cos = (a, b) => { sin(a, b); neg(); };
  const d_tan = (a, b) => { tan(a, b); if (L === -Infinity || H === Infinity) return; ipow(L, H, 2); L = dn(1 + L); H = up(1 + H); };
  const d_log = (a, b, k) => { if (!(a > 0)) { all(); return; } L = dn(k / b); H = up(k / a); };
  const d_sqrt = (a, b) => { if (!(a > 0)) { all(); return; } L = dn(0.5 / Math.sqrt(b)); H = up(0.5 / Math.sqrt(a)); };
  const d_cbrt = (a, b) => {
    if (!(a > 0 || b < 0)) { all(); return; }
    const m = Math.cbrt(Math.min(Math.abs(a), Math.abs(b))), M = Math.cbrt(Math.max(Math.abs(a), Math.abs(b)));
    L = dn(1 / (3 * M * M)); H = up(1 / (3 * m * m));
  };
  const d_atan = (a, b) => { ipow(a, b, 2); const t = L; L = dn(1 / (1 + H)); H = up(1 / (1 + t)); };
  const d_tanh = (a, b) => { ipow(dn(Math.tanh(a)), up(Math.tanh(b)), 2); const t = L; L = Math.max(0, dn(1 - H)); H = up(1 - t); };
  const d_asinh = (a, b) => { ipow(a, b, 2); const t = L; L = dn(1 / Math.sqrt(1 + H)); H = up(1 / Math.sqrt(1 + t)); };
  const d_acosh = (a, b) => { if (!(a > 1)) { all(); return; } L = dn(1 / Math.sqrt(up(b * b) - 1)); H = up(1 / Math.sqrt(dn(a * a) - 1)); };
  // 1 / sqrt(1 − x²) inside (−1, 1).
  const d_asin = (a, b) => {
    if (!(a > -1 && b < 1)) { all(); return; }
    ipow(a, b, 2); const t = L; L = dn(1 / Math.sqrt(1 - t)); H = up(1 / Math.sqrt(1 - H));
  };
  const d_acos = (a, b) => { d_asin(a, b); neg(); };
  const d_atanh = (a, b) => {
    if (!(a > -1 && b < 1)) { all(); return; }
    ipow(a, b, 2); const t = L; L = dn(1 / (1 - t)); H = up(1 / (1 - H));
  };
  const d_abs = (a, b) => { L = a > 0 ? 1 : -1; H = b < 0 ? -1 : 1; };
  // A step function: flat on a box where it takes one value.
  const d_step = (f, a, b) => { if (f(a) === f(b)) { L = 0; H = 0; } else all(); };
  // p · [a, b] ** (p − 1), p not an integer: needs a positive base.
  const d_rpow = (a, b, p) => {
    if (!(a > 0)) { all(); return; }
    const s = Math.pow(a, p - 1), t = Math.pow(b, p - 1);
    scl(p, dn(Math.min(s, t)), up(Math.max(s, t)));
  };
  // n · [a, b] ** (n − 1), n a positive integer.
  const d_ipow = (a, b, n) => { ipow(a, b, n - 1); scl(n, L, H); };
`;

/** Bounds of a real function of one real argument, whose bounds are `a`, `b`. */
const UNARY: Readonly<Record<string, (a: string, b: string) => string>> = {
  sin: (a, b) => `sin(${a}, ${b})`,
  cos: (a, b) => `cos(${a}, ${b})`,
  tan: (a, b) => `tan(${a}, ${b})`,
  abs: (a, b) => `even(Math.abs, ${a}, ${b})`,
  cosh: (a, b) => `even(Math.cosh, ${a}, ${b})`,
  sqrt: (a, b) => `inc(Math.sqrt, ${a}, ${b}, 0, Infinity)`,
  log: (a, b) => `inc(Math.log, ${a}, ${b}, 0, Infinity)`,
  log2: (a, b) => `inc(Math.log2, ${a}, ${b}, 0, Infinity)`,
  log10: (a, b) => `inc(Math.log10, ${a}, ${b}, 0, Infinity)`,
  acosh: (a, b) => `inc(Math.acosh, ${a}, ${b}, 1, Infinity)`,
  asin: (a, b) => `inc(Math.asin, ${a}, ${b}, -1, 1)`,
  atanh: (a, b) => `inc(Math.atanh, ${a}, ${b}, -1, 1)`,
  acos: (a, b) => `dec(Math.acos, ${a}, ${b}, -1, 1)`,
  ...Object.fromEntries(
    // Increasing (not strictly: the steps too) on all of ℝ.
    ['exp', 'atan', 'sinh', 'tanh', 'asinh', 'cbrt', 'floor', 'ceil', 'round', 'sign'].map(name => [
      name,
      (a: string, b: string) => `inc(Math.${name}, ${a}, ${b}, -Infinity, Infinity)`,
    ])
  ),
};

/**
 * The real domains the rules above clip to. A default cell computes these
 * functions over the complex numbers, so past the domain one has a value,
 * not none, and a later step may make it real again: `sin(asin(3))` is 3
 * (ticket 2592).
 */
const CLIPPED: Readonly<Record<string, readonly [string, string]>> = {
  sqrt: ['0', 'Infinity'],
  log: ['0', 'Infinity'],
  log2: ['0', 'Infinity'],
  log10: ['0', 'Infinity'],
  acosh: ['1', 'Infinity'],
  asin: ['-1', '1'],
  acos: ['-1', '1'],
  atanh: ['-1', '1'],
};

/**
 * Bounds of the derivative of the same functions: the argument's bounds
 * `a`, `b` and the value's `l`, `h`.
 */
const DERIVATIVE: Readonly<Record<string, (a: string, b: string, l: string, h: string) => string>> =
  {
    sin: (a, b) => `cos(${a}, ${b})`,
    cos: (a, b) => `d_cos(${a}, ${b})`,
    tan: (a, b) => `d_tan(${a}, ${b})`,
    abs: (a, b) => `d_abs(${a}, ${b})`,
    cosh: (a, b) => `inc(Math.sinh, ${a}, ${b}, -Infinity, Infinity)`,
    sinh: (a, b) => `even(Math.cosh, ${a}, ${b})`,
    exp: (_a, _b, l, h) => `L = ${l}; H = ${h}`,
    sqrt: (a, b) => `d_sqrt(${a}, ${b})`,
    cbrt: (a, b) => `d_cbrt(${a}, ${b})`,
    log: (a, b) => `d_log(${a}, ${b}, 1)`,
    log2: (a, b) => `d_log(${a}, ${b}, Math.LOG2E)`,
    log10: (a, b) => `d_log(${a}, ${b}, Math.LOG10E)`,
    atan: (a, b) => `d_atan(${a}, ${b})`,
    tanh: (a, b) => `d_tanh(${a}, ${b})`,
    asinh: (a, b) => `d_asinh(${a}, ${b})`,
    acosh: (a, b) => `d_acosh(${a}, ${b})`,
    asin: (a, b) => `d_asin(${a}, ${b})`,
    acos: (a, b) => `d_acos(${a}, ${b})`,
    atanh: (a, b) => `d_atanh(${a}, ${b})`,
    ...Object.fromEntries(
      ['floor', 'ceil', 'round', 'sign'].map(name => [
        name,
        (a: string, b: string) => `d_step(Math.${name}, ${a}, ${b})`,
      ])
    ),
  };

/**
 * Bounds as expressions: two for a real value (low, high), four for a
 * complex one (its real part's, then its imaginary part's: a rectangle).
 */
type Bounds = readonly string[];
/** Bounds of a partial derivative; 0 is exactly zero (the value does not vary along the axis). */
type Slope = Bounds | 0;
/**
 * A node's value and its two partial derivatives, along the stage's axes.
 * `z` is its derivative as a holomorphic function of `x + iy`, when it is
 * one (a constant is): then the partials are `z` and `i z`, and a chain
 * of such functions bounds one slope, not two.
 */
interface Dual {
  v: Bounds;
  d: readonly [Slope, Slope];
  z?: Slope;
}

const ZERO = '(0)';
const ONE = '(1)';
const UNBOUNDED: Bounds = ['-Infinity', 'Infinity'];
const isPoint = (b: Bounds) => b.length === 2 && b[0] === b[1];
const isZero = (b: Bounds) => b.every(s => s === ZERO);
const isOne = (b: Bounds) => b.length === 2 && b[0] === ONE && b[1] === ONE;

/**
 * The interval kernel's source for a contour stage's expression, or
 * undefined when it could prove nothing (the root is not bounded) or the
 * stage is one the generator leaves alone (lifted roots). A family's
 * member is a slot its stage writes before each curve, so it is a point
 * here as a slider is (ticket 2602).
 */
export function intervalSource(
  stage: Extract<Stage, { kind: 'cpu-contour' }>,
  plan: Plan,
  program: DrawnProgram,
  offsets: SlotLayout['offsets'],
  registry: OperationRegistry
): string | undefined {
  if (stage.lifted && stage.lifted.length > 0) return undefined;
  const [ax, ay] = stage.axes;
  const { symbols } = program;
  const slotType = new Map(plan.slots.map(s => [s.id, s.type]));
  const symbolSlot = new Map<SymbolId, SlotId>();
  for (const slot of plan.slots) {
    if (slot.source.kind !== 'derived') symbolSlot.set(slot.source.symbol, slot.id);
  }
  /** The first proof's statements, and the statements the second adds (they read the first's). */
  const values: string[] = [];
  const slopes: string[] = [];
  let out = values;
  /** Emit what `make` emits into the second proof's statements. */
  const sloped = <R>(make: () => R): R => {
    const before = out;
    out = slopes;
    try {
      return make();
    } finally {
      out = before;
    }
  };
  let temps = 0;
  /** Run `call`, which leaves its result in `L`, `H`; name the two. */
  const take = (call: string): Bounds => {
    const k = temps++;
    out.push(`${call}; const l${k} = L, h${k} = H;`);
    return [`l${k}`, `h${k}`];
  };
  const point = (v: number): Bounds | null => {
    if (!Number.isFinite(v)) return null;
    const s = `(${Object.is(v, -0) ? '0' : String(v)})`;
    return [s, s];
  };
  const complexPoint = (v: { re: number; im: number }): Bounds | null => {
    const a = point(v.re);
    const b = point(v.im);
    return a && b ? [...a, ...b] : null;
  };
  /** A slot's entries are points; with none (NaN) nothing is proven. */
  const slot = (id: SlotId): Bounds | null => {
    const type = slotType.get(id);
    if (type !== 'real' && type !== 'complex') return null;
    const entry = (offset: number): Bounds => {
      const k = temps++;
      values.push(`const s${k} = u[${offset}]; if (s${k} !== s${k}) return false;`);
      return [`s${k}`, `s${k}`];
    };
    return type === 'real'
      ? entry(offsets[id])
      : [...entry(offsets[id]), ...entry(offsets[id] + 1)];
  };
  const constant = (v: Bounds | null): Dual | null => (v ? { v, d: [0, 0], z: 0 } : null);

  // Arithmetic on bounds, into whichever statements are being written.
  const re = (b: Bounds): Bounds => [b[0], b[1]];
  const im = (b: Bounds): Bounds => [b[2], b[3]];
  const negate = (b: Bounds): Bounds =>
    b.length === 2
      ? [`(-(${b[1]}))`, `(-(${b[0]}))`]
      : [`(-(${b[1]}))`, `(-(${b[0]}))`, `(-(${b[3]}))`, `(-(${b[2]}))`];
  /**
   * Two bounds from two expressions, each moved outward. Written out, not
   * called: a kernel is a few hundred of these and a call each is most
   * of its time.
   */
  const rounded = (low: string, high: string): Bounds => {
    const k = temps++;
    out.push(
      `let l${k} = ${low}; l${k} -= Math.abs(l${k}) * E + T; if (l${k} !== l${k}) l${k} = -Infinity;`,
      `let h${k} = ${high}; h${k} += Math.abs(h${k}) * E + T; if (h${k} !== h${k}) h${k} = Infinity;`
    );
    return [`l${k}`, `h${k}`];
  };
  /** The number a point written by `point` is, if `s` is one. */
  const literal = (s: string): number | undefined =>
    /^\(-?[0-9.e+-]+\)$/.test(s) ? Number(s.slice(1, -1)) : undefined;
  const realAdd = (a: Bounds, b: Bounds): Bounds =>
    isZero(a) ? b : isZero(b) ? a : rounded(`${a[0]} + ${b[0]}`, `${a[1]} + ${b[1]}`);
  /** `c · b`, `c` a point. */
  const scale = (c: string, b: Bounds): Bounds => {
    const value = literal(c);
    if (value === -1) return negate(b);
    if (value !== undefined) {
      return value >= 0
        ? rounded(`${c} * ${b[0]}`, `${c} * ${b[1]}`)
        : rounded(`${c} * ${b[1]}`, `${c} * ${b[0]}`);
    }
    const k = temps++;
    out.push(`const p${k} = ${c} * ${b[0]}, q${k} = ${c} * ${b[1]};`);
    return rounded(`${c} >= 0 ? p${k} : q${k}`, `${c} >= 0 ? q${k} : p${k}`);
  };
  const realMul = (a: Bounds, b: Bounds): Bounds => {
    // 0 · x is 0 and 1 · x is x wherever x has a value.
    if (isZero(a) || isZero(b)) return [ZERO, ZERO];
    if (isOne(a)) return b;
    if (isOne(b)) return a;
    if (isPoint(a)) return scale(a[0], b);
    if (isPoint(b)) return scale(b[0], a);
    const k = temps++;
    out.push(
      `const p${k} = ${a[0]} * ${b[0]}, q${k} = ${a[0]} * ${b[1]}, r${k} = ${a[1]} * ${b[0]}, t${k} = ${a[1]} * ${b[1]};`
    );
    return rounded(
      `Math.min(Math.min(p${k}, q${k}), Math.min(r${k}, t${k}))`,
      `Math.max(Math.max(p${k}, q${k}), Math.max(r${k}, t${k}))`
    );
  };
  const realSquare = (a: Bounds): Bounds => {
    const k = temps++;
    out.push(
      `const p${k} = ${a[0]} * ${a[0]}, q${k} = ${a[1]} * ${a[1]}, z${k} = ${a[0]} < 0 && ${a[1]} > 0;`
    );
    return rounded(`z${k} ? 0 : Math.min(p${k}, q${k})`, `Math.max(p${k}, q${k})`);
  };
  /** `a + b`, either of them real or complex. */
  const addBounds = (a: Bounds, b: Bounds): Bounds => {
    if (a.length === 2 && b.length === 2) return realAdd(a, b);
    if (a.length === 2) return [...realAdd(a, re(b)), ...im(b)];
    if (b.length === 2) return [...realAdd(re(a), b), ...im(a)];
    return [...realAdd(re(a), re(b)), ...realAdd(im(a), im(b))];
  };
  /** `a · b`: (p + qi)(r + si) = (pr − qs) + (ps + qr)i. */
  const mulBounds = (a: Bounds, b: Bounds): Bounds => {
    if (a.length === 2 && b.length === 2) return realMul(a, b);
    if (a.length === 2) return [...realMul(a, re(b)), ...realMul(a, im(b))];
    if (b.length === 2) return [...realMul(re(a), b), ...realMul(im(a), b)];
    return [
      ...realAdd(realMul(re(a), re(b)), negate(realMul(im(a), im(b)))),
      ...realAdd(realMul(re(a), im(b)), realMul(im(a), re(b))),
    ];
  };
  /** `|c|²` of a complex `c`. */
  const norm2 = (c: Bounds): Bounds => realAdd(realSquare(re(c)), realSquare(im(c)));
  /** `1 / c` = conj(c) / |c|², unbounded when the rectangle may hold 0. */
  const invComplex = (c: Bounds): Bounds => {
    const d = norm2(c);
    const k = temps++;
    out.push(
      `let rl${k} = -Infinity, rh${k} = Infinity, il${k} = -Infinity, ih${k} = Infinity;`,
      // conj(c) times the positive [a, b] = 1 / |c|².
      `if (${d[0]} > 0) { const a = dn(1 / ${d[1]}), b = up(1 / ${d[0]}); rl${k} = dn(${c[0]} * (${c[0]} >= 0 ? a : b)); rh${k} = up(${c[1]} * (${c[1]} >= 0 ? b : a)); il${k} = dn(-(${c[3]}) * (${c[3]} <= 0 ? a : b)); ih${k} = up(-(${c[2]}) * (${c[2]} <= 0 ? b : a)); }`
    );
    return [`rl${k}`, `rh${k}`, `il${k}`, `ih${k}`];
  };

  // The same on slopes, written into the second proof.
  const slopeAdd = (a: Slope, b: Slope): Slope =>
    a === 0 ? b : b === 0 ? a : sloped(() => addBounds(a, b));
  const slopeMul = (v: Bounds, d: Slope): Slope => (d === 0 ? 0 : sloped(() => mulBounds(v, d)));
  /** Both slopes of a value with slopes `d` through a function whose derivative there is `factor()`. */
  const chain = (d: Dual['d'], factor: () => Bounds): Dual['d'] => {
    if (d[0] === 0 && d[1] === 0) return [0, 0];
    const f = sloped(factor);
    return [slopeMul(f, d[0]), slopeMul(f, d[1])];
  };
  /** `i · d`. */
  const timesI = (d: Slope): Slope =>
    d === 0
      ? 0
      : d.length === 2
        ? [ZERO, ZERO, d[0], d[1]]
        : [`(-(${d[3]}))`, `(-(${d[2]}))`, d[0], d[1]];
  /** A value whose derivative in `x + iy` is `z`. */
  const holomorphic = (v: Bounds, z: Slope): Dual => ({ v, d: [z, timesI(z)], z });
  /** A value with these partials: holomorphic when they are 0, or 1 and i (it is `x + iy`). */
  const valued = (v: Bounds, d: Dual['d']): Dual => {
    if (d[0] === 0 && d[1] === 0) return { v, d, z: 0 };
    const [p, q] = d;
    if (p !== 0 && q !== 0 && isOne(p) && q.length === 4 && isZero(re(q)) && isOne(im(q))) {
      return { v, d, z: p };
    }
    return { v, d };
  };
  const dualAdd = (a: Dual, b: Dual): Dual => {
    const v = addBounds(a.v, b.v);
    if (a.z !== undefined && b.z !== undefined) return holomorphic(v, slopeAdd(a.z, b.z));
    return valued(v, [slopeAdd(a.d[0], b.d[0]), slopeAdd(a.d[1], b.d[1])]);
  };
  const dualMul = (a: Dual, b: Dual): Dual => {
    const v = mulBounds(a.v, b.v);
    const slope = (p: Slope, q: Slope) => slopeAdd(slopeMul(b.v, p), slopeMul(a.v, q));
    if (a.z !== undefined && b.z !== undefined) return holomorphic(v, slope(a.z, b.z));
    return valued(v, [slope(a.d[0], b.d[0]), slope(a.d[1], b.d[1])]);
  };
  /** `1 / a`: its slope is `−(1 / a)² a′`, unbounded with `1 / a`. */
  const dualInv = (a: Dual): Dual => {
    const v = a.v.length === 2 ? take(`inv(${a.v[0]}, ${a.v[1]})`) : invComplex(a.v);
    const factor = () => negate(v.length === 2 ? realSquare(v) : mulBounds(v, v));
    if (a.z !== undefined) return holomorphic(v, a.z === 0 ? 0 : slopeMul(sloped(factor), a.z));
    return valued(v, chain(a.d, factor));
  };

  /**
   * Whether the registry's real `name` is `Math`'s (a library may override
   * a built-in): the rules bound `Math`'s. Probed, since an operation
   * does not say where it came from.
   */
  const probed = new Map<string, boolean>();
  const isMath = (name: string, arity: number): boolean => {
    const key = `${name}/${arity}`;
    let ok = probed.get(key);
    if (ok === undefined) {
      const f = (Math as unknown as Record<string, unknown>)[name];
      const op = registry.findOperation(name, Array<'real'>(arity).fill('real'));
      const probes =
        arity === 1
          ? [[0.3], [-0.7], [2.5], [-3.5], [41.25]]
          : [
              [0.3, -2],
              [5, 1.5],
            ];
      ok =
        typeof f === 'function' &&
        op !== null &&
        probes.every(args =>
          Object.is(op.evaluate(...args), (f as (...xs: number[]) => number)(...args))
        );
      probed.set(key, ok);
    }
    return ok;
  };
  /** Whether the registry's complex `name` is the function the rule bounds, by the same probe. */
  const isComplex = (name: string, expected: (re: number, im: number) => number[]): boolean => {
    const key = `${name}/complex`;
    let ok = probed.get(key);
    if (ok === undefined) {
      const op = registry.findOperation(name, ['complex']);
      ok =
        op !== null &&
        [
          [0.3, -0.7],
          [-2.5, 1.25],
          [1.5, 4],
        ].every(([x, y]) => {
          const got = op.evaluate({ re: x, im: y }) as number | { re: number; im: number };
          const parts = typeof got === 'number' ? [got] : [got.re, got.im];
          const want = expected(x, y);
          return (
            parts.length === want.length &&
            parts.every((v, k) => Math.abs(v - want[k]) <= 1e-12 * (1 + Math.abs(want[k])))
          );
        });
      probed.set(key, ok);
    }
    return ok;
  };

  const done = new Map<string, Dual | null>();
  /** Definitions being inlined, against a cycle. */
  const inlining = new Set<SymbolId>();
  const dual = (node: Node<Capable>): Dual | null => {
    const hoisted = plan.hoisted[node.id as NodeId];
    const key = hoisted !== undefined ? `slot:${hoisted}` : `node:${node.hash}`;
    if (done.has(key)) return done.get(key)!;
    const b = hoisted !== undefined ? constant(slot(hoisted)) : compute(node);
    done.set(key, b);
    return b;
  };
  const compute = (node: Node<Capable>): Dual | null => {
    // Real and complex values. Not a real one computed over ℂ and read
    // where real: it has no value elsewhere, which these bounds do not track.
    const type = node.ann.type;
    if (type !== 'real' && type !== 'complex') return null;
    if (type === 'real' && node.ann.project && node.ann.project.length > 0) return null;
    switch (node.op) {
      case 'literal':
        if (typeof node.value === 'number') return constant(point(node.value));
        if (typeof node.value === 'object') return constant(complexPoint(node.value));
        return null;
      case 'ref': {
        const s = symbols.get(node.symbol);
        if (s.kind === 'axis') {
          if (s.id === ax) return { v: ['xa', 'xb'], d: [[ONE, ONE], 0] };
          if (s.id === ay) return { v: ['ya', 'yb'], d: [0, [ONE, ONE]] };
          return null;
        }
        if (s.kind === 'library-constant') {
          if (typeof s.value === 'number') return constant(point(s.value));
          if (typeof s.value === 'object') return constant(complexPoint(s.value));
          return null;
        }
        // A family's parameter is bound too, and has a slot.
        const read = symbolSlot.get(node.symbol);
        if (read !== undefined) return constant(slot(read));
        if (s.kind === 'bound') return null;
        const body = program.definitions.get(node.symbol);
        if (!body || inlining.has(node.symbol) || inlining.size >= LONG_CHAIN) return null;
        inlining.add(node.symbol);
        const b = dual(body);
        inlining.delete(node.symbol);
        return b;
      }
      case 'sum':
      case 'product': {
        const combine = node.op === 'sum' ? dualAdd : dualMul;
        let acc: Dual | undefined;
        for (const term of node.terms) {
          const t = dual(term);
          if (!t) return null;
          acc = acc ? combine(acc, t) : t;
        }
        return acc ?? null;
      }
      case 'power': {
        // Right-associative: a ** (b ** c).
        const terms = node.terms;
        const last = terms[terms.length - 1];
        let acc = dual(last);
        for (let k = terms.length - 2; k >= 0; k--) {
          const base = dual(terms[k]);
          if (!base || !acc || acc.v.length !== 2) return null;
          const literal = k === terms.length - 2 ? last : undefined;
          acc =
            base.v.length === 2
              ? power(base, acc, literal, type === 'complex')
              : complexPower(base, literal);
        }
        return acc;
      }
      case 'call': {
        const name = symbols.get(node.fn).name;
        const args: Dual[] = [];
        for (const arg of node.args) {
          const a = dual(arg);
          if (!a) return null;
          args.push(a);
        }
        const [a, b] = args;
        if (args.length === 1 && a.v.length === 4) return complexCall(name, a);
        if (args.some(arg => arg.v.length !== 2) || !isMath(name, args.length)) return null;
        if (args.length === 1 && Object.hasOwn(UNARY, name)) {
          if (type === 'complex' && Object.hasOwn(CLIPPED, name)) {
            const [lo, hi] = CLIPPED[name];
            values.push(`if (!(${a.v[0]} >= ${lo} && ${a.v[1]} <= ${hi})) return false;`);
          }
          const v = take(UNARY[name](a.v[0], a.v[1]));
          return valued(
            v,
            chain(a.d, () => take(DERIVATIVE[name](a.v[0], a.v[1], v[0], v[1])))
          );
        }
        if (args.length === 2 && (name === 'min' || name === 'max')) {
          // The slope is one argument's or the other's.
          const hull = (p: Slope, q: Slope): Slope => {
            if (p === 0 && q === 0) return 0;
            const s = p === 0 ? [ZERO, ZERO] : p;
            const t = q === 0 ? [ZERO, ZERO] : q;
            return [`Math.min(${s[0]}, ${t[0]})`, `Math.max(${s[1]}, ${t[1]})`];
          };
          return valued(
            [`Math.${name}(${a.v[0]}, ${b.v[0]})`, `Math.${name}(${a.v[1]}, ${b.v[1]})`],
            [hull(a.d[0], b.d[0]), hull(a.d[1], b.d[1])]
          );
        }
        return null;
      }
      default:
        return null;
    }
  };
  /** A real `base ** exp`; `literal` is the exponent's node when it is the chain's last term. */
  const power = (
    base: Dual,
    exp: Dual,
    literal: Node<Capable> | undefined,
    complex: boolean
  ): Dual => {
    const [a, b] = base.v;
    const p = literal && literal.op === 'literal' ? literal.value : undefined;
    if (typeof p === 'number' && Number.isFinite(p)) {
      const n = Math.abs(p);
      if (complex && !Number.isInteger(p)) values.push(`if (!(${a} >= 0)) return false;`);
      const positive: Dual = Number.isInteger(p)
        ? n === 0
          ? { v: [ONE, ONE], d: [0, 0], z: 0 }
          : n === 1
            ? base
            : valued(
                n === 2 ? realSquare(base.v) : take(`ipow(${a}, ${b}, ${n})`),
                chain(base.d, () =>
                  n === 2 ? scale('(2)', base.v) : take(`d_ipow(${a}, ${b}, ${n})`)
                )
              )
        : valued(
            take(`rpow(${a}, ${b}, ${n})`),
            chain(base.d, () => take(`d_rpow(${a}, ${b}, ${n})`))
          );
      return p >= 0 ? positive : dualInv(positive);
    }
    // A varying exponent: exp(e · log(b)) where the base is positive
    // throughout. Its slope is left unbounded.
    const k = temps++;
    if (complex) values.push(`if (!(${a} > 0)) return false;`);
    values.push(
      `if (${a} > 0) { inc(Math.log, ${a}, ${b}, 0, Infinity); mul(L, H, ${exp.v[0]}, ${exp.v[1]}); inc(Math.exp, L, H, -Infinity, Infinity); } else all();`,
      `const l${k} = L, h${k} = H;`
    );
    const flat = (d: Slope, e: Slope): Slope => (d === 0 && e === 0 ? 0 : UNBOUNDED);
    return valued([`l${k}`, `h${k}`], [flat(base.d[0], exp.d[0]), flat(base.d[1], exp.d[1])]);
  };
  /** A complex base to a small integer power; nothing else of a complex base is bounded. */
  const complexPower = (base: Dual, literal: Node<Capable> | undefined): Dual | null => {
    const p = literal && literal.op === 'literal' ? literal.value : undefined;
    if (typeof p !== 'number' || !Number.isInteger(p) || Math.abs(p) > 8) return null;
    if (p === 0) return { v: [ONE, ONE, ZERO, ZERO], d: [0, 0], z: 0 };
    let acc = base;
    for (let k = 1; k < Math.abs(p); k++) acc = dualMul(acc, base);
    return p > 0 ? acc : dualInv(acc);
  };
  /** A function of one complex argument. */
  const complexCall = (name: string, c: Dual): Dual | null => {
    const each = (f: (d: Bounds) => Bounds): Dual['d'] => [
      c.d[0] === 0 ? 0 : f(c.d[0]),
      c.d[1] === 0 ? 0 : f(c.d[1]),
    ];
    switch (name) {
      case 'abs': {
        if (!isComplex(name, (x, y) => [Math.sqrt(x * x + y * y)])) return null;
        const v = take(`inc(Math.sqrt, ${norm2(c.v).join(', ')}, 0, Infinity)`);
        // (re re′ + im im′) / |c| where |c| > 0, and never more than |c′|.
        const slope = (d: Bounds): Bounds =>
          sloped(() => {
            const dre = d.length === 2 ? d : re(d);
            const dim: Bounds = d.length === 2 ? [ZERO, ZERO] : im(d);
            const n = realAdd(realMul(re(c.v), dre), realMul(im(c.v), dim));
            const q = realMul(n, take(`inv(${v[0]}, ${v[1]})`));
            const k = temps++;
            out.push(
              `const m${k} = up(Math.hypot(Math.max(-(${dre[0]}), ${dre[1]}), Math.max(-(${dim[0]}), ${dim[1]})));`
            );
            return [`Math.max(${q[0]}, -m${k})`, `Math.min(${q[1]}, m${k})`];
          });
        return valued(v, each(slope));
      }
      case 're':
        if (!isComplex(name, x => [x])) return null;
        return valued(
          re(c.v),
          each(d => (d.length === 2 ? d : re(d)))
        );
      case 'im':
        if (!isComplex(name, (_, y) => [y])) return null;
        return valued(
          im(c.v),
          each(d => (d.length === 2 ? [ZERO, ZERO] : im(d)))
        );
      case 'conj': {
        if (!isComplex(name, (x, y) => [x, -y])) return null;
        const conj = (b: Bounds): Bounds => (b.length === 2 ? b : [...re(b), ...negate(im(b))]);
        return valued(conj(c.v), each(conj));
      }
      case 'exp': {
        if (!isComplex(name, (x, y) => [Math.exp(x) * Math.cos(y), Math.exp(x) * Math.sin(y)])) {
          return null;
        }
        const m = take(`inc(Math.exp, ${c.v[0]}, ${c.v[1]}, -Infinity, Infinity)`);
        const v = [
          ...realMul(m, take(`cos(${c.v[2]}, ${c.v[3]})`)),
          ...realMul(m, take(`sin(${c.v[2]}, ${c.v[3]})`)),
        ];
        if (c.z !== undefined) return holomorphic(v, slopeMul(v, c.z));
        return valued(
          v,
          each(d => sloped(() => mulBounds(v, d)))
        );
      }
      default:
        return null;
    }
  };

  const root = dual(program.node(stage.expr));
  if (!root) return undefined;
  // A complex expression is drawn by its real part where it is real and
  // has no value elsewhere (`contourKernel`), so a box where the real part
  // is never 0 holds no curve (ticket 2766).
  const value = re(root.v);
  const [gx, gy] = root.d.map(d => (d === 0 ? 0 : re(d)));
  // |∂f/∂x| rx + |∂f/∂y| ry, rounded up.
  const reach = [
    gx === 0 ? null : `up(up(0.5 * (xb - xa)) * Math.max(-(${gx[0]}), ${gx[1]}))`,
    gy === 0 ? null : `up(up(0.5 * (yb - ya)) * Math.max(-(${gy[0]}), ${gy[1]}))`,
  ].filter(s => s !== null);
  const indent = (lines: readonly string[], by: string) => lines.map(l => `${by}${l}`);
  return [
    '(() => {',
    PRELUDE,
    // The expression's bounds over a box, left in L and H.
    '  const bounds = (xa, xb, ya, yb, u) => {',
    ...indent(values, '    '),
    `    L = ${value[0]}; H = ${value[1]};`,
    '    return true;',
    '  };',
    '  return (xa, xb, ya, yb, u) => {',
    ...indent(values, '    '),
    `    if (${value[0]} > 0 || ${value[1]} < 0) return true;`,
    ...(reach.length === 0
      ? ['    return false;']
      : [
          ...indent(slopes, '    '),
          `    const e = up(${reach.join(' + ')});`,
          '    if (!(e < Infinity)) return false;',
          '    const cx = 0.5 * (xa + xb), cy = 0.5 * (ya + yb);',
          '    if (!bounds(cx, cx, cy, cy, u)) return false;',
          '    return dn(L - e) > 0 || up(H + e) < 0;',
        ]),
    '  };',
    '})()',
  ].join('\n');
}
