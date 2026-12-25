/**
 * Ticket 0211, ADR D30 §2: the optimization never changes what is drawn.
 *
 * Each of D30's worked examples 1–6, 10, 11 and 12 (and a few more edges)
 * is compiled as chosen (case A and case B where they apply), with the
 * CAS on and with it off, and as D30's forced all-ℂ plan as written
 * (`options.allComplex`: every call with a real domain takes its complex
 * signature, and nothing is ℝ⊥; the CAS off). Each is sampled, and must
 * draw the same points: a sample is drawn by both or by neither, and
 * where drawn the values agree. With the CAS on this also checks that
 * its rewrites hold in ℂ (`sqrt(x)^2 → x`, `sqrt(x^2) → abs(x)`, ticket
 * 0220).
 *
 * - Curves run on the CPU, through the evaluator, at uniform samples, and
 *   also through the reference interpreter.
 * - Fields run their WGSL through a small interpreter (WebGPU is not
 *   available here) whose out-of-domain built-ins return finite garbage,
 *   as WGSL may: so the chosen plan's guards, not NaN, must hide them.
 *   A field sample is drawn when it is finite and below the f32 maximum
 *   (the not-drawn marker, ticket 0213).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { createMath } from '../api/math.js';

// Contour stages run once the contour code is loaded (ticket 0517).
await loadContour();

const registry = composeRegistry([]);
const ctx = { registry };

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, allComplex: boolean, simplify = true): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  options: { allComplex, simplify },
});

/** The chosen plan (`allComplex` false, CAS as given) or the all-ℂ reference (CAS off). */
function compile(cells: Cells, allComplex: boolean, simplify = !allComplex): CompiledPlan {
  const out = compileProgram(input(cells, allComplex, simplify), ctx);
  const errors = out.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  return out.value;
}

const X = symbolId('axis:x');
const Y = symbolId('axis:y');

/** Every curve's samples, by cell, with sliders set to `values`. */
function curves(compiled: CompiledPlan, values: Record<string, number>) {
  const ev = createEvaluator(compiled, ctx);
  for (const [name, v] of Object.entries(values)) ev.setUniform(symbolId(`def:${name}`), v);
  const out = ev.run(ev.all(), { ranges: { [X]: [-3, 3], [Y]: [-3, 3] }, samples: 61 });
  return Object.fromEntries(
    Object.values(out.curves).map(c => [c.cellId, { xs: [...c.xs], ys: [...c.ys] }])
  );
}

const drawn = (v: number) => Number.isFinite(v) && Math.abs(v) < 3e38;
const close = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** The first sample where the two differ, or null. */
function firstDifference(a: readonly number[], b: readonly number[], tol = close): string | null {
  if (a.length !== b.length) return `${a.length} vs ${b.length} samples`;
  for (let i = 0; i < a.length; i++) {
    if (drawn(a[i]) !== drawn(b[i])) return `sample ${i}: ${a[i]} vs ${b[i]}`;
    if (drawn(a[i]) && !tol(a[i], b[i])) return `sample ${i}: ${a[i]} vs ${b[i]}`;
  }
  return null;
}

const CURVES: { name: string; cells: Cells; values?: Record<string, number>[] }[] = [
  { name: '1: y = sqrt(x)', cells: { c: 'y = sqrt(x)' } },
  { name: '2: y = sqrt(x)^2', cells: { c: 'y = sqrt(x)^2' } },
  { name: '3: y = re(sqrt(x))', cells: { c: 'y = re(sqrt(x))' } },
  {
    name: '4: y = sqrt(a), a in [0, 10]',
    cells: { a: { source: 'a := 1', slider: { min: 0, max: 10 } }, c: 'y = sqrt(a)' },
    values: [{ a: 0 }, { a: 4 }],
  },
  {
    name: '4: y = sqrt(a), a in [−1, 10]',
    cells: { a: { source: 'a := 1', slider: { min: -1, max: 10 } }, c: 'y = sqrt(a)' },
    values: [{ a: -0.5 }, { a: 0 }, { a: 4 }],
  },
  { name: '5: y = sqrt(x^2 + 1)', cells: { c: 'y = sqrt(x^2 + 1)' } },
  { name: '6: y = log(abs(x))', cells: { c: 'y = log(abs(x))' } },
  {
    name: '10: g := sqrt(x); y = g; y = g^2',
    cells: { g: 'g := sqrt(x)', c: 'y = g', d: 'y = g^2' },
  },
  {
    name: '12: y = sqrt(x) * a, a in [0, 10]',
    cells: { a: { source: 'a := 1', slider: { min: 0, max: 10 } }, c: 'y = sqrt(x) * a' },
    values: [{ a: 0 }, { a: 2 }],
  },
  { name: 'y = -sqrt(4 - x * x)', cells: { c: 'y = -sqrt(4 - x * x)' } },
  { name: 'y = sqrt(sqrt(x) - 1)', cells: { c: 'y = sqrt(sqrt(x) - 1)' } },
  { name: 'y = x^0.5 + log(x)', cells: { c: 'y = x^0.5 + log(x)' } },
  { name: 'y = exp(log(x))', cells: { c: 'y = exp(log(x))' } },
  { name: 'y = asin(sqrt(x))', cells: { c: 'y = asin(sqrt(x))' } },
  { name: 'sqrt(x) = y + 1 (implicit)', cells: { c: 'sqrt(x) + y = 1' } },
  // The CAS's sqrt rules (ticket 0220).
  { name: 'y = sqrt(x)^4', cells: { c: 'y = sqrt(x)^4' } },
  { name: 'y = sqrt(x^2)', cells: { c: 'y = sqrt(x^2)' } },
  { name: 'y = sqrt((x - 1)^2) + x', cells: { c: 'y = sqrt((x - 1)^2) + x' } },
  {
    name: 'y = sqrt(a^2) + x, a in [0, 2]',
    cells: { a: { source: 'a := 1', slider: { min: 0, max: 2 } }, c: 'y = sqrt(a^2) + x' },
    values: [{ a: 0 }, { a: 1.5 }],
  },
  {
    name: 'y = sqrt(a^2) + x, a in [−2, 2]',
    cells: { a: { source: 'a := 1', slider: { min: -2, max: 2 } }, c: 'y = sqrt(a^2) + x' },
    values: [{ a: -1.5 }, { a: 1.5 }],
  },
  { name: 'g := sqrt(x)^2; y = g', cells: { g: 'g := sqrt(x)^2', c: 'y = g' } },
  { name: 'y = sqrt(x) * sqrt(x)', cells: { c: 'y = sqrt(x) * sqrt(x)' } },
  // D45 B4 (ticket 1061): a branch of `if` is a strict position.
  { name: 'D45 B4: y = if(x > 1, sqrt(x))', cells: { c: 'y = if(x > 1, sqrt(x))' } },
  {
    name: 'D45 2: y = if(abs(x) <= 1, sqrt(1 - x^2))',
    cells: { c: 'y = if(abs(x) <= 1, sqrt(1 - x^2))' },
  },
  {
    name: 'D45 3: y = if(x >= 0, sqrt(x), -sqrt(-x))',
    cells: { c: 'y = if(x >= 0, sqrt(x), -sqrt(-x))' },
  },
  {
    name: 'D45 19: g := if(x > 0, log(x)); y = g; y = 2 * g; y = exp(g)',
    cells: { g: 'g := if(x > 0, log(x))', c: 'y = g', d: 'y = 2 * g', e: 'y = exp(g)' },
  },
  {
    name: 'D45 19 without exp: g := if(x > 0, log(x)); y = g; y = 2 * g',
    cells: { g: 'g := if(x > 0, log(x))', c: 'y = g', d: 'y = 2 * g' },
  },
  { name: 'D45 B4: y = if(sqrt(x) < 1, x, -x)', cells: { c: 'y = if(sqrt(x) < 1, x, -x)' } },
  { name: 'D45 B4: y = if(x > 0, sqrt(x)^2, x)', cells: { c: 'y = if(x > 0, sqrt(x)^2, x)' } },
  {
    name: 'D45 B4: y = if(a > 0, sqrt(a), x), a in [−1, 1]',
    cells: {
      a: { source: 'a := 1', slider: { min: -1, max: 1 } },
      c: 'y = if(a > 0, sqrt(a), x)',
    },
    values: [{ a: -0.5 }, { a: 0.25 }],
  },
];

for (const { name, cells, values = [{}] } of CURVES) {
  test(`select equivalence, JS: ${name}`, t => {
    const reference = compile(cells, true);
    for (const simplify of [true, false]) {
      const chosen = compile(cells, false, simplify);
      for (const v of values) {
        const a = curves(chosen, v);
        const b = curves(reference, v);
        const at = `${JSON.stringify(v)}, CAS ${simplify ? 'on' : 'off'}`;
        for (const id of Object.keys(b)) {
          t.deepEqual(a[id]?.xs, b[id].xs, `${id} ${at}: the same xs`);
          t.equal(
            firstDifference(a[id]?.ys ?? [], b[id].ys),
            null,
            `${id} ${at}: the same drawn points (${b[id].ys.filter(drawn).length} drawn)`
          );
        }
      }
    }
    t.end();
  });
}

// Ticket 0498: the math facade means what a plot draws. Each one-cell curve
// above, `y = f(x)`, sampled by the plot pipeline, equals
// `createMath().compile('f(x)')` at the same x, with the CAS on and off.
test('select equivalence: the math facade returns what the curve draws', t => {
  for (const { cells, values } of CURVES) {
    const c = cells.c;
    if (values || Object.keys(cells).length !== 1 || typeof c !== 'string') continue;
    const m = /^y = (.*)$/.exec(c);
    if (!m) continue;
    const drawnCurve = curves(compile(cells, true), {}).c;
    for (const optimize of [true, false]) {
      const f = createMath({ optimize }).compile(m[1]);
      const ys = drawnCurve.xs.map(x => f({ x }));
      t.equal(
        firstDifference(ys, drawnCurve.ys),
        null,
        `${c}: compile(${JSON.stringify(m[1])}), CAS ${optimize ? 'on' : 'off'}`
      );
    }
  }
  t.end();
});

test('select equivalence: example 2 draws y = x for every x; example 12 at a = 0 draws y = 0', t => {
  const two = curves(compile({ c: 'y = sqrt(x)^2' }, false), {}).c;
  t.ok(
    two.xs.every((x, i) => close(two.ys[i], x)),
    'sqrt(x)^2 is x, x < 0 included'
  );
  const cells = { a: { source: 'a := 1', slider: { min: 0, max: 10 } }, c: 'y = sqrt(x) * a' };
  const twelve = curves(compile(cells, false), { a: 0 }).c;
  t.ok(
    twelve.ys.every(y => y === 0),
    'a = 0: 0 everywhere, as ℂ says'
  );
  const one = curves(compile({ c: 'y = sqrt(x)' }, false), {}).c;
  t.ok(
    one.xs.every((x, i) => (x < 0 ? Number.isNaN(one.ys[i]) : close(one.ys[i], Math.sqrt(x)))),
    'sqrt(x): a gap for x < 0'
  );
  t.end();
});

test('select equivalence: the reference interpreter follows the chosen algorithms', t => {
  for (const source of ['y = sqrt(x)', 'y = sqrt(x)^2', 'y = re(sqrt(x))', 'y = asin(sqrt(x))']) {
    const planned = analyzeAndPlan(input({ c: source }, false), ctx).value;
    const ref = referenceKernels(planned.plan, planned.program, ctx);
    const compiled = curves(compile({ c: source }, false), {}).c;
    const kernel = Object.values(ref).find(k => k.kind === 'sample');
    if (!kernel || kernel.kind !== 'sample') throw new Error('no curve kernel');
    const ys = compiled.xs.map(x => kernel.run(x, new Float64Array(8)));
    t.equal(firstDifference(ys, compiled.ys), null, `${source}: generated = reference`);
  }
  t.end();
});

// ── WGSL ──

const GRID = Array.from({ length: 13 }, (_, i) => -3 + i * 0.5);

/** A field's value at every grid point, its uniforms packed by the evaluator. */
function field(
  compiled: CompiledPlan,
  values: Record<string, number>,
  skip: (x: number, y: number) => boolean = () => false
): number[] {
  const stage = Object.values(compiled.code).find(c => c.kind === 'wgsl');
  if (!stage || stage.kind !== 'wgsl') throw new Error('no field stage');
  const ev = createEvaluator(compiled, ctx);
  for (const [name, v] of Object.entries(values)) ev.setUniform(symbolId(`def:${name}`), v);
  ev.run(ev.all(), { ranges: { [X]: [-3, 3], [Y]: [-3, 3] } });
  const packed = new Float32Array(ev.packUniforms(stage.stage));
  const uniforms: Record<string, number | { x: number; y: number }> = {};
  for (const f of stage.uniformLayout.fields) {
    const o = f.offset / 4;
    uniforms[f.name] = f.type === 'vec2<f32>' ? { x: packed[o], y: packed[o + 1] } : packed[o];
  }
  const module = parseWgsl(stage.module);
  const out: number[] = [];
  for (const x of GRID) {
    for (const y of GRID) {
      if (!skip(x, y)) out.push(module.call('versiera_field', [{ x, y }], uniforms) as number);
    }
  }
  return out;
}

const FIELDS: {
  name: string;
  cells: Cells;
  values?: Record<string, number>[];
  skip?: (x: number, y: number) => boolean;
}[] = [
  { name: '11: sqrt(x * y)', cells: { c: 'sqrt(x * y)' } },
  { name: 'sqrt(x * y)^2', cells: { c: 'sqrt(x * y)^2' } },
  { name: 're(sqrt(x * y))', cells: { c: 're(sqrt(x * y))' } },
  { name: 'log(abs(x * y))', cells: { c: 'log(abs(x * y))' } },
  { name: 'sqrt(1 - x^2 - y^2)', cells: { c: 'sqrt(1 - x^2 - y^2)' } },
  { name: 'x^y', cells: { c: 'x^y' } },
  { name: 'sqrt((x * y)^2)', cells: { c: 'sqrt((x * y)^2)' } },
  { name: 'sqrt(x)^2 * y', cells: { c: 'sqrt(x)^2 * y' } },
  { name: 'asin(sqrt(x * y))', cells: { c: 'asin(sqrt(x * y))' } },
  {
    name: 'sqrt(a) + x * y, a in [−1, 1]',
    cells: { a: { source: 'a := 1', slider: { min: -1, max: 1 } }, c: 'sqrt(a) + x * y' },
    values: [{ a: -0.5 }, { a: 0.25 }],
  },
  // D45 B4 (ticket 1061): a branch's guard applies where it is chosen.
  {
    name: 'D45 B4: if(x * y >= 0, sqrt(x * y), -1)',
    cells: { c: 'if(x * y >= 0, sqrt(x * y), -1)' },
  },
  { name: 'D45 B4: if(x > 0, sqrt(x * y), x)', cells: { c: 'if(x > 0, sqrt(x * y), x)' } },
  { name: 'D45 8: if(x^2 + y^2 < 1, x * y, 0)', cells: { c: 'if(x^2 + y^2 < 1, x * y, 0)' } },
];

/** f32 against f64 complex arithmetic: the ℂ path rounds differently. */
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));

for (const { name, cells, values = [{}], skip } of FIELDS) {
  test(`select equivalence, WGSL: ${name}`, t => {
    const reference = compile(cells, true);
    for (const simplify of [true, false]) {
      const chosen = compile(cells, false, simplify);
      for (const v of values) {
        const a = field(chosen, v, skip);
        const b = field(reference, v, skip);
        t.equal(
          firstDifference(a, b, near),
          null,
          `${JSON.stringify(v)}, CAS ${simplify ? 'on' : 'off'}: the same drawn samples (${b.filter(drawn).length} of ${b.length} drawn)`
        );
      }
    }
    t.end();
  });
}

test('select equivalence: without its guards the chosen WGSL would draw garbage', t => {
  // The interpreter's sqrt of a negative number is 7.25, never NaN: only the
  // guard keeps x * y < 0 from drawing it.
  const compiled = compile({ c: 'sqrt(x * y)' }, false);
  const stage = Object.values(compiled.code).find(c => c.kind === 'wgsl');
  if (!stage || stage.kind !== 'wgsl') throw new Error('no field stage');
  const unguarded = stage.module.replace(/select\(3\.4028234e38, (sqrt\(_g0\)), .*\);/, '$1;');
  t.notEqual(unguarded, stage.module, 'the guard was removed');
  const v = parseWgsl(unguarded).call('versiera_field', [{ x: -1, y: 2 }]);
  t.equal(v, 7.25, 'the indeterminate value shows');
  const guarded = parseWgsl(stage.module).call('versiera_field', [{ x: -1, y: 2 }]);
  t.notOk(drawn(guarded as number), 'with the guard: not drawn');
  t.end();
});
