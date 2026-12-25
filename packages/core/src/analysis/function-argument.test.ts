/**
 * Ticket 2696: a function passed as an argument of a user function (D52
 * §4: a function's name is a value). The parameter is called in the body,
 * `g(t)`, or passed on.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from './analyze.js';

function plan(sources: readonly string[]) {
  const cells = sources.map((source, k) => ({ id: `c${k}`, source }));
  return analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, { registry: composeRegistry() });
}

const errors = (sources: readonly string[]) =>
  plan(sources)
    .diagnostics.filter(d => d.severity === 'error')
    .map(d => `${d.cellId} ${d.code ?? d.phase}: ${d.message}`);

/** The last cell's point, which folds to constants. */
function point(sources: readonly string[]): number[] {
  const r = plan(sources);
  const wrong = r.diagnostics.filter(d => d.severity === 'error');
  if (wrong.length > 0) throw new Error(wrong.map(d => d.message).join('; '));
  const stage = r.value.plan.stages.find(
    s => s.kind === 'cpu-points' && s.cellId === `c${sources.length - 1}`
  );
  if (stage?.kind !== 'cpu-points') throw new Error('no point');
  const [p] = stage.points;
  if (!('x' in p)) throw new Error('not a pair');
  return [p.x, p.y].map(c => (c.kind === 'constant' ? (c.value as number) : NaN));
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * (1 + Math.abs(b));

const TWICE = 'twice(g, t) := g(g(t))';

test('2696: a parameter bound to a function is called in the body', t => {
  const rows: [string[], number[]][] = [
    // A library function's name, and a user function's.
    [
      [TWICE, '(twice(sin, 0.5), twice(sqrt, 16))'],
      [Math.sin(Math.sin(0.5)), 2],
    ],
    [
      [TWICE, 'f(t) := t^2 + 1', '(twice(f, 2), 0)'],
      [26, 0],
    ],
    // A derivative, written in place or named.
    [
      ['f(t) := t^3', 'at(g, t) := g(t)', 'df := diff(f)', '(at(diff(f), 2), at(df, 3))'],
      [12, 27],
    ],
    // Passed on to another user function, and to itself in turn.
    [
      ['at(g, t) := g(t)', 'two(g, t) := at(g, at(g, t))', '(two(cos, 0), 0)'],
      [Math.cos(1), 0],
    ],
    // A function of no arguments, of two, and one that takes a function.
    [
      [
        'three() := 3',
        'add(a, b) := a + b',
        'c(g) := g()',
        'p(g, a) := g(a, 1)',
        '(c(three), p(add, 2))',
      ],
      [3, 3],
    ],
    [
      [TWICE, 'both(h, g, t) := h(g, t)', '(both(twice, sqrt, 81), 0)'],
      [3, 0],
    ],
    // A tuple and a list go through as they are.
    [
      [
        'at(g, p) := g(p)',
        'n(q) := q[0] + 2 * q[1]',
        's(L) := sum(L)',
        '(at(n, (1, 2)), at(s, [1, 2, 3]))',
      ],
      [5, 6],
    ],
    // Inside a sum and a comprehension.
    [
      [
        'm(g) := sum(g(k), k in 0..3)',
        'l(g) := [g(k) : k in 1..3]',
        'sq(t) := t^2',
        '(m(sq), l(sq)[2])',
      ],
      [14, 9],
    ],
    // A function that calls the one it is passed to is not a cycle.
    [
      [TWICE, 'h(t) := twice(sqrt, t)', '(twice(h, 256), 0)'],
      [Math.sqrt(2), 0],
    ],
  ];
  for (const [sources, want] of rows) {
    const got = point(sources);
    t.ok(
      got.every((v, k) => near(v, want[k])),
      `${sources.join('; ')}: ${got}`
    );
  }
  t.end();
});

test('2696: a parameter bound to a function is passed to the functions that take one', t => {
  const rows: [string[], number[]][] = [
    [
      ['it(g, t) := iterate(g, t, 3)', 'h(t) := t / 2 + 1', '(it(h, 0), it(h, 2))'],
      [1.75, 2],
    ],
    [
      ['o(g, t) := orbit(g, t, 2)', 'h(t) := 2 * t', '(o(h, 1)[2], 0)'],
      [4, 0],
    ],
    [
      [
        'fo(g, L) := fold(g, 0, L)',
        'add(a, b) := a + b',
        '(fo(add, [1, 2, 3]), fo(max, [1, 5, 2]))',
      ],
      [6, 5],
    ],
    // The derivative of the function passed, at a point.
    [
      [
        'f(t) := t^3',
        'at(g, t) := g(t)',
        'slope(g, t) := at(diff(g), t)',
        '(slope(f, 2), slope(sin, 0))',
      ],
      [12, 1],
    ],
    [
      ['V(u, v) := u^2 * v', 'G := grad(V)', 'at(g, a, b) := g(a, b)', 'at(G, 3, 2)'],
      [12, 9],
    ],
  ];
  for (const [sources, want] of rows) {
    const got = point(sources);
    t.ok(
      got.every((v, k) => near(v, want[k])),
      `${sources.join('; ')}: ${got}`
    );
  }
  // `flow` with the field passed in: the same plan as the field named in place.
  const F = 'F(u, v) := (v, -u)';
  const passed = plan([F, 'run(G, p, T) := flow(G, p, T)', 'run(F, (1, 0), 2)']);
  const direct = plan([F, 'flow(F, (1, 0), 2)']);
  t.deepEqual(
    passed.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'a field passed to flow'
  );
  t.deepEqual(
    passed.value.plan.stages.map(s => s.kind),
    direct.value.plan.stages.map(s => s.kind),
    'runs as the field named in place does'
  );
  t.deepEqual(errors(['V(u, v) := u^2 * v', 'r(W, p) := flow(grad(W), p, 1)', 'r(V, (1, 2))']), []);
  t.end();
});

test('2696: an expression in the axes is the function of the point it is', t => {
  t.deepEqual(point(['at(g, p) := g(p)', '(at(x * y, (2, 3)), at(x + y, (2, 3)))']), [6, 5]);
  t.deepEqual(point(['at(g, p) := g(p)', 'at((y, -x), (2, 3))']), [3, -2]);
  // A complex number is a point of a view with a complex plane.
  t.deepEqual(errors(['dom(g, w) := abs(g(w))', 'dom(z^2 - 1, z / 2)']), []);
  t.deepEqual(errors(['at(g, p) := g(p, 1)', 'at(x * y, (2, 3))']), [
    'c1 wrong-argument-count: `g` is an expression in the axes here, a function of the point (x, y), which takes 1 argument, not 2 (in at)',
  ]);
  t.deepEqual(errors(['at(g, p) := g(p)', 'at(x * y, (1, 2, 3))']), [
    'c1 wrong-argument: `g` is an expression in the axes here, a function of the point (x, y), and `p` is a 3-tuple (in at)',
  ]);
  t.end();
});

test('2696: what is passed does not fit the body: one error at the call', t => {
  const rows: [string[], string][] = [
    [
      [TWICE, 'y = twice(2, x)'],
      'c1 not-a-function: `g` is called as a function, and it is a number here; to multiply write `g * (g(t))` (in twice)',
    ],
    [
      ['sc(a, t) := a * t', 'y = sc(sin, x)'],
      'c1 function-without-arguments: `a` is read as a value, and it is the function `sin` here (in sc)',
    ],
    [
      ['at(g, p) := g(p, 1)', 'y = at(sin, x)'],
      'c1 wrong-argument-count: `g` is `sin` here, which takes 1 argument, not 2 (in at)',
    ],
    [
      [TWICE, 'y = twice(twice, x)'],
      'c1 wrong-argument-count: `g` is `twice` here, which takes 2 arguments, not 1 (in twice)',
    ],
    [
      ['at(g, t) := g(g)', 'y = at(sin, x)'],
      'c1 wrong-argument: `sin` takes numbers, and `g` is the function `sin` (in at)',
    ],
    [
      ['f((a, b), t) := a + b + t', 'y = f(sin, x)'],
      "c1 names-mismatch: f's argument `(a, b)` names the components of a tuple, and it is given the function `sin`",
    ],
    [
      ['it(g, t) := iterate(g, t, 3)', 'y = it(atan2, x)'],
      'c1 iterate-step: the step of `iterate`, `atan2`, takes 2 arguments; it is given one, the value so far (in it)',
    ],
  ];
  for (const [sources, want] of rows) t.deepEqual(errors(sources), [want], sources.join('; '));
  // The definition alone is no error: the parameter may be a function.
  t.deepEqual(errors([TWICE]), [], 'a function that calls its parameter');
  t.deepEqual(
    errors([
      'it(g, t) := iterate(g, t, 3)',
      'd(g, t) := (diff(g), t)',
      'r(g, p) := flow(g, p, 1)',
    ]).filter(e => !e.startsWith('c1 ')),
    [],
    'and one that passes it on'
  );
  t.end();
});

test('2696: a function that reaches itself through an argument is a limit, not a hang', t => {
  const [e] = plan(['r(g, t) := g(g, t)', 'y = r(r, x)']).diagnostics.filter(
    d => d.severity === 'error'
  );
  t.equal(e.code, 'not-supported');
  t.equal(e.cellId, 'c1');
  t.match(e.message, /reads itself is not supported yet \(r, through an argument\)/);
  t.end();
});

test('2696: a function of the language is not passed yet', t => {
  for (const name of ['circle', 'rgb', 'if', 'diff', 'iterate']) {
    const [e] = plan([TWICE, `twice(${name}, 1)`]).diagnostics.filter(d => d.severity === 'error');
    t.equal(e.code, 'not-supported', name);
    t.equal(e.limit, 'language-function-argument', `${name}: the limit`);
    t.ok(e.message.includes(`\`${name}\``), `${name}: named`);
  }
  // A function that calls it is passed.
  t.deepEqual(
    errors(['dot(p, r) := circle(p, r)', 'each(g, p) := g(p, 1)', 'each(dot, (0, 0))']),
    []
  );
  t.end();
});

test('fold along a list that is a parameter (found with ticket 2696)', t => {
  t.deepEqual(
    point(['add(a, b) := a + b', 'fo(L) := fold(add, 0, L)', '(fo([1, 2, 3]), 0)']),
    [6, 0]
  );
  t.deepEqual(errors(['add(a, b) := a + b', 'fo(L) := fold(add, 0, L)', 'y = x * fo(3)']), [
    'c2 wrong-argument: `fold` runs along a list, and `L` is a number (in fo)',
  ]);
  t.end();
});
