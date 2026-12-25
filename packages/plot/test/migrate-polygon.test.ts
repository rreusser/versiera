/**
 * Format 2 → 3 (D68 L4, ticket 2784): a polygon starts filled, with its
 * outline in the theme's foreground, and one written before keeps its look.
 */
import './renderers.js';
import test from 'tape';
import { parseColor } from '../src/declarative/display.js';
import {
  THEME_NAMES,
  parseStyle,
  themeDisplayDefaults,
  themeStyle,
} from '../src/declarative/theme.js';
import { migrateDefinition } from '../src/declarative/version.js';
import type { PlotSpec } from '../src/main.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import { newLog, stubPlot } from './gpu-stub.js';

const TRIANGLE = 'polygon((0, 0), (4, 0), (0, 4))';

/** What each cell's shapes are painted with. */
function paints(spec: unknown, ids: string[]) {
  const plot = stubPlot(newLog());
  plot.set(spec as PlotSpec);
  return ids.map(id => {
    const layer = plot.dataLayers.get(id) as unknown as ShapesLayer;
    const { color, fill, fillOpacity, lineOpacity } = layer.shapes.state as unknown as Record<
      string,
      unknown
    >;
    return { color, fill, fillOpacity, lineOpacity };
  });
}

test('2784: a polygon starts solid in the cell color, its outline in the foreground', t => {
  for (const theme of THEME_NAMES) {
    for (const scheme of ['light', 'dark'] as const) {
      const style = themeStyle(theme, scheme);
      const d = themeDisplayDefaults(parseStyle(style, scheme), 'polygon', 1)!;
      t.deepEqual(
        [d['polygon-line-color'], d['polygon-fill-color']].map(c => parseColor(c as string)),
        [style.foreground, style['line-colors'][1]].map(c => parseColor(c)),
        `${theme}, ${scheme}`
      );
    }
  }
  const [p, c] = paints(
    {
      cells: [
        { id: 'p', value: TRIANGLE },
        { id: 'c', value: 'circle((0, 0), 1)' },
      ],
    },
    ['p', 'c']
  );
  t.deepEqual([p.fillOpacity, p.lineOpacity], [1, 1], 'both solid');
  t.equal(c.fillOpacity, 0, 'a circle starts with no fill');
  t.end();
});

test('2784: a polygon of format 2 keeps its look, however it is made', t => {
  const cells = [
    { id: 'plain', value: TRIANGLE },
    { value: 'T := polygon((0, 0), (1, 0), (0, 1))' },
    { value: 'box(s) := polygon((0, 0), (s, 0), (s, s), (0, s))' },
    { id: 'name', value: 'T' },
    { id: 'call', value: 'box(2)' },
    { id: 'filled', value: 'box(3)', display: { 'polygon-fill-opacity': 0.5 } },
    { id: 'lined', value: 'box(3)', display: { 'polygon-line-color': 'red' } },
  ];
  const ids = ['plain', 'name', 'call', 'filled', 'lined'];
  const out = migrateDefinition({ version: 2, cells });
  const spec = out.definition as { cells: unknown; display: unknown };
  t.deepEqual(spec.cells, cells, 'the cells are as they were');
  t.deepEqual(
    out.notes.map(n => [n.severity ?? 'info', n.path.join('.')]),
    [
      ['info', 'display.polygon-fill-opacity'],
      ['info', 'display.polygon-line-color'],
    ],
    'a note on each default written'
  );
  const got = paints({ version: 2, cells }, ids);
  t.deepEqual(
    got.map(p => p.fillOpacity),
    [0, 0, 0, 0.5, 0],
    'no fill but the one written'
  );
  for (const [k, p] of got.slice(0, 4).entries()) {
    t.deepEqual(p.color, p.fill, `${ids[k]}: the outline is in the cell's color`);
  }
  t.equal(new Set(got.slice(0, 4).map(p => String(p.color))).size, 4, 'one color each');
  t.deepEqual(got[4].color, [1, 0, 0, 1], 'and an outline color written stays');
  t.end();
});

test('2784: what the plot sets, and a plot with no polygon, are left alone', t => {
  const display = { 'polygon-fill-opacity': 0.3, 'polygon-line-color': 'red', 'line-width': 3 };
  const set = migrateDefinition({ version: 2, display, cells: [TRIANGLE] });
  t.deepEqual([set.definition, set.notes], [{ version: 3, display, cells: [TRIANGLE] }, []]);
  const none = migrateDefinition({ version: 2, cells: ['y = inpolygon(x, 0, 1, i)'] });
  t.deepEqual(
    [none.definition, none.notes],
    [{ version: 3, cells: ['y = inpolygon(x, 0, 1, i)'] }, []]
  );
  const folder = migrateDefinition({
    version: 2,
    cells: [{ folder: 'f', cells: [{ value: TRIANGLE }] }],
  });
  t.equal(folder.notes.length, 2, 'one in a folder is found');
  t.end();
});
