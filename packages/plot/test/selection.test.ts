/**
 * Ticket 2314 (D59 P3): selection. `plot.select` and `selection()`, the
 * `select` event, the value `selected` in display expressions (a single
 * drawing reads its own hidden slider; a collection draws its selected
 * member apart), the `not-supported` warning for a collection property
 * that cannot be drawn per member, and which pointer events are a click.
 * Selecting builds no shader module and no pipeline. GPU-free, on the
 * stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Selection } from '../src/declarative/pick.js';
import { attachPointerSelect } from '../src/render/pointer-select.js';
import {
  splitAttributes,
  splitColors,
  type MemberSelection,
  type Split,
} from '../src/plot-types/selection.js';
import type { PointsLayer } from '../src/plot-types/points.js';
import type { LineAttributes } from '../src/render/webgpu/data-lines.js';
import { newLog, stubPlot } from './gpu-stub.js';

const SPEC = {
  display: { 'line-width': 'if(selected, 3, 1)' },
  cells: [
    { id: 'curve', value: 'y = sin(x)' },
    { id: 'other', value: 'y = cos(x)' },
    {
      id: 'dots',
      value: '[(0, 0), (1, 1), (2, 2)]',
      display: { 'point-size': 'if(selected, 12, 4)' },
    },
    { id: 'curves', value: '{ (cos(t), k * sin(t)) : k in 1..3, 0 <= t <= pi }' },
  ],
} as unknown as PlotSpec;

interface Internals {
  evaluator: { display(cellId: string): Record<string, number> };
  dataLayers: Map<string, { selection?: MemberSelection | null }>;
}

const problems = (plot: ReturnType<typeof stubPlot>) =>
  plot
    .diagnostics()
    .filter(d => d.severity !== 'info')
    .map(d => `${d.severity} ${d.code} ${d.cellId} ${d.path?.join('/')}`);

test('2314: select a single drawing; `selected` is true for it alone; nothing is built', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(SPEC);
  t.deepEqual(problems(plot), [], 'no problems');
  const internals = plot as unknown as Internals;
  const width = (id: string) => internals.evaluator.display(id)['line-width'];
  t.deepEqual([width('curve'), width('other')], [1, 1], 'nothing selected: both read false');
  t.equal(plot.selection(), null, 'selection() is null');

  const events: (Selection | null)[] = [];
  plot.on('select', s => events.push(s));
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('curve');
  t.deepEqual(plot.selection(), { cellId: 'curve', member: 0 }, 'selection() names it');
  t.deepEqual(events, [{ cellId: 'curve', member: 0 }], 'select fires with it');
  t.deepEqual([width('curve'), width('other')], [3, 1], 'the curve reads true, the other false');
  plot.select('curve');
  t.equal(events.length, 1, 'selecting it again fires nothing');
  plot.select('other');
  t.deepEqual([width('curve'), width('other')], [1, 3], 'another selection moves it');
  plot.select(null);
  t.deepEqual([width('curve'), width('other')], [1, 1], 'clearing it reads false everywhere');
  t.deepEqual(events.at(-1), null, 'and fires null');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'selecting builds no shader module and no pipeline'
  );
  t.throws(() => plot.select('nope'), /no cell "nope"/, 'an unknown id throws');
  t.throws(() => plot.select('curve', 1.5), /whole number/, 'so does a member that is not one');
  t.deepEqual(problems(plot), [], 'still no problems');
  plot.select('curve');
  plot.set({ ...SPEC, view: { 'x-range': [-2, 2], 'y-range': [-2, 2] } } as unknown as PlotSpec);
  t.deepEqual(
    plot.selection(),
    { cellId: 'curve', member: 0 },
    'it survives a set that keeps its cell'
  );
  t.deepEqual([width('curve'), width('other')], [3, 1], 'and is still drawn');
  const cells = (SPEC.cells as { id: string; value: string }[]).map(c =>
    c.id === 'other' ? { ...c, value: 'y = cos(2 * x)' } : c
  );
  plot.set({ ...SPEC, cells } as unknown as PlotSpec);
  t.deepEqual(
    [plot.selection()?.cellId, width('curve'), width('other')],
    ['curve', 3, 1],
    'and a set that plans again'
  );
  t.notOk(
    plot.snapshot().cells?.some(c => 'value' in c && String(c.value).includes('selected#')),
    'the snapshot holds no selection'
  );
  t.end();
});

test('2314: a collection draws its selected member apart', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set(SPEC);
  const internals = plot as unknown as Internals;
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('dots', 1);
  const dots = internals.dataLayers.get('dots')?.selection;
  t.deepEqual(
    dots,
    { member: 1, values: { 'point-size': [4, 12] } },
    'the points layer is told the member and the property values off and on'
  );
  t.equal(
    internals.evaluator.display('dots')['point-size'],
    4,
    'its uniform stays the value off: only the member is drawn on'
  );
  plot.select('curves', 2);
  t.deepEqual(
    internals.dataLayers.get('curves')?.selection,
    { member: 2, values: { 'line-width': [1, 3] } },
    'a family is told the same'
  );
  t.deepEqual(
    internals.dataLayers.get('dots')?.selection,
    { member: null, values: {} },
    'and the points have no member selected now'
  );
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module and no pipeline'
  );
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

const RED_IF = (name: string) => `interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(${name}, 1, 0))`;
const BLUE = [0, 0, 1, 1];
const RED = [1, 0, 0, 1];
/** RGBA `k` of a row of colors, rounded. */
const rgba = (c: ArrayLike<number> | null | undefined, k: number) =>
  Array.from({ length: 4 }, (_, j) => +(c?.[4 * k + j] ?? NaN).toFixed(3));

test('2430: a color that reads `selected` colors exactly the selected point; nothing is built', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      {
        id: 'dots',
        value: '[(0, 0), (1, 1), (2, 2)]',
        display: { 'point-color': RED_IF('selected') },
      },
      { id: 'one', value: '(3, 3)', display: { 'point-color': RED_IF('selected') } },
    ],
  } as unknown as PlotSpec);
  const dots = (plot as unknown as Internals).dataLayers.get('dots') as unknown as PointsLayer;
  t.equal(dots.perPoint.colors, null, 'nothing selected: one color, the uniform');
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('dots', 1);
  const c = dots.perPoint.colors;
  t.deepEqual([rgba(c, 0), rgba(c, 1), rgba(c, 2)], [BLUE, RED, BLUE], 'the selected point is red');
  plot.select('one');
  t.equal(dots.perPoint.colors, null, 'another selection: one color again');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module and no pipeline'
  );
  t.deepEqual(problems(plot), [], 'no problem: the set and the single point both take it');
  t.end();
});

test('2430: a plot-level color that reads `selected` is read on each cell', t => {
  const plot = stubPlot(newLog());
  plot.set({
    display: { 'point-color': RED_IF('selected'), 'line-color': RED_IF('selected') },
    cells: [
      { id: 'wave', value: 'y = sin(x)' },
      { id: 'dots', value: '[(0, 0), (1, 1), (2, 2)]' },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problem: not a color that must fold from constants');
  const dots = (plot as unknown as Internals).dataLayers.get('dots') as unknown as PointsLayer;
  plot.select('dots', 2);
  const c = dots.perPoint.colors;
  t.deepEqual([rgba(c, 0), rgba(c, 1), rgba(c, 2)], [BLUE, BLUE, RED], 'the third point is red');
  t.end();
});

/** Each `setData` a line layer's renderer is given: its attributes. */
function recordLines(layer: unknown): LineAttributes[] {
  const r = (layer as { renderer: { setData: (...a: unknown[]) => void } }).renderer;
  const calls: LineAttributes[] = [];
  const setData = r.setData.bind(r);
  r.setData = (...a: unknown[]) => {
    calls.push((a[3] ?? {}) as LineAttributes);
    setData(...a);
  };
  return calls;
}

test('2430: a width per sample and a color that read `selected` draw exactly the selected curve of a family', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      {
        id: 'family',
        value: '{ y = k * sin(x) : k in 0..2 }',
        display: {
          'line-width': 'if(selected, 3, 1) * (1 + x^2)',
          'line-color': RED_IF('selected'),
        },
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problem');
  const layer = (plot as unknown as Internals).dataLayers.get('family')!;
  const calls = recordLines(layer);
  const s = (layer as unknown as { lastSamples: { xs: Float64Array; members: Uint32Array } })
    .lastSamples;
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('family', 1);
  const last = calls.at(-1)!;
  let widths = true;
  let colors = true;
  for (let i = 0; i < s.xs.length; i++) {
    const on = s.members[i] === 1;
    const w = (on ? 3 : 1) * (1 + s.xs[i] ** 2);
    if (Math.abs(last.width![i] - w) > 1e-9 * w) widths = false;
    const c = rgba(last.color, i);
    if (c.join() !== (on ? RED : BLUE).join()) colors = false;
  }
  t.ok(widths, 'the width is 3 (1 + x²) on member 1, 1 + x² on the others');
  t.ok(colors, 'and the color red there, blue elsewhere');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module and no pipeline'
  );
  t.end();
});

test('2430: a set of circles and a set of labels draw their selected member apart', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    display: {
      'circle-line-width': 'if(selected, 4, 1)',
      'polygon-line-width': 'if(selected, 4, 1)',
      'text-size': 'if(selected, 20, 10)',
    },
    cells: [
      {
        id: 'rings',
        value: '{ circle((k, 0), 0.4) : k in 0..2 }',
        display: { 'circle-fill-color': RED_IF('selected'), 'circle-fill-opacity': 1 },
      },
      {
        id: 'polys',
        value: '{ polygon([(0, 0), (1, 0), (0, 1)]), polygon([(2, 0), (3, 0), (2, 1)]) }',
      },
      {
        id: 'labels',
        value: "{ text('a', (k, 1)) : k in 0..2 }",
        display: { 'text-color': RED_IF('selected') },
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problem');
  type PerInstance = { lineWidth: Float64Array | null; fillColor: Float32Array | null };
  const instances = (id: string) => {
    const r = (plot as unknown as Internals).dataLayers.get(id) as unknown as {
      shapes: { setPerInstance: (p: PerInstance) => void };
    };
    const calls: PerInstance[] = [];
    const set = r.shapes.setPerInstance.bind(r.shapes);
    r.shapes.setPerInstance = p => {
      calls.push(p);
      set(p);
    };
    return calls;
  };
  const rings = instances('rings');
  const polys = instances('polys');
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  plot.select('rings', 2);
  const ring = rings.at(-1)!;
  t.deepEqual([...ring.lineWidth!], [1, 1, 4], 'the third ring is 4 px');
  t.deepEqual(
    [0, 1, 2].map(k => rgba(ring.fillColor, k)),
    [BLUE, BLUE, RED],
    'and filled red'
  );
  plot.select('polys', 0);
  t.deepEqual([...polys.at(-1)!.lineWidth!], [4, 1], 'a set of two polygons: the first');
  t.equal(rings.at(-1)!.lineWidth, null, 'the rings have none selected now: one width');
  plot.select('labels', 1);
  // The spans' own sizes and colors (the stub has no font: no span is drawn).
  const labels = (plot as unknown as Internals).dataLayers.get('labels') as unknown as {
    perSpan: { sizes: Float64Array | null; colors: Float32Array | null };
  };
  t.deepEqual([...labels.perSpan.sizes!], [10, 20, 10], 'the second label is 20 px');
  t.deepEqual(
    [0, 1, 2].map(k => rgba(labels.perSpan.colors, k)),
    [BLUE, RED, BLUE],
    'and red'
  );
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'no shader module and no pipeline'
  );
  t.end();
});

test('2430: a property drawn as one value for the whole collection is still not-supported', t => {
  const plot = stubPlot(newLog());
  plot.set({
    cells: [
      {
        id: 'dots',
        value: '[(0, 0), (1, 1)]',
        display: { 'point-halo-width': 2, 'point-halo-color': RED_IF('selected') },
      },
      {
        id: 'one',
        value: '(3, 3)',
        display: { 'point-halo-width': 2, 'point-halo-color': RED_IF('selected') },
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(
    problems(plot),
    ['warning not-supported dots cells/0/display/point-halo-color'],
    'the collection warns at its property; a single point does not'
  );
  t.end();
});

test('2314: a cell that defines `selected` keeps it, and a removed cell clears the selection', t => {
  const plot = stubPlot(newLog());
  plot.set({
    cells: [
      { id: 's', value: 'selected := true' },
      { id: 'curve', value: 'y = x', display: { 'line-width': 'if(selected, 3, 1)' } },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(problems(plot), [], 'no warning or error');
  const internals = plot as unknown as Internals;
  plot.select('curve');
  t.equal(internals.evaluator.display('curve')['line-width'], 3, 'the definition is read');

  plot.set(SPEC);
  const events: (Selection | null)[] = [];
  plot.on('select', s => events.push(s));
  plot.select('other');
  plot.set({ cells: [{ id: 'curve', value: 'y = sin(x)' }] } as unknown as PlotSpec);
  t.equal(plot.selection(), null, 'removing the selected cell clears the selection');
  t.deepEqual(events, [{ cellId: 'other', member: 0 }, null], 'and fires null');
  t.end();
});

test('2430: splitAttributes and splitColors write the split elements apart', t => {
  const selection: MemberSelection = {
    member: 1,
    values: { 'point-size': [4, 12], 'point-opacity': [1, 1] },
    colors: {
      'point-color': [
        [0, 0, 1, 1],
        [1, 0, 0, 1],
      ],
    },
  };
  const members = [0, 1, 1, 2];
  const split: Split = { on: i => members[i] === 1, state: selection };
  const out = splitAttributes(undefined, 4, [split], ['point-size', 'point-opacity']);
  t.deepEqual(Object.keys(out ?? {}), ['point-size'], 'only what differs, that the layer takes');
  t.deepEqual([...(out?.['point-size'] ?? [])], [4, 12, 12, 4], 'on for member 1 only');
  const own = { 'point-size': new Float64Array([1, 2, 3, 4]) };
  t.equal(splitAttributes(own, 4, [null], ['point-size']), own, 'no split changes nothing');
  const perSample: Split = {
    ...split,
    attributes: { 'point-size': new Float64Array([9, 9, 9, 9]) },
  };
  t.deepEqual(
    [...splitAttributes(own, 4, [perSample], ['point-size'])!['point-size']],
    [1, 9, 9, 4],
    'a value per sample takes its samples read with the value on'
  );
  t.deepEqual([...own['point-size']], [1, 2, 3, 4], 'the given arrays are not written');
  const later: Split = { on: i => i === 3, state: { values: { 'point-size': [0, 7] } } };
  t.deepEqual(
    [...splitAttributes(undefined, 4, [split, later], ['point-size'])!['point-size']],
    [4, 12, 12, 7],
    'a later split writes its own elements over an earlier one'
  );
  const colors = splitColors(undefined, 'point-color', [0, 1, 0, 1], 4, [split], null, 'c');
  t.deepEqual(
    [0, 1, 2, 3].map(k => rgba(colors, k)),
    [BLUE, RED, RED, BLUE],
    'one color for the drawing: its on color on member 1, its off color elsewhere'
  );
  t.equal(
    splitColors(undefined, 'point-line-color', [0, 1, 0, 1], 4, [split], null, 'c'),
    undefined,
    'a color the split does not change: none per element'
  );
  t.end();
});

test('2314: a click is a press and release that stays within the slop', t => {
  type Handler = (e: Partial<PointerEvent>) => void;
  const handlers = new Map<string, Handler>();
  const canvas = {
    addEventListener: (type: string, h: Handler) => handlers.set(type, h),
    removeEventListener: (type: string) => handlers.delete(type),
    getBoundingClientRect: () => ({ left: 10, top: 20 }),
  } as unknown as HTMLCanvasElement;
  const log: string[] = [];
  const detach = attachPointerSelect(canvas, {
    click: (x, y, touch) => log.push(`click ${x},${y}${touch ? ' touch' : ''}`),
    move: () => log.push('move'),
    leave: () => log.push('leave'),
  });
  const fire = (type: string, e: Partial<PointerEvent>) =>
    handlers.get(type)?.({ pointerId: 1, button: 0, pointerType: 'mouse', ...e });
  fire('pointerdown', { clientX: 110, clientY: 120 });
  fire('pointerup', { clientX: 112, clientY: 121 });
  t.deepEqual(log.splice(0), ['click 102,101'], 'a click, at its release, in canvas pixels');
  fire('pointerdown', { clientX: 110, clientY: 120 });
  fire('pointermove', { clientX: 130, clientY: 120 });
  fire('pointerup', { clientX: 110, clientY: 120 });
  t.deepEqual(log.splice(0), ['move'], 'a drag that comes back is no click');
  fire('pointerdown', { clientX: 110, clientY: 120, pointerType: 'touch' });
  fire('pointerdown', { clientX: 150, clientY: 120, pointerId: 2, pointerType: 'touch' });
  fire('pointerup', { clientX: 150, clientY: 120, pointerId: 2 });
  fire('pointerup', { clientX: 110, clientY: 120 });
  t.deepEqual(log.splice(0), [], 'a pinch is no tap');
  fire('pointerdown', { clientX: 110, clientY: 120, pointerType: 'touch' });
  fire('pointerup', { clientX: 110, clientY: 120, pointerType: 'touch' });
  t.deepEqual(log.splice(0), ['click 100,100 touch'], 'a tap says so');
  fire('pointerdown', { clientX: 110, clientY: 120, button: 2 });
  fire('pointerup', { clientX: 110, clientY: 120 });
  t.deepEqual(log.splice(0), [], 'a right click is not one');
  fire('pointerleave', {});
  t.deepEqual(log.splice(0), ['leave'], 'leaving says so');
  detach();
  t.equal(handlers.size, 0, 'detaching removes every listener');
  t.end();
});

test('2316: the selected label of a set has its own halo color', t => {
  const plot = stubPlot(newLog());
  plot.set({
    display: { 'text-halo-color': 'if(selected, rgb(1, 0, 0), rgb(0, 0, 1))' },
    cells: [{ id: 'labels', value: "{ text('a', (k, 1)) : k in 0..2 }" }],
  } as unknown as PlotSpec);
  const layer = (plot as unknown as Internals).dataLayers.get('labels') as unknown as {
    perSpan: { haloColors: ArrayLike<number> | null };
  };
  const color = (k: number) =>
    Array.from({ length: 4 }, (_, i) => layer.perSpan.haloColors?.[4 * k + i]);
  plot.select('labels', 1);
  t.deepEqual(problems(plot), [], 'no limit is reported');
  t.deepEqual(
    [color(0), color(1), color(2)],
    [
      [0, 0, 1, 1],
      [1, 0, 0, 1],
      [0, 0, 1, 1],
    ]
  );
  t.end();
});

test('2654, 2669: a host’s selection halo goes round all of the selected drawing, over the definition’s', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const YELLOW = [1, 1, 0, 1];
  Object.assign(plot, { selectionHalo: { width: 4, color: YELLOW } });
  const halo = (stem: string) => ({
    [`${stem}-halo-width`]: 9,
    [`${stem}-halo-color`]: '#000000',
  });
  plot.set({
    cells: [
      { id: 'dots', value: '[(0, 0), (1, 1), (2, 2)]', display: halo('point') },
      { id: 'dot', value: '(3, 3)', display: { ...halo('point'), 'point-opacity': 0.1 } },
      { id: 'curve', value: 'y = sin(x)', display: halo('line') },
      { id: 'curves', value: '{ (cos(t), k * sin(t)) : k in 1..3, 0 <= t <= pi }' },
      { id: 'implicit', value: 'x^2 + y^2 = 1', display: halo('line') },
      { id: 'circles', value: '[circle((0, 0), 1), circle((1, 0), 1)]' },
      { id: 'segment', value: 'segment((0, 0), (1, 1))', display: halo('line') },
      {
        id: 'region',
        value: '{ (u, v) : 0 <= u <= 1, 0 <= v <= 1 }',
        display: halo('region-line'),
      },
    ],
  } as unknown as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  type Marked = { renderer?: object; lines?: { renderer: object } };
  const renderer = (id: string) => {
    const layer = (plot as unknown as { dataLayers: Map<string, Marked> }).dataLayers.get(id)!;
    return (layer.renderer ?? layer.lines!.renderer) as {
      marks?: unknown;
      allMarked?: boolean;
      someMarked?: boolean;
      state: { haloColor: number[] };
    };
  };
  const marks = (id: string): unknown => {
    const r = renderer(id);
    if (r.marks !== undefined) return r.marks instanceof Uint8Array ? [...r.marks] : r.marks;
    return r.allMarked ? 'all' : r.someMarked ? 'some' : null;
  };
  const ids = ['dots', 'dot', 'curve', 'curves', 'implicit', 'circles', 'segment', 'region'];
  t.ok(
    ids.every(id => marks(id) === null),
    'nothing selected: none'
  );
  t.deepEqual(renderer('dot').state.haloColor, [0, 0, 0, 1], 'and each halo is its own');
  const before = { shaders: log.shaders.length, pipelines: log.pipelines };
  for (const id of ids) {
    const member = ['dots', 'curves', 'circles'].includes(id) ? 1 : 0;
    // A member picked: it takes the halo whole (1), the rest of its cell faintly (2).
    plot.select(id, member);
    const picked: Record<string, unknown> = { dots: [2, 1, 2], circles: [2, 1], curves: 'some' };
    t.deepEqual(marks(id), picked[id] ?? 'all', `${id}: the member picked, and the rest faintly`);
    t.deepEqual(plot.selection(), { cellId: id, member }, 'and the selection names the member');
    // The cell selected, with no member picked: all of it.
    plot.select(id);
    plot.select(null);
    plot.select(id);
    t.equal(marks(id), 'all', `${id}: all of it, when the cell is selected`);
    t.ok(
      ids.every(other => other === id || marks(other) === null),
      'and no other drawing'
    );
  }
  plot.highlight(['dots', 'curve']);
  t.deepEqual(
    ids.filter(id => marks(id) === 'all'),
    ['dots', 'curve', 'region'],
    'a highlight marks several, beside the selection (ticket 2682)'
  );
  t.equal(plot.selection()?.cellId, 'region', 'and selects none of them');
  t.throws(() => plot.highlight(['nope']), /no cell "nope"/);
  plot.select('dot');
  t.deepEqual(
    ids.filter(id => marks(id) === 'all'),
    ['dot'],
    'the next selection clears it'
  );
  t.deepEqual(
    renderer('dot').state.haloColor,
    [1, 1, 0, 0.25],
    'the host’s color, faint round a cell selected whole'
  );
  plot.select('dot', 0);
  t.deepEqual(renderer('dot').state.haloColor, YELLOW, 'and whole round a member picked');
  plot.select(null);
  t.ok(
    ids.every(id => marks(id) === null),
    'cleared: none again'
  );
  t.deepEqual(renderer('dot').state.haloColor, [0, 0, 0, 1], 'and the halo is the definition’s');
  t.deepEqual(
    { shaders: log.shaders.length, pipelines: log.pipelines },
    before,
    'selecting builds no shader module and no pipeline'
  );
  t.end();
});

test('2835: a plot emptied of its cells keeps none of their problems', t => {
  const plot = stubPlot(newLog());
  plot.set({
    cells: [
      { id: 's', value: 's := 5', slider: { min: 0, max: 9 } },
      { id: 'curve', value: 'y = x', display: { 'line-width': '-s' } },
      {
        id: 'dots',
        value: '[(0, 0), (1, 1)]',
        display: { 'point-halo-width': 2, 'point-halo-color': RED_IF('selected') },
      },
    ],
  } as unknown as PlotSpec);
  plot.select('dots', 1);
  const cells = () =>
    [
      ...new Set(
        plot
          .diagnostics()
          .filter(d => d.severity !== 'info')
          .map(d => d.cellId)
      ),
    ].sort();
  t.deepEqual(cells(), ['curve', 'dots'], 'a value out of range, and what a member cannot take');
  plot.set({ cells: [] } as unknown as PlotSpec);
  t.deepEqual(plot.diagnostics(), []);
  t.end();
});
