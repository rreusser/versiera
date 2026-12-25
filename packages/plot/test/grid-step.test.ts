/**
 * Ticket 1386: a fixed grid step per axis, the style's `grid-step-x` and `grid-step-y`. The tick
 * placement is pure (`render/axes/ticks.ts`): multiples of the step,
 * 1-2-5 thinning when they would crowd, π labels. The plot folds an
 * expression step (`"pi/2"`) as a view range is, reports a bad one as a
 * `schema` diagnostic, and the axes draw and label the step's ticks.
 */

import './renderers.js';
import test from 'tape';
import {
  axisTicks,
  formatPiMultiple,
  niceTicks,
  piFraction,
  stepPrecision,
  stepTicks,
  tickLabel,
} from '../src/render/axes/ticks.js';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { AxesBackgroundLayer, AxesForegroundLayer } from '../src/declarative/axes-layer.js';
import { parsePlotSpecParts, type Cell } from '../src/declarative/spec.js';
import { DEFAULT_STYLE, checkStyle, parseStyle, resolveStyle } from '../src/declarative/theme.js';
import { foldGridSteps } from '../src/declarative/grid-step.js';
import { NotSupportedError } from '../src/declarative/view-definition.js';
import type { TextRenderer, TextSpanOptions } from '../src/render/webgpu/text-renderer.js';
import { makePlot } from './make-plot.js';

const PI = Math.PI;
const close = (a: number[], b: number[]) =>
  a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-12);

// ---- pure tick placement ----

test('1386: ticks sit at integer multiples of the step', t => {
  const r = stepTicks(-3.2, 4.1, 1, 20);
  t.deepEqual(r.ticks, [-3, -2, -1, 0, 1, 2, 3, 4], 'step 1');
  t.equal(r.step, 1, 'the step as given');
  const q = stepTicks(0.1, 1.1, 0.25, 20);
  t.deepEqual(q.ticks, [0.25, 0.5, 0.75, 1], 'step 0.25');
  t.deepEqual(
    q.ticks.map(v => tickLabel(q, v)),
    ['0.25', '0.5', '0.75', '1'],
    'labeled with the decimals the step needs, not the ladder’s'
  );
  const z = stepTicks(-0.5, 0.5, 0.1, 20);
  t.ok(Object.is(z.ticks[5], 0), 'zero is exactly 0, not -0 or float noise');
  t.deepEqual(stepTicks(0.2, 0.8, 1, 20).ticks, [], 'zoomed in between lines: none');
  t.deepEqual(stepTicks(1, 0, 1, 20).ticks, [], 'an empty range: none');
  t.end();
});

test('1386: a step of π/2 draws at multiples of π/2, labeled π/2, π, 3π/2, -π', t => {
  const r = stepTicks(-4, 5, PI / 2, 20);
  t.ok(
    close(
      r.ticks,
      [-2, -1, 0, 1, 2, 3].map(k => (k * PI) / 2)
    ),
    'the multiples in view'
  );
  t.deepEqual(
    r.ticks.map(v => tickLabel(r, v)),
    ['-π', '-π/2', '0', 'π/2', 'π', '3π/2'],
    'π labels'
  );
  const third = stepTicks(0, 7, (2 * PI) / 3, 20);
  t.deepEqual(
    third.ticks.map(v => tickLabel(third, v)),
    ['0', '2π/3', '4π/3', '2π'],
    'a fraction of π in lowest terms'
  );
  t.end();
});

test('1386: zoomed out, the step thins by the smallest 1-2-5 factor that fits', t => {
  const r = stepTicks(-100, 100, 1, 10);
  t.equal(r.step, 50, '201 lines of 1 do not fit in 10; 20 do not; 50 gives 5');
  t.ok(r.ticks.length <= 10, `${r.ticks.length} lines`);
  t.deepEqual(r.ticks, [-100, -50, 0, 50, 100]);
  const mid = stepTicks(-10, 10, 1, 12);
  t.equal(mid.step, 2, 'factor 2 when it fits');
  const pi = stepTicks(-40, 40, PI / 2, 12);
  t.ok(Math.abs(pi.step - (5 * PI) / 2) < 1e-12, `π/2 × 5 = 5π/2 (${pi.step})`);
  t.ok(pi.ticks.length <= 12, `${pi.ticks.length} lines`);
  t.deepEqual(
    pi.ticks.map(v => tickLabel(pi, v)),
    ['-25π/2', '-10π', '-15π/2', '-5π', '-5π/2', '0', '5π/2', '5π', '15π/2', '10π', '25π/2'],
    'the thinned step keeps π labels'
  );
  for (const span of [1, 7, 33, 1e3, 1e6]) {
    for (const max of [2, 5, 9, 16]) {
      const s = stepTicks(-span, span * 1.3, 0.3, max);
      t.ok(s.ticks.length <= max, `span ${span}, room ${max}: ${s.ticks.length}`);
    }
  }
  t.end();
});

test('1386: zoomed in, it stays the step', t => {
  const r = stepTicks(0, 2, 0.5, 100);
  t.equal(r.step, 0.5);
  t.deepEqual(r.ticks, [0, 0.5, 1, 1.5, 2]);
  t.end();
});

test('1386: π fractions, their labels and step precision', t => {
  t.deepEqual(piFraction(PI / 2), [1, 2]);
  t.deepEqual(piFraction((3 * PI) / 4), [3, 4]);
  t.deepEqual(piFraction(-PI), [-1, 1]);
  t.equal(piFraction(1), null, '1 is not a multiple of π');
  t.equal(piFraction(0.5), null, '0.5 neither');
  t.equal(piFraction(0), null, 'nor 0');
  t.equal(formatPiMultiple(0, 2), '0');
  t.equal(formatPiMultiple(1, 1), 'π');
  t.equal(formatPiMultiple(-1, 1), '-π');
  t.equal(formatPiMultiple(2, 4), 'π/2', 'reduced');
  t.equal(formatPiMultiple(3, 2), '3π/2');
  t.equal(formatPiMultiple(-3, 2), '-3π/2');
  t.equal(formatPiMultiple(4, 2), '2π');
  t.equal(stepPrecision(1), 0);
  t.equal(stepPrecision(0.25), 2);
  t.equal(stepPrecision(2.5), 1);
  t.equal(stepPrecision(0.1 * 3), 1, 'float noise does not add digits');
  t.equal(stepPrecision(1 / 3), 6, 'capped at 6');
  t.equal(stepPrecision(2.5e-7), 8, 'a small step takes the decimals it needs');
  t.equal(stepPrecision(2.5e-305), 306, 'however small');
  t.end();
});

test('1386: without a step, axisTicks is the automatic ladder unchanged', t => {
  for (const [lo, hi] of [
    [-5, 5],
    [-1.94, 1.94],
    [0.001, 0.0013],
    [-1e6, 3e7],
  ] as [number, number][]) {
    t.deepEqual(axisTicks([lo, hi], null, 600, 8), niceTicks(lo, hi, 8), `[${lo}, ${hi}]`);
  }
  const fixed = axisTicks([-10, 10], 1, 400);
  t.equal(
    fixed.step,
    5,
    '400 px holds 7 lines: 21 of step 1 and 11 of step 2 do not fit; 5 of step 5 do'
  );
  t.end();
});

// ---- the style ----

test('1386: the style grid steps are checked; an expression is folded by the plot', t => {
  t.equal(DEFAULT_STYLE.light['grid-step-x'], null, 'automatic by default');
  t.equal(DEFAULT_STYLE.light['grid-step-y'], null);
  const ok = checkStyle({ 'grid-step-x': 'pi/2', 'grid-step-y': 1 });
  t.deepEqual(ok.problems, [], 'a number and an expression check');
  const bad = checkStyle({ 'grid-step-x': -1, 'grid-step-y': 0, 'grid-step-z': 1 });
  t.deepEqual(
    bad.problems.map(p => p.path.join('.')),
    ['grid-step-x', 'grid-step-y', 'grid-step-z'],
    'a step not above 0 and an unknown axis are problems'
  );
  const [problem] = parsePlotSpecParts({ style: { 'grid-step-x': -2 } }).problems;
  t.deepEqual(problem?.path, ['style', 'grid-step-x'], 'at its path under style');

  const evaluate = (src: string): number => {
    if (src === 'pi/2') return PI / 2;
    if (src === '-pi') return -PI;
    throw new Error(`\`k\` is not defined here`);
  };
  const folded = foldGridSteps({ 'grid-step-x': 'pi/2', 'grid-step-y': 'k' }, evaluate);
  t.equal(folded.style['grid-step-x'], PI / 2, 'folded');
  t.notOk('grid-step-y' in folded.style, 'the bad one is left out');
  const negative = foldGridSteps({ 'grid-step-x': '-pi' }, evaluate);
  t.notOk('grid-step-x' in negative.style, 'a negative fold is left out');
  t.deepEqual(
    [...folded.problems, ...negative.problems].map(p => p.path.join('.')),
    ['grid-step-y', 'grid-step-x'],
    'each a problem at its path'
  );
  const limited = foldGridSteps({ 'grid-step-x': '@width / 100' }, () => {
    throw new NotSupportedError('view-host-value', '`@width`');
  });
  t.equal(limited.problems[0]?.limit, 'view-host-value', 'a limit says which (2078)');
  t.notOk('limit' in folded.problems[0], 'an error has none');
  const resolved = parseStyle(resolveStyle('light', folded.style), 'light');
  t.deepEqual(resolved.grid.step, { x: PI / 2, y: null }, 'the resolved steps');
  t.end();
});

// ---- the plot ----

interface Internals {
  axesBackground: AxesBackgroundLayer;
  axesForeground: AxesForegroundLayer;
  view: View;
}

function stubPlot(spans: string[]): Plot & Internals {
  const text = {
    measureText: (s: string, size: number) => ({ width: 0.5 * size * s.length }),
    createSpan: (o: TextSpanOptions) => {
      spans.push(o.text);
      const noop = () => {};
      return {
        destroy: () => spans.splice(spans.indexOf(o.text), 1),
        setColor: noop,
        setStrokeColor: noop,
        setStrokeWidth: noop,
        setFontSize: noop,
      };
    },
    draw: () => {},
  };
  return makePlot<Internals>({
    text: text as unknown as TextRenderer,
    axes: true,
    view: {},
  });
}

/** What a render does before drawing: the axes take the view. */
function render(plot: Internals): void {
  plot.axesBackground.setView(plot.view);
  plot.axesForeground.setView(plot.view);
}

test('1386: a definition step of "pi/2" puts lines and labels at multiples of π/2', t => {
  const spans: string[] = [];
  const plot = stubPlot(spans);
  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-2, 2] },
    style: { 'grid-step-x': 'pi/2' },
    cells: [{ id: 'f', value: 'y = sin(x)' }] as Cell[],
  });
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  t.equal(plot.style['grid-step-x'], PI / 2, 'plot.style has the folded step');
  t.equal(plot.style['grid-step-y'], null);
  render(plot);
  const ticks = plot.axesBackground.inner.lastTicks;
  t.ok(
    close(
      ticks.x.ticks,
      [-3, -2, -1, 0, 1, 2, 3].map(k => (k * PI) / 2)
    ),
    'x ticks at multiples of π/2'
  );
  for (const label of ['-3π/2', '-π', '-π/2', 'π/2', 'π', '3π/2']) {
    t.ok(spans.includes(label), `label ${label}`);
  }
  t.deepEqual(ticks.y, niceTicks(-2, 2, 8), 'y keeps the automatic ladder');

  // Pan and zoom: the step holds; far out it thins by 1-2-5.
  plot.view.apply({ xRange: [-1.2, 9.9], yRange: [-2, 2] });
  render(plot);
  t.ok(
    plot.axesBackground.inner.lastTicks.x.ticks.every(
      v => Math.abs(v / (PI / 2) - Math.round(v / (PI / 2))) < 1e-9
    ),
    'panned: still multiples of π/2'
  );
  plot.view.apply({ xRange: [-500, 500], yRange: [-2, 2] });
  render(plot);
  const far = plot.axesBackground.inner.lastTicks.x;
  const factor = far.step / (PI / 2);
  t.ok(
    [1, 2, 5, 10, 20, 50, 100, 200, 500].some(f => Math.abs(f - factor) < 1e-9),
    `zoomed out: a 1-2-5 multiple of π/2 (×${factor.toFixed(3)})`
  );
  t.ok(far.ticks.length <= 16, `${far.ticks.length} lines in about 600 px`);
  t.end();
});

test('1386: a negative or non-constant step is a schema diagnostic; the axis stays automatic', t => {
  const spans: string[] = [];
  const plot = stubPlot(spans);
  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-2, 2] },
    style: { 'grid-step-x': 'k', 'grid-step-y': '-pi' },
    cells: [{ id: 'f', value: 'y = sin(x)' }] as Cell[],
  });
  const schema = plot.diagnostics().filter(d => d.phase === 'schema');
  t.deepEqual(
    schema.map(d => d.path),
    [
      ['style', 'grid-step-x'],
      ['style', 'grid-step-y'],
    ],
    'one each, at its path'
  );
  t.match(schema[0].message, /`k` is not defined here: a grid step/, 'says why');
  t.ok(
    schema.every(d => d.severity === 'error'),
    'errors'
  );
  render(plot);
  t.deepEqual(plot.axesBackground.inner.lastTicks.x, niceTicks(-5, 5, 8), 'x: automatic');
  t.deepEqual(plot.axesBackground.inner.lastTicks.y, niceTicks(-2, 2, 8), 'y: automatic');

  plot.set({ style: { 'grid-step-x': -1 }, cells: [] });
  t.deepEqual(
    plot
      .diagnostics()
      .filter(d => d.phase === 'schema')
      .map(d => d.path),
    [['style', 'grid-step-x']],
    'a negative number too'
  );
  t.end();
});

test('2078: a step that reads a host value is the not-supported limit; a slider is an error', t => {
  const spans: string[] = [];
  const plot = stubPlot(spans);
  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-2, 2] },
    style: { 'grid-step-x': '@width / 100' },
    cells: [{ id: 'f', value: 'y = sin(x)' }] as Cell[],
  });
  const schema = plot.diagnostics().filter(d => d.phase === 'schema');
  t.deepEqual(
    schema.map(d => [d.path, d.code]),
    [[['style', 'grid-step-x'], 'not-supported']],
    "one diagnostic, at its path, with the limit's code"
  );
  t.match(schema[0]?.message ?? '', /`@width`/, 'names the host value');
  render(plot);
  t.deepEqual(plot.axesBackground.inner.lastTicks.x, niceTicks(-5, 5, 8), 'x: automatic');

  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-2, 2] },
    style: { 'grid-step-x': 'a' },
    cells: [{ id: 'a', value: 'a := 1', slider: { min: 0, max: 2 } }] as Cell[],
  });
  const slider = plot.diagnostics().filter(d => d.phase === 'schema');
  t.deepEqual(
    slider.map(d => [d.path, d.code]),
    [[['style', 'grid-step-x'], undefined]],
    'a slider is not in the plot-level scope: a plain error'
  );

  plot.set({ style: { 'grid-step-x': 'pi / 2' }, cells: [] });
  t.deepEqual(
    plot.diagnostics().filter(d => d.phase === 'schema'),
    [],
    'an expression of constants still folds'
  );
  t.end();
});

test('1386: a host step folds too; a bad one is warned about', t => {
  const spans: string[] = [];
  const plot = stubPlot(spans);
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => warned.push(m);
  plot.setStyle({ 'grid-step-y': '1/4' });
  plot.setStyle({ 'grid-step-x': 'nope', 'grid-step-y': '1/4' });
  console.warn = warn;
  t.equal(plot.style['grid-step-y'], 0.25, 'folded');
  t.equal(plot.style['grid-step-x'], null, 'the bad one is left out');
  t.equal(warned.length, 1, 'one warning');
  t.match(warned[0], /style\.grid-step-x/, 'at its path');
  t.end();
});

test('2572: a step whose tick index is past 2^53 ends', t => {
  // At 2e16 a double's neighbors are 4 apart: `k++` no longer moved, and
  // the loop filled its array until it threw.
  const r = stepTicks(2e16, 2e16 + 16, 1, 20);
  t.ok(r.ticks.length >= 1 && r.ticks.length <= 20, `${r.ticks.length} ticks`);
  t.ok(
    r.ticks.every((v, i) => i === 0 || v > r.ticks[i - 1]),
    'each one a double of its own, increasing'
  );
  t.ok(
    r.ticks.every(v => v >= 2e16 && v <= 2e16 + 16),
    'inside the range'
  );
  t.end();
});
