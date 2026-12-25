/**
 * The user-uniform struct of a GPU stage (docs/compiler.md §5, ticket 0055).
 *
 * - Its own bind group: `@group(1) @binding(0) var<uniform> U: UserUniforms;`.
 *   The renderer's own uniforms keep group 0.
 * - Field order: every `vec2<f32>` (complex) slot first, then every `f32`
 *   slot, each group sorted by field name. A `vec2<f32>` is 8 bytes with
 *   8-byte alignment and an `f32` is 4 bytes with 4-byte alignment, so
 *   this order packs every field at its natural alignment with no padding
 *   between fields.
 * - The size rounds up to 16 bytes, as a uniform buffer requires. A stage
 *   that reads no slot gets size 0 and no struct.
 * - Field names are the slot ids (`u_a`, `u_d0`). `stage` builds every id
 *   from the `u_` prefix, which no WGSL keyword or generated helper uses.
 * - A fitted number (ticket 2455) is named in the struct by its place in
 *   its drawing, `f_<index>_<end>`, not by its slot id, which `stage`
 *   makes unique over the program (`u_fit_0_m`, `u_fit_0_m_1`): so two
 *   cells with the same field and color write the same WGSL and share a
 *   compiled module, and each binds its own numbers to it. The `f_`
 *   prefix cannot meet a slot id or a color constant.
 * - A field's color constants (ticket 1974) follow the `f32` slots, named
 *   `c_<property>_<n>`: the `c_` prefix cannot meet a slot id.
 *
 * The layout depends only on which slots a stage reads, never on their
 * values, which is why a slider step leaves the WGSL text unchanged.
 */

import type { SlotId, StageId } from '../analysis/plan.js';
import type { Scalar } from '../analysis/symbols.js';

export const USER_UNIFORM_GROUP = 1;
export const USER_UNIFORM_BINDING = 0;

export interface UniformField {
  /** The slot the field holds. Absent only for a shader's constant field. */
  slot?: SlotId;
  /**
   * A shader stage's constant field (D31 S2), or a field's color
   * constant (ticket 1974): its value, written by every pack, so a
   * constant is a uniform and never WGSL text.
   */
  constant?: Scalar;
  /**
   * A lookup table's sampled range (ticket 0059): the `cpu-bake-1d` stage
   * whose window `[lo, hi]` this `vec2<f32>` holds, written by every pack.
   */
  bake?: StageId;
  /**
   * The struct field's name: the slot id, a shader's user name (D31 §2),
   * or a field's color constant, `c_<property>_<n>` (ticket 1974).
   */
  name: string;
  /** `u32` holds a boolean as 0 or 1 (a shader's field only). */
  type: 'f32' | 'vec2<f32>' | 'u32';
  /** Byte offset in the struct. */
  offset: number;
}

export interface UniformLayout {
  /** The user-uniform bind group (§5). */
  group: number;
  binding: number;
  /** Bytes, a multiple of 16; 0 when the stage reads no slot. */
  size: number;
  fields: readonly UniformField[];
}

/**
 * The §5 layout of the given slots. `types` gives each slot's type;
 * the input order does not matter. `bakes` adds a `vec2<f32>` range field
 * per lookup table (ticket 0059), named `<binding>_range`, among the
 * `vec2<f32>` fields by name. `constants` (ticket 1974: a field's color
 * constants, `c_<property>_<n>`) adds one `f32` field each, holding its
 * value, after the slots' `f32` fields in list order; so a layout with
 * none is what it was without the parameter, and a constant's value is
 * written by every pack and never into the text. `names` gives a slot a
 * field name other than its id (a fitted number's, ticket 2455).
 */
export function layoutUniforms(
  slots: readonly SlotId[],
  types: ReadonlyMap<SlotId, 'real' | 'complex'> | Readonly<Record<SlotId, 'real' | 'complex'>>,
  bakes: readonly { binding: string; from: StageId }[] = [],
  constants: readonly { name: string; value: number }[] = [],
  names: ReadonlyMap<SlotId, string> = new Map()
): UniformLayout {
  const nameOf = (id: SlotId) => names.get(id) ?? id;
  const typeOf = (id: SlotId): 'real' | 'complex' => {
    const t = types instanceof Map ? types.get(id) : (types as Record<SlotId, string>)[id];
    if (t !== 'real' && t !== 'complex') throw new Error(`no type for uniform slot ${id}`);
    return t;
  };
  const byId = (a: SlotId, b: SlotId) => (a < b ? -1 : a > b ? 1 : 0);
  const unique = [...new Set(slots)];
  const byName = (a: SlotId, b: SlotId) => byId(nameOf(a), nameOf(b));
  const complex = unique.filter(s => typeOf(s) === 'complex').sort(byName);
  const real = unique.filter(s => typeOf(s) === 'real').sort(byName);

  const fields: UniformField[] = [];
  let offset = 0;
  const vec2: Omit<UniformField, 'offset'>[] = [
    ...complex.map(slot => ({ slot, name: nameOf(slot), type: 'vec2<f32>' as const })),
    ...bakes.map(b => ({
      bake: b.from,
      name: bakeRangeName(b.binding),
      type: 'vec2<f32>' as const,
    })),
  ].sort((a, b) => byId(a.name, b.name));
  for (const field of vec2) {
    fields.push({ ...field, offset });
    offset += 8;
  }
  for (const slot of real) {
    fields.push({ slot, name: nameOf(slot), type: 'f32', offset });
    offset += 4;
  }
  for (const c of constants) {
    fields.push({ constant: c.value, name: c.name, type: 'f32', offset });
    offset += 4;
  }
  return {
    group: USER_UNIFORM_GROUP,
    binding: USER_UNIFORM_BINDING,
    size: Math.ceil(offset / 16) * 16,
    fields,
  };
}

/** The WGSL declaration of a layout: the struct and its binding. Empty for no fields. */
export function uniformDeclaration(layout: UniformLayout): string {
  if (layout.fields.length === 0) return '';
  const fields = layout.fields.map(f => `  ${f.name}: ${f.type},`).join('\n');
  return (
    `struct UserUniforms {\n${fields}\n};\n` +
    `@group(${layout.group}) @binding(${layout.binding}) var<uniform> U: UserUniforms;\n`
  );
}

/** The uniform field holding a lookup table's range (ticket 0059). */
export function bakeRangeName(binding: string): string {
  return `${binding}_range`;
}
