/**
 * A cell whose field cannot be generated — here, a scalarField cell
 * calling a function with no WGSL implementation — is routed to a
 * 'rejected' resolution instead of throwing out of Plot.set().
 *
 * Ticket 0057: the plot runs the new pipeline. Stdlib's `besselj0` now has
 * a WGSL emit, and `besselj0(z)` is a `type` error (no complex signature)
 * that excludes the cell before drawable inference (ticket 0053's recorded
 * difference). So the missing emit is a registered JS-only function,
 * `jsonly`, as in math's `missing-emit.test.ts`; staging reports it as a
 * `plan` error naming the function (ticket 0054), and the cell keeps its
 * drawing. `besselj0(z)` gets its own case below.
 *
 * GPU-free (make-plot.ts): the
 * scalarField layer compiles its WGSL before touching the device.
 */

import './renderers.js';
import test from 'tape';
import { type MultiTargetLibrary } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Layer } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

interface ReconcilerUnderTest {
  dataLayers: Map<string, Layer>;
  currentResolutions: CellResolution[];
  cellDiagnostics: Diagnostic[];
  reconcileLayers(cells: readonly Cell[]): void;
}

/** A function with no shader code. */
const JS_ONLY: MultiTargetLibrary = {
  name: 'js-only',
  priority: 0,
  operations: [
    {
      name: 'jsonly',
      signatures: [
        {
          argTypes: ['real'],
          returnType: 'real',
          targets: { 'js-runtime': { evaluate: (x: unknown) => x } },
        },
      ],
    },
  ],
};

function stubPlot(dataLayers: Record<string, Layer> = {}): Plot & ReconcilerUnderTest {
  return makePlot<ReconcilerUnderTest>(
    { libraries: [createExtendedLibrary(), JS_ONLY] },
    { dataLayers: new Map(Object.entries(dataLayers)) }
  );
}

function stubLayer(kind: string, onDestroy: () => void): Layer {
  return {
    kind,
    zOrder: 0,
    clipToPlotRect: true,
    setView() {},
    update() {},
    draw() {},
    destroy: onDestroy,
  } as unknown as Layer;
}

/** Run `fn` and return the problems (non-`info` diagnostics) the reconcile left. */
function quietly(plot: ReconcilerUnderTest, fn: () => void): { warnings: Diagnostic[] } {
  fn();
  return { warnings: plot.cellDiagnostics.filter(d => d.severity !== 'info') };
}

/** A field (a real function of z, a scalar field since ticket 0333) needing a JS-only function per pixel. */
const besselCell: Cell = { id: 'c1', value: 'jsonly(abs(z))' };

test('reconciler — a field with no WGSL implementation becomes a rejected resolution', t => {
  const plot = stubPlot();
  const { warnings } = quietly(plot, () => {
    t.doesNotThrow(() => plot.reconcileLayers([besselCell]), 'reconcile does not throw');
  });

  const [res] = plot.currentResolutions;
  t.equal(res.reason, 'rejected', 'cell is rejected');
  t.equal(res.drawing?.kind, 'scalarField', 'resolution keeps the inferred drawing');
  t.ok(res.error?.includes('jsonly'), `error names the function: ${res.error}`);
  t.equal(plot.dataLayers.size, 0, 'no layer created');
  t.equal(warnings.length, 1, 'one problem');
  t.equal(warnings[0].phase, 'plan', 'reported by staging, as a plan error (ticket 0054)');
  t.end();
});

test('reconciler — besselj0(z) is a type error and a rejected resolution', t => {
  const plot = stubPlot();
  const { warnings } = quietly(plot, () =>
    plot.reconcileLayers([{ id: 'c1', value: 'besselj0(z)' }])
  );
  const [res] = plot.currentResolutions;
  t.equal(res.reason, 'rejected', 'cell is rejected');
  t.equal(res.drawing, null, 'excluded before drawable inference (ticket 0053)');
  t.ok(
    res.error?.includes('besselj0') && res.error.includes('complex'),
    `error names the function and why: ${res.error}`
  );
  t.equal(plot.dataLayers.size, 0, 'no layer created');
  t.deepEqual(
    warnings.map(w => w.phase),
    ['type'],
    'one problem, from the type phase'
  );
  t.end();
});

test('reconciler — a failed rebuild drops the replaced layer', t => {
  // Cell c1 held an explicit2D layer; the new spec makes c1 a failing
  // scalarField. The old layer is destroyed once and not kept.
  let destroyed = 0;
  const old = stubLayer('explicit2D', () => destroyed++);
  const plot = stubPlot({ c1: old });
  quietly(plot, () => plot.reconcileLayers([besselCell]));

  t.equal(destroyed, 1, 'replaced layer destroyed exactly once');
  t.equal(plot.dataLayers.size, 0, 'no stale layer kept');
  t.end();
});

test('display update — a rejected cell with a drawing does not take a layer slot', t => {
  // Cell c1 resolved but its layer failed to build (no layer); cell c2
  // owns the only layer. A display-only update must reach cell 1's layer.
  const updatedWith: Cell[] = [];
  const layer = {
    ...stubLayer('explicit2D', () => {}),
    update(ctx: { cell: Cell }) {
      updatedWith.push(ctx.cell);
    },
  } as unknown as Layer;
  const plot = stubPlot({ c2: layer }) as ReconcilerUnderTest &
    Plot & { applyDisplayUpdate(d: unknown): void };
  const curve = { id: 'c2', value: 'y = x' } as Cell;
  const fieldDrawing = { kind: 'complexField' };
  plot.currentResolutions = [
    { cell: besselCell, drawing: fieldDrawing, reason: 'rejected', error: 'x' },
    { cell: curve, drawing: { kind: 'explicit2D' } },
  ] as unknown as CellResolution[];
  plot.applyDisplayUpdate({});
  t.deepEqual(updatedWith, [curve], 'the layer is updated with its own cell');
  t.end();
});
