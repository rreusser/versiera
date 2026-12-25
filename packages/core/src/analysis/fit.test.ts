/**
 * Ticket 1982, ADR D40 C11: `normalize` and `centered`. A fitted call is
 * lowered to arithmetic over fit symbols, uniforms the viewer writes
 * (`Evaluator.setFit`), and listed per drawing in `Plan.fits`. Nothing
 * here fits a range (ticket 1314).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { CellInput, Diagnostic, ProgramInput, DiagnosticCode } from './input.js';
import { limitMessage } from './limits.js';
import type { DisplayValuePlan, FitPlan, Plan, Stage } from './plan.js';
import { FIT_MESSAGES } from './fit.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';

const ctx = { registry: composeRegistry([]) };

// As a viewer that draws color expressions would declare them.
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth', 'color', 'fill'],
  'implicit-curve': ['lineWidth', 'color'],
  'scalar-field': ['scalar-field-opacity', 'color'],
  'complex-field': ['opacity', 'color'],
  'parametric-curve': ['lineWidth', 'color'],
};
const COLORS = ['color', 'fill'];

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

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

/** A curve `y = sin(x)` colored by `color`. */
const curve = (color: string, extra: Cells = {}) =>
  compile({ ...extra, c: { source: 'y = sin(x)', display: { color } } });

const fitsOf = (plan: Plan, cellId = 'c'): readonly FitPlan[] => plan.fits?.[cellId] ?? [];

const VIEW: ViewRanges = { ranges: { 'axis:x': [-4, 4], 'axis:y': [-3, 3] } } as ViewRanges;

function stageOf<K extends Stage['kind']>(plan: Plan, kind: K): Extract<Stage, { kind: K }> {
  const s = plan.stages.find((x): x is Extract<Stage, { kind: K }> => x.kind === kind);
  if (!s) throw new Error(`no ${kind} stage`);
  return s;
}

const attributesOf = (s: Stage) =>
  'attributes' in s && s.attributes ? s.attributes.map(a => a.property) : [];

/** A cell's diagnostics (a display property's when `property` is given), as tuples. */
function only(r: ReturnType<typeof compile>, cellId: string, property?: string) {
  const d = problems(r.diagnostics).filter(
    x => x.cellId === cellId && (property === undefined ? !x.path : x.path?.[3] === property)
  );
  return d.map(x => [x.severity, x.phase, x.message, x.range, x.code]);
}

test('1982: normalize with both ends written is arithmetic, anywhere', t => {
  const r = compile({ c: 'y = normalize(x, 0, 2)', d: 'y = (x - 0) / (2 - 0)' });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const plan = r.value.plan;
  t.equal(plan.fits, undefined, 'no fit is listed');
  t.notOk(
    plan.slots.some(s => s.source.kind === 'fit'),
    'no fit slot'
  );
  t.equal(plan.cells.c.drawing.drawable.kind, 'explicit-curve', 'a curve');
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), VIEW);
  const [c, d] = ['c', 'd'].map(id => Object.values(out.curves).find(o => o.cellId === id)!);
  let worst = 0;
  c.xs.forEach((x, i) => (worst = Math.max(worst, Math.abs(c.ys[i] - x / 2))));
  t.ok(worst < 1e-12, `samples to x / 2 (worst ${worst})`);
  t.deepEqual(Array.from(c.ys), Array.from(d.ys), 'the same numbers as (x - 0) / (2 - 0)');
  t.end();
});

test('1982: a fitted normalize on a curve: the plan, the slots, setFit', t => {
  const r = curve("colormap(normalize(y), 'viridis')");
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const plan = r.value.plan;
  const fits = fitsOf(plan);
  t.equal(fits.length, 1, 'one fit');
  const [fit] = fits;
  t.equal(fit.kind, 'normalize', 'normalize');
  t.equal(fit.lo, 'auto', 'lo is fitted');
  t.equal(fit.hi, 'auto', 'hi is fitted');
  t.deepEqual(fit.argument, { kind: 'sample', attribute: 'fit_0' }, 'its argument is fit_0');
  t.equal(fit.text, 'y', 'its text');
  t.deepEqual(Object.keys(fit.slots).sort(), ['hi', 'lo'], 'two slots');
  for (const slot of Object.values(fit.slots)) {
    const s = plan.slots.find(x => x.id === slot);
    t.equal(s?.source.kind, 'fit', `${slot} is a fit slot`);
  }
  const color = plan.display.c.color as Extract<DisplayValuePlan, { kind: 'color' }>;
  t.deepEqual(color.fits, [0], 'the color reads fit 0');
  const stage = stageOf(plan, 'cpu-sample-curve');
  t.deepEqual(attributesOf(stage).sort(), ['color_0', 'fit_0'], 'the attributes fit_0 and color_0');

  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stages = ev.setFit('c', 0, { lo: -1, hi: 1 });
  t.deepEqual(stages, [stage.id], "setFit re-runs the curve's stage");
  const out = ev.run(stages, VIEW).curves[stage.id];
  const t0 = out.attributes!.color_0;
  let worst = 0;
  out.xs.forEach((x, i) => (worst = Math.max(worst, Math.abs(t0[i] - (Math.sin(x) + 1) / 2))));
  t.ok(worst <= 1e-12, `color_0 is (sin(x) + 1) / 2 (worst ${worst})`);
  const f0 = out.attributes!.fit_0;
  let worstFit = 0;
  out.xs.forEach((x, i) => (worstFit = Math.max(worstFit, Math.abs(f0[i] - Math.sin(x)))));
  t.ok(worstFit <= 1e-12, 'fit_0 is the argument, sin(x)');
  t.deepEqual(ev.setFit('c', 0, { lo: -1, hi: 1 }), [], 'the same numbers again: no stage');
  t.deepEqual(ev.setFit('c', 0, { lo: NaN, hi: 1 }), [], 'NaN is ignored');
  t.deepEqual(ev.setFit('c', 0, { m: 2 }), [], 'an end the fit does not have is ignored');
  t.end();
});

test('1982: one fitted end, and centered', t => {
  const one = curve("colormap(normalize(y, 0, @max(y)), 'viridis')");
  t.deepEqual(problems(one.diagnostics), [], 'normalize(y, 0, @max(y)) plans');
  const [range, fit] = fitsOf(one.value.plan);
  t.deepEqual(Object.keys(range.slots), ['lo', 'hi'], 'the range of y, measured');
  t.deepEqual([fit.of, fit.slots], [0, { hi: range.slots.hi }], "the call's hi is its hi");
  // Ticket 2060: the written 0 is pinned to a slot of its own.
  t.deepEqual(
    fit.lo,
    { kind: 'slot', slot: 'u_fit_1_lo', reads: ['fit:c/1/lo'] },
    'lo is a pinned slot'
  );
  t.equal(fit.hi, 'auto', 'hi is fitted');

  const r = compileProgram(
    input({
      a: { source: 'a := 1.5', slider: { min: 0, max: 2 } },
      c: { source: 'y = sin(x)', display: { color: "colormap(centered(a * cos(x)), 'viridis')" } },
    }),
    ctx
  );
  t.deepEqual(problems(r.diagnostics), [], 'centered(a * cos(x)) plans');
  const [m] = fitsOf(r.value.plan);
  t.equal(m.kind, 'centered', 'centered');
  t.deepEqual(Object.keys(m.slots), ['m'], 'one slot, m');
  t.equal(m.center, undefined, 'centered on 0');
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stages = ev.setFit('c', 0, { m: 2 });
  t.ok(stages.length > 0, 'setFit re-runs the stage');
  const stage = stageOf(r.value.plan, 'cpu-sample-curve');
  const out = ev.run(stages, VIEW).curves[stage.id];
  let worst = 0;
  out.xs.forEach((x, i) => {
    const want = 0.5 + (1.5 * Math.cos(x)) / 4;
    worst = Math.max(worst, Math.abs(out.attributes!.color_0[i] - want));
  });
  t.ok(worst <= 1e-12, `color_0 is 1/2 + a cos(x) / 4 (worst ${worst})`);
  t.throws(() => ev.setFit('c', 0, { m: 0 }), RangeError, 'm = 0 is refused');
  t.throws(() => ev.setFit('c', 0, { m: -1 }), RangeError, 'm < 0 is refused');
  t.end();
});

test('1982: a fit with both ends written is listed, with no slots the viewer writes', t => {
  const r = curve("colormap(normalize(y, -1, 1), 'viridis')");
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const [fit] = fitsOf(r.value.plan);
  t.deepEqual(fit.slots, {}, 'no slots the viewer writes');
  // Ticket 2060: each end is pinned, a slot that holds the number written.
  t.deepEqual(fit.lo, { kind: 'slot', slot: 'u_fit_0_lo', reads: ['fit:c/0/lo'] }, 'lo pinned');
  t.deepEqual(fit.hi, { kind: 'slot', slot: 'u_fit_0_hi', reads: ['fit:c/0/hi'] }, 'hi pinned');
  t.deepEqual(
    r.value.plan.slots.flatMap(s =>
      s.source.kind === 'fit' ? [[s.source.end, s.source.value]] : []
    ),
    [
      ['hi', 1],
      ['lo', -1],
    ],
    'the pinned slots hold -1 and 1'
  );
  t.deepEqual(
    createEvaluator(r.value, ctx).fitEnds('c', 0),
    { kind: 'normalize', lo: -1, hi: 1 },
    'fitEnds reads the pinned slots'
  );
  t.end();
});

test('1982: it composes with arithmetic', t => {
  const r = curve("colormap(1 - normalize(y)^0.5, 'viridis')");
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  t.equal(fitsOf(r.value.plan).length, 1, 'one fit');
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stage = stageOf(r.value.plan, 'cpu-sample-curve');
  const out = ev.run(ev.setFit('c', 0, { lo: -1, hi: 1 }), VIEW).curves[stage.id];
  let worst = 0;
  out.xs.forEach((x, i) => {
    const want = 1 - ((Math.sin(x) + 1) / 2) ** 0.5;
    worst = Math.max(worst, Math.abs(out.attributes!.color_0[i] - want));
  });
  t.ok(worst <= 1e-12, `1 - ((sin x + 1) / 2)^0.5 (worst ${worst})`);
  t.end();
});

test('1982: the same call is one fit, across the properties of a drawing', t => {
  const a = curve(
    "interpolateOklab(colormap(normalize(y), 'viridis'), color('white'), normalize(y))"
  );
  t.deepEqual(problems(a.diagnostics), [], 'plans');
  t.equal(fitsOf(a.value.plan).length, 1, 'twice in one color: one fit');

  const b = compile({
    c: {
      source: 'y = sin(x)',
      display: {
        color: "colormap(normalize(y), 'viridis')",
        fill: "colormap(normalize(y), 'magma')",
      },
    },
  });
  t.deepEqual(problems(b.diagnostics), [], 'two properties plan');
  t.equal(fitsOf(b.value.plan).length, 1, 'color and fill: one fit');
  const fill = b.value.plan.display.c.fill as Extract<DisplayValuePlan, { kind: 'color' }>;
  t.deepEqual(fill.fits, [0], 'fill reads fit 0');
  t.equal(b.value.plan.slots.filter(s => s.source.kind === 'fit').length, 2, 'two slots in all');

  const c = curve(
    "interpolateOklab(colormap(normalize(y), 'viridis'), color('white'), normalize(y, 0, @max(y)))"
  );
  t.deepEqual(problems(c.diagnostics), [], 'plans');
  t.deepEqual(
    fitsOf(c.value.plan).map(f => [f.index, f.lo, f.hi]),
    [
      [0, 'auto', 'auto'],
      [1, { kind: 'slot', slot: 'u_fit_1_lo', reads: ['fit:c/1/lo'] }, 'auto'],
    ],
    'normalize(y) and normalize(y, 0, @max(y)) are two calls'
  );
  t.end();
});

test('1982: a fitted call inside a function the display calls', t => {
  const r = compile({
    shade: "shade(v) := colormap(normalize(v), 'viridis')",
    c: { source: 'y = sin(x)', display: { color: 'shade(y)' } },
  });
  t.deepEqual(problems(r.diagnostics), [], "plans, and the function's cell has no diagnostic");
  t.equal(fitsOf(r.value.plan).length, 1, 'one fit');
  t.deepEqual(
    problems(r.diagnostics).filter(d => d.cellId === 'shade'),
    [],
    'no error or warning on the function'
  );
  t.end();
});

test('1982: on a scalar field, the fit is a function of the module and its slots uniforms', t => {
  const r = compile({
    f: {
      source: 'sin(x) * cos(y) + 2',
      display: { color: "colormap(normalize(log(abs(@value))), 'magma')" },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const plan = r.value.plan;
  const [fit] = fitsOf(plan, 'f');
  t.deepEqual(fit.argument, { kind: 'sample', attribute: 'fit_0' }, 'fit_0 per pixel');
  const stage = stageOf(plan, 'gpu-field');
  const code = r.value.code[stage.id];
  if (code?.kind !== 'wgsl') return t.end();
  t.ok(/fn versiera_field_fit_0\(/.test(code.module), 'versiera_field_fit_0');
  t.ok(/fn versiera_field_color_0\(/.test(code.module), 'versiera_field_color_0');
  const lo = fit.slots.lo!;
  const hi = fit.slots.hi!;
  t.ok(stage.uniforms.includes(lo) && stage.uniforms.includes(hi), 'both slots are uniforms');
  const fields = code.uniformLayout.fields;
  const at = (slot: string) => fields.find(f => f.slot === slot)!.offset / 4;
  t.ok(
    fields.some(f => f.slot === lo) && fields.some(f => f.slot === hi),
    "both are fields of the module's struct"
  );
  // In the struct a fit is named by its place (ticket 2455), not by its slot.
  const field = (slot: string) => fields.find(f => f.slot === slot)!.name;
  t.deepEqual([field(lo), field(hi)], ['f_0_lo', 'f_0_hi'], 'named by place');
  t.ok(
    code.module.includes(`U.${field(lo)}`) && code.module.includes(`U.${field(hi)}`),
    'the shader reads them'
  );
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const before = new Float32Array(ev.packUniforms(stage.id));
  t.deepEqual([before[at(lo)], before[at(hi)]], [0, 1], 'they start at 0 and 1');
  const stages = ev.setFit('f', 0, { lo: -2, hi: 3 });
  t.ok(stages.includes(stage.id), 'setFit redraws the field');
  const after = new Float32Array(ev.packUniforms(stage.id));
  t.deepEqual([after[at(lo)], after[at(hi)]], [-2, 3], 'the uniform values change');
  const again = compile({
    f: {
      source: 'sin(x) * cos(y) + 2',
      display: { color: "colormap(normalize(log(abs(@value))), 'magma')" },
    },
  });
  const code2 = again.value.code[stage.id];
  t.equal(code2?.kind === 'wgsl' ? code2.module : '', code.module, 'the module text is one string');
  t.end();
});

/** The diagnostics of display cell `c.<property>`. */
const displayDiagnostics = (r: ReturnType<typeof compile>, property = 'color', cell = 'c') =>
  only(r, cell, property);

test('1982: the cycle, on omit and on a field opacity', t => {
  const omit = compile({ c: { source: 'y = sin(x)', display: { omit: 'normalize(y) > 0.5' } } });
  t.deepEqual(
    displayDiagnostics(omit, 'omit'),
    [['error', 'type', FIT_MESSAGES.cycle('omit', 'normalize(y)', 'y'), [0, 12], 'measured-range']],
    'omit'
  );
  const opacity = compile({
    f: { source: 'sin(x) * cos(y)', display: { 'scalar-field-opacity': 'normalize(@value)' } },
  });
  t.deepEqual(
    displayDiagnostics(opacity, 'scalar-field-opacity', 'f'),
    [
      [
        'error',
        'type',
        FIT_MESSAGES.cycle('scalar-field-opacity', 'normalize(@value)', '@value'),
        [0, 17],
        'measured-range',
      ],
    ],
    "a field's opacity"
  );
  t.notOk(opacity.value.plan.display.f?.['scalar-field-opacity'], 'not planned');
  t.end();
});

test('1982: the five limits', t => {
  const outside = compile({ c: 'y = normalize(sin(x))', t: 't := normalize(sin(x))' });
  t.deepEqual(
    only(outside, 'c'),
    [['error', 'type', limitMessage('fit-outside-display'), [4, 21], 'not-supported']],
    'fit-outside-display, in a cell'
  );
  t.deepEqual(
    only(outside, 't'),
    [['error', 'type', limitMessage('fit-outside-display'), [5, 22], 'not-supported']],
    'fit-outside-display, in a named number'
  );

  const width = compile({
    c: { source: 'y = sin(x)', display: { lineWidth: '1 + 4 * normalize(abs(y))' } },
  });
  t.deepEqual(
    displayDiagnostics(width, 'lineWidth'),
    [
      [
        'error',
        'type',
        limitMessage('fit-in-number-property', '`normalize(abs(y))` in `lineWidth`'),
        [8, 25],
        'not-supported',
      ],
    ],
    'fit-in-number-property'
  );
  const writtenWidth = compile({
    c: { source: 'y = sin(x)', display: { lineWidth: '1 + 4 * normalize(abs(y), 0, 1)' } },
  });
  t.deepEqual(
    problems(writtenWidth.diagnostics),
    [],
    'with its range written, a number property plans'
  );

  const nested = curve("colormap(normalize(normalize(y)^2), 'viridis')");
  t.deepEqual(
    displayDiagnostics(nested),
    [['error', 'type', limitMessage('fit-nested'), [19, 31], 'not-supported']],
    'fit-nested'
  );
  const nestedFixed = curve("colormap(normalize(normalize(y, -1, 1)^2), 'viridis')");
  t.deepEqual(
    problems(nestedFixed.diagnostics),
    [],
    'a call with both ends written may sit inside'
  );

  const ends = curve("colormap(normalize(y, 0, x), 'viridis')");
  t.deepEqual(
    displayDiagnostics(ends),
    [
      [
        'error',
        'type',
        limitMessage('fit-ends-per-sample', '`normalize(y, 0, x)`'),
        [9, 27],
        'not-supported',
      ],
    ],
    'fit-ends-per-sample'
  );

  const four = [
    "colormap(normalize(y), 'viridis')",
    "colormap(normalize(x), 'viridis')",
    'normalize(y^2)',
    "colormap(normalize(y^3), 'viridis')",
  ];
  const fourth = `interpolateOklab(interpolateOklab(${four[0]}, ${four[1]}, ${four[2]}), ${four[3]}, 0.5)`;
  const planned = curve(fourth);
  t.deepEqual(problems(planned.diagnostics), [], 'four fits plan');
  t.equal(fitsOf(planned.value.plan).length, 4, 'four fits');
  const fifth = `interpolateOklab(interpolateOklab(${four[0]}, ${four[1]}, ${four[2]}), ${four[3]}, normalize(abs(y)))`;
  const five = curve(fifth);
  const at = fifth.indexOf('normalize(abs(y))');
  t.deepEqual(
    displayDiagnostics(five),
    [['error', 'type', limitMessage('fit-count'), [at, at + 17], 'not-supported']],
    'a fifth reports fit-count'
  );
  const shared = compile({
    c: {
      source: 'y = sin(x)',
      display: { color: fourth, fill: "colormap(normalize(abs(y)), 'viridis')" },
    },
  });
  t.deepEqual(
    displayDiagnostics(shared, 'fill'),
    [['error', 'type', limitMessage('fit-count'), [9, 26], 'not-supported']],
    'on the property that asks for the fifth'
  );
  const fixedFifth = curve(
    `interpolateOklab(interpolateOklab(${four[0]}, ${four[1]}, ${four[2]}), ${four[3]}, normalize(y, -1, 1))`
  );
  t.deepEqual(problems(fixedFifth.diagnostics), [], 'a fixed range does not count');
  t.end();
});

test('1982: a constant or uniform argument is a warning, and still plans', t => {
  const r = compile({
    a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
    c: { source: 'y = sin(x)', display: { color: "colormap(normalize(a), 'viridis')" } },
  });
  t.deepEqual(
    displayDiagnostics(r),
    [['warning', 'type', FIT_MESSAGES.constant('normalize(a)', 'a'), [9, 21], 'measured-range']],
    'the warning, at the call'
  );
  const plan = r.value.plan;
  t.equal(plan.display.c.color?.kind, 'color', 'the property plans');
  const [fit] = fitsOf(plan);
  t.equal(fit.argument.kind, 'slot', 'its argument is a slot');
  t.deepEqual(
    problems(curve("colormap(normalize(0.3, 0, 1), 'viridis')").diagnostics),
    [],
    'no warning with the range written'
  );
  t.end();
});

test('1982: the argument errors', t => {
  const cases: [string, DiagnosticCode][] = [
    ["colormap(normalize(y, 0), 'viridis')", 'wrong-argument-count'],
    ["colormap(normalize(y, 'max', 1), 'viridis')", 'measured-range'],
    ["colormap(centered(y, 'auto'), 'viridis')", 'measured-range'],
  ];
  for (const [written, code] of cases) {
    const call = written.slice('colormap('.length, -", 'viridis')".length);
    t.deepEqual(
      displayDiagnostics(curve(written)).map(([severity, phase, , ...at]) => [
        severity,
        phase,
        ...at,
      ]),
      [['error', 'type', [9, 9 + call.length], code]],
      written
    );
  }
  const color = displayDiagnostics(curve("colormap(normalize(color('red')), 'viridis')"));
  t.deepEqual(
    color.map(d => d.at(-1)),
    ['number-needed'],
    'a color argument: one error'
  );
  t.end();
});

test('1982: the argument is a display root: normalize(sqrt(x)) computes sqrt in ℝ', t => {
  const r = curve("colormap(normalize(sqrt(x)), 'viridis')");
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const stage = stageOf(r.value.plan, 'cpu-sample-curve');
  const fit0 = stage.attributes!.find(a => a.property === 'fit_0')!;
  t.equal(r.value.plan.nodes[fit0.expr]?.text, 'sqrt(x)', 'fit_0 is sqrt(x)');
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), VIEW).curves[stage.id];
  const f0 = out.attributes!.fit_0;
  let ok = true;
  out.xs.forEach((x, i) => {
    if (x < 0 && !Number.isNaN(f0[i])) ok = false;
    if (x >= 0 && Math.abs(f0[i] - Math.sqrt(x)) > 1e-12) ok = false;
  });
  t.ok(ok, 'NaN for x < 0, sqrt(x) elsewhere');
  t.end();
});

test('1982: a lifted cell plans one fit', t => {
  const r = compile({
    a: 'a := [1, 2, 3]',
    c: { source: 'y = a * x', display: { color: "colormap(normalize(y), 'viridis')" } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  t.equal(fitsOf(r.value.plan).length, 1, 'one fit, not one per pass or per member');
  t.equal(r.value.plan.slots.filter(s => s.source.kind === 'fit').length, 2, 'two fit slots');
  t.end();
});

test('1982: the names are reserved and shadowed with a warning', t => {
  const r = compile({ n: 'normalize(t) := t / 2', c: 'y = normalize(x)' });
  const shadow = r.diagnostics.find(d => d.cellId === 'n');
  t.equal(shadow?.severity, 'warning', 'a warning');
  t.equal(shadow?.code, 'name-replaced');
  t.deepEqual(
    problems(r.diagnostics).filter(d => d.cellId === 'c'),
    [],
    'the definition is used'
  );
  t.throws(
    () =>
      composeRegistry([
        {
          name: 'clash',
          operations: [],
          constants: [{ name: 'centered', value: 1 }],
        } as unknown as MultiTargetLibrary,
      ]),
    /centered/,
    'a library cannot define one'
  );
  const bare = compile({
    c: { source: 'y = x', display: { color: "colormap(normalize, 'viridis')" } },
  });
  t.equal(displayDiagnostics(bare).length, 1, 'the bare name is an error');
  t.end();
});

test('1982: a plan with a fitted call compiles, and the evaluator starts its fits at 0, 1, 1', t => {
  const r: { value: CompiledPlan } = curve("colormap(normalize(y), 'viridis')");
  const ev = createEvaluator(r.value, ctx);
  const [fit] = fitsOf(r.value.plan);
  const slot = (s: string) => r.value.plan.slots.find(x => x.id === s)!.source;
  const lo = slot(fit.slots.lo!);
  const hi = slot(fit.slots.hi!);
  t.equal(lo.kind === 'fit' ? ev.value(lo.symbol) : NaN, 0, 'lo starts at 0');
  t.equal(hi.kind === 'fit' ? ev.value(hi.symbol) : NaN, 1, 'hi starts at 1');
  t.deepEqual(ev.setFit('nope', 0, { lo: 1 }), [], 'an unknown fit changes nothing');
  t.end();
});

// ---- Ticket 2060: a range end written as a number is a pinned slot ----

const pinnedSlots = (plan: Plan) =>
  plan.slots.flatMap(s =>
    s.source.kind === 'fit' && s.source.value !== undefined
      ? [[s.source.index, s.source.end, s.source.value]]
      : []
  );

/** A complex field `(z^2 - 1) / (z^2 + 1)` colored by `color`, and its module. */
const complexField = (color: string, extra: Cells = {}) => {
  const r = compile({ ...extra, f: { source: '(z^2 - 1) / (z^2 + 1)', display: { color } } });
  const stage = stageOf(r.value.plan, 'gpu-field');
  const code = r.value.code[stage.id];
  return { r, stage, module: code?.kind === 'wgsl' ? code.module : '' };
};

test('2060: normalize(v, 0, @max(v)): the written end is a slot leaf the viewer does not write', t => {
  for (const k of [0, 1]) {
    const { r, stage } = complexField(
      `colormap(normalize(abs(@value), ${k}, @max(abs(@value))), 'magma')`
    );
    t.deepEqual(problems(r.diagnostics), [], `lo ${k}: plans`);
    const fit = fitsOf(r.value.plan, 'f')[1];
    t.deepEqual(Object.keys(fit.slots), ['hi'], 'FitPlan.slots is { hi } only');
    t.equal(fit.lo !== 'auto' && fit.lo?.kind, 'slot', 'FitPlan.lo is a slot leaf');
    t.deepEqual(pinnedSlots(r.value.plan), [[1, 'lo', k]], `the slot holds ${k}`);
    t.ok(
      stage.uniforms.includes((fit.lo as { slot: string }).slot),
      "the pinned slot is a uniform of the field's stage"
    );
    const ev = createEvaluator(r.value, ctx);
    ev.run(ev.all(), VIEW);
    t.deepEqual(ev.fitEnds('f', 1), { kind: 'normalize', lo: k, hi: 'auto' }, 'fitEnds');
    t.deepEqual(ev.setFit('f', 1, { lo: 9 }), [], 'setFit of the pinned end does nothing');
    t.deepEqual(ev.fitEnds('f', 1), { kind: 'normalize', lo: k, hi: 'auto' }, 'still the number');
  }
  t.end();
});

test('2060: a slider end, a constant expression, and a call outside a display', t => {
  const slider = complexField("colormap(normalize(re(@value), -a, a), 'magma')", {
    a: { source: 'a := 2', slider: { min: 1, max: 3 } },
  });
  t.deepEqual(problems(slider.r.diagnostics), [], 'normalize(@value, -a, a) plans');
  t.deepEqual(pinnedSlots(slider.r.value.plan), [], 'no pinned end');
  t.notOk(
    slider.r.value.plan.slots.some(s => s.source.kind === 'fit'),
    'no fit slot at all: its ends are slider arithmetic'
  );

  const pi = complexField("colormap(normalize(abs(@value), 0, 2 * pi), 'magma')");
  t.deepEqual(problems(pi.r.diagnostics), [], 'normalize(@value, 0, 2 * pi) plans');
  t.deepEqual(pinnedSlots(pi.r.value.plan), [[0, 'lo', 0]], 'lo pinned, hi not');
  const [fit] = fitsOf(pi.r.value.plan, 'f');
  t.deepEqual(fit.hi, { kind: 'constant', value: 2 * Math.PI }, 'hi is the constant 2 pi');

  const plain = compile({ c: 'y = normalize(x, 0, 2)' });
  t.deepEqual(problems(plain.diagnostics), [], 'y = normalize(x, 0, 2) plans');
  t.notOk(
    plain.value.plan.slots.some(s => s.source.kind === 'fit'),
    'plain arithmetic: no fit slot'
  );
  t.equal(plain.value.plan.fits, undefined, 'and no fit');

  const width = compile({
    a: { source: 'a := 2', slider: { min: 0, max: 5 } },
    c: { source: 'y = sin(x)', display: { lineWidth: '1 + 4 * normalize(a, 0, 5)' } },
  });
  t.deepEqual(problems(width.diagnostics), [], 'lineWidth 1 + 4 * normalize(a, 0, 5) plans');
  const ev = createEvaluator(width.value, ctx);
  ev.run(ev.all(), VIEW);
  t.ok(Math.abs(ev.display('c').lineWidth - 2.6) < 1e-12, 'the width at a = 2 is 2.6');
  t.end();
});

test('2060: a call with a pinned end is keyed by its place, not by its number', t => {
  const two = (a: string, b: string) =>
    complexField(`interpolateOklab(colormap(${a}, 'magma'), colormap(${b}, 'viridis'), 0.5)`);
  const before = two('normalize(re(@value), 0, 1)', 'normalize(im(@value), 0, 2)');
  const after = two('normalize(re(@value), 0, 1)', 'normalize(re(@value), 0, 1)');
  t.deepEqual(problems(before.r.diagnostics), [], 'plans');
  t.equal(fitsOf(before.r.value.plan, 'f').length, 2, 'two fits before');
  t.equal(fitsOf(after.r.value.plan, 'f').length, 2, 'two fits after: equal calls do not merge');
  const lines = (m: string) => m.split('\n');
  const differ = lines(before.module).flatMap((l, i) =>
    l === lines(after.module)[i] ? [] : [[l, lines(after.module)[i]]]
  );
  t.equal(lines(before.module).length, lines(after.module).length, 'as many lines');
  // `im(value)` is `.y` of the pixel's value and `re(value)` its `.x`.
  t.ok(
    differ.length > 0 &&
      differ.every(([a, b]) => a.replace('(versiera_value).y', '(versiera_value).x') === b),
    `the text differs only where the argument does (${differ.length} lines)`
  );
  const edited = two('normalize(re(@value), 0, 1)', 'normalize(re(@value), 0, 2)');
  t.equal(edited.module, after.module, 'editing 2 to 1 beside an identical call: the same text');
  t.deepEqual(
    pinnedSlots(edited.r.value.plan),
    [
      [0, 'hi', 1],
      [0, 'lo', 0],
      [1, 'hi', 2],
      [1, 'lo', 0],
    ],
    'each call its own pinned slots'
  );

  // Calls with no pinned end share an entry as before.
  const shared = curve(
    "interpolateOklab(colormap(normalize(y), 'viridis'), color('white'), normalize(y))"
  );
  t.equal(fitsOf(shared.value.plan).length, 1, 'normalize(y) twice: one fit');
  t.end();
});

test("1316: a fit of the drawing's value, and a color of the value only", t => {
  const cases: [string, boolean | undefined, boolean][] = [
    // [color, the one fit's ofValue, the color's valueOnly]
    ["colormap(1 - normalize(@value, -1, 1), 'magma')", true, true],
    ["colormap(normalize(@value)^0.5, 'viridis')", true, true],
    ["interpolateOklab(colormap(centered(@value), 'magma'), color('white'), a)", true, true],
    [
      "interpolateOklab(colormap(normalize(@value), 'magma'), color('white'), 1 - exp(-(x^2 + y^2) / 8))",
      true,
      false,
    ],
    ["colormap(normalize(log10(@value), -3, 0), 'inferno')", undefined, true],
  ];
  for (const [color, ofValue, valueOnly] of cases) {
    const r = compile({
      a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
      c: { source: 'sin(x) * cos(y)', display: { color } },
    });
    t.deepEqual(problems(r.diagnostics), [], `${color}: plans`);
    const fits = fitsOf(r.value.plan);
    t.equal(fits.length, 1, `${color}: one fit`);
    t.equal(fits[0]?.ofValue, ofValue, `${color}: ofValue ${ofValue}`);
    const field = stageOf(r.value.plan, 'gpu-field');
    const code = r.value.code[field.id];
    const colors = code.kind === 'wgsl' ? code.colors : undefined;
    t.deepEqual(
      colors?.map(c => [c.property, c.valueOnly]),
      [['color', valueOnly]],
      `${color}: valueOnly ${valueOnly}`
    );
  }
  t.end();
});

test('2536: normalize is arithmetic over @min and @max, one measurement per expression', t => {
  const field = (color: string) =>
    compile({ f: { source: 'sin(x) * cos(y)', display: { color } } });
  const shape = (r: ReturnType<typeof compile>) =>
    JSON.stringify(fitsOf(r.value.plan, 'f').map(({ call: _, ...f }) => f));
  const moduleOf = (r: ReturnType<typeof compile>) => {
    const code = r.value.code[stageOf(r.value.plan, 'gpu-field').id];
    return code?.kind === 'wgsl' ? code.module : '';
  };
  const short = field("colormap(normalize(@value), 'magma')");
  const long = field("colormap(normalize(@value, @min(@value), @max(@value)), 'magma')");
  t.deepEqual(problems(long.diagnostics), [], 'written out: plans');
  t.equal(shape(long), shape(short), 'normalize(v) is normalize(v, @min(v), @max(v)): one fit');
  t.equal(moduleOf(long), moduleOf(short), 'and one shader');

  const mark = field(
    "if(@value > 0.5 * @max(@value), color('white'), colormap(normalize(@value), 'magma'))"
  );
  t.deepEqual(problems(mark.diagnostics), [], 'a threshold in an if: plans');
  t.equal(fitsOf(mark.value.plan, 'f').length, 1, 'and shares the one fit');

  const twice = curve("colormap(normalize(y, @max(x), 2 * @max(x)), 'viridis')");
  t.deepEqual(problems(twice.diagnostics), [], 'the range of another expression: plans');
  t.deepEqual(
    fitsOf(twice.value.plan).map(f => [f.text, Object.keys(f.slots), f.scales]),
    [
      ['x', ['lo', 'hi'], undefined],
      ['y', [], undefined],
    ],
    'x is measured; no legend stands for an end worked out from it'
  );
  t.end();
});

test('2536: a color that reads only @max is worked out with the samples', t => {
  const r = curve("if(@max(y) > 0.5, color('red'), color('blue'))");
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const plan = r.value.plan;
  const [fit] = fitsOf(plan);
  t.deepEqual(fit.argument, { kind: 'sample', attribute: 'fit_0' }, 'y is measured per sample');
  const color = plan.display.c.color;
  t.equal(color.kind === 'color' && color.rate, 'sample', 'with the stage that samples it');
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const red = (hi: number) => {
    const stage = stageOf(plan, 'cpu-sample-curve');
    const out = ev.run(ev.setFit('c', 0, { lo: -1, hi }), VIEW).curves[stage.id];
    return ev.sampleColors('c', 'color', out?.attributes, 1)?.[0];
  };
  t.ok(red(0.9)! > 0.9, 'red above the threshold');
  t.ok(red(0.2)! < 0.1, 'blue below it');
  t.end();
});

test("2536: where @min and @max are in scope, and 'auto' is removed", t => {
  const said = (r: ReturnType<typeof compile>) => problems(r.diagnostics).map(d => d.message);
  const outside = compile({ c: 'y = x / @max(x)', f: 'f(v) := v / @max(v)', m: 'y = @mean(x)' });
  t.deepEqual(
    problems(outside.diagnostics).map(d => d.code),
    ['system-name-scope', 'system-name-scope', 'unknown-system-name'],
    'a cell and a function body; an unknown name'
  );
  t.deepEqual(said(curve("colormap(@max, 'magma')")), [FIT_MESSAGES.measureArgs('@max')]);
  t.deepEqual(said(curve("colormap(@max(x, y), 'magma')")), [FIT_MESSAGES.measureArgs('@max')]);
  t.deepEqual(
    said(curve("colormap(normalize(y, 0, 'auto'), 'magma')")),
    ["`normalize(y, 0, 'auto')`: `'auto'` was removed; write `@max(y)`"],
    'the string names its replacement'
  );
  t.deepEqual(
    said(curve("colormap(y / @max(y / @max(y)), 'magma')")),
    [limitMessage('fit-nested')],
    'one inside another'
  );
  const omit = compile({ c: { source: 'y = sin(x)', display: { omit: 'y > @max(y) / 2' } } });
  t.deepEqual(said(omit), [FIT_MESSAGES.cycle('omit', '@max(y)', 'y')], 'a cycle in omit');
  t.end();
});
