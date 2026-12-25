/**
 * Fredrik Johansson's phase colorings from Arb's `complex_plot` example
 * (ticket 2236; "New color functions", fredrikj.net, 2018-04-06). The
 * constants come from `examples/complex_plot.c`, whose header reads "This
 * file is public domain. Author: Fredrik Johansson."
 *
 * Two pieces:
 * - `ember`: Arb's mode 1, a blue/orange phase table, as a cyclic map of
 *   t in turns (white at t = 0, black at t = ½).
 * - the styles (modes 2–6): a color of a phase t in turns and a lightness
 *   l. HLS at (t, l, 0.8) (mode 0) is dodged by the ember color and
 *   averaged with it, then each channel is moved in its shadows,
 *   midtones and highlights (a color balance) and the result given back
 *   its HLS lightness.
 *
 * The same arithmetic is written once in JavaScript and once in WGSL;
 * `arb.test.ts` runs both.
 */

/** Arb's mode-1 table: position in half-turns (−1 to 1), then r, g, b. */
export const EMBER_STOPS: readonly (readonly [number, number, number, number])[] = [
  [-1.0, 0.0, 0.0, 0.0],
  [-0.95, 0.1, 0.2, 0.5],
  [-0.5, 0.0, 0.5, 1.0],
  [-0.05, 0.4, 0.8, 0.8],
  [0.0, 1.0, 1.0, 1.0],
  [0.05, 1.0, 0.9, 0.3],
  [0.5, 0.9, 0.5, 0.0],
  [0.95, 0.7, 0.1, 0.0],
  [1.0, 0.0, 0.0, 0.0],
];

/** A style's color balance: per channel r, g, b, its shadows, midtones and highlights. */
type Balance = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

/** The styles, Arb's modes 2–6, and their balances (mode 2 has none). */
export const PHASE_STYLES = {
  dodge: null,
  chrome: [
    [0.0, -0.5, 0.2],
    [0.0, 0.0, -0.1],
    [0.0, -1.0, -0.2],
  ],
  paint: [
    [0.0, -0.5, 0.2],
    [0.0, 0.5, -0.1],
    [0.0, -0.3, -1.0],
  ],
  ice: [
    [0.0, -0.5, -1.0],
    [0.0, -0.1, -0.67],
    [0.0, -0.55, -0.12],
  ],
  tomato: [
    [0.86, 0.0, 0.13],
    [0.57, 0.19, -0.52],
    [0.31, -0.3, -0.94],
  ],
} as const satisfies Record<string, Balance | null>;

export type PhaseStyle = keyof typeof PHASE_STYLES;

/** Each style's language function: `phase` + its name, capitalized. */
export const PHASE_STYLE_FUNCTIONS = Object.keys(PHASE_STYLES).map(
  s => `phase${s[0].toUpperCase()}${s.slice(1)}`
) as readonly `phase${Capitalize<PhaseStyle>}`[];

export function phaseStyleOf(fn: string): PhaseStyle | null {
  const i = (PHASE_STYLE_FUNCTIONS as readonly string[]).indexOf(fn);
  return i < 0 ? null : (Object.keys(PHASE_STYLES)[i] as PhaseStyle);
}

/** The balance's shadows, midtones and highlights each as one (r, g, b). */
export function balanceRows(style: PhaseStyle): [number[], number[], number[]] | null {
  const b = PHASE_STYLES[style];
  if (!b) return null;
  return [0, 1, 2].map(k => b.map(ch => ch[k])) as [number[], number[], number[]];
}

// ---- JavaScript ----

type Rgb = [number, number, number];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const fract = (x: number) => x - Math.floor(x);

/** The ember map at t in turns, taken into [0, 1). */
export function emberRgb(t: number): Rgb {
  const u = fract(t);
  const h = u <= 0.5 ? 2 * u : 2 * u - 2;
  for (let i = 1; i < EMBER_STOPS.length; i++) {
    const b = EMBER_STOPS[i];
    if (b[0] >= h) {
      const a = EMBER_STOPS[i - 1];
      const s = (h - a[0]) / (b[0] - a[0]);
      return [1, 2, 3].map(c => a[c] + (b[c] - a[c]) * s) as Rgb;
    }
  }
  return [0, 0, 0];
}

function hlsToRgb(h: number, l: number, s: number): Rgb {
  if (s === 0) return [l, l, l];
  const m2 = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const m1 = 2 * l - m2;
  const v = (hue: number) => {
    const x = fract(hue);
    if (x < 1 / 6) return m1 + (m2 - m1) * x * 6;
    if (x < 0.5) return m2;
    if (x < 2 / 3) return m1 + (m2 - m1) * (2 / 3 - x) * 6;
    return m1;
  };
  return [v(h + 1 / 3), v(h), v(h - 1 / 3)];
}

function rgbToHls([r, g, b]: Rgb): Rgb {
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = 0.5 * (lo + hi);
  const d = hi - lo;
  if (d === 0) return [0, l, 0];
  const s = l <= 0.5 ? d / (hi + lo) : d / (2 - hi - lo);
  let h = r === hi ? (g - b) / d : g === hi ? (b - r) / d + 2 : (r - g) / d + 4;
  h /= 6;
  if (h < 0) h += 1;
  return [h, l, s];
}

/** One channel moved by its own value's shadows, midtones and highlights. */
function balanceChannel(v: number, [sh, mid, hi]: readonly number[]): number {
  const a = 0.25;
  const b = 0.333;
  const scale = 0.7;
  const s = sh * clamp01((v - b) / -a + 0.5) * scale;
  const m = mid * clamp01((v - b) / a + 0.5) * clamp01((v + b - 1) / -a + 0.5) * scale;
  const h = hi * clamp01((v + b - 1) / a + 0.5) * scale;
  return clamp01(v + s + m + h);
}

/** A style's color at phase t (turns) and lightness l, alpha 1. */
export function phaseStyleRgb(style: PhaseStyle, t: number, l: number): Rgb {
  const L = clamp01(l);
  const base = hlsToRgb(fract(t), L, 0.8);
  const ember = emberRgb(t);
  const mixed = base.map((c, i) => 0.5 * c + 0.5 * clamp01(c / (1 - ember[i] + 1 / 256))) as Rgb;
  const b = PHASE_STYLES[style];
  if (!b) return mixed;
  const [, l0] = rgbToHls(mixed);
  const moved = mixed.map((c, i) => balanceChannel(c, b[i])) as Rgb;
  const [h2, , s2] = rgbToHls(moved);
  return hlsToRgb(h2, l0, s2);
}

// ---- WGSL ----

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

/** `color_arb_ember(t: f32) -> vec3f`: the map, t in turns. */
export const EMBER_WGSL = [
  'fn color_arb_ember(t: f32) -> vec3f {',
  '  let u = fract(t);',
  '  let h = select(2.0 * u - 2.0, 2.0 * u, u <= 0.5);',
  ...EMBER_STOPS.slice(1).map((b, i) => {
    const a = EMBER_STOPS[i];
    const v = (r: readonly number[]) => `vec3f(${r.slice(1).map(f).join(', ')})`;
    return `  if (h <= ${f(b[0])}) { return mix(${v(a)}, ${v(b)}, (h - ${f(a[0])}) / ${f(b[0] - a[0])}); }`;
  }),
  '  return vec3f(0.0);',
  '}',
].join('\n');

/**
 * `color_phaseStyle(t, l, shadows, midtones, highlights, balanced)`: the
 * styles' arithmetic; each balance row is (r, g, b), and `balanced` is
 * false for `dodge`. Needs `color_arb_ember`.
 */
export const PHASE_STYLE_WGSL = /* wgsl */ `fn color_arb_hls(h: f32, l: f32, s: f32) -> vec3f {
  let m2 = select(l + s - l * s, l * (1.0 + s), l <= 0.5);
  let m1 = 2.0 * l - m2;
  let x = fract(vec3f(h + 1.0 / 3.0, h, h - 1.0 / 3.0));
  let rise = m1 + (m2 - m1) * x * 6.0;
  let fall = m1 + (m2 - m1) * (2.0 / 3.0 - x) * 6.0;
  let v = select(select(select(vec3f(m1), fall, x < vec3f(2.0 / 3.0)), vec3f(m2), x < vec3f(0.5)), rise, x < vec3f(1.0 / 6.0));
  return select(v, vec3f(l), s == 0.0);
}
fn color_arb_toHls(c: vec3f) -> vec3f {
  let hi = max(max(c.r, c.g), c.b);
  let lo = min(min(c.r, c.g), c.b);
  let l = 0.5 * (lo + hi);
  let d = hi - lo;
  if (d == 0.0) { return vec3f(0.0, l, 0.0); }
  let s = select(d / (2.0 - hi - lo), d / (hi + lo), l <= 0.5);
  let h = select(select((c.r - c.g) / d + 4.0, (c.b - c.r) / d + 2.0, c.g == hi), (c.g - c.b) / d, c.r == hi) / 6.0;
  return vec3f(select(h, h + 1.0, h < 0.0), l, s);
}
fn color_phaseStyle(t: f32, l: f32, sh: vec3f, mid: vec3f, hi: vec3f, balanced: bool) -> vec4f {
  let L = clamp(l, 0.0, 1.0);
  let base = color_arb_hls(fract(t), L, 0.8);
  let ember = color_arb_ember(t);
  let mixed = 0.5 * base + 0.5 * clamp(base / (1.0 - ember + 1.0 / 256.0), vec3f(0.0), vec3f(1.0));
  if (!balanced) { return vec4f(mixed, 1.0); }
  let l0 = color_arb_toHls(mixed).y;
  let v = mixed;
  let s = sh * clamp((v - 0.333) / -0.25 + 0.5, vec3f(0.0), vec3f(1.0)) * 0.7;
  let m = mid * clamp((v - 0.333) / 0.25 + 0.5, vec3f(0.0), vec3f(1.0))
    * clamp((v + 0.333 - 1.0) / -0.25 + 0.5, vec3f(0.0), vec3f(1.0)) * 0.7;
  let h = hi * clamp((v + 0.333 - 1.0) / 0.25 + 0.5, vec3f(0.0), vec3f(1.0)) * 0.7;
  let moved = clamp(v + s + m + h, vec3f(0.0), vec3f(1.0));
  let hls = color_arb_toHls(moved);
  return vec4f(color_arb_hls(hls.x, l0, hls.z), 1.0);
}`;

/** The WGSL call for `style` at the `f32` expressions `t` and `l`. */
export function phaseStyleCallWgsl(style: PhaseStyle, t: string, l: string): string {
  const rows = balanceRows(style);
  const v = (r: number[]) => `vec3f(${r.map(f).join(', ')})`;
  if (!rows) return `color_phaseStyle(${t}, ${l}, vec3f(0.0), vec3f(0.0), vec3f(0.0), false)`;
  return `color_phaseStyle(${t}, ${l}, ${v(rows[0])}, ${v(rows[1])}, ${v(rows[2])}, true)`;
}
