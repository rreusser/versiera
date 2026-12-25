/**
 * Shader cells (ADR D31, ticket 0067): what the analysis reads from a
 * `{ id, shader }` cell's WGSL without compiling it.
 *
 * - **Entry point** (D31 §1 as amended): the text is WGSL that declares
 *   `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f`, found by the
 *   tokens `fn mainImage (` in the comment-stripped text. A text without
 *   it is a `schema` error that shows the signature (`MAIN_IMAGE`).
 * - **References** (D31 §2): every `u.<name>` in the comment-stripped
 *   text. Each name is resolved like an identifier in a statement; its
 *   range covers `u.<name>` in the decoded `shader` string.
 * - **Inputs layout** (D31 §2, compiler.md §5): the `Inputs` struct's
 *   fields, named after the user's names. `vec2f` (complex) fields
 *   first, then the 4-byte ones (`f32` real, `u32` boolean), each group
 *   sorted by name, the size padded to 16.
 *
 * Nothing here knows WGSL beyond comments, identifiers and reserved
 * words: the device compiles the text (ticket 0068, D31 §6).
 */

import type { SourceRange } from './input.js';

/** One `u.<name>` reference: the first occurrence of each name. */
export interface ShaderReference {
  name: string;
  /** `u.<name>` in the text. */
  range: SourceRange;
}

export interface ShaderScan {
  /** Whether the text declares `fn mainImage(` (D31 §1 as amended). */
  hasEntry: boolean;
  /** One per distinct name, in order of first use. */
  references: readonly ShaderReference[];
}

/**
 * The text with every comment replaced by spaces, so offsets are
 * unchanged. WGSL has line comments and nesting block comments, and no
 * string or character literals.
 */
export function stripWgslComments(text: string): string {
  let out = '';
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const two = text.slice(i, i + 2);
    if (depth === 0 && two === '//') {
      while (i < text.length && text[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (two === '/*') {
      depth++;
      out += '  ';
      i += 2;
      continue;
    }
    if (depth > 0 && two === '*/') {
      depth--;
      out += '  ';
      i += 2;
      continue;
    }
    out += depth > 0 && text[i] !== '\n' ? ' ' : text[i];
    i++;
  }
  return out;
}

/** `u.<name>` not preceded by an identifier character or a `.` (so `a.u.x` is not one). */
const REFERENCE = /(?<![\w.])u\s*\.\s*([A-Za-z_]\w*)/g;
const ENTRY = /(?<![\w])fn\s+mainImage\s*\(/;

/** The entry point a shader cell declares (D31 §1 as amended). */
export const MAIN_IMAGE = 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f';

export function scanShader(text: string): ShaderScan {
  const code = stripWgslComments(text);
  const references: ShaderReference[] = [];
  const seen = new Set<string>();
  for (const m of code.matchAll(REFERENCE)) {
    const name = m[1];
    if (seen.has(name)) continue;
    seen.add(name);
    const start = m.index ?? 0;
    references.push({ name, range: [start, start + m[0].length] });
  }
  return { hasEntry: ENTRY.test(code), references };
}

/**
 * WGSL keywords and reserved words (WGSL §15.1–15.2). A field named
 * after one would not compile, so `u.<word>` is a `resolve` error.
 */
export const WGSL_RESERVED: ReadonlySet<string> = new Set(
  (
    'alias break case const const_assert continue continuing default diagnostic discard ' +
    'else enable false fn for if let loop override requires return struct switch true var ' +
    'while NULL Self abstract active alignas alignof as asm asm_fragment async attribute ' +
    'auto await become cast catch class co_await co_return co_yield coherent column_major ' +
    'common compile compile_fragment concept const_cast consteval constexpr constinit crate ' +
    'debugger decltype delete demote demote_to_helper do dynamic_cast enum explicit export ' +
    'extends extern external fallthrough filter final finally friend from fxgroup get goto ' +
    'groupshared highp impl implements import inline instanceof interface layout lowp macro ' +
    'macro_rules match mediump meta mod module move mut mutable namespace new nil noexcept ' +
    'noinline nointerpolation non_coherent noncoherent noperspective null nullptr of ' +
    'operator package packoffset partition pass patch pixelfragment precise precision ' +
    'premerge priv protected pub public readonly ref regardless register reinterpret_cast ' +
    'require resource restrict self set shared sizeof smooth snorm static static_assert ' +
    'static_cast std subroutine super target template this thread_local throw trait try ' +
    'type typedef typeid typename typeof union unless unorm unsafe unsized use using ' +
    'varying virtual volatile wgsl where with writeonly yield'
  ).split(' ')
);

/** Why `name` cannot be a WGSL struct field, or undefined when it can. */
export function wgslNameProblem(name: string): string | undefined {
  if (WGSL_RESERVED.has(name)) return `${name} is a reserved word in WGSL`;
  if (name === '_' || name.startsWith('__')) {
    return `${name} is not a WGSL identifier (\`_\` alone or a leading \`__\`)`;
  }
  return undefined;
}

/** A field's WGSL type: real → `f32`, complex → `vec2f`, boolean → `u32` (D31 §2). */
export type ShaderFieldType = 'f32' | 'vec2f' | 'u32';

/** The byte size of a field type. */
export function shaderFieldSize(type: ShaderFieldType): number {
  return type === 'vec2f' ? 8 : 4;
}

/**
 * D31 §2's order: `vec2f` fields first, then 4-byte fields, each group
 * sorted by name. Returns the items in that order with byte offsets,
 * and the struct size rounded up to 16.
 */
export function layoutShaderFields<T extends { name: string; type: ShaderFieldType }>(
  fields: readonly T[]
): { fields: (T & { offset: number })[]; size: number } {
  const byName = (a: T, b: T) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const wide = fields.filter(f => f.type === 'vec2f').sort(byName);
  const narrow = fields.filter(f => f.type !== 'vec2f').sort(byName);
  let offset = 0;
  const out = [...wide, ...narrow].map(f => {
    const placed = { ...f, offset };
    offset += shaderFieldSize(f.type);
    return placed;
  });
  return { fields: out, size: Math.ceil(offset / 16) * 16 };
}
