/**
 * Fits the Chebyshev series the extended shader helpers evaluate
 * (`src/shader-coefficients.ts`), against stdlib's own f64 functions.
 *
 *   node packages/mathlib-extended/scripts/fit-shader-coefficients.mjs \
 *     > packages/mathlib-extended/src/shader-coefficients.ts
 *   npx prettier --write packages/mathlib-extended/src/shader-coefficients.ts
 *
 * Run from the repository root, with \`NODE_PATH=$PWD/node_modules\` in a
 * worktree whose \`@stdlib\` resolves only from the root.
 *
 * Each series is a Chebyshev interpolant on its interval (near-minimax),
 * truncated at the lowest degree whose f64 error is under the target, so
 * the series' own error sits well below f32 rounding (6e-8). Accuracy in
 * f32 is checked by `test/shaders.test.ts`. Prints the fit errors to
 * stderr.
 */

import { createRequire } from 'node:module';
import process from 'node:process';

const require = createRequire(import.meta.url);
const special = name => require(`@stdlib/math/base/special/${name}`);
const gamma = special('gamma');
const digamma = special('digamma');
const j0 = special('besselj0');
const j1 = special('besselj1');
const y0 = special('bessely0');
const y1 = special('bessely1');
const trigamma = special('trigamma');

const PI = Math.PI;
/** The positive root of digamma. */
const DIGAMMA_ROOT = 1.4616321449683622;

/**
 * Chebyshev coefficients of f on [a, b], with c[0] already halved, so
 * f(x) ≈ Σ c[k] T_k(t), t = (2x − a − b) / (b − a).
 */
function chebyshev(f, a, b, n = 64) {
  const values = Array.from({ length: n }, (_, k) => {
    const t = Math.cos((PI * (k + 0.5)) / n);
    return f(0.5 * (b - a) * t + 0.5 * (a + b));
  });
  return Array.from({ length: n }, (_, j) => {
    let s = 0;
    for (let k = 0; k < n; k++) s += values[k] * Math.cos((PI * j * (k + 0.5)) / n);
    return ((j === 0 ? 1 : 2) * s) / n;
  });
}

function clenshaw(c, t) {
  let b1 = 0;
  let b2 = 0;
  for (let k = c.length - 1; k >= 1; k--) {
    const b0 = 2 * t * b1 - b2 + c[k];
    b2 = b1;
    b1 = b0;
  }
  return t * b1 - b2 + c[0];
}

/**
 * The shortest prefix of f's series on [a, b] whose error, divided by
 * scale(x, f(x)), is under `target` on a dense grid.
 */
function fit(label, f, a, b, target, scale = (_x, v) => Math.abs(v)) {
  const full = chebyshev(f, a, b);
  const grid = Array.from({ length: 4001 }, (_, i) => a + ((b - a) * i) / 4000);
  for (let n = 2; n <= full.length; n++) {
    const c = full.slice(0, n);
    let err = 0;
    for (const x of grid) {
      const v = f(x);
      if (!Number.isFinite(v)) continue; // the series' limit, e.g. at x = 0
      const t = (2 * x - a - b) / (b - a);
      err = Math.max(err, Math.abs(clenshaw(c, t) - v) / scale(x, v));
    }
    if (err < target) {
      process.stderr.write(
        `${label}: degree ${n - 1} on [${a}, ${b}], error ${err.toExponential(2)}\n`
      );
      return c;
    }
  }
  throw new Error(`${label}: no fit under ${target}`);
}

const TARGET = 2e-9;

// Γ on [1, 2]; the shader reaches it by recurrence.
const GAMMA_1_2 = fit('gamma', gamma, 1, 2, TARGET);

// ψ(x) / (x − x0) on [1, 2], so ψ keeps its relative accuracy at its
// root x0. At x0 itself the quotient is ψ'(x0).
const DIGAMMA_1_2 = fit(
  'digamma',
  x => (Math.abs(x - DIGAMMA_ROOT) < 1e-6 ? trigamma(x) : digamma(x) / (x - DIGAMMA_ROOT)),
  1,
  2,
  TARGET
);

// Bessel functions for |x| < 8, as series in y = x² on [0, 64]:
//   J0(x) = A(y)            J1(x) = x B(y)
//   Y0(x) = (2/π) ln(x) J0(x) + C(y)
//   Y1(x) = (2/π) (ln(x) J1(x) − 1/x) + x D(y)
// A, B, C, D are entire in y (the logarithms and the pole are the
// non-analytic parts of Y0, Y1). Errors are absolute: these oscillate.
const abs = () => 1;
const sq = f => y => f(Math.sqrt(y));
const BESSEL_J0_NEAR = fit('besselj0 near', sq(j0), 0, 64, TARGET, abs);
const BESSEL_J1_NEAR = fit(
  'besselj1 near',
  sq(x => (x === 0 ? 0.5 : j1(x) / x)),
  0,
  64,
  TARGET,
  abs
);
const BESSEL_Y0_NEAR = fit(
  'bessely0 near',
  sq(x => y0(x) - (2 / PI) * Math.log(x) * j0(x)),
  0,
  64,
  TARGET,
  abs
);
const BESSEL_Y1_NEAR = fit(
  'bessely1 near',
  sq(x => (y1(x) - (2 / PI) * (Math.log(x) * j1(x) - 1 / x)) / x),
  0,
  64,
  TARGET,
  abs
);

// Bessel functions for |x| ≥ 8 in modulus–phase form,
//   Jn(x) = M cos θ,  Yn(x) = M sin θ,  θ = x − (2n + 1)π/4 + δ,
// as series in u = 64 / x² on [0, 1]: P(u) = M √x and Q(u) = δ x,
// which tend to √(2/π) and −1/8 (n = 0) or 3/8 (n = 1) as x → ∞.
function modulusPhase(j, y, n) {
  const at = u => {
    const x = 8 / Math.sqrt(u);
    const phi = x - ((2 * n + 1) * PI) / 4;
    const jx = j(x);
    const yx = y(x);
    const delta = Math.atan2(
      yx * Math.cos(phi) - jx * Math.sin(phi),
      jx * Math.cos(phi) + yx * Math.sin(phi)
    );
    return { m: Math.hypot(jx, yx) * Math.sqrt(x), q: delta * x };
  };
  return {
    p: fit(`bessel ${n} modulus`, u => at(u).m, 0, 1, TARGET),
    q: fit(`bessel ${n} phase`, u => at(u).q, 0, 1, TARGET),
  };
}
const BESSEL_0_FAR = modulusPhase(j0, y0, 0);
const BESSEL_1_FAR = modulusPhase(j1, y1, 1);

/** The f32 nearest v, and what is left over, for exact two-part constants. */
function split(v) {
  const hi = Math.fround(v);
  return [hi, v - hi];
}

const list = c => `[\n${c.map(v => `  ${v},`).join('\n')}\n]`;
const [rootHi, rootLo] = split(DIGAMMA_ROOT);
// 2π = 6.28125 + C2 + C3: 6.28125 has 8 significant bits, so n · 6.28125
// is exact in f32 for n < 2^16 (|x| < 4e5).
const [twoPiMid, twoPiLo] = split(2 * PI - 6.28125);

process.stdout.write(`/**
 * Chebyshev coefficients for the extended shader helpers (\`shaders.ts\`),
 * c[0] halved: f ≈ Σ c[k] T_k(t). Generated by
 * \`scripts/fit-shader-coefficients.mjs\` from stdlib's f64 functions;
 * do not edit by hand.
 */

/** Γ(x) on [1, 2], t = 2x − 3. */
export const GAMMA_1_2 = ${list(GAMMA_1_2)};

/** ψ(x) / (x − x0) on [1, 2], t = 2x − 3; x0 = DIGAMMA_ROOT_HI + DIGAMMA_ROOT_LO. */
export const DIGAMMA_1_2 = ${list(DIGAMMA_1_2)};

export const DIGAMMA_ROOT_HI = ${rootHi};
export const DIGAMMA_ROOT_LO = ${rootLo};

/** J0(x) for |x| < 8, in t = x² / 32 − 1. */
export const BESSEL_J0_NEAR = ${list(BESSEL_J0_NEAR)};

/** J1(x) / x for |x| < 8, in t = x² / 32 − 1. */
export const BESSEL_J1_NEAR = ${list(BESSEL_J1_NEAR)};

/** Y0(x) − (2/π) ln(x) J0(x) for 0 < x < 8, in t = x² / 32 − 1. */
export const BESSEL_Y0_NEAR = ${list(BESSEL_Y0_NEAR)};

/** (Y1(x) − (2/π)(ln(x) J1(x) − 1/x)) / x for 0 < x < 8, in t = x² / 32 − 1. */
export const BESSEL_Y1_NEAR = ${list(BESSEL_Y1_NEAR)};

/** Order 0, x ≥ 8: modulus · √x and phase correction · x, in t = 128 / x² − 1. */
export const BESSEL_0_MODULUS = ${list(BESSEL_0_FAR.p)};
export const BESSEL_0_PHASE = ${list(BESSEL_0_FAR.q)};

/** Order 1, x ≥ 8: as order 0. */
export const BESSEL_1_MODULUS = ${list(BESSEL_1_FAR.p)};
export const BESSEL_1_PHASE = ${list(BESSEL_1_FAR.q)};

/** 2π = 6.28125 + TWO_PI_MID + TWO_PI_LO, for exact argument reduction. */
export const TWO_PI_MID = ${twoPiMid};
export const TWO_PI_LO = ${twoPiLo};
`);
