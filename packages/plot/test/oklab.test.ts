/**
 * Ticket 2072: plot keeps its own Oklab (`render/webgpu/oklab.ts`) for
 * the complex field's shading, because the renderer may not import math
 * (the render boundary). This test holds it equal to math's
 * `srgbToOklab` / `oklabToSrgb` (`packages/core/src/color/spaces.ts`),
 * the one thing still written twice.
 *
 * Plot's `fromOklab` sends a negative linear channel to 0; math's
 * extends the transfer curve by symmetry. So they are compared on
 * colors in gamut, where neither path meets a negative channel.
 */

import test from 'tape';
import { oklabToSrgb, srgbToOklab } from '@versiera/core/color';
import { fromOklab, toOklab } from '../src/render/webgpu/oklab.js';

/** A few hundred sRGB colors in [0, 1]³: a 6³ lattice (the corners and edges) and 200 from a fixed LCG. */
function colors(): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let r = 0; r <= 5; r++)
    for (let g = 0; g <= 5; g++) for (let b = 0; b <= 5; b++) out.push([r / 5, g / 5, b / 5]);
  let seed = 12345;
  const next = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32;
  for (let i = 0; i < 200; i++) out.push([next(), next(), next()]);
  return out;
}

const far = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((x, i) => Math.abs(x - b[i])));

// Measured 2026-12-15 over these 416 colors: sRGB → Oklab agrees
// exactly (worst 0: the same two matrices); Oklab → sRGB to 1.3e-6
// (worst), because plot's inverse matrices are Ottosson's published
// ten-digit values and math's are the exact inverses of the forward
// ones. Both far below 1/255 (3.9e-3).
const TO_TOLERANCE = 1e-12;
const FROM_TOLERANCE = 2e-6;

test('2072: plot’s toOklab equals math’s srgbToOklab in gamut', t => {
  const list = colors();
  let worst = 0;
  for (const c of list) worst = Math.max(worst, far(toOklab(c), srgbToOklab(c)));
  t.ok(
    worst <= TO_TOLERANCE,
    `${list.length} colors: worst ${worst.toExponential(1)} <= ${TO_TOLERANCE}`
  );
  t.end();
});

test('2072: plot’s fromOklab equals math’s oklabToSrgb in gamut', t => {
  const list = colors();
  let worst = 0;
  for (const c of list) {
    const lab = srgbToOklab(c);
    worst = Math.max(worst, far(fromOklab(lab), oklabToSrgb(lab)));
  }
  t.ok(
    worst <= FROM_TOLERANCE,
    `${list.length} colors: worst ${worst.toExponential(1)} <= ${FROM_TOLERANCE} (measured 1.3e-6)`
  );
  t.end();
});
