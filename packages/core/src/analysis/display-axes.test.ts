/**
 * Ticket 0388: a per-cell screen mapping, `display.axes` (D33 §2, §3, §6).
 *
 * A mapped cell draws exactly what its α-renamed text draws in the
 * default view, or it is an error. Each corner case of D33 §3 and each
 * worked example of §6 is here, with D33's message text.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze } from './analyze.js';
import type { CellInput, Diagnostic } from './input.js';
import type { Drawable } from './drawable.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { symbolId } from './symbols.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

function run(cells: CellInput[], axes = ['x', 'y']) {
  return analyze({ cells, axes, complex: 'z' }, context());
}

const drawable = (r: ReturnType<typeof run>, id: string): Drawable => {
  const d = r.value.drawings.get(id);
  if (!d) throw new Error(`no drawing for ${id}`);
  return d.drawable;
};

const problems = (r: ReturnType<typeof run>, id: string): Diagnostic[] =>
  r.diagnostics.filter(d => d.cellId === id && d.severity !== 'info');

const X = symbolId('axis:x');
const Y = symbolId('axis:y');

test('display.axes: §6 phase plane, q = sin(p) with ["p", "q"]', t => {
  const r = run([
    { id: 'phase', source: 'q = sin(p)', axes: ['p', 'q'] },
    { id: 'curve', source: 'y = cos(x)' },
  ]);
  t.deepEqual(problems(r, 'phase'), [], 'no problems');
  const d = drawable(r, 'phase');
  t.equal(d.kind, 'explicit-curve');
  if (d.kind === 'explicit-curve') {
    t.equal(d.independent, 'axis:phase/p', 'p is a cell-scoped axis symbol');
    t.equal(d.dependent, 'axis:phase/q');
    t.equal(d.independentAxis, 0, 'sampled along the horizontal');
    t.equal(d.reason, '`q = …` with a real right-hand side in p');
  }
  t.deepEqual(r.value.drawings.get('phase')?.screen, ['axis:phase/p', 'axis:phase/q']);
  t.deepEqual(r.value.drawings.get('curve')?.screen, [X, Y], 'an unmapped cell has the view axes');
  const p = r.value.symbols.get(symbolId('axis:phase/p'));
  t.deepEqual(p, { kind: 'axis', id: 'axis:phase/p', name: 'p', index: 0, cellId: 'phase' });
  t.end();
});

test('display.axes: §6 sideways and case 4, y = sin(x) with ["y", "x"]', t => {
  const mapped = run([{ id: 'sideways', source: 'y = sin(x)', axes: ['y', 'x'] }]);
  const plain = run([{ id: 'sideways', source: 'x = sin(y)' }]);
  const a = drawable(mapped, 'sideways');
  const b = drawable(plain, 'sideways');
  t.equal(a.kind, 'explicit-curve');
  if (a.kind === 'explicit-curve' && b.kind === 'explicit-curve') {
    // The α-renamed picture: sampled along the vertical, plotted horizontally.
    t.equal(a.independentAxis, 1, 'sampled along the vertical');
    t.equal(a.independentAxis, b.independentAxis, 'as x = sin(y) in the default view');
    t.equal(a.independent, X, 'x keeps its symbol');
    t.equal(a.dependent, Y);
    t.equal(
      a.reason,
      '`y = …` with a real right-hand side in x, with x vertical (display.axes)',
      "D33 §6's reason"
    );
  }
  // Case 4: a lone real expression in x is now in the vertical variable,
  // and is its graph along it (D54 §1, ticket 1348).
  const lone = run([{ id: 'c', source: 'sin(x)', axes: ['y', 'x'] }]);
  const g = drawable(lone, 'c');
  t.equal(g.kind, 'explicit-curve');
  if (g.kind === 'explicit-curve') {
    t.equal(g.independentAxis, 1, 'sampled along the vertical, where x is');
    t.equal(g.independent, X);
    t.equal(g.dependent, Y);
  }
  t.deepEqual(problems(lone, 'c'), [], 'no warning');
  t.end();
});

test('display.axes: case 1, a definition that reads the view axes', t => {
  const r = run([
    { id: 'r', source: 'r := sqrt(x^2 + y^2)' },
    { id: 'c', source: 'sin(r)', axes: ['p', 'q'] },
  ]);
  const [e] = problems(r, 'c');
  t.equal(e?.severity, 'error');
  t.equal(e?.phase, 'resolve');
  t.equal(e?.code, 'axis-not-mapped', 'D33 §3 case 1');
  t.ok(e?.message.includes('`r(x, y) := '), 'offers r as a function');
  t.ok(e?.message.includes('`sin(r(p, q))`'), 'and its call in this cell');
  t.deepEqual(e?.range, [4, 5], 'at the reference to r');
  t.equal(drawable(r, 'c').kind, 'none', 'the cell is not drawn');

  // With a swap, r reads axis:x and axis:y, both mapped: fine.
  const swap = run([
    { id: 'r', source: 'r := sqrt(x^2 + y^2)' },
    { id: 'c', source: 'sin(r)', axes: ['y', 'x'] },
  ]);
  t.deepEqual(problems(swap, 'c'), [], 'a swap maps both axes r reads');
  t.equal(drawable(swap, 'c').kind, 'scalar-field');

  // The suggested rewrite works.
  const fixed = run([
    { id: 'r', source: 'r(x, y) := sqrt(x^2 + y^2)' },
    { id: 'c', source: 'sin(r(p, q))', axes: ['p', 'q'] },
  ]);
  t.deepEqual(problems(fixed, 'c'), [], 'r(x, y) and sin(r(p, q)) draw');
  t.equal(drawable(fixed, 'c').kind, 'scalar-field');

  // Read directly.
  const direct = run([{ id: 'c', source: 'q = sin(x)', axes: ['p', 'q'] }]);
  t.equal(problems(direct, 'c')[0]?.code, 'axis-not-mapped');
  t.equal(drawable(direct, 'c').kind, 'none');
  t.end();
});

test('display.axes: case 2, a mapped name that is defined', t => {
  for (const def of [
    { id: 'p', source: 'p := 2' },
    { id: 'p', source: 'p := 2', slider: { min: 0, max: 4 } },
  ]) {
    const r = run([def, { id: 'phase', source: 'q = sin(p)', axes: ['p', 'q'] }]);
    const [e] = problems(r, 'phase');
    t.equal(e?.severity, 'error');
    t.equal(e?.code, 'axes-name-taken', `D33 §3 case 2${def.slider ? ' (a slider)' : ''}`);
    t.deepEqual(e?.path, ['cells', 'phase', 'display', 'axes', 0]);
    t.equal(drawable(r, 'phase').kind, 'none', 'a rejected mapping poisons the cell');
    t.equal(problems(r, 'phase').length, 1, 'only the mapping is reported');
  }
  // The view's complex variable.
  const z = run([{ id: 'c', source: 'w', axes: ['z', 'w'] }]);
  t.equal(problems(z, 'c')[0]?.code, 'axes-name-taken');
  t.match(problems(z, 'c')[0]?.message ?? '', /the view's complex variable `x \+ i\*y`/);
  // Case 9: y = sin(q) with q := x and ["q", "y"].
  const nine = run([
    { id: 'q', source: 'q := x' },
    { id: 'c', source: 'y = sin(q)', axes: ['q', 'y'] },
  ]);
  t.equal(problems(nine, 'c')[0]?.code, 'axes-name-taken', 'case 9 is case 2');
  t.end();
});

test('display.axes: case 3, the complex variable does not follow a mapping', t => {
  const r = run([{ id: 'c', source: '1/z', axes: ['p', 'q'] }]);
  const [e] = problems(r, 'c');
  t.equal(e?.code, 'axis-not-mapped');
  t.deepEqual(
    e?.fixes?.[0]?.edits,
    [{ range: [2, 3], text: '(p + i * q)' }],
    'its fix writes z in p and q'
  );
  t.equal(drawable(r, 'c').kind, 'none');

  const written = run([{ id: 'c', source: '1/(p + i*q)', axes: ['p', 'q'] }]);
  t.deepEqual(problems(written, 'c'), [], 'written in p and q, it draws');
  t.equal(drawable(written, 'c').kind, 'complex-field');

  // In a swap, z is still x + i*y, with x now vertical.
  const swap = run([{ id: 'c', source: '1/z', axes: ['y', 'x'] }]);
  t.equal(drawable(swap, 'c').kind, 'complex-field');
  t.equal(
    drawable(swap, 'c').reason,
    'a complex expression over the plane (via z), with x vertical and y horizontal (display.axes)'
  );
  t.end();
});

test('display.axes: case 6, i, host values and library names', t => {
  const r = run([
    { id: 'i', source: 'q = 2', axes: ['i', 'q'] },
    { id: 't', source: 'q = sin(time)', axes: ['time', 'q'] },
    { id: 'e', source: 'q = e^2', axes: ['e', 'q'] },
  ]);
  t.deepEqual(
    problems(r, 'i').map(d => [d.severity, d.phase, d.code, d.path]),
    [['error', 'resolve', 'i-taken', ['cells', 'i', 'display', 'axes', 0]]]
  );
  // D63 S2: `time` is the user's word; the host value is `@time`.
  t.deepEqual(problems(r, 't'), [], 'time shadows nothing');
  const t0 = drawable(r, 't');
  t.equal(t0.kind === 'explicit-curve' && t0.independent, 'axis:t/time', 'time is the screen here');
  t.equal(problems(r, 'e')[0]?.code, 'name-hidden');
  t.equal(problems(r, 'e')[0]?.severity, 'warning');
  t.end();
});

test('display.axes: another cell using a mapped name gets a hint', t => {
  const r = run([
    { id: 'phase', source: 'q = sin(p)', axes: ['p', 'q'] },
    { id: 'other', source: 'y = p' },
  ]);
  const [other] = problems(r, 'other');
  t.equal(other?.code, 'screen-name-elsewhere');
  t.equal(other?.fixes?.[0]?.title, 'Write `x`', 'p names the horizontal direction there');
  t.end();
});

test('display.axes: where it may appear, and its shape', t => {
  const r = run([
    { id: 'a', source: 'a := 2', axes: ['p', 'q'] },
    { id: 'f', source: 'f(t) := t', axes: ['u', 'v'] },
    { id: 'pt', source: '(1, 2)', axes: ['p', 'q'] },
    { id: 'set', source: '{ (t, t^2) : 0 <= t <= 1 }', axes: ['p', 'q'] },
    {
      id: 'sh',
      source: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
      kind: 'shader',
      axes: ['p', 'q'],
    },
    { id: 'one', source: 'sin(p)', axes: ['p'] },
    { id: 'twice', source: 'sin(p)', axes: ['p', 'p'] },
    { id: 'bad', source: 'sin(p)', axes: ['p', 3] as unknown as string[] },
  ]);
  for (const [id, code] of [
    ['a', 'axes-not-applicable'],
    ['f', 'axes-not-applicable'],
    ['pt', 'axes-not-applicable'],
    ['set', 'axes-not-applicable'],
    ['sh', 'axes-not-applicable'],
    // A wrong length; its names are not also reported as undefined.
    ['one', 'axes-names'],
    ['twice', 'axes-names'],
    ['bad', 'axes-names'],
  ]) {
    t.deepEqual(
      problems(r, id).map(d => [d.severity, d.phase, d.code, d.path]),
      [['error', 'schema', code, ['cells', id, 'display', 'axes']]],
      `${id}: one problem, ${code}`
    );
  }
  for (const id of ['a', 'f', 'pt', 'set', 'sh', 'one', 'twice', 'bad']) {
    t.equal(drawable(r, id).kind, 'none', `${id} is not drawn`);
  }
  t.end();
});

test('display.axes: the view axes as written are no mapping', t => {
  const r = run([{ id: 'c', source: 'y = sin(x)', axes: ['x', 'y'] }]);
  t.deepEqual(problems(r, 'c'), []);
  t.equal(drawable(r, 'c').reason, '`y = …` with a real right-hand side in x');
  t.end();
});

test('display.axes: case 9 with a swap, the alias reason in screen terms', t => {
  const r = run([
    { id: 'q', source: 'q := x' },
    { id: 'c', source: 'x = sin(q)', axes: ['y', 'x'] },
  ]);
  // Swapped, x is vertical: x = sin(q) with q := x is implicit, as y = sin(q) with q := y is.
  t.equal(drawable(r, 'c').kind, 'implicit-curve');
  t.match(
    drawable(r, 'c').reason,
    /because q is defined as x \(cell "q"\), so both sides depend on x\. For a curve in y, define q from y/
  );
  t.end();
});

test('display.axes: case 5, the plan and the evaluator read ranges by screen direction', t => {
  const ctx = context();
  const compiled = compileProgram(
    {
      cells: [
        { id: 'phase', source: 'q = sin(p)', axes: ['p', 'q'] },
        { id: 'sideways', source: 'y = sin(x)', axes: ['y', 'x'] },
        { id: 'curve', source: 'y = cos(x)' },
        { id: 'ellipse', source: 'p^2 / 4 + q^2 = 1', axes: ['p', 'q'] },
        { id: 'field', source: 'x - y^2', axes: ['y', 'x'] },
        { id: 'complex', source: '1/z', axes: ['y', 'x'] },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'everything compiles'
  );
  const { plan } = compiled.value;
  const stageOf = (cellId: string) => {
    const id = plan.cells[cellId].stages.at(-1);
    const s = plan.stages.find(x => x.id === id);
    if (!s) throw new Error(`no stage for ${cellId}`);
    return s;
  };
  const phase = stageOf('phase');
  t.equal(phase.kind, 'cpu-sample-curve');
  if (phase.kind === 'cpu-sample-curve') {
    t.deepEqual(phase.screen, ['axis:phase/p', 'axis:phase/q'], 'the stage carries its screen');
    t.deepEqual(phase.triggers, [{ kind: 'view', axes: [X] }], 'panning horizontally re-samples');
  }
  const side = stageOf('sideways');
  if (side.kind === 'cpu-sample-curve') {
    t.deepEqual(side.screen, [Y, X]);
    t.deepEqual(side.triggers, [{ kind: 'view', axes: [Y] }], 'x is vertical here');
  }
  const curve = stageOf('curve');
  t.equal('screen' in curve, false, 'an unmapped stage has no screen');
  const ellipse = stageOf('ellipse');
  t.deepEqual(
    ellipse.kind === 'cpu-contour' && ellipse.axes,
    ['axis:ellipse/p', 'axis:ellipse/q'],
    "a contour's axes are its cell's screen"
  );
  const module = (cellId: string) => {
    const code = compiled.value.code[stageOf(cellId).id];
    return code?.kind === 'wgsl' ? code.module : '';
  };
  t.match(
    module('field'),
    /return \(p\.y \+ \(-1\.0 \* \(p\.x \* p\.x\)\)\);/,
    'x is p.y, y is p.x'
  );
  t.match(module('complex'), /vec2<f32>\(p\.y, 0\.0\)/, 'z = x + i*y is inlined, with x = p.y');

  const ev = createEvaluator(compiled.value, ctx);
  const view = { ranges: { [X]: [-3, 3] as const, [Y]: [-1, 1] as const } };
  const out = ev.run(ev.all(), view);
  const curveOf = (cellId: string) => Object.values(out.curves).find(c => c.cellId === cellId);
  const span = (cellId: string) => {
    const c = curveOf(cellId);
    return c ? [c.xs[0], c.xs[c.xs.length - 1]] : null;
  };
  t.deepEqual(span('phase'), [-3, 3], 'p samples the horizontal range');
  t.deepEqual(span('curve'), [-3, 3], 'and so does the overlaid y = cos(x)');
  t.deepEqual(span('sideways'), [-1, 1], 'the sideways curve samples the vertical range');
  const q = curveOf('phase');
  t.ok(q && Math.abs(q.ys[q.ys.length - 1] - Math.sin(3)) < 1e-12, 'q = sin(p)');
  t.ok(
    Object.values(out.contours).some(c => c.cellId === 'ellipse' && c.xs.length > 0),
    'the ellipse contours over the shared ranges'
  );
  const onX = ev.onView([X]);
  const onY = ev.onView([Y]);
  t.ok(onX.includes(phase.id) && !onY.includes(phase.id), 'phase follows horizontal pans');
  t.ok(onY.includes(side.id) && !onX.includes(side.id), 'sideways follows vertical pans');
  t.end();
});

// Ticket 0453: a cell's display expressions are its own text, so they
// read its mapped names.
test('display.axes: display expressions read the mapped names of their cell', t => {
  const ctx = context();
  const perSample = { 'explicit-curve': ['lineWidth', 'pointSize'] };
  const compiled = compileProgram(
    {
      cells: [
        {
          id: 'c',
          source: 'q = sin(p)',
          axes: ['p', 'q'],
          display: { lineWidth: '1 + p^2', pointSize: 'cos(p)' },
          perSample,
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    compiled.diagnostics.filter(d => d.cellId === 'c' && d.severity !== 'info'),
    [],
    'no diagnostic'
  );
  t.deepEqual([...(compiled.value.plan.cells.c.drawing.perSample ?? [])].sort(), [
    'lineWidth',
    'pointSize',
  ]);
  const stage = compiled.value.plan.stages.find(s => s.kind === 'cpu-sample-curve');
  t.ok(stage, 'a curve stage');
  const ev = createEvaluator(compiled.value, ctx);
  const out = ev.run([stage!.id], { ranges: { [X]: [0, 2] as const }, samples: 4 }).curves[
    stage!.id
  ];
  const width = out.attributes!.lineWidth;
  const size = out.attributes!.pointSize;
  t.equal(width.length, out.xs.length, 'one width per sample');
  for (let k = 0; k < out.xs.length; k++) {
    const p = out.xs[k];
    t.ok(Math.abs(width[k] - (1 + p * p)) < 1e-12, `lineWidth at p = ${p}`);
    t.ok(Math.abs(size[k] - Math.cos(p)) < 1e-12, `pointSize at p = ${p}`);
  }

  // Uniform properties: the usual "same for every sample" problem.
  const uniform = run([
    { id: 'u', source: 'q = sin(p)', axes: ['p', 'q'], display: { opacity: 'p / 2' } },
  ]);
  const [problem] = problems(uniform, 'u');
  t.equal(problems(uniform, 'u').length, 1, 'one problem');
  t.deepEqual(problem.path, ['cells', 'u', 'display', 'opacity']);
  t.equal(problem.code, 'display-reads');
  t.doesNotMatch(problem.message, /not defined/, 'not an undefined name');

  // The dependent axis, in the cell's own names, is the drawn value
  // (D40 C5, ticket 0562).
  const other = run([
    { id: 'o', source: 'q = sin(p)', axes: ['p', 'q'], display: { lineWidth: 'q' }, perSample },
  ]);
  t.deepEqual(problems(other, 'o'), [], 'q is the drawn value');

  // Mapped names stay the cell's own: another cell's display cannot read them.
  const elsewhere = run([
    { id: 'm', source: 'q = sin(p)', axes: ['p', 'q'] },
    { id: 'n', source: 'y = x', display: { lineWidth: '1 + p' }, perSample },
  ]);
  t.equal(problems(elsewhere, 'n')[0]?.code, 'screen-name-elsewhere');
  t.end();
});
