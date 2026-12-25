/**
 * Ticket 2604: a long chain of definitions compiles, and an expression
 * nested too deep is a diagnostic on its own cell. Nothing throws.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { NESTING_MAX } from '../parser/codes.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from './program.js';

const registry = composeRegistry([]);
const compile = (sources: readonly string[], options = {}) =>
  compileProgram(
    {
      cells: sources.map((source, k) => ({ id: `c${k}`, source })),
      axes: ['x', 'y'],
      complex: 'z',
      ...options,
    },
    { registry }
  );
const errors = (r: ReturnType<typeof compile>) =>
  r.diagnostics.filter(d => d.severity === 'error').map(d => `${d.cellId}: ${d.message}`);

const chain = (n: number, head: string, next: (k: number) => string, last: string) => [
  head,
  ...Array.from({ length: n }, (_, k) => next(k + 1)),
  last,
];
const step = (k: number) => `a${k} := sin(a${k - 1}) + 1`;
/** Past where every pass used to overflow; the first chain is the 5000 a generated plot may have. */
const N = 1500;

const CHAINS: Record<string, readonly string[]> = {
  'a curve over constants': chain(5000, 'a0 := 1', step, 'y = a5000 * x'),
  'a curve': chain(5000, 'a0 := x', step, 'y = a5000'),
  'a curve, written last to first': chain(N, 'a0 := x', step, `y = a${N}`).reverse(),
  'names for names': chain(N, 'a0 := x', k => `a${k} := a${k - 1}`, `y = a${N}`),
  'a field': chain(N, 'a0 := x * y', step, `a${N}`),
  'an implicit curve': chain(N, 'a0 := x * y', step, `a${N} = 1`),
  'a complex field': chain(N, 'a0 := z', step, `a${N}`),
  'a point': chain(N, 'a0 := 1', step, `(a${N}, 1)`),
  'a parametric curve': chain(N, 'a0 := 1', step, `{ (t, a${N} + t) : 0 <= t <= 1 }`),
  conditionals: chain(N, 'a0 := x', k => `a${k} := if(x > ${k}, ${k}, a${k - 1})`, `y = a${N}`),
  'values that may not be real': chain(N, 'a0 := x', k => `a${k} := sqrt(a${k - 1})`, `y = a${N}`),
};

test('2604: a long chain of definitions compiles', t => {
  for (const [name, sources] of Object.entries(CHAINS)) {
    const r = compile(sources);
    t.deepEqual(errors(r), [], `${name}: no errors`);
    t.ok(r.value.plan.stages.length > 0, `${name}: draws`);
  }
  t.end();
});

/** The drawn points of the only curve: x to y. */
function samples(sources: readonly string[]): Map<number, number> {
  const { value } = compile(sources);
  const ev = createEvaluator(value, { registry });
  const view = { ranges: { 'axis:x': [-2, 2], 'axis:y': [-2, 2] } };
  const [curve] = Object.values(ev.run(ev.all(), view as never).curves);
  return new Map([...curve.xs].map((x, i) => [x, curve.ys[i]]));
}

test('2604: a long chain computes what the same steps in one cell do', t => {
  // `longChain` starts at 64 definitions: below and above it, the same curve.
  for (const n of [10, 100, 300]) {
    const got = samples(chain(n, 'a0 := x', step, `y = a${n}`));
    let off = 0;
    for (const [x, y] of got) {
      let want = x;
      for (let k = 0; k < n; k++) want = Math.sin(want) + 1;
      if (!(Math.abs(y - want) <= 1e-12)) off++;
    }
    t.ok(got.size > 10, `${n}: it is drawn`);
    t.equal(off, 0, `${n}: every sample is right`);
  }
  // No value for x <= 0, read in one branch only.
  const branch = chain(100, 'a0 := if(x > 0, x)', k => `a${k} := a${k - 1} + 1`, '');
  const got = samples([...branch.slice(0, -1), 'y = if(x < 1, 7, a100)']);
  t.ok(
    [...got].some(([x, y]) => x < 0 && y === 7),
    'the other branch draws where it has no value'
  );
  t.ok(
    [...got].some(([x, y]) => x > 1 && Math.abs(y - x - 100) < 1e-9),
    'and the chain where it is read'
  );
  t.end();
});

const rep = (n: number, f: (k: number) => string) =>
  Array.from({ length: n }, (_, k) => f(k)).join('');
const wrap = (n: number, open: string, inner = 'x', close = ')') =>
  `y = ${open.repeat(n)}${inner}${close.repeat(n)}`;

const DEEP: Record<string, (n: number) => readonly string[]> = {
  powers: n => [`y = x${rep(n, () => '^x')}`],
  calls: n => [wrap(n, 'sin(')],
  parentheses: n => [wrap(n, '(')],
  lists: n => [`${'['.repeat(n)}1${']'.repeat(n)}`],
  sums: n => [wrap(n, 'x + (')],
  'a Horner form': n => [wrap(n, 'x * (1 + ')],
  'a continued fraction': n => [wrap(n, '1 / (1 + ')],
  conditionals: n => [`y = ${rep(n, k => `if(x > ${k}, ${k}, `)}0${')'.repeat(n)}`],
  'indexes, with no bracket inside another': n => [`y = x${'[0]'.repeat(n)}`],
  'remainders, with no bracket': n => [`y = x${rep(n, () => ' % 3')}`],
  'functions in functions': n =>
    chain(n, 'f0(x) := x', k => `f${k}(x) := sin(f${k - 1}(x)) + 1`, `y = f${n}(x)`),
};

test('2604: an expression nested too deep is a limit on its cell, and the others draw', t => {
  for (const [name, make] of Object.entries(DEEP)) {
    for (const n of [NESTING_MAX + 100, 10 * NESTING_MAX]) {
      const r = compile([...make(n), 'y = x^2']);
      const bad = r.diagnostics.filter(d => d.severity === 'error');
      t.equal(bad.length, 1, `${name}, ${n} deep: one error`);
      t.equal(bad[0]?.code, 'not-supported', `${name}, ${n} deep: a limit`);
      t.equal(bad[0]?.limit, 'deep-nesting', `${name}, ${n} deep: this one`);
      t.ok(bad[0]?.message.includes(`more than ${NESTING_MAX} levels`), `${name}: says the limit`);
      t.ok(r.value.plan.stages.length > 0, `${name}, ${n} deep: the other cell draws`);
    }
  }
  t.end();
});

test('2604: what is nested less deep compiles as before', t => {
  for (const [name, make] of Object.entries(DEEP)) {
    if (name.startsWith('indexes')) continue; // a number has no members
    t.deepEqual(errors(compile(make(100))), [], `${name}, 100 deep`);
  }
  t.deepEqual(errors(compile([`y = ${'-'.repeat(5000)}x`])), [], '5000 signs are one level');
  t.deepEqual(errors(compile([`y = x${rep(2000, k => ` - ${k} * x`)}`])), [], 'a long sum is one');
  t.end();
});

test('2604: a caller that has used most of the call stack still gets a plan', t => {
  // Go down until the stack overflows, then compile a little above there.
  let result: ReturnType<typeof compile> | undefined;
  const down = (): number => {
    let left: number;
    try {
      left = down();
    } catch {
      return 0;
    }
    if (left === 1200) result = compile([...DEEP.calls(400), 'y = x^2']);
    return left + 1;
  };
  t.doesNotThrow(down, 'nothing is thrown');
  t.ok(result && result.value.plan.stages.length > 0, 'the shallow cell draws');
  t.notOk(
    result?.diagnostics.some(d => /call stack/.test(d.message)),
    'and no message is the engine’s own'
  );
  t.end();
});

test('2745: a field reads the last of a long chain of slider definitions as a uniform', t => {
  // From 64 definitions on, a kernel lowers each before those that read
  // it. That walk went under the value the plan computes on the CPU, so
  // the shader wrote the whole chain and read the slider, which its plan
  // does not list: an error where 62 definitions drew.
  for (const n of [10, 62, 63, 200]) {
    for (const last of [`sin(x * q${n}) + y`, `z * q${n}`]) {
      const r = compileProgram(
        {
          cells: [
            { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
            { id: 'q0', source: 'q0 := a' },
            ...Array.from({ length: n }, (_, k) => ({
              id: `q${k + 1}`,
              source: `q${k + 1} := sin(q${k}) + a`,
            })),
            { id: 'f', source: last },
          ],
          axes: ['x', 'y'],
          complex: 'z',
        },
        { registry }
      );
      t.deepEqual(errors(r), [], `${n} definitions under \`${last}\`: no errors`);
      const shader = Object.values(r.value.code).find(c => c.kind === 'wgsl');
      const module = shader && 'module' in shader ? shader.module : '';
      t.ok(module.length > 0, 'a shader');
      t.notOk(
        /sin\(/.test(module) && n > 62 && last.startsWith('z'),
        'which writes none of the chain'
      );
    }
  }
  t.end();
});
