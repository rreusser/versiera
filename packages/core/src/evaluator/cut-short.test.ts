/**
 * A collection with more members than one run computes (ticket 2605) is
 * drawn in part, and a `not-supported` warning on its cell says how much.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, type Evaluator } from './evaluator.js';
import { loadContour } from './contour-load.js';

const ctx = { registry: composeRegistry([]) };

interface Cell {
  source: string;
  slider?: { min: number; max: number };
}

function evaluator(cells: readonly (string | Cell)[]): Evaluator {
  const compiled = compileProgram(
    {
      cells: cells.map((c, i) => ({ id: `c${i}`, ...(typeof c === 'string' ? { source: c } : c) })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message);
  return createEvaluator(compiled.value, ctx);
}

const draw = (ev: Evaluator) => {
  const [x, y] = ev.plan.axes;
  return ev.run(ev.all(), {
    ranges: { [x]: [-10, 10], [y]: [-10, 10] },
    pixels: { [x]: 400, [y]: 400 },
  });
};

const F = 'F(p) := (cos(1) * p[0] - sin(1) * p[1], sin(1) * p[0] + cos(1) * p[1])';

const CUT: readonly [name: string, cells: readonly string[], drawn: number, of: number][] = [
  ['a long list of points', ['[ (k / 1e6 - 5, sin(k)) : k in 1..10000000 ]'], 1048576, 10000000],
  ['a grid', ['[ (j / 300 - 5, k / 300 - 5) : j in 1..3000, k in 1..3000 ]'], 1048576, 9000000],
  [
    'circles',
    ['{ circle((j / 100 - 5, k / 100 - 5), 0.004) : j in 1..1000, k in 1..1000 }'],
    262144,
    1000000,
  ],
  ['an orbit', [F, 'orbit(F, (1, 0), 100000)'], 65537, 100001],
  ['an orbit longer than a set', [F, 'orbit(F, (1, 0), 300000)'], 65537, 300001],
  ['the vertices of a polygon', ['polygon([ (cos(k), sin(k)) : k in 1..300000 ])'], 262144, 300000],
  ['curves', ['{ (t, a / 1e5) : 0 <= t <= 1, a in 1..200000 }'], 131072, 200000],
];

test('2605: a collection drawn in part says how many of how many', t => {
  for (const [name, cells, drawn, of] of CUT) {
    const ev = evaluator(cells);
    draw(ev);
    const found = ev.cutShort();
    t.equal(found.length, 1, `${name}: one problem`);
    const [d] = found;
    t.equal(d?.cellId, `c${cells.length - 1}`, `${name}: on its cell`);
    t.equal(d?.severity, 'warning', `${name}: a warning, since the rest is drawn`);
    t.equal(d?.limit, 'collection-size', `${name}: the limit`);
    t.ok(d?.message.includes(`${drawn} of ${of} are drawn`), `${name}: ${d?.message}`);
    t.ok((d?.message.length ?? 999) <= 200, `${name}: ${d?.message.length} characters`);
    t.deepEqual(ev.cut(d?.cellId ?? ''), { drawn, of }, `${name}: the counts`);
  }
  t.end();
});

test('2605: a family of curves drawn in part says so', async t => {
  await loadContour();
  for (const source of ['y = sin(x) + A / 1000', 'x^2 + y^2 = A / 100']) {
    const n = { source: 'n := 1500', slider: { min: 1, max: 2000 } };
    const ev = evaluator([n, 'A := { k : k in 1..n }', source]);
    draw(ev);
    t.deepEqual(ev.cut('c2'), { drawn: 1024, of: 1500 }, source);
  }
  t.end();
});

test('2605: a collection drawn whole has no problem', t => {
  for (const cells of [
    ['[ (k / 1e6, sin(k)) : k in 1..1048576 ]'],
    ['{ circle((j, k), 0.1) : j in 1..512, k in 1..512 }'],
    [F, 'orbit(F, (1, 0), 65536)'],
    // Left out by its condition or undefined, not by a cap.
    ['{ (k, sqrt(k - 10)) : k in 1..20 }'],
  ]) {
    const ev = evaluator(cells);
    draw(ev);
    t.deepEqual(ev.cutShort(), [], `${cells.at(-1)}: none`);
  }
  t.end();
});

test('2605: a slider that shortens the collection clears it', t => {
  const ev = evaluator([
    { source: 'n := 1500000', slider: { min: 1, max: 2000000 } },
    '[ (k / 1e5, sin(k)) : k in 1..n ]',
  ]);
  draw(ev);
  t.deepEqual(ev.cut('c1'), { drawn: 1048576, of: 1500000 }, 'n = 1500000');
  const [x, y] = ev.plan.axes;
  ev.run(ev.setUniform('def:n' as never, 1000), {
    ranges: { [x]: [-10, 10], [y]: [-10, 10] },
    pixels: { [x]: 400, [y]: 400 },
  });
  t.deepEqual(ev.cutShort(), [], 'n = 1000: none');
  t.end();
});
