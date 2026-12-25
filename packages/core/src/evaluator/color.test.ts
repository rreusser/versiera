/**
 * Ticket 1974, D40 C4, C6, C7: the evaluator computes a planned color.
 * `color` gives one color for a drawing whose color is constant or
 * uniform; `sampleColors` gives one per sample from the stage output's
 * attributes. Through `compileProgram` and a real evaluator.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import type { CellInput, Diagnostic, ProgramInput } from '../analysis/input.js';
import type { Stage } from '../analysis/plan.js';
import { symbolId, type SymbolId } from '../analysis/symbols.js';
import { clampColor, parseCssColor, type Rgba } from '../color/css.js';
import { mapColor } from '../color/maps.js';
import { oklch, rgb } from '../color/operations.js';
import { createEvaluator, type Evaluator } from './evaluator.js';

const ctx = { registry: composeRegistry([]) };

// As a viewer that draws color expressions would declare them (ticket 1311's tests).
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth', 'color'],
  'implicit-curve': ['lineWidth', 'color'],
  'parametric-curve': ['lineWidth', 'color'],
  'scalar-field': ['opacity', 'color'],
  'complex-field': ['opacity', 'color'],
};
const COLORS = ['color'];

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE, colors: COLORS }
      : { id, perSample: PER_SAMPLE, colors: COLORS, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

const VIEW = {
  ranges: {
    [symbolId('axis:x')]: [-3, 3] as [number, number],
    [symbolId('axis:y')]: [-3, 3] as [number, number],
  },
  samples: 61,
};

const A = 'def:a' as SymbolId;

function setup(t: test.Test, cells: Cells): { compiled: CompiledPlan; ev: Evaluator } {
  const r = compileProgram(input(cells), ctx);
  t.deepEqual(problems(r.diagnostics), [], 'compiles with no problem');
  const ev = createEvaluator(r.value, ctx);
  ev.run(noContours(r.value, ev.all()), VIEW);
  return { compiled: r.value, ev };
}

/** `stages` without the contours: a uniform color needs none, and one needs `loadContour`. */
function noContours(compiled: CompiledPlan, stages: readonly string[]): string[] {
  const kind = new Map(compiled.plan.stages.map(s => [s.id, s.kind]));
  return stages.filter(id => kind.get(id) !== 'cpu-contour');
}

function curveOf(compiled: CompiledPlan, cellId: string) {
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'cpu-sample-curve' }> =>
      s.kind === 'cpu-sample-curve' && s.cellId === cellId
  );
  if (!stage) throw new Error(`no curve for ${cellId}`);
  return stage;
}

const near = (a: ArrayLike<number> | null | undefined, b: ArrayLike<number>, eps = 1e-12) =>
  a !== null &&
  a !== undefined &&
  a.length === b.length &&
  Array.from(a).every((x, i) => Math.abs(x - b[i]) <= eps);

const cssOf = (s: string): Rgba => {
  const c = parseCssColor(s);
  if (!c.ok) throw new Error(s);
  return c.rgba;
};

/** The color of sample `i` of a `sampleColors` row. */
const at = (row: Float32Array, i: number) => row.slice(4 * i, 4 * i + 4);

test('1974: a constant color is one color, folded once', t => {
  const { ev } = setup(t, {
    c: { source: 'y = x', display: { color: "interpolateSRGB(color('red'), color('blue'), 0.5)" } },
  });
  t.ok(near(ev.color('c', 'color'), [0.5, 0, 0.5, 1]), 'color is (0.5, 0, 0.5, 1)');
  t.equal(ev.color('c', 'color'), ev.color('c', 'color'), 'kept: the same object each time');
  t.equal(ev.sampleColors('c', 'color', undefined, 3), undefined, 'sampleColors is undefined');
  t.equal(ev.color('c', 'lineWidth'), undefined, 'not a color: undefined');
  t.equal(ev.color('nobody', 'color'), undefined, 'no such cell: undefined');
  t.end();
});

test('1974: a uniform color follows its slider; displayReads names it', t => {
  const { compiled, ev } = setup(t, {
    a: { source: 'a := 0.3', slider: { min: 0, max: 1 } },
    c: { source: 'x^2 + y^2 = 4', display: { color: 'oklch(0.7, 0.15, 360 * a)' } },
  });
  t.ok(
    near(ev.color('c', 'color'), clampColor(oklch(0.7, 0.15, 360 * 0.3)), 1e-9),
    'at a = 0.3, clampColor(oklch(0.7, 0.15, 108))'
  );
  ev.run(noContours(compiled, ev.setUniform(A, 0.8)), VIEW);
  t.ok(
    near(ev.color('c', 'color'), clampColor(oklch(0.7, 0.15, 360 * 0.8)), 1e-9),
    'after setUniform(a, 0.8) and a run, at 0.8'
  );
  t.equal(ev.displayReads('c', 'color'), 'a = 0.8', 'displayReads names a');
  t.end();
});

test('1974: a uniform color that is undefined is null', t => {
  const { ev } = setup(t, {
    a: { source: 'a := -1', slider: { min: -1, max: 1 } },
    c: { source: 'y = x', display: { color: "colormap(sqrt(a), 'viridis')" } },
  });
  t.equal(ev.color('c', 'color'), null, "colormap(sqrt(a), 'viridis') at a = -1 is null");
  t.equal(ev.displayReads('c', 'color'), 'a = −1', 'and says at which a');
  ev.run(ev.setUniform(A, 0.25), VIEW);
  t.ok(near(ev.color('c', 'color'), mapColor('viridis', 0.5)!), 'at a = 0.25, viridis at 0.5');
  t.end();
});

test('1974: a per-sample color on a curve, from the output’s attributes', t => {
  const { compiled, ev } = setup(t, {
    c: { source: 'y = sin(x)', display: { color: "colormap((y + 1) / 2, 'viridis')" } },
  });
  const stage = curveOf(compiled, 'c');
  const out = ev.run([stage.id], VIEW).curves[stage.id];
  const row = ev.sampleColors('c', 'color', out.attributes, out.xs.length)!;
  t.equal(row.length, 4 * out.xs.length, '4 numbers per sample');
  const ok = Array.from(out.xs).every((x, i) =>
    near(at(row, i), mapColor('viridis', (Math.sin(x) + 1) / 2)!, 1e-6)
  );
  t.ok(ok, `each of ${out.xs.length} samples is mapColor('viridis', (sin(x) + 1) / 2)`);
  t.equal(ev.color('c', 'color'), undefined, 'color is undefined: it varies');
  t.end();
});

test('1974: fallback colors where its first color is undefined', t => {
  const { compiled, ev } = setup(t, {
    c: {
      source: 'y = x',
      display: { color: "fallback(colormap(sqrt(x), 'viridis'), color('gray'))" },
    },
    d: { source: 'y = 2 * x', display: { color: "colormap(sqrt(x), 'viridis')" } },
  });
  const gray = cssOf('gray');
  for (const [cell, withFallback] of [
    ['c', true],
    ['d', false],
  ] as const) {
    const stage = curveOf(compiled, cell);
    const out = ev.run([stage.id], VIEW).curves[stage.id];
    const row = ev.sampleColors(cell, 'color', out.attributes, out.xs.length)!;
    const xs = Array.from(out.xs);
    t.ok(xs.some(x => x < 0) && xs.some(x => x > 0), `${cell}: samples on both sides of 0`);
    const ok = xs.every((x, i) => {
      if (x >= 0) return near(at(row, i), mapColor('viridis', Math.sqrt(x))!, 1e-6);
      return withFallback ? near(at(row, i), gray, 1e-6) : at(row, i)[3] === -1;
    });
    t.ok(
      ok,
      withFallback
        ? 'with fallback: gray where x < 0, viridis elsewhere'
        : 'without: alpha -1 where x < 0, viridis elsewhere'
    );
  }
  t.end();
});

test('2720: a color that repeats along a curve is copied, defined or not', t => {
  const { compiled, ev } = setup(t, {
    c: {
      source: 'y = x',
      display: { color: "colormap(if(x < -1, sqrt(x), if(x < 1, 0.2, 0.8)), 'viridis')" },
    },
  });
  const stage = curveOf(compiled, 'c');
  const out = ev.run([stage.id], VIEW).curves[stage.id];
  const row = ev.sampleColors('c', 'color', out.attributes, out.xs.length)!;
  const seen = new Set<string>();
  const ok = Array.from(out.xs).every((x, i) => {
    const part = x < -1 ? 'undefined' : x < 1 ? 'low' : 'high';
    seen.add(part);
    if (part === 'undefined') return at(row, i)[3] === -1;
    return near(at(row, i), mapColor('viridis', part === 'low' ? 0.2 : 0.8)!, 1e-6);
  });
  t.ok(ok, 'each sample has the color of its own part');
  t.equal(seen.size, 3, 'over all three parts');
  t.end();
});

test('2721: samples that share a color in any order, among more colors than are kept', t => {
  const { ev } = setup(t, {
    c: { source: 'y = x', display: { color: "colormap(y, 'viridis')" } },
  });
  const cases: [string, (i: number) => number][] = [
    ['two in turn', i => i % 2],
    ['300 in turn', i => (i % 300) / 300],
    ['all different', i => i / 2000],
    ['every other one undefined', i => (i % 2 ? NaN : (i % 7) / 7)],
  ];
  for (const [name, f] of cases) {
    const column = Float64Array.from({ length: 2000 }, (_, i) => f(i));
    const all = new Proxy({}, { get: () => column }) as Record<string, Float64Array>;
    const row = ev.sampleColors('c', 'color', all, column.length)!;
    const ok = column.every((x, i) =>
      Number.isNaN(x) ? at(row, i)[3] === -1 : near(at(row, i), mapColor('viridis', x)!, 1e-6)
    );
    t.ok(ok, name);
  }
  t.end();
});

test('1974: one uniform, one per-sample and one constant leaf', t => {
  const { compiled, ev } = setup(t, {
    a: { source: 'a := 0.2', slider: { min: 0, max: 1 } },
    c: { source: 'y = sin(x)', display: { color: 'rgb(a, (y + 1) / 2, 0)' } },
  });
  const plan = compiled.plan.display.c.color;
  t.ok(
    plan.kind === 'color' &&
      plan.tree.op === 'rgb' &&
      plan.tree.channels.map(l => l.kind).join() === 'slot,sample,constant',
    'leaves: a slot, a sample, a constant'
  );
  const stage = curveOf(compiled, 'c');
  const check = (a: number) => {
    const out = ev.run([stage.id], VIEW).curves[stage.id];
    const row = ev.sampleColors('c', 'color', out.attributes, out.xs.length)!;
    return Array.from(out.xs).every((x, i) =>
      near(at(row, i), clampColor(rgb(a, (Math.sin(x) + 1) / 2, 0)), 1e-6)
    );
  };
  t.ok(check(0.2), 'at a = 0.2');
  ev.run(ev.setUniform(A, 0.9), VIEW);
  t.ok(check(0.9), 'after setUniform(a, 0.9) and a run, at 0.9');
  t.equal(ev.displayReads('c', 'color'), '', 'displayReads: a per-sample color reads nothing');
  t.end();
});

test('1974: a lifted cell gives each curve its member’s color', t => {
  const { compiled, ev } = setup(t, {
    a: 'a := [1, 2, 3]',
    c: { source: 'y = a * x', display: { color: "colormap(a / 3, 'viridis')" } },
  });
  const plan = compiled.plan.display.c.color;
  t.ok(plan.kind === 'color' && plan.rate === 'sample', 'the plan’s rate is sample');
  const stage = curveOf(compiled, 'c');
  const out = ev.run([stage.id], VIEW).curves[stage.id];
  const row = ev.sampleColors('c', 'color', out.attributes, out.xs.length)!;
  const starts = [0, ...(out.breakBefore ?? []), out.xs.length];
  t.equal(starts.length - 1, 3, 'three curves joined in one output');
  for (let m = 0; m < 3; m++) {
    const expected = mapColor('viridis', (m + 1) / 3)!;
    let ok = true;
    for (let i = starts[m]; i < starts[m + 1]; i++) ok &&= near(at(row, i), expected, 1e-6);
    t.ok(ok, `curve ${m + 1}: mapColor('viridis', ${m + 1}/3)`);
  }
  t.end();
});

test('2066: a slider that only a uniform leaf of a per-sample color reads re-runs the stage', t => {
  const color = (v: string) => `withAlpha(colormap(normalize(${v}, -1, 1), 'viridis'), a)`;
  for (const [name, source, v, kind] of [
    ['an explicit curve', 'y = sin(x)', 'y', 'cpu-sample-curve'],
    ['an implicit curve', 'x^2 + y^2 = 4', 'y', 'cpu-contour'],
    ['a parametric curve', '{ (cos(t), sin(t)) : 0 <= t <= 2 * pi }', 'sin(t)', 'cpu-sample-sweep'],
  ] as const) {
    const r = compileProgram(
      input({
        a: { source: 'a := 1', slider: { min: 0, max: 1 } },
        c: { source, display: { color: color(v) } },
      }),
      ctx
    );
    t.deepEqual(problems(r.diagnostics), [], `${name}: compiles with no problem`);
    const plan = r.value.plan.display.c?.color;
    t.ok(plan?.kind === 'color' && plan.rate === 'sample', `${name}: a per-sample color`);
    const stage = r.value.plan.stages.find(
      s => s.kind === kind && 'cellId' in s && s.cellId === 'c'
    );
    t.ok(stage, `${name}: has a ${kind} stage`);
    const ev = createEvaluator(r.value, ctx);
    t.ok(
      stage !== undefined && ev.setUniform(A, 0.25).includes(stage.id),
      `${name}: setUniform(a) returns the curve's stage`
    );
  }
  t.end();
});

test('2066: on a curve, moving a re-colors with its new alpha', t => {
  const { compiled, ev } = setup(t, {
    a: { source: 'a := 1', slider: { min: 0, max: 1 } },
    c: {
      source: 'y = sin(x)',
      display: { color: "withAlpha(colormap(normalize(y, -1, 1), 'viridis'), a)" },
    },
  });
  const stage = curveOf(compiled, 'c');
  const out = ev.run(ev.setUniform(A, 0.25), VIEW).curves[stage.id];
  t.ok(out, 'the run re-samples the curve');
  const row = out && ev.sampleColors('c', 'color', out.attributes, out.xs.length)!;
  t.ok(
    row && Array.from(out.xs).every((_, i) => Math.abs(at(row, i)[3] - 0.25) < 1e-6),
    'every sample has alpha 0.25'
  );
  t.end();
});

test('0568: gradient on a curve is the nested interpolateOklab form', t => {
  const { compiled, ev } = setup(t, {
    g: {
      source: 'y = sin(x)',
      display: {
        color: "gradient('oklab', (x + 3) / 6, color('navy'), color('white'), color('tomato'))",
      },
    },
    n: {
      source: 'y = sin(x)',
      display: {
        color:
          "interpolateOklab(interpolateOklab(color('navy'), color('white'), 2 * (x + 3) / 6), color('tomato'), 2 * (x + 3) / 6 - 1)",
      },
    },
  });
  const rows = ['g', 'n'].map(cell => {
    const stage = curveOf(compiled, cell);
    const out = ev.run([stage.id], VIEW).curves[stage.id];
    return { xs: out.xs, row: ev.sampleColors(cell, 'color', out.attributes, out.xs.length)! };
  });
  t.ok(rows[0].xs.length > 10, `${rows[0].xs.length} samples`);
  t.ok(
    Array.from(rows[0].xs).every((_, i) => near(at(rows[0].row, i), at(rows[1].row, i), 1e-6)),
    'every sample agrees with the nested form'
  );
  t.end();
});

test('0568: a gradient whose stop follows a slider is a uniform color', t => {
  const { compiled, ev } = setup(t, {
    a: { source: 'a := 0.2', slider: { min: 0, max: 1 } },
    c: {
      source: 'y = x',
      display: { color: "gradient('srgb', 0.25, color('red'), rgb(0, a, 1), color('blue'))" },
    },
  });
  const plan = compiled.plan.display.c.color;
  t.ok(plan.kind === 'color' && plan.tree.op === 'gradient', 'planned as a gradient');
  t.ok(
    near(ev.color('c', 'color'), [0.5, 0.1, 0.5, 1], 1e-9),
    'at a = 0.2, halfway to rgb(0, 0.2, 1)'
  );
  ev.run(noContours(compiled, ev.setUniform(A, 0.8)), VIEW);
  t.ok(near(ev.color('c', 'color'), [0.5, 0.4, 0.5, 1], 1e-9), 'after setUniform(a, 0.8)');
  t.end();
});

test('0568: gradient refuses a space it does not know and fewer than two stops', t => {
  for (const [color, want] of [
    ["gradient('hsl', x, color('red'), color('blue'))", /space, 'oklab', 'srgb' or 'linear'/],
    ["gradient('oklab', x, color('red'))", /two or more colors/],
    ["gradient('oklab', x, color('red'), (1, 2))", /fourth argument is a color/],
  ] as const) {
    const r = compileProgram(input({ c: { source: 'y = x', display: { color } } }), ctx);
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.ok(
      errors.length === 1 && errors[0].phase === 'type' && want.test(errors[0].message),
      `${color}: ${errors.map(e => e.message).join('; ')}`
    );
  }
  t.end();
});

test('2042: hsl(10, 1.5, 0.5), its CSS string and its placeholder string are one color', t => {
  const { ev } = setup(t, {
    h: { source: 'h := 10', slider: { min: 0, max: 360 } },
    a: { source: 'y = x', display: { color: 'hsl(10, 1.5, 0.5)' } },
    b: { source: 'y = x + 1', display: { color: "color('hsl(10 150% 50%)')" } },
    c: { source: 'y = x + 2', display: { color: "color('hsl(${h} 150% 50%)')" } },
    d: { source: 'y = x + 3', display: { color: "color('hsl(${h} 50% 130%)')" } },
  });
  const want = clampColor(cssOf('hsl(10 150% 50%)'));
  for (const cell of ['a', 'b', 'c'])
    t.ok(near(ev.color(cell, 'color'), want, 1e-9), `${cell}: ${ev.color(cell, 'color')}`);
  t.ok(
    near(ev.color('d', 'color'), clampColor(cssOf('hsl(10 50% 130%)')), 1e-9),
    'a lightness above 100% in a placeholder string is the CSS string'
  );
  t.end();
});
