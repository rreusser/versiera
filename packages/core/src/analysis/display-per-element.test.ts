/**
 * Tickets 0540 and 0581, D54 §3: a display expression of a set reads
 * the set's bound names and is computed per element in the set's sweep,
 * beside the geometry: `pointSize` and `lineWidth` per point of a
 * stepped point set (0540); `opacity`, `lineWidth`, `dashScale` and an
 * segment's `headSize` per drawing of a set of drawings (0581).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic, PerSample, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const VIEW = { ranges: {} };

/**
 * What the plot declares per sample (its `PER_SAMPLE_PROPERTIES`, in
 * part), and `lineWidth` on a point set, a second per-point property
 * (ticket 2077).
 */
const PER_SAMPLE: PerSample = {
  'explicit-curve': ['lineWidth'],
  'point-set': ['pointSize', 'lineWidth'],
  circle: ['lineWidth', 'dashScale', 'opacity'],
  polygon: ['polygon-line-width', 'opacity'],
  segment: ['lineWidth', 'headSize', 'opacity'],
  text: ['fontSize', 'opacity'],
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, perSample: PER_SAMPLE, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

/** The property's own diagnostics, as [severity, message]. */
const at = (diagnostics: readonly Diagnostic[], property: string, cellId = 'c') =>
  diagnostics
    .filter(d => d.cellId === cellId && d.path?.[2] === 'display' && d.path?.[3] === property)
    .map(d => [d.severity, d.message]);

const problems = (diagnostics: readonly Diagnostic[], cellId = 'c') =>
  diagnostics
    .filter(d => d.cellId === cellId && d.severity !== 'info')
    .map(d => [d.severity, d.message]);

const SLIDER = { source: 'a := 1', slider: { min: 0, max: 3 } };

test('per point: pointSize and lineWidth of a stepped point set vary per point (ticket 0540)', t => {
  const r = compile({
    a: SLIDER,
    c: {
      source: '{ (k, sin(k)) : k in 0..4..1 }',
      display: { pointSize: '4 + a*k/2', lineWidth: 'k' },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const plan = r.value.plan;
  t.deepEqual(plan.display.c, {
    pointSize: { kind: 'sample', stage: plan.cells.c.stages.at(-1) },
    lineWidth: { kind: 'sample', stage: plan.cells.c.stages.at(-1) },
  });
  const sweep = plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  t.equal(sweep.kind, 'cpu-sample-sweep');
  if (sweep.kind !== 'cpu-sample-sweep') return t.end();
  t.deepEqual(
    sweep.attributes?.map(a => a.property).sort(),
    ['lineWidth', 'pointSize'],
    'the sweep computes both'
  );
  t.ok(
    sweep.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes(symbolId('def:a'))),
    'a slider in an attribute triggers the sweep'
  );

  const ev = createEvaluator(r.value, ctx);
  const set = ev.run(ev.all(), VIEW).sets[sweep.id];
  t.deepEqual([...set.xs], [0, 1, 2, 3, 4], 'five points');
  t.deepEqual([...set.attributes!.pointSize], [4, 4.5, 5, 5.5, 6], 'a size per point');
  t.deepEqual([...set.attributes!.lineWidth], [0, 1, 2, 3, 4], 'a width per point');

  const ran = ev.setUniform(symbolId('def:a'), 2);
  t.ok(ran.includes(sweep.id), 'the slider re-runs the sweep');
  const moved = ev.run(ran, VIEW).sets[sweep.id];
  t.deepEqual([...moved.attributes!.pointSize], [4, 5, 6, 7, 8], 'the sizes follow the slider');

  const ref = createEvaluatorFromKernels(
    r.value.plan,
    referenceKernels(
      r.value.plan,
      analyzeAndPlan(
        input({
          a: SLIDER,
          c: {
            source: '{ (k, sin(k)) : k in 0..4..1 }',
            display: { pointSize: '4 + a*k/2', lineWidth: 'k' },
          },
        }),
        ctx
      ).value.program,
      ctx
    )
  );
  const refSet = ref.run(ref.all(), VIEW).sets[sweep.id];
  t.deepEqual(
    [...refSet.attributes!.pointSize],
    [...set.attributes!.pointSize],
    'the reference kernels agree'
  );
  t.end();
});

test('per point: omit leaves a point out with its values (ticket 0540)', t => {
  const r = compile({
    c: {
      source: '{ (k, 0) : k in 0..4..1 }',
      display: { pointSize: '10 + k', omit: 'k == 2' },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
  t.deepEqual([...set.xs], [0, 1, 3, 4]);
  t.deepEqual([...set.attributes!.pointSize], [10, 11, 13, 14], 'aligned with the points kept');
  t.end();
});

test('per point: an undefined value is NaN, with what the point does there (D38, ticket 0520)', t => {
  const r = compile({
    c: { source: '{ (k, 0) : k in 0..4..1 }', display: { pointSize: 'sqrt(k - 2)' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(at(r.diagnostics, 'pointSize'), [
    [
      'info',
      '`sqrt(k - 2)` is not real where its argument is outside [0, ∞); there the inherited value applies',
    ],
  ]);
  const ev = createEvaluator(r.value, ctx);
  const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
  t.deepEqual(
    [...set.attributes!.pointSize].map(v => (Number.isNaN(v) ? 'NaN' : v)),
    ['NaN', 'NaN', 0, 1, Math.SQRT2]
  );
  t.end();
});

test('per point: what cannot vary per point says so', t => {
  const axis = compile({
    c: { source: '{ (k, 0) : k in 0..4..1 }', display: { pointSize: 'x + k' } },
  });
  t.equal(problems(axis.diagnostics).length, 1);
  t.equal(axis.diagnostics.find(d => d.severity === 'error')?.code, 'display-reads');

  const finite = compile({ c: { source: '{ (1, 2), (3, 4) }', display: { pointSize: 'x' } } });
  const [warning] = finite.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'warning');
  t.equal(warning?.code, 'display-not-per-sample', 'a finite set cannot vary it: a warning');
  t.match(String(warning?.message), /a stepped point set/, 'names what can');

  const point = compile({ c: { source: '(1, 2)', display: { pointSize: 'x' } } });
  t.equal(
    point.diagnostics.find(d => d.cellId === 'c' && d.severity === 'warning')?.code,
    'display-not-per-sample',
    'nor a single point (ticket 0417)'
  );

  const undeclared = compile({
    c: { source: '{ (k, 0) : k in 0..4..1 }', display: { opacity: 'k / 4' } },
  });
  t.equal(
    undeclared.diagnostics.find(d => d.cellId === 'c' && d.severity === 'warning')?.code,
    'display-not-per-sample',
    'a property the plot does not declare per point reads k, and is told it cannot vary'
  );
  t.end();
});

test('per element: a set of drawings reads its names, per drawing (ticket 0581)', t => {
  const r = compile({
    a: SLIDER,
    c: {
      source: '{ circle((k, 0), 0.3) : k in 1..5..1 }',
      display: { opacity: 'k/5', lineWidth: 'a*k', dashScale: 'k', omit: 'k == 3' },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems: "k is not defined" no more');
  const sweep = r.value.plan.stages.find(s => s.kind === 'cpu-sample-sweep')!;
  if (sweep.kind !== 'cpu-sample-sweep') return t.end();
  t.deepEqual(sweep.attributes?.map(a => a.property).sort(), ['dashScale', 'lineWidth', 'opacity']);
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), VIEW).drawings[sweep.id];
  t.equal(out.count, 4, 'k = 3 left out');
  t.deepEqual([...out.attributes!.opacity], [0.2, 0.4, 0.8, 1], 'an opacity per circle, aligned');
  t.deepEqual([...out.attributes!.lineWidth], [1, 2, 4, 5]);
  const moved = ev.run(ev.setUniform(symbolId('def:a'), 2), VIEW).drawings[sweep.id];
  t.deepEqual([...moved.attributes!.lineWidth], [2, 4, 8, 10], 'a slider re-runs the sweep');

  const segments = compile({
    c: {
      source: '{ segment((m, 0), (m, n)) : m in 0..1..1, n in 1..2..1 }',
      display: { headSize: '5*m + n', opacity: 'sqrt(m - 1)' },
    },
  });
  t.deepEqual(problems(segments.diagnostics), []);
  t.deepEqual(at(segments.diagnostics, 'opacity'), [
    [
      'info',
      '`sqrt(m - 1)` is not real where its argument is outside [0, ∞); there the inherited value applies',
    ],
  ]);
  const ae = createEvaluator(segments.value, ctx);
  const aout = Object.values(ae.run(ae.all(), VIEW).drawings)[0];
  t.deepEqual([...aout.attributes!.headSize], [1, 2, 6, 7], 'two parameters, the last fastest');

  const texts = compile({
    c: { source: "{ text('k', (k, 0)) : k in 1..3..1 }", display: { fontSize: '10 + k' } },
  });
  t.deepEqual(problems(texts.diagnostics), []);
  const te = createEvaluator(texts.value, ctx);
  t.deepEqual(
    [...Object.values(te.run(te.all(), VIEW).drawings)[0].attributes!.fontSize],
    [11, 12, 13]
  );

  const polygons = compile({
    c: {
      source: '{ polygon([(k, 0), (k + 1, 0), (k, 1)]) : k in 0..2..1 }',
      display: { 'polygon-line-width': 'sqrt(k - 1)' },
    },
  });
  t.deepEqual(at(polygons.diagnostics, 'polygon-line-width'), [
    [
      'info',
      '`sqrt(k - 1)` is not real where its argument is outside [0, ∞); there the polygon is not drawn',
    ],
  ]);
  t.end();
});

test('per element: one drawing, a finite set and polygon(S) cannot vary per element (ticket 0581)', t => {
  for (const source of [
    'circle((0, 0), 1)',
    '{ circle((0, 0), 1), circle((1, 0), 1) }',
    'polygon([ (cos(t), sin(t)) : t in 0..2*pi..pi/3 ])',
  ]) {
    const r = compile({ c: { source, display: { opacity: 'x' } } });
    const [w] = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'warning');
    t.equal(w?.code, 'display-not-per-sample', `${source}: the 0417 warning`);
    t.match(String(w?.message), /set of circles, a set of polygons/, `${source}: names the sets`);
  }
  const axis = compile({
    c: { source: '{ circle((k, 0), 0.3) : k in 1..5..1 }', display: { opacity: 'x * k' } },
  });
  // D55 §2 (ticket 2547): a style that changes across each drawing is a
  // limit, not a mistake.
  const [limit] = axis.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(limit?.code, 'not-supported', 'reading the plane is a limit');
  t.equal(limit?.message, "`opacity` can't vary across a circle yet, so it can't use x");
  const fill = compile({
    c: {
      source: '{ polygon([(c, 0), (c + 1, 0), (c, 1)]) : c in [0, 2] }',
      display: { opacity: 'x' },
    },
  });
  const [fillLimit] = fill.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(fillLimit?.code, 'not-supported', 'a gradient fill is a limit');
  t.equal(fillLimit?.message, "`opacity` can't vary across a polygon yet, so it can't use x");
  t.end();
});

// Ticket 2170: a set of texts whose value is a limit (here a string
// that reads the axes) draws nothing; a warning that its opacity
// "may vary only on a set of texts" read as a second, false problem.
test('a cell in error gets no per-sample warning on its display', t => {
  const r = compile({
    c: {
      source: "{ text('${x}', (0, -0.2 * k)) : k in 0..2 }",
      display: { opacity: 'if(k == 1, 1, 0.45)' },
    },
  });
  const own = r.diagnostics.filter(d => d.cellId === 'c' && d.severity !== 'info');
  t.deepEqual(
    own.map(d => d.code),
    ['not-supported'],
    `only the limit: ${own.map(d => d.message).join(' | ')}`
  );
  t.end();
});

// Ticket 2316: the display of a set whose clauses are in error threw.
test('a display expression on a set whose clauses define each other in a cycle does not throw', t => {
  const r = compile({
    c: {
      source: '{ (k, 1) : k in 1..3, b := c, c := b }',
      display: { pointSize: 'if(1 < 2, 3, 0)' },
    },
  });
  const own = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(own.length, 1, `the cycle, once: ${own.map(d => d.message).join(' | ')}`);
  t.match(own[0]?.message ?? '', /define these names from each other/);
  t.end();
});
