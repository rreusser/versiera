/**
 * Ticket 0334: a scalar field's color legend. The bar is six more
 * vertices of the field's module, drawn by its legend pipeline (ticket
 * 2443); its end labels are text spans written
 * from an asynchronous readback of the GPU-fitted range. These tests run
 * the layer through `Plot.set` on a device whose `mapAsync` the test
 * resolves by hand, with a text renderer that records its spans.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Layer } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import {
  formatLegendValue,
  legendLabels,
  type LegendLines,
} from '../src/plot-types/scalar-field.js';
import { adaptiveTickF32 } from '../src/render/webgpu/scalar-field.js';
import { parseStyle, resolveStyle } from '../src/declarative/theme.js';
import { makePlot } from './make-plot.js';

interface Rig {
  shaders: number;
  pipelines: number;
  /** `mapAsync` calls not yet resolved: resolve with a fitted range. */
  maps: ((fit: [number, number]) => void)[];
  mapCalls: number;
  /** Vertex counts of every `draw`. */
  draws: number[];
  spans: FakeSpan[];
}

interface FakeSpan {
  text: string;
  position: [number, number];
  'scalar-field-color': number[];
  destroyed: boolean;
}

function rigDevice(rig: Rig): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : proxy),
    apply: () => proxy,
  });
  const device: Record<string, unknown> = {
    createShaderModule: () => {
      rig.shaders++;
      return { getCompilationInfo: async () => ({ messages: [] }) };
    },
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    createRenderPipeline: () => {
      rig.pipelines++;
      return proxy;
    },
    createComputePipeline: () => {
      rig.pipelines++;
      return proxy;
    },
    createBuffer: (desc: { label?: string }) => {
      let data = new Float32Array(4);
      return {
        label: desc.label,
        destroy: () => {},
        mapAsync: () => {
          rig.mapCalls++;
          return new Promise<void>(resolve => {
            rig.maps.push(fit => {
              data = new Float32Array([fit[0], fit[1], 1024, 0]);
              resolve();
            });
          });
        },
        getMappedRange: () => data.buffer,
        unmap: () => {},
      };
    },
    // writeTexture: the table of the color maps (ticket 2061).
    queue: { writeBuffer: () => {}, writeTexture: () => {}, submit: () => {} },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

function fakeText(rig: Rig): unknown {
  return {
    measureText: (s: string) => ({ width: 6 * s.length, ascent: 8, descent: 2 }),
    createSpan: (o: {
      text: string;
      position: [number, number];
      'scalar-field-color': number[];
    }) => {
      const span: FakeSpan = {
        text: o.text,
        position: o.position,
        'scalar-field-color': o.color,
        destroyed: false,
      };
      rig.spans.push(span);
      return {
        setText: (s: string) => (span.text = s),
        setPosition: (p: [number, number]) => (span.position = p),
        setColor: (c: number[]) => (span.color = c),
        setFontSize: () => {},
        destroy: () => (span.destroyed = true),
      };
    },
    draw: () => {},
  };
}

function rigPlot(rig: Rig): Plot & { dataLayers: Map<string, Layer> } {
  const plot: Plot & { dataLayers: Map<string, Layer> } = makePlot<{
    dataLayers: Map<string, Layer>;
  }>({ device: rigDevice(rig), text: fakeText(rig) });
  return plot;
}

const newRig = (): Rig => ({
  shaders: 0,
  pipelines: 0,
  maps: [],
  mapCalls: 0,
  draws: [],
  spans: [],
});

/** Draw every data layer into a pass that records vertex counts. */
function draw(plot: Plot & { dataLayers: Map<string, Layer> }, rig: Rig): void {
  rig.draws = [];
  const pass = new Proxy({} as Record<string, unknown>, {
    get: (_t, key) => (key === 'draw' ? (n: number) => rig.draws.push(n) : () => {}),
  }) as unknown as GPURenderPassEncoder;
  const frame = { canvasPxWidth: 640, canvasPxHeight: 480, cssWidth: 640, cssHeight: 480, dpr: 1 };
  // As a frame does: the view first, whose call runs a due range fit (ticket 2726).
  const view = (plot as unknown as { view: View }).view;
  for (const layer of plot.dataLayers.values()) {
    layer.setView?.(view);
    layer.draw(pass, frame);
  }
}

const live = (rig: Rig) => rig.spans.filter(s => !s.destroyed);
const texts = (rig: Rig) => live(rig).map(s => s.text);
const settle = () => new Promise(r => setTimeout(r, 0));

const field = (display?: object, id = 'f', value = 'sin(k * x) * cos(y)'): Cell =>
  ({ id, value, ...(display ? { display } : {}) }) as Cell;
const slider: Cell = { id: 'k', value: 'k := 1.5', slider: { min: 0, max: 4 } } as Cell;

// Ticket 2070: `activeRange`, the JS twin of the renderer's own range
// (fixed ends, a diverging map's centering), went with its map road. A
// bar color's range is its call's: scalar-field-color.test.ts tests
// `normalize`'s written and fitted ends and `centered`'s range, and the
// labels below read it.

test('legend: end values print with three significant digits', t => {
  t.equal(formatLegendValue(1.23456), '1.23');
  t.equal(formatLegendValue(-0.5), '-0.5');
  t.equal(formatLegendValue(0), '0');
  t.equal(formatLegendValue(1234.5), '1230');
  t.equal(formatLegendValue(250000), '2.5e5');
  t.equal(formatLegendValue(0.000123), '1.23e-4');
  t.equal(formatLegendValue(NaN), '');
  t.end();
});

test('legend: labels come from the read-back range, a frame late', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({ cells: [field(), slider] });
  await settle();
  draw(plot, rig);
  t.deepEqual(
    rig.draws,
    [3, 6],
    'the field, then the legend quad by its own pipeline (ticket 2443)'
  );
  t.deepEqual(texts(rig), [''], 'no labels before the range is back (an empty title)');
  t.equal(rig.maps.length, 1, 'one readback in flight');
  rig.maps.shift()?.([-0.75, 1.25]);
  await settle();
  t.deepEqual(
    texts(rig),
    ['', '-0.5', '0', '0.5', '1'],
    'nice values on the adaptive lines, thinned to every fifth; untitled when alone'
  );
  const [, low, , , high] = live(rig);
  t.ok(high.position[1] < low.position[1], 'higher values sit higher');
  t.ok(high.position[0] > 320, 'in the right half of the plot');
  t.end();
});

test('legend: a slider drag coalesces readbacks and builds nothing', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({ cells: [field(), slider] });
  await settle();
  draw(plot, rig);
  while (rig.maps.length > 0) {
    rig.maps.shift()?.([-1, 1]);
    await settle();
  }
  const before = { s: rig.shaders, p: rig.pipelines, m: rig.mapCalls };
  // Each step refits with its frame (ticket 2726).
  for (let n = 1; n <= 30; n++) {
    plot.setValue('k', (4 * n) / 30);
    draw(plot, rig);
  }
  t.equal(rig.shaders, before.s, '30 steps build no shader module');
  t.equal(rig.pipelines, before.p, 'and no pipeline');
  t.equal(rig.mapCalls - before.m, 1, 'one map in flight for the whole drag');
  rig.maps.shift()?.([-2, 2]);
  await settle();
  t.equal(rig.maps.length, 1, 'the stale range is read once more when the map lands');
  rig.maps.shift()?.([-3, 3]);
  await settle();
  t.equal(rig.maps.length, 0, 'then it is idle');
  t.deepEqual(texts(rig), ['', '-3', '-2', '-1', '0', '1', '2', '3'], 'labels show the last fit');
  t.end();
});

test('legend: display.legend false hides it; written ends need no readback', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({ cells: [field({ 'scalar-field-legend': false }), slider] });
  await settle();
  draw(plot, rig);
  t.deepEqual(rig.draws, [3], 'the field alone');
  t.deepEqual(texts(rig), [], 'no spans');
  t.equal(rig.mapCalls, 0, 'no readback');

  const rig2 = newRig();
  const plot2 = rigPlot(rig2);
  plot2.set({
    cells: [
      field({ 'scalar-field-color': "colormap(normalize(@value, -2, 2), 'viridis')" }),
      slider,
    ],
  });
  t.deepEqual(
    texts(rig2),
    // 13 px labels (ticket 0451) need 21 px apart: the 1 step, not 0.5.
    ['', '-2', '-1', '0', '1', '2'],
    'written ends label at once, at the 1 step'
  );
  t.equal(rig2.mapCalls, 0, 'and read nothing back');
  t.end();
});

test('legend: several fields stand side by side, titled with their ids', t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [
      field({ 'scalar-field-color': "colormap(normalize(@value, 0, 1), 'viridis')" }, 'a', 'x * y'),
      field(
        {
          'scalar-field-color': "colormap(normalize(@value, -1, 1), 'viridis')",
          type: 'scalar-field',
        },
        'b',
        'x - y'
      ),
    ],
  });
  const titles = live(rig).filter(s => s.text === 'a' || s.text === 'b');
  t.equal(titles.length, 2, 'each titled');
  const [a, b] = titles;
  t.ok(a.position[0] > b.position[0], 'the first at the right, the second to its left');
  plot.set({
    cells: [
      field({ 'scalar-field-color': "colormap(normalize(@value, 0, 1), 'viridis')" }, 'a', 'x * y'),
    ],
  });
  t.deepEqual(texts(rig), ['', '0', '0.2', '0.4', '0.6', '0.8', '1'], 'alone again: untitled');
  t.end();
});

test('legend: text follows the plot style', t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [
      field({ 'scalar-field-color': "colormap(normalize(@value, 0, 1), 'viridis')" }, 'f', 'x * y'),
    ],
  });
  const dark = parseStyle(resolveStyle('dark'), 'dark');
  plot.dataLayers.get('f')?.setStyle?.(dark);
  t.deepEqual(live(rig)[1].color, dark.labels.color, 'the dark theme label color');
  t.end();
});

test('legend labels: a fixed step, on its lines, nice, and apart (ticket 2272)', t => {
  const at = (r: [number, number], step: number, offset = 0, bar = 154, gap = 17.6) =>
    legendLabels(r, { adaptive: false, step, offset }, bar, gap).map(l => l.text);
  t.deepEqual(
    at([-1.94, 1.94], 0.5),
    ['-1.5', '-1', '-0.5', '0', '0.5', '1', '1.5'],
    '±1.94, step 0.5: every line'
  );
  t.deepEqual(at([-1.94, 1.94], 0.5, 0, 60), ['-1', '0', '1'], 'a short bar: every other, not one');
  t.deepEqual(at([0, 10], 0.1), ['0', '2', '4', '6', '8', '10'], 'a fine step: a round multiple');
  t.deepEqual(at([0, 3], 1, 0.5), ['0.5', '1.5', '2.5'], 'offset 0.5: the half-integers');
  t.deepEqual(at([1000, 1000.5], 0.1), ['1000', '1000.1', '1000.2', '1000.3', '1000.4', '1000.5']);
  t.deepEqual(
    at([0, 3e6], 5e5),
    ['0', '5e5', '1e6', '1.5e6', '2e6', '2.5e6', '3e6'],
    'large: exponent form'
  );
  t.deepEqual(at([1, 1], 1), [], 'an empty range: none');
  for (const [r, step, offset] of [
    [[-0.75, 1.25], 0.25, 0],
    [[0.013, 0.0171], 0.001, 0],
    [[-37, 412], 3, 1],
  ] as [[number, number], number, number][]) {
    const vs = legendLabels(r, { adaptive: false, step, offset }, 154, 17.6).map(l => l.value);
    t.ok(vs.length >= 2, `${r}: at least two labels`);
    t.ok(
      vs.every(v => Math.abs((v - offset) / step - Math.round((v - offset) / step)) < 1e-6),
      `${r}: every label on a line`
    );
    const px = ((vs[1] - vs[0]) / (r[1] - r[0])) * 154;
    t.ok(px >= 17.6, `${r}: labels ${px.toFixed(1)} px apart`);
  }
  t.deepEqual(
    legendLabels([0, 2], { adaptive: false, step: 0, levels: [1.5, 0.5, 9] }, 154, 17.6).map(
      l => l.text
    ),
    ['0.5', '1.5'],
    'step 0: the listed levels in range, labeled themselves'
  );
  t.deepEqual(
    legendLabels([-2.5, 2.5], { adaptive: false, step: 0 }, 154, 17.6).map(l => l.text),
    legendLabels([-2.5, 2.5], { adaptive: true, step: 1 }, 154, 17.6).map(l => l.text),
    'no lines at all: the bar labeled as the default lines would label it'
  );
  t.ok(legendLabels([-2.5, 2.5], { adaptive: false, step: 0 }, 154, 17.6).length >= 2, 'labels');
  t.end();
});

test('2583: labels take their digits from the step, so none repeats', t => {
  const text = (lo: number, hi: number, lines = { adaptive: true, step: 1 } as LegendLines) =>
    legendLabels([lo, hi], lines, 154, 17.6).map(l => l.text);
  t.deepEqual(
    text(1998200.4, 2001800.4),
    ['1.9985e6', '1.999e6', '1.9995e6', '2e6', '2.0005e6', '2.001e6', '2.0015e6'],
    'x^2 + y^2 in a view 1 wide at (1000, 1000)'
  );
  t.deepEqual(
    text(1000, 1001, { adaptive: false, step: 0, levels: [1000.2, 1000.4, 1000.6] }),
    ['1000.2', '1000.4', '1000.6'],
    'listed levels close together'
  );
  let legends = 0;
  let longest = '';
  const repeated: string[] = [];
  for (let c = -31; c <= 30; c++) {
    for (let w = -30; w <= 30; w++) {
      for (const m of [1, 2.2, 4.7]) {
        // The range is read back from the GPU, in f32.
        const at = c < -30 ? 0 : 10 ** c;
        const [lo, hi] = [Math.fround(at), Math.fround(at + m * 10 ** w)];
        for (const octaveSteps of [10, 4, 2]) {
          const labels = text(lo, hi, { adaptive: true, step: 1, octaveSteps });
          if (labels.length) legends++;
          if (new Set(labels).size !== labels.length) repeated.push(`[${lo}, ${hi}]: ${labels}`);
          for (const l of labels) if (l.length > longest.length) longest = l;
        }
      }
    }
  }
  t.ok(legends > 10000, `${legends} legends`);
  t.deepEqual(repeated.slice(0, 3), [], 'no label twice');
  t.ok(longest.length <= 17, `the longest, ${longest}, fits a plot 160 px wide`);
  t.end();
});

test('adaptive levels: the legend ticks the finest octave 3 px apart, labels on it (ticket 0509)', t => {
  // The shader's twin: a power of steps, the finest whose ticks are >= 3 px apart.
  t.equal(adaptiveTickF32(18, 154, 10), 1, '±9 on 154 px: 0.35 per 3 px, so ones');
  t.ok(Math.abs(adaptiveTickF32(0.2, 154, 10) - 0.01) < 1e-9, 'zoomed to 0.2: hundredths');
  t.equal(adaptiveTickF32(18, 154, 4), 1, 'steps 4: 0.35 per 3 px, so 4^0');
  t.equal(adaptiveTickF32(2, 154, 4), 0.0625, 'steps 4: 0.039 per 3 px, so 4^-2');
  for (const steps of [10, 4, 2]) {
    for (let i = 0; i < 200; i++) {
      const span = Math.fround(Math.pow(10, -4 + (8 * (i + 0.37)) / 200));
      const tick = adaptiveTickF32(span, 154, steps);
      const px = (tick / span) * 154;
      if (!(px >= 3 - 1e-4 && px < 3 * steps + 1e-4)) {
        t.fail(`steps ${steps}, span ${span}: ticks ${px} px apart`);
      }
    }
  }
  t.pass('the ticks are at least 3 px apart, and the next finer octave would not be');
  // Two zooms of one field: the labels sit on the ticks, which are the lines' octaves.
  for (const [r, steps, texts] of [
    [[-9.2, 9.4], 10, ['-5', '0', '5']],
    [[0.012, 0.215], 10, ['0.05', '0.1', '0.15', '0.2']],
    [[-1, 1], 4, ['-1', '-0.5', '0', '0.5', '1']],
  ] as [[number, number], number, string[]][]) {
    const tick = adaptiveTickF32(r[1] - r[0], 154, steps);
    const labels = legendLabels(r, { adaptive: true, step: 1, octaveSteps: steps }, 154, 17.6);
    t.deepEqual(
      labels.map(l => l.text),
      texts,
      `${r} (steps ${steps}): ${texts.join(', ')}`
    );
    t.ok(
      labels.every(l => Math.abs(l.value / tick - Math.round(l.value / tick)) < 1e-6),
      `${r}: every label on a tick (${tick})`
    );
  }
  t.deepEqual(
    legendLabels([0, 1], { adaptive: true, step: 1, octaveSteps: 4 }, 154, 17.6).map(l => l.text),
    ['0', '0.125', '0.25', '0.375', '0.5', '0.625', '0.75', '0.875', '1'],
    'steps 4: eighths, printed with every digit they need'
  );
  // Ticket 2272: step 3 and octave steps 2 tick 3 × 2^k, offset by the offset.
  t.deepEqual(
    legendLabels([0, 12], { adaptive: true, step: 3, octaveSteps: 2 }, 154, 17.6).map(l => l.text),
    ['0', '1.5', '3', '4.5', '6', '7.5', '9', '10.5', '12'],
    'step 3, octave steps 2: on the octave 3 / 2, its lines 19 px apart'
  );
  t.deepEqual(
    legendLabels([0, 1.6], { adaptive: true, step: 3, octaveSteps: 2 }, 154, 17.6).map(
      l => l.value
    ),
    [0, 0.1875, 0.375, 0.5625, 0.75, 0.9375, 1.125, 1.3125, 1.5],
    'zoomed in: the finer octave 3 / 16'
  );
  t.end();
});

test('1316: a bar color with written ends labels them at once, from −1 to 1', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [
      field(
        { 'scalar-field-color': "colormap(1 - normalize(@value, -1, 1), 'magma')" },
        'f',
        'sin(x) * cos(y)'
      ),
    ],
  });
  await settle();
  draw(plot, rig);
  t.deepEqual(rig.draws, [3, 6], 'the field and the legend');
  t.deepEqual(texts(rig), ['', '-1', '-0.5', '0', '0.5', '1'], 'labeled over −1 to 1');
  t.equal(rig.mapCalls, 0, 'and read nothing back');
  t.end();
});

test('1316: a fitted bar color labels the range its fit reads back', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [field({ 'scalar-field-color': "colormap(normalize(@value), 'viridis')" }), slider],
  });
  t.deepEqual(texts(rig), [''], 'no labels before the fit is back');
  await settle();
  draw(plot, rig);
  t.equal(rig.maps.length, 1, 'one readback');
  rig.maps.shift()?.([-0.75, 1.25]);
  await settle();
  t.deepEqual(texts(rig), ['', '-0.5', '0', '0.5', '1'], "the fit's range");
  t.end();
});

test('1316: centered about a slider: the labels follow the center', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [
      { id: 'c', value: 'c := 0', slider: { min: -1, max: 1 } } as Cell,
      field(
        { 'scalar-field-color': "colormap(centered(@value, c), 'coolwarm')" },
        'f',
        'sin(x) * cos(y)'
      ),
    ],
  });
  await settle();
  draw(plot, rig);
  rig.maps.shift()?.([1, 1]);
  await settle();
  t.deepEqual(texts(rig), ['', '-1', '-0.5', '0', '0.5', '1'], 'm = 1 about 0');
  plot.setValue('c', 1);
  draw(plot, rig);
  while (rig.maps.length > 0) {
    rig.maps.shift()?.([2, 2]);
    await settle();
  }
  t.deepEqual(texts(rig), ['', '-1', '0', '1', '2', '3'], 'm = 2 about 1');
  t.end();
});

test('1316: a color that reads x draws no legend; legend: false still hides a bar', async t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [field({ 'scalar-field-color': "colormap(x / 2 + 0.5, 'viridis')" }, 'f', 'x * y')],
  });
  await settle();
  draw(plot, rig);
  t.deepEqual(rig.draws, [3], 'the field alone');
  const rig2 = newRig();
  const plot2 = rigPlot(rig2);
  plot2.set({
    cells: [
      field(
        {
          'scalar-field-color': "colormap(normalize(@value, -1, 1), 'magma')",
          'scalar-field-legend': false,
        },
        'f',
        'x * y'
      ),
    ],
  });
  await settle();
  draw(plot2, rig2);
  t.deepEqual(rig2.draws, [3], 'legend: false');
  t.end();
});

test('1316: written ends that read a slider follow it, with nothing read back', t => {
  const rig = newRig();
  const plot = rigPlot(rig);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 2 } } as Cell,
      field(
        { 'scalar-field-color': "colormap(normalize(@value, -a, a), 'magma')" },
        'f',
        'sin(x) * cos(y)'
      ),
    ],
  });
  t.deepEqual(texts(rig), ['', '-1', '-0.5', '0', '0.5', '1'], 'over −1 to 1 at a = 1');
  plot.setValue('a', 2);
  t.deepEqual(texts(rig), ['', '-2', '-1', '0', '1', '2'], 'over −2 to 2 at a = 2');
  t.equal(rig.mapCalls, 0, 'nothing read back');
  t.end();
});

test('2572: a range at the ends of f32 gives no labels and returns', t => {
  // 3 × span overflows the tick step in f32; a subnormal span underflows
  // it to 0. Both made a loop bound infinite, and the page froze
  // (`x^y` over [0, 40] × [0, 30]).
  for (const [lo, hi] of [
    [0, 1.14e38],
    [0, 3e38],
    [0, 1.4e-45],
  ]) {
    t.deepEqual(legendLabels([lo, hi], { adaptive: true, step: 1 }, 150, 16), [], `[${lo}, ${hi}]`);
  }
  t.ok(
    legendLabels([0, 1.13e38], { adaptive: true, step: 1 }, 150, 16).length > 0,
    'just inside: labels'
  );
  t.ok(
    legendLabels([2 ** 60, 2 ** 60 + 4096], { adaptive: false, step: 256 }, 150, 16).length >= 0,
    'a fixed step past 2^53 returns'
  );
  t.end();
});
