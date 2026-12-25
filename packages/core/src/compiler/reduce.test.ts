/**
 * Ticket 1010 (D53 §6): bounded `sum(body, k in a..b)` and
 * `prod(body, k in a..b)`, from the parser to the JS and WGSL loops.
 */

import test from 'tape';
import type { ParserError } from '../parser/error.js';
import type { CellInput } from '../analysis/input.js';
import { limitMessage } from '../analysis/limits.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { REDUCE_MAX, REDUCE_ONCE_MAX } from '../analysis/type.js';
import type { SymbolId } from '../analysis/symbols.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { createMath } from '../api/math.js';
import { createMath as createSafeMath } from '../api/safe.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';
import { serialize } from '../parser/serialize.js';
import { isReduceNode } from '../parser/ast.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import { compileProgram } from './program.js';
import type { CompiledPlan } from './stage-codegen.js';
import { emitReduceLoop } from './stage-codegen.js';
import { toLatex } from './latex.js';
import { parseWgsl } from './wgsl-interpreter.js';
import { kernelBindings } from '../evaluator/kernels.js';

const ctx = { registry: composeRegistry([]) };

const ast = (src: string) => parse(tokenize(src));
const expr = (src: string) => {
  const a = ast(src);
  return a.type === 'ExpressionStatement' ? a.expression : a;
};

function compile(cells: CellInput[], simplify = true) {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z', options: { simplify } }, ctx);
  return {
    compiled: r.value,
    diagnostics: r.diagnostics,
    errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
  };
}

function instantiate(source: string): (...args: unknown[]) => unknown {
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return new Function(...names, `return ${source};`)(...names.map(n => bindings[n]));
}

/** Slots with sliders at `values` (else their defaults), derived slots computed. */
function slots(compiled: CompiledPlan, values: Record<string, number> = {}): Float64Array {
  const { plan, code } = compiled;
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  for (const s of plan.slots) {
    if (s.source.kind === 'slider') {
      const name = s.source.symbol.replace(/^def:/, '');
      u[offsets[s.id]] = values[name] ?? s.source.default;
    }
  }
  for (const stage of plan.stages) {
    const c = code[stage.id];
    if (stage.kind === 'cpu-uniforms' && c.kind === 'js') instantiate(c.source)(u);
  }
  return u;
}

/** The drawn curve's JS kernel `(t, u) => number` for a cell. */
function curve(compiled: CompiledPlan, cellId: string): (t: number, u: Float64Array) => number {
  const id = compiled.plan.cells[cellId].stages[0];
  const code = compiled.code[id];
  if (code.kind !== 'js') throw new Error(`${cellId} is not a CPU stage`);
  return instantiate(code.source) as (t: number, u: Float64Array) => number;
}

function wgslOf(compiled: CompiledPlan, cellId: string): string {
  const id = compiled.plan.cells[cellId].stages[0];
  const code = compiled.code[id];
  if (code.kind !== 'wgsl') throw new Error(`${cellId} is not a GPU stage`);
  return code.module;
}

/** Every reduce node in the program's cells and definitions. */
function reduces(compiled: CompiledPlan): string[] {
  return Object.values(compiled.plan.nodes)
    .filter(n => n.op === 'reduce')
    .map(n => n.text);
}

// ---------------------------------------------------------------------------
// Parser, serialize, hash, LaTeX, free names

test('sum/prod: parse to a Reduce node and serialize back', t => {
  for (const src of [
    'sum(k ** 2, k in 1..n)',
    'prod(1 + x / k, k in 1..10)',
    'sum(sum(j * k, j in 0..k), k in 0..3)',
    '4 / pi * sum(sin((2 * k - 1) * t) / (2 * k - 1), k in 1..N)',
  ]) {
    const a = ast(src);
    t.equal(serialize(ast(serialize(a))), serialize(a), `${src} round-trips`);
    t.equal(ast(serialize(a)).hash, a.hash, `${src}: the reparsed hash is the same`);
  }
  const r = expr('sum(k, k ∈ 0..3)');
  t.ok(isReduceNode(r), 'a call of sum with a binding is a Reduce node');
  t.equal(serialize(r), 'sum(k, k in 0..3)', '∈ serializes as in');
  t.end();
});

test('sum/prod: hashes tell the operator, the body, the index and the range apart', t => {
  const h = (s: string) => expr(s).hash;
  t.notEqual(h('sum(k, k in 1..3)'), h('prod(k, k in 1..3)'), 'sum vs prod');
  t.notEqual(h('sum(k, k in 1..3)'), h('sum(k, k in 1..4)'), 'the range');
  t.notEqual(h('sum(k, k in 1..3)'), h('sum(j, j in 1..3)'), 'the index name');
  t.notEqual(h('sum(k, k in 1..3)'), h('sum(k + 1, k in 1..3)'), 'the body');
  t.equal(h('sum(k, k in 1..3)'), h('sum(k,k in 1 .. 3)'), 'whitespace does not count');
  t.end();
});

test('sum/prod: parse errors', t => {
  const code = (src: string) => {
    try {
      ast(src);
      return '';
    } catch (e) {
      return (e as ParserError).code;
    }
  };
  t.equal(code('f(x, k in 1..2)'), 'in-outside-sum', 'a binding in another call');
  t.equal(code('sum(k, j, k in 1..2)'), 'sum-form', 'three arguments');
  t.equal(code('sum(k in 1..2, k)'), 'sum-form', 'the binding first');
  t.equal(code('sum(k, k in 1..2, k > 1)'), '', 'a condition after the binding (ticket 1344)');
  t.equal(code('sum(k, k in a)'), '', 'a name for a domain parses (ticket 1342)');
  t.equal(code('sum(1, i in 1..3)'), 'i-taken', '`i` cannot be an index');
  t.equal(code('sum(x)'), '', 'sum without a binding is an ordinary call');
  t.end();
});

test('sum/prod: the index is bound in the body only', t => {
  t.deepEqual(
    [...collectFreeIdentifiers(expr('sum(a * k, k in 1..n)'))].sort(),
    ['a', 'n'],
    'k is not free; the range is read outside'
  );
  t.end();
});

test('sum/prod: LaTeX', t => {
  const tex = (s: string) => toLatex(ast(s), { registry: ctx.registry });
  t.equal(tex('sum(k ** 2, k in 1..n)'), '\\sum_{k=1}^{n} k^{2}', 'a sum');
  t.equal(
    tex('prod(1 + x, k in 0..3)'),
    '\\prod_{k=0}^{3} \\left(1 + x\\right)',
    'a sum body is parenthesized'
  );
  t.equal(
    tex('2 * sum(k, k in 1..n)'),
    '2 \\left(\\sum_{k=1}^{n} k\\right)',
    'a sum as a factor is parenthesized'
  );
  t.end();
});

test('sum/prod: the CAS simplifies inside the body only', t => {
  const math = createMath();
  t.equal(
    serialize(math.simplify(math.parse('sum(3 * k - k, k in 1..n)'))),
    'sum(2 * k, k in 1..n)',
    'like terms combine inside'
  );
  t.equal(
    serialize(math.simplify(math.parse('x * sum(k, k in 1..n) + x * sum(k, k in 1..n)'))),
    '2 * x * sum(k, k in 1..n)',
    'two equal sums are like terms; nothing is expanded'
  );
  t.end();
});

// ---------------------------------------------------------------------------
// Analysis

test('sum/prod: an all-constant sum folds to a number', t => {
  const { compiled, errors } = compile([
    { id: 'a', source: 'a := sum(1 / k ** 2, k in 1..4)' },
    { id: 'c', source: 'y = x + a' },
  ]);
  t.deepEqual(errors, []);
  t.deepEqual(reduces(compiled), [], 'no reduce node is left');
  const f = curve(compiled, 'c');
  t.ok(Math.abs(f(0, slots(compiled)) - (1 + 1 / 4 + 1 / 9 + 1 / 16)) < 1e-12, 'its value');
  t.end();
});

test('sum/prod: empty ranges give 0 and 1', t => {
  const { compiled, errors } = compile([
    { id: 'n', source: 'n := 0', slider: { min: -5, max: 5, step: 1 } },
    { id: 's', source: 'y = x + sum(k, k in 1..n)' },
    { id: 'p', source: 'y = x + prod(k, k in 1..n)' },
  ]);
  t.deepEqual(errors, []);
  const u = slots(compiled);
  t.equal(curve(compiled, 's')(2, u), 2, 'an empty sum is 0');
  t.equal(curve(compiled, 'p')(2, u), 3, 'an empty product is 1');
  const u3 = slots(compiled, { n: 3 });
  t.equal(curve(compiled, 's')(2, u3), 8, '1 + 2 + 3');
  t.equal(curve(compiled, 'p')(2, u3), 8, '1 · 2 · 3');
  t.end();
});

test('sum/prod: a slider bound is uniform; a per-sample body is a loop in the stage', t => {
  const { compiled, errors, diagnostics } = compile([
    { id: 'N', source: 'N := 3', slider: { min: 1, max: 1000, step: 1 } },
    { id: 'S', source: 'S(t) := 4 / pi * sum(sin((2 * k - 1) * t) / (2 * k - 1), k in 1..N)' },
    { id: 'c', source: 'y = S(x)' },
  ]);
  t.deepEqual(errors, []);
  const stage = compiled.plan.stages.find(s => s.id === compiled.plan.cells.c.stages[0])!;
  t.equal(stage.kind, 'cpu-sample-curve');
  t.deepEqual(
    'triggers' in stage ? stage.triggers.map(tr => tr.kind).sort() : [],
    ['uniform', 'view'],
    'dragging N re-runs the curve as any slider does'
  );
  const f = curve(compiled, 'c');
  const square = (t: number, n: number) => {
    let s = 0;
    for (let k = 1; k <= n; k++) s += Math.sin((2 * k - 1) * t) / (2 * k - 1);
    return (4 / Math.PI) * s;
  };
  for (const n of [1, 3, 50]) {
    const u = slots(compiled, { N: n });
    t.ok(Math.abs(f(0.7, u) - square(0.7, n)) < 1e-12, `N = ${n}`);
  }
  t.ok(
    diagnostics.some(
      d => d.cellId === 'c' && /its sum over k in 1\.\.N runs as a loop/.test(d.message)
    ),
    'the plan says the sum runs as a loop'
  );
  t.end();
});

test('sum/prod: a uniform sum is a derived slot computed on the CPU', t => {
  const { compiled, errors } = compile([
    { id: 'N', source: 'N := 10', slider: { min: 1, max: 1000, step: 1 } },
    { id: 'c', source: 'y = x * sum(1 / k ** 2, k in 1..N)' },
  ]);
  t.deepEqual(errors, []);
  t.ok(
    compiled.plan.stages.some(s => s.kind === 'cpu-uniforms'),
    'the sum is computed once per slider change'
  );
  let expected = 0;
  for (let k = 1; k <= 10; k++) expected += 1 / k ** 2;
  t.ok(Math.abs(curve(compiled, 'c')(2, slots(compiled)) - 2 * expected) < 1e-12);
  t.end();
});

test('sum/prod: (-1)^k with a whole-number index is real', t => {
  const { compiled, errors, diagnostics } = compile([
    { id: 'n', source: 'n := 4', slider: { min: 0, max: 40, step: 1 } },
    { id: 'c', source: 'y = sum((-1) ** k * x ** (2 * k), k in 0..n)' },
  ]);
  t.deepEqual(errors, []);
  t.notOk(
    diagnostics.some(d => d.cellId === 'c' && /real only/.test(d.message)),
    'no realness note: k is a whole number'
  );
  const f = curve(compiled, 'c');
  const u = slots(compiled);
  for (const x of [-0.9, 0.3, 1.5]) {
    let s = 0;
    for (let k = 0; k <= 4; k++) s += (-1) ** k * x ** (2 * k);
    t.ok(Math.abs(f(x, u) - s) < 1e-12, `x = ${x}`);
  }
  t.end();
});

test('sum/prod: nested sums, the inner range reading the outer index', t => {
  const { compiled, errors } = compile([
    { id: 'c', source: 'y = sum(sum(j * k * x, j in 0..k), k in 0..3)' },
  ]);
  t.deepEqual(errors, []);
  let s = 0;
  for (let k = 0; k <= 3; k++) for (let j = 0; j <= k; j++) s += j * k;
  t.equal(curve(compiled, 'c')(2, slots(compiled)), 2 * s);
  t.end();
});

test('sum/prod: a function with a sum composed with itself keeps each loop its own', t => {
  const { compiled, errors } = compile([
    { id: 'f', source: 'f(t) := sum(t * k + k ** 2, k in 1..3)' },
    { id: 'c', source: 'y = f(f(x))' },
  ]);
  t.deepEqual(errors, []);
  const f = (t: number) => {
    let s = 0;
    for (let k = 1; k <= 3; k++) s += t * k + k ** 2;
    return s;
  };
  t.equal(curve(compiled, 'c')(0.5, slots(compiled)), f(f(0.5)));
  t.end();
});

test('sum/prod: errors and limits', t => {
  const errorOf = (source: string) => compile([{ id: 'c', source }]).errors;
  const codeOf = (source: string) =>
    compile([{ id: 'c', source }]).diagnostics.find(d => d.severity === 'error')?.code;
  // A step is a range's own (D53 §2, ticket 1369); a step of 0 is an error.
  t.deepEqual(errorOf('y = sum(k, k in 0..9..3)'), [], 'a step is allowed');
  t.equal(codeOf('y = sum(k, k in 0..9..0)'), 'zero-step');
  t.equal(codeOf('y = prod(k, k in 0..9..(1 - 1))'), 'zero-step', 'a step that folds to 0');
  t.deepEqual(errorOf('y = sum(k, k in 1..x)'), [], 'a range may read x (ticket 1364)');
  t.deepEqual(errorOf('sum(k, k in 1..re(z))'), [], 'or the complex variable');
  t.equal(codeOf('y = sum(k, k in 1..z)'), 'complex-value');
  t.equal(
    errorOf(`y = sum(k * x, k in 1..${REDUCE_MAX + 1})`)[0],
    limitMessage('long-sum', `this sum runs ${REDUCE_MAX + 1} terms`)
  );
  t.equal(
    codeOf(`y = sum(k * x, k in 1..${REDUCE_MAX + 1})`),
    'not-supported',
    'a long sum is a limit'
  );
  t.equal(
    codeOf(`{ (t, sum(k * t, k in 1..${REDUCE_MAX + 1})) : 0 <= t <= 1 }`),
    'not-supported',
    'along a curve too'
  );
  t.equal(codeOf(`y = sum(k, k in 1..${REDUCE_ONCE_MAX + 1})`), 'not-supported');
  t.deepEqual(errorOf(`y = x + sum(k, k in 1..${REDUCE_MAX})`), [], 'the cap itself is allowed');
  t.equal(codeOf('y = sum(sum(k, k in 1..2), k in 1..3)'), 'name-twice', 'no shadowing');
  t.deepEqual(
    errorOf('y = x + sum(x, x in 1..3)'),
    [],
    'an index may be an axis name (ticket 1399)'
  );
  t.equal(codeOf('y = prod(k > 1, k in 1..3)'), 'number-needed', 'a boolean body is an error');
  t.equal(codeOf('y = sum(k, k in 1..i)'), 'complex-value');
  t.equal(codeOf('y = sum(x)'), 'wrong-argument');
  t.end();
});

test('sum/prod: the cap makes a long slider range NaN', t => {
  const { compiled, errors } = compile([
    { id: 'N', source: 'N := 3', slider: { min: 1, max: 1e6, step: 1 } },
    { id: 'c', source: 'y = x + sum(sin(k * x), k in 1..N)' },
  ]);
  t.deepEqual(errors, []);
  const f = curve(compiled, 'c');
  t.ok(Number.isFinite(f(1, slots(compiled, { N: REDUCE_MAX }))), `${REDUCE_MAX} terms run`);
  t.ok(Number.isNaN(f(1, slots(compiled, { N: REDUCE_MAX + 1 }))), 'one more is NaN');
  t.end();
});

test('1365: a sum computed once runs a million terms', t => {
  const N = 1e6;
  // ζ(2) − Σ_{k ≤ N} 1/k² is 1/N − 1/(2N²) + …
  const want = Math.PI ** 2 / 6 - 1 / N + 1 / (2 * N * N);
  const value = (cells: CellInput[], set: Record<string, number> = {}) => {
    const { compiled, errors } = compile(cells);
    t.deepEqual(errors, [], cells.at(-1)!.source);
    const ev = createEvaluator(compiled, { registry: composeRegistry([]) });
    for (const [name, v] of Object.entries(set)) ev.setUniform(`def:${name}` as SymbolId, v);
    const out = ev.run(ev.all(), {
      ranges: { ['axis:x' as SymbolId]: [-1, 1], ['axis:y' as SymbolId]: [-1, 1] },
    });
    return out.sets[compiled.plan.cells.c.stages.at(-1)!]?.ys[0] ?? NaN;
  };
  const near = (v: number, w: number, what: string) =>
    t.ok(Math.abs(v - w) < 1e-9 * Math.abs(w), `${what}: ${v}`);
  near(value([{ id: 'c', source: `(0, sum(1 / k^2, k in 1..${N}))` }]), want, 'constant');
  const n = { id: 'N', source: 'N := 3', slider: { min: 1, max: 2e6, step: 1 } };
  const c = { id: 'c', source: '(0, sum(1 / k^2, k in 1..N))' };
  near(value([n, c], { N }), want, 'to a slider');
  near(value([n, { ...c, source: '(0, re(sum((1 + i) / k^2, k in 1..N)))' }], { N }), want, 'ℂ');
  t.ok(Number.isNaN(value([n, c], { N: REDUCE_ONCE_MAX + 1 })), 'past its cap, no value');
  t.end();
});

test('1365: a constant sum is what the loop gives, whatever its term holds', t => {
  // The constant interpreter reads the term once, into closures: each of
  // these against the same sum with its ends read from sliders.
  for (const term of [
    '1 / k^2',
    'sin(k) * exp(-k / 10) + 2',
    'if(k > 4, k, -k)',
    'k * [3, 1, 4, 1, 5, 9, 2, 6, 5, 3][k]',
    'sum(j * k, j in 0..k)',
    're(sqrt(3 - k))',
    're(exp(i * k) / (k + i))',
    'max(k, 5) + min(k, 2)',
    'abs(k - 5)^(1/3) + M * k',
    '(-1)^k / (2 * k + 1)',
  ]) {
    const of = (cells: CellInput[], range: string) => {
      const { compiled, errors } = compile([
        { id: 'm', source: 'M := 2^(1/2)' },
        ...cells,
        { id: 'c', source: `y = sum(${term}, k in ${range})` },
      ]);
      t.deepEqual(errors, [], term);
      return curve(compiled, 'c')(0, slots(compiled, { a: 1, b: 9 }));
    };
    const folded = of([], '1..9');
    const run = of(
      [
        { id: 'a', source: 'a := 1', slider: { min: 0, max: 9 } },
        { id: 'b', source: 'b := 9', slider: { min: 0, max: 9 } },
      ],
      'a..b'
    );
    t.ok(
      Math.abs(folded - run) <= 1e-12 * Math.max(1, Math.abs(run)),
      `${term}: ${folded}, ${run}`
    );
  }
  t.end();
});

// ---------------------------------------------------------------------------
// Complex bodies, CPU and GPU

test('sum/prod: a complex sum on the GPU (WGSL) and the CPU (JS, reference)', t => {
  const cells: CellInput[] = [
    { id: 'n', source: 'n := 6', slider: { min: 0, max: 50, step: 1 } },
    { id: 'c', source: 'sum(z ** k / k, k in 1..n)' },
  ];
  const { compiled, errors } = compile(cells);
  t.deepEqual(errors, []);
  const module = wgslOf(compiled, 'c');
  t.match(module, /for \(var _i0 = 0u; _i0 < _n0; _i0 = _i0 \+ 1u\)/, 'a WGSL loop');
  t.match(module, /\(U\.\w+ - _a0\)/, 'its end reads the slider uniform');
  const shader = parseWgsl(module);
  const series = (x: number, y: number, n: number) => {
    let re = 0;
    let im = 0;
    let pr = 1;
    let pi = 0;
    for (let k = 1; k <= n; k++) {
      [pr, pi] = [pr * x - pi * y, pr * y + pi * x];
      re += pr / k;
      im += pi / k;
    }
    return { re, im };
  };
  const slot = compiled.plan.slots.find(s => s.source.kind === 'slider')!.id;
  for (const n of [0, 1, 6]) {
    const w = shader.call('versiera_field', [{ x: 0.4, y: -0.3 }], { [slot]: n }) as {
      x: number;
      y: number;
    };
    const want = series(0.4, -0.3, n);
    t.ok(Math.abs(w.x - want.re) < 1e-9 && Math.abs(w.y - want.im) < 1e-9, `GPU, n = ${n}`);
  }

  // The same sum drawn on the CPU: its real part along the x axis.
  const cpu = compile([
    cells[0],
    { id: 'r', source: 'y = re(sum((x + 0.5 * i) ** k / k, k in 1..n))' },
  ]);
  t.deepEqual(cpu.errors, []);
  const f = curve(cpu.compiled, 'r');
  const u = slots(cpu.compiled);
  t.ok(Math.abs(f(0.4, u) - series(0.4, 0.5, 6).re) < 1e-12, 'CPU, generated JS');
  t.end();
});

test('sum/prod: the reference interpreter agrees with the generated JS', async t => {
  const { analyzeAndPlan } = await import('../analysis/analyze.js');
  const input = {
    cells: [
      { id: 'N', source: 'N := 7', slider: { min: 1, max: 100, step: 1 } },
      { id: 'c', source: 'y = prod(1 + x / k, k in 1..N) - sum(cos(k * x) / k, k in 2..N)' },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const planned = analyzeAndPlan(input, ctx);
  const { compiled } = compile(input.cells);
  const kernels = referenceKernels(planned.value.plan, planned.value.program, ctx);
  const id = planned.value.plan.cells.c.stages[0];
  const kernel = kernels[id];
  const u = slots(compiled);
  const f = curve(compiled, 'c');
  if (kernel.kind !== 'sample') return t.fail('a sample kernel');
  for (const x of [-1.3, 0.2, 2.5]) {
    t.ok(Math.abs(kernel.run(x, u) - f(x, u)) < 1e-12, `x = ${x}`);
  }
  t.end();
});

test('sum/prod: a complex sum on JS accumulates two numbers (ticket 0980)', async t => {
  const { analyzeAndPlan } = await import('../analysis/analyze.js');
  const cases = [
    'y = re(sum((x + 0.5 * i) ** k / k, k in 1..n))',
    'y = im(prod(1 + (x + i) / k, k in 1..n))',
    // A complex slot boxed for `exp` inside the loop and again after it.
    'y = re(sum(exp(w * k * x), k in 1..n) * exp(w * x))',
  ];
  for (const source of cases) {
    const input = {
      cells: [
        { id: 'n', source: 'n := 6', slider: { min: 0, max: 50, step: 1 } },
        { id: 'w', source: 'w := 0.2 + 0.1 * n * i' },
        { id: 'c', source },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    };
    const { compiled, errors } = compile(input.cells);
    t.deepEqual(errors, [], source);
    const id = compiled.plan.cells.c.stages[0];
    const code = compiled.code[id];
    if (code.kind !== 'js') return t.fail('a CPU stage');
    t.match(code.source, /let _r0\$re = [01], _r0\$im = 0;/, `${source}: two accumulators`);
    t.doesNotMatch(code.source, /let _r0 = \{/, `${source}: no boxed accumulator`);
    const planned = analyzeAndPlan(input, ctx);
    const kernel = referenceKernels(planned.value.plan, planned.value.program, ctx)[id];
    if (kernel.kind !== 'sample') return t.fail('a sample kernel');
    const f = curve(compiled, 'c');
    for (const n of [0, 1, 6]) {
      const u = slots(compiled, { n });
      for (const x of [-0.7, 0.3, 1.1]) {
        t.ok(
          Object.is(kernel.run(x, u), f(x, u)),
          `${source}: n = ${n}, x = ${x}, as the reference`
        );
      }
    }
  }
  t.end();
});

test('sum/prod: emitReduceLoop writes a loop with its accumulator', t => {
  const loop = emitReduceLoop({
    target: 'js-eval',
    reducer: 'prod',
    type: 'real',
    n: 2,
    start: '1',
    end: 'u_N',
    step: '1',
    body: ['const _t0 = _k2 * t;'],
    update: '(_r2 * _t0)',
    guards: [],
  });
  t.equal(loop.lines[0], 'let _r2 = 1;', 'a product starts at 1');
  t.deepEqual(loop.guards, []);
  const wgsl = emitReduceLoop({
    target: 'wgsl',
    reducer: 'sum',
    type: 'complex',
    n: 0,
    start: '0.0',
    end: 'U.u_n',
    step: '1.0',
    body: [],
    update: '(_r0 + _k0)',
    guards: ['(x >= 0.0)'],
  });
  t.equal(wgsl.lines[0], 'var _r0: vec2<f32> = vec2<f32>(0.0, 0.0);');
  t.deepEqual(wgsl.guards, ['_in0', '_ok0'], 'the range and the terms guard the value');
  t.end();
});

test('sum/prod: reduce nodes stay whole through the CAS pass', t => {
  const a = compile([{ id: 'c', source: 'y = sum(x * k + x * k, k in 1..3)' }], true);
  const b = compile([{ id: 'c', source: 'y = sum(x * k + x * k, k in 1..3)' }], false);
  t.deepEqual(a.errors, []);
  const u = slots(a.compiled);
  t.equal(curve(a.compiled, 'c')(1.5, u), curve(b.compiled, 'c')(1.5, slots(b.compiled)));
  t.equal(curve(a.compiled, 'c')(1.5, u), 18);
  t.equal(reduces(a.compiled).length, 1, 'still one loop: nothing unrolled');
  t.end();
});

// ---------------------------------------------------------------------------
// The facade: createMath().compile / .evaluate / .code (ticket 1012)

test('1012: compile and evaluate a sum, jit and safe', t => {
  for (const [name, math] of [
    ['jit', createMath()],
    ['safe', createSafeMath()],
  ] as const) {
    t.equal(math.compile('sum(k * x, k in 1..3)')({ x: 2 }), 12, `${name}: the ticket's example`);
    t.equal(math.evaluate('sum(k * x, k in 1..3)', { x: 2 }), 12, `${name}: evaluate`);
    t.equal(math.evaluate('sum(k, k in 1..0)'), 0, `${name}: an empty sum is 0`);
    t.equal(math.evaluate('prod(k, k in 1..0)'), 1, `${name}: an empty product is 1`);
    t.equal(
      math.evaluate('sum(k, k in 0.5..3.7)'),
      8,
      `${name}: the members are 0.5, 1.5, 2.5, 3.5 (D53 §2, ticket 1369)`
    );
    t.equal(
      math.compile('re(sum((x * i) ** k, k in 0..4))')({ x: 0.5 }),
      1 - 0.25 + 0.0625,
      `${name}: a complex body`
    );
    t.ok(
      Number.isNaN(math.compile('sum(sqrt(x - k), k in 1..3)')({ x: 2 })),
      `${name}: a sum that is not real is NaN, as a curve leaves it out`
    );
    const n = math.compile('sum(1, k in 1..n)');
    t.equal(n({ n: REDUCE_MAX }), REDUCE_MAX, `${name}: ${REDUCE_MAX} terms run`);
    const most = REDUCE_ONCE_MAX;
    t.equal(n({ n: most }), most, `${name}: ${most} terms run`);
    t.ok(Number.isNaN(n({ n: most + 1 })), `${name}: one more is NaN`);
    t.equal(
      math.evaluate('sum(sum(j * k, j in 0..k), k in 0..3)'),
      25,
      `${name}: nested, the inner range reading the outer index`
    );
  }
  const math = createMath();
  math.define('f(t) := sum(t * k + k ** 2, k in 1..3)');
  t.equal(math.evaluate('f(f(0.5))'), 6 * (6 * 0.5 + 14) + 14, 'a defined function with a sum');
  t.end();
});

test('1012: the facade and the plot agree on the same sums', t => {
  // The plot path (compileProgram's generated JS) and the facade's two
  // evaluators, on sums with a slider end, at several slider values.
  const sources = [
    'sum(sin((2 * k - 1) * x) / (2 * k - 1), k in 1..n)',
    'sum((-1) ** k * x ** (2 * k), k in 0..n)',
    'x * prod(1 - x ** 2 / k ** 2, k in 1..n)',
    're(sum((x + 0.5 * i) ** k / k, k in 1..n))',
    'im(prod(1 + (x + i) / k, k in 1..n))',
    'sum(sqrt(x - k), k in 1..n)',
    'sum(sum(j * x, j in 0..k), k in 0..n)',
    'sum(k, k in 1..n) + x',
  ];
  const jit = createMath();
  const safe = createSafeMath();
  for (const source of sources) {
    const { compiled, errors } = compile([
      { id: 'n', source: 'n := 3', slider: { min: -2, max: 100, step: 1 } },
      { id: 'c', source: `y = ${source}` },
    ]);
    t.deepEqual(errors, [], source);
    const plot = curve(compiled, 'c');
    const f = jit.compile(source);
    let bad = 0;
    for (const n of [-1, 0, 1, 4, 9]) {
      const u = slots(compiled, { n });
      for (const x of [-0.7, 0.3, 1.1, 4.5]) {
        const want = plot(x, u);
        const same = (v: number) =>
          Object.is(v, want) || Math.abs(v - want) <= 1e-12 * Math.max(1, Math.abs(want));
        if (!same(f({ x, n })) || !same(safe.evaluate(source, { x, n }))) bad++;
      }
    }
    t.equal(bad, 0, `${source}: jit and safe give the plot's values`);
  }
  t.end();
});

test("1012: the facade reports a written sum's errors as the plot does", t => {
  const jit = createMath();
  const safe = createSafeMath();
  const message = (f: () => unknown) => {
    try {
      f();
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  for (const source of [
    'sum(k, k in 0..9..0)',
    'prod(k, k in 0..9..0)',
    `sum(k, k in 1..${REDUCE_ONCE_MAX + 1})`,
    'sum(sum(k, k in 1..2), k in 1..3)',
    'prod(k > 1, k in 1..3)',
    'sum(k, k in 1..i)',
  ]) {
    const [plot] = compile([{ id: 'c', source: `y = x + ${source}` }]).errors;
    t.ok(plot, `${source}: the plot reports it`);
    t.equal(
      message(() => jit.evaluate(source)),
      plot,
      `${source}: jit`
    );
    t.equal(
      message(() => safe.evaluate(source)),
      plot,
      `${source}: safe`
    );
  }
  t.equal(jit.evaluate(`sum(1, k in 1..${REDUCE_MAX})`), REDUCE_MAX, 'the cap itself is allowed');
  const most = REDUCE_ONCE_MAX;
  for (const math of [jit, safe]) {
    t.equal(
      message(() => math.evaluate(`sum(k, k in 1..${most + 1})`)),
      limitMessage('long-sum', `this sum runs ${most + 1} terms`)
    );
  }
  t.end();
});

test('1012: math.code writes a sum for JavaScript; the shaders say they have no loop', t => {
  const math = createMath();
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings);
  for (const target of ['js-eval', 'js-runtime'] as const) {
    const code = math.code('sum(k * x, k in 1..n)', { target });
    t.match(
      code,
      /for \(let _i0 = 0; _i0 < _n0; _i0\+\+\) \{ const _k0 = _a0 \+ _i0 \* _h0;/,
      `${target}: a loop over the members a + i*h`
    );
    const run = new Function(...names, 'x', 'n', `return (${code});`);
    t.equal(run(...names.map(n => bindings[n]), 2, 3), 12, `${target}: runs`);
  }
  const complex = math.code('sum(z ** k, k in 0..2)', { constraints: { z: 'complex' } });
  const run = new Function(...names, 'z', `return (${complex});`);
  const w = run(...names.map(n => bindings[n]), { re: 0, im: 1 }) as { re: number; im: number };
  t.ok(Math.abs(w.re - 0) < 1e-12 && Math.abs(w.im - 1) < 1e-12, '1 + i + i² = i');
  t.match(
    math.code('k * x + sum(k * x, k in 1..3) + k * x'),
    /_r0 = \(_r0 \+ \(_k0 \* x\)\)/,
    "an outer temporary of the same text never stands for the loop's term"
  );
  t.end();
});

// ---------------------------------------------------------------------------
// A stepped range (D53 §2, ticket 1369)

/** The ticket's sums: each range, its members' sum. */
const STEPPED: readonly (readonly [string, number])[] = [
  ['0..10..2', 30],
  ['10..1..-3', 22],
  ['3..1', 0],
  ['0.5..3', 4.5],
  ['1..3..0.5', 10],
  ['0..1..0.1', 5.5],
];

test('1369: a stepped sum on the facade, jit and safe, js-eval and js-runtime', t => {
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings);
  for (const [range, want] of STEPPED) {
    const source = `sum(k, k in ${range})`;
    const close = (v: unknown) => typeof v === 'number' && Math.abs(v - want) < 1e-9;
    t.ok(close(createMath().evaluate(source)), `${source} = ${want}: jit`);
    t.ok(close(createSafeMath().evaluate(source)), `${source} = ${want}: safe`);
    for (const target of ['js-eval', 'js-runtime'] as const) {
      const code = createMath().code(`sum(k * x, k in ${range})`, { target });
      const run = new Function(...names, 'x', `return (${code});`);
      t.ok(close(run(...names.map(n => bindings[n]), 1)), `${source}: ${target}`);
    }
  }
  t.equal(createMath().evaluate('prod(k, k in 2..8..3)'), 2 * 5 * 8, 'a stepped product');
  t.equal(
    createMath().compile('sum(1, k in 0..n..h)')({ n: 4, h: 0 }),
    NaN,
    'a step that is 0 when it runs: NaN, never an endless loop'
  );
  t.end();
});

test('1369: a stepped sum in a plot cell, CPU, reference and GPU', async t => {
  const { analyzeAndPlan } = await import('../analysis/analyze.js');
  for (const [range, want] of STEPPED) {
    // On the CPU: a curve whose sum reads x, so that it does not fold.
    const cells = [{ id: 'c', source: `y = sum(x * k, k in ${range})` }];
    const { compiled, errors } = compile(cells);
    t.deepEqual(errors, [], range);
    const u = slots(compiled);
    t.ok(Math.abs(curve(compiled, 'c')(1, u) - want) < 1e-9, `${range}: generated JS`);
    const planned = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
    const kernel = referenceKernels(planned.value.plan, planned.value.program, ctx)[
      planned.value.plan.cells.c.stages[0]
    ];
    if (kernel.kind !== 'sample') return t.fail('a sample kernel');
    t.ok(Math.abs(kernel.run(1, u) - want) < 1e-9, `${range}: the reference interpreter`);
    // A constant sum folds to its value.
    const folded = compile([{ id: 'c', source: `y = x + sum(k, k in ${range})` }]);
    t.ok(
      Math.abs(curve(folded.compiled, 'c')(0, slots(folded.compiled)) - want) < 1e-9,
      `${range}: folded`
    );
    // On the GPU: a complex field, its sum reading z.
    const gpu = compile([{ id: 'f', source: `sum(z * k, k in ${range})` }]);
    t.deepEqual(gpu.errors, [], `${range}: GPU`);
    const shader = parseWgsl(wgslOf(gpu.compiled, 'f'));
    const w = shader.call('versiera_field', [{ x: 1, y: 0 }], {}) as { x: number; y: number };
    t.ok(Math.abs(w.x - want) < 1e-5 && Math.abs(w.y) < 1e-9, `${range}: WGSL`);
  }
  t.end();
});

test('1369: a slider step on the GPU, and at 0', t => {
  const cells: CellInput[] = [
    { id: 'h', source: 'h := 2', slider: { min: -2, max: 2, step: 1 } },
    { id: 'f', source: 'sum(z * k, k in 0..10..h)' },
  ];
  const { compiled, errors } = compile(cells);
  t.deepEqual(errors, []);
  const shader = parseWgsl(wgslOf(compiled, 'f'));
  const slot = compiled.plan.slots.find(s => s.source.kind === 'slider')!.id;
  const at = (h: number) =>
    shader.call('versiera_field', [{ x: 1, y: 0 }], { [slot]: h }) as { x: number; y: number };
  t.equal(at(2).x, 30, 'h = 2');
  t.equal(at(1).x, 55, 'h = 1');
  t.equal(at(-1).x, 0, 'h = -1: 0..10 counts up, so the range is empty');
  t.equal(at(0).x, 3.4028234e38, 'h = 0: the not-drawn marker');
  t.end();
});

test('1369: the index is a whole number only when its start and step are', t => {
  const typeOf = (source: string) => {
    const { compiled, errors } = compile([
      { id: 'n', source: 'n := 4', slider: { min: 0, max: 9, step: 1 } },
      { id: 'c', source },
    ]);
    t.deepEqual(errors, [], source);
    const node = Object.values(compiled.plan.nodes).find(n => n.op === 'reduce');
    return node?.type;
  };
  t.equal(typeOf('y = sum(x * (-1) ** k, k in 0..6..2)'), 'real', 'whole start and step: real');
  t.equal(typeOf('y = sum(x * (-1) ** k, k in 1..n)'), 'real', 'a slider end: still whole');
  t.equal(
    typeOf('y = re(sum(x * (-1) ** k, k in 0.5..3))'),
    'complex',
    '(-1)^0.5 is not real: the index is not whole'
  );
  t.end();
});

test('1369: LaTeX writes a stepped range out', t => {
  const tex = (s: string) => toLatex(ast(s), { registry: ctx.registry });
  t.equal(tex('sum(k, k in 0..10..2)'), '\\sum_{k \\in \\left[0, 2, \\ldots, 10\\right]} k');
  t.equal(tex('prod(k, k in 10..1..-3)'), '\\prod_{k \\in \\left[10, 7, \\ldots, 1\\right]} k');
  t.equal(tex('sum(k, k in 1..5..1)'), '\\sum_{k=1}^{5} k', 'a step of 1 is the plain form');
  t.end();
});
