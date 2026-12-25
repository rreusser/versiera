/**
 * Ticket 0212 (ADR D30 §5): a cell with `"numbers": "real"` computes in
 * ℝ. Every operation takes its real signature, so a value off a
 * function's real domain is `NaN` and is not drawn; `i`, imaginary
 * literals, the view's complex variable, never-real definitions and
 * functions with no real signature are `type` errors; a ℂ definition is
 * read in ℝ (real where it is real).
 */

import test from 'tape';
import {
  createBuiltinRealLibrary,
  createComplexLibrary,
  OperationRegistry,
} from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { StageCode } from '../compiler/stage-codegen.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import type { StageKernel } from '../evaluator/kernels.js';
import { analyze, analyzeAndPlan } from './analyze.js';
import { describeAlgorithms } from './algorithms.js';
import { COMPUTED_IN_REAL } from './drawable.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';

const registry = composeRegistry([]);
const ctx = { registry };

type Cell = string | Omit<CellInput, 'id'>;
const real = (source: string): Cell => ({ source, numbers: 'real' });

const input = (cells: Record<string, Cell>, options = {}): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  options,
});

/** The curve cell's samples at `xs`, from the generated kernel and the reference interpreter. */
function curve(cells: Record<string, Cell>, xs: readonly number[], reg = registry, options = {}) {
  const c = { registry: reg };
  const compiled = compileProgram(input(cells, options), c);
  const planned = analyzeAndPlan(input(cells, options), c);
  const sample = (k: Readonly<Record<string, StageKernel>>) => {
    const entry = Object.values(k).find(v => v.kind === 'sample');
    if (!entry || entry.kind !== 'sample') throw new Error('no curve kernel');
    return xs.map(x => entry.run(x, new Float64Array(8)));
  };
  return {
    gen: sample(instantiateKernels(compiled.value, reg).kernels),
    ref: sample(referenceKernels(planned.value.plan, planned.value.program, c)),
  };
}

const errors = (cells: Record<string, Cell>, cellId: string): Diagnostic[] =>
  analyze(input(cells), ctx).diagnostics.filter(d => d.cellId === cellId && d.severity === 'error');

const code = (cells: Record<string, Cell>): StageCode[] =>
  Object.values(compileProgram(input(cells), ctx).value.code);

test('real cells: y = sqrt(x)^2 draws y = x for x ≥ 0 only in ℝ, and everywhere over ℂ', t => {
  const xs = [-4, -1, 0, 1, 4];
  const inR = curve({ c: real('y = sqrt(x)^2') }, xs);
  t.deepEqual(inR.gen, [NaN, NaN, 0, 1, 4], 'ℝ: generated kernel');
  t.deepEqual(inR.ref, [NaN, NaN, 0, 1, 4], 'ℝ: reference interpreter');
  const inC = curve({ c: 'y = sqrt(x)^2' }, xs);
  t.deepEqual(
    inC.gen.map(v => Math.round(v * 1e9) / 1e9),
    xs,
    'ℂ (the default): the whole line'
  );
  const explicit = curve({ c: { source: 'y = sqrt(x)^2', numbers: 'complex' } }, xs);
  t.deepEqual(
    explicit.gen.map(v => Math.round(v * 1e9) / 1e9),
    xs,
    '"complex" written out is the default'
  );
  // The CAS runs in ℝ for an ℝ cell (ticket 0220 tags its rules): over
  // ℂ, `sqrt(u)^2 → u` holds, in ℝ it would remove the NaN.
  const simplified = curve({ c: real('y = sqrt(x)^2') }, xs, registry, { simplify: true });
  t.deepEqual(simplified.gen, [NaN, NaN, 0, 1, 4], 'ℝ with the CAS on: still NaN for x < 0');
  const viaDef = curve({ g: real('g := sqrt(x)^2'), c: 'y = g' }, xs, registry, {
    simplify: true,
  });
  t.deepEqual(viaDef.gen, [NaN, NaN, 0, 1, 4], 'an ℝ definition with the CAS on: NaN for x < 0');
  t.deepEqual(viaDef.ref, viaDef.gen, 'the reference interpreter agrees');
  t.end();
});

test('real cells: sqrt(-1) is NaN in ℝ and i over ℂ', t => {
  const inR = curve({ c: real('y = sqrt(-1) + 0*x') }, [0, 1]);
  t.deepEqual(inR.gen, [NaN, NaN], 'ℝ: NaN, so nothing is drawn');
  const typed = analyze(input({ c: 'w := sqrt(-1)' }), ctx).value;
  const stmt = typed.cells.get('c');
  if (stmt?.form !== 'definition') throw new Error('definition');
  t.equal(stmt.body.ann.type, 'complex', 'ℂ: sqrt(-1) is complex (i)');
  const inRDef = analyze(input({ c: real('w := sqrt(-1)') }), ctx).value.cells.get('c');
  if (inRDef?.form !== 'definition') throw new Error('definition');
  t.equal(inRDef.body.ann.type, 'real', 'ℝ: sqrt(-1) is the real sqrt');
  t.end();
});

test('real cells: every call takes its real signature, and the code is real', t => {
  const js = code({ c: real('y = sqrt(x)^2') }).flatMap(s => (s.kind === 'js' ? [s.source] : []));
  t.equal(js.length, 1, 'one JS kernel');
  t.ok(js[0].includes('sqrt(t) ** 2'), `real code: ${js[0]}`);
  t.notOk(js[0].includes('$complex'), 'no complex helper');
  const wgsl = code({ c: real('sqrt(x*y)^2') }).flatMap(s => (s.kind === 'wgsl' ? [s.module] : []));
  t.equal(wgsl.length, 1, 'a scalar field');
  t.ok(wgsl[0].includes('select(3.4028234e38'), 'WGSL: the real sqrt is guarded (D30 §6)');
  t.notOk(wgsl[0].includes('csqrt'), 'no complex sqrt');
  const algorithms = describeAlgorithms(input({ c: real('y = sqrt(x)^2') }), ctx, 'c');
  t.deepEqual(
    algorithms?.map(a => a.algorithm),
    ['real', 'real'],
    'describe algorithms: sqrt and ^2 are real'
  );
  t.end();
});

test('real cells: what ℝ refuses is a type error that says so', t => {
  const codes = (cells: Record<string, Cell>, id = 'c') => errors(cells, id).map(d => d.code);
  for (const [what, cells] of [
    ['an imaginary literal', { c: real('y = x + 2i') }],
    ['i', { c: real('y = x + i') }],
    ['the view complex variable', { c: real('sqrt(z)') }],
    ['a function with no real signature', { c: real('y = conj(x)') }],
    ['a never-real definition', { g: 'g := x + i', c: real('y = g') }],
  ] as const) {
    t.deepEqual(codes(cells), ['not-in-real'], what);
  }
  t.deepEqual(codes({ c: 'y = conj(x)' }), [], 'conj(x) is fine over ℂ');
  t.end();
});

test('real cells: a ℂ definition is read in ℝ, real where it is real', t => {
  const xs = [-4, -1, 0, 4];
  // g is ℂ: sqrt(x)^2 = x everywhere. The ℝ cell reads it as a real number.
  const cells = { g: 'g := sqrt(x)^2', c: real('y = g * 2') };
  const { gen, ref } = curve(cells, xs);
  t.deepEqual(
    gen.map(v => Math.round(v * 1e9) / 1e9),
    [-8, -2, 0, 8],
    'g is real everywhere, so the ℝ cell draws 2x'
  );
  t.deepEqual(
    ref.map(v => Math.round(v * 1e9) / 1e9),
    [-8, -2, 0, 8],
    'reference interpreter'
  );
  // h is ℂ and not real for x < 0: those samples are NaN in the ℝ cell.
  const h = curve({ h: 'h := sqrt(x)', c: real('y = h + 1') }, xs);
  t.deepEqual(h.gen, [NaN, NaN, 1, 3], 'not drawn where h is not real');
  t.deepEqual(h.ref, [NaN, NaN, 1, 3], 'reference interpreter');
  t.end();
});

test('real cells: the scope is the cell (definitions, inlined functions)', t => {
  const xs = [-4, 4];
  // A definition computed in ℝ is NaN off the domain wherever it is used.
  const def = curve({ g: real('g := sqrt(x)'), c: 'y = g^2' }, xs);
  t.deepEqual(def.gen, [NaN, 4], 'an ℝ definition is NaN for x < 0, also in a ℂ cell');
  // A ℂ user function inlined into an ℝ drawing computes in ℝ there.
  const fn = curve({ f: 'f(t) := sqrt(t)^2', c: real('y = f(x)') }, xs);
  t.deepEqual(fn.gen, [NaN, 4], 'a function inlined into an ℝ cell is ℝ');
  const fnC = curve({ f: 'f(t) := sqrt(t)^2', c: 'y = f(x)' }, xs);
  t.deepEqual(
    fnC.gen.map(v => Math.round(v * 1e9) / 1e9),
    [-4, 4],
    'the same function inlined into a ℂ cell is ℂ'
  );
  // A function cell marked real is ℝ wherever it is inlined; its
  // arguments are the caller's.
  const fnR = curve({ f: real('f(t) := sqrt(t)^2'), c: 'y = f(x)' }, xs);
  t.deepEqual(fnR.gen, [NaN, 4], 'a function cell marked real is ℝ where it is inlined');
  t.end();
});

test('real cells: describe — the reason says so, and an info names the domains', t => {
  const r = analyze(input({ c: real('y = sqrt(x)^2') }), ctx);
  const drawing = r.value.drawings.get('c');
  t.equal(drawing?.drawable.kind, 'explicit-curve', 'an explicit curve');
  t.ok(drawing?.drawable.reason.endsWith(COMPUTED_IN_REAL), drawing?.drawable.reason);
  const infos = r.diagnostics.filter(d => d.cellId === 'c' && d.phase === 'type');
  t.deepEqual(
    infos.map(d => [d.severity, d.message]),
    [
      [
        'info',
        'computed in ℝ: `sqrt(x)` is undefined in ℝ where its argument is outside [0, ∞); ' +
          'those points are not drawn',
      ],
    ],
    'one info, worded for ℝ'
  );
  const inside = analyze(input({ c: real('y = sqrt(x^2 + 1)') }), ctx);
  t.deepEqual(
    inside.diagnostics.filter(d => d.cellId === 'c' && d.phase === 'type'),
    [],
    'no info when every call is inside its real domain'
  );
  const ref = analyze(input({ h: 'h := sqrt(x)', c: real('y = h + 1') }), ctx);
  t.deepEqual(
    ref.diagnostics.filter(d => d.cellId === 'c' && d.phase === 'type').map(d => d.message),
    ['`h + 1` reads `h` in ℝ, so it is not drawn where `h` is not real'],
    'a ℂ definition read in ℝ is named'
  );
  const plain = analyze(input({ c: 'y = sqrt(x)^2' }), ctx).value.drawings.get('c');
  t.notOk(plain?.drawable.reason.includes('computed in ℝ'), 'a ℂ cell says nothing of ℝ');
  t.end();
});

test('real cells: a ℂ call blocked on WGSL hints at "numbers": "real" (D30 §6)', t => {
  // `q` is `sqrt` whose complex signature has no WGSL.
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createComplexLibrary());
  const realSqrt = reg.findSignature('sqrt', ['real']);
  const complexSqrt = reg.findSignature('sqrt', ['complex']);
  if (!realSqrt || !complexSqrt) throw new Error('no sqrt');
  const { wgsl: _w, ...targets } = complexSqrt.targets;
  reg.registerOperation({
    name: 'q',
    signatures: [{ ...realSqrt }, { ...complexSqrt, targets }],
  });
  const c = { registry: reg };
  const out = compileProgram(input({ c: 'q(x*y)^2' }), c);
  const plan = out.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(plan.length, 1, 'one plan error');
  t.ok(plan[0]?.message.includes('`"numbers": "real"`'), plan[0]?.message);
  const fixed = compileProgram(input({ c: real('q(x*y)^2') }), c);
  t.deepEqual(
    fixed.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error'),
    [],
    'with the override it compiles to WGSL'
  );
  t.end();
});

test('real cells: display expressions are computed in ℝ too (D38 R7, example 17; ticket 0521)', t => {
  const xs = [-2, -0.5, 0, 0.25, 1, 3];
  // What the plot lets vary along an explicit curve (`PER_SAMPLE_PROPERTIES`).
  const perSample = { 'explicit-curve': ['lineWidth'] };
  /** The curve's lineWidth at `xs`, from the generated kernel and the reference interpreter. */
  const lineWidth = (cell: Cell) => {
    const cells = { c: cell };
    const compiled = compileProgram(input(cells), ctx);
    const planned = analyzeAndPlan(input(cells), ctx);
    const at = (k: Readonly<Record<string, StageKernel>>) => {
      const entry = Object.values(k).find(v => v.kind === 'sample');
      if (!entry || entry.kind !== 'sample') throw new Error('no curve kernel');
      const attr = entry.attributes?.find(a => a.property === 'lineWidth');
      if (!attr) throw new Error('no lineWidth attribute');
      // The drawn value (ticket 0562) is not read here.
      return xs.map(x => attr.run(x, NaN, new Float64Array(8)));
    };
    return {
      errors: compiled.diagnostics.filter(d => d.severity === 'error'),
      gen: at(instantiateKernels(compiled.value, registry).kernels),
      ref: at(referenceKernels(planned.value.plan, planned.value.program, ctx)),
    };
  };
  const display = { lineWidth: 'sqrt(x)^2' };
  const inReal = lineWidth({ source: 'y = sin(x)', numbers: 'real', display, perSample });
  t.deepEqual(inReal.errors, [], 'ℝ: no error');
  const want = xs.map(x => (x < 0 ? NaN : x));
  for (const [name, got] of [
    ['kernel', inReal.gen],
    ['reference', inReal.ref],
  ] as const) {
    t.ok(
      got.every((v, k) =>
        Number.isNaN(want[k]) ? Number.isNaN(v) : Math.abs(v - want[k]) < 1e-12
      ),
      `ℝ (${name}): x ≥ 0 as wide as x, x < 0 undefined (not drawn): ${got.join(', ')}`
    );
  }
  const overC = lineWidth({ source: 'y = sin(x)', display, perSample });
  t.ok(
    overC.gen.every((v, k) => Math.abs(v - xs[k]) < 1e-12),
    `ℂ: (i√|x|)² = x, so x < 0 is as wide as x as well: ${overC.gen.join(', ')}`
  );

  const cells = {
    c: {
      source: 'y = sin(x)',
      numbers: 'real' as const,
      display: { lineWidth: 'sqrt(x)' },
      perSample,
    },
  };
  t.deepEqual(
    (describeAlgorithms(input(cells), ctx, 'c', 'lineWidth') ?? []).map(a => [a.text, a.algorithm]),
    [['sqrt(x)', 'real']],
    "describeAlgorithms lists the display expression's call as real"
  );
  t.deepEqual(
    (
      describeAlgorithms(input({ c: { ...cells.c, numbers: undefined } }), ctx, 'c', 'lineWidth') ??
      []
    ).map(a => [a.text, a.algorithm]),
    [['sqrt(x)', 'real-or-nan']],
    'without the key it is ℝ⊥ (D38 §4)'
  );
  const refused = errors(
    { c: { source: 'y = sin(x)', numbers: 'real', display: { lineWidth: 'abs(z)' } } },
    'c'
  );
  t.deepEqual(
    refused.map(d => d.path),
    [['cells', 'c', 'display', 'lineWidth']],
    'what ℝ refuses in a display expression is one error, at the property'
  );
  t.equal(refused[0]?.code, 'not-in-real', 'and says why');
  t.end();
});
