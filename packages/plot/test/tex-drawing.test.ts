/**
 * Ticket 0472: D35's `tex(s, p)` draws through the outline renderer,
 * fed by the host's typesetter. GPU-free, as text-drawing.test.ts: the
 * plot is on a device that counts shader
 * modules and pipelines, with a fake typesetter whose outlines are one
 * square per character and whose results arrive on a later microtask.
 */

import './renderers.js';
import test from 'tape';
import { stubPlot } from './set-drawing.test.js';
import {
  anchorShift,
  commandRange,
  outlineStyle,
  texSources,
  type TexLayer,
} from '../src/plot-types/tex.js';
import type { OutlineRenderer, OutlineStyle } from '../src/render/webgpu/outline-renderer.js';
import { readStyle } from '../src/plot-types/text.js';
import {
  PLOT_LABEL_SIZE,
  parseStyle,
  resolveStyle,
  themeDisplayDefaults,
} from '../src/declarative/theme.js';
import { DISPLAY_PROPERTIES } from '../src/declarative/display.js';
import type { TexOutline, TexTypesetError, TexTypesetter } from '../src/render/tex-outline.js';

interface Counts {
  shaders: number;
  pipelines: number;
}

/**
 * One unit square per character, 0.5 em apart; `\bad` is a TeX error and
 * `\colorbox` a warning, as `@versiera/tex` gives (ticket 0731).
 */
function fakeTypesetter(): TexTypesetter & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    typeset(src: string): Promise<TexOutline | TexTypesetError> {
      calls.push(src);
      if (src.includes('\\bad'))
        return Promise.resolve({ error: 'Undefined control sequence \\bad' });
      const parts = [...src].map((_, k) => {
        const x0 = k * 0.5;
        const x1 = x0 + 0.4;
        return {
          segments: new Float32Array([
            x0,
            0,
            x1,
            0,
            x1,
            0,
            x1,
            0.6,
            x1,
            0.6,
            x0,
            0.6,
            x0,
            0.6,
            x0,
            0,
          ]),
          bbox: [x0, 0, x1, 0.6] as const,
        };
      });
      const o: TexOutline = { parts, width: src.length * 0.5, ascent: 0.7, descent: 0.2 };
      if (src.includes('\\colorbox')) {
        o.warnings = [
          { command: '\\colorbox', message: "`\\colorbox{red}`'s background is not drawn" },
        ];
      }
      return Promise.resolve(o);
    },
  };
}

function texPlot(counts: Counts, tex = fakeTypesetter()): ReturnType<typeof stubPlot> {
  const plot = stubPlot(counts);
  (plot as unknown as { services: { tex: TexTypesetter } }).services.tex = tex;
  return plot;
}

/** Let the typesetter's promises and the layer's continuations run. */
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0));

test('0472: a tex cell typesets, draws, and is busy until its outline lands', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const tex = fakeTypesetter();
  const plot = texPlot(counts, tex);
  plot.set({ cells: [{ id: 'f', value: "tex('x^2', (2, 1))" }] });
  const layer = plot.dataLayers.get('f') as TexLayer;
  t.ok(layer, 'a tex layer');
  t.equal(layer.kind, 'tex');
  t.ok(layer.busy(), 'busy while typesetting');
  t.deepEqual(layer.drawn, [], 'nothing drawn before the outline arrives');
  await settle();
  t.notOk(layer.busy(), 'idle once it lands');
  t.deepEqual(layer.drawn, [{ tex: 'x^2', at: [2, 1] }], 'drawn at its position');
  t.deepEqual(tex.calls, ['x^2'], 'typeset once');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity !== 'info'),
    [],
    'no "not drawn yet" warning'
  );
  t.notOk(/not drawn/.test(plot.describe('f')?.reason ?? ''), 'describe: drawn');
  t.equal(counts.shaders, 1, 'one shader module');
  t.equal(counts.pipelines, 1, 'one pipeline');
  t.end();
});

test('0472: a slider moves a formula and changes its set with no shader, pipeline or typeset', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const tex = fakeTypesetter();
  const plot = texPlot(counts, tex);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'n', value: 'n := 3', slider: { min: 1, max: 9, step: 1 } },
      { id: 'f', value: "tex('\\alpha', (a, a^2))" },
      { id: 'set', value: "{ tex('k', (k, -a)) : k in 1..n..1 }" },
    ],
  });
  await settle();
  const f = plot.dataLayers.get('f') as TexLayer;
  const set = plot.dataLayers.get('set') as TexLayer;
  t.equal(set.drawn.length, 3, 'three formulas');
  t.deepEqual(tex.calls.sort(), ['\\alpha', 'k'], 'one typeset per string');
  const before = { ...counts };
  for (let k = 1; k <= 20; k++) plot.setValue('a', -2 + k * 0.2);
  plot.setValue('n', 7);
  t.deepEqual(counts, before, 'no shader module or pipeline built while dragging');
  t.equal(tex.calls.length, 2, 'nothing re-typeset');
  t.notOk(f.busy() || set.busy(), 'never busy: the outlines are kept');
  t.equal(plot.dataLayers.get('f'), f, 'the same layer');
  t.deepEqual(f.drawn[0].at, [2, 4], 'the formula follows a, synchronously');
  t.deepEqual(
    set.drawn.map(d => d.at),
    [1, 2, 3, 4, 5, 6, 7].map(k => [k, -2]),
    'n = 7 draws seven, each at (k, -a)'
  );
  t.end();
});

test('0472: a new string keeps the old outlines on screen until the new ones land', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = texPlot(counts);
  plot.set({ cells: [{ id: 'f', value: "tex('a', (0, 0))" }] });
  await settle();
  const layer = plot.dataLayers.get('f') as TexLayer;
  plot.set({ cells: [{ id: 'f', value: "tex('bb', (1, 0))" }] });
  t.equal(plot.dataLayers.get('f'), layer, 'the same layer');
  t.ok(layer.busy(), 'busy');
  t.deepEqual(layer.drawn, [{ tex: 'a', at: [0, 0] }], 'the old formula is still drawn');
  await settle();
  t.deepEqual(layer.drawn, [{ tex: 'bb', at: [1, 0] }], 'then the new one');
  t.deepEqual(counts, { shaders: 1, pipelines: 1 }, 'still one module and one pipeline');
  t.end();
});

test('0472: a TeX error is an error diagnostic with the typesetter message', async t => {
  const plot = texPlot({ shaders: 0, pipelines: 0 });
  plot.set({
    cells: [
      { id: 'bad', value: "tex('\\bad', (0, 0))" },
      { id: 'ok', value: "tex('y', (0, 1))" },
    ],
  });
  await settle();
  const errors = plot.diagnostics().filter(d => d.severity === 'error');
  t.equal(errors.length, 1, 'one error');
  t.equal(errors[0]?.cellId, 'bad');
  t.match(errors[0]?.message ?? '', /Undefined control sequence/, errors[0]?.message);
  t.notOk((plot.dataLayers.get('bad') as TexLayer).busy(), 'not busy for ever');
  t.equal((plot.dataLayers.get('ok') as TexLayer).drawn.length, 1, 'the other cell draws');
  plot.set({
    cells: [
      { id: 'bad', value: "tex('z', (0, 0))" },
      { id: 'ok', value: "tex('y', (0, 1))" },
    ],
  });
  await settle();
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'fixing the formula clears it'
  );
  t.end();
});

test('0731: a color TeX drops is a warning on the cell, pointing at the command', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const plot = texPlot(counts);
  const value = "tex('x + \\colorbox{red}{${a}}', (0, 0))";
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
      { id: 'c', value },
      { id: 'bad', value: "tex('\\bad', (0, 1))" },
    ],
  });
  await settle();
  const warnings = plot.diagnostics().filter(d => d.severity === 'warning');
  t.equal(warnings.length, 1, 'one warning');
  const w = warnings[0];
  t.equal(w?.cellId, 'c');
  t.equal(w?.phase, 'gpu');
  t.deepEqual(w?.path, ['cells', 1, 'value']);
  t.equal(w?.message, "TeX: `\\colorbox{red}`'s background is not drawn");
  t.deepEqual(w?.range && value.slice(...w.range), '\\colorbox', 'the range is the command');
  t.equal((plot.dataLayers.get('c') as TexLayer).drawn.length, 1, 'the label still draws');
  t.equal(
    plot.diagnostics().filter(d => d.severity === 'error').length,
    1,
    'an error elsewhere is still an error'
  );
  let published = 0;
  plot.on('diagnostics', () => published++);
  const before = { ...counts };
  plot.setValue('a', 2);
  await settle();
  t.equal(published, 0, 'a new formula with the same warning publishes nothing');
  t.deepEqual(counts, before, 'and the slider builds no shader module or pipeline');
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
      { id: 'c', value: "tex('x + \\fbox{${a}}', (0, 0))" },
    ],
  });
  await settle();
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'warning'),
    [],
    'dropping the color clears it'
  );
  t.end();
});

test('0731: commandRange finds a command, not a longer one it starts', t => {
  const v = "tex('\\colorbox{red}{x} + \\color{blue} y', p)";
  t.deepEqual(commandRange(v, '\\color'), [25, 31]);
  t.equal(v.slice(25, 31), '\\color');
  t.deepEqual(commandRange(v, '\\colorbox'), [5, 14]);
  t.equal(commandRange(v, '\\textcolor'), undefined);
  t.end();
});

test('2862: what `format` writes is TeX that shows its characters', t => {
  const source = (value: number, format: string) =>
    texSources(
      {
        cellId: 'c',
        drawing: 'tex',
        values: new Float64Array([0, 0, value, 0]),
        starts: [0, 4],
        count: 1,
        templates: [['x = ', '\\%']],
        texts: [[{ format }]],
      },
      4
    )[0];
  t.equal(source(0.256, '.0%'), 'x = 26\\%\\%', 'a percent sign, and the author’s own as written');
  t.equal(source(12345.6, '$,.2f'), 'x = \\$12{,}345.60\\%', 'a dollar sign and thousands');
  t.equal(source(1.5, '5.1f'), 'x = \\phantom{0}\\phantom{0}1.5\\%', 'padding as wide as digits');
  t.equal(source(-Infinity, '.2f'), 'x = -\\infty \\%', 'an infinity');
  t.end();
});

test('0615: a placeholder is typeset formatted; a slider builds nothing; digits re-format', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const tex = fakeTypesetter();
  const plot = texPlot(counts, tex);
  plot.set({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: -2, max: 2 } },
      { id: 'f', value: "tex('e^{-a^2} = ${exp(-a^2)}', (a, 1))" },
      { id: 'set', value: "{ tex('${k/3}', (k, 0)) : k in 1..2..1 }" },
      { id: 'inf', value: "tex('${1/0}', (0, 0))" },
    ],
  });
  await settle();
  const f = plot.dataLayers.get('f') as TexLayer;
  const set = plot.dataLayers.get('set') as TexLayer;
  const inf = plot.dataLayers.get('inf') as TexLayer;
  t.deepEqual(
    f.drawn.map(d => d.tex),
    ['e^{-a^2} = 0.7788'],
    'four significant digits'
  );
  t.deepEqual(
    set.drawn.map(d => d.tex),
    ['0.3333', '0.6667'],
    'each element its own value'
  );
  t.deepEqual(
    inf.drawn.map(d => d.tex),
    ['\\infty '],
    'an infinity is \\infty'
  );
  const before = { ...counts };
  plot.setValue('a', 1);
  t.deepEqual(
    f.drawn.map(d => d.tex),
    ['e^{-a^2} = 0.7788'],
    'the old formula stays'
  );
  await settle();
  t.deepEqual(
    f.drawn.map(d => d.tex),
    ['e^{-a^2} = 0.3679'],
    'then the new value'
  );
  t.deepEqual(f.drawn[0].at, [1, 1], 'at its new place');
  t.deepEqual(counts, before, 'no shader module or pipeline');
  plot.set({
    cells: [
      { id: 'a', value: 'a := 0.5', slider: { min: -2, max: 2 } },
      { id: 'f', value: "tex('e^{-a^2} = ${exp(-a^2)}', (a, 1))", display: { 'text-digits': 2 } },
      { id: 'set', value: "{ tex('${k/3}', (k, 0)) : k in 1..2..1 }" },
      { id: 'inf', value: "tex('${1/0}', (0, 0))" },
    ],
  });
  await settle();
  t.equal(plot.dataLayers.get('f'), f, 'the same layer');
  t.deepEqual(
    f.drawn.map(d => d.tex),
    ['e^{-a^2} = 0.37'],
    'digits: 2 re-formats'
  );
  t.deepEqual(counts, before, 'still nothing built');
  t.end();
});

test("0472: text's display properties; the anchor is a point of the formula's box", t => {
  const tex = DISPLAY_PROPERTIES.find(d => d.kind === 'tex');
  t.deepEqual(
    tex?.properties.map(p => p.name),
    [
      'text-color',
      'text-size',
      'text-anchor',
      'text-offset',
      'text-opacity',
      'text-digits',
      'text-halo-width',
      'text-halo-color',
      'omit',
      'visible',
      'readout',
    ],
    "text's properties, `digits` (ticket 0615), the halo (ticket 2031), omit, visible and readout"
  );
  t.equal(tex?.properties.find(p => p.name === 'text-size')?.default, PLOT_LABEL_SIZE);
  const box: TexOutline = { parts: [], width: 2, ascent: 0.8, descent: 0.2 };
  const shift = (anchor: string) => anchorShift(box, readStyle({ 'text-anchor': anchor }));
  t.deepEqual(shift('bottom-left'), [0, 0.2], 'bottom-left: the box sits above the position');
  t.deepEqual(shift('top-right'), [-2, -0.8], 'top-right');
  t.deepEqual(shift('center'), [-1, (0.2 - 0.8) / 2], 'center: the middle of the box');
  for (const theme of ['light', 'dark'] as const) {
    const style = parseStyle(resolveStyle(theme, { textScale: 1.5 }, {}), theme);
    t.deepEqual(
      themeDisplayDefaults(style, 'tex', 0),
      themeDisplayDefaults(style, 'text', 0),
      `${theme}: the label color and size, as text`
    );
  }
  t.end();
});

test('0472: a display change re-typesets nothing and builds nothing', async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const tex = fakeTypesetter();
  const plot = texPlot(counts, tex);
  plot.set({ cells: [{ id: 'f', value: "tex('x', (0, 0))" }] });
  await settle();
  const layer = plot.dataLayers.get('f') as TexLayer;
  plot.set({
    cells: [
      {
        id: 'f',
        value: "tex('x', (0, 0))",
        display: { 'text-anchor': 'top-left', 'text-size': 30, 'text-color': '#f00' },
      },
    ],
  });
  t.equal(plot.dataLayers.get('f'), layer, 'the same layer');
  t.equal(tex.calls.length, 1, 'not re-typeset');
  t.notOk(layer.busy(), 'not busy');
  t.deepEqual(counts, { shaders: 1, pipelines: 1 }, 'nothing built');
  t.end();
});

test('0472: omit and hidden leave a tex cell undrawn', t => {
  const plot = texPlot({ shaders: 0, pipelines: 0 });
  plot.set({
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'o', value: "tex('o', (0, 0))", display: { omit: 'a > 0' } },
      { id: 'h', value: "tex('h', (0, 0))", display: { visible: false } },
    ],
  });
  const internals = plot as unknown as {
    omitted(id: string): boolean;
    hiddenCells?: ReadonlySet<string>;
  };
  t.ok(internals.omitted('o'), 'omit of a slider: left out while it holds');
  plot.setValue('a', -1);
  t.notOk(internals.omitted('o'), 'and drawn again when it does not');
  t.ok(internals.hiddenCells?.has('h'), 'a hidden tex cell is not drawn');
  t.deepEqual(
    plot.diagnostics().filter(d => d.severity === 'error'),
    [],
    'omit is a declared property of tex'
  );
  t.end();
});

test("2031: haloWidth and haloColor are the outline renderer's halo; nothing built or re-typeset", async t => {
  const counts: Counts = { shaders: 0, pipelines: 0 };
  const tex = fakeTypesetter();
  const plot = texPlot(counts, tex);
  plot.set({ cells: [{ id: 'f', value: "tex('x', (0, 0))", display: { 'text-halo-width': 0 } }] });
  await settle();
  const layer = plot.dataLayers.get('f') as TexLayer;
  const renderer = () => (layer as unknown as { renderer: OutlineRenderer }).renderer;
  t.notOk(renderer().haloed, 'no halo at width 0 (the default is 3, ticket 2224)');
  plot.set({
    cells: [
      {
        id: 'f',
        value: "tex('x', (0, 0))",
        display: { 'text-halo-width': 4, 'text-halo-color': '#00ff00', 'text-opacity': 0.5 },
      },
    ],
  });
  t.equal(plot.dataLayers.get('f'), layer, 'the same layer');
  t.ok(renderer().haloed, 'a halo');
  t.deepEqual(
    (renderer() as unknown as { style: OutlineStyle }).style.halo,
    { color: [0, 1, 0, 0.5], width: 4 },
    'its color, faded with the opacity, and width'
  );
  t.deepEqual(
    outlineStyle(readStyle({ 'text-halo-width': -1 })).halo?.width,
    0,
    'a negative width is none'
  );
  t.equal(tex.calls.length, 1, 'not re-typeset');
  t.deepEqual(counts, { shaders: 1, pipelines: 1 }, 'nothing built');
  t.end();
});
