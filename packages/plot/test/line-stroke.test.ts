/**
 * Ticket 2379: `line-join`, `line-cap` and `line-miter-limit`. Their
 * pictures are the lines sheet's "Joins, caps, overlap" tile; here, what
 * they build, and what a definition may write.
 */

import './renderers.js';
import test from 'tape';
import { readStroke } from '../src/plot-types/line-stroke.js';
import { resolveDisplay } from '../src/declarative/display.js';
import { drawAll, newLog, stubPlot, type Internals } from './gpu-stub.js';
import type { Cell, Plot, PlotSpec } from '../src/main.js';
import type { SetLinesLayer } from '../src/plot-types/set-lines.js';
import type { LineRenderer } from '../src/render/webgpu/data-lines.js';

const DEFAULTS = { join: 'round', cap: 'round', miterLimit: 4 };

test('2379: a display gives its stroke, and the defaults are round', t => {
  t.deepEqual(readStroke({}), DEFAULTS, 'nothing written');
  t.deepEqual(
    readStroke({ 'line-join': 'miter', 'line-cap': 'butt', 'line-miter-limit': 2 }),
    { join: 'miter', cap: 'butt', miterLimit: 2 },
    'each read'
  );
  t.deepEqual(readStroke({ 'line-miter-limit': NaN }), DEFAULTS, 'undefined: the default limit');
  t.end();
});

test('2379: a join and a cap are one of their words; the limit is at least 1', t => {
  for (const [name, value] of [
    ['line-join', 'sharp'],
    ['line-join', 'k'],
    ['line-cap', 'if(a > 0, 1, 2)'],
    ['line-miter-limit', 0.5],
  ] as const) {
    const { problems } = resolveDisplay('explicit2D', undefined, { [name]: value });
    t.equal(problems.length, 1, `${name}: ${value} is a problem`);
  }
  t.end();
});

test('2379: a new join or cap builds the line again; a slider in the limit builds nothing', t => {
  for (const value of ['y = abs(x)', 'abs(x) + abs(y) = 1', 'line((0, 0), (1, 1), (2, 0))']) {
    const log = newLog();
    const plot = stubPlot(log);
    const set = (display: Record<string, unknown>) =>
      plot.set({
        cells: [
          { id: 'm', value: 'm := 4', slider: { min: 1, max: 20 } },
          {
            id: 'c',
            value,
            display,
          },
        ] as Cell[],
      });
    set({ 'line-miter-limit': 'm' });
    drawAll(plot, log);
    const round = log.pipelines;
    set({ 'line-join': 'miter', 'line-miter-limit': 'm' });
    drawAll(plot, log);
    const miter = log.pipelines;
    t.ok(miter > round, `${value}: a new join builds its pipeline`);
    plot.setValue('m', 9);
    drawAll(plot, log);
    t.equal(log.pipelines, miter, `${value}: the limit's slider builds none`);
    set({ 'line-join': 'miter', 'line-color': 'red', 'line-miter-limit': 'm' });
    drawAll(plot, log);
    t.equal(log.pipelines, miter, `${value}: nor does another property`);
    set({ 'line-join': 'miter', 'line-cap': 'butt', 'line-miter-limit': 'm' });
    drawAll(plot, log);
    t.ok(log.pipelines > miter, `${value}: a new cap does`);
  }
  t.end();
});

test('2782: a slider or a moved point in `line(…)` builds nothing; heads, dashes and halos are per line', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 4 } },
      { id: 'p', value: 'p := (3, 0)', editable: true },
      {
        id: 'c',
        value: 'line([(0, 0), (0, a), (1, a)], [p, (3, 1)])',
        display: {
          'line-head': 'both',
          'line-dash': 'dashed',
          'line-halo-width': 3,
        },
      },
    ],
  } as PlotSpec);
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  drawAll(plot, log);
  const layer = plot.dataLayers.get('c') as unknown as SetLinesLayer & {
    renderer: LineRenderer;
  };
  const tips = () => [...layer.lastHeads!.x1].map((x, i) => [x, layer.lastHeads!.y1[i]]);
  const near = (at: number[][], what: string) =>
    t.ok(
      at.every(([x, y]) => tips().some(q => Math.hypot(q[0] - x, q[1] - y) < 1e-6)),
      `${what} (${JSON.stringify(tips())})`
    );
  t.equal(tips().length, 4, 'a head at both ends of each line');
  near(
    [
      [0, 0],
      [1, 1],
      [3, 0],
      [3, 1],
    ],
    'at their own ends'
  );
  t.ok(layer.renderer.hasHalo(), 'a halo');
  const built = [log.shaders.length, log.pipelines];
  for (const v of [2, 0, 4]) {
    plot.setValue('a', v);
    drawAll(plot, log);
  }
  near([[1, 4]], 'a head follows the slider');
  plot.setValue('p', [2, -1]);
  drawAll(plot, log);
  near([[2, -1]], 'and the point');
  t.deepEqual([log.shaders.length, log.pipelines], built, 'no shader, no pipeline');
  t.end();
});

test('2782: a segment takes `line-cap` as a line does, and a new cap builds nothing', t => {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  const caps = () =>
    (plot.dataLayers.get('s') as unknown as { shapes: { state: { cap: string } } }).shapes.state
      .cap;
  const set = (display: Record<string, unknown>) =>
    plot.set({ cells: [{ id: 's', value: 'segment((0, 0), (1, 1))', display }] } as PlotSpec);
  set({});
  drawAll(plot, log);
  t.equal(caps(), 'round', 'round by default');
  const built = [log.shaders.length, log.pipelines];
  for (const cap of ['butt', 'square', 'round']) {
    set({ 'line-cap': cap });
    drawAll(plot, log);
    t.equal(caps(), cap, cap);
  }
  t.deepEqual([log.shaders.length, log.pipelines], built, 'a uniform');
  t.end();
});
