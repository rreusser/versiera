/**
 * A renderer loads on first use (ticket 0484).
 *
 * Outside the curve renderer, a renderer is a dynamic `import()`. A
 * `set` whose cell needs one that is not loaded checks the cell as
 * usual, describes it, builds no layer, and starts the load; when the
 * module arrives the plot plans again and builds the layer. A module
 * that fails to load is an error on the cell, loaded once.
 */

import './renderers.js';
import test from 'tape';
import { RENDERERS, lazyRenderer, type RendererFactory } from '../src/plot-types/main.js';
import { contourLoaded } from '@versiera/core/evaluator';
import { newLog, settle, stubPlot } from './gpu-stub.js';

/** Swap the complex-field renderer for one whose load `fn` controls. */
async function withLazyComplexField(
  importer: () => Promise<RendererFactory>,
  fn: (loads: () => number) => Promise<void>
): Promise<void> {
  const real = RENDERERS.complexField;
  let loads = 0;
  RENDERERS.complexField = lazyRenderer(() => {
    loads++;
    return importer();
  });
  try {
    await fn(() => loads);
  } finally {
    RENDERERS.complexField = real;
  }
}

test('2790: a selection made while its renderer loads is kept, and marked when it arrives', async t => {
  const realCreate = RENDERERS.complexField.create!;
  let arrive: (f: RendererFactory) => void = () => {};
  const arrived = new Promise<RendererFactory>(resolve => (arrive = resolve));
  await withLazyComplexField(
    () => arrived,
    async () => {
      const plot = stubPlot(newLog());
      const heard: unknown[] = [];
      plot.on('select', s => heard.push(s));
      plot.set({
        cells: [
          { id: 'f', value: '1/z' },
          { id: 'n', value: 'a := 1' },
        ],
      });
      plot.select('f');
      t.equal(plot.selection()?.cellId, 'f', 'kept');
      arrive(realCreate);
      await settle();
      t.equal(plot.selection()?.cellId, 'f', 'and still there with its layer');
      t.equal(heard.length, 1, 'told once');
      plot.select('n');
      t.equal(plot.selection(), null, 'a cell that draws nothing is not selected');
    }
  );
  t.end();
});

test('lazy renderer: the layer is built when its module arrives', async t => {
  const realCreate = RENDERERS.complexField.create;
  t.ok(realCreate, 'the real renderer is loaded (renderers.ts)');
  let arrive: (f: RendererFactory) => void = () => {};
  const arrived = new Promise<RendererFactory>(resolve => (arrive = resolve));
  await withLazyComplexField(
    () => arrived,
    async loads => {
      const log = newLog();
      const plot = stubPlot(log);
      let published = 0;
      plot.on('diagnostics', () => published++);
      plot.set({ cells: [{ id: 'f', value: '1/z' }] });
      t.equal(plot.dataLayers.size, 0, 'no layer while the module loads');
      t.equal(plot.currentResolutions[0]?.reason, 'loading', 'the cell is loading');
      t.equal(plot.describe('f')?.drawnAs, 'complex-field', 'describe names the drawing');
      const problems = plot.diagnostics().filter(d => d.severity !== 'info');
      t.deepEqual(problems, [], 'no problem is reported for a loading renderer');
      t.ok(
        plot.diagnostics().some(d => d.message.startsWith('draws a complex field')),
        'the inference reason is reported at once'
      );
      t.equal(log.shaders.length, 0, 'no shader yet');

      // A second set while it loads starts no second load.
      plot.set({ cells: [{ id: 'f', value: 'z^2' }] });
      t.equal(loads(), 1, 'one load');

      const before = published;
      arrive(realCreate!);
      await settle();
      t.equal(
        plot.dataLayers.get('f')?.constructor.name,
        'ComplexFieldLayer',
        'the layer is built'
      );
      t.equal(plot.currentResolutions[0]?.reason, undefined, 'the cell draws');
      t.ok(
        log.shaders.some(s => s.includes('versiera_field')),
        'its shader is built'
      );
      t.equal(published, before, 'the diagnostics did not change, so no event fires');
      t.equal(loads(), 1, 'still one load');
    }
  );
  t.end();
});

test('lazy renderer: a curve that becomes a complex field', async t => {
  const realCreate = RENDERERS.complexField.create!;
  await withLazyComplexField(
    () => Promise.resolve(realCreate),
    async () => {
      const plot = stubPlot(newLog());
      plot.set({ cells: [{ id: 'f', value: 'y = sin(x)' }] });
      const curve = plot.dataLayers.get('f');
      t.equal(curve?.constructor.name, 'Function1DLayer', 'a curve draws at once');
      plot.set({ cells: [{ id: 'f', value: 'z^2' }] });
      t.equal(plot.dataLayers.size, 0, 'the curve layer is gone while the field loads');
      await settle();
      t.equal(plot.dataLayers.get('f')?.constructor.name, 'ComplexFieldLayer', 'then the field');
      plot.set({ cells: [{ id: 'f', value: 'z^3' }] });
      t.equal(
        plot.dataLayers.get('f')?.constructor.name,
        'ComplexFieldLayer',
        'once loaded, a set builds it at once'
      );
    }
  );
  t.end();
});

test('lazy renderer: a module that fails to load is an error, loaded once', async t => {
  await withLazyComplexField(
    () => Promise.reject(new Error('network down')),
    async loads => {
      const plot = stubPlot(newLog());
      plot.set({ cells: [{ id: 'f', value: '1/z' }] });
      await settle();
      const errors = plot.diagnostics().filter(d => d.severity === 'error');
      t.equal(errors.length, 1, 'one error');
      t.ok(
        errors[0]?.message.includes('failed to load: network down'),
        `says why: ${errors[0]?.message}`
      );
      t.equal(errors[0]?.cellId, 'f', 'on the cell');
      t.equal(plot.currentResolutions[0]?.reason, 'rejected');
      plot.set({ cells: [{ id: 'f', value: 'z^2' }] });
      await settle();
      t.equal(loads(), 1, 'not loaded again');
    }
  );
  t.end();
});

test('lazy renderer: the implicit curve loads the contour code with it (ticket 0517)', async t => {
  // The evaluator's contour code is a dynamic import too: the
  // implicit-curve renderer, the only one with a `cpu-contour` stage,
  // resolves once both have arrived.
  await RENDERERS.implicit2D.load();
  t.ok(contourLoaded(), 'the contour code is loaded with the renderer');
  const plot = stubPlot(newLog());
  plot.set({ cells: [{ id: 'c', value: 'x^2 + y^2 = 1' }] });
  const layer = plot.dataLayers.get('c') as unknown as { contourCount?: number } | undefined;
  t.equal(layer?.constructor.name, 'ImplicitCurveLayer', 'the layer is built in the set');
  t.ok((layer?.contourCount ?? 0) >= 1, 'and contours at once');
  t.end();
});
