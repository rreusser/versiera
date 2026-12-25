/**
 * The color evaluator in JavaScript (D40 C4, C7; ticket 1974): a tree's
 * color from the library functions, with one rule for what is
 * undefined, and one clamp at the root. Its WGSL twin is
 * `colorFunctionWgsl` (`tree-wgsl.ts`); `tree-wgsl.test.ts` holds the two
 * equal.
 *
 * | Node | Color | Defined when |
 * | --- | --- | --- |
 * | `css` | its `rgba` | always |
 * | `map` | `mapColor(map, t)` | `t` is |
 * | `rgb`, `hsl`, `oklch` | the library function (alpha 1 when absent) | every leaf is |
 * | the three mixes | the library function of `a`, `b`, `t` | `a`, `b` and `t` all are |
 * | `gradient` | the mix of the segment's two stops | every stop and `t` are |
 * | `withAlpha` | the library function | the color and the alpha are |
 * | `lighten`, `darken` | the library function | the color and the amount are |
 * | `fallback` | `color` where it is defined, else `otherwise` | either is |
 *
 * A leaf is undefined when it is not finite (D40 C7).
 */

import { phaseStyleRgb } from './arb.js';
import { clampColor, type Rgba } from './css.js';
import { colorMapEntry, mapColor, mapColorInto } from './maps.js';
import {
  darken,
  GRADIENT_MIXES,
  gradientSegment,
  hsl,
  interpolateLinear,
  interpolateOklab,
  interpolateSRGB,
  lighten,
  oklch,
  rgb,
  withAlpha,
} from './operations.js';
import {
  LINEAR_SRGB_TO_LMS,
  LMS_TO_LINEAR_SRGB,
  LMS_TO_OKLAB,
  OKLAB_TO_LMS,
  linearToSrgb,
  srgbToLinear,
  type Mat3,
} from './spaces.js';
import { colorLeaves, type ColorTree } from './tree.js';

const SOURCES = { rgb, hsl, oklch } as const;
const MIXES = { interpolateOklab, interpolateSRGB, interpolateLinear } as const;

/**
 * A tree's color before the root's clamp, its leaves read by `read`;
 * `null` where it is undefined. Each leaf is read once, in `colorLeaves`
 * order, except under a node already known to be undefined.
 */
export function colorOfTree<L>(tree: ColorTree<L>, read: (leaf: L) => number): Rgba | null {
  return walk(tree, read);
}

/** A leaf's number, or `null` where it is not finite (D40 C7). */
function num<L>(leaf: L, read: (leaf: L) => number): number | null {
  const x = read(leaf);
  return Number.isFinite(x) ? x : null;
}

// Module-level, not closures made per call: `sampleColors` calls this
// once per sample.
function walk<L>(t: ColorTree<L>, read: (leaf: L) => number): Rgba | null {
  switch (t.op) {
    case 'css':
      return t.rgba;
    case 'map': {
      const x = num(t.t, read);
      return x === null ? null : mapColor(t.map, x);
    }
    case 'phaseStyle': {
      const x = num(t.t, read);
      const y = num(t.l, read);
      return x === null || y === null ? null : [...phaseStyleRgb(t.style, x, y), 1];
    }
    case 'rgb':
    case 'hsl':
    case 'oklch': {
      const c0 = num(t.channels[0], read);
      const c1 = num(t.channels[1], read);
      const c2 = num(t.channels[2], read);
      const a = t.alpha === undefined ? 1 : num(t.alpha, read);
      if (c0 === null || c1 === null || c2 === null || a === null) return null;
      return SOURCES[t.op](c0, c1, c2, a);
    }
    case 'interpolateOklab':
    case 'interpolateSRGB':
    case 'interpolateLinear': {
      const a = walk(t.a, read);
      const b = walk(t.b, read);
      const x = num(t.t, read);
      if (a === null || b === null || x === null) return null;
      return MIXES[t.op](a, b, x);
    }
    case 'gradient': {
      const stops: Rgba[] = [];
      let defined = true;
      for (const stop of t.stops) {
        const c = walk(stop, read);
        if (c === null) defined = false;
        else stops.push(c);
      }
      const x = num(t.t, read);
      if (!defined || x === null) return null;
      const { i, u } = gradientSegment(stops.length, x);
      return GRADIENT_MIXES[t.space](stops[i], stops[i + 1], u);
    }
    case 'withAlpha': {
      const c = walk(t.color, read);
      const a = num(t.alpha, read);
      return c === null || a === null ? null : withAlpha(c, a);
    }
    case 'lighten':
    case 'darken': {
      const c = walk(t.color, read);
      const k = num(t.amount, read);
      if (c === null || k === null) return null;
      return t.op === 'lighten' ? lighten(c, k) : darken(c, k);
    }
    case 'fallback':
      return walk(t.color, read) ?? walk(t.otherwise, read);
    case 'if': {
      const x = num(t.t, read);
      return x === null ? null : walk(x > 0.5 ? t.yes : t.no, read);
    }
  }
}

/** A tree's color, clamped; `null` where it is undefined (D40 C4, C7). */
export function evaluateColor(tree: ColorTree<number>): Rgba | null {
  const c = colorOfTree(tree, x => x);
  return c === null ? null : clampColor(c);
}

// ---- compiled once, run per sample (ticket 2021) ----

/**
 * A tree compiled for many samples: `run(values, out, o)` writes the
 * clamped color into `out[o..o+3]` and returns `true`, or returns
 * `false` where the color is undefined (and writes nothing). `values[k]`
 * is leaf `k`. It computes what `evaluateColor` does, with the same
 * arithmetic in the same order, but makes no array per sample: each node
 * writes into a buffer made when the tree is compiled. `evaluate.test.ts`
 * and `evaluator/color.test.ts` hold the two equal.
 */
export type CompiledColor = (values: Float64Array, out: Float32Array, o: number) => boolean;

/** A node: fills `c` (RGBA) from `v` and says whether it is defined. */
interface Node {
  readonly c: Float64Array;
  readonly f: (v: Float64Array) => boolean;
  /** It reads no leaf: `c` was computed when the tree was compiled. */
  readonly constant?: boolean;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** `out = m · (x, y, z)`, as `multiply` sums it. */
function mul(m: Mat3, x: number, y: number, z: number, out: Float64Array): void {
  const a = m[0][0] * x + m[0][1] * y + m[0][2] * z;
  const b = m[1][0] * x + m[1][1] * y + m[1][2] * z;
  out[2] = m[2][0] * x + m[2][1] * y + m[2][2] * z;
  out[0] = a;
  out[1] = b;
}

/** `srgbToOklab` into `out[0..2]`. */
function toOklab(r: number, g: number, b: number, out: Float64Array): void {
  mul(LINEAR_SRGB_TO_LMS, srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), out);
  mul(LMS_TO_OKLAB, Math.cbrt(out[0]), Math.cbrt(out[1]), Math.cbrt(out[2]), out);
}

/** `oklabToSrgb` into `out[0..2]`. */
function fromOklab(L: number, A: number, B: number, out: Float64Array): void {
  mul(OKLAB_TO_LMS, L, A, B, out);
  mul(LMS_TO_LINEAR_SRGB, out[0] ** 3, out[1] ** 3, out[2] ** 3, out);
  out[0] = linearToSrgb(out[0]);
  out[1] = linearToSrgb(out[1]);
  out[2] = linearToSrgb(out[2]);
}

/** A space a mix is computed in: into it, and back out (`premultipliedMix`'s `to`, `from`). */
interface MixSpace {
  to: (r: number, g: number, b: number, out: Float64Array) => void;
  from: (x: number, y: number, z: number, out: Float64Array) => void;
}

/** The space each mix is computed in. */
const SPACES: Record<'interpolateOklab' | 'interpolateSRGB' | 'interpolateLinear', MixSpace> = {
  interpolateOklab: { to: toOklab, from: fromOklab },
  interpolateSRGB: {
    to: (r, g, b, out) => ((out[0] = r), (out[1] = g), (out[2] = b), undefined),
    from: (r, g, b, out) => ((out[0] = r), (out[1] = g), (out[2] = b), undefined),
  },
  interpolateLinear: {
    to: (r, g, b, out) => (
      (out[0] = srgbToLinear(r)),
      (out[1] = srgbToLinear(g)),
      (out[2] = srgbToLinear(b)),
      undefined
    ),
    from: (r, g, b, out) => (
      (out[0] = linearToSrgb(r)),
      (out[1] = linearToSrgb(g)),
      (out[2] = linearToSrgb(b)),
      undefined
    ),
  },
};

/** A gradient's space as the mix that computes in it. */
const GRADIENT_SPACES = {
  oklab: SPACES.interpolateOklab,
  srgb: SPACES.interpolateSRGB,
  linear: SPACES.interpolateLinear,
} as const;

/** `n`'s color in `space`, premultiplied by its alpha (`premultipliedMix`'s `pa`, `pb`). */
function premultiply(space: MixSpace, n: Node, p: Float64Array): void {
  const q = n.c;
  space.to(q[0], q[1], q[2], p);
  p[0] = p[0] * q[3];
  p[1] = p[1] * q[3];
  p[2] = p[2] * q[3];
}

/**
 * `premultipliedMix`, step by step, into `c`: `a` and `b` the two colors
 * (for their alphas), `pa` and `pb` them premultiplied in `space`, `x`
 * the unclamped t.
 */
function mixInto(
  space: MixSpace,
  a: Float64Array,
  b: Float64Array,
  pa: Float64Array,
  pb: Float64Array,
  x: number,
  c: Float64Array
): void {
  const k = clamp01(x);
  const alpha = a[3] + (b[3] - a[3]) * k;
  const d = Math.max(alpha, 1e-6);
  space.from(
    (pa[0] + (pb[0] - pa[0]) * k) / d,
    (pa[1] + (pb[1] - pa[1]) * k) / d,
    (pa[2] + (pb[2] - pa[2]) * k) / d,
    c
  );
  c[3] = alpha;
}

/** Compile `tree` (its leaves numbered as `colorLeaves` lists them) once, to run per sample. */
export function compileColorTree(tree: ColorTree<number>): CompiledColor {
  const root = compileNode(tree);
  return (v, out, o) => {
    if (!root.f(v)) return false;
    const c = root.c;
    out[o] = clamp01(c[0]);
    out[o + 1] = clamp01(c[1]);
    out[o + 2] = clamp01(c[2]);
    out[o + 3] = clamp01(c[3]);
    return true;
  };
}

/** `hslToSrgb`'s channel `n`. */
function hslChannel(n: number, h: number, l: number, m: number): number {
  const q = (n + h) % 12;
  return l - m * Math.max(-1, Math.min(q - 3, 9 - q, 1));
}

function compileNode(t: ColorTree<number>): Node {
  const c = new Float64Array(4);
  // A subtree that reads no leaf (`color('white')`, a mix of two named
  // colors) is the same at every sample: computed here, once.
  if (colorLeaves(t).length === 0) {
    const k = walk(t, () => NaN);
    if (k === null) return { c, f: () => false, constant: true };
    c.set(k);
    return { c, f: () => true, constant: true };
  }
  switch (t.op) {
    case 'css': {
      c.set(t.rgba);
      return { c, f: () => true };
    }
    case 'map': {
      const entry = colorMapEntry(t.map);
      const k = t.t;
      if (!entry) return { c, f: () => false };
      return {
        c,
        f: v => {
          const x = v[k];
          if (!Number.isFinite(x)) return false;
          mapColorInto(entry, x, c);
          return true;
        },
      };
    }
    case 'phaseStyle': {
      const { style, t: kt, l: kl } = t;
      return {
        c,
        f: v => {
          const x = v[kt];
          const y = v[kl];
          if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
          c.set(phaseStyleRgb(style, x, y));
          c[3] = 1;
          return true;
        },
      };
    }
    case 'rgb':
    case 'hsl':
    case 'oklch': {
      const [k0, k1, k2] = t.channels;
      const ka = t.alpha;
      const op = t.op;
      return {
        c,
        f: v => {
          const c0 = v[k0];
          const c1 = v[k1];
          const c2 = v[k2];
          const a = ka === undefined ? 1 : v[ka];
          if (
            !Number.isFinite(c0) ||
            !Number.isFinite(c1) ||
            !Number.isFinite(c2) ||
            !Number.isFinite(a)
          ) {
            return false;
          }
          if (op === 'rgb') {
            c[0] = c0;
            c[1] = c1;
            c[2] = c2;
          } else if (op === 'hsl') {
            // `hslToSrgb([h, max(0, s), l])`.
            const h = (((c0 % 360) + 360) % 360) / 30;
            const s = Math.max(0, c1);
            const l = c2;
            const m = s * Math.min(l, 1 - l);
            c[0] = hslChannel(0, h, l, m);
            c[1] = hslChannel(8, h, l, m);
            c[2] = hslChannel(4, h, l, m);
          } else {
            // `oklabToSrgb(lchToLab([L, C, h]))`.
            const h = (c2 * Math.PI) / 180;
            fromOklab(c0, c1 * Math.cos(h), c1 * Math.sin(h), c);
          }
          c[3] = clamp01(a);
          return true;
        },
      };
    }
    case 'interpolateOklab':
    case 'interpolateSRGB':
    case 'interpolateLinear': {
      const A = compileNode(t.a);
      const B = compileNode(t.b);
      const kt = t.t;
      const space = SPACES[t.op];
      // Each color in the mix's space, premultiplied; a constant one once, here.
      const pa = new Float64Array(3);
      const pb = new Float64Array(3);
      if (A.constant) premultiply(space, A, pa);
      if (B.constant) premultiply(space, B, pb);
      return {
        c,
        f: v => {
          if (!A.f(v) || !B.f(v)) return false;
          const x = v[kt];
          if (!Number.isFinite(x)) return false;
          if (!A.constant) premultiply(space, A, pa);
          if (!B.constant) premultiply(space, B, pb);
          mixInto(space, A.c, B.c, pa, pb, x, c);
          return true;
        },
      };
    }
    case 'gradient': {
      const stops = t.stops.map(compileNode);
      const kt = t.t;
      const space = GRADIENT_SPACES[t.space];
      // Each stop in the space, premultiplied; a constant one once, here.
      const p = stops.map(() => new Float64Array(3));
      stops.forEach((n, j) => n.constant && premultiply(space, n, p[j]));
      return {
        c,
        f: v => {
          for (let j = 0; j < stops.length; j++) if (!stops[j].f(v)) return false;
          const x = v[kt];
          if (!Number.isFinite(x)) return false;
          // `gradientSegment`, inline: no object per sample.
          const g = clamp01(x) * (stops.length - 1);
          const i = Math.min(Math.floor(g), stops.length - 2);
          const u = g - i;
          const A = stops[i];
          const B = stops[i + 1];
          if (!A.constant) premultiply(space, A, p[i]);
          if (!B.constant) premultiply(space, B, p[i + 1]);
          mixInto(space, A.c, B.c, p[i], p[i + 1], u, c);
          return true;
        },
      };
    }
    case 'withAlpha': {
      const C = compileNode(t.color);
      const ka = t.alpha;
      return {
        c,
        f: v => {
          if (!C.f(v)) return false;
          const a = v[ka];
          if (!Number.isFinite(a)) return false;
          c[0] = C.c[0];
          c[1] = C.c[1];
          c[2] = C.c[2];
          c[3] = clamp01(a);
          return true;
        },
      };
    }
    case 'lighten':
    case 'darken': {
      const C = compileNode(t.color);
      const kk = t.amount;
      const sign = t.op === 'lighten' ? 1 : -1;
      return {
        c,
        f: v => {
          if (!C.f(v)) return false;
          const amount = v[kk];
          if (!Number.isFinite(amount)) return false;
          // `lighten(c, k)`; `darken` is `lighten(c, -k)`.
          const k = sign === 1 ? amount : -amount;
          const alpha = C.c[3];
          toOklab(C.c[0], C.c[1], C.c[2], c);
          fromOklab(c[0] + k, c[1], c[2], c);
          c[3] = alpha;
          return true;
        },
      };
    }
    case 'fallback': {
      const C = compileNode(t.color);
      const O = compileNode(t.otherwise);
      return {
        c,
        f: v => {
          const from = C.f(v) ? C : O.f(v) ? O : null;
          if (from === null) return false;
          c.set(from.c);
          return true;
        },
      };
    }
    case 'if': {
      const N = compileNode(t.no);
      const Y = compileNode(t.yes);
      const kt = t.t;
      return {
        c,
        f: v => {
          const x = v[kt];
          if (!Number.isFinite(x)) return false;
          const from = x > 0.5 ? Y : N;
          if (!from.f(v)) return false;
          c.set(from.c);
          return true;
        },
      };
    }
  }
}
