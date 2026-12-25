/**
 * Ticket 0388 (D33 §2–§6): a per-cell screen mapping, `display.axes`.
 *
 *   - `q = sin(p)` with `["p", "q"]` draws the sine curve over a default
 *     `y = …` cell, both over the view's horizontal range;
 *   - `y = sin(x)` with `["y", "x"]` draws what `x = sin(y)` draws;
 *   - `describe(id).axes` lists a mapped cell's names; the schema rejects
 *     a plot-level `display.axes` and one that is not a list; the
 *     pipeline's errors land at `display.axes`; `snapshot()` keeps it.
 *
 * GPU-free, as in plot-type-resolve.test.ts.
 *
 * Run with: npx tsx test/display-axes.test.ts | tap-spec
 */

import './renderers.js';
import test from 'tape';
import type { CurveOutput } from '@versiera/core/evaluator';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

// ---- GPU-free scaffolding ----

interface PlotUnderTest {
  dataLayers: Map<string, unknown>;
  currentResolutions: CellResolution[];
}

function stubPlot(): Plot & PlotUnderTest {
  const plot = makePlot<PlotUnderTest>();
  return plot;
}

interface CurveLayer {
  lastSamples: CurveOutput | null;
  transposed: boolean;
}

const curve = (plot: Plot & PlotUnderTest, id: string) =>
  plot.dataLayers.get(id) as CurveLayer | undefined;

const span = (xs: Float64Array | number[] | undefined): [number, number] | null =>
  xs && xs.length > 0 ? [Math.min(...xs), Math.max(...xs)] : null;

const problems = (plot: Plot) => plot.diagnostics().filter(d => d.severity !== 'info');

test('display.axes: a phase plane over a default cell shares the view (acceptance 1)', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'phase', value: 'q = sin(p)', display: { axes: ['p', 'q'] } },
      { id: 'curve', value: 'y = cos(x)' },
    ],
  });
  t.deepEqual(problems(plot), [], 'no problems');
  const { properties, defaults, ...described } = plot.describe('phase')!;
  t.ok(properties && properties.length > 0, 'the properties it reads');
  t.ok(defaults?.['line-color'], "the style's color it takes (ticket 2050)");
  t.deepEqual(described, {
    type: 'an equation',
    meaning: 'equation',
    variables: ['p'],
    drawnAs: 'line',
    reason: '`q = …` with a real right-hand side in p',
    displayTypes: ['line'],
    axes: ['p', 'q'],
  });
  t.equal(plot.describe('curve')?.axes, undefined, 'an unmapped cell has no axes');
  const phase = curve(plot, 'phase');
  const plain = curve(plot, 'curve');
  t.ok(phase?.lastSamples && plain?.lastSamples, 'both draw');
  t.equal(phase?.transposed, false, 'p runs horizontally');
  const x = plot.view.viewport.xRange;
  const [lo, hi] = span(phase?.lastSamples?.grid?.xs) ?? [NaN, NaN];
  t.ok(lo <= x[0] && hi >= x[1], 'p is sampled over the horizontal range');
  t.deepEqual(
    span(phase?.lastSamples?.grid?.xs),
    span(plain?.lastSamples?.grid?.xs),
    'over the same window as y = cos(x)'
  );
  const s = phase?.lastSamples;
  const k = s ? Math.floor(s.xs.length / 2) : 0;
  t.ok(s && Math.abs(s.ys[k] - Math.sin(s.xs[k])) < 1e-12, 'q = sin(p)');
  t.end();
});

test('display.axes: y = sin(x) with ["y", "x"] draws what x = sin(y) draws (acceptance 2)', t => {
  const mapped = stubPlot();
  mapped.set({ cells: [{ id: 'c', value: 'y = sin(x)', display: { axes: ['y', 'x'] } }] });
  const plain = stubPlot();
  plain.set({ cells: [{ id: 'c', value: 'x = sin(y)' }] });
  t.deepEqual(problems(mapped), []);
  t.equal(
    mapped.describe('c')?.reason,
    '`y = …` with a real right-hand side in x, with x vertical (display.axes)'
  );
  t.deepEqual(mapped.describe('c')?.axes, ['y', 'x']);
  const a = curve(mapped, 'c');
  const b = curve(plain, 'c');
  t.equal(a?.transposed, true, 'sampled along the vertical');
  t.equal(a?.transposed, b?.transposed);
  t.deepEqual(
    Array.from(a?.lastSamples?.xs ?? []),
    Array.from(b?.lastSamples?.xs ?? []),
    'the same samples along the vertical'
  );
  t.deepEqual(Array.from(a?.lastSamples?.ys ?? []), Array.from(b?.lastSamples?.ys ?? []));
  t.end();
});

test('display.axes: problems land at display.axes, and a rejected mapping draws nothing', t => {
  const plot = stubPlot();
  plot.set({
    cells: [
      { id: 'p', value: 'p := 2' },
      { id: 'phase', value: 'q = sin(p)', display: { axes: ['p', 'q'] } },
      { id: 'r', value: 'r := sqrt(x^2 + y^2)' },
      { id: 'ring', value: 'sin(r)', display: { axes: ['u', 'v'] } },
      { id: 'def', value: 'a := 1', display: { axes: ['u', 'v'] } },
    ],
  });
  const list = problems(plot).map(d => [
    d.cellId,
    d.severity,
    d.phase,
    d.path,
    d.code ?? d.message,
  ]);
  t.deepEqual(list, [
    ['phase', 'error', 'resolve', ['cells', 1, 'display', 'axes', 0], 'axes-name-taken'],
    ['ring', 'error', 'resolve', ['cells', 3], 'axis-not-mapped'],
    ['def', 'error', 'schema', ['cells', 4, 'display', 'axes'], 'axes-not-applicable'],
  ]);
  for (const id of ['phase', 'ring', 'def'])
    t.notOk(plot.dataLayers.has(id), `${id} draws nothing`);
  t.end();
});

test('display.axes: the schema takes a list on a cell, and none at plot level', t => {
  const plot = stubPlot();
  plot.set({
    display: { axes: ['p', 'q'] },
    cells: [
      { id: 'a', value: 'q = sin(p)', display: { axes: 'p, q' } },
      { id: 'b', value: 'y = x' },
    ],
  } as never);
  const list = problems(plot).map(d => [d.phase, d.path, d.message]);
  t.deepEqual(list, [
    [
      'schema',
      ['display', 'axes'],
      'display.axes is per cell; to rename the axes of every cell, set view.axes',
    ],
    [
      'schema',
      ['cells', 0, 'display', 'axes'],
      'expected a list of names, such as ["p", "q"], got "p, q"',
    ],
    ...list.slice(2),
  ]);
  t.ok(plot.dataLayers.has('b'), 'the rest of the plot draws');
  t.end();
});

test('display.axes: snapshot() keeps it as written', t => {
  const plot = stubPlot();
  const cells = [
    { id: 'phase', value: 'q = sin(p)', display: { axes: ['p', 'q'] } },
    { id: 'sideways', value: 'y = sin(x)', display: { axes: ['y', 'x'], 'line-width': 2 } },
  ];
  plot.set({ cells });
  const snap = plot.snapshot();
  t.deepEqual(
    snap.cells.map(c => ('display' in c ? c.display : undefined)),
    cells.map(c => c.display)
  );
  const fresh = stubPlot();
  fresh.set(snap);
  t.deepEqual(fresh.describe('phase'), plot.describe('phase'), 'set(snapshot()) draws the same');
  t.end();
});
