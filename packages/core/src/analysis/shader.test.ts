/**
 * Ticket 0067: shader cells `{ id, shader }` (ADR D31) through the
 * pipeline: the reference scan, resolution and its errors, the
 * drawable, the `gpu-shader` stage, the generated module and the
 * packed `Inputs`.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { CellInput, CompileOptions, Diagnostic } from './input.js';
import type { Stage } from './plan.js';
import { scanShader, stripWgslComments } from './shader.js';
import { symbolId } from './symbols.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const shader = (id: string, source: string): CellInput => ({ id, source, kind: 'shader' });

/** A shader text whose `mainImage` has `body` (D31 §1 as amended). */
const main = (body: string) => `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n${body}\n}`;

function compile(cells: CellInput[], options: CompileOptions = {}) {
  const ctx = context();
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z', options }, ctx);
  return { ...r, ctx };
}

const problems = (ds: readonly Diagnostic[]) => ds.filter(d => d.severity !== 'info');

const shaderStage = (stages: readonly Stage[]) =>
  stages.find((s): s is Extract<Stage, { kind: 'gpu-shader' }> => s.kind === 'gpu-shader');

/** D31 §3's example cells, and the exact module the ADR prints for `rings`. */
const RINGS = main(
  '  let r = length(p);\n  let a = 0.5 + 0.5 * cos(u.k * r - u.time);\n  return vec4f(0.15, 0.35, 0.85, 1.0) * (0.35 * a);'
);
const D31_MODULE = `struct View {
  dataToClip: mat4x4f,
  clipToData: mat4x4f,
  min: vec2f,
  max: vec2f,
  resolution: vec2f,
  opacity: f32,
};
@group(0) @binding(0) var<uniform> view: View;

struct Inputs {
  k: f32,
  time: f32,
};
@group(1) @binding(0) var<uniform> u: Inputs;

struct versiera_VSOut {
  @builtin(position) pos: vec4f,
  @location(0) p: vec2f,
  @location(1) c: vec2f,
};

@vertex
fn versiera_vs(@builtin(vertex_index) i: u32) -> versiera_VSOut {
  // Triangle strip over the visible data range.
  let c = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = mix(view.min, view.max, c);
  var o: versiera_VSOut;
  o.pos = view.dataToClip * vec4f(p, 0.0, 1.0);
  o.p = p;
  o.c = c;
  return o;
}

// --- cell "rings" ---
fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {
  let r = length(p);
  let a = 0.5 + 0.5 * cos(u.k * r - u.time);
  return vec4f(0.15, 0.35, 0.85, 1.0) * (0.35 * a);
}
// --- end ---

@fragment
fn versiera_fs(v: versiera_VSOut) -> @location(0) vec4f {
  return mainImage(v.c * view.resolution, v.p) * view.opacity;
}
`;

test('shader scan — references, comments and the entry point (D31 §1, §2)', t => {
  const text = '// u.a in a comment\nlet q = u.b * u.b + u .c; /* u.d /* nested */ u.e */ x.u.f;';
  t.equal(stripWgslComments(text).length, text.length, 'stripping keeps offsets');
  const scan = scanShader(text);
  t.deepEqual(
    scan.references.map(r => [r.name, text.slice(...r.range)]),
    [
      ['b', 'u.b'],
      ['c', 'u .c'],
    ],
    'one per name, first use, comments and member chains skipped'
  );
  t.equal(scan.hasEntry, false, 'no mainImage');
  t.ok(scanShader('fn  mainImage (f: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }').hasEntry);
  t.notOk(scanShader('// fn mainImage(\nreturn vec4f(0.0);').hasEntry, 'not in a comment');
  t.notOk(scanShader('fn mainImages(p: vec2f) {}').hasEntry, 'not another function');
  t.notOk(scanShader('fn shade(p: vec2f) -> vec4f { return vec4f(1.0); }').hasEntry, 'not shade');
  t.end();
});

test('shader cell — D31 §3: one gpu-shader stage and the exact module', t => {
  const r = compile([
    { id: 'k', source: 'k := 3', slider: { min: 1, max: 12 } },
    shader('rings', RINGS),
    { id: 'wave', source: 'y = sin(k * x) / k' },
  ]);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const plan = r.value.plan;
  t.deepEqual(plan.cells.rings.drawing.drawable, {
    kind: 'shader',
    reason: 'the cell is a shader cell',
  });
  t.equal(plan.cells.rings.drawing.displayType, 'shader', 'display.type defaults to shader');
  t.ok(
    r.diagnostics.some(
      d =>
        d.cellId === 'rings' && d.severity === 'info' && d.message === 'the cell is a shader cell'
    ),
    'its reason is an info'
  );
  const s = shaderStage(plan.stages);
  t.ok(s, 'a gpu-shader stage');
  t.deepEqual(plan.cells.rings.stages, [s?.id], 'the only stage of the cell');
  t.deepEqual(
    s?.inputs,
    [
      { name: 'k', type: 'f32', value: { kind: 'slot', slot: 'u_k' } },
      { name: 'time', type: 'f32', value: { kind: 'slot', slot: 'u_time' } },
    ],
    'Inputs: the slider and host time, named after the user names'
  );
  t.deepEqual(s?.uniforms, ['u_k', 'u_time'], 'reading their slots');
  t.deepEqual(
    s?.triggers,
    [
      { kind: 'uniform', symbols: ['def:k', 'host:time'] },
      { kind: 'view', axes: ['axis:x', 'axis:y'] },
      { kind: 'frame' },
    ],
    'uniform, view and frame triggers'
  );
  t.ok(plan.continuous, 'reading u.time animates');
  t.deepEqual(JSON.parse(JSON.stringify(plan)), plan, 'the plan is still plain JSON');
  const code = s && r.value.code[s.id];
  t.equal(code?.kind === 'wgsl' ? code.module : '', D31_MODULE, 'the module is D31 §3, verbatim');
  if (code?.kind === 'wgsl' && code.userText) {
    t.equal(code.module.slice(...code.userText), RINGS, 'userText locates the cell text');
  }
  t.end();
});

test('shader cell — helpers beside mainImage; the library adds only the prelude and entry points', t => {
  const source =
    'fn helper(x: f32) -> f32 { return x * u.a; }\nfn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(helper(p.x)); }';
  const r = compile([{ id: 'a', source: 'a := 2' }, shader('s', source)]);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const s = shaderStage(r.value.plan.stages);
  const code = s && r.value.code[s.id];
  const module = code?.kind === 'wgsl' ? code.module : '';
  t.equal(module.match(/fn mainImage\(/g)?.length, 1, 'no second `fn mainImage(`');
  t.ok(module.includes(`// --- cell "s" ---\n${source}\n// --- end ---\n\n@fragment`), 'verbatim');
  t.end();
});

test('shader cell — a text with no mainImage is a schema error and draws nothing', t => {
  for (const [source, what] of [
    ['return vec4f(1.0);', 'the old body form'],
    ['fn shade(p: vec2f) -> vec4f { return vec4f(1.0); }', 'the old `shade`'],
    ['', 'an empty text'],
  ]) {
    const r = compile([shader('s', source)]);
    const errors = r.diagnostics.filter(d => d.cellId === 's' && d.severity === 'error');
    t.deepEqual(
      errors.map(d => [d.phase, d.path]),
      [['schema', ['cells', 's', 'shader']]],
      `${what}: one schema error at the shader text`
    );
    t.ok(
      errors[0]?.message.includes('fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f'),
      'it shows the signature'
    );
    t.equal(r.value.plan.cells.s.drawing.drawable.kind, 'none', 'the cell draws nothing');
    t.equal(shaderStage(r.value.plan.stages), undefined, 'and has no stage');
  }
  t.end();
});

test('shader cell — constants are fields; a slider changes neither text nor layout (S2)', t => {
  const cells = (m: CellInput): CellInput[] => [
    m,
    { id: 'c', source: 'c := 1 - 2i' },
    { id: 'b', source: 'b := m > 5' },
    shader('s', main('return vec4f(u.m, u.c, f32(u.b) * u.pi);')),
  ];
  const constant = compile(cells({ id: 'm', source: 'm := 7' }));
  const slider = compile(cells({ id: 'm', source: 'm := 7', slider: { min: 0, max: 10 } }));
  t.deepEqual(problems(constant.diagnostics), [], 'no problems');
  t.deepEqual(problems(slider.diagnostics), [], 'no problems as a slider');
  const sc = shaderStage(constant.value.plan.stages)!;
  const ss = shaderStage(slider.value.plan.stages)!;
  t.deepEqual(
    sc.inputs.map(i => [i.name, i.type, i.value.kind]),
    [
      ['c', 'vec2f', 'constant'],
      ['b', 'u32', 'constant'],
      ['m', 'f32', 'constant'],
      ['pi', 'f32', 'constant'],
    ],
    'vec2f first, then 4-byte fields by name; every constant is a field'
  );
  t.deepEqual(
    ss.inputs.map(i => [i.name, i.value.kind]),
    [
      ['c', 'constant'],
      ['b', 'slot'],
      ['m', 'slot'],
      ['pi', 'constant'],
    ],
    'as a slider, m and the boolean read from it become slots'
  );
  const moduleOf = (r: typeof constant, s: Stage) => {
    const code = r.value.code[s.id];
    return code?.kind === 'wgsl' ? code.module : '';
  };
  t.equal(moduleOf(constant, sc), moduleOf(slider, ss), 'the same WGSL text');
  t.notOk(moduleOf(constant, sc).includes('7'), 'with no value in it');

  const ev = createEvaluator(slider.value, slider.ctx);
  const pack = () => {
    ev.run(
      slider.value.plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id),
      { ranges: {} }
    );
    const buffer = ev.packUniforms(ss.id);
    return { f32: [...new Float32Array(buffer)], u32: [...new Uint32Array(buffer)] };
  };
  let packed = pack();
  t.deepEqual(packed.f32.slice(0, 2), [1, -2], 'c is packed as (re, im)');
  t.equal(packed.u32[2], 1, 'b = (7 > 5) is a u32 1');
  t.equal(packed.f32[3], 7, 'm is the slider default');
  t.equal(packed.f32[4], Math.fround(Math.PI), 'pi is its constant');
  t.equal(packed.f32.length * 4, 32, 'padded to 16');
  ev.setUniform(symbolId('def:m'), 2);
  packed = pack();
  t.equal(packed.u32[2], 0, 'moving m to 2 makes b 0');
  t.equal(packed.f32[3], 2, 'and writes m');
  t.end();
});

test('shader cell — reference errors are resolve errors with ranges in the shader text', t => {
  const text = main(
    'let a = u.nope + u.x + u.g + u.f + u.wave + u.z + u.sin + u.loop;\nreturn vec4f(a);'
  );
  const r = compile([
    { id: 'g', source: 'g := sin(x)' },
    { id: 'f', source: 'f(t) := t * 2' },
    { id: 'loop', source: 'loop := 1' },
    { id: 'wave', source: 'y = x' },
    shader('s', text),
  ]);
  const errors = r.diagnostics.filter(d => d.cellId === 's' && d.severity === 'error');
  const at = (d: Diagnostic) => (d.range ? text.slice(...d.range) : '(none)');
  t.deepEqual(
    errors.map(d => [d.phase, at(d)]),
    [
      ['resolve', 'u.nope'],
      ['resolve', 'u.x'],
      ['resolve', 'u.f'],
      ['resolve', 'u.wave'],
      ['resolve', 'u.z'],
      ['resolve', 'u.sin'],
      ['resolve', 'u.loop'],
    ],
    'one per bad reference, each with its range'
  );
  t.deepEqual(
    errors.map(d => d.code),
    [
      'undefined-name',
      'shader-reads-pixel',
      'shader-reads-function',
      'undefined-name',
      'shader-reads-pixel',
      'shader-reads-function',
      'shader-name',
    ]
  );
  t.deepEqual(r.value.plan.cells.s.drawing.drawable.kind, 'none', 'the cell draws nothing');
  t.equal(shaderStage(r.value.plan.stages), undefined, 'and has no stage');

  // A per-sample definition is caught once rates are known.
  const gText = main('return vec4f(u.g);');
  const g = compile([{ id: 'g', source: 'g := sin(x)' }, shader('s', gText)]);
  const perSample = g.diagnostics.filter(d => d.cellId === 's' && d.severity === 'error');
  t.equal(perSample.length, 1, 'u.g with g := sin(x) is one error');
  t.equal(perSample[0]?.phase, 'resolve', 'in the resolve phase');
  t.equal(gText.slice(...(perSample[0]?.range ?? [0, 0])), 'u.g', 'on `u.g`');
  t.match(perSample[0]?.message ?? '', /depends on x.*different at every pixel/, 'saying why');
  t.end();
});

test('shader cell — { shaders: false } is a plan error and no stage', t => {
  const r = compile([{ id: 'a', source: 'a := 1' }, shader('s', main('return vec4f(u.a);'))], {
    shaders: false,
  });
  const errors = r.diagnostics.filter(d => d.cellId === 's' && d.severity === 'error');
  t.deepEqual(
    errors.map(d => d.phase),
    ['plan'],
    'one plan error'
  );
  t.match(errors[0]?.message ?? '', /shaders are turned off/, errors[0]?.message);
  t.equal(shaderStage(r.value.plan.stages), undefined, 'no stage');
  const bad = compile([shader('s', main('return vec4f(u.nope);'))], { shaders: false });
  t.ok(
    bad.diagnostics.some(d => d.phase === 'resolve' && d.cellId === 's'),
    'references are still checked'
  );
  t.end();
});

test('shader cell — no references: no Inputs struct, no group 1', t => {
  const r = compile([shader('s', main('return vec4f(p.x, p.y, 0.0, 1.0);'))]);
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const s = shaderStage(r.value.plan.stages)!;
  const code = r.value.code[s.id];
  t.ok(code?.kind === 'wgsl' && !code.module.includes('@group(1)'), 'no Inputs');
  t.equal(code?.kind === 'wgsl' ? code.uniformLayout.size : -1, 0, 'size 0');
  t.deepEqual(
    s.triggers,
    [{ kind: 'view', axes: ['axis:x', 'axis:y'] }],
    'redrawn on view changes only'
  );
  t.end();
});
