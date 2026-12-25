/**
 * Ticket 1412: the style's `grid-fade`. Each family of grid lines fades in over
 * one octave of on-screen spacing as zooming in opens it up, and out as
 * zooming out closes it up. The opacities are pure functions
 * (`render/axes/grid-fade.ts`); the axes draw each opacity with its own
 * line renderer and give the labels their line's opacity.
 */

import './renderers.js';
import test from 'tape';
import {
  FADE_START_PX,
  chainStep,
  fadeOpacity,
  fadedMinorLines,
  fadedTicks,
  groupByOpacity,
  minorFadeOpacity,
} from '../src/render/axes/grid-fade.js';
import { MIN_STEP_PX, niceTicks, tickLabel } from '../src/render/axes/ticks.js';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { AxesBackgroundLayer, AxesForegroundLayer } from '../src/declarative/axes-layer.js';
import type { Cell } from '../src/declarative/spec.js';
import { DEFAULT_STYLE, checkStyle, parseStyle, resolveStyle } from '../src/declarative/theme.js';
import type { TextRenderer, TextSpanOptions } from '../src/render/webgpu/text-renderer.js';
import { makePlot } from './make-plot.js';

const PI = Math.PI;
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

/** The opacity of the line at `v` in a faded tick set: 0 when it is not drawn. */
function opacityAt(t: { ticks: number[]; opacity: number[] }, v: number): number {
  const i = t.ticks.findIndex(x => near(x, v, 1e-9 * Math.max(1, Math.abs(v))));
  return i < 0 ? 0 : t.opacity[i];
}

/** Zoom scales (data units across 600 px), finely spaced in log, over `decades`. */
function zooms(from: number, decades: number, perOctave = 64): number[] {
  const out: number[] = [];
  const n = Math.round(decades * Math.log2(10) * perOctave);
  for (let i = 0; i <= n; i++) out.push(from * 2 ** (i / perOctave));
  return out;
}

// ---- the weighting ----

test('1412: a family fades from 0 to 1 over one octave of spacing', t => {
  t.equal(FADE_START_PX * 2, MIN_STEP_PX, 'opaque at the room a label needs (ticket 1386)');
  t.equal(fadeOpacity(FADE_START_PX), 0, '0 at the start');
  t.equal(fadeOpacity(FADE_START_PX * 0.5), 0, '0 below it');
  t.equal(fadeOpacity(FADE_START_PX * 2), 1, '1 one octave on');
  t.equal(fadeOpacity(FADE_START_PX * 7), 1, '1 above it');
  t.ok(near(fadeOpacity(FADE_START_PX * Math.SQRT2), 0.5), 'half way in log2 is 0.5');
  t.equal(fadeOpacity(Infinity), 1, 'the line at 0 (infinite spacing) is opaque');
  t.equal(fadeOpacity(NaN), 0, 'NaN draws nothing');
  let last = -1;
  for (let s = 10; s < 100; s += 0.25) {
    const o = fadeOpacity(s);
    t.ok(o >= last, `monotonic at ${s}`);
    last = o;
  }
  t.end();
});

test('1412: the chain is base × 1, 2, 10, 20, 100, … (nested)', t => {
  t.deepEqual(
    [-3, -2, -1, 0, 1, 2, 3, 4].map(i => chainStep(1, i)),
    [0.02, 0.1, 0.2, 1, 2, 10, 20, 100],
    'the automatic chain'
  );
  for (let i = -6; i < 6; i++) {
    const r = chainStep(1, i + 1) / chainStep(1, i);
    t.ok(near(r, 2) || near(r, 5), `level ${i} to ${i + 1}: ×${r.toFixed(3)}`);
    t.ok(near(r, Math.round(r)), 'each step is a whole multiple of the one before');
  }
  t.ok(near(chainStep(PI / 2, 2), 5 * PI), 'a fixed step: π/2, π, 5π, …');
  t.end();
});

test('1412: each line’s opacity is continuous through tier changes (automatic grid)', t => {
  // Lines on several families, followed through three decades of zoom.
  const lines = [0, 0.2, 0.4, 1, 2, 3, 6, 10, 20, 30, 100];
  let worst = 0;
  let where = '';
  let prev: number[] | null = null;
  let tiers = 0;
  let lastStep = NaN;
  for (const w of zooms(0.5, 3)) {
    const ft = fadedTicks([-w / 2, w / 2], null, 600);
    if (ft.step !== lastStep) tiers++;
    lastStep = ft.step;
    const now = lines.map(v => (Math.abs(v) <= w / 2 ? opacityAt(ft, v) : NaN));
    if (prev) {
      now.forEach((o, i) => {
        const d = Math.abs(o - prev![i]);
        if (d > worst) {
          worst = d;
          where = `line ${lines[i]} at width ${w.toFixed(4)}`;
        }
      });
    }
    prev = now;
  }
  t.ok(tiers >= 6, `${tiers} tiers crossed`);
  // 1/64 of an octave changes a fade by 1/64 of its range at most.
  t.ok(worst <= 1 / 64 + 1e-9, `largest step between frames ${worst.toFixed(4)} (${where})`);
  t.end();
});

test('1412: a family reaches 0 and 1 one octave of zoom apart', t => {
  // The 2s (not 10s): the line at 2 against the width of the view.
  const at = (w: number) => opacityAt(fadedTicks([-w / 2, w / 2], null, 600), 2);
  // The 2s are 2·600/w px apart: 0 at 28 px, 1 at 56 px.
  const wZero = (2 * 600) / FADE_START_PX;
  const wOne = wZero / 2;
  t.equal(at(wZero * 1.0001), 0, 'gone just past the start');
  t.ok(at(wZero * 0.999) > 0 && at(wZero * 0.999) < 0.01, 'faint just inside it');
  t.ok(at(wOne * 1.001) < 1 && at(wOne * 1.001) > 0.99, 'nearly opaque just before');
  t.equal(at(wOne), 1, 'opaque one octave on');
  t.ok(near(at(wZero / Math.SQRT2), 0.5, 1e-9), 'half way between, in log, is 0.5');
  t.end();
});

test('1412: a coarser line keeps its family’s opacity while the finer ones fade', t => {
  const ft = fadedTicks([-15, 15], null, 600); // 20 px per unit: the 2s at 40 px
  t.equal(ft.step, 2, 'the finest family drawn is the 2s');
  t.ok(opacityAt(ft, 2) > 0 && opacityAt(ft, 2) < 1, 'the 2s are fading');
  t.equal(opacityAt(ft, 10), 1, '10 is a 10: opaque');
  t.equal(opacityAt(ft, 0), 1, '0 is opaque');
  t.equal(opacityAt(ft, 1), 0, 'the 1s are not drawn (20 px apart)');
  t.ok(
    ft.ticks.every(v => near(v / 2, Math.round(v / 2))),
    'every line is a multiple of the finest step'
  );
  t.deepEqual(
    ft.ticks.map(v => tickLabel(ft, v)).slice(0, 4),
    ['-14', '-12', '-10', '-8'],
    'labels at the finest step'
  );
  t.end();
});

test('1412: a fixed step’s 1-2-5 thinning fades the same way', t => {
  const step = PI / 2;
  const at = (w: number, v: number) => opacityAt(fadedTicks([-w / 2, w / 2], step, 600), v);
  // Zoomed in: the step stays, opaque.
  const close = fadedTicks([-3.5, 3.5], step, 600);
  t.equal(close.step, step, 'zoomed in: the step itself');
  t.ok(
    close.opacity.every(o => o === 1),
    'all opaque'
  );
  t.deepEqual(
    close.ticks.map(v => tickLabel(close, v)),
    ['-π', '-π/2', '0', 'π/2', 'π'],
    'π labels'
  );
  t.equal(fadedTicks([-0.1, 0.1], step, 600).ticks.length, 1, 'never finer than the step');
  // Continuity of the lines at π/2, π, 5π through three decades of zoom.
  let worst = 0;
  let prev: number[] | null = null;
  for (const w of zooms(4, 3)) {
    const now = [step, PI, 5 * PI].map(v => (Math.abs(v) <= w / 2 ? at(w, v) : NaN));
    if (prev) {
      now.forEach((o, i) => {
        const d = Math.abs(o - prev![i]);
        if (d > worst) worst = d;
      });
    }
    prev = now;
  }
  t.ok(worst <= 1 / 64 + 1e-9, `largest step between frames ${worst.toFixed(4)}`);
  // π/2 fades out over the octave where its lines are 56 → 28 px apart.
  const wOne = (step * 600) / MIN_STEP_PX;
  t.equal(at(wOne, step), 1, 'π/2 opaque at 56 px');
  t.equal(at(wOne * 2.0001, step), 0, 'and gone past 28 px, an octave out');
  t.ok(at(wOne * 2.0001, PI) > 0.999, 'π still (all but) opaque there');
  const far = fadedTicks([-200, 200], step, 600);
  t.ok(
    far.ticks.every(v => {
      const f = v / step;
      return near(f, Math.round(f), 1e-6);
    }),
    'zoomed out: still multiples of the step'
  );
  t.ok(
    [1, 2, 10, 20, 100].some(f => near(far.step / step, f, 1e-9)),
    `zoomed out: the finest drawn is a chain multiple (×${(far.step / step).toFixed(3)})`
  );
  t.end();
});

test('1412: minor lines fade in below the major ones and out as those fade in', t => {
  t.equal(minorFadeOpacity(1e6, 5), 0, 'none under an opaque major line');
  t.equal(minorFadeOpacity(FADE_START_PX * 0.39, 5), 0, 'none below 2/5 of the start');
  t.equal(minorFadeOpacity(FADE_START_PX, 5), 1, 'opaque minor at the major start');
  t.ok(
    near(minorFadeOpacity(FADE_START_PX * Math.SQRT2, 5), 0.5),
    'half faded as it becomes major'
  );
  const m = fadedMinorLines([-5, 5], null, 600, 5); // 60 px per unit
  t.equal(m.step, 0.2, 'the 0.2s, 12 px apart');
  t.ok(
    m.values.every(v => !near(v, Math.round(v))),
    'not on the opaque major lines (the 1s)'
  );
  t.end();
});

test('1412: lines group by opacity, at most one fading family per axis', t => {
  const groups = groupByOpacity([1, 0.5, 0.25, 0.5, 0, 1], o => o);
  t.deepEqual(groups.opaque, [1, 1], 'opaque');
  t.deepEqual(
    groups.partial.map(p => [p.opacity, p.items.length]),
    [
      [0.5, 2],
      [0.25, 1],
    ],
    'one group per opacity; 0 dropped'
  );
  for (const w of zooms(0.5, 3, 16)) {
    const ft = fadedTicks([-w / 2, w / 2], null, 600);
    const partial = new Set(ft.opacity.filter(o => o < 1));
    if (partial.size > 1) {
      t.fail(`width ${w}: ${partial.size} fading families`);
      return t.end();
    }
    const minor = fadedMinorLines([-w / 2, w / 2], null, 600, 5);
    if (new Set(minor.opacity.filter(o => o < 1)).size > 2) {
      t.fail(`width ${w}: more than two fading minor families`);
      return t.end();
    }
  }
  t.pass('one fading major family and at most two minor ones at every zoom');
  t.end();
});

// ---- the style ----

test('1412: style grid-fade is a boolean, false in both themes', t => {
  t.equal(DEFAULT_STYLE.light['grid-fade'], false, 'light');
  t.equal(DEFAULT_STYLE.dark['grid-fade'], false, 'dark');
  const { style, problems } = checkStyle({ 'grid-fade': true });
  t.deepEqual(problems, [], 'true is fine');
  t.equal(parseStyle(resolveStyle('dark', style), 'dark').grid.fade, true, 'resolved');
  const bad = checkStyle({ 'grid-fade': 'yes' });
  t.deepEqual(
    bad.problems.map(p => p.path),
    [['grid-fade']],
    'a non-boolean is a problem at its path'
  );
  t.end();
});

// ---- the plot ----

interface Internals {
  axesBackground: AxesBackgroundLayer;
  axesForeground: AxesForegroundLayer;
  view: View;
}

interface Span {
  text: string;
  color: number[];
  /** Its left and right edges, CSS px. */
  edges: [number, number];
}

function stubPlot(spans: Span[], cssWidth = 640): Plot & Internals {
  const text = {
    measureText: (s: string, size: number) => ({ width: 0.5 * size * s.length }),
    createSpan: (o: TextSpanOptions) => {
      const width = 0.5 * (o.fontSize as number) * o.text.length;
      const left = o.position[0] - width * (o.align === 'right' ? 1 : 0.5);
      const span: Span = {
        text: o.text,
        color: [...(o.color as number[])],
        edges: [left, left + width],
      };
      spans.push(span);
      const noop = () => {};
      return {
        destroy: () => spans.splice(spans.indexOf(span), 1),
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
    cssWidth,
    view: {},
  });
}

function render(plot: Internals): void {
  plot.axesBackground.setView(plot.view);
  plot.axesForeground.setView(plot.view);
}

type Faded = { major: { size: number }; minor: { size: number }; ticks: { size: number } } | null;
const fadedOf = (plot: Internals) =>
  (plot.axesBackground.inner as unknown as { faded: Faded }).faded;

test('2582: on a narrow canvas a label fits or is absent, never cut', t => {
  const kept: number[] = [];
  let cut = 0;
  for (let width = 100; width <= 333; width += 1) {
    const spans: Span[] = [];
    const plot = stubPlot(spans, width);
    plot.set({
      view: { 'x-range': [1234567.8899, 1234567.8901], 'y-range': [1234567.8899, 1234567.8901] },
      cells: [] as Cell[],
    });
    render(plot);
    cut += spans.filter(s => s.edges[0] < -1e-9 || s.edges[1] > width + 1e-9).length;
    kept.push(spans.length);
  }
  t.equal(cut, 0, 'no label passes the edge of a canvas 100 to 333 px wide');
  t.ok(kept[kept.length - 1] > 1, 'and the widest has labels on it');
  t.end();
});

test('1412: with fade, labels take their line’s opacity; without, nothing changes', t => {
  const spans: Span[] = [];
  const plot = stubPlot(spans);
  plot.set({
    view: { 'x-range': [-5, 5], 'y-range': [-2, 2] },
    cells: [{ id: 'f', value: 'y = sin(x)' }] as Cell[],
  });
  render(plot);
  const { x, y } = plot.axesBackground.inner.lastTicks;
  t.deepEqual(x, niceTicks(-5, 5, 8), 'fade off: x is the ladder, unchanged');
  t.deepEqual(y, niceTicks(-2, 2, 8), 'fade off: y too');
  t.equal(fadedOf(plot), null, 'fade off: no extra renderer is built');
  t.ok(
    spans.every(s => s.color[3] === 1),
    'fade off: labels opaque'
  );

  plot.set({
    view: { 'x-range': [-15, 15], 'y-range': [-2, 2] },
    style: { 'grid-fade': true, 'grid-minor-visible': true },
    cells: [{ id: 'f', value: 'y = sin(x)' }] as Cell[],
  });
  render(plot);
  const faded = plot.axesBackground.inner.lastTicks.x;
  t.ok(faded.opacity && faded.opacity.some(o => o < 1), 'fade on: some x lines part-opaque');
  const span = (label: string) => spans.find(s => s.text === label);
  const two = faded.opacity![faded.ticks.findIndex(v => v === 2)];
  t.ok(two > 0 && two < 1, `the line at 2 is at ${two.toFixed(3)}`);
  t.ok(near(span('2')!.color[3], two), 'its label at the same opacity');
  t.equal(span('10')!.color[3], 1, 'the 10’s label is opaque');
  const sizes = () => {
    const f = fadedOf(plot)!;
    return [f.major.size, f.minor.size, f.ticks.size];
  };
  t.deepEqual(sizes(), [2, 4, 2], 'renderers built when fade is turned on');
  for (let w = 1; w < 2000; w *= 1.07) {
    plot.view.apply({ xRange: [-w, w], yRange: [-w / 3, w / 3] });
    render(plot);
  }
  t.deepEqual(sizes(), [2, 4, 2], 'and no more while zooming through many tiers');
  t.end();
});

test('2572: the faded and the minor grid end where a tick index is past 2^53', t => {
  // `for (k = k0; k <= k1; k++)` never ended once `k + 1 === k`: a view
  // 1e-15 of its distance from zero froze the page.
  for (const [lo, hi] of [
    [1e15, 1e15 + 1],
    [2e16, 2e16 + 16],
    [-1e15 - 1, -1e15],
  ]) {
    const f = fadedTicks([lo, hi], null, 540);
    t.ok(f.ticks.length <= 4000, `[${lo}, ${hi}]: ${f.ticks.length} faded ticks`);
    t.ok(
      f.ticks.every(v => v >= lo && v <= hi),
      'inside the range'
    );
  }
  const spans: { text: string; color: number[] }[] = [];
  const plot = stubPlot(spans);
  plot.set({
    view: { 'x-range': [2e16, 2e16 + 16], 'y-range': [1e15, 1e15 + 1] },
    style: { 'grid-minor-visible': true },
    cells: [] as Cell[],
  });
  render(plot);
  t.pass('the minor grid drew');
  t.end();
});
