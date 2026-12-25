/**
 * Ticket 2160: `iterate(f, x, n)`, `orbit(f, x, n)` and `fold(f, x, L)`,
 * each with an optional stopping condition, from elaboration to the JS
 * and WGSL loops and the reference interpreter.
 */

import test from 'tape';
import type { CellInput, DiagnosticCode } from '../analysis/input.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { symbolId } from '../analysis/symbols.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { createMath } from '../api/math.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';
import type { CompiledPlan } from './stage-codegen.js';
import { parseWgsl } from './wgsl-interpreter.js';
import { kernelBindings } from '../evaluator/kernels.js';

const ctx = { registry: composeRegistry([]) };

const cellsOf = (sources: readonly (string | CellInput)[]): CellInput[] =>
  sources.map((s, k) =>
    typeof s === 'string' ? { id: k === sources.length - 1 ? 'c' : `c${k}`, source: s } : s
  );

function compile(sources: readonly (string | CellInput)[]) {
  const cells = cellsOf(sources);
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  return {
    compiled: r.value,
    diagnostics: r.diagnostics,
    errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    cells,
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

/** The drawn curve's JS kernel `(t, u) => number` for the cell `c`. */
function curve(compiled: CompiledPlan): (t: number, u: Float64Array) => number {
  const code = compiled.code[compiled.plan.cells.c.stages[0]];
  if (code.kind !== 'js') throw new Error('not a CPU stage');
  return instantiate(code.source) as (t: number, u: Float64Array) => number;
}

/** The field's WGSL module for the cell `c`. */
function wgslOf(compiled: CompiledPlan): string {
  const code = compiled.code[compiled.plan.cells.c.stages[0]];
  if (code.kind !== 'wgsl') throw new Error('not a GPU stage');
  return code.module;
}

/** The reference interpreter's kernel for the cell `c`, at slots `u`. */
async function reference(sources: readonly (string | CellInput)[]) {
  const { analyzeAndPlan } = await import('../analysis/analyze.js');
  const planned = analyzeAndPlan({ cells: cellsOf(sources), axes: ['x', 'y'], complex: 'z' }, ctx);
  const id = planned.value.plan.cells.c.stages[0];
  const kernel = referenceKernels(planned.value.plan, planned.value.program, ctx)[id];
  if (kernel.kind !== 'sample') throw new Error('not a sample kernel');
  return kernel;
}

const close = (a: number, b: number, tol = 1e-12) =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

/** `f` applied `n` times to `x`, stopping where `done` holds. */
function run<T>(f: (s: T) => T, x: T, n: number, done?: (s: T) => boolean): T {
  let s = x;
  for (let i = 0; i < n; i++) {
    if (done?.(s)) break;
    s = f(s);
  }
  return s;
}

test('2160: iterate on the CPU: a library function, a user function, a slider count', async t => {
  {
    const { compiled, errors } = compile(['y = iterate(cos, x, 20)']);
    t.deepEqual(errors, []);
    const f = curve(compiled);
    const u = slots(compiled);
    t.ok(close(f(0.5, u), run(Math.cos, 0.5, 20)), 'cos applied 20 times');
  }
  const sources = [
    { id: 'n', source: 'n := 3', slider: { min: 0, max: 40, step: 1 } },
    'g(u) := u / 2 + 1',
    'y = iterate(g, x, n)',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const f = curve(compiled);
  const kernel = await reference(sources);
  for (const n of [0, 1, 3, 17]) {
    const u = slots(compiled, { n });
    const want = run(v => v / 2 + 1, 0.3, n);
    t.ok(close(f(0.3, u), want), `n = ${n}: the generated JS`);
    t.ok(close(kernel.run(0.3, u), want), `n = ${n}: the reference interpreter`);
  }
  // Ticket 2598: a count that is not a whole number, 0 or more, has no value.
  for (const n of [NaN, 2.5, -1, -0.5, Infinity]) {
    const u = slots(compiled, { n });
    t.ok(Number.isNaN(f(0.3, u)), `n = ${n}: NaN, the generated JS`);
    t.ok(Number.isNaN(kernel.run(0.3, u) as number), `n = ${n}: the reference interpreter`);
  }
  const near = slots(compiled, { n: 0.3 / 0.1 });
  t.ok(
    close(
      f(0.3, near),
      run(v => v / 2 + 1, 0.3, 3)
    ),
    '3 to within rounding is 3'
  );
  t.end();
});

test('2387: a step that may leave the reals is partial, as the calls written out are', t => {
  for (const [written, nested] of [
    ['y = iterate(sqrt, x, 2)', 'y = sqrt(sqrt(x))'],
    ['y = iterate(g, x, 3)', 'y = g(g(g(x)))'],
  ]) {
    const sources = [
      { id: 'a', source: 'a := 0.5', slider: { min: -2, max: 2 } },
      'p := asin(a)',
      'g(u) := atan2(u, 2) + p',
    ];
    const a = compile([...sources, written]);
    const b = compile([...sources, nested]);
    t.deepEqual(a.errors, [], `${written} draws`);
    t.deepEqual(b.errors, [], `${nested} draws`);
    const [f, h] = [curve(a.compiled), curve(b.compiled)];
    const [u, v] = [slots(a.compiled), slots(b.compiled)];
    for (const x of [-3, 0.5, 16]) {
      const [fx, hx] = [f(x, u), h(x, v)];
      t.ok((Number.isNaN(fx) && Number.isNaN(hx)) || close(fx, hx), `${written} at ${x}: ${fx}`);
    }
  }
  t.end();
});

test('2160: a constant iterate folds to its value', t => {
  const { compiled, errors } = compile(['g(u) := u / 2 + 1', 'y = x + iterate(g, 0, 3)']);
  t.deepEqual(errors, []);
  const code = compiled.code[compiled.plan.cells.c.stages[0]];
  if (code.kind !== 'js') return t.fail('a CPU stage');
  t.doesNotMatch(code.source, /for \(/, 'no loop is written');
  t.ok(close(curve(compiled)(1, slots(compiled)), 1 + 1.75), 'the value');
  t.end();
});

test('2160: a tuple state with a complex and a real component, on the CPU', async t => {
  // The escape-time count, carried in the state.
  const sources = [
    'F(s) := (s[0]^2 + (x + 0.3i), s[1] + 1)',
    'escaped(s) := abs(s[0]) > 2',
    'y = iterate(F, (0, 0), 50, escaped)[1]',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const f = curve(compiled);
  const kernel = await reference(sources);
  const u = slots(compiled);
  for (const x of [-2.1, -1, 0.2, 0.3, 0.5, 1.5]) {
    type S = { re: number; im: number; k: number };
    const want = run<S>(
      s => ({ re: s.re * s.re - s.im * s.im + x, im: 2 * s.re * s.im + 0.3, k: s.k + 1 }),
      { re: 0, im: 0, k: 0 },
      50,
      s => Math.hypot(s.re, s.im) > 2
    ).k;
    t.equal(f(x, u), want, `x = ${x}: ${want} steps, the generated JS`);
    t.equal(kernel.run(x, u), want, `x = ${x}: the reference interpreter`);
  }
  t.end();
});

test('2160: with done, the value is the plain form at the first step where done holds', t => {
  const F = 'F(s) := (s[0]^2 + (x + 0.3i), s[1] + 1)';
  const escaped = 'escaped(s) := abs(s[0]) > 2';
  const count = compile([F, escaped, 'y = iterate(F, (0, 0), 50, escaped)[1]']);
  const stopped = compile([F, escaped, 'y = re(iterate(F, (0, 0), 50, escaped)[0])']);
  const f = curve(stopped.compiled);
  const u = slots(stopped.compiled);
  for (const x of [-2.1, 0.5, 1.5]) {
    const m = curve(count.compiled)(x, slots(count.compiled));
    const plain = compile([F, `y = re(iterate(F, (0, 0), ${m})[0])`]);
    const value = curve(plain.compiled)(x, slots(plain.compiled));
    t.equal(f(x, u), value, `x = ${x}: the state after ${m} steps`);
    t.ok(Math.abs(value) > 0, `x = ${x}: a state`);
  }
  t.end();
});

test('2160: per pixel, a complex state and a slider count; no shader rebuilt', t => {
  const sources = [
    { id: 'K', source: 'K := 8', slider: { min: 1, max: 40, step: 1 } },
    { id: 'a', source: 'a := 1', slider: { min: 0.4, max: 1.6 } },
    'N(w) := w - a * (w^3 - 1) / (3 * w^2)',
    'iterate(N, z, K)',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const module = wgslOf(compiled);
  t.match(module, /for \(var _i0 = 0u;/, 'a bounded loop');
  const slot = compiled.plan.slots.find(
    s => s.source.kind === 'slider' && s.source.symbol === symbolId('def:K')
  )!.id;
  const aSlot = compiled.plan.slots.find(
    s => s.source.kind === 'slider' && s.source.symbol === symbolId('def:a')
  )!.id;
  t.match(module, new RegExp(`U\\.${slot}`), 'the count is read from the uniforms');
  const shader = parseWgsl(module);
  const newton = (re: number, im: number, n: number) =>
    run(
      ([wr, wi]: [number, number]) => {
        // w - (w^3 - 1) / (3 w^2)
        const w2 = [wr * wr - wi * wi, 2 * wr * wi];
        const w3 = [w2[0] * wr - w2[1] * wi, w2[0] * wi + w2[1] * wr];
        const num = [w3[0] - 1, w3[1]];
        const den = [3 * w2[0], 3 * w2[1]];
        const d = den[0] * den[0] + den[1] * den[1];
        const q = [
          (num[0] * den[0] + num[1] * den[1]) / d,
          (num[1] * den[0] - num[0] * den[1]) / d,
        ];
        return [wr - q[0], wi - q[1]] as [number, number];
      },
      [re, im] as [number, number],
      n
    );
  for (const K of [1, 3, 8]) {
    const w = shader.call('versiera_field', [{ x: 0.4, y: 0.9 }], { [slot]: K, [aSlot]: 1 }) as {
      x: number;
      y: number;
    };
    const want = newton(0.4, 0.9, K);
    t.ok(close(w.x, want[0], 1e-9) && close(w.y, want[1], 1e-9), `K = ${K}: one module`);
  }
  t.end();
});

test('2160: the escape-time count per pixel, with a complex and a real in one tuple', t => {
  const { compiled, errors } = compile([
    'F(s) := (s[0]^2 + z, s[1] + 1)',
    'escaped(s) := abs(s[0]) > 2',
    'iterate(F, (0, 0), 100, escaped)[1]',
  ]);
  t.deepEqual(errors, []);
  const module = wgslOf(compiled);
  t.match(module, /var _s0_0: vec2<f32>/, 'the complex component is a vec2');
  t.match(module, /var _s0_1: f32/, 'the count is a number');
  t.match(module, /break;/, 'the loop stops where done holds');
  const shader = parseWgsl(module);
  for (const [x, y] of [
    [0.3, 0.6],
    [-0.75, 0.1],
    [-0.1, 0.1],
    [1, 1],
  ]) {
    type S = { re: number; im: number; k: number };
    const want = run<S>(
      s => ({ re: s.re * s.re - s.im * s.im + x, im: 2 * s.re * s.im + y, k: s.k + 1 }),
      { re: 0, im: 0, k: 0 },
      100,
      s => Math.hypot(s.re, s.im) > 2
    ).k;
    t.equal(shader.call('versiera_field', [{ x, y }], {}), want, `(${x}, ${y}): ${want}`);
  }
  t.end();
});

test('2477: a pattern parameter names the state, the same per pixel as indexing it', t => {
  const indexed = compile([
    'F(s) := (s[0]^2 + z, s[1] + 1)',
    'escaped(s) := abs(s[0]) > 2',
    'iterate(F, (0, 0), 100, escaped)[1]',
  ]);
  const patterned = compile([
    'F((w, n)) := (w^2 + z, n + 1)',
    'escaped((w, n)) := abs(w) > 2',
    'iterate(F, (0, 0), 100, escaped)[1]',
  ]);
  t.deepEqual(patterned.errors, []);
  const a = parseWgsl(wgslOf(indexed.compiled));
  const b = parseWgsl(wgslOf(patterned.compiled));
  for (const [x, y] of [
    [0.3, 0.6],
    [-0.75, 0.1],
    [-0.1, 0.1],
    [1, 1],
  ]) {
    const want = a.call('versiera_field', [{ x, y }], {});
    t.equal(b.call('versiera_field', [{ x, y }], {}), want, `(${x}, ${y}): ${want}`);
  }
  // A state of the wrong length has no meaning (D52 §3).
  const wrong = compile(['F((w, n)) := (w^2 + z, n + 1)', 'iterate(F, (0, 0, 0), 10)[1]']);
  t.ok(
    wrong.errors.some(m => /`\(w, n\)` names 2 components, and F's argument is a 3-tuple/.test(m)),
    `a 3-tuple for (w, n) is an error: ${wrong.errors.join('; ')}`
  );
  t.end();
});

test('2160: fold along a list, a range with a slider end, and with done', async t => {
  {
    const { compiled, errors } = compile(['g(a, m) := a * x + m', 'y = fold(g, 0, [1, 2, 3])']);
    t.deepEqual(errors, []);
    t.ok(close(curve(compiled)(2, slots(compiled)), (1 * 2 + 2) * 2 + 3), 'Horner: x^2 + 2x + 3');
  }
  const sources = [
    { id: 'n', source: 'n := 4', slider: { min: 0, max: 30, step: 1 } },
    'g(a, k) := a + k^2',
    'stop(a) := a > 20',
    'y = x + fold(g, 0, 1..n, stop)',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const f = curve(compiled);
  const kernel = await reference(sources);
  for (const n of [0, 2, 4, 10]) {
    const u = slots(compiled, { n });
    let a = 0;
    for (let k = 1; k <= n && !(a > 20); k++) a += k * k;
    t.equal(f(0, u), a, `n = ${n}: ${a}`);
    t.equal(kernel.run(0, u), a, `n = ${n}: the reference interpreter`);
  }
  t.end();
});

test('2160: orbit is the list of states, n + 1 of them, drawn and read by index', t => {
  const sources = [
    { id: 'n', source: 'n := 3', slider: { min: 0, max: 30, step: 1 } },
    'f(p) := (p[1], p[0] / 2 + 1)',
    'orbit(f, (1, 0), n)',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const ev = createEvaluator(compiled, ctx);
  const stage = compiled.plan.cells.c.stages[0];
  const view = { ranges: {} };
  const want = (n: number) => {
    const out: number[][] = [[1, 0]];
    for (let k = 0; k < n; k++) {
      const [a, b] = out[out.length - 1];
      out.push([b, a / 2 + 1]);
    }
    return out;
  };
  for (const n of [3, 0, 12]) {
    ev.setUniform(symbolId('def:n'), n);
    const s = ev.run(ev.all(), view).sets[stage];
    t.deepEqual(
      Array.from(s.xs).map((x, k) => [x, s.ys[k]]),
      want(n),
      `n = ${n}: ${n + 1} points`
    );
  }
  // Read by index and counted.
  const read = compile([
    { id: 'n', source: 'n := 5', slider: { min: 0, max: 30, step: 1 } },
    'f(p) := (p[1], p[0] / 2 + 1)',
    'Q := orbit(f, (1, 0), n)',
    'y = x + length(Q) + Q[2][1]',
  ]);
  t.deepEqual(read.errors, []);
  t.equal(curve(read.compiled)(0, slots(read.compiled)), 6 + want(5)[2][1], 'length and Q[k]');
  t.end();
});

test('2160: orbit with done repeats the state it stopped at', t => {
  const { compiled, errors } = compile([
    'f(u) := u * 2',
    'big(u) := u > 5',
    'y = x + sum(orbit(f, 1, 6, big))',
  ]);
  t.deepEqual(errors, []);
  // 1, 2, 4, 8, 8, 8, 8
  t.equal(curve(compiled)(0, slots(compiled)), 1 + 2 + 4 + 8 * 4);
  t.end();
});

test('2160: what has no meaning is a type error; what is not supported yet a limit', t => {
  const error = (sources: string[]) =>
    compile(sources).diagnostics.find(d => d.severity === 'error');
  const cases: [string[], DiagnosticCode][] = [
    [['y = iterate(cos, x)'], 'wrong-argument-count'],
    [['y = iterate(3, x, 2)'], 'iterate-step'],
    [['y = iterate(cos, x, 2.5)'], 'iterate-step'],
    [['y = iterate(cos, x, -1)'], 'iterate-step'],
    [['n := 5 / 2', 'y = iterate(cos, x, n)'], 'iterate-step'],
    [['orbit(cos, 1, 2.5)'], 'iterate-step'],
    [['g(u, v) := u', 'y = iterate(g, x, 2)'], 'iterate-step'],
    [['g(u) := u', 'y = fold(g, x, [1, 2])'], 'iterate-step'],
    [['g(u) := (u, u)', 'y = iterate(g, x, 2)'], 'iterate-step'],
    [['g(u) := u', 'y = iterate(g, x, (1, 2))'], 'iterate-step'],
    [['g(u) := u', 'd(u) := u + 1', 'y = iterate(g, x, 3, d)'], 'iterate-step'],
    [['g(a, m) := a + m', 'y = fold(g, x, {1, 2})'], 'no-order'],
    [['g(a, m) := a + m', 'y = fold(g, x, 3)'], 'wrong-argument'],
    [['g(u) := u', 'y = iterate(g, x, 70000)'], 'not-supported'],
    [['f(L) := join(L, [1])', 'y = x + length(iterate(f, [1, 2], 65))'], 'not-supported'],
    [['g(u) := u > 0', 'y = iterate(g, x, 2)'], 'iterate-step'],
    [['g(L) := 1', 'iterate(g, [1, 2], 2)'], 'iterate-step'],
    [['g((L, k)) := ([L[1], L[0]], k + 1)', 'iterate(g, ([1, 2], 0), 3)'], 'iterate-step'],
    [['iterate((y, -x), (1, 0, 0), 4)'], 'iterate-step'],
    [['y = fold(x, 0, [1, 2])'], 'iterate-step'],
  ];
  for (const [sources, code] of cases) {
    const d = error(sources);
    t.equal(d?.code, code, `${sources.join('; ')}: ${d?.message}`);
  }
  t.end();
});

test('2817: a step with a mistake inside says what the mistake is', t => {
  for (const [sources, message] of [
    [['f(t) := t + 1', 'iterate(f(1, 2), x, 3)'], '`f(t)` takes 1 argument, not 2'],
    [['g(t) := t', 'iterate(g + 1, x, 3)'], '`g` is a function; call it with arguments'],
    [
      ['f(t) := t + 1', 'iterate(f(1), x, 3)'],
      'the step of `iterate` is a function, written by its name, and `f(1)` is a number',
    ],
  ] as const) {
    t.deepEqual(compile([...sources]).errors, [message], sources[1]);
  }
  t.end();
});

/** The points the cell `c` draws, with the slider `N` at `n`. */
function points(sources: string[], n = 2): number[][] {
  const { compiled, errors } = compile([
    { id: 'N', source: 'N := 2', slider: { min: 0, max: 40, step: 1 } },
    ...sources.map((source, k) => ({ id: k === sources.length - 1 ? 'c' : `d${k}`, source })),
  ]);
  if (errors.length > 0) throw new Error(errors.join('; '));
  const ev = createEvaluator(compiled, ctx);
  ev.setUniform(symbolId('def:N'), n);
  const { sets } = ev.run(ev.all(), { ranges: {} });
  const s = compiled.plan.cells.c.stages.map(id => sets[id]).find(v => v !== undefined)!;
  // `+ 0`: a zero is a zero.
  return Array.from(s.xs).map((x, k) => [x + 0, s.ys[k] + 0]);
}

test('2318: a step or a condition written in the axes is a function of the point', t => {
  t.deepEqual(points(['iterate((y, -x), (1, 0), 3)']), [[0, 1]], 'a point');
  t.deepEqual(points(['iterate((x / 2, y / 2), (4, 4), N, x < 1.5)'], 9), [[1, 1]], 'a condition');
  t.deepEqual(points(['iterate(z^2, (0, 2), 2)']), [[16, 0]], 'z names the point');
  t.deepEqual(points(['F := (y, -x)', 'iterate(F, (1, 0), 3)']), [[0, 1]], 'by its name');
  const { compiled, errors } = compile(['y = iterate(cos(x), x, 3)']);
  t.deepEqual(errors, []);
  const want = run(Math.cos, 0.4, 3);
  t.ok(close(curve(compiled)(0.4, slots(compiled)), want), 'a function of x');
  t.end();
});

test('2318: a list is a state, carried by the loop where its shape is kept', t => {
  const half = ['f(L) := [ p / 2 : p in L ]'];
  t.deepEqual(points([...half, 'iterate(f, [(4, 8), (16, 24)], N)']), [
    [1, 2],
    [4, 6],
  ]);
  t.deepEqual(
    points([...half, 'iterate(f, [(4, 8), (16, 24)], N)'], 3),
    [
      [0.5, 1],
      [2, 3],
    ],
    'the count is a slider'
  );
  t.deepEqual(
    points(['g(L, m) := [L[1], L[0] + m]', '(fold(g, [0, 1], 1..N)[1], 0)'], 4),
    [[7, 0]],
    'fold'
  );
  t.end();
});

test('2318: any other state, over a constant number of steps', t => {
  const step = 'f(L) := [ (L[k] + L[k + 1]) / 2 : k in 0..length(L) - 2 ]';
  const P = '[(0, 0), (4, 4), (8, 0), (12, 4)]';
  const mid = (L: number[][]) =>
    L.slice(1).map((p, k) => [(p[0] + L[k][0]) / 2, (p[1] + L[k][1]) / 2]);
  const all = [
    [0, 0],
    [4, 4],
    [8, 0],
    [12, 4],
  ];
  t.deepEqual(points([step, `iterate(f, ${P}, 2)`]), mid(mid(all)), 'a list that gets shorter');
  t.deepEqual(points([step, `Q := orbit(f, ${P}, 3)`, 'Q[1]']), mid(all), 'orbit lists the steps');
  const live = [step, 'iterate(f, [ (k, k^2) : k in 0..N + 1 ], 2)'];
  const squares = (n: number) => Array.from({ length: n + 2 }, (_, k) => [k, k * k]);
  for (const n of [2, 5]) {
    t.deepEqual(points(live, n), mid(mid(squares(n))), `a length that runs: N = ${n}`);
  }
  t.deepEqual(
    points([
      'g(L) := join(L, [length(L)])',
      'long(L) := length(L) > 3',
      '[ (k, 0) : k in iterate(g, [9], 6, long) ]',
    ]),
    [9, 1, 2, 3].map(x => [x, 0]),
    'with a stopping condition'
  );
  t.deepEqual(
    points(['g(b) := !b', 'h := iterate(g, true, 3)', '(if(h, 1, 2), 0)']),
    [[2, 0]],
    'true or false'
  );
  t.end();
});

test('2318: more than 65536 steps where the loop runs once', t => {
  const [[k]] = points(['k := iterate(cos, 1, 70000)', '(k, 0)']);
  t.ok(close(k, 0.7390851332151607), 'a constant');
  const [[m]] = points(['g(u) := u + 1', '(iterate(g, N, 70000), 0)'], 5);
  t.equal(m, 70005, 'of a slider');
  t.end();
});

test('2160: a definition named iterate shadows the function', t => {
  const { compiled, diagnostics, errors } = compile(['iterate(u) := u + 1', 'y = iterate(x)']);
  t.deepEqual(errors, []);
  t.ok(
    diagnostics.some(d => d.severity === 'info' && d.code === 'name-replaced'),
    'an info'
  );
  t.equal(curve(compiled)(2, slots(compiled)), 3, 'the definition is used');
  t.end();
});

test('2160, 2826: compile and evaluate take iterate', t => {
  const three = Math.cos(Math.cos(Math.cos(0.5)));
  t.equal(createMath().compile('iterate(cos, x, 3)')({ x: 0.5 }), three);
  t.equal(createMath().evaluate('iterate(cos, x, 3)', { x: 0.5 }), three);
  t.end();
});

test('2505: argmin and argmax, the first index of the least and the most member', async t => {
  for (const [source, want] of [
    ['y = x + argmin([3, 1, 4, 1, 5])', 1],
    ['y = x + argmax([3, 1, 4, 1, 5])', 4],
    ['y = x + argmax([2, 7, 7])', 1],
  ] as const) {
    const { compiled, errors } = compile([source]);
    t.deepEqual(errors, [], `${source}: no error`);
    t.equal(curve(compiled)(0, slots(compiled)), want, `${source}: ${want}`);
  }
  const sources = [
    { id: 's', source: 's := 2.2', slider: { min: 0, max: 10 } },
    { id: 'n', source: 'n := 11', slider: { min: 0, max: 20, step: 1 } },
    'y = x + argmin([ (k - s)^2 : k in 0..n - 1 ])',
  ];
  const { compiled, errors } = compile(sources);
  t.deepEqual(errors, []);
  const f = curve(compiled);
  const kernel = await reference(sources);
  for (const [s, n, want] of [
    [2.2, 11, 2],
    [7.6, 11, 8],
    [7.6, 5, 4],
    [3, 0, NaN],
  ]) {
    const u = slots(compiled, { s, n });
    t.ok(Object.is(f(0, u), want), `s = ${s}, n = ${n}: ${want}`);
    t.ok(Object.is(kernel.run(0, u), want), `s = ${s}, n = ${n}: the reference interpreter`);
  }
  {
    // A member with no value never wins; a list of them has no index.
    const { compiled } = compile([
      { id: 'a', source: 'a := 1', slider: { min: -1, max: 1 } },
      'y = x + argmin([sqrt(a), 0.5, 0.25])',
    ]);
    const g = curve(compiled);
    t.equal(g(0, slots(compiled, { a: -1 })), 2, 'the NaN member is passed over');
    t.equal(g(0, slots(compiled, { a: 0 })), 0, 'and wins where it has a value');
    const { compiled: none } = compile([
      { id: 'a', source: 'a := -1', slider: { min: -1, max: 1 } },
      'y = x + argmax([sqrt(a), sqrt(a)])',
    ]);
    t.ok(Number.isNaN(curve(none)(0, slots(none))), 'a list of NaNs has no index');
  }
  t.end();
});

test('2505: argmin per pixel is a loop in the shader', t => {
  const { compiled, errors } = compile(['argmin([ (x - k)^2 + y^2 : k in 0..5 ])']);
  t.deepEqual(errors, []);
  const shader = parseWgsl(wgslOf(compiled));
  for (const [x, want] of [
    [2.2, 2],
    [-3, 0],
    [4.7, 5],
  ]) {
    t.equal(shader.call('versiera_field', [{ x, y: 0.5 }], {}), want, `x = ${x}: ${want}`);
  }
  t.end();
});

test('2505: argmin takes a list of numbers', t => {
  t.match(compile(['argmin({3, 1, 2})']).errors.join('\n'), /a set has no order/, 'a set');
  t.match(
    compile(['argmin([(1, 2), (0, 1)])']).errors.join('\n'),
    /argmin takes a list of numbers/,
    'a list of points'
  );
  t.end();
});
