// Bake each glyph's distance outside its outline into the alpha channel
// of the MSDF atlas (Versiera ticket 2015). Run once after the atlas is
// regenerated; the RGB (the MSDF) is read and written back unchanged.
//
//   node packages/plot/scripts/atlas-outside-distance.mjs
//
// The MSDF encodes distance only to fieldRange / 2 atlas pixels from the
// outline (4 for roboto-regular, 0.7 CSS px at an 11 px label), and
// saturates beyond, inside each glyph's rect as well as past it. A label
// halo wider than that can't be drawn from the MSDF: every saturated
// texel reads as "fieldRange / 2 away", so a wider halo covers it and
// fills the glyph's box. The alpha channel holds the true distance outside
// the outline, one-sided, `alpha = 1 - min(d / outsideRange, 1)` (d in
// atlas pixels, 0 on and inside the outline); `outsideRange` goes in the
// metadata. The webgpu-text stroke uses it where the MSDF saturates.
//
// Each texel is measured inside its own glyph's rect: where the MSDF is
// unsaturated its own value is the distance; elsewhere it is the least
// `|p - q| + d(q)` over the rect's unsaturated texels q (the distance is
// 1-Lipschitz, so this is an upper bound, exact up to the grid; the
// shortest path from p to the outline crosses the unsaturated band).
//
// pngjs is a devDependency of packages/docs, hoisted to the root
// node_modules.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const OUTSIDE_RANGE = 64;

const dir = join(dirname(fileURLToPath(import.meta.url)), '../src/vendor/webgpu-text');
const pngPath = join(dir, 'roboto-regular.png');
const jsonPath = join(dir, 'roboto-regular.json');

const png = PNG.sync.read(readFileSync(pngPath));
const meta = JSON.parse(readFileSync(jsonPath, 'utf8'));
const { width, height, data } = png;
const range = meta.fieldRange;

const median = (r, g, b) => Math.max(Math.min(r, g), Math.min(Math.max(r, g), b));
/** Signed distance (atlas px, positive outside) from the MSDF, or null where it saturates. */
function msdfDistance(i) {
  const sd = median(data[4 * i], data[4 * i + 1], data[4 * i + 2]) / 255;
  if (sd <= 1.5 / 255 || sd >= 1 - 1.5 / 255) return null;
  return (0.5 - sd) * range;
}

// Texels outside every rect: far.
const dist = new Float64Array(width * height).fill(-1);

for (const g of meta.glyphs) {
  if (!g.width || !g.height) continue;
  // Texels whose centers lie in [x, x + width] × [y, y + height].
  const i0 = Math.ceil(g.x - 0.5);
  const i1 = Math.floor(g.x + g.width - 0.5);
  const j0 = Math.ceil(g.y - 0.5);
  const j1 = Math.floor(g.y + g.height - 0.5);
  const seeds = [];
  const saturated = [];
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * width + i;
      const d = msdfDistance(k);
      if (d !== null) seeds.push(i, j, d);
      else saturated.push(i, j);
    }
  }
  const put = (k, d) => {
    // A texel on the shared edge of two rects keeps the larger distance:
    // a halo may fall short there, never fill.
    dist[k] = Math.max(dist[k], Math.max(0, d));
  };
  for (let s = 0; s < seeds.length; s += 3) put(seeds[s + 1] * width + seeds[s], seeds[s + 2]);
  for (let s = 0; s < saturated.length; s += 2) {
    const i = saturated[s];
    const j = saturated[s + 1];
    const k = j * width + i;
    const sd = median(data[4 * k], data[4 * k + 1], data[4 * k + 2]) / 255;
    if (sd > 0.5) {
      put(k, 0); // deep inside
      continue;
    }
    let best = Infinity;
    for (let t = 0; t < seeds.length; t += 3) {
      const d = Math.hypot(i - seeds[t], j - seeds[t + 1]) + seeds[t + 2];
      if (d < best) best = d;
    }
    put(k, best);
  }
}

for (let k = 0; k < width * height; k++) {
  const d = dist[k] < 0 ? OUTSIDE_RANGE : dist[k];
  data[4 * k + 3] = Math.round(255 * (1 - Math.min(d / OUTSIDE_RANGE, 1)));
}

writeFileSync(pngPath, PNG.sync.write(png, { colorType: 6, deflateLevel: 9, deflateStrategy: 0 }));
meta.outsideRange = OUTSIDE_RANGE;
const ordered = {};
for (const [key, value] of Object.entries(meta)) {
  if (key === 'glyphs') ordered.outsideRange = OUTSIDE_RANGE;
  if (key !== 'outsideRange') ordered[key] = value;
}
writeFileSync(jsonPath, JSON.stringify(ordered, null, 2) + '\n');
