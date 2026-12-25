/**
 * `view(u, v)` (D50, ticket 1301): the point a fraction across and up the
 * window, a built-in function returning a 2-tuple over the window's
 * corners, which are host values.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import { stagesTriggeredBy } from './plan.js';
import type { SymbolId } from './symbols.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { compileProgram } from '../compiler/program.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { VIEW_HOSTS } from './view.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const sym = (s: string) => s as SymbolId;
const X0 = sym('host:view.x0');
const X1 = sym('host:view.x1');
const Y0 = sym('host:view.y0');
const Y1 = sym('host:view.y1');
const RANGES = {
  ranges: { [sym('axis:x')]: [-3, 3], [sym('axis:y')]: [-2, 2] } as Record<
    SymbolId,
    [number, number]
  >,
};

function plan(cells: readonly CellInput[]) {
  const ctx = context();
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return { ...r.value, ctx, diagnostics: r.diagnostics };
}

const cell = (id: string, source: string): CellInput => ({ id, source });
const slider = (id: string, source: string): CellInput => ({
  id,
  source,
  slider: { min: 0, max: 1 },
});

/** D50's *Checked* table: each use, and the stage kind that draws it. */
const USES: [string, CellInput[], string][] = [
  ['a drawing in the corner', [cell('a', "tex('f', view(0, 1))")], 'cpu-drawings'],
  [
    'a named corner, shifted',
    [cell('c', 'corner := view(0, 1)'), cell('a', "text('f', corner + (0.5, -0.5))")],
    'cpu-drawings',
  ],
  [
    'an index',
    [cell('e', 'edge := view(1, 0)[0]'), cell('a', 'circle((edge, 0), 0.2)')],
    'cpu-drawings',
  ],
  [
    'a size from the window',
    [cell('a', 'circle((0, 0), 0.1 * (view(1, 0)[0] - view(0, 0)[0]))')],
    'cpu-drawings',
  ],
  [
    "a function's result",
    [cell('f', 'label(s, v) := text(s, view(0.05, v))'), cell('a', "label('sin', 0.9)")],
    'cpu-drawings',
  ],
  [
    'a list',
    [cell('a', "[ text('k', view(0.05, 0.9 - 0.1 * k)) : k in 0..2 ]")],
    'cpu-sample-sweep',
  ],
  [
    'a polygon',
    [
      cell(
        'a',
        'polygon([view(0.02, 0.98), view(0.25, 0.98), view(0.25, 0.85), view(0.02, 0.85)])'
      ),
    ],
    'cpu-drawings',
  ],
  ['a drawing mixing both', [cell('a', 'segment(view(0.1, 0.9), (0, 0))')], 'cpu-drawings'],
  ['a point', [cell('a', 'view(0.9, 0.1)')], 'cpu-points'],
  ['a curve on the screen', [cell('a', '{ view(0.5, s) : 0 <= s <= 1 }')], 'cpu-sample-sweep'],
  ['an explicit curve', [cell('a', 'y = view(0, 0.5)[1] + sin(x)')], 'cpu-sample-curve'],
  ['an implicit curve', [cell('a', 'x^2 + y^2 = view(0.1, 0)[0]^2')], 'cpu-contour'],
  ['a field on the GPU', [cell('a', 'z - (view(0.5, 0)[0] + view(0, 0.5)[1] * i)')], 'gpu-field'],
];

test('1301: every use in D50 plans, is anchored, and re-runs on a change of the window', t => {
  for (const [name, cells, kind] of USES) {
    const p = plan(cells);
    const problems = p.diagnostics.filter(d => d.severity !== 'info');
    t.deepEqual(problems, [], `${name}: no problems`);
    const a = p.plan.cells['a'];
    t.ok(a?.anchored, `${name}: anchored`);
    const own = a?.stages ?? [];
    const kinds = own.map(id => p.plan.stages.find(s => s.id === id)!.kind);
    t.ok(kinds.includes(kind as never), `${name}: drawn by ${kind} (${kinds.join(', ')})`);
    for (const corner of [X0, X1, Y0, Y1]) {
      const rerun = stagesTriggeredBy(p.plan, { kind: 'uniform', symbol: corner });
      if (rerun.some(id => own.includes(id))) {
        t.pass(`${name}: a change of ${corner} re-runs it`);
        break;
      }
      if (corner === Y1) t.fail(`${name}: no corner re-runs it`);
    }
  }
  t.end();
});

test('1301: a cell that does not read the window is not anchored or re-run by it', t => {
  const p = plan([
    cell('a', 'y = sin(x)'),
    cell('b', 'tex("f", view(0, 1))'),
    slider('s', 's := 0.5'),
    cell('c', '(s, 1)'),
  ]);
  t.notOk(p.plan.cells['a'].anchored, 'a curve of the data is not anchored');
  t.notOk(p.plan.cells['c'].anchored, 'a point a slider moves is not anchored');
  t.ok(p.plan.cells['b'].anchored, 'the anchored drawing is');
  const own = [...p.plan.cells['a'].stages, ...p.plan.cells['c'].stages];
  for (const corner of [X0, X1, Y0, Y1]) {
    const rerun = stagesTriggeredBy(p.plan, { kind: 'uniform', symbol: corner });
    t.notOk(
      rerun.some(id => own.includes(id)),
      `a change of ${corner} re-runs neither`
    );
  }
  t.end();
});

test('2504: a cell that reads a named value is not anchored because another cell reads the window', t => {
  const p = plan([
    slider('s', 's := 0.5'),
    cell('B', 'B := [ (s * k, 1) : k in 0..3 ]'),
    cell('p', 'B[0]'),
    cell('q', '{ B[k] : k in 1..3 }'),
    cell('L', "tex('f', view(0, 1))"),
    cell('c', 'corner := view(0, 1)'),
    cell('r', 'corner + (0.5, -0.5)'),
  ]);
  t.notOk(p.plan.cells['p'].anchored, 'a point indexed out of a list is not anchored');
  t.notOk(p.plan.cells['q'].anchored, 'nor a set of them');
  t.ok(p.plan.cells['L'].anchored, 'the label that reads view(0, 1) is');
  t.ok(p.plan.cells['r'].anchored, 'a point read off a named corner of the window is');
  t.end();
});

test('1301: view(u, v) is the point a fraction across and up the window', t => {
  const p = plan([
    cell('a', 'view(0.25, 0.75)'),
    slider('u', 'u := 0.5'),
    cell('b', 'view(u, 0) + (1, 0)'),
  ]);
  const ev = createEvaluatorFromKernels(p.plan, referenceKernels(p.plan, p.program, p.ctx), {
    layouts: {},
  });
  ev.setUniform(X0, -4);
  ev.setUniform(X1, 4);
  ev.setUniform(Y0, -2);
  ev.setUniform(Y1, 6);
  const out = ev.run(ev.all(), RANGES);
  const at = (id: string) => {
    const set = Object.values(out.sets).find(s => s.cellId === id)!;
    return [set.xs[0], set.ys[0]];
  };
  t.deepEqual(at('a'), [-4 + 0.25 * 8, -2 + 0.75 * 8], 'a quarter across, three quarters up');
  t.deepEqual(at('b'), [0 + 1, -2], 'a slider fraction, shifted in data units');
  t.deepEqual(
    ev.setUniform(X0, -8).length > 0,
    true,
    'moving the window re-runs the points that read it'
  );
  t.end();
});

test('1301: view takes two real numbers', t => {
  const errorOf = (source: string) =>
    plan([cell('a', source)]).diagnostics.find(d => d.severity === 'error');
  const complex = errorOf('view(i, 0)');
  t.equal(complex?.code, 'complex-value', 'a complex fraction');
  t.ok(complex?.range, 'with its range');
  const one = errorOf('view(0.5)');
  t.equal(one?.code, 'wrong-argument-count', 'one argument');
  t.ok(one?.range, 'with its range');
  t.equal(errorOf('p := view')?.code, 'function-without-arguments');
  t.equal(errorOf('view(true, 0)')?.code, 'number-needed');
  t.ok(errorOf('view.x0'), "the window's host values can't be named");
  t.end();
});

test('1301: a definition of view shadows the built-in, as an info', t => {
  const p = plan([cell('v', 'view(a, b) := (a, b)'), cell('a', 'view(1, 2)')]);
  const info = p.diagnostics.find(d => d.cellId === 'v' && d.severity === 'info');
  t.equal(info?.code, 'name-replaced');
  t.notOk(p.plan.cells['a'].anchored, 'the user function does not read the window');
  t.end();
});

test('1301: the window host values are four, unconstrained', t => {
  t.deepEqual([...VIEW_HOSTS], ['view.x0', 'view.x1', 'view.y0', 'view.y1']);
  t.end();
});

test('1301: a reason writes view(u, v) as written, and says it follows the view', t => {
  const reason = (source: string) =>
    plan([cell('a', source)]).plan.cells['a'].drawing.drawable.reason;
  t.equal(reason("tex('f', view(0, 1))"), 'a TeX formula at view(0, 1); it follows the view');
  t.match(
    reason('circle((0, 0), 0.1 * (view(1, 0)[0] - view(0, 0)[0]))'),
    /radius 0\.1 \* \(view\(1, 0\)\[0\] - view\(0, 0\)\[0\]\); it follows the view$/
  );
  t.end();
});

test('1301: the compiled kernels read the window as the reference does', t => {
  const ctx = context();
  const cells = [cell('a', 'view(0.25, 0.75)'), cell('t', "text('k', view(0.5, 0.5) + (1, 0))")];
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  t.deepEqual(errors, [], 'compiles');
  const ev = createEvaluator(compiled.value, ctx);
  for (const s of compiled.value.plan.slots) {
    t.ok(/^[A-Za-z_][A-Za-z0-9_]*$/.test(s.id), `slot ${s.id} is an identifier`);
  }
  ev.setUniform(X0, -4);
  ev.setUniform(X1, 4);
  ev.setUniform(Y0, -2);
  ev.setUniform(Y1, 6);
  const out = ev.run(ev.all(), RANGES);
  const set = Object.values(out.sets).find(s => s.cellId === 'a')!;
  t.deepEqual([set.xs[0], set.ys[0]], [-2, 4], 'view(0.25, 0.75) through the kernels');
  t.end();
});
