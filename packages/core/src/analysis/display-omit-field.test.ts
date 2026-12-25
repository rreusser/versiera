/**
 * Ticket 0488, ADR D36 §3: `display.omit` on the two GPU fields. A
 * condition that varies per pixel is a second function of the field's
 * module, `versiera_field_omit(p) -> bool`, beside 0400's attributes and
 * reading the same uniforms; the entry returns the not-drawn marker
 * (`vec2(marker, 0)` for a complex field) where it holds, after the
 * realness test. D36 examples 3 and 4, run through the WGSL interpreter.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { NOT_DRAWN_WGSL } from './realness.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import type { Stage } from './plan.js';

const ctx = { registry: composeRegistry([]) };
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth'],
  'implicit-curve': ['lineWidth'],
  'scalar-field': ['opacity'],
  'complex-field': ['opacity'],
};
const MARKER = Number(NOT_DRAWN_WGSL);

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE }
      : { id, ...c, perSample: PER_SAMPLE }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

function fieldOf(compiled: CompiledPlan) {
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = compiled.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return { stage, code, module: parseWgsl(code.module) };
}

const GRID = Array.from({ length: 13 }, (_, i) => -3 + i * 0.5);

test('omit on a field: 3, a scalar field with the unit disc left out', t => {
  const r = compile({ c: { source: 'sin(x) * cos(y)', display: { omit: 'x^2 + y^2 < 1' } } });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  t.deepEqual(r.value.plan.display.c, { omit: { kind: 'sample', stage: 's0' } });
  const { stage, code, module } = fieldOf(r.value);
  t.ok(stage.omit !== undefined, 'the field stage has the condition');
  t.equal(
    code.module,
    'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
      '  return select((sin(p.x) * cos(p.y)), 3.4028234e38, versiera_field_omit(p));\n' +
      '}\n\n' +
      'fn versiera_field_omit(p: vec2<f32>) -> bool {\n' +
      '  return (((p.x * p.x) + (p.y * p.y)) < 1.0);\n' +
      '}\n',
    'D36 §3: the marker where the condition holds, after the value'
  );
  t.equal(code.attributes, undefined, 'not an attribute: the plot never reads it');
  let bad = 0;
  for (const x of GRID) {
    for (const y of GRID) {
      const v = module.call('versiera_field', [{ x, y }]) as number;
      const inside = x * x + y * y < 1;
      if (inside ? v !== MARKER : Math.abs(v - Math.sin(x) * Math.cos(y)) > 1e-12) bad++;
    }
  }
  t.equal(bad, 0, 'the marker inside the disc, sin(x)cos(y) outside, at 169 points');
  t.end();
});

test('omit on a field: 4, a complex field with the disc around its pole left out', t => {
  for (const omit of ['abs(z) < 1', 'x^2 + y^2 < 1']) {
    const r = compile({ c: { source: '1 / z', display: { omit } } });
    t.deepEqual(problems(r.diagnostics), [], `${omit}: no problems`);
    const { code, module } = fieldOf(r.value);
    t.ok(
      code.module.includes('vec2<f32>(3.4028234e38, 0.0), versiera_field_omit(p));'),
      `${omit}: vec2(marker, 0) where it holds`
    );
    let bad = 0;
    for (const x of GRID) {
      for (const y of GRID) {
        const w = module.call('versiera_field', [{ x, y }]) as { x: number; y: number };
        const r2 = x * x + y * y;
        if (r2 < 1) {
          if (w.x !== MARKER || w.y !== 0) bad++;
        } else if (Math.abs(w.x - x / r2) > 1e-12 || Math.abs(w.y + y / r2) > 1e-12) bad++;
      }
    }
    t.equal(bad, 0, `${omit}: the marker inside, 1/z outside`);
  }
  t.end();
});

test('omit on a field: a slider in the condition is the uniform the module reads', t => {
  const r = compile({
    r: { source: 'r := 1', slider: { min: 0, max: 2 } },
    c: { source: 'x * y', display: { omit: 'x^2 + y^2 < r^2' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const { stage, code, module } = fieldOf(r.value);
  t.equal(stage.uniforms.length, 1, 'one uniform, the field and the condition share it');
  t.ok(code.module.includes('@group(1) @binding(0) var<uniform> U: UserUniforms;'), 'declared');
  t.ok(
    stage.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes('def:r' as never)),
    'moving r redraws the field'
  );
  const slot = stage.uniforms[0];
  const at = (x: number, y: number, r2: number) =>
    module.call('versiera_field', [{ x, y }], { [slot]: r2 }) as number;
  t.equal(at(1, 1, 1), 1, 'r² = 1: (1, 1) is drawn');
  t.equal(at(1, 1, 4), MARKER, 'r² = 4: it is left out');
  t.end();
});

test('omit on a field: a comparison with an operand that is not real is false (D36 M5, §5)', t => {
  const r = compile({ c: { source: 'sin(x) * y', display: { omit: 'sqrt(x) < 1' } } });
  t.deepEqual(problems(r.diagnostics), [], 'no problems');
  const { code, module } = fieldOf(r.value);
  t.match(
    code.module.slice(code.module.indexOf('fn versiera_field_omit')),
    /_g0 && \(sqrt\(p\.x\) < 1\.0\)/,
    'the realness flag, explicit: WGSL has no reliable NaN'
  );
  const left = (x: number) => module.call('versiera_field', [{ x, y: 1 }]) === MARKER;
  t.deepEqual(
    [-2, -0.5, 0, 0.5, 0.99, 1, 2].map(left),
    [false, false, true, true, true, false, false],
    'kept for x < 0 (not real) and x ≥ 1; left out for 0 ≤ x < 1 (D36 example 11)'
  );
  const negated = compile({ c: { source: 'sin(x) * y', display: { omit: '!(asin(x) < 0)' } } });
  t.deepEqual(problems(negated.diagnostics), [], 'a negated real-only call: no problems');
  const n = fieldOf(negated.value).module;
  const leftOut = (x: number) => n.call('versiera_field', [{ x, y: 1 }]) === MARKER;
  t.deepEqual(
    [-2, -0.5, 0.5, 2].map(leftOut),
    [true, false, true, true],
    'asin(x) < 0 is false off [−1, 1], so its negation is true there: the flag stays inside'
  );
  t.end();
});

test('omit on a field: a field without omit, or with a constant or uniform one, is unchanged', t => {
  const plain = fieldOf(compile({ c: 'sin(x) * cos(y)' }).value).code.module;
  t.equal(
    plain,
    'fn versiera_field(p: vec2<f32>) -> f32 {\n  return (sin(p.x) * cos(p.y));\n}\n',
    'no omit: the module as before (text at 25d2afe)'
  );
  t.equal(
    fieldOf(compile({ c: { source: 'sin(x) * cos(y)', display: { omit: 'false' } } }).value).code
      .module,
    plain,
    'a constant false: byte-identical'
  );
  const u = compile({
    s: { source: 's := 1', slider: { min: 0, max: 1 } },
    c: { source: 'sin(x) * cos(y)', display: { omit: 's < 0.5' } },
  });
  t.equal(fieldOf(u.value).code.module, plain, 'a uniform one: a slot, and the same module');
  t.equal(u.value.plan.display.c.omit.kind, 'slot');
  const opacity = compile({
    c: { source: 'sin(x) * y', display: { opacity: 'sqrt(x)', omit: 'y > 2' } },
  });
  t.deepEqual(problems(opacity.diagnostics), [], 'with a per-pixel opacity: no problems');
  const both = fieldOf(opacity.value).code;
  t.deepEqual(
    both.attributes?.map(a => a.property),
    ['opacity'],
    'the opacity is an attribute; omit is not'
  );
  t.ok(
    both.module.indexOf('fn versiera_field_opacity') <
      both.module.indexOf('fn versiera_field_omit'),
    'both are functions of p in one module'
  );
  t.end();
});

test('omit on a field: what cannot be per pixel is an error at the property', t => {
  const r = compile({ c: { source: 'x * y', display: { omit: 'x + 1' } } });
  t.equal(
    r.diagnostics.find(d => d.path?.[3] === 'omit')?.severity,
    'error',
    'a number is not a condition'
  );
  const mapped = compile({
    c: { source: 'p * q', axes: ['p', 'q'], display: { omit: 'p^2 + q^2 < 1' } },
  });
  t.deepEqual(problems(mapped.diagnostics), [], 'a mapped field reads its own names');
  const m = fieldOf(mapped.value).module;
  t.equal(m.call('versiera_field', [{ x: 0.5, y: 0.5 }]), MARKER, 'p, q = (0.5, 0.5): left out');
  t.equal(m.call('versiera_field', [{ x: 1, y: 2 }]), 2, 'p, q = (1, 2): p q');
  t.end();
});
