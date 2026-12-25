import test from 'tape';
import {
  createBuiltinRealLibrary,
  createBuiltinRealOperations,
  OperationRegistry,
  createConstraint,
  createRange,
  isUnboundedRange,
  pointRange,
  rangeContains,
  realConstraint,
  unboundedConstraint,
  type Constraint,
  type Range,
} from '@versiera/mathlib';
import { generated } from '../fixtures/generated.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';
import { toLatex } from '../compiler/latex.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';

// Ticket 0122: every builtin-real constraint rule, checked like the 0250
// `powerRange` property test: sample points in each argument range,
// evaluate the function, and check the result lies in the claimed range.

type Rule = (args: Constraint[]) => Constraint;

interface RealOp {
  name: string;
  arity: number;
  evaluate: (...args: number[]) => number;
  rule: Rule;
}

const OPS: RealOp[] = createBuiltinRealOperations().flatMap(op => {
  const sig = op.signatures[0];
  const js = sig.targets['js-runtime'];
  if (!js?.constraintRule || !js.evaluate) return [];
  const evaluate = js.evaluate as (...args: number[]) => number;
  return [{ name: op.name, arity: sig.argTypes.length, evaluate, rule: js.constraintRule }];
});

/** Argument ranges of every shape: spanning zero, touching it, one-signed, unbounded. */
const SHAPES: Range[] = (
  [
    [-1, true, 2, true],
    [-2, false, 2, false],
    [0, true, 1, true],
    [0, false, 1, true],
    [-1, true, 0, false],
    [0.5, true, 3, true],
    [-3, false, -0.5, false],
    [-2.5, true, 1.5, true],
    [0, true, 0, true],
    [2, true, 2, true],
    [-Infinity, false, Infinity, false],
    [0, true, Infinity, false],
    [-Infinity, false, -1, true],
  ] as Array<[number, boolean, number, boolean]>
).map(([a, ai, b, bi]) => createRange(a, ai, b, bi));

/** Points in `r`: its attained endpoints and a sweep of interior points. */
function samples(r: Range): number[] {
  const lo = isFinite(r.min.value) ? r.min.value : Math.min(-50, r.max.value - 50);
  const hi = isFinite(r.max.value) ? r.max.value : Math.max(50, r.min.value + 50);
  const out: number[] = [];
  const steps = 32;
  for (let k = 0; k <= steps; k++) out.push(lo + ((hi - lo) * k) / steps);
  // Points near zero, and far out where exp, tanh and atan saturate in doubles.
  for (const s of [5e-324, 1e-17, 1e-3, 0.25, 0.5, 1.5, 40, 800, 1e17]) out.push(s, -s);
  return [...out, r.min.value, r.max.value, 0].filter(v => rangeContains(r, v));
}

function show(r: Range): string {
  return `${r.min.inclusive ? '[' : '('}${r.min.value}, ${r.max.value}${r.max.inclusive ? ']' : ')'}`;
}

/**
 * Argument tuples: every shape for a unary op, every pair for a binary
 * one, and for a ternary one (clamp, ticket 0640) every shape of the
 * first argument with a few shapes of the other two.
 */
function argShapes(arity: number): Range[][] {
  if (arity === 1) return SHAPES.map(r => [r]);
  if (arity === 2) return SHAPES.flatMap(a => SHAPES.map(b => [a, b]));
  const few = [SHAPES[0], SHAPES[3], SHAPES[6], SHAPES[9], SHAPES[10]];
  return SHAPES.flatMap(a => few.flatMap(b => few.map(c => [a, b, c])));
}

/** Every 4th sample past the first argument of a ternary op, to keep the product small. */
function points(ranges: Range[]): number[][] {
  return ranges.reduce<number[][]>(
    (acc, r, i) =>
      acc.flatMap(prefix =>
        samples(r)
          .filter((_, k, all) => ranges.length < 3 || i === 0 || k % 4 === 0 || k >= all.length - 3)
          .map(v => [...prefix, v])
      ),
    [[]]
  );
}

test('builtin-real rules contain every sampled value (property, 0122)', t => {
  let failures = 0;
  let checked = 0;
  for (const op of OPS) {
    for (const ranges of argShapes(op.arity)) {
      const out = op.rule(ranges.map(r => createConstraint(r, pointRange(0))));
      for (const args of points(ranges)) {
        const y = op.evaluate(...args);
        checked++;
        // NaN lies in no range, so only a rule that claims nothing may produce it.
        const ok = Number.isNaN(y)
          ? isUnboundedRange(out.real)
          : !isFinite(y) || rangeContains(out.real, y);
        if (!ok) {
          failures++;
          t.fail(
            `${op.name}(${ranges.map(show).join(', ')}) = ${show(out.real)} misses ${op.name}(${args.join(', ')}) = ${y}`
          );
        }
      }
    }
  }
  t.ok(OPS.length >= 13, `${OPS.length} rules checked`);
  t.equal(failures, 0, `${checked} sampled values lie in their computed ranges`);
  t.end();
});

test('builtin-real rules: the ranges in ticket 0122', t => {
  const rule = (name: string): Rule => {
    const op = OPS.find(o => o.name === name);
    if (!op) throw new Error(`no rule for ${name}`);
    return op.rule;
  };
  const ALL = realConstraint(-Infinity, false, Infinity, false);
  const real = (c: Constraint) => [
    c.real.min.value,
    c.real.max.value,
    c.real.min.inclusive,
    c.real.max.inclusive,
  ];
  t.deepEqual(real(rule('abs')([ALL])), [0, Infinity, true, false], 'abs: [0, ∞)');
  t.deepEqual(
    real(rule('abs')([realConstraint(-2, true, 1, true)])),
    [0, 2, true, true],
    'abs over [-2, 1]: [0, 2]'
  );
  // The ticket's open ranges, closed where doubles reach the endpoint.
  t.deepEqual(real(rule('exp')([ALL])), [0, Infinity, true, false], 'exp: [0, ∞), exp(-800) is 0');
  t.deepEqual(real(rule('sin')([ALL])), [-1, 1, true, true], 'sin: [-1, 1]');
  t.deepEqual(real(rule('cos')([ALL])), [-1, 1, true, true], 'cos: [-1, 1]');
  t.deepEqual(real(rule('tanh')([ALL])), [-1, 1, true, true], 'tanh: [-1, 1], tanh(20) is 1');
  t.deepEqual(real(rule('cosh')([ALL])), [1, Infinity, true, false], 'cosh: [1, ∞)');
  t.deepEqual(
    real(rule('sqrt')([realConstraint(0, true, Infinity, false)])),
    [0, Infinity, true, false],
    'sqrt of x ≥ 0: [0, ∞)'
  );
  t.deepEqual(
    rule('sqrt')([realConstraint(-1, true, 4, true)]),
    unboundedConstraint(),
    'sqrt of a possibly negative argument claims nothing'
  );
  t.deepEqual(
    real(
      rule('clamp')([ALL, realConstraint(0.3, true, 0.3, true), realConstraint(1, true, 1, true)])
    ),
    [0.3, 1, true, true],
    'clamp(x, 0.3, 1): [0.3, 1] (ticket 0640)'
  );
  t.end();
});

test('builtin-real rules claim nothing for an argument that is not provably real (0122)', t => {
  const notReal = [
    unboundedConstraint(),
    createConstraint(createRange(0, true, 1, true), createRange(0, true, 1, true)),
  ];
  for (const op of OPS) {
    for (const c of notReal) {
      const args = Array.from({ length: op.arity }, () => c);
      t.deepEqual(op.rule(args), unboundedConstraint(), `${op.name} of a complex argument`);
    }
  }
  t.end();
});

// Ticket 0290: exp, sinh, cosh and tanh compile to WGSL helpers, not the
// built-ins, and codegen declares each helper with what it calls.
test('builtin-real: exp and the hyperbolics emit WGSL helpers', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  const wgsl = (source: string) => generated(source, { target: 'wgsl', registry: reg });
  const e = wgsl('exp(x) + 1');
  t.match(e.code, /real_exp\(x\)/, 'exp(x) calls real_exp');
  t.ok(e.helpers.has('real_exp'), 'real_exp is declared');
  const th = wgsl('tanh(2 * x)');
  t.match(th.code, /real_tanh\(/, 'tanh calls real_tanh');
  t.deepEqual(
    ['real_exp', 'real_sinh', 'real_tanh'].map(n => th.helpers.has(n)),
    [true, true, true],
    'real_tanh comes with real_sinh and real_exp'
  );
  t.notOk(wgsl('sin(x)').helpers.size, 'sin stays a built-in');
  t.end();
});

// Ticket 0640: clamp(x, lo, hi) is min(max(x, lo), hi) on every target,
// NaN and lo > hi included; the shaders inline it rather than call the
// built-ins, which differ from it when lo > hi.
test('builtin-real: clamp', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  const op = createBuiltinRealOperations().find(o => o.name === 'clamp');
  const evaluate = op?.signatures[0].targets['js-runtime']?.evaluate as
    | ((...a: number[]) => number)
    | undefined;
  if (!evaluate) throw new Error('no clamp');
  const cases: Array<[number, number, number]> = [
    [-1, 0, 1],
    [0.5, 0, 1],
    [2, 0, 1],
    [NaN, 0, 1],
    [0.5, NaN, 1],
    [0.5, 0, NaN],
    [2, 3, 1],
    [0, 3, 1],
  ];
  for (const [x, lo, hi] of cases) {
    t.ok(
      Object.is(evaluate(x, lo, hi), Math.min(Math.max(x, lo), hi)),
      `clamp(${x}, ${lo}, ${hi}) = min(max(x, lo), hi)`
    );
  }
  t.equal(
    generated('clamp(x, 0.3, 1)', { target: 'wgsl', registry: reg }).code,
    'min(max(x, 0.3), 1.0)',
    'WGSL inlines min(max(…))'
  );
  t.equal(
    toLatex(parse(tokenize('clamp(x, 0.3, 1)')), { registry: reg }),
    '\\operatorname{clamp}(x, 0.3, 1)',
    'LaTeX names the operator'
  );
  t.end();
});

// Ticket 2774: mod prints in function form, `mod(x, y)`, as the owner asked:
// the common notation, and no loose binary operator inside a larger expression.
test('builtin-real: mod prints as \\operatorname{mod}(x, y) in LaTeX', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  const latex = (source: string) => toLatex(parse(tokenize(source)), { registry: reg });
  t.equal(latex('mod(x, 22)'), '\\operatorname{mod}(x, 22)', 'a call');
  t.equal(
    latex('mod(x + 1, 22)'),
    '\\operatorname{mod}(x + 1, 22)',
    'a sum inside needs no parentheses'
  );
  t.notOk(latex('2 * mod(x, 3)').includes('bmod'), 'no \\bmod');
  t.end();
});

// Ticket 2082: fract(x) = x - floor(x), in [0, 1), on JS and through the
// shaders' built-in `fract`, whose definition is the same `x - floor(x)`.
test('builtin-real: mod keeps the bits of a small first argument (2572)', t => {
  const op = createBuiltinRealOperations().find(o => o.name === 'mod');
  const mod = op?.signatures[0].targets['js-runtime']?.evaluate as
    | ((x: number, y: number) => number)
    | undefined;
  if (!mod) throw new Error('no mod');
  for (const [x, y, want] of [
    [0.3, 1, 0.3],
    [1.23e-14, 1, 1.23e-14],
    [1e-17, 1, 1e-17],
    [1, 1e22, 1],
    [5.5, 2, 1.5],
    [-1, 3, 2],
    [1, -3, -2],
    [-5.5, -2, -1.5],
    [-0.25, 1, 0.75],
    [0.25, -1, -0.75],
    [6, 3, 0],
    [-6, 3, 0],
  ]) {
    t.equal(mod(x, y), want, `mod(${x}, ${y}) is ${want}`);
  }
  t.ok(Object.is(mod(6, -3), -0), 'a zero has the sign of y');
  t.ok(Number.isNaN(mod(1, 0)), 'mod(x, 0) is NaN');
  t.equal(mod(-1e-20, 3), 3, 'a remainder that rounds to y is y, inside the declared range');
  t.end();
});

test('builtin-real: fract', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  const op = createBuiltinRealOperations().find(o => o.name === 'fract');
  const evaluate = op?.signatures[0].targets['js-runtime']?.evaluate as
    | ((x: number) => number)
    | undefined;
  if (!evaluate) throw new Error('no fract');
  const wgsl = generated('fract(x)', { target: 'wgsl', registry: reg }).code;
  t.equal(wgsl, 'fract(x)', 'WGSL calls the built-in');
  t.equal(
    toLatex(parse(tokenize('fract(x)')), { registry: reg }),
    '\\operatorname{fract}(x)',
    'LaTeX has no notation, so it names the operator'
  );
  const shader = parseWgsl(`fn f(x: f32) -> f32 { return ${wgsl}; }`);
  for (const [x, want] of [
    [2.75, 0.75],
    [-0.25, 0.75],
    [3, 0],
    [-3, 0],
    [0, 0],
  ]) {
    t.equal(evaluate(x), want, `fract(${x}) is ${want} on JS`);
    t.equal(shader.call('f', [x]), want, `and through the WGSL interpreter`);
  }
  t.ok(Number.isNaN(evaluate(Infinity)), 'fract(∞) is NaN, as ∞ - ∞');
  t.equal(
    evaluate(-1e-20),
    1,
    'a tiny negative x rounds to 1 in doubles: the rule closes that end'
  );
  t.deepEqual(
    op?.signatures.map(s => s.argTypes),
    [['real']],
    'real only, like floor: a complex argument has no signature'
  );
  const rule = op?.signatures[0].targets['js-runtime']?.constraintRule;
  const range = rule?.([realConstraint(-Infinity, false, Infinity, false)]).real;
  t.deepEqual(
    range && [range.min.value, range.max.value, range.min.inclusive, range.max.inclusive],
    [0, 1, true, true],
    'fract: [0, 1]'
  );
  t.end();
});
