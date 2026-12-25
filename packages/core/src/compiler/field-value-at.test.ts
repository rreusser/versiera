/**
 * Ticket 2010, ADR D40 C5: a field's display expression that reads
 * `@value` reads "the drawing's own evaluation, not a second one". Each
 * such function is written in an `_at` form that takes the pixel's value
 * as a parameter, and the plain form calls it with `versiera_field_value(p)`;
 * plot, which holds `versiera_field(p)`, calls the `_at` form. A module in
 * which nothing reads `@value` is unchanged, byte for byte.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import type { Stage } from '../analysis/plan.js';
import { compileProgram } from './program.js';
import { parseWgsl } from './wgsl-interpreter.js';

const ctx = { registry: composeRegistry([]) };
const PER_SAMPLE = { 'scalar-field': ['opacity'], 'complex-field': ['opacity', 'fillOpacity'] };

function field(cell: Omit<CellInput, 'id' | 'perSample'>) {
  const input: ProgramInput = {
    cells: [{ id: 'f', ...cell, perSample: PER_SAMPLE }],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const r = compileProgram(input, ctx);
  const problems = r.diagnostics.filter(d => d.severity !== 'info');
  if (problems.length > 0) throw new Error(problems.map(d => d.message).join('; '));
  const stage = r.value.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = r.value.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return code;
}

/** The text of `fn <name>(` up to its closing brace at the start of a line. */
function body(module: string, name: string): string {
  const start = module.indexOf(`fn ${name}(`);
  if (start < 0) return '';
  return module.slice(start, module.indexOf('\n}\n', start) + 3);
}

const count = (s: string, text: string) => s.split(text).length - 1;

test('value: a scalar field attribute reading value has an _at form taking an f32', t => {
  const code = field({ source: 'sin(x) * cos(y)', display: { opacity: 'abs(@value)' } });
  const at = body(code.module, 'versiera_field_opacity_at');
  t.ok(
    at.startsWith('fn versiera_field_opacity_at(p: vec2<f32>, versiera_value_in: f32) -> f32 {'),
    'the _at form takes the value as an f32'
  );
  t.equal(count(at, 'versiera_field_value'), 0, 'its body does not compute the value');
  const plain = body(code.module, 'versiera_field_opacity');
  t.equal(
    plain,
    'fn versiera_field_opacity(p: vec2<f32>) -> f32 {\n' +
      '  return versiera_field_opacity_at(p, versiera_field_value(p));\n' +
      '}\n',
    'the plain form calls it once'
  );
  t.deepEqual(code.attributes, [
    {
      property: 'opacity',
      entry: 'fn versiera_field_opacity(p: vec2<f32>) -> f32',
      valueEntry: 'fn versiera_field_opacity_at(p: vec2<f32>, versiera_value_in: f32) -> f32',
    },
  ]);
  t.end();
});

test('value: on a complex field the _at form takes a vec2<f32>', t => {
  const code = field({ source: '(z - 1) / (z + 1)', display: { opacity: 'abs(@value)' } });
  const valueEntry =
    'fn versiera_field_opacity_at(p: vec2<f32>, versiera_value_in: vec2<f32>) -> f32';
  t.ok(code.module.includes(`${valueEntry} {`), 'the parameter is vec2<f32>');
  t.equal(count(body(code.module, 'versiera_field_opacity_at'), 'versiera_field_value'), 0);
  t.equal(code.attributes?.[0]?.valueEntry, valueEntry, 'listed as the valueEntry');
  t.end();
});

test('value: an omit that reads value is handed the value versiera_field computed', t => {
  const code = field({ source: 'sin(x) * cos(y)', display: { omit: '@value < 0' } });
  const entry = body(code.module, 'versiera_field');
  t.equal(count(entry, 'versiera_field_value('), 1, 'versiera_field computes the value once');
  t.ok(entry.includes('versiera_field_omit_at(p, '), 'and passes it to the condition');
  const module = parseWgsl(code.module);
  for (const p of [
    { x: 1, y: 0.5 },
    { x: -1, y: 0.5 },
  ]) {
    const v = module.call('versiera_field', [p]) as number;
    const w = Math.sin(p.x) * Math.cos(p.y);
    t.ok(w < 0 ? v > 1e30 : Math.abs(v - w) < 1e-9, `at (${p.x}, ${p.y}): left out where < 0`);
  }
  t.end();
});

test('value: an attribute that does not read value has no _at form', t => {
  const code = field({ source: 'sin(x) * cos(y)', display: { opacity: 'exp(-(x^2 + y^2))' } });
  t.equal(count(code.module, '_at('), 0, 'no _at form');
  t.deepEqual(code.attributes, [
    { property: 'opacity', entry: 'fn versiera_field_opacity(p: vec2<f32>) -> f32' },
  ]);
  t.end();
});

// Recorded from `main` before ticket 2010.
const UNCHANGED: [Omit<CellInput, 'id' | 'perSample'>, string][] = [
  [
    { source: 'sin(x) * cos(y)', display: { opacity: 'exp(-(x^2 + y^2))' } },
    'fn real_exp(x: f32) -> f32 {\n' +
      '  if (x > 88.72283) { return exp(x); }\n' +
      '  if (x < -87.33654) { return 0.0; }\n' +
      '  let n = floor(x * 1.4426950408889634 + 0.5);\n' +
      '  let r = (x - n * 0.693145751953125) - n * 1.4286068203094173e-6;\n' +
      '  let p = 1.0 + r * (1.0 + r * (0.5 + r * (0.16666666666666666 + r * (0.041666666666666664 + r * (0.008333333333333333 + r * (0.001388888888888889 + r * (0.0001984126984126984 + r * (0.0000248015873015873 + r * 0.0000027557319223985893))))))));\n' +
      '  return ldexp(p, i32(n));\n' +
      '}\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  return (sin(p.x) * cos(p.y));\n' +
      '}\n' +
      '\n' +
      'fn versiera_field_opacity(p: vec2<f32>) -> f32 {\n' +
      '  return real_exp((-1.0 * ((p.x * p.x) + (p.y * p.y))));\n' +
      '}\n',
  ],
  [
    { source: '(z - 1) / (z + 1)', display: { omit: 'abs(z) > 2' } },
    'fn cdiv(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n' +
      '  let s = exp2(floor(log2(max(abs(b.x), abs(b.y)))));\n' +
      '  let c = b / s;\n' +
      '  return vec2<f32>(a.x * c.x + a.y * c.y, a.y * c.x - a.x * c.y) / dot(c, c) / s;\n' +
      '}\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> vec2<f32> {\n' +
      '  return select(cdiv((vec2<f32>(-1.0, 0.0) + p), (vec2<f32>(1.0, 0.0) + p)), vec2<f32>(3.4028234e38, 0.0), versiera_field_omit(p));\n' +
      '}\n' +
      '\n' +
      'fn versiera_field_omit(p: vec2<f32>) -> bool {\n' +
      // |z| against a literal is length(z) (ticket 2443).
      '  let _g0 = length(p);\n' +
      '  return (_g0 > 2.0);\n' +
      '}\n',
  ],
  [
    { source: 'sqrt(x) * y' },
    'fn cabs(z: vec2<f32>) -> f32 {\n' +
      '  let m = max(abs(z.x), abs(z.y));\n' +
      '  if (m == 0.0) { return 0.0; }\n' +
      '  let a = z.x / m;\n' +
      '  let b = z.y / m;\n' +
      '  return m * sqrt(a * a + b * b);\n' +
      '}\n' +
      '\n' +
      'fn csqrt(z: vec2<f32>) -> vec2<f32> {\n' +
      '  if (z.x == 0.0 && z.y == 0.0) { return vec2<f32>(0.0, 0.0); }\n' +
      '  let t = sqrt(0.5 * abs(z.x) + 0.5 * cabs(z));\n' +
      '  if (z.x >= 0.0) { return vec2<f32>(t, z.y / (2.0 * t)); }\n' +
      '  return vec2<f32>(abs(z.y) / (2.0 * t), select(t, -t, z.y < 0.0));\n' +
      '}\n' +
      '\n' +
      'fn cmul(a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {\n' +
      '  return vec2<f32>(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);\n' +
      '}\n' +
      '\n' +
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  let versiera_w = cmul(csqrt(vec2<f32>(p.x, 0.0)), vec2<f32>(p.y, 0.0));\n' +
      '  return select(3.4028234e38, versiera_w.x, abs(versiera_w.y) <= 0.0001 * abs(versiera_w.x) && abs(versiera_w.x) < 3.4028234e38);\n' +
      '}\n',
  ],
];

test('value: a module in which nothing reads value is unchanged', t => {
  for (const [cell, module] of UNCHANGED) {
    t.equal(field(cell).module, module, `${cell.source}: byte for byte`);
  }
  t.end();
});

test('value: the _at form at the pixel value is the plain form (WGSL interpreter)', t => {
  const cases: [Omit<CellInput, 'id' | 'perSample'>, string][] = [
    [{ source: 'sin(x) * cos(y)', display: { opacity: '0.2 + 0.8 * abs(@value)' } }, 'opacity'],
    [
      { source: '(z - 1) / (z + 1)', display: { fillOpacity: 'min(1, abs(@value))' } },
      'fillOpacity',
    ],
  ];
  for (const [cell, property] of cases) {
    const module = parseWgsl(field(cell).module);
    const fn = `versiera_field_${property}`;
    const points = Array.from({ length: 20 }, (_, k) => ({
      x: -2 + (k % 5) * 0.9 + 0.13,
      y: -1.7 + Math.floor(k / 5) * 1.1,
    }));
    const same = points.every(p => {
      const a = module.call(`${fn}_at`, [p, module.call('versiera_field_value', [p])]) as number;
      const b = module.call(fn, [p]) as number;
      return Object.is(a, b);
    });
    t.ok(same, `${cell.source}, ${property}: equal at 20 points`);
  }
  t.end();
});
