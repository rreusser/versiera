/**
 * The WGSL module of a `gpu-shader` stage (ADR D31 §3, ticket 0067).
 *
 * There is no IR to lower (D29 §8 as amended): the module is a fixed
 * prelude around the shader cell's text, spliced in verbatim between
 * two marker comments. Group 0 is the renderer's `View`; group 1 is
 * `Inputs`, one field per `u.<name>` the text reads, named after the
 * user's names (D31 §2), so the text compiles as written. A constant is
 * a field too, packed by the evaluator, so the module is the same for
 * any value of any program name.
 *
 * The text declares `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f`
 * (D31 §1 as amended), with any helpers beside it; the library adds only
 * the prelude and the entry points, so a compile message's line in the
 * text is its line in the module less the prelude's. The fragment entry
 * passes `fragCoord`, the fragment in the plot rect in physical pixels
 * from its bottom left (Shadertoy's convention), and `p`, the same
 * fragment in data coordinates. `fragCoord` comes from its own varying,
 * the quad's corner interpolated, not from `p`, so it stays exact when
 * `p` loses precision at deep zoom.
 */

import type { ShaderInput, Stage } from '../analysis/plan.js';
import type { StageCode, UniformField, UniformLayout } from './stage-codegen.js';
import { USER_UNIFORM_BINDING, USER_UNIFORM_GROUP } from './uniform-layout.js';

/** The fragment entry point of every shader module. */
export const SHADER_FRAGMENT_ENTRY = 'versiera_fs';
/** The vertex entry point: a triangle strip of 4 vertices over the visible data range. */
export const SHADER_VERTEX_ENTRY = 'versiera_vs';
/** The renderer's `View` struct (D31 §2): 2 × mat4x4f, 3 × vec2f, f32, padded to 16. */
export const SHADER_VIEW_BYTES = 160;

const VIEW_STRUCT = `struct View {
  dataToClip: mat4x4f,
  clipToData: mat4x4f,
  min: vec2f,
  max: vec2f,
  resolution: vec2f,
  opacity: f32,
};
@group(0) @binding(0) var<uniform> view: View;
`;

const VERTEX = `struct versiera_VSOut {
  @builtin(position) pos: vec4f,
  @location(0) p: vec2f,
  @location(1) c: vec2f,
};

@vertex
fn ${SHADER_VERTEX_ENTRY}(@builtin(vertex_index) i: u32) -> versiera_VSOut {
  // Triangle strip over the visible data range.
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = mix(view.min, view.max, c);
  var o: versiera_VSOut;
  o.pos = view.dataToClip * vec4f(p, 0.0, 1.0);
  o.p = p;
  o.c = c;
  return o;
}
`;

const FRAGMENT = `@fragment
fn ${SHADER_FRAGMENT_ENTRY}(v: versiera_VSOut) -> @location(0) vec4f {
  return mainImage(v.c * view.resolution, v.p) * view.opacity;
}
`;

const FIELD_TYPE: Record<ShaderInput['type'], UniformField['type']> = {
  f32: 'f32',
  vec2f: 'vec2<f32>',
  u32: 'u32',
};

/** The `Inputs` layout: `stage.inputs` is already in D31 §2 order. */
function inputsLayout(inputs: readonly ShaderInput[]): UniformLayout {
  let offset = 0;
  const fields: UniformField[] = inputs.map(input => {
    const field: UniformField = { name: input.name, type: FIELD_TYPE[input.type], offset };
    if (input.value.kind === 'slot') field.slot = input.value.slot;
    else field.constant = input.value.value;
    offset += input.type === 'vec2f' ? 8 : 4;
    return field;
  });
  return {
    group: USER_UNIFORM_GROUP,
    binding: USER_UNIFORM_BINDING,
    size: Math.ceil(offset / 16) * 16,
    fields,
  };
}

export function shaderModule(stage: Extract<Stage, { kind: 'gpu-shader' }>): StageCode {
  const layout = inputsLayout(stage.inputs);
  const inputs =
    stage.inputs.length === 0
      ? ''
      : `struct Inputs {\n${stage.inputs.map(i => `  ${i.name}: ${i.type},\n`).join('')}};\n` +
        `@group(${layout.group}) @binding(${layout.binding}) var<uniform> u: Inputs;\n`;
  const open = `// --- cell ${JSON.stringify(stage.cellId)} ---\n`;
  const close = `\n// --- end ---\n`;
  const head = [VIEW_STRUCT, ...(inputs ? [inputs] : []), VERTEX].join('\n') + '\n' + open;
  const tail = close + '\n' + FRAGMENT;
  const start = head.length;
  return {
    kind: 'wgsl',
    stage: stage.id,
    module: head + stage.source + tail,
    entry: `fn ${SHADER_FRAGMENT_ENTRY}(v: versiera_VSOut) -> @location(0) vec4f`,
    uniformLayout: layout,
    textures: [],
    userText: [start, start + stage.source.length],
  };
}
