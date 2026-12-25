/**
 * Ticket 1980: the color-space conversions, for in-range and
 * out-of-range values. Imports only `color/`.
 */

import test from 'tape';
import {
  D50_TO_D65,
  D65_TO_D50,
  LINEAR_SRGB_TO_LMS,
  LINEAR_SRGB_TO_XYZ_D65,
  LMS_TO_LINEAR_SRGB,
  LMS_TO_OKLAB,
  OKLAB_TO_LMS,
  XYZ_D65_TO_LINEAR_SRGB,
  labToLch,
  lchToLab,
  linearSrgbToLab,
  labToLinearSrgb,
  linearRgbToSrgb,
  linearToSrgb,
  oklabToSrgb,
  srgbToLinear,
  srgbToLinearRgb,
  srgbToOklab,
  type Mat3,
  type Vec3,
} from './spaces.js';

/** A small deterministic generator, so a failure repeats. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const far = (a: Vec3, b: Vec3) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));

function product(a: Mat3, b: Mat3): number[][] {
  return a.map(row => b[0].map((_, j) => row.reduce((s, x, k) => s + x * b[k][j], 0)));
}

test('color spaces: each inverse matrix is the inverse of its forward one', t => {
  const pairs: [string, Mat3, Mat3][] = [
    ['sRGB ↔ LMS', LINEAR_SRGB_TO_LMS, LMS_TO_LINEAR_SRGB],
    ['LMS ↔ Oklab', LMS_TO_OKLAB, OKLAB_TO_LMS],
    ['sRGB ↔ XYZ', LINEAR_SRGB_TO_XYZ_D65, XYZ_D65_TO_LINEAR_SRGB],
    ['D65 ↔ D50', D65_TO_D50, D50_TO_D65],
  ];
  for (const [name, a, b] of pairs) {
    const p = product(a, b);
    const err = Math.max(
      ...p.flatMap((row, i) => row.map((x, j) => Math.abs(x - (i === j ? 1 : 0))))
    );
    t.ok(err < 1e-14, `${name}: |A·B − I| = ${err.toExponential(1)}`);
  }
  t.end();
});

test('color spaces: the transfer curve is extended by symmetry', t => {
  for (const c of [0.01, 0.2, 0.5, 1, 1.5]) {
    t.equal(srgbToLinear(-c), -srgbToLinear(c), `toLinear(−${c}) = −toLinear(${c})`);
    t.equal(linearToSrgb(-c), -linearToSrgb(c), `toSrgb(−${c}) = −toSrgb(${c})`);
  }
  t.ok(Math.abs(srgbToLinear(0.5) - 0.214041) < 1e-6, 'sRGB 0.5 is 0.2140 in linear light');
  t.ok(Math.abs(linearToSrgb(0.5) - 0.735357) < 1e-6, 'linear 0.5 is 0.7354 in sRGB');
  t.end();
});

test('color spaces: 1 000 colors with channels in [−0.5, 1.5] round-trip to 1e-10', t => {
  const next = random(1980);
  let linear = 0;
  let oklab = 0;
  let lab = 0;
  for (let i = 0; i < 1000; i++) {
    const c: Vec3 = [next() * 2 - 0.5, next() * 2 - 0.5, next() * 2 - 0.5];
    linear = Math.max(linear, far(linearRgbToSrgb(srgbToLinearRgb(c)), c));
    oklab = Math.max(oklab, far(oklabToSrgb(srgbToOklab(c)), c));
    const l = srgbToLinearRgb(c);
    lab = Math.max(lab, far(labToLinearSrgb(linearSrgbToLab(l)), l));
  }
  t.ok(linear < 1e-10, `sRGB → linear → sRGB: ${linear.toExponential(1)}`);
  t.ok(oklab < 1e-10, `sRGB → Oklab → sRGB: ${oklab.toExponential(1)}`);
  t.ok(lab < 1e-10, `linear sRGB → Lab → linear sRGB: ${lab.toExponential(1)}`);
  t.end();
});

test('color spaces: Oklab of the sRGB primaries and white (Ottosson)', t => {
  t.ok(far(srgbToOklab([1, 1, 1]), [1, 0, 0]) < 1e-6, 'white is L 1, a 0, b 0');
  t.ok(far(srgbToOklab([1, 0, 0]), [0.627955, 0.224863, 0.125846]) < 1e-5, 'red');
  t.ok(far(labToLch(lchToLab([0.7, 0.15, 250])), [0.7, 0.15, 250]) < 1e-12, 'LCh ↔ Lab');
  t.end();
});
