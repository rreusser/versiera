/**
 * Per-sample display expressions (ticket 0065): a display property the
 * viewer declares per-sample may vary along an explicit curve, over its
 * independent axis. The curve's stage computes it at every sample, in
 * the same run as the points, and it follows sliders without a new plan.
 */

import test from 'tape';
import { analyzeAndPlan } from './analyze.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
// As the plot declares them (ticket 0400), and `pointSize`, a second
// property on the explicit curve (ticket 2077).
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth', 'pointSize'],
  'implicit-curve': ['lineWidth'],
  'scalar-field': ['opacity'],
  'complex-field': ['opacity'],
};

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}

function problems(r: ReturnType<typeof compile>) {
  return r.diagnostics.filter(d => d.severity !== 'info');
}

function curveStage(r: ReturnType<typeof compile>) {
  return r.value.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'cpu-sample-curve' }> => s.kind === 'cpu-sample-curve'
  )!;
}

const VIEW = { ranges: { [symbolId('axis:x')]: [0, 2] as [number, number] }, samples: 4 };

test('display sample - a declared property varies along the curve', t => {
  const r = compile([
    {
      id: 'c',
      source: 'sin(x)',
      display: { lineWidth: '1 + x^2', pointSize: 'cos(x)' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const stage = curveStage(r);
  t.deepEqual(r.value.plan.display, {
    c: {
      lineWidth: { kind: 'sample', stage: stage.id },
      pointSize: { kind: 'sample', stage: stage.id },
    },
  });
  t.deepEqual(
    stage.attributes?.map(a => a.property).sort(),
    ['lineWidth', 'pointSize'],
    'the curve stage carries both attributes'
  );
  t.ok(!r.value.plan.cells['c\u0000display.lineWidth'], 'the anonymous cell is not a cell');
  t.deepEqual([...(r.value.plan.cells.c.drawing.perSample ?? [])].sort(), [
    'lineWidth',
    'pointSize',
  ]);

  const ev = createEvaluator(r.value, ctx);
  t.deepEqual(ev.display('c'), {}, 'a per-sample value is not a display() number');
  const out = ev.run([stage.id], VIEW).curves[stage.id];
  const width = out.attributes!.lineWidth;
  const size = out.attributes!.pointSize;
  t.equal(width.length, out.xs.length, 'one width per sample');
  for (let k = 0; k < out.xs.length; k++) {
    const x = out.xs[k];
    t.ok(Math.abs(width[k] - (1 + x * x)) < 1e-12, `lineWidth at x = ${x}`);
    t.ok(Math.abs(size[k] - Math.cos(x)) < 1e-12, `pointSize at x = ${x}`);
  }
  t.end();
});

test('display sample - the reference kernels agree with codegen', t => {
  const cells: CellInput[] = [
    { id: 'a', source: 'a := 2', slider: { min: 0, max: 4 } },
    { id: 'c', source: 'x^2', display: { lineWidth: 'a * abs(x)' }, perSample: PER_SAMPLE },
  ];
  const planned = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const compiled = compile(cells);
  const id = curveStage(compiled).id;
  const ref = createEvaluatorFromKernels(
    planned.value.plan,
    referenceKernels(planned.value.plan, planned.value.program, ctx)
  );
  const gen = createEvaluator(compiled.value, ctx);
  const a = ref.run([id], VIEW).curves[id].attributes!.lineWidth;
  const b = gen.run([id], VIEW).curves[id].attributes!.lineWidth;
  t.deepEqual([...a], [...b]);
  t.end();
});

test('display sample - a slider in the attribute re-runs the curve, with no new plan', t => {
  const r = compile([
    { id: 'm', source: 'm := 2', slider: { min: 0, max: 5 } },
    { id: 'c', source: 'sin(x)', display: { lineWidth: 'm * x' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(r), []);
  const stage = curveStage(r);
  t.ok(stage.reads.includes('u_m'), 'the curve stage reads the slider the attribute reads');
  t.deepEqual(
    stage.triggers.find(tr => tr.kind === 'uniform'),
    { kind: 'uniform', symbols: [symbolId('def:m')] },
    'and is triggered by it'
  );
  const ev = createEvaluator(r.value, ctx);
  const before = ev.run([stage.id], VIEW).curves[stage.id].attributes!.lineWidth;
  t.deepEqual(ev.setUniform(symbolId('def:m'), 3), [stage.id], 'setValue re-runs the curve');
  const after = ev.run([stage.id], VIEW).curves[stage.id].attributes!.lineWidth;
  const xs = ev.run([stage.id], VIEW).curves[stage.id].xs;
  for (let k = 0; k < xs.length; k++) {
    t.ok(Math.abs(before[k] - 2 * xs[k]) < 1e-12 && Math.abs(after[k] - 3 * xs[k]) < 1e-12);
  }
  t.end();
});

test('display sample - x = g(y) varies along y', t => {
  const r = compile([
    { id: 'c', source: 'x = cos(y)', display: { lineWidth: '1 + y^2' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(r), []);
  t.equal(r.value.plan.display.c.lineWidth.kind, 'sample');
  t.end();
});

test('display sample - constants and sliders stay constants and slots', t => {
  const r = compile([
    { id: 'm', source: 'm := 2', slider: { min: 0, max: 5 } },
    {
      id: 'c',
      source: 'sin(x)',
      display: { lineWidth: '2 * m', pointSize: '0.5' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), []);
  t.equal(r.value.plan.display.c.lineWidth.kind, 'slot');
  t.deepEqual(r.value.plan.display.c.pointSize, { kind: 'constant', value: 0.5 });
  t.equal(curveStage(r).attributes, undefined, 'no attributes');
  t.end();
});

test('display sample - an expression that folds away is a constant', t => {
  const r = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: 'x - x + 3' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(r), []);
  t.deepEqual(r.value.plan.display.c.lineWidth, { kind: 'constant', value: 3 });
  t.end();
});

test('display sample - problems are diagnostics at the property', t => {
  const at = (r: ReturnType<typeof compile>) =>
    problems(r).map(d => ({ cellId: d.cellId, path: d.path, message: d.message }));

  const undeclared = compile([{ id: 'c', source: 'sin(x)', display: { lineWidth: '1 + x' } }]);
  t.equal(at(undeclared).length, 1);
  t.deepEqual(at(undeclared)[0].path, ['cells', 'c', 'display', 'lineWidth']);

  // D40 C5 (ticket 0562): the dependent axis is the drawn value, not a
  // problem (the drawn-value tests below).
  const dependent = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: '1 + y' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(at(dependent), [], 'reading y is not a problem');

  const field = compile([
    { id: 'f', source: 'x * y', display: { lineWidth: 'x' }, perSample: PER_SAMPLE },
  ]);
  t.equal(at(field).length, 1);
  t.match(
    at(field)[0].message,
    /an explicit curve or an implicit curve/,
    'names the drawings that vary it'
  );
  // Ticket 0417: kept for when the statement draws a curve again.
  const [fieldProblem] = problems(field);
  t.equal(fieldProblem.severity, 'warning', 'a warning on a drawing that cannot vary it');
  t.equal(fieldProblem.code, 'display-not-per-sample');
  t.equal(field.value.plan.display.f, undefined, 'and no value');

  // Ticket 0400: an implicit curve varies it (display-sample-plane.test.ts).
  const implicit = compile([
    { id: 'w', source: 'y^2 = sin(x)', display: { lineWidth: '1 + x' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(implicit), [], 'an implicit curve: no problem');
  t.equal(problems(undeclared)[0].severity, 'error', 'not declared per-sample: still an error');
  t.equal(problems(undeclared)[0].code, 'display-reads');

  const complex = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: 'x + i' }, perSample: PER_SAMPLE },
  ]);
  t.equal(problems(complex)[0].code, 'never-real');
  const genuinely = compile([
    { id: 'c', source: 'sin(x)', display: { lineWidth: 'sqrt(z)' }, perSample: PER_SAMPLE },
  ]);
  t.equal(problems(genuinely)[0].code, 'display-value');
  t.end();
});

// D40 C5 (ticket 0562): in a per-sample display expression of an explicit
// curve, the dependent axis names the drawn value at the sample.
const WIDE = { ranges: { [symbolId('axis:x')]: [-2, 2] as [number, number] }, samples: 9 };

function attribute(r: ReturnType<typeof compile>, property: string, view = WIDE) {
  const stage = curveStage(r);
  const out = createEvaluator(r.value, ctx).run([stage.id], view).curves[stage.id];
  return { xs: [...out.xs], ys: [...out.ys], values: [...out.attributes![property]] };
}

/** Equal as numbers, `NaN` equal to `NaN`. */
function same(a: readonly number[], b: readonly number[]): boolean {
  return (
    a.length === b.length && a.every((v, k) => Object.is(v, b[k]) || Math.abs(v - b[k]) < 1e-12)
  );
}

test('display sample - the dependent axis is the drawn value (D40 C5)', t => {
  const read = compile([
    {
      id: 'c',
      source: 'y = sin(x)',
      display: { lineWidth: '1 + 3 * abs(y)' },
      perSample: PER_SAMPLE,
    },
  ]);
  const written = compile([
    {
      id: 'c',
      source: 'y = sin(x)',
      display: { lineWidth: '1 + 3 * abs(sin(x))' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(read), [], 'y = sin(x), lineWidth 1 + 3 * abs(y): no diagnostic');
  t.equal(read.value.plan.display.c.lineWidth.kind, 'sample');
  const a = attribute(read, 'lineWidth');
  const b = attribute(written, 'lineWidth');
  t.ok(same(a.xs, b.xs), 'the same samples');
  t.ok(same(a.values, b.values), 'the same widths as 1 + 3 * abs(sin(x))');

  const plain = compile([
    { id: 'c', source: 'y = sin(x)', display: { lineWidth: 'y' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(plain), []);
  const c = attribute(plain, 'lineWidth');
  t.ok(same(c.values, c.xs.map(Math.sin)), 'lineWidth y is sin(x) at every sample');
  t.end();
});

test('display sample - the drawn value is not evaluated a second time (ticket 0562)', t => {
  const r = compile([
    {
      id: 'c',
      source: 'y = sin(x)',
      display: { lineWidth: '1 + 3 * abs(y)' },
      perSample: PER_SAMPLE,
    },
  ]);
  const stage = curveStage(r);
  const code = r.value.code[stage.id];
  if (code.kind !== 'js') throw new Error('not js');
  const sources = [code.source, ...(code.attributes ?? []).map(a => a.source)];
  const calls = sources.join('\n').match(/\bsin\(/g) ?? [];
  t.equal(calls.length, 1, 'sin(x) appears once in the stage');
  t.match(code.attributes?.[0].source ?? '', /\$v/, 'the attribute reads the drawn value');
  t.equal(code.attributes?.[0].source.includes('sin'), false, 'and not sin(x)');
  t.end();
});

test('display sample - x = g(y) reads the drawn x (ticket 0562)', t => {
  const r = compile([
    { id: 'c', source: 'x = y^2', display: { lineWidth: '1 + x' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(r), []);
  const view = { ranges: { [symbolId('axis:y')]: [-2, 2] as [number, number] }, samples: 9 };
  const a = attribute(r, 'lineWidth', view);
  t.ok(a.xs.length > 0, 'sampled');
  t.ok(
    same(
      a.values,
      a.xs.map(y => 1 + y * y)
    ),
    'lineWidth is 1 + y^2 at the sample y'
  );
  t.end();
});

test('display sample - an undefined drawn value leaves the property undefined (D38; ticket 0562)', t => {
  const read = compile([
    { id: 'c', source: 'y = sqrt(x)', display: { lineWidth: '1 + y' }, perSample: PER_SAMPLE },
  ]);
  const written = compile([
    {
      id: 'c',
      source: 'y = sqrt(x)',
      display: { lineWidth: '1 + sqrt(x)' },
      perSample: PER_SAMPLE,
    },
  ]);
  const at = (r: ReturnType<typeof compile>) =>
    problems(r).map(d => ({ severity: d.severity, message: d.message }));
  t.deepEqual(at(read), at(written), 'the same diagnostics');
  const a = attribute(read, 'lineWidth');
  const b = attribute(written, 'lineWidth');
  t.ok(same(a.values, b.values), 'the same widths, undefined (NaN) for x < 0');
  t.ok(
    a.xs.every((x, k) => (x < 0 ? Number.isNaN(a.values[k]) : !Number.isNaN(a.values[k]))),
    'NaN exactly where x < 0'
  );
  t.end();
});

test('display sample - a family reads its own member (ticket 0562)', t => {
  const r = compile([
    { id: 'a', source: 'a := [1, 2, 3]' },
    { id: 'c', source: 'y = a * x', display: { lineWidth: '1 + abs(y)' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(r), []);
  const a = attribute(r, 'lineWidth');
  const drawn = a.xs.map((_, k) => a.ys[k]);
  t.ok(
    a.values.every((w, k) =>
      Number.isNaN(drawn[k]) ? Number.isNaN(w) : Math.abs(w - (1 + Math.abs(drawn[k]))) < 1e-12
    ),
    'each sample is 1 + |its own height|'
  );
  const slopes = new Set<number>();
  a.xs.forEach((x, k) => {
    if (x !== 0 && Number.isFinite(a.ys[k])) slopes.add(Math.round(a.ys[k] / x));
  });
  t.deepEqual([...slopes].sort(), [1, 2, 3], 'three members, each its own height');
  t.end();
});

test('display sample - a property that is one number still refuses y (ticket 0562, rule 3)', t => {
  const r = compile([{ id: 'c', source: 'y = sin(x)', display: { lineWidth: '1 + y' } }]);
  t.equal(problems(r).length, 1);
  t.equal(problems(r)[0].code, 'display-reads');
  t.end();
});

// D58 P3 (ticket 2310): a halo's width may vary along a curve, where the
// plot declares it per sample, as `line-width` does: the stage computes it
// at every sample or contour vertex. No `halo-width-per-sample` limit.
test('display sample - a halo width varies along a curve', t => {
  const perSample = {
    ...PER_SAMPLE,
    'explicit-curve': ['line-halo-width'],
    'implicit-curve': ['line-halo-width'],
  };
  for (const source of ['sin(x)', 'y^2 = sin(x)']) {
    const r = compile([
      { id: 'c', source, display: { 'line-halo-width': '4 * exp(-x^2)' }, perSample },
    ]);
    t.deepEqual(problems(r), [], `${source}: no problems`);
    const stage = r.value.plan.stages.find(
      s => s.kind === 'cpu-sample-curve' || s.kind === 'cpu-contour'
    );
    t.deepEqual(
      stage && 'attributes' in stage ? stage.attributes?.map(a => a.property) : undefined,
      ['line-halo-width'],
      `${source}: the stage carries the halo's width`
    );
  }
  const r = compile([
    { id: 'c', source: 'sin(x)', display: { 'line-halo-width': '4 * exp(-x^2)' }, perSample },
  ]);
  const stage = curveStage(r);
  const out = createEvaluator(r.value, ctx).run([stage.id], VIEW).curves[stage.id];
  const halo = out.attributes!['line-halo-width'];
  t.equal(halo.length, out.xs.length, 'one width per sample');
  t.ok(
    [...out.xs].every((x, k) => Math.abs(halo[k] - 4 * Math.exp(-x * x)) < 1e-12),
    'it swells near 0'
  );
  const slider = compile([
    { id: 'a', source: 'a := 2' },
    { id: 'c', source: 'sin(x)', display: { 'line-halo-width': '1 + a' }, perSample: PER_SAMPLE },
  ]);
  t.deepEqual(problems(slider), [], 'one width, of a slider: no problem');
  t.end();
});
