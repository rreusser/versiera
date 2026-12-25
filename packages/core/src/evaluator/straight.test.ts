/**
 * Ticket 1400: a curve that is a straight line in its axis is drawn from a
 * few points, whatever the sliders, so a family of them follows a slider.
 */

import test from 'tape';
import type { SymbolId } from '../analysis/symbols.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { CURVE_GRID_SAMPLES, STRAIGHT_SEGMENT_PX } from './curve-stage.js';
import { createEvaluator } from './evaluator.js';

const ctx = { registry: composeRegistry([]) };
const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
const VIEW = { ranges: { [X]: [-4, 4], [Y]: [-3, 3] }, pixels: { [X]: 800, [Y]: 600 } } as const;

function curve(source: string, extra: Record<string, unknown> = {}) {
  const compiled = compileProgram(
    {
      cells: [
        { id: 'k', source: 'k := 1', slider: { min: -1e9, max: 1e9 } },
        { id: 'a', source: 'a := {1, 2, 3}' },
        { id: 'f', source: 'f(t) := k * t - 1' },
        { id: 'c', source, ...extra },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  const stage = compiled.value.plan.stages.find(
    s => s.kind === 'cpu-sample-curve' && s.cellId === 'c'
  );
  if (stage?.kind !== 'cpu-sample-curve') throw new Error(`${source}: no curve`);
  const ev = createEvaluator(compiled.value, ctx);
  ev.run(ev.all(), VIEW);
  return {
    stage,
    ev,
    run: (view: object = VIEW) => ev.run(ev.all(), view as never).curves[stage.id],
  };
}

test('1400: which curves are straight', t => {
  for (const s of [
    'y = 2',
    'y = k * x',
    'y = 3 - x / k',
    'y = f(x)',
    'y = a * x + k',
    'x = k * y',
  ]) {
    t.equal(curve(s).stage.straight, true, s);
  }
  for (const s of ['y = x^2', 'y = x * f(x)', 'y = abs(x)', 'y = 1 / x', 'y = floor(x)']) {
    t.equal(curve(s).stage.straight, undefined, s);
  }
  for (const [property, perSample] of [
    ['omit', []],
    ['line-width', ['line-width']],
  ] as const) {
    const c = curve('y = k * x', {
      display: { [property]: property === 'omit' ? 'x > 1' : '1 + abs(x)' },
      perSample: { 'explicit-curve': perSample },
    });
    t.equal(c.stage.straight, undefined, `${property} along it needs the samples`);
    t.ok(c.run().xs.length > 800, `${property}: sampled`);
  }
  t.end();
});

test('1400: a straight curve is the same line from a few points', t => {
  const c = curve('y = k * x + 1');
  for (const k of [1, -0.3, 0, 20]) {
    c.ev.setUniform('def:k' as SymbolId, k);
    const few = c.run();
    const many = c.run({ ...VIEW, samples: CURVE_GRID_SAMPLES });
    t.ok(few.xs.length <= 60, `k = ${k}: ${few.xs.length} points`);
    t.ok(many.xs.length >= CURVE_GRID_SAMPLES, 'an explicit count is kept');
    t.deepEqual(few.window, many.window, 'the same window');
    t.equal(few.xs[0], many.xs[0], 'from its start');
    t.equal(few.xs[few.xs.length - 1], many.xs[many.xs.length - 1], 'to its end');
    t.ok(
      few.xs.every((x, i) => Math.abs(few.ys[i] - (k * x + 1)) < 1e-12),
      'on the line'
    );
    const longest = Math.max(
      ...Array.from(few.xs.slice(1), (x, i) =>
        Math.hypot((x - few.xs[i]) * 100, (few.ys[i + 1] - few.ys[i]) * 100)
      )
    );
    t.ok(longest <= STRAIGHT_SEGMENT_PX + 1e-6, `segments of ${longest.toFixed(0)} px`);
    t.deepEqual([...few.grid!.xs], [-4, 4], 'the fit reads the edges of the view');
    t.deepEqual(
      [...few.grid!.ys].map(v => +v.toFixed(9)),
      [1 - 4 * k, 1 + 4 * k].map(v => +v.toFixed(9)),
      'and the values there'
    );
  }
  t.end();
});

test('1400: a line too steep, or with no value, is sampled as any other curve', t => {
  const c = curve('y = k * x');
  c.ev.setUniform('def:k' as SymbolId, 1e6);
  t.ok(c.run().xs.length >= CURVE_GRID_SAMPLES, 'steep');
  const d = curve('y = x / k');
  d.ev.setUniform('def:k' as SymbolId, 0);
  t.equal(d.run().xs.length, 0, 'x / 0 draws nothing');
  t.end();
});
