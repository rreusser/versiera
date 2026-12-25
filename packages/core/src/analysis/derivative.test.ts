/**
 * Ticket 2196: `diff(f)` and `grad(f)` take a function and return one.
 * The rules themselves are checked in `registry/derivatives.test.ts`.
 */

import test from 'tape';
import { createMath } from '../api/math.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from './analyze.js';

function plan(sources: readonly string[]) {
  const cells = sources.map((source, k) => ({ id: `c${k}`, source }));
  return analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, { registry: composeRegistry() });
}

const errors = (sources: readonly string[]) =>
  plan(sources)
    .diagnostics.filter(d => d.severity === 'error')
    .map(d => `${d.code ?? d.phase}: ${d.message}`);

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

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * (1 + Math.abs(b));

test('2196: diff of a function of one variable', t => {
  const bodies = [
    't^2 * sin(t)',
    '3',
    't',
    'exp(-t^2) / (1 + t)',
    '2^t + t^t',
    't^2^t',
    'if(t < 0, -t, t < 1, t^3, 2 * t)',
    'if(t > 0, t^2)',
    'abs(exp(i * t) - 1)',
    're((1 + i * t)^3) + im(exp(i * t))',
    'arg(1 + i * t)',
    'sum(t^n / n, n in 1..5)',
    'sum([1, 2, 3] * t^2)',
    'min(t, 0.5) + max(t, max(0.2, t^2)) + clamp(t, 0, 1)',
    't % 0.3',
    'a * t^2 + q(t) * q(2 * t)',
    '[t, t^2, t^3][1]',
  ];
  const defs = ['a := 2', 'q(s) := cos(s) / s'];
  for (const body of bodies) {
    for (const at of [0.37, 0.8]) {
      const math = defs.reduce((m, d) => m.define(d), createMath());
      const h = 1e-3;
      const f = (v: number) => math.evaluate(body, { t: v });
      const [a, b, c, d] = [f(at - 2 * h), f(at - h), f(at + h), f(at + 2 * h)];
      const want = (a - 8 * b + 8 * c - d) / (12 * h);
      const [got] = point([...defs, `f(t) := ${body}`, 'g := diff(f)', `(g(${at}), 0)`]);
      t.ok(near(got, want), `${body} at ${at}: ${got}, ${want}`);
    }
  }
  t.end();
});

test('2196: a derivative is a function like any other', t => {
  const V = 'V(p, q) := p^2 * q + sin(q)';
  const rows: [string[], number[]][] = [
    [
      ['g := diff(sin)', '(g(0), g(pi))'],
      [1, -1],
    ],
    [
      ['g := diff(diff(sin))', '(g(1), 0)'],
      [-Math.sin(1), 0],
    ],
    [
      ['g := diff(sin)', 'h := diff(g)', '(h(1), 0)'],
      [-Math.sin(1), 0],
    ],
    [
      ['h := diff(g)', 'g := diff(sin)', '(h(1), 0)'],
      [-Math.sin(1), 0],
    ],
    [
      [V, 'G := grad(V)', 'G(2, 3)'],
      [12, 4 + Math.cos(3)],
    ],
    [
      [V, 'G := grad(V)', 'F(p, q) := -2 * G(p, q)', 'F(2, 0)'],
      [-0, -10],
    ],
    [
      ['G := grad(atan2)', 'G(1, 2)'],
      [0.4, -0.2],
    ],
    // A curve's velocity.
    [
      ['c(t) := (t^2, 3 * t)', 'v := diff(c)', 'v(5)'],
      [10, 3],
    ],
    // Passed by name, and as the call.
    [
      ['f(t) := t^2', 'g := diff(f)', '(iterate(g, 1, 3), 0)'],
      [8, 0],
    ],
    [
      ['f(t) := t^2', '(iterate(diff(f), 1, 3), 0)'],
      [8, 0],
    ],
    // Over a list.
    [
      ['f(t) := t^2', 'g := diff(f)', '(sum(g([1, 2, 3])), sum(g(n), n in 1..3))'],
      [12, 12],
    ],
    // A cell that defines the name is used instead.
    [
      ['diff(t) := 7 * t', '(diff(2), 0)'],
      [14, 0],
    ],
  ];
  for (const [sources, want] of rows) {
    const got = point(sources);
    t.ok(
      got.every((v, k) => near(v, want[k])),
      `${sources.join('; ')}: ${got}`
    );
  }
  for (const field of ['G', 'grad(V)']) {
    const sources = [V, 'G := grad(V)', `{ flow(${field}, (1, 0), t) : 0 <= t <= 1 }`];
    t.deepEqual(errors(sources), [], `flow along ${field}`);
  }
  t.end();
});

test('2196: along a complex variable', t => {
  const of = (body: string) => errors([`f(w) := ${body}`, 'g := diff(f)', 'g(z)']);
  t.deepEqual(of('w^3 + exp(w)'), [], 'an analytic function');
  for (const [body, name] of [
    ['abs(w)^2', 'abs'],
    ['re(w)', 're'],
    ['w * conj(w)', 'conj'],
  ]) {
    t.match(of(body)[0] ?? '', new RegExp(`^complex-value: .*\`${name}\``), body);
  }
  t.match(
    errors(['g := diff(diff(abs))', 'g(z)'])[0] ?? '',
    /^complex-value: /,
    'through a second derivative'
  );
  t.match(
    errors(['s(t) := re(t)', 'd := diff(s)', 'e(t) := d(t^2)', 'g := diff(e)', 'g(z)'])[0] ?? '',
    /^complex-value: /,
    'inside a function that is differentiated'
  );
  t.match(errors(['g := diff(floor)', 'g(z)'])[0] ?? '', /^complex-value: /, 'floor is real only');
  t.end();
});

test('2196: what has no derivative says why', t => {
  const rows: [string[], RegExp][] = [
    [['f(t) := t^2', 'y = diff(f)'], /^function-without-arguments: /],
    [['f(t) := t^2', 'y = diff(f, x)'], /^wrong-argument-count: /],
    [['V(p, q) := p * q', 'g := diff(V)'], /^derivative-of: /],
    [['f(t) := t^2', 'g := grad(f)'], /^derivative-of: /],
    [['g := diff(3)'], /^derivative-of: /],
    [['g := diff(g)'], /^cycle: `g` is defined in terms of itself/],
    [['f(t) := t > 0', 'g := diff(f)'], /^derivative-of: /],
    [['g := diff(factorial)'], /^not-supported: .*\(`factorial`\)/],
    [['f(t) := iterate(cos, t, 3)', 'g := diff(f)'], /^not-supported: .*f has `iterate`/],
    [['f(t) := prod(t + n, n in 1..20)', 'g := diff(f)'], /^not-supported: .*a product/],
    [['f(t) := [t, 1]', 'g := diff(f)'], /^not-supported: .*f returns a list/],
    [['f((a, b)) := a * b', 'g := diff(f)', 'g((1, 2))'], /^not-supported: .*at a 2-tuple/],
    [['g := grad(x * y)', 'g(1, 2)'], /^not-supported: .*V\(u, v\) := u \* v/],
  ];
  for (const [sources, want] of rows) {
    t.match(errors(sources)[0] ?? 'no error', want, sources.join('; '));
  }
  t.throws(() => createMath().evaluate('diff(sin)'), /not supported yet/, 'the facade');
  t.throws(
    () =>
      composeRegistry([
        {
          name: 'l',
          version: '0',
          priority: 1,
          operations: [],
          constants: [{ name: 'grad', value: 1 }],
        },
      ]),
    /"grad" is the language function/,
    'a library cannot take the name'
  );
  t.end();
});
