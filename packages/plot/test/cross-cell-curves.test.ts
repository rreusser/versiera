/**
 * Curves see definitions made in other cells (ticket 0018).
 *
 *   plot.set({ cells: [{ id: 'm', value: 'm := 4' }, { id: 'y', value: 'y = m * x' }] })  → the line y = 4x
 *
 * Drives Plot's reconciler — the whole-program planning path — and the
 * real explicit2D `Function1DLayer`, without a GPU (make-plot.ts),
 * and `LineRenderer.setData` is spied on, per test (`recordSetData`), to
 * see what the layer sampled.
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Layer } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import { recordSetData, type Sample } from './record-set-data.js';
import '../src/plot-types/main.js';
import type { View } from '../src/render/view.js';
import { makePlot } from './make-plot.js';

// ---- GPU-free scaffolding ----

/** Every set of points a curve layer samples during test `t` (ticket 0402). */
function sampledIn(t: test.Test): Sample[] {
  const sampled: Sample[] = [];
  recordSetData(t, s => sampled.push(s));
  return sampled;
}

interface ReconcilerUnderTest {
  view: View;
  dataLayers: Map<string, Layer>;
  currentResolutions: CellResolution[];
  cellDiagnostics: Diagnostic[];
  reconcileLayers(cells: readonly Cell[]): void;
}

const stubPlot = (): Plot & ReconcilerUnderTest =>
  makePlot<ReconcilerUnderTest>({ libraries: [createExtendedLibrary()] });

/** Run `fn` and return the problems (non-`info` diagnostics) the reconcile left. */
function quietly(plot: ReconcilerUnderTest, fn: () => void): { warnings: Diagnostic[] } {
  fn();
  return { warnings: plot.cellDiagnostics.filter(d => d.severity !== 'info') };
}

/** Cells with positional ids `c0`, `c1`, … — the same id keeps its layer across calls. */
const cells = (...values: string[]): Cell[] =>
  values.map((value, i) => ({ id: `c${i}`, value }) as Cell);

/** Resolution of the cell whose source is `value`. */
function resolutionOf(plot: ReconcilerUnderTest, value: string): CellResolution {
  const res = plot.currentResolutions.find(r => r.cell.value === value);
  if (!res) throw new Error(`no resolution for ${value}`);
  return res;
}

/**
 * The returned expression of the cell's generated curve kernel
 * (`(t, u) => …`, ticket 0055). Ticket 0057 replaced the planner's
 * `plan.response.code` (`(4 * x)`) with it: a definition's constant is
 * folded into the kernel the same way, over the sample variable `t`.
 */
function kernelOf(res: CellResolution): string | undefined {
  const code = res.stage?.code;
  return code?.kind === 'js' ? /return (.*);/.exec(code.source)?.[1] : undefined;
}

/** True when every sample satisfies y ≈ f(x). */
function matches(s: Sample | undefined, f: (x: number) => number): boolean {
  if (!s || s.xs.length === 0) return false;
  return s.xs.every((x, i) => Math.abs(s.ys[i] - f(x)) < 1e-9);
}

// ---- tests ----

for (const [label, order] of [
  ['definition first', ['m := 4', 'y = m * x']],
  ['curve first', ['y = m * x', 'm := 4']],
] as const) {
  test(`cross-cell: curve uses a definition from another cell (${label})`, t => {
    const sampled = sampledIn(t);
    const plot = stubPlot();
    const { warnings } = quietly(plot, () => plot.reconcileLayers(cells(...order)));

    const curve = resolutionOf(plot, 'y = m * x');
    t.equal(curve.reason, undefined, 'curve cell renders');
    t.equal(curve.drawing?.kind, 'explicit2D', 'drawn as an explicit curve');
    t.equal(curve.stage?.stage.kind, 'cpu-sample-curve', 'planned as a 1D function');
    t.equal(kernelOf(curve), '(4 * t)', 'm is inlined into the code');
    t.equal(resolutionOf(plot, 'm := 4').reason, 'non-visual', 'definition draws nothing');
    t.equal(plot.dataLayers.size, 1, 'one layer');
    t.equal(sampled.length, 1, 'the layer sampled once');
    t.ok(
      matches(sampled[0], x => 4 * x),
      'samples are y = 4x'
    );
    t.deepEqual(warnings, [], `no warnings: ${warnings}`);
    t.end();
  });
}

test('cross-cell: changing only the definition re-samples the curve', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  quietly(plot, () => plot.reconcileLayers(cells('m := 4', 'y = m * x')));
  const layer = plot.dataLayers.get('c1');

  quietly(plot, () => plot.reconcileLayers(cells('m := 5', 'y = m * x')));
  t.equal(plot.dataLayers.get('c1'), layer, 'the curve layer is reused');
  t.equal(sampled.length, 2, 'the curve was re-sampled');
  t.ok(
    matches(sampled[1], x => 5 * x),
    'new samples are y = 5x'
  );

  quietly(plot, () => plot.reconcileLayers(cells('m := 5', 'y = m * x')));
  t.equal(sampled.length, 2, 'an unchanged spec does not re-sample');
  t.end();
});

test('cross-cell: a function definition in another cell (known issue O4)', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () =>
    plot.reconcileLayers(cells('y = f(x)', 'f(x) := sin(x) / x'))
  );
  t.equal(
    resolutionOf(plot, 'y = f(x)').stage?.stage.kind,
    'cpu-sample-curve',
    'sampled as a curve'
  );
  t.equal(sampled.length, 1, 'sampled');
  t.ok(
    matches(sampled[0], x => Math.sin(x) / x),
    'samples are sin(x)/x (no ReferenceError: f is not defined)'
  );
  // Ticket 0101: the function definition is a silent binding, not an
  // "unmatched" cell with a warning.
  t.deepEqual(warnings, [], 'no warnings at all');
  const def = resolutionOf(plot, 'f(x) := sin(x) / x');
  t.equal(def.reason, 'non-visual', 'the definition is non-visual');
  t.equal(def.drawable?.kind, 'none', "the planner's drawing is none");
  t.end();
});

test('curves: `y = f(x)` and a bare `f(x)` draw as curves over x (ticket 0035)', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () => plot.reconcileLayers(cells('y = 2 * x', '3 * x')));
  t.deepEqual(warnings, [], 'no problems');
  t.equal(sampled.length, 2, 'both sampled');
  t.ok(
    matches(sampled[0], x => 2 * x),
    'y = 2x'
  );
  t.ok(
    matches(sampled[1], x => 3 * x),
    '3x is drawn as y = 3x'
  );
  t.end();
});

test('curves: `x = g(y)` samples over y and plots along x (D29 O6)', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () => plot.reconcileLayers(cells('x = y * y')));
  t.deepEqual(warnings, [], 'no problems');
  const s = sampled[0];
  t.ok(s && s.xs.length > 0, 'sampled');
  // The window is three times the view's y range.
  const [lo, hi] = plot.view.viewport.yRange;
  t.ok(Math.abs(s.ys[0] - (2 * lo - hi)) < 1e-9, 'the independent samples are along y');
  t.ok(
    s?.xs.every((x, i) => Math.abs(x - s.ys[i] * s.ys[i]) < 1e-9),
    'and the values along x'
  );
  t.end();
});

test('cross-cell: a cell that fails to parse does not stop the others planning', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () =>
    plot.reconcileLayers(cells('m := 4', 'y = (2,', 'y = m * x'))
  );

  t.equal(resolutionOf(plot, 'y = (2,').reason, 'rejected', 'the broken cell is rejected');
  const curve = resolutionOf(plot, 'y = m * x');
  t.equal(curve.stage?.stage.kind, 'cpu-sample-curve', 'the curve still plans as 1D');
  t.equal(kernelOf(curve), '(4 * t)', 'and still sees m');
  t.ok(
    matches(sampled[0], x => 4 * x),
    'and draws y = 4x'
  );
  t.equal(warnings.length, 1, 'one problem, for the broken cell');
  t.equal(warnings[0].cellId, 'c1', "it names the broken cell's id");
  t.equal(warnings[0].phase, 'parse', 'in the parse phase');
  t.deepEqual(warnings[0].range, [7, 7], 'pointing at the end of input');
  t.end();
});

// Ticket 0261: a definition cycle is an error on each of its cells; the
// other cells still plan together, so a curve keeps reading `m`.
test('cross-cell: a definition cycle fails only its cells', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () =>
    plot.reconcileLayers(cells('a := b', 'b := a', 'm := 3', 'y = m * x'))
  );

  const curve = resolutionOf(plot, 'y = m * x');
  t.equal(curve.reason, undefined, 'the other curve renders');
  t.equal(kernelOf(curve), '(3 * t)', 'with m inlined');
  t.ok(
    matches(sampled[0], x => 3 * x),
    'and draws y = 3x'
  );
  const cycleErrors = warnings.filter(w => w.code?.startsWith('cycle'));
  t.deepEqual(
    cycleErrors.map(w => w.cellId),
    ['c0', 'c1'],
    'one error on each cell of the cycle'
  );
  t.equal(warnings.length, 2, 'and nothing else');
  t.end();
});

// Ticket 0253: a call the planner cannot compile (here an unknown
// function) is a `codegen` error for that cell alone. The whole program
// still plans together, so the other curve keeps reading `f`.
test('cross-cell: an unknown function fails only its cell', t => {
  const sampled = sampledIn(t);
  const plot = stubPlot();
  const { warnings } = quietly(plot, () =>
    plot.reconcileLayers(cells('f := 2', 'y = nosuchfn(x)', 'y = f * x'))
  );

  const curve = resolutionOf(plot, 'y = f * x');
  t.equal(curve.reason, undefined, 'the other curve renders');
  t.equal(kernelOf(curve), '(2 * t)', 'with f inlined');
  t.ok(
    matches(sampled[0], x => 2 * x),
    'and draws y = 2x'
  );
  // Ticket 0057: the new pipeline resolves names before anything else, so
  // an unknown function is a `resolve` error and the cell draws nothing
  // ('unmatched'), where the planner failed it in codegen ('rejected').
  // Recorded in ticket 0053's Notes.
  t.equal(resolutionOf(plot, 'y = nosuchfn(x)').reason, 'unmatched', 'the bad cell draws nothing');
  t.equal(warnings.length, 1, `one problem: ${JSON.stringify(warnings)}`);
  t.equal(warnings[0]?.cellId, 'c1', 'for the bad cell');
  t.equal(warnings[0]?.phase, 'resolve', 'in the resolve phase');
  t.ok(warnings[0]?.message.includes('nosuchfn'), 'naming the function');
  t.end();
});
