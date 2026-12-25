/**
 * Ticket 2313 (D59 P1): where on a drawing a pick lies. The nearest point
 * on a curve's samples and its parameter, on an implicit curve, of a set's
 * points, and a field's value in f64, each checked against the expression
 * evaluated directly.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from '../analysis/input.js';
import { createEvaluator } from './evaluator.js';
import type { ViewRanges } from './view-ranges.js';
import { loadContour } from './contour-load.js';
import { nearestOnLines, nearestPoint } from './locate.js';
import { symbolId } from '../analysis/symbols.js';

await loadContour();

/** A function with no WGSL form, which a field reads from a lookup table (ticket 0059). */
const special: MultiTargetLibrary = {
  name: 'special',
  priority: 100,
  operations: [
    {
      name: 'cube',
      signatures: [
        {
          argTypes: ['real'],
          returnType: 'real',
          targets: { 'js-runtime': { evaluate: (t: unknown) => (t as number) ** 3 } },
        },
      ],
    },
  ],
};
const ctx = { registry: composeRegistry([special]) };

function evaluatorFor(cells: CellInput[]) {
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  const ev = createEvaluator(compiled.value, ctx);
  return { ev, plan: compiled.value.plan, code: compiled.value.code };
}

/** A 600 × 600 px view of [-3, 3]²: 100 px per unit. */
const VIEW: ViewRanges = {
  ranges: { [symbolId('axis:x')]: [-3, 3], [symbolId('axis:y')]: [-3, 3] },
  pixels: { [symbolId('axis:x')]: 600, [symbolId('axis:y')]: 600 },
};
const SCALE = [100, 100] as const;
/** A pixel at that scale, in data units. */
const PX = 0.01;

function runAll(ev: ReturnType<typeof evaluatorFor>['ev']) {
  return ev.run(ev.all(), VIEW);
}

test('locate: a graph, the nearest point and its parameter x', t => {
  const f = (x: number) => Math.sin(2 * x) + x / 3;
  const { ev } = evaluatorFor([{ id: 'c', source: 'y = sin(2 * x) + x / 3' }]);
  const out = Object.values(runAll(ev).curves)[0];
  for (const [px, py] of [
    [0.4, 1.4],
    [-1.2, -0.5],
    [2, 2],
  ] as const) {
    const hit = nearestOnLines({ ...out, parameters: out.xs }, px, py, SCALE);
    if (!hit) {
      t.fail('a hit');
      continue;
    }
    const [x, y] = hit.point;
    t.ok(Math.abs(y - f(x)) < PX, `(${px}, ${py}): on the curve, y = f(x) within a pixel`);
    t.equal(hit.parameter, x, 'its parameter is x');
    // Nearest: no sample of the curve is nearer the position than the point found.
    let nearest = Infinity;
    for (let k = -3000; k <= 3000; k++) {
      const x1 = k / 1000;
      nearest = Math.min(nearest, Math.hypot(x1 - px, f(x1) - py) * 100);
    }
    t.ok(
      Math.abs(hit.distance - nearest) < 1,
      `the nearest point (${hit.distance} vs ${nearest} px)`
    );
  }
  t.end();
});

test('locate: a parametric curve, its parameter t', t => {
  const { ev } = evaluatorFor([{ id: 'c', source: '{ (2 * cos(t), sin(t)) : 0 <= t <= 3 }' }]);
  const out = Object.values(runAll(ev).sets)[0];
  t.equal(out.kind, 'lines', 'drawn as lines');
  t.ok(out.parameters && out.parameters.length === out.xs.length, 'a parameter beside each point');
  const hit = nearestOnLines(out, 0.1, 1.3, SCALE);
  if (!hit || hit.parameter === undefined) {
    t.fail('a hit with a parameter');
    return t.end();
  }
  const tt = hit.parameter;
  t.ok(
    Math.hypot(hit.point[0] - 2 * Math.cos(tt), hit.point[1] - Math.sin(tt)) < PX,
    `the point is the curve at its parameter t = ${tt}`
  );
  t.ok(Math.abs(tt - Math.acos(0.05)) < 0.05, 'near the top, t ≈ acos(0.1 / 2)');
  t.end();
});

test('locate: a member of a family of curves', t => {
  const { ev } = evaluatorFor([{ id: 'c', source: '{ (k, t) : k in 0..2, -1 <= t <= 1 }' }]);
  const out = Object.values(runAll(ev).sets)[0];
  const hit = nearestOnLines(out, 0.2, 0.5, SCALE, 2);
  t.ok(hit && Math.abs(hit.point[0] - 2) < 1e-12, 'only member 2: on x = 2');
  t.ok(hit && Math.abs((hit.parameter ?? NaN) - 0.5) < 1e-9, 'its t is y');
  t.end();
});

test('locate: a trajectory, its time', t => {
  const { ev } = evaluatorFor([{ id: 'c', source: '{ flow((-y, x), (1, 0), t) : 0 <= t <= 3 }' }]);
  const out = Object.values(runAll(ev).sets)[0];
  t.ok(out.parameters, 'a trajectory has its times');
  const hit = nearestOnLines(out, 0, 1.2, SCALE);
  if (!hit || hit.parameter === undefined) {
    t.fail('a hit with a time');
    return t.end();
  }
  const tt = hit.parameter;
  t.ok(
    Math.hypot(hit.point[0] - Math.cos(tt), hit.point[1] - Math.sin(tt)) < PX,
    `the point is the circle at its time t = ${tt}`
  );
  t.end();
});

test('locate: an implicit curve, the nearest point', t => {
  const { ev } = evaluatorFor([{ id: 'c', source: 'x^2 + y^2 / 4 = 1' }]);
  const out = Object.values(runAll(ev).contours)[0];
  const hit = nearestOnLines(out, 1.5, 0.3, SCALE);
  if (!hit) {
    t.fail('a hit');
    return t.end();
  }
  const [x, y] = hit.point;
  // First-order distance to the curve: |F| / |∇F|.
  const d = Math.abs(x * x + (y * y) / 4 - 1) / Math.hypot(2 * x, y / 2);
  t.ok(d < PX, `on the curve within a pixel (${d})`);
  t.equal(hit.parameter, undefined, 'no parameter');
  t.end();
});

test('locate: a point of a set, the member’s own point', t => {
  const { ev } = evaluatorFor([
    { id: 'c', source: '[(-1, 1), (0, 0.5), (1, 1)]', display: { omit: 'abs(x) < 0.1' } },
  ]);
  const out = Object.values(runAll(ev).sets)[0];
  t.deepEqual(
    nearestPoint(out, 0.8, 0.9, SCALE, 2)?.point,
    [1, 1],
    'member 2, after the one left out'
  );
  t.equal(nearestPoint(out, 0.8, 0.9, SCALE, 1), null, 'the member left out: nothing');
  t.deepEqual(nearestPoint(out, -0.8, 0.9, SCALE)?.point, [-1, 1], 'any member: the nearest');
  t.end();
});

test('fieldValue: a scalar field in f64, its lookup table bypassed', t => {
  const { ev, code } = evaluatorFor([
    { id: 'a', source: 'a := 2', slider: { min: 0, max: 5 } },
    { id: 'f', source: 'a * sin(x) * y' },
  ]);
  runAll(ev);
  t.ok(
    Object.values(code).some(c => c.kind === 'wgsl' && c.probe !== undefined),
    'a probe'
  );
  const v = ev.fieldValue('f', 0.7, -1.3);
  t.deepEqual(v, [2 * Math.sin(0.7) * -1.3, 0], 'the value at the point, f64');
  ev.setUniform(symbolId('def:a'), 3);
  ev.run(ev.all(), VIEW);
  t.deepEqual(ev.fieldValue('f', 0.7, -1.3), [3 * Math.sin(0.7) * -1.3, 0], 'follows the slider');
  t.equal(ev.fieldValue('a', 0, 0), undefined, 'a cell that draws no field: undefined');
  t.end();
});

test('fieldValue: a field with a lookup table is the expression itself', t => {
  // `cube(x)` has no WGSL form: the GPU reads it from a table.
  const { ev, plan } = evaluatorFor([{ id: 'f', source: 'cube(x) + y' }]);
  t.ok(
    plan.stages.some(s => s.kind === 'cpu-bake-1d'),
    'baked into a table'
  );
  runAll(ev);
  const v = ev.fieldValue('f', 1.234567, 1);
  t.deepEqual(v, [1.234567 ** 3 + 1, 0], 'cube(x) + y, exactly');
  t.end();
});

test('fieldValue: a complex field', t => {
  const { ev } = evaluatorFor([{ id: 'w', source: 'z^2 + 1 / z' }]);
  runAll(ev);
  const [x, y] = [0.6, -1.1];
  // (x + iy)^2 + 1 / (x + iy)
  const m = x * x + y * y;
  const want = [x * x - y * y + x / m, 2 * x * y - y / m];
  const v = ev.fieldValue('w', x, y);
  t.ok(
    v && Math.abs(v[0] - want[0]) < 1e-12 && Math.abs(v[1] - want[1]) < 1e-12,
    `re and im (${JSON.stringify(v)} vs ${JSON.stringify(want)})`
  );
  const partial = evaluatorFor([{ id: 'f', source: 'sqrt(x) * y' }]).ev;
  partial.run(partial.all(), VIEW);
  t.ok(Number.isNaN(partial.fieldValue('f', -1, 1)?.[0]), 'a real field where it is not real: NaN');
  t.end();
});
