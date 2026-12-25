/**
 * Per-sample display over a plane (ticket 0400): a property the viewer
 * declares per-sample on an implicit curve is computed at every contour
 * vertex, in the same run as the contour; on a field it is a second
 * entry of the field's WGSL module, reading the same uniforms, so a
 * slider moves it without a new module.
 */

import test from 'tape';
import { analyzeAndPlan } from './analyze.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { NOT_DRAWN_WGSL } from './realness.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

const ctx = { registry: composeRegistry([]) };
// As the plot declares them.
const PER_SAMPLE = {
  'explicit-curve': ['line-width'],
  // Not the plot's: a second per-vertex property for the first test (ticket 2077).
  'implicit-curve': ['line-width', 'pointSize'],
  'scalar-field': ['scalar-field-opacity'],
  'complex-field': ['complex-field-opacity'],
};
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 40,
};

function compile(cells: CellInput[]) {
  return compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}
const problems = (r: ReturnType<typeof compile>) =>
  r.diagnostics.filter(d => d.severity !== 'info');
function stageOf<K extends Stage['kind']>(r: ReturnType<typeof compile>, kind: K) {
  return r.value.plan.stages.find((s): s is Extract<Stage, { kind: K }> => s.kind === kind)!;
}

test('display sample plane - an implicit curve computes its attributes at every vertex', t => {
  const r = compile([
    {
      id: 'c',
      source: 'x^2 + y^2 = 4',
      display: { pointSize: 'atan2(y, x)', 'line-width': '1 + y^2' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const stage = stageOf(r, 'cpu-contour');
  t.deepEqual(stage.attributes?.map(a => a.property).sort(), ['line-width', 'pointSize']);
  t.deepEqual(r.value.plan.display.c, {
    pointSize: { kind: 'sample', stage: stage.id },
    'line-width': { kind: 'sample', stage: stage.id },
  });
  t.deepEqual([...(r.value.plan.cells.c.drawing.perSample ?? [])].sort(), [
    'line-width',
    'pointSize',
  ]);
  const ev = createEvaluator(r.value, ctx);
  t.deepEqual(ev.display('c'), {}, 'a per-sample value is not a display() number');
  const out = ev.run([stage.id], VIEW).contours[stage.id];
  t.ok(out.xs.length > 20, 'the circle is contoured');
  const size = out.attributes!.pointSize;
  const width = out.attributes!['line-width'];
  t.equal(size.length, out.xs.length, 'one point size per vertex');
  let worst = 0;
  for (let k = 0; k < out.xs.length; k++) {
    const [x, y] = [out.xs[k], out.ys[k]];
    if (!Number.isFinite(x)) continue;
    worst = Math.max(worst, Math.abs(size[k] - Math.atan2(y, x)), Math.abs(width[k] - (1 + y * y)));
  }
  t.ok(worst < 1e-12, `values at the vertices (worst ${worst})`);
  t.end();
});

test('display sample plane - reference kernels agree, and a slider re-contours with no new plan', t => {
  const cells: CellInput[] = [
    { id: 'a', source: 'a := 2', slider: { min: 0, max: 4 } },
    {
      id: 'c',
      source: 'y^2 = x^3 - x + 1',
      display: { 'line-width': 'a * abs(x)' },
      perSample: PER_SAMPLE,
    },
  ];
  const planned = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const r = compile(cells);
  t.deepEqual(problems(r), []);
  const stage = stageOf(r, 'cpu-contour');
  t.ok(stage.reads.includes('u_a'), 'the contour reads the slider its attribute reads');
  t.deepEqual(
    stage.triggers.find(tr => tr.kind === 'uniform'),
    {
      kind: 'uniform',
      symbols: [symbolId('def:a')],
    }
  );
  const ref = createEvaluatorFromKernels(
    planned.value.plan,
    referenceKernels(planned.value.plan, planned.value.program, ctx)
  );
  const gen = createEvaluator(r.value, ctx);
  const a = ref.run([stage.id], VIEW).contours[stage.id].attributes!['line-width'];
  const b = gen.run([stage.id], VIEW).contours[stage.id].attributes!['line-width'];
  t.deepEqual([...a], [...b], 'codegen equals the reference evaluator');
  t.deepEqual(gen.setUniform(symbolId('def:a'), 3), [stage.id], 'the slider re-runs the contour');
  const out = gen.run([stage.id], VIEW).contours[stage.id];
  let worst = 0;
  for (let k = 0; k < out.xs.length; k++) {
    if (Number.isFinite(out.xs[k])) {
      worst = Math.max(worst, Math.abs(out.attributes!['line-width'][k] - 3 * Math.abs(out.xs[k])));
    }
  }
  t.ok(worst < 1e-12, 'with the new value');
  t.end();
});

test('display sample plane - a field computes opacity in its shader', t => {
  const r = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 4 } },
    {
      id: 'f',
      source: 'x * y',
      display: { 'scalar-field-opacity': '0.5 + 0.5 * sin(a * x)' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const stage = stageOf(r, 'gpu-field');
  t.deepEqual(
    stage.attributes?.map(a => a.property),
    ['scalar-field-opacity']
  );
  t.ok(stage.uniforms.includes('u_a'), "the slider is one of the field's uniforms");
  t.deepEqual(
    stage.triggers.find(tr => tr.kind === 'uniform'),
    {
      kind: 'uniform',
      symbols: [symbolId('def:a')],
    }
  );
  t.deepEqual(r.value.plan.display.f, {
    'scalar-field-opacity': { kind: 'sample', stage: stage.id },
  });
  const code = r.value.code[stage.id];
  t.equal(code?.kind, 'wgsl');
  if (code?.kind === 'wgsl') {
    t.deepEqual(code.attributes, [
      {
        property: 'scalar-field-opacity',
        entry: 'fn versiera_field_scalar_field_opacity(p: vec2<f32>) -> f32',
      },
    ]);
    t.ok(
      code.module.includes('fn versiera_field_scalar_field_opacity(p: vec2<f32>) -> f32 {'),
      'in the module'
    );
    t.match(
      code.module,
      /versiera_field_scalar_field_opacity[^}]*U\.u_a/,
      'reading the slider as a uniform'
    );
    t.equal(code.module.match(/struct UserUniforms/g)?.length, 1, 'one uniform struct');
  }
  t.end();
});

test('display sample plane - a complex field, and the opacity read where it is', t => {
  const r = compile([
    {
      id: 'f',
      source: '(z - 1) / (z + 1)',
      display: { 'complex-field-opacity': 'abs(z) / 2' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const stage = stageOf(r, 'gpu-field');
  t.equal(stage.valueType, 'complex');
  t.deepEqual(
    stage.attributes?.map(a => a.property),
    ['complex-field-opacity']
  );

  const mapped = compile([
    {
      id: 'g',
      source: 'p * q',
      axes: ['p', 'q'],
      display: { 'scalar-field-opacity': 'p / 4' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(mapped), [], 'a mapped field reads its own names (ticket 0453)');
  const code = mapped.value.code[stageOf(mapped, 'gpu-field').id];
  if (code?.kind === 'wgsl')
    t.match(code.module, /versiera_field_scalar_field_opacity[^}]*p\.x/, 'p is p.x');

  const wrong = compile([
    {
      id: 'g',
      source: 'p * q',
      axes: ['p', 'q'],
      display: { 'scalar-field-opacity': 'x' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.equal(problems(wrong).length, 1);
  t.equal(problems(wrong)[0].code, 'display-reads');
  t.end();
});

test('display sample plane - what does not vary per pixel stays a constant or a slot', t => {
  const r = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 1 } },
    {
      id: 'f',
      source: 'x * y',
      display: { 'scalar-field-opacity': 'a / 2' },
      perSample: PER_SAMPLE,
    },
    {
      id: 'g',
      source: 'x - y',
      display: { 'scalar-field-opacity': '0.25' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(r), []);
  t.equal(r.value.plan.display.f['scalar-field-opacity'].kind, 'slot');
  t.deepEqual(r.value.plan.display.g['scalar-field-opacity'], { kind: 'constant', value: 0.25 });
  for (const s of r.value.plan.stages) {
    if (s.kind === 'gpu-field') t.equal(s.attributes, undefined, `${s.cellId}: no attribute`);
  }
  t.end();
});

test('display sample plane - each drawing varies only what it declares', t => {
  // lineWidth on a field, opacity on a curve: warnings naming where they may vary.
  const r = compile([
    { id: 'f', source: 'x * y', display: { 'line-width': 'x' }, perSample: PER_SAMPLE },
    { id: 'c', source: 'sin(x)', display: { 'scalar-field-opacity': 'x' }, perSample: PER_SAMPLE },
  ]);
  const of = (id: string) => problems(r).filter(d => d.cellId === id);
  t.equal(of('f').length, 1);
  t.equal(of('f')[0].code, 'display-not-per-sample');
  t.match(of('f')[0].message, /an explicit curve or an implicit curve/);
  t.equal(of('c')[0].code, 'display-not-per-sample');
  t.match(of('c')[0].message, /a scalar field/);

  // An implicit curve's attribute in another variable than its plane's.
  const mapped = compile([
    {
      id: 'm',
      source: 'p^2 + q^2 = 1',
      axes: ['p', 'q'],
      display: { 'line-width': '1 + x' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.equal(problems(mapped)[0]?.code, 'display-reads');
  t.end();
});

// Merge of tickets 0211 and 0400: a field's opacity goes through the same
// algorithm choice and WGSL guards as the field itself.
test('display sample plane - a field opacity off its real domain is never unguarded', t => {
  // `sqrt(x)` is partial. A display root is a dropping consumer (D38 §4),
  // so it is ℝ⊥: real `sqrt`, guarded, the not-drawn marker for x < 0,
  // which the adapter reads as opacity 0. An `info` says where (§6).
  const partial = compile([
    {
      id: 'f',
      source: 'x * y',
      display: { 'scalar-field-opacity': 'sqrt(x)' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(partial), [], 'sqrt(x) is accepted (D38 §1)');
  t.deepEqual(
    partial.diagnostics
      .filter(d => d.severity === 'info' && d.path?.[2] === 'display')
      .map(d => [d.cellId, d.path, d.message]),
    [
      [
        'f',
        ['cells', 'f', 'display', 'scalar-field-opacity'],
        '`sqrt(x)` is not real where its argument is outside [0, ∞); there the field is not drawn',
      ],
    ],
    'one info at the property'
  );
  const guarded = partial.value.code[stageOf(partial, 'gpu-field').id];
  t.equal(guarded?.kind, 'wgsl', 'the field compiles');
  if (guarded?.kind === 'wgsl') {
    t.ok(
      guarded.module.includes('return select(3.4028234e38, sqrt(p.x), ((p.x) >= 0.0));'),
      'the real sqrt, guarded (D38 §4)'
    );
    t.notOk(guarded.module.includes('csqrt'), 'no complex arithmetic');
    const module = parseWgsl(guarded.module);
    const at = (x: number) =>
      module.call('versiera_field_scalar_field_opacity', [{ x, y: 0 }]) as number;
    t.equal(at(-2), Number(NOT_DRAWN_WGSL), 'x = -2: the not-drawn marker');
    t.ok(Math.abs(at(0.25) - 0.5) < 1e-6, 'x = 0.25: 0.5');
  }

  // `asin(x)` is ℝ⊥ (D30 §2 case B): real-typed, NaN off [-1, 1] on JS. In
  // WGSL `asin` off its domain is indeterminate, so the opacity function
  // carries the field's guard and returns the not-drawn marker there.
  const real = compile([
    {
      id: 'f',
      source: 'x * y',
      display: { 'scalar-field-opacity': 'asin(x)' },
      perSample: PER_SAMPLE,
    },
  ]);
  t.deepEqual(problems(real), [], 'asin(x) is a real opacity');
  const code = real.value.code[stageOf(real, 'gpu-field').id];
  t.equal(code?.kind, 'wgsl');
  if (code?.kind === 'wgsl') {
    const module = parseWgsl(code.module);
    const at = (x: number) =>
      module.call('versiera_field_scalar_field_opacity', [{ x, y: 0 }]) as number;
    t.equal(at(-2), Number(NOT_DRAWN_WGSL), 'x = -2: the not-drawn marker');
    t.equal(at(2), Number(NOT_DRAWN_WGSL), 'x = 2: the not-drawn marker');
    t.ok(Math.abs(at(0.5) - Math.asin(0.5)) < 1e-6, 'x = 0.5: asin(0.5)');
    // asin has a complex signature since ticket 1098; a dropping consumer
    // still takes the real kernel, guarded.
    t.notOk(code.module.includes('casin'), 'the real asin, not casin');
  }
  t.end();
});
