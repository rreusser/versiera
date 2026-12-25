/**
 * Fails the run if a test leaves a class's prototype changed (ticket 0402).
 *
 * test.ts imports this module first, so it records the methods of the
 * package's renderers, layers, `Plot` and `View` before any other test
 * file is loaded, and calls `checkPrototypes()` after every other import,
 * which registers the last test. A patch made at module load, or in a
 * test without a `t.teardown` that puts it back, is still in place when
 * that test runs, and the test names it. Spy through `t.teardown` instead
 * (`record-set-data.ts`).
 */

import './renderers.js';
import test from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import { CustomLayerAdapter } from '../src/render/custom-layer.js';
import { AxesBackgroundLayer, AxesForegroundLayer } from '../src/declarative/axes-layer.js';
import { LineRenderer } from '../src/render/webgpu/data-lines.js';
import { ScalarFieldRenderer } from '../src/render/webgpu/scalar-field.js';
import { DomainColoringRenderer } from '../src/render/webgpu/domain-coloring.js';
import { ShaderRenderer } from '../src/render/webgpu/shader-renderer.js';
import { AxesRenderer } from '../src/render/webgpu/axes-renderer.js';
import { TextRenderer } from '../src/render/webgpu/text-renderer.js';
import { BakeTextures } from '../src/plot-types/bake-textures.js';
import { Function1DLayer } from '../src/plot-types/explicit2d.js';
import { ImplicitCurveLayer } from '../src/plot-types/implicit2d.js';
import { ScalarFieldLayer } from '../src/plot-types/scalar-field.js';
import { ComplexFieldLayer } from '../src/plot-types/complex-field.js';
import { ShaderLayer } from '../src/plot-types/shader.js';
import { PointRenderer } from '../src/render/webgpu/points.js';
import { PointsLayer } from '../src/plot-types/points.js';
import { SetLinesLayer } from '../src/plot-types/set-lines.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- any class
type AnyClass = abstract new (...args: any[]) => unknown;

const CLASSES: Record<string, AnyClass> = {
  Plot,
  View,
  CustomLayerAdapter,
  AxesBackgroundLayer,
  AxesForegroundLayer,
  LineRenderer,
  ScalarFieldRenderer,
  DomainColoringRenderer,
  ShaderRenderer,
  AxesRenderer,
  TextRenderer,
  BakeTextures,
  Function1DLayer,
  ImplicitCurveLayer,
  ScalarFieldLayer,
  ComplexFieldLayer,
  ShaderLayer,
  PointRenderer,
  PointsLayer,
  SetLinesLayer,
};

/** `Class.prototype.key` → the value it had when this module loaded. */
function snapshot(): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const [name, cls] of Object.entries(CLASSES)) {
    const proto = cls.prototype as object;
    for (const key of Reflect.ownKeys(proto)) {
      const d = Object.getOwnPropertyDescriptor(proto, key);
      out.set(`${name}.prototype.${String(key)}`, d?.value ?? d?.get);
    }
  }
  return out;
}

const atLoad = snapshot();

/** The keys whose value differs from load time, or that were added or removed. */
export function changedPrototypes(): string[] {
  const now = snapshot();
  const keys = new Set([...atLoad.keys(), ...now.keys()]);
  return [...keys].filter(k => atLoad.get(k) !== now.get(k) || atLoad.has(k) !== now.has(k));
}

/** Register the check; call it after every other test file is imported. */
export function checkPrototypes(): void {
  test('no test leaves a prototype patched (ticket 0402)', t => {
    t.deepEqual(changedPrototypes(), [], 'every prototype is as it was before the tests loaded');
    t.end();
  });
}
