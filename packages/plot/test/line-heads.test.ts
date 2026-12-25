/**
 * Ticket 2267 (D58 P3, P4): `segment(p, q)` and `line-head` on every
 * line that has an end; `arrow` and its properties are gone.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 *
 * Run with: npx tsx test/line-heads.test.ts | tap-spec
 */

import './renderers.js';
import test from 'tape';
import type { Plot } from '../src/declarative/plot.js';
import type { PlotSpec } from '../src/declarative/spec.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { ShapesLayer } from '../src/plot-types/shapes.js';
import type { SetLinesLayer } from '../src/plot-types/set-lines.js';
import { placeHeads } from '../src/plot-types/line-heads.js';
import { checkDisplay, DISPLAY_PROPERTIES, D58_RENAMES } from '../src/declarative/display.js';
import { PROPERTY_SPEC } from '../src/declarative/properties.js';
import { SegmentRenderer } from '../src/render/webgpu/shapes.js';
import { drawAll, newLog, stubPlot, type Internals } from './gpu-stub.js';

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

// ---- placing heads, headless ----

test('2267: a head on each end of each piece, the line cut at its base', t => {
  // Two pieces along x, 100 px per unit: 0..1 and 2..3.
  const xs = [0, 0.5, 1, 2, 2.5, 3];
  const ys = [0, 0, 0, 0, 0, 0];
  const end = placeHeads(xs, ys, [3], 'end', () => 10, 100, 100);
  t.deepEqual(Array.from(end.x1), [1, 3], 'each piece: a head whose point is its end');
  t.ok(close(end.x0[0], 0.9) && close(end.x0[1], 2.9), 'its base a head length (10 px) back');
  t.deepEqual(Array.from(end.vertex), [2, 5], 'the head takes its end vertex’s paint');
  t.deepEqual(end.breakBefore, [3], 'two pieces still');
  t.ok(close(end.xs[2], 0.9) && close(end.xs[5], 2.9), 'each piece stops at its head’s base');
  t.equal(end.xs[0], 0, 'the start is not cut');

  const both = placeHeads(xs, ys, [3], 'both', () => 10, 100, 100);
  t.equal(both.x1.length, 4, 'both: four heads');
  t.deepEqual(
    [both.x1[0], both.x1[1]],
    [0, 1],
    'the start head points at the first point, the end head at the last'
  );
  t.ok(close(both.xs[0], 0.1), 'both: the start is cut too');

  const start = placeHeads(xs, ys, [], 'start', () => 10, 100, 100);
  t.equal(start.x1.length, 1, 'start: one piece, one head');
  t.equal(start.x1[0], 0);

  const none = placeHeads(xs, ys, [3], 'none', () => 10, 100, 100);
  t.equal(none.x1.length, 0, 'none: no head');
  t.deepEqual(Array.from(none.xs), xs, 'and the line as it is');
  t.end();
});

test('2267: a head follows the curve where it ends; a short piece shares its length', t => {
  // A quarter circle, radius 1, 100 px per unit, sampled finely.
  const n = 200;
  const xs = Array.from({ length: n + 1 }, (_, i) => Math.cos((i / n) * (Math.PI / 2)));
  const ys = Array.from({ length: n + 1 }, (_, i) => Math.sin((i / n) * (Math.PI / 2)));
  const h = placeHeads(xs, ys, [], 'end', () => 10, 100, 100);
  const dx = h.x1[0] - h.x0[0];
  const dy = h.y1[0] - h.y0[0];
  // The chord over the last 10 px points along the tangent at (0, 1),
  // (-1, 0), within the half-angle 0.05 rad.
  t.ok(dx < 0 && Math.abs(Math.atan2(dy, -dx)) < 0.06, `it points along the curve (${dx}, ${dy})`);
  // An undefined point breaks the curve, as a break does.
  const holes = placeHeads([0, 1, NaN, 2, 3], [0, 0, NaN, 0, 0], [], 'end', () => 10, 100, 100);
  t.equal(holes.x1.length, 2, 'an undefined point ends a piece');
  // A piece 10 px long with a head at each end: each takes 5 px, and no line is left.
  const short = placeHeads([0, 0.1], [0, 0], [], 'both', () => 10, 100, 100);
  t.equal(short.x1.length, 2, 'two heads');
  t.ok(close(short.x0[0], 0.05) && close(short.x0[1], 0.05), 'each a half of the piece');
  t.equal(short.xs.length, 0, 'no line left');
  // Per-vertex values are cut alike: a width interpolated at the cut.
  const w = placeHeads([0, 1], [0, 0], [], 'end', () => 10, 100, 100, [
    { data: [1, 3], stride: 1 },
  ]);
  t.ok(close(w.channels[0][1], 2.8), 'the width at the cut is interpolated');
  // A closed piece, a full circle, has no end to mark.
  const m = 64;
  const cx = Array.from({ length: m + 1 }, (_, i) => Math.cos((2 * Math.PI * i) / m));
  const cy = Array.from({ length: m + 1 }, (_, i) => Math.sin((2 * Math.PI * i) / m));
  const loop = placeHeads(cx, cy, [], 'both', () => 10, 100, 100);
  t.equal(loop.x1.length, 0, 'a closed curve: no head');
  t.deepEqual(Array.from(loop.xs), cx, 'and the curve as it is');
  t.end();
});

// ---- the layers ----

function setUp(spec: PlotSpec) {
  const log = newLog();
  const plot = stubPlot(log) as Plot & Internals;
  plot.set(spec);
  return { plot, log };
}

test('2267: segment((0, 0), (1, 1)) is a line and reads every `line-*` property', t => {
  const { plot } = setUp({
    cells: [
      {
        id: 's',
        value: 'segment((0, 0), (1, 1))',
        display: {
          'line-color': '#ff0000',
          'line-width': 3,
          'line-opacity': 0.5,
          'line-dash': 'dashed',
          'line-dash-scale': 2,
          'line-head': 'end',
          'line-head-size': 14,
        },
      },
      { id: 'set', value: '{ segment((k, 0), (k, 1)) : k in 1..4..1 }' },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'no problems');
  const s = plot.dataLayers.get('s') as ShapesLayer;
  t.equal(s.shapes.constructor, SegmentRenderer, 'a segment renderer');
  t.deepEqual(s.shapes.state.color, [1, 0, 0, 1], 'line-color');
  t.equal(s.shapes.state.lineWidthPx, 3, 'line-width');
  t.equal(s.shapes.state.opacity, 0.5, 'line-opacity');
  t.ok(s.shapes.dashed, 'line-dash');
  t.equal(s.shapes.state.heads, 1, 'line-head: end');
  t.equal(s.shapes.state.headSizePx, 14, 'line-head-size');
  t.equal(plot.describe('s')?.drawnAs, 'line', 'drawn as a line');
  const set = plot.dataLayers.get('set') as ShapesLayer;
  t.equal(set.shapes.length, 4, 'a set of segments draws each');
  t.equal(set.shapes.state.heads, 0, 'no head by default');
  t.end();
});

test('2267: `line-head` on points joined in order and on a parametric curve', t => {
  const cell = (id: string, value: string, display: Record<string, unknown>) => ({
    id,
    value,
    display,
  });
  for (const ends of ['end', 'start', 'both'] as const) {
    const { plot, log } = setUp({
      cells: [
        cell('pts', 'line((0, 0), (1, 1), (2, 0))', { 'line-head': ends }),
        cell('arc', '{ (cos(t), sin(t)) : 0 <= t <= pi }', { 'line-head': ends }),
        cell('fam', '{ (t, k) : 0 <= t <= 1, k in 1..3..1 }', { 'line-head': ends }),
      ],
    } as PlotSpec);
    t.deepEqual(problems(plot), [], `${ends}: no problems`);
    drawAll(plot, log);
    const heads = (id: string) => (plot.dataLayers.get(id) as unknown as SetLinesLayer).lastHeads!;
    const per = ends === 'both' ? 2 : 1;
    const pts = heads('pts');
    t.equal(pts.x1.length, per, `${ends}: points joined in order`);
    const tip = ends === 'start' ? [0, 0] : [2, 0];
    t.deepEqual(
      [pts.x1[0], pts.y1[0]].map(v => Math.round(v * 1e9) / 1e9),
      ends === 'both' ? [0, 0] : tip,
      `${ends}: at its point`
    );
    // The head points along the last segment: from (1, 1) toward (2, 0).
    if (ends === 'end') {
      const dx = pts.x1[0] - pts.x0[0];
      const dy = pts.y1[0] - pts.y0[0];
      t.ok(dx > 0 && close(dx, -dy, 1e-9), `end: along the last stretch (${dx}, ${dy})`);
    }
    const arc = heads('arc');
    t.equal(arc.x1.length, per, `${ends}: the parametric curve`);
    if (ends === 'end') {
      t.ok(close(arc.x1[0], -1, 1e-9) && close(arc.y1[0], 0, 1e-9), 'at t = pi, (-1, 0)');
      t.ok(arc.y1[0] - arc.y0[0] < 0, 'pointing down the circle, as it runs at t = pi');
    }
    t.equal(heads('fam').x1.length, 3 * per, `${ends}: each curve of a family`);
  }
  t.end();
});

test('2267: a head has no effect on an explicit or implicit curve, and no problem', t => {
  const { plot } = setUp({
    cells: [
      { id: 'f', value: 'y = sin(x)', display: { 'line-head': 'end' } },
      { id: 'g', value: 'x^2 + y^2 = 1', display: { 'line-head': 'both' } },
    ],
  } as PlotSpec);
  t.deepEqual(problems(plot), [], 'declared on every line: no problem');
  for (const kind of ['explicit2D', 'implicit2D']) {
    const p = DISPLAY_PROPERTIES.find(d => d.kind === kind)!.properties.find(
      x => x.name === 'line-head'
    );
    t.match(p?.description ?? '', /^No effect/, `${kind}: the reference says so`);
  }
  t.end();
});

test('2267: arrow and its properties are gone, and each names its replacement (D47 N4)', t => {
  t.notOk(
    PROPERTY_SPEC.drawings.some(d => d.kind === 'arrow' || d.type === 'arrow'),
    'no arrow drawing'
  );
  t.notOk(
    PROPERTY_SPEC.properties.some(p => p.name.startsWith('arrow-') || p.drawing === 'arrow'),
    'no arrow-* property'
  );
  const renames: Record<string, string> = {
    'arrow-color': 'line-color',
    'arrow-line-width': 'line-width',
    'arrow-line-dash': 'line-dash',
    'arrow-line-dash-scale': 'line-dash-scale',
    'arrow-opacity': 'line-opacity',
    'arrow-head': 'line-head',
    'arrow-head-size': 'line-head-size',
  };
  for (const [old, now] of Object.entries(renames)) {
    t.equal(D58_RENAMES[old], now, `${old} → ${now}`);
    const { problems: found } = checkDisplay({ [old]: 'both' }, 'cell');
    t.equal(found.length, 1, `${old}: an error`);
    t.match(found[0]?.message ?? '', new RegExp(`\`${now}\``), `${old}: names ${now}`);
  }
  const typed = checkDisplay({ type: 'arrow' }, 'cell').problems;
  t.match(typed[0]?.message ?? '', /segment\(p, q\)/, '"type": "arrow" names segment');
  t.match(typed[0]?.message ?? '', /"line-head": "end"/, 'and line-head');

  const { plot } = setUp({ cells: [{ id: 'a', value: 'arrow((0, 0), (1, 1))' }] } as PlotSpec);
  const errors = plot.diagnostics().filter(d => d.severity === 'error' && d.cellId === 'a');
  t.equal(errors.length, 1, 'arrow(...) is an error');
  t.match(errors[0]?.message ?? '', /segment\(p, q\)/, 'it names segment');
  t.match(errors[0]?.message ?? '', /"line-head": "end"/, 'and line-head');
  t.end();
});
