/**
 * A renderer's uniform block, described once: a table of field names and
 * WGSL types, from which come both the struct the shader declares and the
 * float offsets the renderer writes at. A field's meaning is a comment
 * beside it in the table.
 *
 * Offsets follow WGSL's own rules for the uniform address space, so a
 * table needs no padding fields: a `vec4f` after an `f32` starts at the
 * next 16 bytes in both.
 */

/** Alignment and size, in floats. */
const TYPES = {
  f32: { align: 1, size: 1 },
  vec2f: { align: 2, size: 2 },
  vec4f: { align: 4, size: 4 },
  mat4x4f: { align: 4, size: 16 },
} as const;

type FieldType =
  | keyof typeof TYPES
  /** An array of `vec4f`, or of another layout's struct (declared before this one). */
  | { readonly array: 'vec4f' | UniformLayout<string>; readonly count: number };

export interface UniformLayout<F extends string> {
  /** The struct's name in WGSL. */
  readonly name: string;
  /** Each field's first float. */
  readonly at: Readonly<Record<F, number>>;
  /** The block's size in floats, a multiple of 4. */
  readonly floats: number;
  /** The struct's declaration. */
  readonly wgsl: string;
}

const roundUp = (n: number, to: number): number => Math.ceil(n / to) * to;

function measure(type: FieldType): { align: number; size: number; wgsl: string } {
  if (typeof type === 'string') return { ...TYPES[type], wgsl: type };
  const { array: item, count } = type;
  const [wgsl, size] = item === 'vec4f' ? [item, 4] : [item.name, item.floats];
  return { align: 4, size: size * count, wgsl: `array<${wgsl}, ${count}>` };
}

/** The layout of a struct called `name` with `fields`, in their order. */
export function uniformLayout<F extends string>(
  name: string,
  fields: Readonly<Record<F, FieldType>>
): UniformLayout<F> {
  const at = {} as Record<F, number>;
  const lines: string[] = [];
  let end = 0;
  for (const field of Object.keys(fields) as F[]) {
    const { align, size, wgsl } = measure(fields[field]);
    at[field] = roundUp(end, align);
    end = at[field] + size;
    lines.push(`  ${field}: ${wgsl},\n`);
  }
  return { name, at, floats: roundUp(end, 4), wgsl: `struct ${name} {\n${lines.join('')}};` };
}

/** Write the identity into the `mat4x4f` at `offset`. */
export function writeIdentity(target: Float32Array, offset: number): void {
  for (let i = 0; i < 16; i++) target[offset + i] = i % 5 === 0 ? 1 : 0;
}
