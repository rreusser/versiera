/**
 * Measurements on the contours sheet's baseline (`images/contours.png`),
 * which `npm run test:sheets -- contours` keeps equal to what the browser
 * draws. They check that the recorded picture is right, not only that it
 * has not moved.
 *
 * Ticket 1008: a scalar field's fixed contour lines are as wide on screen
 * in every direction. Tile "Ring width at every angle" draws the rings of
 * `sqrt(x^2 + y^2)` at 1 and 2, 4 px with a 1 px halo, alone; the ink
 * across the inner ring is integrated along rays every 15°, and the 45°
 * rays must match the 0°/90° ones. With `fwidth` in the distance the
 * diagonals came out about 25% wider; isotropic, they agree to about 1%.
 *
 * Ticket 2276, D58 P10: an equation `f = L` draws the same lines as the
 * field `f` with no fill, no regular lines and the listed levels `L`.
 * Tiles "Equations x² + y² = 1 and = 4" and "Field x² + y², levels [1]
 * and [4]" draw the circles r = 1 and 2, 2 px red, the outer with a 2 px
 * white halo, in one view; they are compared pixel for pixel. The ink
 * summed agrees to 2%; at most 0.05% of the pixels differ by more than a
 * tenth of full ink (the edge: both ramp over one CSS pixel), at most 8
 * by 0.3 or more and none by 0.5 (where the CPU contour's polyline leaves
 * the exact level by a fraction of a pixel: on these circles, 2/3 the size
 * of the old fixture's, six pixels of the halo's outer edge at 0.38).
 *
 * The device-pixel-ratio-2 checks of the retired docs fixtures (tickets
 * 1026, 2276) wait for a sheet drawn at ratio 2.
 */
import test from 'tape';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { parseSheet, sheetLayout, type Rect } from './sheet.js';

const here = dirname(fileURLToPath(import.meta.url));
const sheet = parseSheet('contours', JSON.parse(readFileSync(join(here, 'contours.json'), 'utf8')));
const layout = sheetLayout(sheet);
const image = PNG.sync.read(readFileSync(join(here, 'images', 'contours.png')));

/** The plot of the tile with this caption, in the baseline's pixels. */
function plotOf(caption: string): Rect {
  const i = sheet.tiles.findIndex(t => t.caption === caption);
  if (i < 0) throw new Error(`contours.json has no tile "${caption}"`);
  return layout.tiles[i]!.plot;
}

/** The largest channel difference from `bg`, 0–1, at a pixel of the baseline. */
function inkAtPixel(bg: number[], x: number, y: number): number {
  let m = 0;
  for (let c = 0; c < 3; c++) {
    m = Math.max(m, Math.abs(image.data[(y * image.width + x) * 4 + c]! - bg[c]!));
  }
  return m / 255;
}

/** The same, bilinear between pixels. */
function inkAt(bg: number[], x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  return (
    inkAtPixel(bg, x0, y0) * (1 - fx) * (1 - fy) +
    inkAtPixel(bg, x0 + 1, y0) * fx * (1 - fy) +
    inkAtPixel(bg, x0, y0 + 1) * (1 - fx) * fy +
    inkAtPixel(bg, x0 + 1, y0 + 1) * fx * fy
  );
}

/** A plot's background: its top-left pixel, which these tiles leave empty. */
function background(r: Rect): number[] {
  return [0, 1, 2].map(c => image.data[(r.y * image.width + r.x) * 4 + c]!);
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

test('contour lines are as wide at 45° as at 0° (ticket 1008)', t => {
  const r = plotOf('Ring width at every angle');
  const bg = background(r);
  // The view is [-2, 2] × [-1.5, 1.5] on 400 × 300: the origin is the
  // plot's center and the inner ring (value 1) is 100 px out.
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const radius = r.width / 4;
  const widths = new Map<number, number>();
  for (let a = 0; a < 360; a += 15) {
    const th = (a * Math.PI) / 180;
    let ink = 0;
    for (let d = radius - 12; d <= radius + 12; d += 0.1) {
      ink += inkAt(bg, cx + Math.cos(th) * d, cy - Math.sin(th) * d) * 0.1;
    }
    widths.set(a, ink);
  }
  const axial = mean([0, 90, 180, 270].map(a => widths.get(a)!));
  const diagonal = mean([45, 135, 225, 315].map(a => widths.get(a)!));
  const ratio = diagonal / axial;
  t.ok(axial > 2, `the ring is found and inked (${axial.toFixed(2)} px across)`);
  // Isotropic: within ~1%. fwidth: ~1.25. The margin is for another
  // rasterizer's coverage, not for the defect.
  t.ok(Math.abs(ratio - 1) < 0.06, `diagonal / axial ink ${ratio.toFixed(3)} is within 6% of 1`);
  t.end();
});

test("an equation and a field's listed levels draw the same lines (ticket 2276)", t => {
  const a = plotOf('Equations x² + y² = 1 and = 4');
  const b = plotOf('Field x² + y², levels [1] and [4]');
  const bg = background(a);
  // The inner circle is plain, the outer has the halo: each its own band of radii.
  const cx = a.width / 2;
  const cy = a.height / 2;
  for (const [what, lo, hi] of [
    ['plain', 0, 100],
    ['with a 2 px halo', 100, Infinity],
  ] as const) {
    let sumA = 0;
    let sumB = 0;
    let worst = 0;
    let differ = 0;
    let far = 0;
    let count = 0;
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < lo || d >= hi) continue;
        const ia = inkAtPixel(bg, a.x + x, a.y + y);
        const ib = inkAtPixel(bg, b.x + x, b.y + y);
        sumA += ia;
        sumB += ib;
        worst = Math.max(worst, Math.abs(ia - ib));
        if (Math.abs(ia - ib) > 0.1) differ++;
        if (Math.abs(ia - ib) >= 0.3) far++;
        count++;
      }
    }
    t.ok(sumA > 500, `${what}: the equation draws (${sumA.toFixed(0)} px of ink)`);
    t.ok(
      Math.abs(sumB / sumA - 1) < 0.02,
      `${what}: the same ink to 2%: ${sumA.toFixed(0)} and ${sumB.toFixed(0)}`
    );
    t.ok(differ <= 0.0005 * count, `${what}: ${differ} of ${count} pixels differ by more than 0.1`);
    t.ok(far <= 8, `${what}: ${far} pixels differ by 0.3 or more, at most 8`);
    t.ok(worst < 0.5, `${what}: no pixel differs by 0.5 or more (${worst.toFixed(3)})`);
  }
  t.end();
});
