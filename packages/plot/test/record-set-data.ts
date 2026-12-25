/**
 * Record what curve layers sample, for one test (ticket 0402).
 *
 * `recordSetData(t, record)` wraps `LineRenderer.prototype.setData` so
 * every call reports its points to `record`, then runs the real method;
 * `t.teardown` takes the wrapper off again. Several recorders in one test
 * share one wrapper, and the real method is back once the last of them is
 * torn down, whatever order tape tears them down in.
 *
 * Never patch a prototype at module load: test.ts imports every file
 * before any test runs, so a patch there is in place for every test in
 * every file. `prototype-guard.ts` fails the run if one is left behind.
 */

import type { Test } from 'tape';
import { LineRenderer, type LineAttributes } from '../src/render/webgpu/data-lines.js';

export interface Sample {
  xs: number[];
  ys: number[];
  /** The per-vertex attributes passed with them (ticket 1315). */
  attributes?: LineAttributes;
  /** The renderer they went to. */
  renderer?: LineRenderer;
}

type SetData = LineRenderer['setData'];

const recorders = new Set<{ record: (s: Sample) => void }>();
let real: SetData | null = null;

export function recordSetData(t: Test, record: (s: Sample) => void): void {
  if (!real) {
    const original = LineRenderer.prototype.setData;
    real = original;
    LineRenderer.prototype.setData = function (this: LineRenderer, ...args: Parameters<SetData>) {
      const sample = {
        xs: Array.from(args[0]),
        ys: Array.from(args[1]),
        attributes: args[3],
        renderer: this,
      };
      for (const r of recorders) r.record(sample);
      return original.apply(this, args);
    };
  }
  const entry = { record };
  recorders.add(entry);
  t.teardown(() => {
    recorders.delete(entry);
    if (recorders.size === 0 && real) {
      LineRenderer.prototype.setData = real;
      real = null;
    }
  });
}
