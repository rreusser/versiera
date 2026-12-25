/**
 * A reused complexField layer recompiles a changed expression (ticket 0094).
 *
 *   plot.set({ cells: [{ id: 'f', value: '1/z' }] })
 *   plot.set({ cells: [{ id: 'f', value: 'z^2' }] })  → draws z^2
 *
 * The reconciler reuses the layer of the same cell id when its kind
 * matches and calls `update()`; the layer must rebuild its shader there.
 *
 * GPU-free (make-plot.ts): the device is a no-op stand-in that records the WGSL passed to `createShaderModule`.
 */

import './renderers.js';
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import type { Layer } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

// A complex field's log2|f| texture reads it; this file must not rely on
// another having set it (each process runs a share of the files).
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

// ---- GPU-free scaffolding ----

/** A no-op device that records every shader module's source. */
function recordingDevice(shaders: string[]): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : proxy),
    apply: () => proxy,
  });
  return new Proxy(
    {},
    {
      get: (_t, key) =>
        key === 'createShaderModule'
          ? (desc: { code: string }) => {
              shaders.push(desc.code);
              return proxy;
            }
          : proxy,
    }
  ) as GPUDevice;
}

interface ReconcilerUnderTest {
  dataLayers: Map<string, Layer>;
  currentResolutions: CellResolution[];
  cellDiagnostics: Diagnostic[];
  reconcileLayers(cells: readonly Cell[]): void;
}

const stubPlot = (shaders: string[]): Plot & ReconcilerUnderTest =>
  makePlot<ReconcilerUnderTest>({
    device: recordingDevice(shaders),
    libraries: [createExtendedLibrary()],
  });

/** Run `fn` and return the problems (non-`info` diagnostics) the reconcile left. */
function quietly(plot: ReconcilerUnderTest, fn: () => void): { warnings: Diagnostic[] } {
  fn();
  return { warnings: plot.cellDiagnostics.filter(d => d.severity !== 'info') };
}

const field = (value: string, id = 'field'): Cell => ({ id, value }) as Cell;

/**
 * The body of the field's entry, `fn versiera_field`, in the shader module
 * source (ticket 0057: codegen's module; the renderer's `fOfZ` only calls it).
 */
function fOfZ(shader: string | undefined): string {
  // A field whose color reads its value (its default color, ticket
  // 2062) computes it once, in `versiera_field_value`, which the entry calls.
  const m =
    shader?.match(/fn versiera_field_value\([^)]*\)[^{]*\{([^}]*)\}/) ??
    shader?.match(/fn versiera_field\([^)]*\)[^{]*\{([^}]*)\}/);
  return m ? m[1].trim() : `<no versiera_field in ${shader?.slice(0, 80)}>`;
}

// ---- tests ----

test('complexField reuse — a changed expression is recompiled', t => {
  const shaders: string[] = [];
  const plot = stubPlot(shaders);
  quietly(plot, () => plot.reconcileLayers([field('1/z')]));
  t.equal(shaders.length, 1, 'first set builds one shader');
  const layer = plot.dataLayers.get('field');
  const before = fOfZ(shaders[0]);

  const { warnings } = quietly(plot, () => plot.reconcileLayers([field('z^2')]));
  t.equal(plot.dataLayers.get('field'), layer, 'the layer is reused');
  t.equal(shaders.length, 2, 'the changed expression builds a new shader');
  const after = fOfZ(shaders[1]);
  t.notEqual(after, before, `new fOfZ body (${before} → ${after})`);
  t.ok(after.includes('cmul'), `z^2 compiles to a complex multiply: ${after}`);
  t.equal(plot.currentResolutions[0].reason, undefined, 'cell renders');
  t.deepEqual(warnings, [], 'no warnings');
  t.end();
});

test('complexField reuse — an unchanged expression keeps its shader', t => {
  const shaders: string[] = [];
  const plot = stubPlot(shaders);
  quietly(plot, () => plot.reconcileLayers([field('1/z')]));
  quietly(plot, () => plot.reconcileLayers([field('1/z')]));
  t.equal(shaders.length, 1, 'no second shader');
  t.end();
});

test('complexField reuse — a changed binding in another cell is recompiled', t => {
  const shaders: string[] = [];
  const plot = stubPlot(shaders);
  quietly(plot, () => plot.reconcileLayers([field('z + a'), { id: 'a', value: 'a := 1' } as Cell]));
  quietly(plot, () => plot.reconcileLayers([field('z + a'), { id: 'a', value: 'a := 2' } as Cell]));
  t.equal(shaders.length, 2, 'the new binding value builds a new shader');
  t.notEqual(fOfZ(shaders[1]), fOfZ(shaders[0]), 'fOfZ body changed');
  t.end();
});

test('complexField reuse — an updated expression that cannot compile is rejected', t => {
  const shaders: string[] = [];
  const plot = stubPlot(shaders);
  quietly(plot, () => plot.reconcileLayers([field('1/z')]));
  const { warnings } = quietly(plot, () => plot.reconcileLayers([field('besselj0(z)')]));

  const [res] = plot.currentResolutions;
  t.equal(res.reason, 'rejected', 'cell is rejected');
  t.notOk(res.error?.includes('wgsl'), 'and no compile target');
  // Ticket 0057: the new pipeline finds this in the type phase
  // ("besselj0(complex) has no signature; it takes (real)"), where the
  // planner found it in codegen (ticket 0053's recorded difference).
  t.ok(
    res.error?.includes('besselj0') && res.error.includes('complex'),
    `error names the function and why (ticket 0260): ${res.error}`
  );
  t.equal(plot.dataLayers.size, 0, 'the stale layer is dropped');
  t.equal(warnings.length, 1, 'one problem');
  t.equal(warnings[0].phase, 'type', 'a type error');
  t.equal(warnings[0].cellId, 'field', 'on the cell');
  t.end();
});
