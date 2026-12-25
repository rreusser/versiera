/**
 * Layers are reused by cell id, not position (ticket 0033, ADR D26).
 *
 *   set({ cells: [{ id: 'a', … }, { id: 'b', … }] })
 *   set({ cells: [{ id: 'b', … }, { id: 'a', … }] })  → same two layers, no churn
 *
 * GPU-free (make-plot.ts): the explicit2D plot type's `render` is swapped for a fake layer factory that counts creates and
 * destroys.
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import type { Layer, LayerCreateContext } from '../src/declarative/layer.js';
import type { Cell, Display } from '../src/declarative/spec.js';
import { RENDERERS, eagerRenderer } from '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

/** A fake layer that records its cell id at creation and each draw. */
interface FakeLayer extends Layer {
  kind: string;
  createdFor: string;
  cellId: string;
  destroyed: boolean;
}

interface Counts {
  created: FakeLayer[];
  destroyed: FakeLayer[];
  drawn: string[];
}

/**
 * Swap explicit2D's layer factory for a fake one for the duration of
 * `fn`. The real factory is restored afterwards.
 */
function withFakeFactory(fn: (counts: Counts) => void): void {
  const real = RENDERERS.explicit2D;
  const counts: Counts = { created: [], destroyed: [], drawn: [] };
  RENDERERS.explicit2D = eagerRenderer((ctx: LayerCreateContext): Layer => {
    const layer: FakeLayer = {
      kind: 'explicit2D',
      createdFor: ctx.cell.id,
      cellId: ctx.cell.id,
      destroyed: false,
      zOrder: 500, // ZOrder.Data, as a real cell layer
      clipToPlotRect: true,
      setView() {},
      update(u: { cell: Cell }) {
        layer.cellId = u.cell.id;
      },
      draw() {
        counts.drawn.push(layer.cellId);
      },
      destroy() {
        layer.destroyed = true;
        counts.destroyed.push(layer);
      },
    } as unknown as FakeLayer;
    counts.created.push(layer);
    return layer;
  });
  try {
    fn(counts);
  } finally {
    RENDERERS.explicit2D = real;
  }
}

interface PlotInternals {
  dataLayers: Map<string, Layer>;
  customLayers: Layer[];
  axesBackground: Layer;
  axesForeground: Layer;
  reconcileLayers(cells: readonly Cell[], display?: Display): void;
  applyDisplayUpdate(display: Display): void;
  render(): void;
}

const noopLayer = (zOrder: number): Layer =>
  ({ zOrder, clipToPlotRect: false, setView() {}, draw() {}, destroy() {} }) as unknown as Layer;

function stubPlot(): Plot & PlotInternals {
  const pass = { setScissorRect() {}, end() {} };
  return makePlot<PlotInternals>(
    { canvas: { width: 640, height: 480 } },
    {
      axesBackground: noopLayer(-100),
      axesForeground: noopLayer(100),
      gpu: {
        device: {
          createTexture: () => ({ createView: () => ({}), destroy: () => {} }),
          createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
          queue: { submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
        },
        context: { getCurrentTexture: () => ({ createView: () => ({}) }) },
      },
    }
  );
}

const curve = (id: string, value = `y = ${id.length} * x`): Cell => ({ id, value });

const reconcile = (plot: PlotInternals, cells: Cell[]): void => plot.reconcileLayers(cells);

// ---- tests ----

test('cell id reuse — reordering cells creates and destroys no layers', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    reconcile(plot, [curve('a'), curve('b'), curve('c')]);
    t.equal(counts.created.length, 3, 'three layers created');
    const before = new Map(plot.dataLayers);

    reconcile(plot, [curve('c'), curve('a'), curve('b')]);
    t.equal(counts.created.length, 3, 'no layer created on reorder');
    t.equal(counts.destroyed.length, 0, 'no layer destroyed on reorder');
    for (const id of ['a', 'b', 'c']) {
      t.equal(plot.dataLayers.get(id), before.get(id), `cell ${id} keeps its layer`);
    }
  });
  t.end();
});

test('cell id reuse — removing a cell destroys exactly its layer', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    reconcile(plot, [curve('a'), curve('b'), curve('c')]);
    const b = plot.dataLayers.get('b') as FakeLayer;

    reconcile(plot, [curve('a'), curve('c')]);
    t.deepEqual(counts.destroyed, [b], "only b's layer is destroyed");
    t.equal(counts.created.length, 3, 'no layer created');
    t.deepEqual([...plot.dataLayers.keys()], ['a', 'c'], 'a and c keep layers');
  });
  t.end();
});

test('cell id reuse — inserting a cell before another reuses the existing layer', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    reconcile(plot, [curve('a')]);
    const a = plot.dataLayers.get('a');

    reconcile(plot, [curve('new'), curve('a')]);
    t.equal(plot.dataLayers.get('a'), a, 'a keeps its layer');
    t.equal(counts.created.length, 2, 'one new layer');
    t.equal(counts.created[1].createdFor, 'new', 'the new layer is for the inserted cell');
    t.equal(counts.destroyed.length, 0, 'nothing destroyed');
  });
  t.end();
});

test('cell id reuse — a cell that stops drawing loses its layer; others keep theirs', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    reconcile(plot, [curve('a'), curve('b')]);
    const a = plot.dataLayers.get('a') as FakeLayer;
    const b = plot.dataLayers.get('b');

    // Cell a becomes a binding (non-visual).
    reconcile(plot, [{ id: 'a', value: 'm := 2' }, curve('b')]);
    t.deepEqual(counts.destroyed, [a], "a's layer destroyed");
    t.equal(plot.dataLayers.get('b'), b, 'b keeps its layer');
  });
  t.end();
});

test('cell id reuse — the first cell is drawn on top (D39)', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    reconcile(plot, [curve('a'), curve('b'), curve('c')]);
    plot.render();
    t.deepEqual(counts.drawn, ['c', 'b', 'a'], 'drawn last to first: a, the first cell, on top');

    counts.drawn.length = 0;
    reconcile(plot, [curve('c'), curve('a'), curve('b')]);
    plot.render();
    t.deepEqual(counts.drawn, ['b', 'a', 'c'], 'a reorder restacks: c, now first, on top');
    t.equal(counts.created.length, 3, 'a reorder builds no layer');

    counts.drawn.length = 0;
    reconcile(plot, [curve('c'), curve('d'), curve('b')]);
    plot.render();
    t.deepEqual(counts.drawn, ['b', 'd', 'c'], 'an added cell takes its place in the stack');
  });
  t.end();
});

test('draw order — chrome and attached layers keep their zOrder slots (D39)', t => {
  withFakeFactory(counts => {
    const plot = stubPlot();
    const order: string[] = [];
    const named = (name: string, zOrder: number): Layer =>
      ({
        zOrder,
        clipToPlotRect: false,
        setView() {},
        draw() {
          order.push(name);
        },
        destroy() {},
      }) as unknown as Layer;
    plot.axesBackground = named('grid', 100);
    plot.axesForeground = named('frame', 900);
    plot.customLayers = [named('attached-1', 510), named('attached-2', 510), named('under', 400)];
    reconcile(plot, [curve('a'), curve('b')]);
    // Interleave the fake cells' draws with the named layers' in one list.
    const realPush = counts.drawn.push.bind(counts.drawn);
    counts.drawn.push = (...ids: string[]) => {
      order.push(...ids);
      return realPush(...ids);
    };
    plot.render();
    t.deepEqual(
      order,
      ['grid', 'under', 'b', 'a', 'attached-1', 'attached-2', 'frame'],
      'grid under everything; cells last to first; attached layers by zOrder, then attach order; frame on top'
    );
  });
  t.end();
});

test('cell id reuse — a display-only update reaches each layer through its id', t => {
  withFakeFactory(() => {
    const plot = stubPlot();
    const updates: string[] = [];
    reconcile(plot, [{ id: 'm', value: 'm := 2' }, curve('b'), curve('a')]);
    for (const [id, layer] of plot.dataLayers) {
      layer.update = (u: { cell: Cell }) => {
        updates.push(`${id}<-${u.cell.id}`);
      };
    }
    plot.applyDisplayUpdate({ lineWidth: 3 });
    t.deepEqual(updates, ['b<-b', 'a<-a'], 'each layer is updated with its own cell');
  });
  t.end();
});
