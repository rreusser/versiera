/**
 * Tuples in the math facade (D52 §3, ticket 1371): `compile`, `evaluate`,
 * `code` and the safe entry give one value, the plot's.
 */

import test from 'tape';
import { createMath, type MathValue } from './math.js';
import { createMath as createSafeMath } from './safe.js';

const DEFINITIONS = [
  'p := (1, 2)',
  '(u, v) := p',
  't := ((1, 2), 3)',
  '((a1, a2), a3) := t',
  'f(s) := (s, s^2)',
  'g((a, b)) := a - 10 * b',
  'h(z) := z^2',
  'd(p, q) := (p - q)[0]',
];
const VARS = { x: 3, k: 1 };

/** `source` by each road. */
function roads(source: string): [string, () => unknown][] {
  const jit = () => DEFINITIONS.reduce((m, s) => m.define(s), createMath());
  const safe = () => DEFINITIONS.reduce((m, s) => m.define(s), createSafeMath());
  const { x, k } = VARS;
  return [
    ['evaluate', () => jit().evaluate<MathValue>(source, VARS)],
    ['compile', () => jit().compile<MathValue>(source)(VARS)],
    ['safe evaluate', () => safe().evaluate<MathValue>(source, VARS)],
    ['safe compile', () => safe().compile<MathValue>(source)(VARS)],
    // Booleans are 1 and 0 from the others.
    [
      'code',
      () => {
        const code = jit().code(source);
        const v = new Function('x', 'k', 'sqrt', `return ${code};`)(x, k, Math.sqrt);
        return typeof v === 'boolean' ? Number(v) : v;
      },
    ],
  ];
}

test('1371: a tuple is an array of its components, by every road', t => {
  const cases: [string, MathValue][] = [
    ['(1, 2)[0]', 1],
    ['(x, 2 * x)', [3, 6]],
    ['(1,)', [1]],
    ['((1, 2), 3)', [[1, 2], 3]],
    // Names, patterns and functions.
    ['p', [1, 2]],
    ['u + 10 * v', 21],
    ['a1 + 10 * a2 + 100 * a3', 321],
    ['f(x)', [3, 9]],
    ['f(x)[1]', 9],
    ['g((3, 4))', -37],
    ['g(p)', -19],
    ['d(p, (5, 5))', -4],
    // Arithmetic at every depth.
    ['p / 2 - (x, 0)', [-2.5, 1]],
    ['-t', [[-1, -2], -3]],
    ['t + 2 * t', [[3, 6], 9]],
    ['t == t', 1],
    ['t != (p, 4)', 1],
    ['p == (1, 3)', 0],
    // Read by an index.
    ['t[0][1]', 2],
    ['p[k]', 2],
    ['p[k + 1]', NaN],
    ['(2 + 3i)[1]', 3],
    ['sum(p[j], j in 0..1)', 3],
    // Choices and sums.
    ['if(x > 0, p, (5, 6))', [1, 2]],
    ['if(x < 0, p)', [NaN, NaN]],
    ['sum(f(j), j in 1..3)', [6, 14]],
    // Where a list of numbers is read.
    ['sum(p)', 3],
    ['prod((2, 3, 4))', 24],
    ['max((1, 5, 2))', 5],
    ['min((3, 1, 2))', 1],
    ['length(t)', 2],
  ];
  for (const [source, want] of cases) {
    for (const [road, run] of roads(source)) t.deepEqual(run(), want, `${road}: ${source}`);
  }
  for (const [road, run] of roads('(1, sqrt(-x))').slice(0, 4)) {
    t.deepEqual(run(), [1, NaN], `${road}: a component that is not real is NaN`);
  }
  t.end();
});

test('1371: a point is a complex number where a function needs one (D52 §3)', t => {
  const m = DEFINITIONS.reduce((math, s) => math.define(s), createMath());
  t.equal(m.evaluate('abs((3, 4))'), 5, 'a library function');
  t.deepEqual(m.evaluate('h(p)[0]'), -3, 'a parameter: (1 + 2i)^2 = -3 + 4i');
  t.equal(m.evaluate('im(h(p))'), 4);
  t.end();
});

test('1371: the errors are the plot\u2019s', t => {
  const cases: [string, RegExp][] = [
    ['(1, 2) + (1, 2, 3)', /adds a 2-tuple and a 3-tuple; tuples of different lengths/],
    ['t + (1, 2, 3)', /adds a \(\(·, ·\), ·\) tuple and a 3-tuple; tuples of different shapes/],
    ['(1, 2) * (3, 4)', /multiplies a 2-tuple and a 2-tuple; tuples have no product/],
    ['(1, 2) + 3i', /adds a 2-tuple and a number; a tuple and a number do not mix/],
    ['p^2', /raises a 2-tuple to a power/],
    ['p < p', /tuples are compared only with `==` and `!=`/],
    ['p[2]', /is a 2-tuple, so its indexes are 0 to 1/],
    ['p[-1]', /never negative/],
    ['p[0.5]', /an index is a whole number from 0/],
    ['x[2]', /is a number, and only a tuple has components/],
    ['(a, b, c) := p', /`\(a, b, c\)( := p)?` names 3 components of a 2-tuple/],
    ['g((1, 2, 3))', /`\(a, b\)` names 2 components(, and g's argument is| of) a 3-tuple/],
    ['sin(t)', /is a \(\(·, ·\), ·\) tuple, where a number is needed/],
    ['sum(t)', /sum takes numbers, and (a component|`t\[0\]`) is a 2-tuple/],
    ['(1, "a")', /components are numbers or tuples; `"a"` is a string/],
    // Meaningful, and not computed yet (D55 §2).
    ['t[k]', /is not supported yet .*(chooses between a 2-tuple and a number|`t\[k\]`)/],
  ];
  for (const [source, message] of cases) {
    for (const [road, run] of roads(source)) t.throws(run, message, `${road}: ${source}`);
  }
  t.end();
});

test('1371: code by target', t => {
  const m = createMath().define('r := 2');
  t.equal(m.code('(x, r * x)'), '[x, (2 * x)]', 'JavaScript: an array');
  t.equal(m.code('(x, (1, r))', { target: 'string' }), '(x, (1, 2))');
  t.equal(m.code('(x, r * x)[1]', { target: 'wgsl' }), '(2.0 * x)', 'a component on a shader');
  t.throws(
    () => m.code('(x, 1)', { target: 'wgsl' }),
    /is not supported yet \(this is a tuple, and the target is wgsl\)/
  );
  t.equal(m.code('P[k]', { target: 'latex' }), 'P_{k}', 'LaTeX is the expression as written');
  t.end();
});

test('1371: what a definition reads', t => {
  for (const [name, create] of [
    ['jit', createMath],
    ['safe', createSafeMath],
  ] as const) {
    const run = (definitions: string[], source: string, vars = {}) =>
      definitions.reduce((m, s) => m.define(s), create()).evaluate(source, vars);
    t.equal(run(['t := 5', 'f(t) := t^2'], 'f(3)'), 9, `${name}: a parameter hides a definition`);
    t.equal(run(['t := 5', 'h(t) := t + 1', 'f(t) := t * h(t)'], 'f(3)'), 12, `${name}: passed on`);
    t.equal(
      run(['g := x', 'f(x) := x + g'], 'f(3)', { x: 100 }),
      103,
      `${name}: a parameter does not capture the name a definition reads`
    );
    t.equal(run(['f(t) := t * k'], 'f(2)', { k: 3 }), 6, `${name}: a body reads the inputs`);
  }
  t.end();
});
