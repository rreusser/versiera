/**
 * Tests for the complex elementary functions (ticket 0072).
 *
 * - JS (js-runtime) results against reference values from CPython's
 *   `cmath` (an independent C99 Annex G implementation), to 1e-12
 *   relative to |result|, at ordinary points and at large magnitudes.
 * - Branch cuts: both sides of the negative real axis, selected by the
 *   sign of a zero imaginary part, and the value at zero.
 * - WGSL parity: each WGSL helper's source is translated to JS and run
 *   on a sample grid against the JS implementation. The translation runs
 *   in double precision, so this checks the helpers' formulas and
 *   branches, to 2e-11: `real_exp`'s polynomial truncates at 7e-12
 *   (ticket 0305). f32 rounding is checked in mathlib-extended's
 *   `test/builtin-complex.test.ts`, through the WGSL evaluator.
 */

import test from 'tape';
import { REAL_WGSL_HELPERS } from './real-shaders.js';
import {
  COMPLEX_WGSL_HELPERS,
  cabs,
  modulus,
  MODULUS_FAST_MIN,
  carg,
  cconj,
  ccos,
  ccosh,
  cexp,
  cim,
  clog,
  cpow,
  cre,
  csin,
  csinh,
  csqrt,
  ctan,
  ctanh,
  type ComplexValue,
} from './complex-functions.js';

type Unary = (z: ComplexValue) => ComplexValue;

const UNARY: Record<string, Unary> = {
  exp: cexp,
  log: clog,
  sqrt: csqrt,
  sin: csin,
  cos: ccos,
  tan: ctan,
  sinh: csinh,
  cosh: ccosh,
  tanh: ctanh,
};

type Pair = [number, number];

/** [function, z, expected] — and, for pow, the exponent w. From Python cmath. */
const REFERENCE: Array<[string, Pair, Pair] | [string, Pair, Pair, Pair]> = [
  ['exp', [0.5, 0.25], [1.5974665191199127, 0.4079001700783598]],
  ['exp', [-1.5, 2.0], [-0.09285491028402633, 0.2028916804701695]],
  ['exp', [3.0, -4.0], [-13.128783081462158, 15.200784463067956]],
  ['exp', [-2.0, -0.7], [0.10351013404745663, -0.0871853831683485]],
  ['exp', [0.001, 2.0], [-0.41656319152648297, 0.9102071790528083]],
  ['exp', [0.0, 1.0], [0.5403023058681398, 0.8414709848078965]],
  ['exp', [-0.25, -3.0], [-0.771006931587242, -0.10990437278406755]],
  ['exp', [1.0, 1e-10], [2.718281828459045, 2.718281828459045e-10]],
  ['exp', [0.9999, 0.01], [2.7178741144989624, 0.027179647139267578]],
  ['log', [0.5, 0.25], [-0.5815754049028404, 0.4636476090008061]],
  ['log', [-1.5, 2.0], [0.9162907318741551, 2.214297435588181]],
  ['log', [3.0, -4.0], [1.6094379124341003, -0.9272952180016122]],
  ['log', [-2.0, -0.7], [0.7509263508770815, -2.8049178342030663]],
  ['log', [0.001, 2.0], [0.6931473055599296, 1.5702963268365633]],
  ['log', [0.0, 1.0], [0.0, 1.5707963267948966]],
  ['log', [-0.25, -3.0], [1.1020725100903965, -1.6539375586833378]],
  ['log', [1.0, 1e-10], [5.0000000000000005e-21, 1e-10]],
  ['log', [0.9999, 0.01], [-4.9997499666643154e-5, 0.010000666686665239]],
  ['sqrt', [0.5, 0.25], [0.7276733451126774, 0.17178037486125622]],
  ['sqrt', [-1.5, 2.0], [0.7071067811865475, 1.4142135623730951]],
  ['sqrt', [3.0, -4.0], [2.0, -1.0]],
  ['sqrt', [-2.0, -0.7], [0.24388727933382365, -1.4350891975835003]],
  ['sqrt', [0.001, 2.0], [1.000250031242185, 0.9997500312578101]],
  ['sqrt', [0.0, 1.0], [0.7071067811865476, 0.7071067811865475]],
  ['sqrt', [-0.25, -3.0], [1.1748188466095686, -1.2767925917505305]],
  ['sqrt', [1.0, 1e-10], [1.0, 5e-11]],
  ['sqrt', [0.9999, 0.01], [0.9999625002344307, 0.0050001875058592726]],
  ['sin', [0.5, 0.25], [0.494485780933195, 0.22168816414957482]],
  ['sin', [-1.5, 2.0], [-3.752771340479298, 0.25655395609048176]],
  ['sin', [3.0, -4.0], [3.853738037919377, 27.016813258003936]],
  ['sin', [-2.0, -0.7], [-1.141321947051566, 0.31568220777674255]],
  ['sin', [0.001, 2.0], [0.0037621950640510477, 3.626858594416966]],
  ['sin', [0.0, 1.0], [0.0, 1.1752011936438014]],
  ['sin', [-0.25, -3.0], [-2.490779438191711, -9.706443456311078]],
  ['sin', [1.0, 1e-10], [0.8414709848078965, 5.4030230586813976e-11]],
  ['sin', [0.9999, 0.01], [0.841459021568155, 0.005403954567508387]],
  ['cos', [0.5, 0.25], [0.9051501505596068, -0.12110879604381165]],
  ['cos', [-1.5, 2.0], [0.26612719531354573, 3.617775073940137]],
  ['cos', [3.0, -4.0], [-27.034945603074224, 3.8511533348117775]],
  ['cos', [-2.0, -0.7], [-0.5223346110253393, -0.689778208114588]],
  ['cos', [0.001, 2.0], [3.7621938099859427, -0.0036268598033703144]],
  ['cos', [0.0, 1.0], [1.5430806348152437, -0.0]],
  ['cos', [-0.25, -3.0], [9.754682765293257, -2.4784619203578266]],
  ['cos', [1.0, 1e-10], [0.5403023058681398, -8.414709848078965e-11]],
  ['cos', [0.9999, 0.01], [0.5404134698126437, -0.008414309740560027]],
  ['tan', [0.5, 0.25], [0.504500702698564, 0.31242069250258875]],
  ['tan', [-1.5, 2.0], [-0.0053620609220030565, 1.036920282100185]],
  ['tan', [3.0, -4.0], [-0.0001873462046294784, -0.999355987381473]],
  ['tan', [-2.0, -0.7], [0.5054600411366393, -1.2718619735372494]],
  ['tan', [0.001, 2.0], [7.065078274415841e-5, 0.9640276481851429]],
  ['tan', [0.0, 1.0], [0.0, 0.7615941559557649]],
  ['tan', [-0.25, -3.0], [-0.002366444157003991, -0.9956560179073012]],
  ['tan', [1.0, 1e-10], [1.557407724654902, 3.425518820814759e-10]],
  ['tan', [0.9999, 0.01], [1.5565321813522888, 0.034235080167358246]],
  ['sinh', [0.5, 0.25], [0.504895714387995, 0.2789791283502615]],
  ['sinh', [-1.5, 2.0], [0.8860929093625314, 2.139040009980677]],
  ['sinh', [3.0, -4.0], [-6.5481200409110025, 7.619231720321411]],
  ['sinh', [-2.0, -0.7], [-2.773975847313226, -2.4236730070455037]],
  ['sinh', [0.001, 2.0], [-0.000416146905904952, 0.9092978814744329]],
  ['sinh', [0.0, 1.0], [0.0, 0.8414709848078965]],
  ['sinh', [-0.25, -3.0], [0.25008429818894123, -0.145553024968058]],
  ['sinh', [1.0, 1e-10], [1.1752011936438014, 1.5430806348152438e-10]],
  ['sinh', [0.9999, 0.01], [1.1749881396010973, 0.015429374064876265]],
  ['cosh', [0.5, 0.25], [1.0925708047319176, 0.12892104172809826]],
  ['cosh', [-1.5, 2.0], [-0.9789478196465577, -1.936148329510507]],
  ['cosh', [3.0, -4.0], [-6.580663040551157, 7.5815527427465454]],
  ['cosh', [-2.0, -0.7], [2.8774859813606826, 2.3364876238771553]],
  ['cosh', [0.001, 2.0], [-0.416147044620578, 0.0009092975783752604]],
  ['cosh', [0.0, 1.0], [0.5403023058681398, 0.0]],
  ['cosh', [-0.25, -3.0], [-1.0210912297761832, 0.035648652183990444]],
  ['cosh', [1.0, 1e-10], [1.5430806348152437, 1.1752011936438014e-10]],
  ['cosh', [0.9999, 0.01], [1.5428859748978652, 0.011750273074391315]],
  ['tanh', [0.5, 0.25], [0.4854872810241353, 0.19805544995134958]],
  ['tanh', [-1.5, 2.0], [-1.0641443991765371, -0.08039101531016819]],
  ['tanh', [3.0, -4.0], [1.000709536067233, -0.00490825806749606]],
  ['tanh', [-2.0, -0.7], [-0.9931479215547802, -0.035862965214044924]],
  ['tanh', [0.001, 2.0], [0.005774369710115184, -2.1850272460377234]],
  ['tanh', [0.0, 1.0], [0.0, 1.557407724654902]],
  ['tanh', [-0.25, -3.0], [-0.24959107241921707, 0.13383274251519145]],
  ['tanh', [1.0, 1e-10], [0.7615941559557649, 4.199743416140262e-11]],
  ['tanh', [0.9999, 0.01], [0.7615841437087233, 0.004200279549239717]],
  ['pow', [1.5, -0.5], [1.5175608185073357, 0.7391565949954766], [0.3, 1.2]],
  ['pow', [-2.0, 1.0], [0.3435607497225126, 1.455346690225355], [0.5, 0.0]],
  ['pow', [0.0, 1.0], [0.20787957635076193, 0.0], [0.0, 1.0]],
  ['pow', [-3.0, 0.5], [-0.044962736163717855, 0.0774831828596258], [-1.5, 0.25]],
  ['pow', [2.0, 3.0], [-46.0, 9.0], [3.0, 0.0]],
];

/** Large and tiny magnitudes, where naive formulas overflow or underflow. */
const EXTREME: Array<[string, Pair, Pair]> = [
  ['sqrt', [1e308, 1e308], [1.09868411346781e154, 4.5508986056222734e153]],
  ['sqrt', [-1e308, 1e-300], [0.0, 1e154]],
  ['log', [1e308, 1e308], [709.542782232446, 0.7853981633974483]],
  ['log', [-1e308, 1e308], [709.542782232446, 2.356194490192345]],
  ['exp', [709.9, 0.5], [1.7739471950198739e308, 9.691117694907651e307]],
  ['sinh', [710.0, 0.3], [1.067108358314954e308, 3.3009529748822985e307]],
  ['cosh', [-710.0, 0.3], [1.067108358314954e308, -3.3009529748822985e307]],
  ['tanh', [400.0, 1.0], [1.0, 0.0]],
  ['tanh', [-30.0, 2.0], [-1.0, -1.325389839079891e-26]],
  ['tan', [1.0, 400.0], [0.0, 1.0]],
  ['sin', [0.5, -700.0], [2.431243745554885e303, -4.45036182472841e303]],
  ['log', [1e-300, 1e-300], [-690.4289543079337, 0.7853981633974483]],
  ['sqrt', [1e-310, 0.0], [9.999999999999986e-156, 0.0]],
];

/** |got − want| ≤ tol · max(1, |want|), with infinities and NaN compared exactly. */
function close(got: ComplexValue, want: Pair, tol = 1e-12): boolean {
  const part = (g: number, w: number): boolean => {
    if (!Number.isFinite(w)) return Object.is(g, w) || (Number.isNaN(g) && Number.isNaN(w));
    return Math.abs(g - w) <= tol * Math.max(1, Math.hypot(want[0], want[1]));
  };
  return part(got.re, want[0]) && part(got.im, want[1]);
}

const z = (re: number, im: number): ComplexValue => ({ re, im });
const show = (v: ComplexValue): string => `(${v.re}, ${v.im})`;

test('complex functions — reference values to 1e-12', t => {
  for (const [name, [re, im], want, w] of REFERENCE) {
    const got = name === 'pow' ? cpow(z(re, im), z(w![0], w![1])) : UNARY[name](z(re, im));
    const label =
      name === 'pow' ? `pow(${re}+${im}i, ${w![0]}+${w![1]}i)` : `${name}(${re}+${im}i)`;
    t.ok(close(got, want), `${label} = ${show(got)} ≈ (${want[0]}, ${want[1]})`);
  }
  t.end();
});

test('complex functions — large and tiny magnitudes stay finite (no spurious overflow)', t => {
  for (const [name, [re, im], want] of EXTREME) {
    const got = UNARY[name](z(re, im));
    t.ok(close(got, want), `${name}(${re}+${im}i) = ${show(got)} ≈ (${want[0]}, ${want[1]})`);
  }
  t.equal(cabs(z(1e308, 1e308)), 1.4142135623730951e308, 'abs(1e308 + 1e308i) is finite');
  t.ok(
    close(cpow(z(1e300, 1e300), z(0.5, 0)), [1.09868411346781e150, 4.550898605622274e149]),
    'pow(1e300+1e300i, 0.5)'
  );
  t.end();
});

test('complex functions — spot checks from the ticket', t => {
  t.ok(close(clog(z(-1, 0)), [0, Math.PI]), 'log(-1) = iπ');
  t.ok(close(csqrt(z(-4, 0)), [0, 2]), 'sqrt(-4) = 2i');
  t.ok(close(cexp(z(0, Math.PI)), [-1, 1.2246467991473532e-16]), 'exp(iπ) ≈ −1');
  t.end();
});

test('complex functions — branch cuts on the negative real axis', t => {
  // The sign of the zero imaginary part picks the side (C99 Annex G).
  t.ok(close(clog(z(-2, 0)), [Math.LN2, Math.PI]), 'log(-2 + 0i) = ln 2 + iπ (upper side)');
  t.ok(close(clog(z(-2, -0)), [Math.LN2, -Math.PI]), 'log(-2 − 0i) = ln 2 − iπ (lower side)');
  t.ok(close(clog(z(-2, 1e-300)), [Math.LN2, Math.PI]), 'just above the cut');
  t.ok(close(clog(z(-2, -1e-300)), [Math.LN2, -Math.PI]), 'just below the cut');
  t.ok(close(csqrt(z(-4, 0)), [0, 2]), 'sqrt(-4 + 0i) = 2i');
  t.ok(close(csqrt(z(-4, -0)), [0, -2]), 'sqrt(-4 − 0i) = −2i');
  t.ok(close(csqrt(z(-4, 1e-9)), [2.5e-10, 2]), 'sqrt just above the cut');
  t.ok(close(csqrt(z(-4, -1e-9)), [2.5e-10, -2]), 'sqrt just below the cut');
  t.equal(carg(z(-1, 0)), Math.PI, 'arg(-1 + 0i) = π');
  t.equal(carg(z(-1, -0)), -Math.PI, 'arg(-1 − 0i) = −π');
  // pow inherits log's cut.
  t.ok(close(cpow(z(-1, 0), z(0.5, 0)), [6.123233995736766e-17, 1]), 'pow(-1 + 0i, 0.5) = i');
  t.ok(close(cpow(z(-1, -0), z(0.5, 0)), [6.123233995736766e-17, -1]), 'pow(-1 − 0i, 0.5) = −i');
  // The real axis right of zero is not a cut.
  t.ok(close(csqrt(z(4, -0)), [2, -0]), 'sqrt(4 − 0i) = 2');
  t.ok(close(clog(z(1, -0)), [0, -0]), 'log(1 − 0i) = 0');
  t.end();
});

test('complex functions — values at zero', t => {
  const log0 = clog(z(0, 0));
  t.equal(log0.re, -Infinity, 'log(0) has real part −∞');
  t.equal(log0.im, 0, 'log(+0 + 0i) has imaginary part 0');
  t.equal(clog(z(-0, 0)).im, Math.PI, 'log(−0 + 0i) has imaginary part π');
  t.deepEqual(csqrt(z(0, 0)), z(0, 0), 'sqrt(0) = 0');
  t.ok(Object.is(csqrt(z(0, -0)).im, -0), 'sqrt(0 − 0i) keeps −0');
  t.deepEqual(cexp(z(0, 0)), z(1, 0), 'exp(0) = 1');
  t.deepEqual(csin(z(0, 0)), z(0, 0), 'sin(0) = 0');
  t.deepEqual(ccos(z(0, 0)), z(1, -0), 'cos(0) = 1');
  t.deepEqual(ctan(z(0, 0)), z(0, 0), 'tan(0) = 0');
  t.deepEqual(ctanh(z(0, 0)), z(0, 0), 'tanh(0) = 0');
  t.equal(cabs(z(0, 0)), 0, 'abs(0) = 0');
  t.equal(carg(z(0, 0)), 0, 'arg(0) = 0');
  t.deepEqual(cpow(z(0, 0), z(0, 0)), z(1, 0), 'pow(0, 0) = 1');
  t.deepEqual(cpow(z(0, 0), z(2.5, 1)), z(0, 0), 'pow(0, w) = 0 for Re w > 0');
  t.deepEqual(cpow(z(0, 0), z(-1, 0)), z(Infinity, 0), 'pow(0, -1) = ∞');
  t.end();
});

test('complex functions — infinities follow C99 Annex G where it matters', t => {
  t.deepEqual(cexp(z(Infinity, 0)), z(Infinity, 0), 'exp(+∞ + 0i) = +∞ (no ∞·0 NaN)');
  t.deepEqual(csqrt(z(-3, Infinity)), z(Infinity, Infinity), 'sqrt(x + i∞) = ∞ + i∞');
  t.deepEqual(csqrt(z(-Infinity, 2)), z(0, Infinity), 'sqrt(−∞ + iy) = 0 + i∞');
  t.deepEqual(ctanh(z(Infinity, 1)), z(1, 0), 'tanh(+∞ + iy) = 1');
  t.equal(clog(z(Infinity, -Infinity)).re, Infinity, 'log(∞ − i∞) has real part ∞');
  t.end();
});

test('complex functions — integer powers are exact', t => {
  t.deepEqual(cpow(z(-2, 0), z(2, 0)), z(4, 0), 'pow(-2, 2) = 4 exactly');
  t.deepEqual(cpow(z(0, 1), z(2, 0)), z(-1, 0), 'pow(i, 2) = −1 exactly');
  t.deepEqual(cpow(z(1, 1), z(3, 0)), z(-2, 2), '(1 + i)³ = −2 + 2i');
  t.ok(close(cpow(z(2, 0), z(-2, 0)), [0.25, 0]), 'pow(2, -2) = 1/4');
  t.end();
});

test('complex functions — abs, arg, re, im return real; conj', t => {
  t.equal(cabs(z(3, -4)), 5, 'abs(3 − 4i) = 5');
  t.equal(carg(z(0, 2)), Math.PI / 2, 'arg(2i) = π/2');
  t.equal(cre(z(3, -4)), 3, 're');
  t.equal(cim(z(3, -4)), -4, 'im');
  t.deepEqual(cconj(z(3, -4)), z(3, 4), 'conj(3 − 4i) = 3 + 4i');
  t.end();
});

// ── WGSL parity ────────────────────────────────────────────────────

interface V2 {
  x: number;
  y: number;
}

/**
 * Translate the scalar-style WGSL helpers to JS: `fn f(a: T) -> R {`
 * becomes `function f(a) {`, `let` becomes `const`, `vec2<f32>(…)` a
 * `{x, y}` object, and WGSL builtins resolve to their `Math`
 * equivalents. Vector arithmetic is not supported, which is why the
 * helpers are written in components.
 */
function wgslHelpersToJs(): Record<string, (a: V2, b?: V2) => V2 | number> {
  const names = Object.keys(COMPLEX_WGSL_HELPERS);
  // The builtin-real helpers they call (ticket 0305).
  const real = ['real_exp', 'real_sinh', 'real_cosh'].map(n => REAL_WGSL_HELPERS[n]);
  let src = [...real, ...Object.values(COMPLEX_WGSL_HELPERS)].join('\n');
  src = src
    .replace(/fn (\w+)\(([^)]*)\)\s*->\s*[\w<>]+\s*\{/g, (_m, name: string, params: string) => {
      const args = params
        .split(',')
        .map(p => p.split(':')[0].trim())
        .filter(Boolean);
      return `function ${name}(${args.join(', ')}) {`;
    })
    .replace(/vec2<f32>\(/g, 'V(')
    .replace(/\blet\b/g, 'const');
  t_assertTranslated(src);
  const builtins: Record<string, unknown> = {
    V: (x: number, y: number): V2 => ({ x, y }),
    exp: Math.exp,
    log: Math.log,
    sqrt: Math.sqrt,
    abs: Math.abs,
    max: Math.max,
    min: Math.min,
    sign: Math.sign,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    sinh: Math.sinh,
    cosh: Math.cosh,
    atan2: Math.atan2,
    select: (f: number, tr: number, cond: boolean) => (cond ? tr : f),
    floor: Math.floor,
    ldexp: (x: number, e: number) => x * 2 ** e,
    i32: Math.trunc,
  };
  const factory = new Function(
    ...Object.keys(builtins),
    `"use strict";\n${src}\nreturn { ${names.join(', ')} };`
  );
  return factory(...Object.values(builtins));
}

/** Fail loudly if WGSL syntax the translation doesn't handle slips in. */
function t_assertTranslated(src: string): void {
  for (const bad of ['vec2<', 'f32', '->', 'var ']) {
    if (src.includes(bad)) throw new Error(`untranslated WGSL "${bad}" in helper source`);
  }
}

const GRID: ComplexValue[] = [];
for (let re = -3; re <= 3; re += 0.75) {
  for (let im = -3; im <= 3; im += 0.75) GRID.push(z(re, im));
}

function parity(
  t: test.Test,
  name: string,
  wgsl: (a: V2, b?: V2) => V2 | number,
  js: (a: ComplexValue, b?: ComplexValue) => ComplexValue | number,
  points: Array<[ComplexValue, ComplexValue?]>
): void {
  let worst = -1;
  let where = '';
  for (const [a, b] of points) {
    const w = wgsl({ x: a.re, y: a.im }, b && { x: b.re, y: b.im });
    const j = js(a, b);
    const wv = typeof w === 'number' ? z(w, 0) : z(w.x, w.y);
    const jv = typeof j === 'number' ? z(j, 0) : j;
    let err: number;
    if (!Number.isFinite(jv.re) || !Number.isFinite(jv.im)) {
      err = Object.is(wv.re, jv.re) && Object.is(wv.im, jv.im) ? 0 : Infinity;
    } else {
      err = Math.hypot(wv.re - jv.re, wv.im - jv.im) / Math.max(1, Math.hypot(jv.re, jv.im));
    }
    if (!(err <= worst)) {
      worst = err;
      where = `${show(a)}${b ? ', ' + show(b) : ''}`;
    }
  }
  t.ok(
    worst <= 2e-11,
    `${name}: WGSL helper matches JS on ${points.length} points (worst ${worst.toExponential(2)} at ${where})`
  );
}

test('complex functions — each WGSL helper computes what its JS twin does', t => {
  const w = wgslHelpersToJs();
  const unary = GRID.map(p => [p] as [ComplexValue]);
  const pairs: Array<[string, (a: V2) => V2 | number, (a: ComplexValue) => ComplexValue | number]> =
    [
      ['cexp', w.cexp, cexp],
      ['clog', w.clog, clog],
      ['csqrt', w.csqrt, csqrt],
      ['csin', w.csin, csin],
      ['ccos', w.ccos, ccos],
      ['ctan', w.ctan, ctan],
      ['csinh', w.csinh, csinh],
      ['ccosh', w.ccosh, ccosh],
      ['ctanh', w.ctanh, ctanh],
      ['cabs', w.cabs, cabs],
      ['carg', w.carg, carg],
    ];
  for (const [name, wf, jf] of pairs) parity(t, name, wf, jf, unary);

  // pow away from z = 0 (where the JS version distinguishes Re w ≤ 0).
  const exponents = [z(0.5, 0), z(2, 0), z(-1.5, 0.25), z(0, 1), z(1.25, -0.75)];
  const powPoints: Array<[ComplexValue, ComplexValue]> = [];
  for (const p of GRID) {
    if (p.re === 0 && p.im === 0) continue;
    for (const e of exponents) powPoints.push([p, e]);
  }
  parity(t, 'cpow', w.cpow, (a, b) => cpow(a, b!), powPoints);

  // pow at z = 0 (ticket 0496). WGSL has no ∞ or NaN: where JS is not
  // finite, the helper returns the not-drawn marker (f32 max), which the
  // realness test rejects; where JS is 0, so is WGSL.
  const MARKER = 3.4028234e38;
  for (const e of [z(2, 0), z(0.5, 1), z(-1, 0), z(-0.5, 0), z(-1.5, 0.25), z(0, 1), z(0, -2)]) {
    const j = cpow(z(0, 0), e);
    const g = w.cpow({ x: 0, y: 0 }, { x: e.re, y: e.im }) as V2;
    if (Number.isFinite(j.re) && Number.isFinite(j.im)) {
      t.deepEqual(g, { x: j.re, y: j.im }, `pow(0, ${show(e)}): WGSL = JS = ${show(j)}`);
    } else {
      t.ok(g.x >= MARKER, `pow(0, ${show(e)}): JS ${show(j)}, WGSL the not-drawn marker`);
    }
  }

  // tanh/tan switch to the large-|x| form at 9 in WGSL (f32) and 22 in JS;
  // between the two they agree to f32 precision.
  const far = [9, 12, 20, -15].flatMap(x => [-2, 0.3, 1.1].map(y => [z(x, y)] as [ComplexValue]));
  let worst = 0;
  for (const [p] of far) {
    const a = w.ctanh({ x: p.re, y: p.im }) as V2;
    const b = ctanh(p);
    worst = Math.max(worst, Math.hypot(a.x - b.re, a.y - b.im));
  }
  t.ok(
    worst < 1e-7,
    `ctanh large-|x| form agrees to f32 precision (worst ${worst.toExponential(2)})`
  );
  t.end();
});

test('0999: modulus is sqrt(x² + y²) in range, Math.hypot outside, never over- or underflowing', t => {
  // Each case: within 2 units in the last place of Math.hypot, and finite where it is.
  let seed = 999;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  let worst = 0;
  let fast = 0;
  let notSqrt = 0;
  let n = 0;
  for (const e of [
    -320, -310, -300, -200, -151, -150, -100, -16, 0, 16, 100, 150, 154, 155, 200, 300, 308,
  ]) {
    for (let k = 0; k < 2000; k++) {
      const x = (2 * rand() - 1) * 10 ** e;
      const y = (2 * rand() - 1) * 10 ** e;
      const h = Math.hypot(x, y);
      const m = modulus(x, y);
      n++;
      if (x * x + y * y >= MODULUS_FAST_MIN && x * x + y * y < Infinity) {
        fast++;
        if (!Object.is(m, Math.sqrt(x * x + y * y))) notSqrt++;
      }
      worst = Math.max(worst, h === 0 ? Math.abs(m) : Math.abs(m - h) / h);
    }
  }
  t.ok(
    worst <= 2 * Number.EPSILON,
    `${n} points, ${fast} on the fast path: relative ${worst.toExponential(2)}`
  );
  t.equal(notSqrt, 0, 'on the fast path it is Math.sqrt(x * x + y * y)');
  t.ok(fast > 0 && fast < n, 'both paths are taken');
  t.equal(
    modulus(1e300, 1e300),
    Math.hypot(1e300, 1e300),
    'a part above 1e154: Math.hypot, finite'
  );
  t.equal(modulus(3e-160, 4e-160), 5e-160, 'both parts below 1e-150: Math.hypot, not 0');
  t.equal(modulus(Number.MIN_VALUE, 0), Number.MIN_VALUE, 'the smallest subnormal');
  t.equal(modulus(Infinity, NaN), Infinity, 'an infinite part beside NaN is ∞, as Math.hypot');
  t.equal(modulus(NaN, -Infinity), Infinity, 'either way round');
  t.ok(Number.isNaN(modulus(NaN, 1)), 'NaN with a finite part is NaN');
  t.ok(Object.is(modulus(-0, -0), 0), '|−0 − 0i| is +0');
  t.equal(modulus(3, 4), 5, '|3 + 4i| = 5');
  t.end();
});
