/**
 * Tickets 1070, 1347: `flow(F, p, t)` (D52 §8; D46 V7, V10): a function whose
 * result is the state at a time, drawn as a trajectory over an interval.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyze } from './analyze.js';
import { compileProgram } from '../compiler/program.js';
import type { Diagnostic, DiagnosticCode } from './input.js';
import type { Drawable } from './drawable.js';
import { DRAWINGS } from './drawable.js';

const SLIDERS = [
  { id: 'a', source: 'a := 1.5', slider: { min: -5, max: 5 } },
  { id: 'b', source: 'b := 0', slider: { min: -5, max: 5 } },
  { id: 'c', source: 'c := 0.25', slider: { min: 0, max: 1 } },
  { id: 'T', source: 'T := 2', slider: { min: 0, max: 10 } },
];

function run(source: string, extra: { id: string; source: string }[] = []) {
  const registry = composeRegistry();
  return analyze(
    {
      cells: [...SLIDERS, ...extra, { id: 'cell', source }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    { registry }
  );
}

const drawableOf = (source: string, extra: { id: string; source: string }[] = []): Drawable => {
  const d = run(source, extra).value.drawings.get('cell');
  if (!d) throw new Error('no drawing');
  return d.drawable;
};

const errors = (source: string, extra: { id: string; source: string }[] = []): Diagnostic[] =>
  run(source, extra).diagnostics.filter(d => d.severity === 'error' && d.cellId === 'cell');

const PENDULUM = '(y, -sin(x) - c * y)';

test('flow: a trajectory, a family, beads and a point', t => {
  const curve = drawableOf(`{ flow(${PENDULUM}, (a, b), t) : -3 <= t <= 60 }`);
  t.equal(curve.kind, 'trajectory', 'a set over a continuous time is a trajectory');
  if (curve.kind === 'trajectory') {
    t.equal(curve.output, 'curves');
    t.equal(curve.along, 'bound:cell/t', 'along the time');
    t.equal(curve.flow.state.length, 2, 'the moving state: one symbol per axis');
    t.equal(curve.flow.timeParameter, 'bound:cell/t');
    t.equal(
      curve.reason,
      `the solution of (x, y)′ = ${PENDULUM} from (a, b), over -3 <= t <= 60: integrated ` +
        'forward and backward from t = 0 (adaptive Runge–Kutta, relative error 10⁻⁶); ' +
        'it follows a, b and c',
      'V10 reason'
    );
  }
  const family = drawableOf(
    `{ flow(${PENDULUM}, (m, n), t) : m in -6..6..2, n in -3..3..3, -20 <= t <= 20 }`
  );
  t.equal(family.kind, 'trajectory', 'two stepped starts beside the time: a family (V7)');
  if (family.kind === 'trajectory') {
    t.equal(family.output, 'curves');
    t.equal(family.parameters.length, 3);
    t.match(
      family.reason,
      /from \(m, n\), one per value of m in -6\.\.6\.\.2 and n in -3\.\.3\.\.3, over -20 <= t <= 20/,
      'family reason'
    );
  }
  const beads = drawableOf(`{ flow(${PENDULUM}, (a, b), t) : t in 0..30..1 }`);
  t.equal(beads.kind, 'trajectory');
  if (beads.kind === 'trajectory') {
    t.equal(beads.output, 'points', 'a stepped time: beads');
    t.match(beads.reason, /from \(a, b\) at t in 0\.\.30\.\.1: one point per value/);
  }
  const point = drawableOf(`flow(${PENDULUM}, (a, b), T)`);
  t.equal(point.kind, 'trajectory');
  if (point.kind === 'trajectory') {
    t.equal(point.output, 'point', 'a slider time: one point');
    t.equal(point.parameters.length, 0);
    t.match(point.reason, /^the point the solution of .* from \(a, b\) reaches at t = T/);
  }
  const forced = drawableOf('{ flow((y, -x - 0.1*y + cos(t)), (0, 0), t) : 0 <= t <= 120 }');
  t.equal(forced.kind, 'trajectory', 'a field may read the time (a forced field)');
  if (forced.kind === 'trajectory') t.match(forced.reason, /integrated forward from t = 0/);
  const backward = drawableOf(`{ flow(${PENDULUM}, (a, b), t) : -3 <= t <= 0 }`);
  if (backward.kind === 'trajectory') t.match(backward.reason, /integrated backward from t = 0/);
  const fn = drawableOf(`{ flow((y, f(x, y)), (a, b), t) : 0 <= t <= 10 }`, [
    { id: 'f', source: 'f(p, q) := -sin(p) - c * q' },
  ]);
  t.equal(fn.kind, 'trajectory', 'a user function of the state');
  if (fn.kind === 'trajectory') t.match(fn.reason, /\(x, y\)′ = \(y, f\(x, y\)\) from/);
  t.end();
});

test('flow: value shapes and display types (V10)', t => {
  const shape = (source: string) => run(source).value.drawings.get('cell');
  t.deepEqual(shape(`{ flow(${PENDULUM}, (a, b), t) : 0 <= t <= 9 }`)?.choices, ['line']);
  t.deepEqual(DRAWINGS.curve.types, ['line']);
  t.deepEqual(shape(`{ flow(${PENDULUM}, (a, b), t) : t in 0..9..1 }`)?.choices, ['points']);
  t.deepEqual(shape(`[ flow(${PENDULUM}, (a, b), t) : t in 0..9..1 ]`)?.choices, ['points']);
  t.equal(shape(`{ flow(${PENDULUM}, (a, b), t) : t in 0..9..1 }`)?.displayType, 'points');
  t.deepEqual(shape(`flow(${PENDULUM}, (a, b), T)`)?.choices, ['point']);
  t.end();
});

test('flow: each slot’s rules', t => {
  const message = (source: string, extra: { id: string; source: string }[] = []) =>
    errors(source, extra).map(d => d.message);
  const code = (source: string, extra: { id: string; source: string }[] = []) =>
    errors(source, extra)[0]?.code;
  t.equal(code('flow((y, -x), (a, b))'), 'wrong-argument-count', 'the count is an error');
  t.deepEqual(message('flow(i * z, 1, T)'), [], 'a complex field (ticket 1076)');
  t.equal(code('{ flow((y, -x), (x, 0), t) : 0 <= t <= 1 }'), 'not-supported');
  t.deepEqual(
    errors('{ flow((y, -x), (a, 0), 2*k) : k in 0..4..1 }'),
    [],
    'a stepped time in the parameter: each point integrated where it is read'
  );
  t.equal(code('flow((y, -x), (a, 0), x)'), 'not-supported', 'a time that reads the axes');
  t.deepEqual(
    errors('flow((y, w), (a, b), T)', [{ id: 'w', source: 'w := x + 1' }]),
    [],
    'a definition over the view axes is applied with the field (D52 §4)'
  );
  t.equal(
    code('flow((y, flow((y, x), (0, 0), 1)), (a, b), T)'),
    'flow-field',
    'a rate is a number'
  );
  t.deepEqual(errors('s := (flow((y, x), (0, 0), 1), 1)'), [], 'a flow as a component is a value');
  t.deepEqual(
    errors('flow((y, flow((y, x), (0, 0), 1)[0]), (a, b), T)'),
    [],
    'a flow in another’s field'
  );
  t.equal(errors(`{ flow(${PENDULUM}, (a, b), t) : 0 <= t <= 9 }`).length, 0, 'no errors');
  t.end();
});

test('flow: a function (D52 §8, ticket 1347)', t => {
  const F = [{ id: 'F', source: 'F(u, v) := (v, -sin(u))' }];
  const fine: [string, string][] = [
    ['flow((y, -x), (a, b), T) + (1, 0)', 'in an expression'],
    ['P := flow((y, -x), (a, b), T)', 'named'],
    ['g(s) := flow((y, -x), (s, 0), 1)', 'a function body'],
    ['circle(flow((y, -x), (a, b), T), 0.1)', "in a drawing's position"],
    ['{ flow((y, -x), (a, b), T), }', 'in a finite set'],
    ['flow(F, (1, 0), T)', 'a named function of the state'],
    ['flow(F, flow(F, (1, 0), 1), 1)', 'a flow from where another ended'],
    ['{ (t, th) : 0 <= t <= 10, (th, om) := flow(F, (1, 0), t) }', 'by a := clause'],
    ['last([ flow(F, (1, 0), t) : 0 <= t <= 10 ])', 'a path’s end'],
  ];
  for (const [source, label] of fine) t.deepEqual(errors(source, F), [], label);
  const typeErrors: [string, DiagnosticCode][] = [
    ['flow(F, (1, 0, 0), T)', 'flow-field'],
    ['flow(sin, (1, 0), T)', 'flow-field'],
    ['flow(F, (1, 0))', 'wrong-argument-count'],
    ['flow(F, (1, 0), (1, 2))', 'wrong-argument'],
  ];
  for (const [source, code] of typeErrors) {
    const [d] = errors(source, F);
    t.equal(d?.phase, 'type', `${source}: a type error`);
    t.equal(d?.code, code, `${source}: ${d?.message}`);
  }
  const four = drawableOf('{ (s[0], s[1]) : 0 <= t <= 50, s := flow(G, (0, 0.1, 0.5, 0), t) }', [
    { id: 'G', source: 'G(q1, q2, p1, p2) := (p1, p2, -q1 - 2*q1*q2, -q2 - q1^2 + q2^2)' },
  ]);
  t.equal(four.kind, 'trajectory', 'a four-component state, projected');
  if (four.kind === 'trajectory') {
    t.equal(four.flow.state.length, 4);
    t.equal(four.flow.project?.length, 2);
    t.match(
      four.reason,
      /^the solution of \(q1, q2, p1, p2\)′ = G from \(0, 0\.1, 0\.5, 0\), drawn as \(q1, q2\)/
    );
  }
  const starts = drawableOf('{ flow(F, P, t) : 0 <= t <= 10 }', [
    ...F,
    { id: 'P', source: 'P := [ (1, 0), (2, 0) ]' },
  ]);
  t.equal(starts.kind, 'trajectory', 'lifted over a list of starts (D53 §7)');
  if (starts.kind === 'trajectory') {
    t.equal(starts.output, 'curves');
    t.match(starts.reason, /one per value of \(P\[0\], P\[1\]\) = \(1, 0\), \(2, 0\)/);
  }
  t.end();
});

test('flow: the name shadows like a drawing constructor (D34 §1)', t => {
  const r = run('flow(p, q, r) := p + q + r');
  const info = r.diagnostics.find(d => d.cellId === 'cell' && d.severity === 'info');
  t.equal(info?.code, 'name-replaced');
  t.throws(
    () =>
      composeRegistry([
        {
          name: 'bad',
          operations: [
            {
              name: 'flow',
              signatures: [{ argTypes: ['real'], returnType: 'real' }],
              implementations: { 'js-runtime': { evaluate: (x: number) => x } },
            },
          ],
        } as never,
      ]),
    /"flow" is the language function flow/,
    'a library cannot register flow'
  );
  t.end();
});

test('many stepped parameters beside one continuous one (D53 §3)', t => {
  const d = drawableOf('{ (m + cos(t), n + sin(t)) : m in 0..2..1, n in 0..2..1, 0 <= t <= 6 }');
  t.equal(d.kind, 'parametric-curve', 'one curve per combination');
  if (d.kind === 'parametric-curve') {
    t.match(
      d.reason,
      /^a set of 9 curves over 0 <= t <= 6, one per m in 0\.\.2\.\.1 and n in 0\.\.2\.\.1$/
    );
  }
  t.match(
    errors('{ (t, s + r) : 0 <= t <= 1, 0 <= s <= 1, r in 0..1..0.5 }')[0]?.message ?? '',
    /^a set with two continuous parameters and a third is not supported yet/
  );
  t.end();
});

test('flow: what a field in the axes may be (ticket 1366)', t => {
  const only = (source: string, extra: { id: string; source: string }[] = []) => {
    const e = errors(source, extra);
    return e.length === 0 ? undefined : e[0].code;
  };

  // 1. One real number in the axes has no meaning as the rate of the point:
  // a `type` error. One complex number is a complex field (ticket 1076).
  t.equal(
    only('{ flow(sin(x), (a, b), t) : 0 <= t <= 1 }'),
    'flow-field',
    'a real field over a trajectory'
  );
  t.equal(only('flow(sin(x), (1, 0), 1)'), 'flow-field', 'a real field at one time');
  t.equal(only('flow(sin(x), (1, 0), 1)[0]'), 'flow-field', 'a real field inside an expression');
  t.equal(only('flow(re(z), (1, 0), 1)'), 'flow-field', 'real, though it reads z');
  t.equal(only('flow(x > 0, (1, 0), 1)'), 'flow-field', 'a boolean field');
  t.equal(only('flow(z^2, (1, 0), 1)'), undefined, 'a complex field from a point');
  t.equal(only('flow(i * z, 1, T)'), undefined, 'a complex field from a complex start');
  t.equal(only('{ flow(z^2, (1, 0), t) : 0 <= t <= 1 }'), undefined, 'its trajectory');
  t.equal(only('circle(flow(z^2, (1, 0), 1), 0.5)'), undefined, 'a complex field inside a drawing');
  t.equal(
    only('flow(z^2, (1, 0, 0), 1)'),
    'flow-field',
    'a field of the plane from a start of three'
  );

  // 2. A field in the axes is a function of the point (x, y); a state of
  // three is a function of three arguments, which is supported.
  t.equal(only('flow((y, -x, 1), (1, 0, 0), 1)'), 'flow-field');
  const F3 = [{ id: 'F', source: 'F(p, q, r) := (q, -p, 1)' }];
  t.equal(only('flow(F, (1, 0, 0), T)', F3), undefined, 'a 3-D flow by a named function');
  t.equal(only('{ flow(F, (1, 0, 0), t) : 0 <= t <= 1 }', F3), undefined, 'its trajectory');

  // 3. A set's only element.
  t.equal(only('{ flow((y, -x), (1, 0), T), }'), undefined, 'a one-element set');
  t.equal(
    drawableOf('{ flow((y, -x), (1, 0), T), }').kind,
    'point-set',
    'drawn as a set of points'
  );

  t.end();
});

// Ticket 1406: these were limits. The sweep draws one trajectory a member;
// any other element reads its flows where it is sampled.
test('flow: an element the trajectory sweep does not draw is a set like any other', t => {
  for (const [source, kind] of [
    ['{ flow((y, -x), (a, 0), 2*t) : 0 <= t <= 1 }', 'parametric-curve'],
    ['{ flow((y, -x), (1, 0), sin(t) + T) : 0 <= t <= 1 }', 'parametric-curve'],
    ['{ flow((y, -x), (t, 0), t) : 0 <= t <= 1 }', 'parametric-curve'],
    ['{ flow((y, -x), (m, 0), T) : 0 <= m <= 1 }', 'parametric-curve'],
    ['{ (flow((y, -x), P, t)[0], flow((y, x), P, t)[0]) : 0 <= t <= 1 }', 'parametric-curve'],
    ['{ flow((y, -x), (s, 0), t) : 0 <= s <= 1, 0 <= t <= 1 }', 'parametric-region'],
    ['{ flow((y, -x), (k, 0), k) : k in 0..3 }', 'point-set'],
  ] as const) {
    const extra = [{ id: 'P', source: 'P := (1, 0)' }];
    t.deepEqual(errors(source, extra), [], source);
    t.equal(drawableOf(source, extra).kind, kind, `${source}: ${kind}`);
  }
  t.end();
});

// The start of a flow may be another flow (D52 §8). Simplify rewrites a
// tree that reads a slider-dependent value and strips its annotations; that
// strip lost a nested flow's field, and compileProgram threw
// "node.field is not iterable" instead of compiling.
test('flow: a flow started at another flow compiles beside a slider-dependent value', t => {
  const compile = (cells: { id: string; source: string }[]) =>
    compileProgram(
      { cells: [...SLIDERS, ...cells], axes: ['x', 'y'], complex: 'z' },
      { registry: composeRegistry() }
    );
  const field = { id: 'F', source: 'F(u, v) := (v, -u)' };
  const uses = { id: 'W', source: 'W := a + 1' };
  for (const [label, source] of [
    ['a point', 'flow(F, flow(F, (1, 0), 1), 1)'],
    ['a trajectory', '{ flow(F, flow(F, (1, 0), a), t) : 0 <= t <= 1 }'],
  ] as const) {
    let result: ReturnType<typeof compile> | undefined;
    t.doesNotThrow(() => {
      result = compile([field, uses, { id: 'cell', source }]);
    }, `${label}: compiles`);
    const errs = result?.diagnostics.filter(d => d.severity === 'error') ?? [];
    t.deepEqual(
      errs.map(d => d.message),
      [],
      `${label}: no errors`
    );
  }
  t.end();
});

// Ticket 2164: a real time written with complex arithmetic. `abs` of
// `1 / (c + 1 + i)` is positive once the reciprocal of a complex range is
// bounded, so `log` of it is real and the time is accepted.
test('flow: a time of log(abs(1 / w)) with w complex is real', t => {
  const field = { id: 'F', source: 'F(u, v) := (v, -u)' };
  t.deepEqual(
    errors('flow(F, (1, 0), log(abs(1 / (c + 1 + i))))', [field]).map(d => d.message),
    [],
    'no error'
  );
  const [complex] = errors('flow(F, (1, 0), log(1 + i * c))', [field]);
  t.match(
    complex?.message ?? '',
    /^the time of `flow` must be one real number, and `.*` is complex$/,
    'a complex time names itself'
  );
  t.end();
});

test('flow: a field that reads the running time outside a trajectory says how (ticket 2222)', t => {
  const hint = /for running time add a coordinate/;
  const cases: [string, { id: string; source: string }[], string][] = [
    ['flow((y, cos(t)), (0, 0), 5)', [], 'cell'],
    ['flow(F, (0, 0), 5)', [{ id: 'F', source: 'F(u, v) := (v, cos(t))' }], 'F'],
    ['S := [flow((y, cos(t)), (0, 0), 5) : m in 0..1]', [], 'cell'],
    ['{ flow(F, (0, 0), t) : 0 <= t <= 5 }', [{ id: 'F', source: 'F(u, v) := (v, cos(t))' }], 'F'],
  ];
  for (const [source, extra, at] of cases) {
    const e = run(source, extra).diagnostics.find(d => d.severity === 'error' && d.cellId === at);
    t.match(e?.message ?? '', /^`t` is not defined/, `${source}: t is not defined`);
    t.match(e?.message ?? '', hint, `${source}: and how to write it`);
  }
  const outside = run('y = cos(t) * x').diagnostics.find(d => d.severity === 'error');
  t.doesNotMatch(outside?.message ?? '', hint, 'outside a flow: no hint');
  t.end();
});

test('flow: the two ways the hint names draw the same forced trajectory (ticket 2222)', async t => {
  const { createEvaluator } = await import('../evaluator/evaluator.js');
  const { symbolId } = await import('./symbols.js');
  const registry = composeRegistry();
  const end = (cells: { id: string; source: string }[]) => {
    const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
      [],
      `${cells.at(-1)!.source}: no error`
    );
    const ev = createEvaluator(r.value, { registry });
    const out = ev.run(ev.all(), {
      ranges: { [symbolId('axis:x')]: [-3, 3], [symbolId('axis:y')]: [-3, 3] },
      samples: 64,
    } as never);
    const set = Object.values(out.sets)[0];
    const n = set.xs.length - 1;
    return [set.xs[n], set.ys[n]];
  };
  const inline = end([
    { id: 'c', source: '{ flow((y, -x - 0.1*y + cos(t)), (0, 0), t) : 0 <= t <= 5 }' },
  ]);
  const carried = end([
    { id: 'F', source: 'F(u, v, s) := (v, -u - 0.1*v + cos(s), 1)' },
    { id: 'c', source: '{ (p[0], p[1]) : 0 <= t <= 5, p := flow(F, (0, 0, 0), t) }' },
  ]);
  t.ok(
    Math.hypot(inline[0] - carried[0], inline[1] - carried[1]) < 1e-6,
    `the state at 5: (${inline.map(v => v.toFixed(6))}) and (${carried.map(v => v.toFixed(6))})`
  );
  t.ok(Math.hypot(inline[0], inline[1]) > 0.5, 'the forcing has moved it from rest');
  t.end();
});

test('flow: a complex field ż = f(z) (ticket 1076, D46 V9)', t => {
  const circle = drawableOf('{ flow(i * z, 1, t) : 0 <= t <= 2*pi }');
  t.equal(circle.kind, 'trajectory', 'a trajectory');
  if (circle.kind === 'trajectory') {
    t.equal(circle.flow.state.length, 2, 'the state is the point (re z, im z)');
    t.equal(
      circle.reason,
      'the solution of z′ = i * z from 1, over 0 <= t <= 2 * pi: integrated forward from ' +
        't = 0 (adaptive Runge–Kutta, relative error 10⁻⁶)',
      'describe reads the field in z'
    );
  }
  const source = drawableOf('{ flow(1 / conj(z), exp(k * i), t) : k in 0..6..0.5, 0 <= t <= 3 }');
  t.equal(source.kind, 'trajectory', 'a point source’s streamlines');
  t.deepEqual(errors('flow(i * z, 1, T)[1] + 1'), [], 'a component, in an expression');
  // Without a complex plane there is no complex field.
  const flat = analyze(
    {
      cells: [...SLIDERS, { id: 'cell', source: 'flow(x + i * y, 1, T)' }],
      axes: ['x', 'y'],
      complex: null,
    },
    { registry: composeRegistry() }
  ).diagnostics.filter(d => d.severity === 'error' && d.cellId === 'cell');
  t.deepEqual(
    flat.map(d => d.code),
    ['flow-field'],
    'a type error without view.complex'
  );
  t.end();
});
