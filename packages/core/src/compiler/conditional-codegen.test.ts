/**
 * Ticket 1062: the code of the conditional `if(c, a, b)` by its
 * condition's rate (D45 B2, B5). Headless: JS through the evaluator (the
 * generated kernels and the reference interpreter), WGSL through
 * `wgsl-interpreter.ts`, whose out-of-domain built-ins return finite
 * garbage, so only the flags keep an untaken branch's value out.
 */

import test from 'tape';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput, CompileContext, ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import type { StageId } from '../analysis/plan.js';
import { LIMITS } from '../analysis/limits.js';
import { codegenPlan, type CompiledPlan } from './stage-codegen.js';
import { parseWgsl } from './wgsl-interpreter.js';
import {
  createEvaluator,
  createEvaluatorFromKernels,
  type Evaluator,
} from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';

const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const MARKER = 3.4028234e38;

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const slider = (source: string, min = -2, max = 2): Omit<CellInput, 'id'> => ({
  source,
  slider: { min, max },
});

function input(cells: Cells, simplify: boolean): ProgramInput {
  return {
    cells: Object.entries(cells).map(([id, c]) =>
      typeof c === 'string' ? { id, source: c } : { id, ...c }
    ),
    axes: ['x', 'y'],
    complex: 'z',
    options: { simplify },
  };
}

interface Built {
  compiled: CompiledPlan;
  /** The generated kernels, and the reference interpreter's. */
  evaluators: { name: string; ev: Evaluator }[];
}

function build(
  cells: Cells,
  simplify = true,
  ctx: CompileContext = { registry: composeRegistry([]) }
): Built {
  const planned = analyzeAndPlan(input(cells, simplify), ctx);
  const errors = planned.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  const coded = codegenPlan(planned.value.plan, planned.value.program, ctx);
  if (coded.diagnostics.length > 0)
    throw new Error(coded.diagnostics.map(d => d.message).join('; '));
  const compiled = coded.value;
  const { plan, program } = planned.value;
  return {
    compiled,
    evaluators: [
      { name: 'generated', ev: createEvaluator(compiled, ctx) },
      {
        name: 'reference',
        ev: createEvaluatorFromKernels(plan, referenceKernels(plan, program, ctx)),
      },
    ],
  };
}

function setValues(ev: Evaluator, values: Record<string, number>) {
  for (const [name, v] of Object.entries(values)) ev.setUniform(symbolId(`def:${name}`), v);
}

const RANGES = { ranges: { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] } };

/** A curve's samples: x → y. */
function curve(ev: Evaluator, values: Record<string, number> = {}) {
  setValues(ev, values);
  const out = ev.run(ev.all(), { ...RANGES, samples: 61 });
  const c = Object.values(out.curves)[0];
  return { xs: [...c.xs], ys: [...c.ys], attributes: c.attributes };
}

/** A set's points. */
function points(ev: Evaluator, values: Record<string, number> = {}) {
  setValues(ev, values);
  const out = ev.run(ev.all(), RANGES);
  const s = Object.values(out.sets)[0];
  return [...s.xs].map((x, i) => [x, s.ys[i]] as const);
}

function wgslStage(compiled: CompiledPlan) {
  const stage = Object.values(compiled.code).find(c => c.kind === 'wgsl');
  if (!stage || stage.kind !== 'wgsl') throw new Error('no field stage');
  return stage;
}

/** A field's WGSL at `(x, y)`, its uniforms packed by the evaluator. */
function fieldAt(built: Built, values: Record<string, number> = {}) {
  const stage = wgslStage(built.compiled);
  const ev = createEvaluator(built.compiled, { registry: composeRegistry([]) });
  setValues(ev, values);
  ev.run(ev.all(), RANGES);
  const packed = new Float32Array(ev.packUniforms(stage.stage as StageId));
  const uniforms: Record<string, number | { x: number; y: number }> = {};
  for (const f of stage.uniformLayout.fields) {
    const o = f.offset / 4;
    uniforms[f.name] = f.type === 'vec2<f32>' ? { x: packed[o], y: packed[o + 1] } : packed[o];
  }
  const module = parseWgsl(stage.module);
  return (x: number, y: number) => module.call('versiera_field', [{ x, y }], uniforms);
}

const drawn = (v: number) => Number.isFinite(v) && Math.abs(v) < MARKER;
const close = (a: number, b: number, tol = 1e-5) =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

/** A real field's value, or null where it is not drawn. */
const real = (v: unknown): number | null => (drawn(v as number) ? (v as number) : null);
/** A complex field's value, or null where it is not drawn. */
const complex = (v: unknown): [number, number] | null => {
  const w = v as { x: number; y: number };
  return drawn(w.x) && Number.isFinite(w.y) ? [w.x, w.y] : null;
};

test('1062: a per-pixel condition is `select` in WGSL, never a `switch`', t => {
  const { module } = wgslStage(build({ c: 'if(x^2 + y^2 < 1, x * y, 0)' }).compiled);
  t.ok(module.includes('select('), 'select');
  t.notOk(module.includes('switch'), 'no switch');
  t.notOk(
    /\bif\s*\(/.test(
      module.replace(/fn [\s\S]*?\n}\n/g, m => (m.includes('versiera_field') ? m : ''))
    ),
    'no if in the field function'
  );

  const byNumber = wgslStage(build({ k: slider('k := 1', 0, 2), c: '[x, y, x * y][k]' }).compiled);
  t.ok(byNumber.module.includes('switch'), 'a pick by a number keeps its switch');

  const constant = wgslStage(build({ c: 'if(2 > 1, sin(x * y), cos(x * y))' }).compiled);
  t.notOk(constant.module.includes('select'), 'a constant condition: no select');
  t.end();
});

test('1062: the branch not taken never empties the sample, on JS and on WGSL', t => {
  // JS: sqrt(-x) is NaN for x > 0, where it is not taken.
  for (const { name, ev } of build({ c: 'y = if(x > 0, sqrt(x), sqrt(-x))' }).evaluators) {
    const { xs, ys } = curve(ev);
    t.ok(
      xs.every((x, i) => close(ys[i], Math.sqrt(Math.abs(x)))),
      `${name}: drawn at every x`
    );
  }
  // WGSL: sqrt of a negative is finite garbage (7.25) in the interpreter;
  // its flag must not apply where the other branch is taken.
  const at = fieldAt(build({ c: 'if(x * y >= 0, sqrt(x * y), -1)' }));
  t.equal(real(at(-1, 2)), -1, 'x * y < 0: the last value');
  t.ok(close(real(at(2, 2)) ?? NaN, 2), 'x * y >= 0: sqrt');
  t.end();
});

test('1062: a missing last value on WGSL, in a real and a complex field (D45 B2)', t => {
  const nine = build({ c: 'if(x^2 + y^2 < 4, sqrt(x * y))' });
  const at9 = fieldAt(nine);
  t.ok(close(real(at9(1, 1)) ?? NaN, 1), 'inside, xy >= 0: drawn');
  t.equal(real(at9(-1, 1)), null, 'inside, xy < 0: not drawn');
  t.equal(real(at9(2, 2)), null, 'outside: not drawn');
  t.equal(real(at9(-2.5, 0)), null, 'outside on an axis: not drawn');

  const disc = build({ c: 'if(abs(z) < 1, z^2)' });
  const atDisc = fieldAt(disc);
  const inside = complex(atDisc(0.5, 0.5));
  t.ok(inside && close(inside[0], 0) && close(inside[1], 0.5), 'inside: z^2');
  t.equal(complex(atDisc(1.5, 0)), null, 'outside: the marker at the root');

  t.notOk('if-missing-per-pixel' in LIMITS, 'the limit is gone');
  t.end();
});

test('1062: a per-pixel display expression with a missing last value runs in the shader', t => {
  const built = build({
    c: {
      source: 'x * y',
      display: { opacity: 'if(x > 0, 1)' },
      perSample: { 'scalar-field': ['opacity'] },
    },
  });
  const stage = wgslStage(built.compiled);
  t.ok(stage.module.includes('fn versiera_field_opacity'), 'an opacity function');
  const module = parseWgsl(stage.module);
  t.equal(module.call('versiera_field_opacity', [{ x: 1, y: 0 }], {}), 1, 'x > 0: 1');
  t.equal(
    module.call('versiera_field_opacity', [{ x: -1, y: 0 }], {}),
    MARKER,
    'x <= 0: undefined'
  );
  t.end();
});

test('1062: a uniform condition: lazy on the CPU, no rebuild, nothing in a shader for uniform branches', t => {
  const counts = { f: 0, g: 0 };
  const stub = (name: 'f' | 'g') => ({
    name,
    signatures: [
      {
        argTypes: ['real' as const],
        returnType: 'real' as const,
        targets: {
          'js-runtime': {
            evaluate: (x: unknown) => {
              counts[name]++;
              return x;
            },
          },
        },
      },
    ],
  });
  const lib: MultiTargetLibrary = {
    name: 'stubs',
    priority: 10,
    operations: [stub('f'), stub('g')],
  };
  const ctx = { registry: composeRegistry([lib]) };
  const built = build({ n: slider('n := 1', 0, 1), c: 'y = if(n > 0.5, f(x), g(x))' }, true, ctx);
  for (const { name, ev } of built.evaluators) {
    counts.f = counts.g = 0;
    curve(ev, { n: 1 });
    t.ok(counts.f > 0, `${name}, n = 1: f called`);
    t.equal(counts.g, 0, `${name}, n = 1: g never called`);
    counts.f = counts.g = 0;
    curve(ev, { n: 0 });
    t.equal(counts.f, 0, `${name}, n = 0: f never called`);
    t.ok(counts.g > 0, `${name}, n = 0: g called`);
  }

  // A uniform condition in a field reads the slider's uniform: the module
  // does not depend on the slider's value, so moving it builds nothing.
  const field = build({ n: slider('n := 1', 0, 1), c: 'if(n > 0.5, sin(x * y), cos(x * y))' });
  const { module } = wgslStage(field.compiled);
  t.ok(module.includes('U.u_n'), 'the condition reads the uniform');
  const at = fieldAt(field, { n: 1 });
  t.ok(close(real(at(1, 2)) ?? NaN, Math.sin(2)), 'n = 1: sin');
  t.ok(close(real(fieldAt(field, { n: 0 })(1, 2)) ?? NaN, Math.cos(2)), 'n = 0: cos');

  // Uniform branches (D45 row 26): the whole conditional is a CPU value.
  const uniform = build({
    a: slider('a := 1', -1, 1),
    p: 'if(a > 0, (1, 2), (-1, 0))',
    f: 'x * if(a > 0, 2, -1) + y',
  });
  const shader = wgslStage(uniform.compiled).module;
  t.notOk(shader.includes('select') || shader.includes('switch'), 'nothing of it in the shader');
  t.notOk(shader.includes('3.4028234e38'), 'and no guard on its slot: it always has a value');
  for (const { name, ev } of uniform.evaluators) {
    t.deepEqual(points(ev, { a: 1 }), [[1, 2]], `${name}: a > 0`);
    t.deepEqual(points(ev, { a: -1 }), [[-1, 0]], `${name}: a <= 0`);
  }
  t.end();
});

test('1062: `if(x > 0, x)^0` has no value for x <= 0 on JS (NaN ** 0, D45 B2)', t => {
  // With the CAS on, `u^0 → 1` is rewritten before code (ticket 1063, B6).
  for (const source of ['y = if(x > 0, x)^0', 'y = if(x > 0, x)^a']) {
    for (const { name, ev } of build({ a: slider('a := 0', -1, 1), c: source }, false).evaluators) {
      const { xs, ys } = curve(ev, { a: 0 });
      t.ok(
        xs.every((x, i) => (x > 0 ? ys[i] === 1 : Number.isNaN(ys[i]))),
        `${source}, ${name}: 1 for x > 0, nothing elsewhere`
      );
    }
  }
  const at = fieldAt(build({ c: 'if(x > 0, x)^0 + y' }, false));
  t.equal(real(at(1, 1)), 2, 'WGSL: x > 0');
  t.equal(real(at(-1, 1)), null, 'WGSL: x <= 0');
  t.end();
});

test('1062: D45 worked examples 6, 8 to 11, 13 to 16 and 20', t => {
  // 6: a slider chooses the function, on a curve and on a field.
  for (const { name, ev } of build({
    n: slider('n := 1', 0, 1),
    c: 'y = if(n > 0.5, sin(x), cos(x))',
  }).evaluators) {
    const one = curve(ev, { n: 1 });
    t.ok(
      one.xs.every((x, i) => close(one.ys[i], Math.sin(x))),
      `6, ${name}: sin`
    );
    const zero = curve(ev, { n: 0 });
    t.ok(
      zero.xs.every((x, i) => close(zero.ys[i], Math.cos(x))),
      `6, ${name}: cos`
    );
  }

  // 8 to 11: fields, in WGSL.
  const grid = [-2.5, -1, -0.5, 0, 0.5, 1, 2.5];
  const eight = fieldAt(build({ c: 'if(x^2 + y^2 < 1, x * y, 0)' }));
  const nine = fieldAt(build({ c: 'if(x^2 + y^2 < 4, sqrt(x * y))' }));
  const ten = fieldAt(build({ c: 'if(abs(z) < 1, z^2, 1 / z^2)' }));
  const eleven = fieldAt(build({ c: 'if(re(z) > 0, sqrt(z))' }));
  let ok8 = true;
  let ok9 = true;
  let ok10 = true;
  let ok11 = true;
  for (const x of grid) {
    for (const y of grid) {
      const r2 = x * x + y * y;
      const v8 = real(eight(x, y));
      if (v8 === null || !close(v8, r2 < 1 ? x * y : 0)) ok8 = false;
      const v9 = real(nine(x, y));
      const want9 = r2 < 4 && x * y >= 0 ? Math.sqrt(x * y) : null;
      if (want9 === null ? v9 !== null : v9 === null || !close(v9, want9, 1e-4)) ok9 = false;
      if (r2 > 0) {
        // z^2 inside, 1 / z^2 outside.
        const z2: [number, number] = [x * x - y * y, 2 * x * y];
        const m = z2[0] * z2[0] + z2[1] * z2[1];
        const want10: [number, number] = Math.sqrt(r2) < 1 ? z2 : [z2[0] / m, -z2[1] / m];
        const v10 = complex(ten(x, y));
        if (!v10 || !close(v10[0], want10[0], 1e-4) || !close(v10[1], want10[1], 1e-4))
          ok10 = false;
      }
      const v11 = complex(eleven(x, y));
      if (x > 0) {
        const r = Math.sqrt(r2);
        const want: [number, number] = [
          Math.sqrt((r + x) / 2),
          Math.sign(y) * Math.sqrt((r - x) / 2),
        ];
        if (!v11 || !close(v11[0], want[0], 1e-4) || !close(v11[1], want[1], 1e-4)) ok11 = false;
      } else if (v11 !== null) ok11 = false;
    }
  }
  t.ok(ok8, '8: xy inside the unit disc, 0 outside');
  t.ok(ok9, '9: √(xy) where xy >= 0 inside the disc of radius 2, nothing elsewhere');
  t.ok(ok10, '10: z² inside the unit circle, 1/z² outside');
  t.ok(ok11, '11: sqrt(z) on the right half-plane, nothing on the left');

  // 13: one Collatz step.
  const collatz = (k: number) => (k % 2 === 0 ? k / 2 : 3 * k + 1);
  for (const { name, ev } of build({
    c: '{ (k, if(k % 2 == 0, k / 2, 3 * k + 1)) : k in 1..12..1 }',
  }).evaluators) {
    t.deepEqual(
      points(ev),
      Array.from({ length: 12 }, (_, i) => [i + 1, collatz(i + 1)]),
      `13, ${name}: (1, 4), (2, 1), (3, 10) … (12, 6)`
    );
  }

  // 14 and 15, with an interval for the continuous parameter (D53: `a..b`
  // is a list of integers); 15 as its family of `v` lines, the one bent.
  for (const { name, ev } of build({ c: '{ (cos(t), if(t < pi, sin(t), 0)) : 0 <= t <= 2*pi }' })
    .evaluators) {
    const ps = points(ev);
    t.ok(ps.length > 10, `14, ${name}: a curve`);
    t.ok(
      ps.every(([x, y]) => (y > 1e-9 ? close(x * x + y * y, 1, 1e-9) : close(y, 0, 1e-12))),
      `14, ${name}: the upper semicircle, then the diameter`
    );
  }
  for (const { name, ev } of build({
    c: '{ (u, v + if(u > 0, u^2 / 2, 0)) : -2 <= u <= 2, v in -2..2..0.5 }',
  }).evaluators) {
    const ps = points(ev);
    t.ok(ps.length > 10, `15, ${name}: a grid`);
    t.ok(
      ps.every(([x, y]) => y >= -2 - 1e-9 && y <= 2 + (x > 0 ? (x * x) / 2 : 0) + 1e-9),
      `15, ${name}: the right half bent up by u²/2`
    );
    t.ok(
      ps.some(([x, y]) => x > 1.5 && y > 3),
      `15, ${name}: bent points above the square`
    );
  }

  // 16: a per-sample line width.
  for (const { name, ev } of build({
    c: {
      source: 'y = sin(x)',
      display: { lineWidth: 'if(abs(x) < 1, 4, 1)' },
      perSample: { 'explicit-curve': ['lineWidth'] },
    },
  }).evaluators) {
    const { xs, attributes } = curve(ev);
    const w = attributes?.lineWidth;
    t.ok(
      w && xs.every((x, i) => w[i] === (Math.abs(x) < 1 ? 4 : 1)),
      `16, ${name}: 4 for |x| < 1, 1 elsewhere`
    );
  }

  // 20: odd terms of the square wave's Fourier series.
  const partial = (x: number, n: number) => {
    let s = 0;
    for (let k = 1; k <= n; k += 2) s += Math.sin(k * x) / k;
    return s;
  };
  for (const { name, ev } of build({
    n: slider('n := 7', 1, 20),
    c: 'y = sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..n)',
  }).evaluators) {
    const { xs, ys } = curve(ev, { n: 7 });
    t.ok(
      xs.every((x, i) => close(ys[i], partial(x, 7), 1e-9)),
      `20, ${name}: the partial sum`
    );
  }
  const twenty = fieldAt(
    build({
      n: slider('n := 7', 1, 20),
      c: 'sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..n) - y',
    }),
    { n: 7 }
  );
  t.ok(
    grid.every(x => close(real(twenty(x, 0)) ?? NaN, partial(x, 7), 1e-4)),
    '20, WGSL: the partial sum'
  );
  t.end();
});

test('2092: a constant missing value outside a pick is the guard `false` on WGSL (D45 B2)', t => {
  const grid = [-2, -0.5, 0, 0.5, 2];
  const cases = [
    { source: 'if(1 > 3, 2) + x * y', read: real },
    { source: 'if(1 > 3, 2)^0 + x * y', read: real },
    { source: 'if(1 > 3, z) + z', read: complex },
  ];
  for (const { source, read } of cases) {
    for (const simplify of [true, false]) {
      const built = build({ c: source }, simplify);
      const { module } = wgslStage(built.compiled);
      t.notOk(module.includes('NaN'), `${source} (simplify ${simplify}): no NaN in the WGSL`);
      t.doesNotThrow(() => parseWgsl(module), `${source} (simplify ${simplify}): it parses`);
      const at = fieldAt(built);
      t.ok(
        grid.every(x => grid.every(y => read(at(x, y)) === null)),
        `${source} (simplify ${simplify}): no pixel is drawn`
      );
    }
  }
  // In a per-pixel branch, the missing value's flag is the branch's own.
  const branch = fieldAt(build({ c: 'if(x > 0, if(1 > 3, 2), x) + y' }));
  t.equal(real(branch(1, 1)), null, 'the taken branch has no value: not drawn');
  t.equal(real(branch(-1, 2)), 1, 'the other branch: drawn');

  for (const { name, ev } of build({ c: 'y = if(1 > 3, 2) + x' }).evaluators) {
    t.ok(
      curve(ev).ys.every(v => Number.isNaN(v)),
      `JS, ${name}: the curve has no value anywhere`
    );
  }
  t.end();
});

test('2091: a subtree shared by both branches keeps its guard in each branch (D45 B5)', t => {
  const source = 'if(x > 0, sqrt(x * y), sqrt(x * y) * 2)';
  for (const simplify of [true, false]) {
    const at = fieldAt(build({ c: source }, simplify));
    t.equal(real(at(-1, 1)), null, `WGSL (simplify ${simplify}): (-1, 1) not drawn`);
    t.equal(real(at(1, -1)), null, `WGSL (simplify ${simplify}): (1, -1) not drawn`);
    t.ok(close(real(at(1, 1)) ?? NaN, 1), `WGSL (simplify ${simplify}): (1, 1) is 1`);
    t.ok(close(real(at(-1, -1)) ?? NaN, 2), `WGSL (simplify ${simplify}): (-1, -1) is 2`);
  }
  for (const { name, ev } of build({ c: `y = if(x > 0, sqrt(x * 2), sqrt(x * 2) * 2)` })
    .evaluators) {
    const { xs, ys } = curve(ev);
    t.ok(
      xs.every((x, i) => (x > 0 ? close(ys[i], Math.sqrt(2 * x)) : Number.isNaN(ys[i]) || x === 0)),
      `JS, ${name}: √(2x) for x > 0, nothing for x < 0`
    );
  }
  // The same guard on both sides is written once, not chosen between.
  const { module } = wgslStage(
    build({ c: 'if(x > 0, sqrt(x * y), if(y > 0, sqrt(x * y), sqrt(x * y) * 2))' }).compiled
  );
  const field = module.slice(module.indexOf('fn versiera_field('));
  const ret = field.split('\n').find(l => l.includes('return')) ?? '';
  t.equal(ret.split('>= 0.0').length - 1, 1, `one guard: ${ret.trim()}`);
  t.end();
});

/** The lines of a module's `versiera_field` function. */
function fieldLines(module: string): string[] {
  const start = module.indexOf('fn versiera_field(');
  const end = module.indexOf('\n}\n', start);
  return module
    .slice(start, end)
    .split('\n')
    .map(l => l.trim());
}

test('2096: a uniform condition is an `if`/`else` on WGSL; a per-pixel one where an arm is dear (D45 B5)', t => {
  const costly = 'sum(sin(k*x) * cos(k*y) / k, k in 1..40)';
  const uniform = build({ n: slider('n := 1', 0, 1), c: `if(n > 0.5, ${costly}, n * x * y)` });
  const lines = fieldLines(wgslStage(uniform.compiled).module);
  t.ok(lines.includes('if ((U.u_n > 0.5)) {'), 'an if on the uniform');
  t.notOk(
    lines.some(l => l.includes('select(') && l.includes('U.u_n > 0.5')),
    'no select on the condition'
  );
  const want = (x: number, y: number, n: number) => {
    if (n <= 0.5) return n * x * y;
    let s = 0;
    for (let k = 1; k <= 40; k++) s += (Math.sin(k * x) * Math.cos(k * y)) / k;
    return s;
  };
  for (const n of [1, 0.25]) {
    const at = fieldAt(uniform, { n });
    t.ok(
      [-1.5, 0.3, 2].every(x =>
        [-0.7, 1.1].every(y => close(real(at(x, y)) ?? NaN, want(x, y, n), 1e-4))
      ),
      `n = ${n}: the taken branch`
    );
  }

  // A per-pixel condition (ticket 2651): an `if` where an arm is dear,
  // here a loop; `select` and no `if` where both are cheap.
  const perPixel = build({
    n: slider('n := 1', 0, 1),
    c: `if(x^2 + y^2 < 0.25, ${costly}, n * x * y)`,
  });
  const pp = fieldLines(wgslStage(perPixel.compiled).module);
  const opened = pp.findIndex(l => /^if \(.* < 0\.25\)/.test(l));
  t.ok(opened >= 0 && opened < pp.findIndex(l => l.startsWith('for ')), 'the loop is in the if');
  const each = fieldAt(perPixel, { n: 1 });
  t.ok(
    [-0.4, 0.1, 0.3, 2].every(x =>
      [-0.7, 0.2].every(y =>
        close(
          real(each(x, y)) ?? NaN,
          want(x, y, x * x + y * y < 0.25 ? 1 : 0.5) * (x * x + y * y < 0.25 ? 1 : 2),
          1e-4
        )
      )
    ),
    'each pixel has its own arm'
  );
  const cheap = fieldLines(
    wgslStage(build({ c: 'if(x^2 + y^2 < 0.25, sin(x), x * y)' }).compiled).module
  );
  t.ok(
    cheap.some(l => l.includes('select(')) && !cheap.some(l => /^if \(/.test(l)),
    'cheap arms: select, and no if'
  );
  // A condition that reads a loop's index (it varies per term) keeps `select`.
  const index = fieldLines(
    wgslStage(
      build({
        n: slider('n := 7', 1, 20),
        c: 'sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..n) - y',
      }).compiled
    ).module
  );
  t.ok(
    index.filter(l => /^if \(/.test(l)).every(l => /^if \(_in\d+\) \{$/.test(l)),
    'a condition on the index: no if'
  );
  t.end();
});

test('2096: an arm declares its own temporaries; a shared subtree is computed before the `if`', t => {
  const built = build({
    n: slider('n := 1', 0, 1),
    c: 'if(n > 0.5, sin(x * y) + exp(x - y) * exp(x - y), sin(x * y) * y) + cos(x * y) * sin(x * y)',
  });
  const lines = fieldLines(wgslStage(built.compiled).module);
  const at = (re: RegExp) => lines.findIndex(l => re.test(l));
  const open = at(/^if \(/);
  const otherwise = at(/^} else \{$/);
  t.ok(open > 0 && otherwise > open, 'an if/else');
  const shared = at(/= sin\(/);
  t.ok(shared >= 0 && shared < open, 'sin(x * y), read by both arms and after, before the if');
  const own = at(/^let _t\d+ = (real_)?exp\(/);
  t.ok(own > open && own < otherwise, "exp(x - y), the first arm's own, inside it");
  for (const n of [1, 0]) {
    const f = fieldAt(built, { n });
    const ok = [-1, 0.5, 1.5].every(x =>
      [-0.5, 2].every(y => {
        const s = Math.sin(x * y);
        const branch = n > 0.5 ? s + Math.exp(2 * (x - y)) : s * y;
        return close(real(f(x, y)) ?? NaN, branch + Math.cos(x * y) * s, 1e-4);
      })
    );
    t.ok(ok, `n = ${n}: the value`);
  }
  t.end();
});

test('2096: the flags are per arm: `if(n > 0.5, sqrt(x * y))`', t => {
  const built = build({ n: slider('n := 1', 0, 1), c: 'if(n > 0.5, sqrt(x * y))' });
  const lines = fieldLines(wgslStage(built.compiled).module);
  t.ok(lines.includes('if ((U.u_n > 0.5)) {'), 'an if');
  const grid = [-2, -0.5, 0.5, 2];
  const off = fieldAt(built, { n: 0.25 });
  t.ok(
    grid.every(x => grid.every(y => real(off(x, y)) === null)),
    'n <= 0.5: nothing drawn'
  );
  const on = fieldAt(built, { n: 1 });
  t.ok(
    grid.every(x =>
      grid.every(y => {
        const v = real(on(x, y));
        return x * y >= 0 ? v !== null && close(v, Math.sqrt(x * y), 1e-4) : v === null;
      })
    ),
    'n > 0.5: √(xy) where xy >= 0, nothing elsewhere'
  );
  // A complex field, with a missing arm: the marker at the root.
  const disc = build({ n: slider('n := 1', 0, 1), c: 'if(n > 0.5, z^2)' });
  t.equal(complex(fieldAt(disc, { n: 0 })(0.5, 0.5)), null, 'complex, n = 0: not drawn');
  const w = complex(fieldAt(disc, { n: 1 })(0.5, 0.5));
  t.ok(w && close(w[0], 0) && close(w[1], 0.5), 'complex, n = 1: z^2');
  t.end();
});
