/**
 * Ticket 0055: code per stage (docs/compiler.md §2.11, §5). The
 * equivalence with the old planner's per-cell code, as recorded by ticket
 * 0060, is in stage-codegen-recorded.test.ts and, over the docs corpus,
 * packages/docs/test/codegen-equivalence.test.ts.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import type { Plan } from '../analysis/plan.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';
import type { CompiledPlan, StageCode } from './stage-codegen.js';
import { FIELD_ENTRY } from './stage-codegen.js';
import { parseWgsl } from './wgsl-interpreter.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { layoutUniforms } from './uniform-layout.js';
import { kernelBindings } from '../evaluator/kernels.js';

const ctx = { registry: composeRegistry([]) };

/** `simplify: false` where a test pins the code for the tree as written (ticket 0062). */
function compile(
  cells: CellInput[],
  simplify = true
): { compiled: CompiledPlan; errors: string[] } {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z', options: { simplify } }, ctx);
  return {
    compiled: r.value,
    errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
  };
}

function codeOf(compiled: CompiledPlan, cellId: string): StageCode {
  const id = compiled.plan.cells[cellId].stages[0];
  return compiled.code[id];
}

function wgslOf(cells: CellInput[], cellId: string): string {
  const code = codeOf(compile(cells).compiled, cellId);
  if (code.kind !== 'wgsl') throw new Error(`${cellId} is not a GPU stage`);
  return code.module;
}

/** Instantiate a JS kernel as the evaluator will (§6): registry bindings only. */
function instantiate(source: string): (...args: unknown[]) => unknown {
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return new Function(...names, `return ${source};`)(...names.map(n => bindings[n]));
}

/** Slot values as the evaluator holds them: sliders at their defaults, derived slots computed. */
function slotValues(compiled: CompiledPlan): Float64Array {
  const { plan, code } = compiled;
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  for (const s of plan.slots) {
    if (s.source.kind === 'slider') u[offsets[s.id]] = s.source.default;
  }
  for (const stage of plan.stages) {
    const c = code[stage.id];
    if (stage.kind === 'cpu-uniforms' && c.kind === 'js') instantiate(c.source)(u);
  }
  return u;
}

const slider = (id: string, value: number, min = -10, max = 10): CellInput => ({
  id,
  source: `${id} := ${value}`,
  slider: { min, max },
});

test('uniform layout: vec2 first, then f32, each by slot id; size padded to 16 (§5)', t => {
  const layout = layoutUniforms(
    ['u_b', 'u_d1', 'u_a', 'u_d0'],
    new Map([
      ['u_a', 'real'],
      ['u_b', 'real'],
      ['u_d0', 'complex'],
      ['u_d1', 'complex'],
    ] as const)
  );
  t.deepEqual(
    layout.fields.map(f => [f.name, f.type, f.offset]),
    [
      ['u_d0', 'vec2<f32>', 0],
      ['u_d1', 'vec2<f32>', 8],
      ['u_a', 'f32', 16],
      ['u_b', 'f32', 20],
    ]
  );
  t.equal(layout.size, 32);
  t.deepEqual([layout.group, layout.binding], [1, 0]);
  t.equal(layoutUniforms(['u_a'], { u_a: 'real' }).size, 16);
  t.deepEqual(layoutUniforms([], {}), { group: 1, binding: 0, size: 0, fields: [] });
  t.end();
});

test('a GPU stage declares one field per uniform it reads, in layout order', t => {
  const { compiled, errors } = compile([
    slider('a', 0.5),
    slider('b', 2),
    { id: 'f', source: 'z * a + b * i' },
  ]);
  t.deepEqual(errors, []);
  const code = codeOf(compiled, 'f');
  if (code.kind !== 'wgsl') return t.fail('not wgsl');
  const stage = compiled.plan.stages.find(s => s.id === code.stage)!;
  if (stage.kind !== 'gpu-field') return t.fail('not a field');
  t.deepEqual(
    code.uniformLayout.fields.map(f => f.slot),
    [...stage.uniforms],
    'the struct is the plan uniforms'
  );
  const read = new Set([...code.module.matchAll(/\bU\.(\w+)/g)].map(m => m[1]));
  t.deepEqual([...read].sort(), [...stage.uniforms].sort(), 'it reads exactly those');
  t.ok(code.module.includes('u_d0: vec2<f32>'), 'b * i is a complex derived slot');
  t.equal(code.entry, `fn ${FIELD_ENTRY}(p: vec2<f32>) -> vec2<f32>`);
  t.end();
});

test('the same WGSL for any slider value; a constant is folded into the text', t => {
  const at = (a: number) => wgslOf([slider('a', a), { id: 'f', source: '(z - a) / (z + a)' }], 'f');
  t.equal(at(0.5), at(-3.25), 'a slider step changes no shader text');
  t.notOk(at(0.5).includes('0.5'), 'the slider value is not in the text');

  const constant = wgslOf(
    [
      { id: 'm', source: 'm := sqrt(2)' },
      { id: 'f', source: 'z * m' },
    ],
    'f'
  );
  t.ok(constant.includes('1.4142135623730951'), 'sqrt(2) is folded to its value');
  t.notOk(/\bU\./.test(constant), 'a constant is not a uniform');
  t.end();
});

test('a shared subexpression is emitted once', t => {
  const wgsl = wgslOf([{ id: 'f', source: 'sin(z*z) + cos(z*z)' }], 'f');
  t.equal(wgsl.match(/cmul\(p, p\)/g)?.length, 1, 'z*z once in the shader');

  const { compiled } = compile(
    [
      { id: 'w', source: 'w := x * x + 1' },
      { id: 'c', source: 'y = w * w' },
    ],
    false
  );
  const code = codeOf(compiled, 'c');
  if (code.kind !== 'js') return t.fail('not js');
  t.equal(code.source.match(/t \* t/g)?.length, 1, 'a definition read twice, computed once');
  const f = instantiate(code.source);
  t.equal(f(2, new Float64Array(0)), 25);
  t.end();
});

test('WGSL snapshots', t => {
  t.equal(
    wgslOf(
      [
        { id: 'm', source: 'm := sqrt(2)' },
        slider('a', 1.3, 0, 6.28),
        { id: 'f', source: 'm * sin(x) * sin(y + a)' },
      ],
      'f'
    ),
    'struct UserUniforms {\n' +
      '  u_a: f32,\n' +
      '};\n' +
      '@group(1) @binding(0) var<uniform> U: UserUniforms;\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  return (1.4142135623730951 * sin(p.x) * sin((p.y + U.u_a)));\n' +
      '}\n',
    'a scalar field (the §7 example, with a WGSL-capable constant)'
  );
  t.equal(
    wgslOf([slider('a', 0.5), { id: 'f', source: '(z - a) / (z + a)' }], 'f'),
    'fn cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n' +
      '  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));\n' +
      '  let c = b / s;\n' +
      '  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;\n' +
      '}\n' +
      '\n' +
      'struct UserUniforms {\n' +
      '  u_a: f32,\n' +
      '  u_d0: f32,\n' +
      '};\n' +
      '@group(1) @binding(0) var<uniform> U: UserUniforms;\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> vec2<f32> {\n' +
      '  return cdiv((p + vec2<f32>(U.u_d0, 0.0)), (p + vec2<f32>(U.u_a, 0.0)));\n' +
      '}\n',
    'a Möbius map with a slider: u_d0 = -a is derived on the CPU (O5)'
  );
  t.equal(
    wgslOf([{ id: 'f', source: 'abs(z)' }], 'f'),
    'fn cabs(z: vec2<f32>) -> f32 {\n' +
      '  let m = max(abs(z.x), abs(z.y));\n' +
      '  if (m == 0.0) { return 0.0; }\n' +
      '  let a = z.x / m;\n' +
      '  let b = z.y / m;\n' +
      '  return m * sqrt(a * a + b * b);\n' +
      '}\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  return cabs(p);\n' +
      '}\n',
    'a real function of z is a scalar field: an f32 field (ticket 0333)'
  );
  t.end();
});

test('JS kernels: curves read slots, derived slots are computed on the CPU', t => {
  const { compiled, errors } = compile(
    [
      slider('a', 0.5),
      slider('b', 2),
      { id: 'c', source: 'y = a * sin(b * x)' },
      { id: 'k', source: 'k := 2 * a' },
      { id: 'd', source: 'y = x * k' },
      { id: 'f', source: 'z - b * i' },
    ],
    false
  );
  t.deepEqual(errors, []);
  const u = slotValues(compiled);
  const run = (cellId: string, x: number) => {
    const code = codeOf(compiled, cellId);
    if (code.kind !== 'js') throw new Error('not js');
    return instantiate(code.source)(x, u);
  };
  t.equal(run('c', 0.7), 0.5 * Math.sin(2 * 0.7));
  t.equal(run('d', 3), 3);
  const plan: Plan = compiled.plan;
  const { offsets, length } = slotLayout(plan);
  const complexSlot = plan.slots.find(s => s.type === 'complex')!;
  const k = offsets[complexSlot.id];
  const next = plan.slots[plan.slots.indexOf(complexSlot) + 1];
  t.equal((next ? offsets[next.id] : length) - k, 2, 'a complex slot takes two elements');
  t.deepEqual([u[k], u[k + 1]], [-0, -2], 'b * i, negated, written as (re, im)');
  t.end();
});

test('JS kernels: complex arithmetic is written on two numbers, the value is real', t => {
  const { compiled, errors } = compile([{ id: 'c', source: 'y = abs(x + i)' }]);
  t.deepEqual(errors, []);
  const code = codeOf(compiled, 'c');
  if (code.kind !== 'js') return t.fail('not js');
  // Ticket 0980: no boxed value and no helper call per point.
  t.ok(!code.source.includes('$complex') && !code.source.includes('re:'), code.source);
  t.equal(instantiate(code.source)(1, new Float64Array(0)), Math.SQRT2);
  t.end();
});

test('codegen reports a problem as a diagnostic and never throws', t => {
  const r = compileProgram(
    { cells: [{ id: 'f', source: 'besselj0(x) * y' }], axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  t.ok(
    r.diagnostics.some(d => d.cellId === 'f' && d.severity === 'error'),
    'an unknown function is reported'
  );
  t.deepEqual(r.value.code, {}, 'and nothing is generated for it');
  t.end();
});

// Ticket 2171: `==` and `!=` with a complex side compare both parts. The
// field compared a vec2 with a scalar, which WGSL rejects; nothing reported
// it headless.
test('stage codegen: a complex equality in a field compares both parts', t => {
  for (const [source, expected] of [
    ['if(z == 1, 1, 0) + 0 * x', [1, 0, 0]],
    ['if(z != 1 + i, 1, 0) + 0 * x', [1, 0, 1]],
  ] as const) {
    const r = compileProgram(
      { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
      { registry: composeRegistry([]) }
    );
    const wgsl = Object.values(r.value.code).find(c => c.kind === 'wgsl');
    const module = wgsl && 'module' in wgsl ? (wgsl.module as string) : '';
    const field = parseWgsl(module);
    t.deepEqual(
      [
        [1, 0],
        [1, 1],
        [0, 0],
      ].map(([x, y]) => field.call(FIELD_ENTRY, [{ x, y }])),
      expected,
      `${source} at 1, 1 + i and 0`
    );
  }
  t.end();
});

test('WGSL: |z| ordered against a literal is length(z), |z|^2 is dot(z, z) (ticket 2443)', t => {
  const field = (source: string) => wgslOf([{ id: 'f', source }], 'f');
  for (const source of [
    'if(abs(z) > 2, 1, 0)',
    'if(2 <= abs(z), 1, 0)',
    'if(abs(z^2 + 1) < 16, 1, 0)',
  ]) {
    const module = field(source);
    t.ok(module.includes('length('), `${source}: length`);
    t.notOk(module.includes('cabs'), `${source}: no cabs`);
  }
  const squared = field('abs(z)^2');
  t.ok(squared.includes('dot('), 'abs(z)^2: dot');
  t.notOk(squared.includes('cabs'), 'abs(z)^2: no cabs');
  // An equality is decided by rounding, and a literal far out by overflow.
  for (const source of ['if(abs(z) == 2, 1, 0)', 'if(abs(z) > 1e20, 1, 0)', 'abs(z)^3']) {
    t.ok(field(source).includes('cabs('), `${source}: cabs kept`);
  }
  // The same values as cabs, here and at the edge.
  const points = [
    [0, 0],
    [1, 1],
    [2, 0],
    [1.5, 1.4],
    [-3, 4],
  ];
  const at = (source: string) =>
    points.map(([x, y]) => parseWgsl(field(source)).call(FIELD_ENTRY, [{ x, y }]));
  t.deepEqual(at('if(abs(z) > 2, 1, 0)'), [0, 0, 0, 1, 1], '|z| > 2');
  t.deepEqual(at('if(abs(z) >= 2, 1, 0)'), [0, 0, 1, 1, 1], '|z| >= 2');
  t.deepEqual(at('abs(z)^2'), [0, 2, 4, 1.5 ** 2 + 1.4 ** 2, 25], '|z|^2');
  t.end();
});

// Ticket 2455: a fitted number is a field of the struct named by its place
// in the drawing, so two cells with the same field and color write one
// module (a shared device compiles it once), each with its own numbers.
test('2455: two cells with the same field, color and display write the same WGSL', t => {
  const SCALAR = { 'scalar-field': ['opacity', 'color'], 'complex-field': ['opacity', 'color'] };
  const cases: { what: string; cell: Omit<CellInput, 'id'> }[] = [
    {
      what: "the scalar field's default fill",
      cell: {
        source: 'sin(x) * cos(y)',
        colorDefaults: { 'scalar-field': { color: "colormap(normalize(@value), 'viridis')" } },
      },
    },
    {
      what: 'centered',
      cell: {
        source: 'sin(x) * cos(y)',
        display: { color: "colormap(0.5 + 0.5 * centered(@value), 'rdbu')" },
      },
    },
    {
      what: 'a pinned end and a fitted one',
      cell: {
        source: 'sin(x) * cos(y)',
        display: { color: "colormap(normalize(abs(@value), 0, @max(abs(@value))), 'magma')" },
      },
    },
    {
      what: 'a complex field',
      cell: {
        source: 'z^2 - 1',
        display: { color: "colormap(normalize(log(abs(@value))), 'magma')" },
      },
    },
  ];
  for (const { what, cell } of cases) {
    const r = compileProgram(
      {
        cells: ['a', 'b'].map(id => ({ id, perSample: SCALAR, colors: ['color'], ...cell })),
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
      [],
      `${what}: plans`
    );
    const [a, b] = ['a', 'b'].map(id => codeOf(r.value, id));
    if (a.kind !== 'wgsl' || b.kind !== 'wgsl') {
      t.fail(`${what}: field stages`);
      continue;
    }
    const fits = (id: string) => r.value.plan.fits?.[id] ?? [];
    const slotsOf = (id: string) => fits(id).flatMap(f => Object.values(f.slots));
    t.ok(slotsOf('a').length > 0, `${what}: a fit with slots`);
    t.notOk(
      slotsOf('a').some(s => slotsOf('b').includes(s)),
      `${what}: each cell has slots of its own`
    );
    t.equal(a.module, b.module, `${what}: one module`);
    t.deepEqual(
      a.uniformLayout.fields.map(f => [f.name, f.offset]),
      b.uniformLayout.fields.map(f => [f.name, f.offset]),
      `${what}: one struct`
    );
  }
  t.end();
});
