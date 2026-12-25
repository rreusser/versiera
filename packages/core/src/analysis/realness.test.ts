/**
 * Ticket 0213 (D30 §2, §4, §7): realness, the drawable rows built on it,
 * and the one "not drawn" marker every real drawing uses.
 *
 * Until ticket 0211's ℂ-correct dispatch lands, no built-in function
 * turns real arguments into a complex value (`sqrt(x)` is `Math.sqrt`).
 * These tests register `csqrt`, the complex `sqrt` under a name with only
 * its complex signature: the type phase promotes a real argument to it,
 * so `csqrt(x)` is a genuinely `partial` value.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze, analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import type { Drawable } from './drawable.js';
import { compileProgram } from '../compiler/program.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { instantiateKernels } from '../evaluator/kernels.js';
import type { StageKernel } from '../evaluator/kernels.js';
import { isRealSample, realSample, realnessOf, REALNESS_TOLERANCE } from './realness.js';
import type { Node } from './ir.js';
import type { Capable } from './capability.js';
import type { SymbolId } from './symbols.js';

function registry(): OperationRegistry {
  const r = new OperationRegistry();
  r.registerLibrary(createBuiltinRealLibrary());
  r.registerLibrary(createComplexLibrary());
  const sqrt = r.findSignature('sqrt', ['complex']);
  if (!sqrt) throw new Error('no complex sqrt');
  r.registerOperation({ name: 'csqrt', signatures: [{ ...sqrt }] });
  return r;
}

const input = (cells: Record<string, string>) => ({
  cells: Object.entries(cells).map(([id, source]): CellInput => ({ id, source })),
  axes: ['x', 'y'],
  complex: 'z',
});

function run(cells: Record<string, string>) {
  return analyze(input(cells), { registry: registry() });
}

const drawable = (r: ReturnType<typeof run>, id: string): Drawable => {
  const d = r.value.drawings.get(id);
  if (!d) throw new Error(`no drawing for ${id}`);
  return d.drawable;
};

test('realness: the per-sample test (D30 §4, P1)', t => {
  // exp(log(-2)) over ℂ: rounding noise in the imaginary part.
  t.ok(isRealSample(-2, 2.4492935982947064e-16), 'rounding noise is real');
  t.equal(realSample(-2, 2.4492935982947064e-16), -2, 'and draws its real part');
  // sqrt(-1e-24) = 1e-12 i: tiny, but genuinely non-real.
  t.notOk(isRealSample(0, 1e-12), 're = 0 with im ≠ 0 is not real, at any scale');
  t.notOk(isRealSample(1e-30, 1e-12), 'a relative test: no absolute floor');
  t.ok(isRealSample(0, 0), 'zero is real');
  t.ok(Number.isNaN(realSample(NaN, 0)), 'NaN is not drawn');
  t.ok(Number.isNaN(realSample(Infinity, 0)), 'a non-finite value is not drawn');
  t.ok(Number.isNaN(realSample(1, 1e-3)), 'a clearly non-real value is not drawn');
  t.ok(isRealSample(1, 1e-5, REALNESS_TOLERANCE.wgsl), 'f32 noise is real under the WGSL τ');
  t.notOk(isRealSample(1, 1e-5, REALNESS_TOLERANCE.js), 'but not under the JS τ');
  t.end();
});

test('realness: the four classes (D30 §2)', t => {
  const r = run({
    a: 'a := 1 + 2i',
    g: 'g := csqrt(x)',
    real: 'y = sin(x)',
    abs: 'abs(z)',
    never: 'y = x + 1i',
    partial: 'y = csqrt(x)',
    viadef: 'y = 2 * g',
    cz: 'csqrt(z)',
    ca: 'y = x * a',
  });
  const p = r.value;
  const ctx = { symbols: p.symbols, definition: (s: SymbolId) => p.definitions.get(s) };
  const rootOf = (id: string): Node<Capable> => {
    const stmt = p.cells.get(id);
    if (!stmt) throw new Error(id);
    if (stmt.form === 'relation') return stmt.right;
    if (stmt.form === 'expression') return stmt.body;
    throw new Error(id);
  };
  t.equal(realnessOf(rootOf('real'), ctx), 'real');
  t.equal(realnessOf(rootOf('abs'), ctx), 'real', 'a real function of z is real');
  t.equal(realnessOf(rootOf('never'), ctx), 'never-real', 'its imaginary part is always 1');
  t.equal(realnessOf(rootOf('partial'), ctx), 'partial', 'complex from real inputs only');
  t.equal(realnessOf(rootOf('viadef'), ctx), 'partial', 'through a partial definition');
  t.equal(realnessOf(rootOf('cz'), ctx), 'complex', 'reads the view’s complex variable');
  t.equal(realnessOf(rootOf('ca'), ctx), 'complex', 'reads a complex definition');
  t.end();
});

test('realness: drawable rows for partial values (D30 §4, §7)', t => {
  const r = run({
    curve: 'y = csqrt(x)',
    bare: 'csqrt(x)',
    flipped: 'x = csqrt(y)',
    field: 'csqrt(x * y)',
    implicit: 'csqrt(x) = csqrt(y)',
    param: '{ (t, csqrt(t)) : -1 <= t <= 1 }',
    never: 'y = x + 1i',
  });
  const curve = drawable(r, 'curve');
  t.equal(curve.kind, 'explicit-curve');
  t.equal(
    curve.reason,
    '`y = …` with a real right-hand side in x, drawn where it is real',
    'the reason says it is drawn where real'
  );
  t.equal(drawable(r, 'bare').kind, 'explicit-curve', 'a bare partial value in x');
  t.equal(drawable(r, 'flipped').kind, 'explicit-curve', 'x = … over y');
  t.equal(drawable(r, 'field').kind, 'scalar-field', 'partial over both axes is a scalar field');
  t.equal(drawable(r, 'implicit').kind, 'implicit-curve', 'an equation drawn where real');
  t.equal(drawable(r, 'param').kind, 'parametric-curve', 'partial coordinates');
  for (const id of ['curve', 'bare', 'flipped', 'field', 'implicit', 'param']) {
    const infos = r.diagnostics.filter(
      d => d.cellId === id && d.severity === 'info' && d.phase === 'type'
    );
    t.equal(infos.length, 1, `${id}: one type info`);
    // `csqrt(x) - csqrt(y)` can be real where neither side is (both
    // imaginary and equal), so the equation's info does not say those
    // points are dropped (ticket 0211).
    t.match(
      infos[0]?.message ?? '',
      id === 'implicit'
        ? /csqrt\(.*\)` may not be real.*; `.*` is drawn where it is real$/
        : /csqrt\(.*\)` may not be real.*; those points are not drawn$/
    );
    t.notOk(
      r.diagnostics.some(d => d.cellId === id && d.severity === 'error'),
      `${id}: no error`
    );
  }
  const never = r.diagnostics.filter(d => d.cellId === 'never' && d.severity === 'error');
  t.deepEqual(
    never.map(d => d.code),
    ['never-real'],
    'y = x + i says the right-hand side is never real'
  );
  t.end();
});

/** Run a curve kernel (generated, and the reference interpreter) at `xs`. */
function curveSamples(source: string, xs: number[]): { gen: number[]; ref: number[] } {
  const reg = registry();
  const ctx = { registry: reg };
  const compiled = compileProgram(input({ c: source }), ctx);
  const planned = analyzeAndPlan(input({ c: source }), ctx);
  const gen = instantiateKernels(compiled.value, reg).kernels;
  const ref = referenceKernels(planned.value.plan, planned.value.program, ctx);
  const sample = (k: Readonly<Record<string, StageKernel>>) => {
    const entry = Object.entries(k).find(([, v]) => v.kind === 'sample');
    if (!entry || entry[1].kind !== 'sample') throw new Error('no curve kernel');
    const run = entry[1].run;
    return xs.map(x => run(x, new Float64Array(8)));
  };
  return { gen: sample(gen), ref: sample(ref) };
}

test('realness: a partial curve is NaN (not drawn) where it is not real, on both evaluators', t => {
  const xs = [-4, -1, -1e-24, 0, 1, 4];
  const { gen, ref } = curveSamples('y = csqrt(x)', xs);
  const want = [NaN, NaN, NaN, 0, 1, 2];
  t.deepEqual(gen, want, 'generated kernel: √x for x ≥ 0, a gap for x < 0');
  t.deepEqual(ref, want, 'reference interpreter: the same');
  const sq = curveSamples('y = csqrt(x)^2', [-4, -2, 0, 3]);
  t.deepEqual(
    sq.gen.map(v => Math.round(v * 1e9) / 1e9),
    [-4, -2, 0, 3],
    'csqrt(x)^2 is x everywhere'
  );
  t.deepEqual(
    sq.ref.map(v => Math.round(v * 1e9) / 1e9),
    [-4, -2, 0, 3],
    'on both evaluators'
  );
  t.end();
});

test('realness: codegen applies the marker once, at the root, and leaves real code alone', t => {
  const reg = registry();
  const compiled = compileProgram(
    input({ real: 'y = sin(x)', curve: 'y = csqrt(x)', field: 'csqrt(x * y)', rfield: 'x * y' }),
    { registry: reg }
  ).value;
  const code = Object.values(compiled.code);
  const js = code.flatMap(c => (c.kind === 'js' ? [c.source] : []));
  const wgsl = code.flatMap(c => (c.kind === 'wgsl' ? [c.module] : []));
  t.ok(js.includes('(t, u) => {\n  return sin(t);\n}'), 'y = sin(x) keeps its real code');
  t.ok(
    // The complex signature the type phase chose is called by its binding (ticket 0211).
    js.some(
      s => s.includes('const $w = csqrt$complex(t);') && s.includes('<= 1e-9 * Math.abs($w.re)')
    ),
    'a partial curve tests its sample with the JS τ'
  );
  t.ok(
    wgsl.some(m => m.includes('select(3.4028234e38, versiera_w.x, abs(versiera_w.y) <= 0.0001')),
    'a partial field returns the f32 maximum where not real'
  );
  t.ok(
    wgsl.some(m =>
      m.includes('fn versiera_field(p: vec2<f32>) -> f32 {\n  return (p.x * p.y);\n}')
    ),
    'a real field keeps its real code'
  );
  t.end();
});

test('realness: a cell mapped by display.axes draws where real (0213 × 0388)', t => {
  // `q = csqrt(p)` on the screen ["p", "q"] is the α-renamed `y = csqrt(x)`:
  // the realness rows must read the cell's screen, not the view's axes.
  const reg = registry();
  const ctx = { registry: reg };
  const cells: CellInput[] = [{ id: 'c', source: 'q = csqrt(p)', axes: ['p', 'q'] }];
  const program = { cells, axes: ['x', 'y'], complex: 'z' };
  const r = analyze(program, ctx);
  t.deepEqual(
    r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error'),
    [],
    'no errors'
  );
  const d = drawable(r, 'c');
  t.equal(d.kind, 'explicit-curve', 'an explicit curve');
  if (d.kind === 'explicit-curve') {
    t.equal(d.independent, 'axis:c/p', 'sampled along the cell-scoped p');
    t.equal(d.dependent, 'axis:c/q', 'q is the dependent');
    t.ok(d.reason.includes('drawn where it is real'), `reason says so: ${d.reason}`);
  }
  const compiled = compileProgram(program, ctx);
  const planned = analyzeAndPlan(program, ctx);
  const sample = (k: Readonly<Record<string, StageKernel>>) => {
    const entry = Object.entries(k).find(([, v]) => v.kind === 'sample');
    if (!entry || entry[1].kind !== 'sample') throw new Error('no curve kernel');
    const run = entry[1].run;
    return [-4, -1, 0, 1, 4].map(x => run(x, new Float64Array(8)));
  };
  const want = [NaN, NaN, 0, 1, 2];
  t.deepEqual(sample(instantiateKernels(compiled.value, reg).kernels), want, 'generated kernel');
  t.deepEqual(
    sample(referenceKernels(planned.value.plan, planned.value.program, ctx)),
    want,
    'reference interpreter'
  );
  t.end();
});
