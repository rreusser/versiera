/**
 * The outline types, and SVG path flattening for the layout walker (D35,
 * amendment A1; ticket 0622, from the ticket 0616 spike).
 *
 * A typeset formula is a list of parts, one per glyph, rule or SVG path,
 * each as line segments in **em units, y up, origin at the left end of
 * the baseline**. Curves are flattened to a fixed number of chords; the
 * plot's outline renderer computes coverage from these segments per
 * pixel (winding number plus distance), so they stay sharp at any size.
 * Every contour is closed, so the nonzero winding rule is well defined.
 */

/** One glyph or rule: its segments and their bounding box, in em. */
export interface OutlinePart {
  /** x0, y0, x1, y1 per segment: four floats each. */
  segments: Float32Array;
  /** xmin, ymin, xmax, ymax. */
  bbox: [number, number, number, number];
}

/**
 * Something the outline does not draw as TeX asked, though it typeset:
 * today, a color (ticket 0731). An outline has one color, the label's,
 * so `\color` and `\textcolor` are drawn in it, `\colorbox` and
 * `\fcolorbox` backgrounds are dropped and `\fcolorbox`'s frame takes it.
 */
export interface OutlineWarning {
  /** The TeX command, e.g. `\colorbox`. */
  command: string;
  /** What was not drawn, naming the command and its color. */
  message: string;
}

/** A typeset formula, in em units, y up, baseline-left at the origin. */
export interface Outline {
  /** One per glyph or rule, in drawing order. */
  parts: OutlinePart[];
  /** Advance width, height above and depth below the baseline, in em. */
  width: number;
  ascent: number;
  descent: number;
  /** What was not drawn as written, each once, in source order; absent when nothing. */
  warnings?: OutlineWarning[];
}

/**
 * One font's glyphs, generated from KaTeX's fonts (`scripts/glyphs.ts`):
 * code point → [advance, relative SVG path], 1000 units per em, y up.
 */
export type GlyphTable = Record<string, [number, string]>;

/** Default chords per quadratic or cubic Bézier. */
export const DEFAULT_CURVE_STEPS = 6;

/**
 * An SVG path's `d` (absolute and relative M L H V Q T C S Z) → closed
 * polygons `[x, y, x, y, …]` in the path's own coordinates, curves
 * flattened to `steps` chords. A polygon's closing edge is implied.
 */
export function pathToPolygons(d: string, steps = DEFAULT_CURVE_STEPS): number[][] {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const polys: number[][] = [];
  let cur: number[] | null = null;
  let i = 0;
  let cmd = '';
  let prev = '';
  let [x, y, sx, sy, qx, qy, cx2, cy2] = [0, 0, 0, 0, 0, 0, 0, 0];
  const num = () => Number(toks[i++]);
  const lineTo = (nx: number, ny: number) => {
    if (!cur) {
      cur = [x, y];
      polys.push(cur);
    }
    cur.push(nx, ny);
    x = nx;
    y = ny;
  };
  const quad = (c1x: number, c1y: number, nx: number, ny: number) => {
    const [x0, y0] = [x, y];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      lineTo(u * u * x0 + 2 * u * t * c1x + t * t * nx, u * u * y0 + 2 * u * t * c1y + t * t * ny);
    }
    [qx, qy] = [c1x, c1y];
  };
  const cubic = (c1x: number, c1y: number, c2x: number, c2y: number, nx: number, ny: number) => {
    const [x0, y0] = [x, y];
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      const [a, b, c, e] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      lineTo(a * x0 + b * c1x + c * c2x + e * nx, a * y0 + b * c1y + c * c2y + e * ny);
    }
    [cx2, cy2] = [c2x, c2y];
  };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    const up = cmd.toUpperCase();
    switch (up) {
      case 'M':
        x = sx = ox + num();
        y = sy = oy + num();
        cur = null;
        cmd = rel ? 'l' : 'L';
        break;
      case 'L': {
        const a = num();
        lineTo(ox + a, oy + num());
        break;
      }
      case 'H':
        lineTo(ox + num(), y);
        break;
      case 'V':
        lineTo(x, oy + num());
        break;
      case 'Q': {
        const a = [num(), num(), num(), num()];
        quad(ox + a[0], oy + a[1], ox + a[2], oy + a[3]);
        break;
      }
      case 'T': {
        const s = prev === 'Q' || prev === 'T';
        const a = [num(), num()];
        quad(s ? 2 * x - qx : x, s ? 2 * y - qy : y, ox + a[0], oy + a[1]);
        break;
      }
      case 'C': {
        const a = [num(), num(), num(), num(), num(), num()];
        cubic(ox + a[0], oy + a[1], ox + a[2], oy + a[3], ox + a[4], oy + a[5]);
        break;
      }
      case 'S': {
        const s = prev === 'C' || prev === 'S';
        const a = [num(), num(), num(), num()];
        cubic(s ? 2 * x - cx2 : x, s ? 2 * y - cy2 : y, ox + a[0], oy + a[1], ox + a[2], oy + a[3]);
        break;
      }
      case 'Z':
        x = sx;
        y = sy;
        cur = null;
        break;
      default:
        throw new Error(`outline: unsupported path command ${cmd}`);
    }
    prev = up;
  }
  return polys.filter(p => p.length >= 6);
}

type Inside = (x: number, y: number) => boolean;
type Cut = (ax: number, ay: number, bx: number, by: number) => [number, number];

function clipEdge(poly: number[], inside: Inside, cut: Cut): number[] {
  const out: number[] = [];
  const n = poly.length / 2;
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n;
    const [ax, ay, bx, by] = [poly[2 * k], poly[2 * k + 1], poly[2 * j], poly[2 * j + 1]];
    const ia = inside(ax, ay);
    if (ia) out.push(ax, ay);
    if (ia !== inside(bx, by)) out.push(...cut(ax, ay, bx, by));
  }
  return out;
}

/**
 * Clip a polygon to [x0, x1] × [y0, y1] (Sutherland–Hodgman), which
 * keeps the nonzero winding number inside the rectangle. KaTeX's SVG
 * paths rely on `overflow: hidden` (a radical's path is 400 em long).
 */
export function clipPolygon(poly: number[], x0: number, y0: number, x1: number, y1: number) {
  const atX =
    (xc: number): Cut =>
    (ax, ay, bx, by) => [xc, ay + ((by - ay) * (xc - ax)) / (bx - ax)];
  const atY =
    (yc: number): Cut =>
    (ax, ay, bx, by) => [ax + ((bx - ax) * (yc - ay)) / (by - ay), yc];
  let p = clipEdge(poly, x => x >= x0, atX(x0));
  if (p.length) p = clipEdge(p, x => x <= x1, atX(x1));
  if (p.length) p = clipEdge(p, (_x, y) => y >= y0, atY(y0));
  if (p.length) p = clipEdge(p, (_x, y) => y <= y1, atY(y1));
  return p;
}
