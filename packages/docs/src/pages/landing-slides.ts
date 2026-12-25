/**
 * The landing page's plots (ticket 2625), as data: the hero's slides,
 * each a gallery cover with a rule for how it moves, and the two plots
 * of the sections below. Pure, so the unit tests load it without the
 * page.
 *
 * A slide is not a copy of its example. `heroDefinition` derives it from
 * the example as written (notes and title cells dropped, axes and frame
 * hidden, no pan or zoom), so a slide cannot fall behind its example. One
 * whose example does too much for a cover brings its own `cells`.
 *
 * Every plot here moves the same way: one **control point** in data
 * coordinates. Left alone it wanders along `wander(t)`; while the
 * pointer is over the plot it follows the pointer. One with more than
 * two numbers follows with its first two, and the rest keep to the path. `values(c, t)` turns
 * the control point into the plot's live values (`Plot.setValue`).
 */

export type Vec = readonly [number, number];
/** A live value, as `Plot.setValue` takes it. */
export type LiveValue = number | Vec | readonly Vec[];

/** Reads a live value by its cell's name. */
export type Get = (name: string) => LiveValue | undefined;

/** A control point: a position in the plane for most plots, any list of numbers for one that is not followed. */
export type Control = readonly number[];

export interface Motion {
  /** Where the control point is `t` seconds in, with nobody near. */
  wander(t: number): Control;
  /**
   * The plot's live values for control point `c`, by cell name. `get`
   * reads one as it is now, for a value the motion writes only part of.
   */
  values(c: Control, t: number, get?: Get): Record<string, LiveValue>;
  /**
   * The control point that gives the plot's live values as they are
   * now (`get` reads one). After a drag the motion goes on from it,
   * once the pointer has left the plot.
   */
  where?(get: Get): Control | null;
  /**
   * The pointer does not lead the control point: it holds it still
   * while over the plot, whose points are there to be dragged.
   */
  hold?: boolean;
}

/** A slide of the hero. One without `wander` and `values` has no control point: only its own clock moves it, and its points are dragged. */
export interface HeroSlide extends Partial<Motion> {
  /** The gallery example it shows. */
  slug: string;
  /** The center of the picture and half its extent, in data units: what the hero's view is fitted to. */
  focus: { x: number; y: number; r: number };
  /** Drawn in place of the example's own cells, in the example's style. */
  cells?: readonly unknown[];
  /** Display properties of the example's points, over the ones it gives them. */
  points?: Readonly<Record<string, unknown>>;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const TAU = 2 * Math.PI;

/** The point at radius `get(r)` and angle `get(t)` about `(0, oy)`. */
const polar =
  (r: string, t: string, oy = 0) =>
  (get: Get): Control | null => {
    const [radius, angle] = [get(r), get(t)];
    return typeof radius === 'number' && typeof angle === 'number'
      ? [radius * Math.cos(angle), oy + radius * Math.sin(angle)]
      : null;
  };

/** The point `get(name)`. */
const point =
  (name: string) =>
  (get: Get): Control | null => {
    const p = get(name);
    return Array.isArray(p) && p.length === 2 ? [p[0], p[1]] : null;
  };

/** `c` pulled inside the circle of radius `max` about `(ox, oy)`. */
function within(c: Control, max: number, ox = 0, oy = 0): Vec {
  const dx = c[0] - ox;
  const dy = c[1] - oy;
  const r = Math.hypot(dx, dy);
  return r <= max ? [c[0], c[1]] : [ox + (dx * max) / r, oy + (dy * max) / r];
}

/** The sites of the Voronoi example, as it writes them, and the one that moves. */
const SITES: readonly Vec[] = [
  [-3.6, 2.1],
  [2.743, 3.198],
  [3.9, 1.6],
  [-2.2, -2.4],
  [1.3, -0.6],
  [4.2, -3],
];
const MOVING_SITE = 4;
/** How near the moving site comes to another, so that the pointer can always take hold of that one. */
const SITE_GAP = 0.45;

const sitesNow = (get?: Get): readonly Vec[] => {
  const sites = get?.('S');
  return Array.isArray(sites) && sites.length === SITES.length ? (sites as readonly Vec[]) : SITES;
};

/**
 * The elliptic curve's slide. The plane is two colors, by parity: they
 * swap across the curve and again across the line, so the three points
 * the two share are where four regions meet.
 */
const ELLIPTIC_CELLS: readonly unknown[] = [
  { value: 'P', display: { 'point-color': '#d8402c' } },
  { value: 'Q', display: { 'point-color': '#3f8f4a' } },
  { value: 'P := (0.85, -0.55)', editable: true },
  { value: 'Q := (-1.6, 0.35)', editable: true },
  { value: '(xP, yP) := P' },
  { value: '(xQ, yQ) := Q' },
  { value: 'a := ((yP^2 - xP^3) - (yQ^2 - xQ^3)) / (xP - xQ)' },
  { value: 'b := yP^2 - xP^3 - a * xP' },
  { value: 'curve(x, y) := x^3 + a * x + b - y^2' },
  { value: 'chord(x, y) := (yQ - yP) * (x - xP) - (y - yP) * (xQ - xP)' },
  { value: 'chord(x, y) = 0', display: { 'line-color': '#1f1c2c', 'line-width': 3 } },
  { value: 'curve(x, y) = 0', display: { 'line-color': '#1f1c2c', 'line-width': 4 } },
  {
    value: 'if(curve(x, y) * chord(x, y) > 0, 1, 0)',
    display: {
      'scalar-field-color':
        'interpolateSRGB(rgb(0.937, 0.757, 0.310), rgb(0.184, 0.435, 0.604), @value)',
      'scalar-field-contour-opacity': 0,
      'scalar-field-legend': false,
    },
  },
];

/** How near in x the elliptic curve's P comes to Q: far enough to leave Q to be dragged. */
const ELLIPTIC_GAP = 0.35;

export const HERO_SLIDES: readonly HeroSlide[] = [
  {
    // The control point's x is that of N, where the ray from the origin meets y = 2a = 4.
    slug: 'witch-of-agnesi',
    focus: { x: 0, y: 2, r: 3.4 },
    wander: t => [5.2 * Math.sin(0.42 * t + 0.5), 4],
    // N = (2a cot(θ / 2), 2a): the ray to it is at the angle θ / 2.
    values: c => ({ theta: clamp(2 * Math.atan2(4, c[0]), 0.35, TAU - 0.35) }),
    where: get => {
      const theta = get('theta');
      return typeof theta === 'number' ? [4 / Math.tan(theta / 2), 4] : null;
    },
  },
  {
    // The control point is the vertex A of the hyperbolic triangle.
    slug: 'poincare-disk',
    focus: { x: 0, y: 0, r: 1.04 },
    wander: t => [0.3 + 0.3 * Math.cos(0.47 * t), 0.35 + 0.3 * Math.sin(0.47 * t)],
    values: c => {
      const [x, y] = within(c, 0.9);
      return { a_r: Math.hypot(x, y), a_t: Math.atan2(y, x) };
    },
    where: polar('a_r', 'a_t'),
  },
  {
    // The control point is where the tiling's center has been slid to.
    slug: 'hyperbolic-tiling',
    focus: { x: 0, y: 0, r: 1.04 },
    wander: t => [0.42 * Math.cos(0.3 * t + 1), 0.42 * Math.sin(0.3 * t + 1)],
    values: c => {
      const [x, y] = within(c, 0.93);
      return { r: Math.hypot(x, y), theta: Math.atan2(y, x) };
    },
    where: polar('r', 'theta'),
  },
  {
    // The control point is the middle site; the others stay where they are, or were dragged to.
    slug: 'voronoi-sites',
    focus: { x: 0, y: -0.15, r: 4.4 },
    wander: t => [0.6 + 2.1 * Math.sin(0.43 * t), -0.3 + 1.5 * Math.sin(0.61 * t + 0.8)],
    values: (c, _t, get) => {
      const sites = sitesNow(get);
      let at: Vec = [clamp(c[0], -4.6, 4.6), clamp(c[1], -3.7, 3.4)];
      for (const [i, [x, y]] of sites.entries()) {
        const d = Math.hypot(at[0] - x, at[1] - y);
        if (i === MOVING_SITE || d >= SITE_GAP) continue;
        const k = SITE_GAP / d;
        at = d > 0 ? [x + (at[0] - x) * k, y + (at[1] - y) * k] : [x - SITE_GAP, y];
      }
      return { S: sites.map((site, i) => (i === MOVING_SITE ? at : site)) };
    },
    where: get => sitesNow(get)[MOVING_SITE],
  },
  {
    // The control point is w, the point the Möbius map sends the center to.
    slug: 'steiner-chain',
    focus: { x: 0, y: 0, r: 1.04 },
    wander: t => [0.4 * Math.cos(0.5 * t), 0.4 * Math.sin(0.5 * t + 0.6) * Math.cos(0.13 * t)],
    values: c => {
      const [x, y] = within(c, 0.85);
      return { w_r: Math.hypot(x, y), w_t: Math.atan2(y, x) };
    },
    where: polar('w_r', 'w_t'),
  },
  {
    // The control point is a vertex of the triangle whose shadows are the cubic's roots.
    slug: 'cubic-roots-triangle',
    // Rings: the example's background inside a white border, without a handle's dark edge.
    points: {
      'point-color': '#2f7f99',
      'point-line-color': '#ffffff',
      'point-line-width': 3,
      'point-halo-width': 0,
    },
    focus: { x: 0, y: 2.35, r: 3.9 },
    wander: t => {
      const R = 2.1 + 0.35 * Math.sin(0.31 * t);
      return [R * Math.cos(0.36 * t - 0.4), 3.302 + R * Math.sin(0.36 * t - 0.4)];
    },
    values: c => ({
      R: clamp(Math.hypot(c[0], c[1] - 3.302), 0.4, 2.7),
      theta: Math.atan2(c[1] - 3.302, c[0]),
    }),
    where: polar('R', 'theta', 3.302),
  },
  {
    // The control point is the vertex A.
    slug: 'nine-point-circle',
    focus: { x: 1.55, y: 1.35, r: 2.25 },
    wander: t => [1.728 + 0.55 * Math.sin(0.5 * t), -0.561 + 0.3 * Math.sin(0.83 * t + 1)],
    values: c => ({ A: within(c, 2.6, 1.55, 1.35) }),
    where: point('A'),
  },
  {
    // Not the example's walk through the group law: P, Q, their line and
    // their curve (ticket 2657). The control point is P, which the pointer
    // leads, then Q.
    slug: 'elliptic-curve-addition',
    focus: { x: 1.1, y: 0.1, r: 3.3 },
    cells: ELLIPTIC_CELLS,
    wander: t => [
      0.85 + 0.35 * Math.sin(0.4 * t),
      -0.55 + 0.45 * Math.sin(0.29 * t + 0.6),
      -1.6 + 0.2 * Math.sin(0.33 * t + 2),
      0.35 + 0.45 * Math.sin(0.47 * t),
    ],
    // No curve of the family passes through two points with one x, so P keeps to one side of Q.
    values: ([x, y, xQ, yQ]) => {
      const aside = Math.abs(x - xQ) < ELLIPTIC_GAP;
      return { P: [aside ? xQ + (x < xQ ? -1 : 1) * ELLIPTIC_GAP : x, y], Q: [xQ, yQ] };
    },
    where: get => {
      const [p, q] = [point('P')(get), point('Q')(get)];
      return p && q ? [...p, ...q] : null;
    },
  },
];

interface Cell {
  value?: unknown;
  text?: unknown;
  cells?: unknown;
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A cover's title, formula or readout: text pinned to a corner of the view. */
function isPinnedText(cell: Cell): boolean {
  return (
    typeof cell.value === 'string' && /^\s*tex\(/.test(cell.value) && /\bview\(/.test(cell.value)
  );
}

function heroCells(cells: readonly unknown[]): unknown[] {
  const out: unknown[] = [];
  for (const cell of cells) {
    if (!isObject(cell)) continue;
    const c = cell as Cell;
    if (Array.isArray(c.cells)) out.push({ ...cell, cells: heroCells(c.cells) });
    else if ('value' in c ? !isPinnedText(c) : !('text' in c)) out.push(cell);
  }
  return out;
}

/** The style a hero plot adds to its example's: the picture alone, to the edges. */
export const HERO_STYLE = {
  'frame-visible': false,
  'axis-visible': false,
  'tick-visible': false,
  'label-visible': false,
  'grid-major-visible': false,
  'grid-minor-visible': false,
} as const;

/**
 * The definition the hero draws for an example's `definition`: its
 * program without notes and pinned text, its style without axes, and no
 * gestures, so the page scrolls under the pointer. `view` replaces the
 * example's.
 */
export function heroDefinition(definition: unknown, view?: unknown): Record<string, unknown> {
  const d = isObject(definition) ? definition : {};
  return {
    ...d,
    ...(view === undefined ? {} : { view }),
    cells: heroCells(Array.isArray(d.cells) ? d.cells : []),
    style: { ...(isObject(d.style) ? d.style : {}), ...HERO_STYLE },
    interactions: [],
  };
}

/** What `slide` draws, before `heroDefinition`: its example, or its own cells in the example's style. */
export function slideDefinition(slide: HeroSlide, example: unknown): unknown {
  if (!isObject(example)) return example;
  const cells = slide.cells ?? (Array.isArray(example.cells) ? example.cells : []);
  const { points } = slide;
  if (points === undefined) return slide.cells ? { ...example, cells } : example;
  return {
    ...example,
    cells: cells.map((cell: unknown) =>
      isObject(cell) && isObject(cell.display) && 'point-color' in cell.display
        ? { ...cell, display: { ...cell.display, ...points } }
        : cell
    ),
  };
}

/** A style color of an example (`background`, `label-color`), or `fallback`. */
export function styleColor(definition: unknown, key: string, fallback: string): string {
  const style = isObject(definition) ? definition.style : null;
  const value = isObject(style) ? style[key] : null;
  return typeof value === 'string' ? value : fallback;
}

/** Below this width the hero stacks: the words above, the picture under them. */
export const HERO_STACK_WIDTH = 860;

/**
 * The view that puts a slide's `focus` where the hero wants the picture,
 * in a plot `width` by `height` CSS pixels: to the right of the words on
 * a wide screen, under them on a narrow one.
 */
export function heroView(
  focus: HeroSlide['focus'],
  width: number,
  height: number
): { 'x-range': [number, number]; 'y-range': [number, number]; aspect: 1 } {
  const wide = width >= HERO_STACK_WIDTH;
  const cx = wide ? 0.69 * width : 0.5 * width;
  const cy = wide ? 0.5 * height : 0.66 * height;
  const span = wide ? Math.min(0.74 * height, 0.52 * width) : Math.min(0.9 * width, 0.56 * height);
  const perPixel = (2 * focus.r) / Math.max(span, 1);
  return {
    'x-range': [focus.x - cx * perPixel, focus.x + (width - cx) * perPixel],
    'y-range': [focus.y - (height - cy) * perPixel, focus.y + cy * perPixel],
    aspect: 1,
  };
}

/** One step of exponential smoothing: how far to move toward a target in `dt` seconds, for time constant `tau`. */
export function ease(dt: number, tau: number): number {
  return 1 - Math.exp(-Math.max(dt, 0) / tau);
}
