/**
 * Ticket 1313, ADR D40 C5: in a drawing's display expressions, `@value` is
 * the drawing's own value at the sample. On a field it is read from the
 * field's own value function, on an explicit curve from the sample, so
 * the cell's expression is computed once. A drawing with no value has
 * no `@value` (rule 3); a cell named `value` is the user's, beside it
 * (D63 S2); on a complex field it is complex (rule 5).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
// As the plot declares them (ticket 0400).
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth'],
  'implicit-curve': ['lineWidth'],
  'scalar-field': ['opacity'],
  'complex-field': ['opacity', 'fillOpacity'],
  'point-set': ['pointSize'],
  'parametric-curve': ['lineWidth'],
  circle: ['lineWidth', 'opacity'],
  text: ['fontSize', 'opacity'],
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE }
      : { id, ...c, perSample: PER_SAMPLE }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

function fieldOf(compiled: CompiledPlan) {
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = compiled.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return { stage, code, module: parseWgsl(code.module) };
}

function curveOf(compiled: { plan: CompiledPlan['plan'] }) {
  return compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'cpu-sample-curve' }> => s.kind === 'cpu-sample-curve'
  )!;
}

const GRID = Array.from({ length: 9 }, (_, i) => -2 + i * 0.5 + 0.1);
const POINTS = GRID.flatMap(x => GRID.map(y => ({ x, y })));

/** Each point's value of `fn` in the field module of `cells`. */
function sampled(cells: Cells, fn: string): number[] {
  const r = compile(cells);
  const { module } = fieldOf(r.value);
  return POINTS.map(p => module.call(fn, [p]) as number);
}

function close(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) < 1e-9);
}

/** How many times `text` occurs in `s`. */
const count = (s: string, text: string) => s.split(text).length - 1;

test('value: the two definitions of the ticket plan with no diagnostics', t => {
  const heat = compile({
    f: { source: 'sin(x) * cos(y)', display: { opacity: '0.2 + 0.8 * abs(@value)' } },
  });
  t.deepEqual(problems(heat.diagnostics), [], 'a heatmap whose opacity reads value');
  t.deepEqual(heat.value.plan.display.f, { opacity: { kind: 'sample', stage: 's0' } });
  const omit = compile({
    w: { source: '(z^2 - 1) / (z^2 + 1)', display: { omit: 'abs(@value) > 10' } },
  });
  t.deepEqual(problems(omit.diagnostics), [], 'a domain coloring whose omit reads value');
  t.deepEqual(omit.value.plan.display.w, { omit: { kind: 'sample', stage: 's0' } });
  // Left out near the poles ±i, where |w| > 10; drawn elsewhere.
  const { module } = fieldOf(omit.value);
  const at = (x: number, y: number) =>
    module.call('versiera_field', [{ x, y }]) as { x: number; y: number };
  t.ok(at(0, 1.01).x > 1e30, 'left out beside the pole at i');
  t.ok(Math.abs(at(2, 0).x - 3 / 5) < 1e-9, 'drawn at 2: (4 - 1) / (4 + 1)');
  t.end();
});

test('value: a real scalar field is its number at the pixel', t => {
  const a = sampled(
    { f: { source: 'sin(x) * cos(y)', display: { opacity: 'abs(@value)' } } },
    'versiera_field_opacity'
  );
  const b = sampled(
    { f: { source: 'sin(x) * cos(y)', display: { opacity: 'abs(sin(x) * cos(y))' } } },
    'versiera_field_opacity'
  );
  t.ok(close(a, b), 'abs(value) is abs(sin(x) * cos(y)) at every pixel');
  t.end();
});

test('value: a complex value drawn as a scalar field is the number written', t => {
  // D58 P9: the part is written in the value.
  const cell = {
    source: 'im((z - 1) / (z + 1))',
    displayType: 'scalar-field',
    display: { opacity: '@value' },
  };
  const r = compile({ f: cell });
  t.deepEqual(problems(r.diagnostics), [], 'a real value: no problem');
  const a = sampled({ f: cell }, 'versiera_field_opacity');
  const im = POINTS.map(({ x, y }) => {
    // (z - 1) / (z + 1) = (|z|² - 1 + 2iy) / |z + 1|²
    const d = (x + 1) ** 2 + y * y;
    return (2 * y) / d;
  });
  t.ok(close(a, im), 'value is the imaginary part at every pixel');
  t.end();
});

test('value: a complex field is w, complex', t => {
  const a = sampled(
    { w: { source: '(z - 1) / (z + 1)', display: { opacity: 'abs(@value) / 2' } } },
    'versiera_field_opacity'
  );
  const b = sampled(
    { w: { source: '(z - 1) / (z + 1)', display: { opacity: 'abs((z - 1) / (z + 1)) / 2' } } },
    'versiera_field_opacity'
  );
  t.ok(close(a, b), 'abs(value) / 2 is abs(w) / 2');
  const arg = sampled(
    { w: { source: '(z - 1) / (z + 1)', display: { fillOpacity: 'arg(@value)' } } },
    'versiera_field_fillOpacity'
  );
  const argW = POINTS.map(({ x, y }) => {
    const d = (x + 1) ** 2 + y * y;
    return Math.atan2((2 * y) / d, (x * x + y * y - 1) / d);
  });
  t.ok(close(arg, argW), 'arg(value) is arg(w)');
  t.end();
});

test('value: an explicit curve is its dependent value, as y is (ticket 0562)', t => {
  const VIEW = {
    ranges: {
      [symbolId('axis:x')]: [-3, 3] as [number, number],
      [symbolId('axis:y')]: [-3, 3] as [number, number],
    },
    samples: 9,
  };
  const widths = (lineWidth: string, source = 'y = sin(x)') => {
    const r = compile({ c: { source, display: { lineWidth } } });
    t.deepEqual(problems(r.diagnostics), [], `${source}, ${lineWidth}: no problem`);
    const stage = curveOf(r.value);
    const out = createEvaluator(r.value, ctx).run([stage.id], VIEW).curves[stage.id];
    return { xs: [...out.xs], w: [...out.attributes!.lineWidth] };
  };
  const value = widths('1 + 2 * abs(@value)');
  const y = widths('1 + 2 * abs(y)');
  t.ok(close(value.w, y.w), 'the same widths as 1 + 2 * abs(y)');
  t.ok(
    close(
      value.w,
      value.xs.map(x => 1 + 2 * Math.abs(Math.sin(x)))
    ),
    'and as 1 + 2 * abs(sin(x))'
  );
  const vertical = widths('1 + @value', 'x = cos(y)');
  t.ok(vertical.w.length > 0, 'x = cos(y): sampled');

  // The generated kernel reads the sample's value; sin is computed once.
  const r = compile({ c: { source: 'y = sin(x)', display: { lineWidth: '1 + 2 * abs(@value)' } } });
  const code = r.value.code[curveOf(r.value).id];
  if (code.kind !== 'js') throw new Error('not js');
  const all = [code.source, ...(code.attributes ?? []).map(a => a.source)].join('\n');
  t.equal(count(all, 'sin('), 1, 'sin(x) appears once in the stage');
  t.equal(code.attributes?.[0].source, '(t, $v, u) => {\n  return (1 + (2 * abs($v)));\n}');

  // The reference interpreter reads it the same way.
  const planned = analyzeAndPlan(
    input({ c: { source: 'y = sqrt(x)', display: { lineWidth: '1 + @value' } } }),
    ctx
  ).value;
  const gen = createEvaluator(
    compile({ c: { source: 'y = sqrt(x)', display: { lineWidth: '1 + @value' } } }).value,
    ctx
  );
  const ref = createEvaluatorFromKernels(
    planned.plan,
    referenceKernels(planned.plan, planned.program, ctx)
  );
  const id = curveOf(planned).id;
  const a = gen.run([id], VIEW).curves[id].attributes!.lineWidth;
  const b = ref.run([id], VIEW).curves[id].attributes!.lineWidth;
  t.ok(
    [...a].every((v, k) => Object.is(v, b[k]) || Math.abs(v - b[k]) < 1e-12),
    'generated and reference kernels agree, NaN where sqrt(x) is not real'
  );
  t.ok([...a].some(Number.isNaN), 'undefined where the curve is (D38)');

  // `omit` reads it too.
  const omit = compile({ c: { source: 'y = sin(x)', display: { omit: '@value > 0.5' } } });
  t.deepEqual(problems(omit.diagnostics), [], 'omit: value > 0.5');
  t.end();
});

test('value: the field shader holds the cell expression once', t => {
  const r = compile({
    f: {
      source: 'sin(x) * cos(y)',
      display: { opacity: '0.2 + 0.8 * abs(@value)' },
    },
  });
  const { code } = fieldOf(r.value);
  t.equal(count(code.module, 'sin(p.x)'), 1, 'sin(p.x) once in the module');
  t.equal(
    code.module,
    'fn versiera_field_value(p: vec2<f32>) -> f32 {\n' +
      '  return (sin(p.x) * cos(p.y));\n' +
      '}\n\n' +
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  return versiera_field_value(p);\n' +
      '}\n\n' +
      // Ticket 2010: the `_at` form takes the value, the plain form calls it.
      'fn versiera_field_opacity_at(p: vec2<f32>, versiera_value_in: f32) -> f32 {\n' +
      '  let versiera_value = versiera_value_in;\n' +
      '  return (0.2 + (0.8 * abs(versiera_value)));\n' +
      '}\n\n' +
      'fn versiera_field_opacity(p: vec2<f32>) -> f32 {\n' +
      '  return versiera_field_opacity_at(p, versiera_field_value(p));\n' +
      '}\n',
    'the opacity reads the value function'
  );
  // A display expression that does not read value compiles as before.
  const before = compile({ f: { source: 'sin(x) * cos(y)', display: { opacity: 'x' } } });
  t.equal(
    count(fieldOf(before.value).code.module, 'versiera_field_value'),
    0,
    'unchanged without value'
  );
  t.end();
});

test('value: a drawing with no value has none (rule 3)', t => {
  const cases: [string, string][] = [
    ['x^2 + y^2 = 1', 'lineWidth'],
    ['{ (cos(t), sin(t)) : 0 <= t <= 2*pi }', 'lineWidth'],
    ['(1, 2)', 'pointSize'],
    ['{ (k, k) : k in 1..3 }', 'pointSize'],
    ['circle((0, 0), 1)', 'opacity'],
    ["text('a', (0, 0))", 'opacity'],
  ];
  for (const [source, property] of cases) {
    const text = '1 + @value';
    const r = compile({ c: { source, display: { [property]: text } } });
    const found = problems(r.diagnostics);
    t.deepEqual(
      found.map(({ message: _, docs: _docs, ...d }) => d),
      [
        {
          severity: 'error',
          phase: 'resolve',
          code: 'wrong-argument',
          cellId: 'c',
          range: [4, 10],
          path: ['cells', 'c', 'display', property],
        },
      ],
      `${source}: the message, at value`
    );
    t.equal(r.value.plan.display.c?.[property], undefined, `${source}: not applied`);
  }
  t.end();
});

test('@value beside a cell named value (D63 S2)', t => {
  const r = compile({
    v: 'value := 3',
    c: 'y = value + 1',
    f: { source: 'sin(x) * cos(y)', display: { opacity: 'abs(@value) + 0 * value' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problem: the bare word is the cell');
  const a = sampled(
    { v: 'value := 3', f: { source: 'sin(x) * cos(y)', display: { opacity: 'abs(@value)' } } },
    'versiera_field_opacity'
  );
  t.ok(
    close(
      a,
      POINTS.map(({ x, y }) => Math.abs(Math.sin(x) * Math.cos(y)))
    ),
    'the heatmap reads its own value'
  );
  const stage = curveOf(r.value);
  const out = createEvaluator(r.value, ctx).run([stage.id], {
    ranges: { [symbolId('axis:x')]: [0, 1] as [number, number] },
    samples: 3,
  }).curves[stage.id];
  t.ok(
    [...out.ys].every(v => v === 4),
    'another cell reads the definition: value + 1 is 4'
  );

  // Not a reserved word: a parameter may be named value.
  const fn = compile({ f: 'f(value) := value^2', c: 'y = f(x)' });
  t.deepEqual(problems(fn.diagnostics), [], 'f(value) := value^2');
  // Outside a display expression, an ordinary name.
  const free = compile({ c: 'y = value * x' });
  t.equal(problems(free.diagnostics)[0]?.code, 'system-value-name');
  t.end();
});

test('value: complex on a complex field, with a hint (rule 5)', t => {
  const r = compile({ w: { source: '(z - 1) / (z + 1)', display: { opacity: '@value' } } });
  const [problem, ...rest] = problems(r.diagnostics);
  t.deepEqual(rest, [], 'one problem');
  t.equal(problem?.code, 'display-value');
  t.match(problem?.message ?? '', /`abs\(@value\)`/, 'with the hint');
  t.deepEqual(problem?.path, ['cells', 'w', 'display', 'opacity']);
  const without = compile({ w: { source: '(z - 1) / (z + 1)', display: { opacity: 'z' } } });
  t.doesNotMatch(
    problems(without.diagnostics)[0]?.message ?? '',
    /@value/,
    'no hint without value'
  );
  t.end();
});
