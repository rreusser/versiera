/**
 * The WGSL test interpreter reads the WGSL a color writes (ticket 1981):
 * `vec3f` and `vec4f`, their constructors and swizzles, arithmetic,
 * comparison, `select`, `all` and `any` component by component, the
 * built-ins over vectors with the off-domain rule per component, arrays
 * read by index, `mat3x3f * vec3f` and module-level `const`. Three of the
 * color library's functions (`COLOR_WGSL`, ticket 1312) run here and
 * match their JavaScript twins; `color/wgsl.test.ts` runs the rest.
 */

import test from 'tape';
import { INDETERMINATE, parseWgsl } from './wgsl-interpreter.js';
import { COLOR_WGSL, linearToSrgb, mapColor, srgbToLinear } from '../color/main.js';

type V = { x: number; y: number; z?: number; w?: number };

/** Run `fn f() -> T { return <expr>; }` with `pre` before it. */
function run(expr: string, pre = ''): unknown {
  return parseWgsl(`${pre}\nfn f() -> f32 { return ${expr}; }`).call('f', []);
}

const near = (a: number, b: number, eps = 1e-12) => Math.abs(a - b) <= eps;
const parts = (v: V) => [v.x, v.y, v.z, v.w].filter(c => c !== undefined) as number[];

test('1981 (1): vec3f, vec4f and their spellings in constructors, parameters and return types', t => {
  t.deepEqual(run('vec3f(1.0, 2.0, 3.0)'), { x: 1, y: 2, z: 3 });
  t.deepEqual(run('vec4f(1.0, 2.0, 3.0, 4.0)'), { x: 1, y: 2, z: 3, w: 4 });
  t.deepEqual(run('vec3<f32>(1.0, 2.0, 3.0)'), { x: 1, y: 2, z: 3 });
  t.deepEqual(run('vec4<f32>(1.0, 2.0, 3.0, 4.0)'), { x: 1, y: 2, z: 3, w: 4 });
  t.deepEqual(run('vec2f(1.0, 2.0)'), { x: 1, y: 2 }, 'a vec2 is still { x, y }');
  const m = parseWgsl(`
    fn g(a: vec3<f32>, b: vec4f) -> vec4<f32> { return b + vec4f(a, 0.0); }
    fn h(a: vec3f) -> vec3f { return a; }
  `);
  t.deepEqual(
    m.call('g', [
      { x: 1, y: 2, z: 3 },
      { x: 1, y: 1, z: 1, w: 1 },
    ]),
    {
      x: 2,
      y: 3,
      z: 4,
      w: 1,
    }
  );
  t.deepEqual(m.call('h', [{ x: 1, y: 2, z: 3 }]), { x: 1, y: 2, z: 3 });
  t.end();
});

test('1981 (2): constructors repeat a number, take one per component, or mix vectors and numbers', t => {
  t.deepEqual(run('vec3f(0.5)'), { x: 0.5, y: 0.5, z: 0.5 });
  t.deepEqual(run('vec4f(0.25)'), { x: 0.25, y: 0.25, z: 0.25, w: 0.25 });
  t.deepEqual(run('vec3f()'), { x: 0, y: 0, z: 0 });
  t.deepEqual(run('vec4f(rgb, 1.0)', 'const rgb = vec3f(0.1, 0.2, 0.3);'), {
    x: 0.1,
    y: 0.2,
    z: 0.3,
    w: 1,
  });
  t.deepEqual(run('vec3f(xy, 0.0)', 'const xy = vec2f(1.0, 2.0);'), { x: 1, y: 2, z: 0 });
  t.deepEqual(
    run('vec4f(a.xy, b.xy)', 'const a = vec3f(1.0, 2.0, 3.0);\nconst b = vec2f(4.0, 5.0);'),
    { x: 1, y: 2, z: 4, w: 5 }
  );
  t.throws(() => run('vec3f(1.0, 2.0)'), /wgsl: cannot read vec3 of 2 components/);
  t.throws(() => run('vec4f(vec3f(1.0), vec2f(1.0))'), /wgsl: cannot read vec4 of 5/);
  t.end();
});

test('1981 (3): components by .xyzw and .rgba, one or several at once', t => {
  const pre = 'const v = vec4f(1.0, 2.0, 3.0, 4.0);\nconst u = vec3f(5.0, 6.0, 7.0);';
  t.equal(run('v.x', pre), 1);
  t.equal(run('v.w', pre), 4);
  t.equal(run('v.r', pre), 1);
  t.equal(run('v.g', pre), 2);
  t.equal(run('v.b', pre), 3);
  t.equal(run('v.a', pre), 4);
  t.deepEqual(run('v.rgb', pre), { x: 1, y: 2, z: 3 });
  t.deepEqual(run('v.xyz', pre), { x: 1, y: 2, z: 3 });
  t.deepEqual(run('v.xy', pre), { x: 1, y: 2 });
  t.deepEqual(run('v.zw', pre), { x: 3, y: 4 });
  t.deepEqual(run('u.bgr', pre), { x: 7, y: 6, z: 5 });
  t.deepEqual(run('v.wzyx', pre), { x: 4, y: 3, z: 2, w: 1 });
  t.throws(() => run('u.w', pre), /wgsl: no member w of a vec3/);
  t.throws(() => run('u.xg', pre), /wgsl: no member xg/, 'the two sets do not mix');
  t.end();
});

test('1981 (4): + - * / and unary - component by component, a number on either side', t => {
  const pre = 'const a = vec3f(1.0, 2.0, 3.0);\nconst b = vec3f(4.0, 5.0, 6.0);';
  t.deepEqual(run('a + b', pre), { x: 5, y: 7, z: 9 });
  t.deepEqual(run('b - a', pre), { x: 3, y: 3, z: 3 });
  t.deepEqual(run('a * b', pre), { x: 4, y: 10, z: 18 });
  t.deepEqual(run('b / a', pre), { x: 4, y: 2.5, z: 2 });
  t.deepEqual(run('-a', pre), { x: -1, y: -2, z: -3 });
  t.deepEqual(run('0.5 * a', pre), { x: 0.5, y: 1, z: 1.5 });
  t.deepEqual(run('a + 1.0', pre), { x: 2, y: 3, z: 4 });
  t.deepEqual(run('1.0 - vec4f(0.25)', pre), { x: 0.75, y: 0.75, z: 0.75, w: 0.75 });
  t.throws(() => run('a + vec2f(1.0)', pre), /wgsl: cannot read vectors of 3 and 2 components/);
  t.end();
});

test('1981 (5): vector comparison, select per component, all and any', t => {
  const pre = 'const c = vec3f(0.01, 0.5, 0.04045);';
  t.deepEqual(run('c <= vec3f(0.04045)', pre), { x: true, y: false, z: true });
  t.deepEqual(run('select(vec3f(1.0), vec3f(2.0), c <= vec3f(0.04045))', pre), {
    x: 2,
    y: 1,
    z: 2,
  });
  t.deepEqual(run('select(vec3f(1.0), vec3f(2.0), true)', pre), { x: 2, y: 2, z: 2 });
  t.deepEqual(run('select(vec3f(1.0), vec3f(2.0), false)', pre), { x: 1, y: 1, z: 1 });
  t.equal(run('select(1.0, 2.0, 3.0 < 4.0)'), 2, 'a scalar select as before');
  t.equal(run('all(c <= vec3f(0.04045))', pre), false);
  t.equal(run('any(c <= vec3f(0.04045))', pre), true);
  t.equal(run('all(c <= vec3f(1.0))', pre), true);
  t.equal(run('any(c > vec3f(1.0))', pre), false);
  t.end();
});

test('1981 (6): built-ins over vec3 and vec4, a number repeated; dot, length, step, smoothstep', t => {
  const pre = 'const v = vec3f(-1.5, 0.25, 2.75);';
  t.deepEqual(run('abs(v)', pre), { x: 1.5, y: 0.25, z: 2.75 });
  t.deepEqual(run('sign(v)', pre), { x: -1, y: 1, z: 1 });
  t.deepEqual(run('floor(v)', pre), { x: -2, y: 0, z: 2 });
  t.deepEqual(run('fract(v)', pre), { x: 0.5, y: 0.25, z: 0.75 });
  t.deepEqual(run('clamp(v, 0.0, 1.0)', pre), { x: 0, y: 0.25, z: 1 });
  t.deepEqual(run('max(v, vec3f(0.0))', pre), { x: 0, y: 0.25, z: 2.75 });
  t.deepEqual(run('min(v, vec3f(0.0))', pre), { x: -1.5, y: 0, z: 0 });
  t.deepEqual(run('mix(vec3f(0.0), vec3f(2.0, 4.0, 8.0), 0.5)'), { x: 1, y: 2, z: 4 });
  t.deepEqual(run('mix(vec4f(0.0), vec4f(1.0), vec4f(0.0, 0.25, 0.5, 1.0))'), {
    x: 0,
    y: 0.25,
    z: 0.5,
    w: 1,
  });
  t.deepEqual(run('pow(vec4f(2.0), vec4f(1.0, 2.0, 3.0, 0.5))'), {
    x: 2,
    y: 4,
    z: 8,
    w: Math.SQRT2,
  });
  t.deepEqual(run('sqrt(vec3f(4.0, 9.0, 16.0))'), { x: 2, y: 3, z: 4 });
  const s = run('sin(vec3f(0.0, 1.0, 2.0))') as V;
  t.deepEqual(parts(s), [0, Math.sin(1), Math.sin(2)]);
  const e = run('exp(vec4f(0.0, 1.0, 2.0, 3.0))') as V;
  t.deepEqual(parts(e), [1, Math.E, Math.exp(2), Math.exp(3)]);
  t.equal(run('dot(vec3f(1.0, 2.0, 3.0), vec3f(4.0, 5.0, 6.0))'), 32);
  t.equal(run('dot(vec4f(1.0), vec4f(2.0))'), 8);
  t.equal(run('dot(vec2f(1.0, 2.0), vec2f(3.0, 4.0))'), 11, 'vec2 as before');
  t.equal(run('length(vec3f(2.0, 3.0, 6.0))'), 7);
  t.equal(run('length(vec4f(1.0))'), 2);
  t.equal(run('length(-3.0)'), 3);
  t.deepEqual(run('step(vec3f(0.5), vec3f(0.25, 0.5, 0.75))'), { x: 0, y: 1, z: 1 });
  t.deepEqual(run('step(0.5, vec3f(0.25, 0.5, 0.75))'), { x: 0, y: 1, z: 1 });
  t.equal(run('smoothstep(0.0, 1.0, 0.5)'), 0.5);
  t.deepEqual(run('smoothstep(vec3f(0.0), vec3f(1.0), vec3f(-1.0, 0.25, 2.0))'), {
    x: 0,
    y: 0.15625,
    z: 1,
  });
  t.end();
});

test('1981 (7): the off-domain rule holds per component', t => {
  const v = run('pow(vec3f(-1.0, 8.0, 8.0), vec3f(1.0 / 3.0))') as V;
  t.equal(v.x, INDETERMINATE.pow, 'pow of a negative base: indeterminate');
  t.ok(near(v.y, 2) && near(v.z!, 2), 'the other components: the cube root of 8');
  const w = run('sqrt(vec4f(4.0, -1.0, 9.0, -4.0))') as V;
  t.deepEqual(parts(w), [2, INDETERMINATE.sqrt, 3, INDETERMINATE.sqrt]);
  const faithful = parseWgsl(
    'fn f() -> vec3f { return pow(vec3f(-1.0, 8.0, 8.0), vec3f(1.0 / 3.0)); }',
    {
      faithful: true,
    }
  ).call('f', []) as V;
  t.ok(Number.isNaN(faithful.x), 'faithful: NaN, as JavaScript');
  t.end();
});

test('1981 (8): arrays as values, read by an index from u32 and min', t => {
  const m = parseWgsl(`
    fn pick(x: f32) -> vec3f {
      var s = array<vec3f, 3>(vec3f(1.0), vec3f(2.0), vec3<f32>(3.0, 4.0, 5.0),);
      let i = min(u32(x), 1u);
      return s[i + 1u];
    }
    fn first(x: f32) -> f32 {
      var s = array<f32, 4>(10.0, 20.0, 30.0, 40.0);
      return s[u32(x)];
    }
  `);
  t.deepEqual(m.call('pick', [0.7]), { x: 2, y: 2, z: 2 });
  t.deepEqual(m.call('pick', [5.5]), { x: 3, y: 4, z: 5 });
  t.equal(m.call('first', [2.9]), 30);
  t.throws(() => m.call('first', [4.0]), /wgsl: cannot read index 4 of an array of 4/);
  t.throws(() => run('vec3f(1.0)[0u]'), /wgsl: cannot read an index of a non-array/);
  t.end();
});

test('1981 (9): mat3x3f(c0, c1, c2) * v is c0 * v.x + c1 * v.y + c2 * v.z', t => {
  const pre = `const M = mat3x3f(
    vec3f(1.0, 2.0, 3.0),
    vec3f(4.0, 5.0, 6.0),
    vec3f(7.0, 8.0, 9.0),
  );`;
  t.deepEqual(run('M * vec3f(1.0, 0.0, 0.0)', pre), { x: 1, y: 2, z: 3 });
  t.deepEqual(run('M * vec3f(1.0, 10.0, 100.0)', pre), { x: 741, y: 852, z: 963 });
  t.deepEqual(
    run(
      'mat3x3<f32>(vec3f(2.0, 0.0, 0.0), vec3f(0.0, 3.0, 0.0), vec3f(0.0, 0.0, 4.0)) * vec3f(1.0)'
    ),
    { x: 2, y: 3, z: 4 }
  );
  t.throws(() => run('vec3f(1.0) * M', pre), /wgsl: cannot read/);
  t.throws(() => run('M * M', pre), /wgsl: cannot read/);
  t.throws(() => run('mat3x3f(1.0, 2.0, 3.0)'), /wgsl: cannot read mat3x3f/);
  t.end();
});

test('1981 (10): module-level const, with and without a type', t => {
  const m = parseWgsl(`
    const A = 2.0;
    const B: f32 = A * 3.0;
    const C: vec3f = vec3f(A, B, 1.0);
    fn f(x: f32) -> vec3f { return C * x; }
  `);
  t.deepEqual(m.call('f', [2]), { x: 4, y: 12, z: 2 });
  t.end();
});

test('1981: WGSL outside the list still throws', t => {
  t.throws(
    () => run('mat4x4f(vec4f(1.0), vec4f(1.0), vec4f(1.0), vec4f(1.0)) * vec4f(1.0)'),
    /wgsl: no function mat4x4f/
  );
  t.throws(
    () =>
      parseWgsl('struct S { a: f32 }\nfn f() -> f32 { let s = S(1.0); return s.a; }').call('f', []),
    /wgsl: no function S/
  );
  t.throws(() => run('vec3i(1, 2, 3)'), /wgsl: no function vec3i/);
  t.throws(() => run('array<f32, 2>(1.0, 2.0) + 1.0'), /wgsl: cannot read/);
  t.end();
});

test("1061: a pick's `switch` runs as an if/else chain", t => {
  const m = parseWgsl(`
    fn f(i: f32) -> f32 {
      var r: f32 = 0.0;
      switch (i32(i)) {
        case 0: { r = 10.0; }
        case 1: { r = 20.0; }
        default: { r = -1.0; }
      }
      return r;
    }
  `);
  t.deepEqual(
    [0, 1, 2].map(i => m.call('f', [i])),
    [10, 20, -1]
  );
  t.end();
});

// ---- three of the color library's functions (color/wgsl.ts, ticket 1312) ----

const COLOR = parseWgsl(COLOR_WGSL);
const sinebow = (k: number) => mapColor('sinebow', k)!.slice(0, 3);
const rdbu = (k: number) => mapColor('rdbu', k)!.slice(0, 3);

const TS = Array.from({ length: 101 }, (_, i) => i / 100);

/** How many of the 101 values of t differ from `want` by more than 1e-12. */
function misses(got: (t: number) => V, want: (t: number) => number[]): number {
  return TS.filter(t => {
    const g = parts(got(t));
    const w = want(t);
    return g.length !== 3 || g.some((x, i) => !near(x, w[i]));
  }).length;
}

test('1981: color_sinebow matches mapColor at 101 values of t', t => {
  t.equal(
    misses(x => COLOR.call('color_sinebow', [x]) as V, sinebow),
    0
  );
  t.end();
});

test('1981: color_srgbToLinear and color_linearToSrgb match srgbToLinear and linearToSrgb at 101 values of t', t => {
  // Three components that straddle the thresholds differently.
  const c = (x: number) => [x, x * x, 1 - x];
  const vec = (x: number) => {
    const [r, g, b] = c(x);
    return { x: r, y: g, z: b };
  };
  t.equal(
    misses(
      x => COLOR.call('color_srgbToLinear', [vec(x)]) as V,
      x => c(x).map(srgbToLinear)
    ),
    0
  );
  t.equal(
    misses(
      x => COLOR.call('color_linearToSrgb', [vec(x)]) as V,
      x => c(x).map(linearToSrgb)
    ),
    0
  );
  t.equal(
    misses(
      x => COLOR.call('color_linearToSrgb', [{ x: x - 0.5, y: -x, z: x }]) as V,
      x => [x - 0.5, -x, x].map(linearToSrgb)
    ),
    0,
    'a negative component follows the curve by symmetry, with no pow of a negative base'
  );
  t.end();
});

test('1981: color_rdbu matches mapColor at 101 values of t', t => {
  t.equal(
    misses(x => COLOR.call('color_rdbu', [x]) as V, rdbu),
    0
  );
  t.end();
});

test('2759: & and | on booleans compute both sides; on numbers they are not read', t => {
  t.equal(run('(1.0 < 2.0) & (2.0 < 3.0)'), true);
  t.equal(run('(1.0 < 2.0) & (3.0 < 2.0)'), false);
  t.equal(run('(2.0 < 1.0) | (2.0 < 3.0)'), true);
  t.equal(run('(2.0 < 1.0) | (3.0 < 2.0)'), false);
  t.throws(() => run('1.0 & 2.0'), /booleans only/);
  t.end();
});
