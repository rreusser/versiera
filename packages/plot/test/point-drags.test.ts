/**
 * `PointDrags` with no plot (tickets 0494, 0720, 2376, 2377): the handles it
 * finds in a compiled program, which one a position grabs, and what a drag
 * writes, on the evaluator itself. The gesture on a plot, and the
 * mathematics, are point-drag.test.ts.
 */

import test from 'tape';
import { compileProgram, composeRegistry } from '@versiera/core';
import type { CellInput } from '@versiera/core/analysis';
import { createEvaluator } from '@versiera/core/evaluator';
import type { Layer } from '../src/declarative/layer.js';
import { PointDrags, type DragWrite } from '../src/declarative/point-drags.js';
import type { EditableState, SliderState } from '../src/declarative/values.js';
import type { View } from '../src/render/view.js';

/** 200 × 100 CSS px over [0, 20] × [0, 10]: ten pixels a unit. */
const view = {
  dpr: 1,
  viewport: { xRange: [0, 20], yRange: [0, 10] },
  plotRect: { x: 0, y: 0, width: 200, height: 100 },
} as unknown as View;
const px = (x: number, y: number) => [10 * x, 100 - 10 * y] as const;

/** `names` of the sliders among `cells`; the others in `points` are drawn as points. */
function scene(cells: CellInput[], points: string[], editable: EditableState[] = []) {
  const ctx = { registry: composeRegistry([]) };
  const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const evaluator = createEvaluator(compiled.value!, ctx);
  const sliders = cells
    .filter(c => c.slider)
    .map(c => {
      const value = Number(c.source.split(':=')[1]);
      return { name: c.id, cellId: c.id, path: [], defaultValue: value, value, ...c.slider };
    }) as SliderState[];
  const layers = new Map(
    points.map(id => [
      id,
      { kind: 'points', setHandles: () => {}, markerSize: 10, lastSet: null } as unknown as Layer,
    ])
  );
  const off = new Set<string>();
  const hidden = new Set<string>();
  const written: DragWrite[][] = [];
  const drags = new PointDrags({
    running: () => ({ plan: evaluator.plan, evaluator }),
    view: () => view,
    layers: () => layers,
    drawn: id => !hidden.has(id),
    draggable: () => true,
    sliders: () => sliders,
    editables: () => new Map(editable.map(e => [e.name, e])),
    enabled: id => !off.has(id),
    write: w => written.push([...w]),
  });
  /** What the last drag wrote, by name. */
  const last = () =>
    written
      .at(-1)
      ?.map(w =>
        'slider' in w ? [w.slider.name, w.value] : [w.part?.name ?? w.editable.name, w.value]
      );
  return { drags, layers, off, hidden, written, last };
}

const slider = (id: string, value: number, step?: number): CellInput => ({
  id,
  source: `${id} := ${value}`,
  slider: { min: 0, max: 20, ...(step === undefined ? {} : { step }) },
});

test('point drags: a position grabs the nearest handle drawn there', t => {
  const s = scene(
    [slider('a', 5), slider('b', 5), { id: 'P', source: '(a, b)' }, { id: 'Q', source: '(1, 1)' }],
    ['P', 'Q']
  );
  t.deepEqual(
    s.drags.handles().map(h => h.cellId),
    ['P'],
    'a constant point has none'
  );
  t.equal(s.drags.grab(...px(5.2, 5), false)?.target.cellId, 'P');
  t.equal(s.drags.grab(...px(8, 5), false), null, 'too far');
  t.deepEqual(s.drags.hitAt(...px(5.2, 5))?.point, [5, 5], 'the hit is the point itself');
  s.hidden.add('P');
  t.equal(s.drags.grab(...px(5, 5), false), null, 'not drawn');
  s.hidden.clear();
  s.off.add('a');
  t.ok(s.drags.grab(...px(5, 5), false), 'one of its values can be changed');
  s.off.add('b');
  t.equal(s.drags.grab(...px(5, 5), false), null, 'none can');
  t.end();
});

test('point drags: a drag writes the values, in range, on their steps, and only what changes', t => {
  const s = scene([slider('a', 5), slider('b', 5, 1), { id: 'P', source: '(a, b)' }], ['P']);
  const [P] = s.drags.handles();
  s.drags.moveTo(P, ...px(7, 6.7));
  t.deepEqual(s.last(), [
    ['a', 7],
    ['b', 7],
  ]);
  s.drags.moveTo(P, ...px(30, 5));
  t.deepEqual(s.last(), [['a', 20]], 'held to its range; `b` stays');
  s.off.add('a');
  s.drags.moveTo(P, ...px(7, 6));
  t.deepEqual(s.last(), [['b', 6]], 'a value whose controls are off is left');
  t.equal(s.written.length, 3);
  s.drags.moveTo(P, ...px(7, 5));
  t.equal(s.written.length, 3, 'nothing to change, nothing written');
  t.end();
});

test('point drags: a computed point solves for its values', t => {
  const s = scene([slider('a', 2), slider('b', 5), { id: 'P', source: '(2 * a, b)' }], ['P']);
  const [P] = s.drags.handles();
  s.drags.moveTo(P, ...px(10, 5));
  t.deepEqual(s.last(), [['a', 5]]);
  t.end();
});

test('point drags: an editable literal is written whole, or by the one name moved', t => {
  const ab: EditableState = {
    name: '(a, b)',
    cellId: 'ab',
    path: [],
    literal: '(2, 1)',
    parts: [
      { name: 'a', path: [0] },
      { name: 'b', path: [1] },
    ],
  };
  const s = scene(
    [
      { id: 'ab', source: '(a, b) := (2, 1)', editable: true },
      { id: 'P', source: '(a, b)' },
      { id: 'tracer', source: '(a, 5)' },
    ],
    ['P', 'tracer'],
    [ab]
  );
  const [P, tracer] = s.drags.handles();
  t.ok(s.drags.moves('ab'), 'a handle moves it');
  s.drags.moveTo(P, ...px(4, 3));
  t.deepEqual(s.last(), [['(a, b)', [4, 3]]]);
  s.drags.moveTo(tracer, ...px(6, 5));
  t.deepEqual(s.last(), [['a', 6]]);
  t.end();
});

test('point drags: the point held is where its values put it, until released or gone', t => {
  const s = scene([slider('a', 5), slider('b', 4), { id: 'P', source: '(a, b)' }], ['P']);
  t.equal(s.drags.dragged(), null);
  s.drags.hold(s.drags.handles()[0]);
  t.deepEqual(s.drags.dragged(), { cellId: 'P', member: 0, kind: 'drawing', point: [5, 4] });
  s.layers.clear();
  t.equal(s.drags.dragged(), null, 'its cell is gone');
  t.ok(s.drags.dragging, 'though the pointer still holds it');
  t.equal(s.drags.release(), null);
  t.notOk(s.drags.dragging);
  t.end();
});
