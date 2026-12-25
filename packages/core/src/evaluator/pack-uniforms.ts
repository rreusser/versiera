/** A GPU stage's uniform struct, its bytes laid out as its WGSL declares them. */

import type { StageId } from '../analysis/plan.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import type { UniformLayout } from '../compiler/stage-codegen.js';
import type { SlotValues } from './slot-values.js';

const NOT_DRAWN = Number(NOT_DRAWN_WGSL);

export function packLayout(
  layout: UniformLayout,
  slots: SlotValues,
  /** The range a lookup table covers, once it is baked. */
  bakeWindow: (id: StageId) => readonly [number, number] | undefined
): ArrayBuffer {
  const buffer = new ArrayBuffer(layout.size);
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  for (const field of layout.fields) {
    // A slot's value, or a shader's constant field (D31 S2).
    let re: number;
    let im = 0;
    if (field.bake !== undefined) {
      const w = bakeWindow(field.bake) ?? [0, 1];
      re = w[0];
      im = w[1];
    } else if (field.slot !== undefined) {
      const o = slots.offsets[field.slot];
      if (o === undefined) continue;
      re = slots.values[o];
      if (slots.isComplex(field.slot)) im = slots.values[o + 1];
    } else if (field.constant !== undefined) {
      const c = field.constant;
      re = typeof c === 'object' ? c.re : Number(c);
      im = typeof c === 'object' ? c.im : 0;
    } else {
      continue;
    }
    const at = field.offset / 4;
    if (field.type === 'u32') {
      u32[at] = re ? 1 : 0;
    } else if (field.type === 'f32' && Number.isNaN(re)) {
      // WGSL has no reliable NaN (D30 §6, ticket 0211): a real slot that
      // is not real here (`sqrt(a)` at a < 0, computed in ℝ⊥) reaches the
      // GPU as the not-drawn marker, which the field's guard tests.
      f32[at] = NOT_DRAWN;
    } else {
      f32[at] = re;
      if (field.type === 'vec2<f32>') f32[at + 1] = im;
    }
  }
  return buffer;
}
