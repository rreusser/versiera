/**
 * Ticket 1387: axis labels. The layout (margins, rows, places, arrows) is
 * pure and checked here at every `text-scale`, so it is verified without a
 * GPU; the plot's part (when they draw, with what text, their
 * diagnostics) runs on the GPU-free stub plot of set-drawing.test.ts with
 * the real axes layers on its counting device.
 */

import './renderers.js';
import test from 'tape';
import { stubPlot } from './set-drawing.test.js';
import {
  LABEL_GAP,
  arrowAdvance,
  arrowFirst,
  arrowPath,
  axisArrow,
  axisLabelPlaces,
  axisLabelRows,
  axisLabelsShown,
  axisMargins,
  texOfLabel,
  type AxisTextMetrics,
} from '../src/render/axes/layout.js';
import {
  AxesBackgroundLayer,
  AxesForegroundLayer,
  defaultAxisLabel,
} from '../src/declarative/axes-layer.js';
import {
  PLOT_LABEL_SIZE,
  DEFAULT_STYLE,
  checkStyle,
  parseStyle,
  writesAxisLabels,
} from '../src/declarative/theme.js';
import type { PlotRect } from '../src/render/viewport.js';
import type { PlotServices } from '../src/render/layer.js';
import type { TexOutline, TexTypesetter } from '../src/render/tex-outline.js';

/** A box, CSS pixels. */
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The plot rect the margins leave in a canvas. */
function rectIn(width: number, height: number, metrics: AxisTextMetrics): PlotRect {
  const m = axisMargins(metrics);
  return {
    x: m.left,
    y: m.top,
    width: width - m.left - m.right,
    height: height - m.top - m.bottom,
  };
}

test('axis labels — arrows point the way values grow', t => {
  t.equal(axisArrow('x', [-1, 1]), 'right');
  t.equal(axisArrow('y', [-1, 1]), 'up');
  t.equal(axisArrow('x', [1, -1]), 'left', 'a reversed x range flips the arrow');
  t.equal(axisArrow('y', [1, -1]), 'down', 'a reversed y range flips the arrow');
  t.equal(arrowFirst('x', [0, 1]), false, '`x →`');
  t.equal(arrowFirst('y', [0, 1]), true, '`↑ y`');
  t.equal(arrowFirst('x', [1, 0]), true, '`← x`');
  const tipOf = (p: ReturnType<typeof arrowPath>) => [p.xs[1], p.ys[1]];
  const right = arrowPath('right', 10, 50, 13);
  t.deepEqual(tipOf(right), [10 + 0.8 * 13, 50], 'right: the tip is at the box’s right');
  t.ok(right.xs[0] < right.xs[1], 'drawn from the tail');
  t.deepEqual(tipOf(arrowPath('left', 10, 50, 13)), [10, 50], 'left: at its left');
  const up = arrowPath('up', 10, 50, 13);
  t.ok(up.ys[1] < up.ys[0], 'up: the tip is above the tail (screen y down)');
  t.ok(arrowPath('down', 10, 50, 13).ys[1] > 50, 'down: below');
  for (const d of ['right', 'left', 'up', 'down'] as const) {
    const p = arrowPath(d, 10, 50, 26);
    const box = arrowAdvance(d, 26) - 0.3 * 26;
    t.ok(
      p.xs.every(x => x >= 10 - 1e-9 && x <= 10 + box + 1e-9) &&
        p.ys.every(y => Math.abs(y - 50) <= 0.5 * 26),
      `${d}: inside its box and its row`
    );
  }
  t.end();
});

test('axis labels — `$…$` is TeX, anything else plain text', t => {
  t.equal(texOfLabel('$\\theta$'), '\\theta');
  t.equal(texOfLabel(' $t_0$ '), 't_0');
  t.equal(texOfLabel('time (s)'), undefined);
  t.equal(texOfLabel('$'), undefined, 'a lone dollar');
  t.equal(texOfLabel('$$'), undefined, 'empty TeX');
  t.equal(texOfLabel('cost in $ and $'), undefined, 'dollars inside plain text');
  // Ticket 2223: text and math mixed, as a reader writes a unit.
  t.equal(texOfLabel('$t$ (s)'), 't\\text{ (s)}', 'math then text');
  t.equal(texOfLabel('strain $h$ in $10^{-21}$'), '\\text{strain }h\\text{ in }10^{-21}');
  t.equal(texOfLabel('$x$ 50% & more'), 'x\\text{ 50\\% \\& more}', 'special characters escaped');
  t.end();
});

test('axis labels — shown when the definition names the axes, else hidden', t => {
  const shown = (visible: boolean, viewAxesWritten: boolean, styleWritten: boolean) =>
    axisLabelsShown({ visible, viewAxesWritten, styleWritten });
  t.equal(shown(true, false, false), false, 'neither written: hidden, no picture changes');
  t.equal(shown(true, true, false), true, '`view.axes` written');
  t.equal(shown(true, false, true), true, 'a style `axis-label-` key given');
  t.equal(shown(false, true, true), false, '`visible: false` hides them');
  t.equal(writesAxisLabels({ 'axis-label-visible': true }), true);
  t.equal(writesAxisLabels({ 'axis-label-x': 'a' }), true);
  t.equal(writesAxisLabels({ background: 'red' }), false);
  t.equal(writesAxisLabels(undefined), false);
  t.end();
});

test('axis labels — the style schema takes strings and a boolean', t => {
  const { style, problems } = checkStyle({
    'axis-label-x': 'time (s)',
    'axis-label-y': 3,
    'axis-label-visible': 'no',
    'axis-label-z': 'w',
  });
  t.deepEqual(style, { 'axis-label-x': 'time (s)' }, 'the valid part is kept');
  const at = (p: string) => problems.find(q => q.path.join('.') === p)?.message ?? '';
  t.match(at('axis-label-y'), /expected a string/);
  t.match(at('axis-label-visible'), /true or false/);
  t.match(at('axis-label-z'), /unknown style key/);
  t.deepEqual(parseStyle(DEFAULT_STYLE.dark, 'dark').axisLabels, { x: '', y: '', visible: true });
  t.end();
});

test('axis labels — margins grow by the labels’ rows only', t => {
  for (const labelsVisible of [true, false]) {
    const base = { labelSize: PLOT_LABEL_SIZE, labelsVisible, tickLength: 6 };
    const without = axisMargins(base);
    const withLabels = axisMargins({ ...base, axisLabels: true });
    t.equal(withLabels.left, without.left, 'left unchanged: the y label is above the frame');
    t.equal(withLabels.right, without.right, 'right unchanged');
    t.ok(withLabels.top > without.top, 'top grows for the y label');
    t.ok(withLabels.bottom > without.bottom, 'bottom grows for the x label');
    t.ok(
      withLabels.bottom - without.bottom <= Math.ceil(1.2 * PLOT_LABEL_SIZE + LABEL_GAP) + 1,
      'by about one label row'
    );
  }
  t.end();
});

test('axis labels — never overlap tick labels or leave the canvas, at any text-scale', t => {
  const W = 640;
  const H = 480;
  let checked = 0;
  for (const scale of [0.5, 0.75, 1, 1.5, 2, 3, 4]) {
    for (const tickLength of [0, 6, 20]) {
      for (const labelsVisible of [true, false]) {
        const size = PLOT_LABEL_SIZE * scale;
        const metrics = { labelSize: size, labelsVisible, tickLength, axisLabels: true };
        const rect = rectIn(W, H, metrics);
        const bottom = rect.y + rect.height;
        const gap = tickLength + LABEL_GAP;
        // Tick label boxes as axes-layer.ts draws them: x labels centered at
        // `bottom + gap + 0.6 size`, y labels right-aligned at the frame
        // less the gap and centered on their tick, the top one on the frame.
        const xTick: Box = {
          left: rect.x - 3 * size,
          right: rect.x + rect.width + 3 * size,
          top: bottom + gap,
          bottom: bottom + gap + 1.2 * size,
        };
        const yTick: Box = {
          left: rect.x - gap - 3.4 * size,
          right: rect.x - gap,
          top: rect.y - 0.6 * size,
          bottom: bottom + 0.6 * size,
        };
        for (const width of [size, 3 * size, 12 * size]) {
          const places = axisLabelPlaces(rect, metrics, { x: width, y: width });
          const box = (p: { left: number; middle: number }): Box => ({
            left: p.left,
            right: p.left + width,
            top: p.middle - 0.6 * size,
            bottom: p.middle + 0.6 * size,
          });
          const x = box(places.x);
          const y = box(places.y);
          const what = `scale ${scale}, ticks ${tickLength}, tick labels ${labelsVisible}, width ${width}`;
          if (labelsVisible) {
            t.notOk(overlaps(x, xTick), `x label clear of x tick labels (${what})`);
            t.notOk(overlaps(y, yTick), `y label clear of y tick labels (${what})`);
            t.notOk(overlaps(y, xTick) || overlaps(x, yTick), `no cross overlap (${what})`);
          }
          t.ok(x.top >= bottom + gap - 1e-9, `x label below the ticks (${what})`);
          t.ok(y.bottom <= rect.y - LABEL_GAP + 1e-9, `y label above the frame (${what})`);
          t.ok(x.bottom <= H + 1e-9 && y.top >= -1e-9, `inside the canvas (${what})`);
          t.ok(y.left >= 0, `y label not off the left edge (${what})`);
          t.ok(
            Math.abs(x.right - (rect.x + rect.width)) < 1e-9,
            `x label ends at the frame (${what})`
          );
          checked++;
        }
      }
    }
  }
  t.ok(checked > 100, `${checked} layouts`);
  t.end();
});

test('axis labels — the y label is flush with the tick-label column when it fits', t => {
  const metrics = { labelSize: 13, labelsVisible: true, tickLength: 6, axisLabels: true };
  const rect = rectIn(640, 480, metrics);
  const columnRight = rect.x - 6 - LABEL_GAP;
  const short = axisLabelPlaces(rect, metrics, { x: 20, y: 20 }).y;
  t.equal(short.left + 20, columnRight, 'a short label ends at the column’s right edge');
  const long = axisLabelPlaces(rect, metrics, { x: 20, y: 400 }).y;
  t.ok(
    long.left >= 0 && long.left < columnRight - 20,
    'a long one starts at the column and runs right'
  );
  const rows = axisLabelRows(metrics);
  t.ok(Math.abs(short.middle - (rect.y - rows.yCenter)) < 1e-9, 'in the row above the frame');
  t.end();
});

// ---- the plot ----

type Stub = ReturnType<typeof stubPlot> & {
  axesForeground: AxesForegroundLayer;
  services: PlotServices;
};

function axesPlot(tex?: TexTypesetter): Stub {
  const plot = stubPlot({ shaders: 0, pipelines: 0 }) as Stub;
  if (tex) plot.services.tex = tex;
  const background = new AxesBackgroundLayer(plot.services);
  const foreground = new AxesForegroundLayer(plot.services, background);
  Object.assign(plot, {
    axesBackground: background,
    axesForeground: foreground,
    themeSetting: 'light',
    hostStyle: {},
    definitionStyle: {},
    axisLabelDiagnostics: [],
  });
  plot.axesForeground.onAxisLabels = () => {
    (plot as unknown as { syncAxisLabels(): boolean }).syncAxisLabels();
    (plot as unknown as { publishDiagnostics(): void }).publishDiagnostics();
  };
  // As the constructor does: the style, the margins it sizes.
  (plot as unknown as { applyStyle(): void }).applyStyle();
  const view = (plot as unknown as { view: Parameters<AxesForegroundLayer['setView']>[0] }).view;
  background.setView(view);
  foreground.setView(view);
  return plot;
}

const drawn = (plot: Stub) =>
  plot.axesForeground.drawnAxisLabels.map(l => {
    const label = `${l.tex ? 'tex:' : ''}${l.text}`;
    const arrow = { right: '→', left: '←', up: '↑', down: '↓' }[l.arrow];
    return l.axis === 'y' ? `y:${arrow} ${label}` : `x:${label} ${arrow}`;
  });

test('axis labels — the plot: hidden by default, the view’s names when it names them', t => {
  const plot = axesPlot();
  plot.set({ cells: [{ value: 'y = cos(x)' }] });
  t.deepEqual(drawn(plot), [], 'no view.axes, no style: nothing drawn');

  plot.set({ view: { axes: ['t', 'u'] }, cells: [{ value: 'u = cos(t)' }] });
  t.deepEqual(drawn(plot), ['x:t →', 'y:↑ u'], 'the ticket’s first acceptance case');
  const [x, y] = plot.axesForeground.drawnAxisLabels;
  const rect = (plot as unknown as { view: { plotRect: PlotRect } }).view.plotRect;
  t.ok(x.middle > rect.y + rect.height, '`t` under the horizontal axis');
  t.ok(y.middle < rect.y && y.left < rect.x, '`u` above the vertical axis, at the tick labels');

  plot.set({
    view: { axes: ['t', 'u'] },
    cells: [{ value: 'u = cos(t)' }],
    style: { 'axis-label-x': 'time (s)' },
  });
  t.deepEqual(drawn(plot), ['x:time (s) →', 'y:↑ u'], 'style text replaces the x label');

  plot.set({
    cells: [{ value: 'y = cos(x)' }],
    style: { 'axis-label-visible': false },
  });
  t.deepEqual(drawn(plot), [], '`visible: false` hides both');

  plot.set({ cells: [{ value: 'y = cos(x)' }], style: { 'axis-label-visible': true } });
  t.deepEqual(
    drawn(plot),
    ['x:x →', 'y:↑ y'],
    'an `axis-label-` key present shows the default names'
  );
  t.deepEqual(
    plot.diagnostics().filter(d => String(d.path?.[1]).startsWith('axis-label-')),
    [],
    'and reports nothing'
  );
  t.end();
});

test('axis labels — the margins follow whether they draw', t => {
  const plot = axesPlot();
  const view = (plot as unknown as { view: { margins: { top: number; bottom: number } } }).view;
  plot.set({ cells: [{ value: 'y = cos(x)' }] });
  const before = { ...view.margins };
  plot.set({ view: { axes: ['x', 'y'] }, cells: [{ value: 'y = cos(x)' }] });
  t.ok(view.margins.top > before.top && view.margins.bottom > before.bottom, 'grow when shown');
  plot.set({ cells: [{ value: 'y = cos(x)' }] });
  t.deepEqual({ ...view.margins }, before, 'and shrink back when not');
  t.end();
});

test('axis labels — `$…$` without a typesetter: plain text and an info', t => {
  const plot = axesPlot();
  plot.set({ cells: [{ value: 'y = cos(x)' }], style: { 'axis-label-y': '$\\theta$' } });
  t.deepEqual(drawn(plot), ['x:x →', 'y:↑ \\theta'], 'the source, as plain text');
  const d = plot.diagnostics().filter(q => String(q.path?.[1]).startsWith('axis-label-'));
  t.equal(d.length, 1, 'one diagnostic');
  t.equal(d[0]?.severity, 'info');
  t.deepEqual(d[0]?.path, ['style', 'axis-label-y']);
  t.match(d[0]?.message ?? '', /createTexTypesetter/, 'naming how to typeset it');
  t.end();
});

test('axis labels — `$…$` with a typesetter is typeset, beside a plain arrow', async t => {
  const calls: string[] = [];
  const typesetter: TexTypesetter = {
    typeset(src) {
      calls.push(src);
      if (src.includes('\\bad')) return Promise.resolve({ error: 'Undefined control sequence' });
      const o: TexOutline = { parts: [], width: 1, ascent: 0.7, descent: 0.2 };
      return Promise.resolve(o);
    },
  };
  const plot = axesPlot(typesetter);
  plot.set({ cells: [{ value: 'y = cos(x)' }], style: { 'axis-label-y': '$\\theta$' } });
  t.equal(plot.axesForeground.busy(), true, 'busy while typesetting');
  await new Promise(resolve => setTimeout(resolve, 0));
  t.equal(plot.axesForeground.busy(), false);
  t.deepEqual(calls, ['x', '\\theta'], 'the source without dollars, and the default name');
  t.deepEqual(drawn(plot), ['x:tex:x →', 'y:↑ tex:\\theta'], 'drawn from its outline');
  t.deepEqual(
    plot.diagnostics().filter(q => String(q.path?.[1]).startsWith('axis-label-')),
    [],
    'no diagnostic with a typesetter'
  );

  plot.set({ cells: [{ value: 'y = cos(x)' }], style: { 'axis-label-x': '$\\bad$' } });
  await new Promise(resolve => setTimeout(resolve, 0));
  t.deepEqual(drawn(plot), ['x:\\bad →', 'y:↑ tex:y'], 'a failed one is plain text');
  const d = plot.diagnostics().filter(q => String(q.path?.[1]).startsWith('axis-label-'));
  t.equal(d[0]?.severity, 'warning', 'and a warning');
  t.deepEqual(d[0]?.path, ['style', 'axis-label-x']);
  t.end();
});

test('axis labels — a default name is math with a typesetter (ticket 1414)', async t => {
  t.equal(defaultAxisLabel('t', true), '$t$', 'one letter: italic in math');
  t.equal(defaultAxisLabel('theta', true), '$\\theta$', 'Greek');
  t.equal(defaultAxisLabel('x1', true), '$x_{1}$', 'a digit suffix is a subscript');
  t.equal(
    defaultAxisLabel('rate', true),
    '$\\mathtt{rate}$',
    'longer names as the LaTeX target prints them'
  );
  t.equal(defaultAxisLabel('theta', false), 'theta', 'without a typesetter, the name');

  const calls: string[] = [];
  const typesetter: TexTypesetter = {
    typeset(src) {
      calls.push(src);
      return Promise.resolve({ parts: [], width: 0.6, ascent: 0.7, descent: 0.1 });
    },
  };
  const plot = axesPlot(typesetter);
  plot.set({ view: { axes: ['t', 'theta'] }, cells: [{ value: 'theta = cos(t)' }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  t.deepEqual(calls, ['t', '\\theta'], 'the view’s names, typeset');
  t.deepEqual(drawn(plot), ['x:tex:t →', 'y:↑ tex:\\theta'], 'drawn from their outlines');
  t.deepEqual(
    plot.diagnostics().filter(q => String(q.path?.[1]).startsWith('axis-label-')),
    [],
    'and reports nothing'
  );

  const plain = axesPlot();
  plain.set({ view: { axes: ['t', 'theta'] }, cells: [{ value: 'theta = cos(t)' }] });
  t.deepEqual(drawn(plain), ['x:t →', 'y:↑ theta'], 'without a typesetter: the names as text');
  t.deepEqual(
    plain.diagnostics().filter(q => String(q.path?.[1]).startsWith('axis-label-')),
    [],
    'and no diagnostic: the definition wrote no TeX'
  );
  t.end();
});
