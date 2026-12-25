/**
 * Ticket 2177: `factorial(n)` and `binomial(n, k)` in builtin-real, for
 * whole-number arguments, on every target.
 */

import test from 'tape';
import { realDomainStatus, realConstraint, realLiteralConstraint } from '@versiera/mathlib';
import { binomial, factorial } from '@versiera/mathlib/numerics';
import { composeRegistry } from './compose-registry.js';
import { toLatex } from '../compiler/latex.js';
import { generated } from '../fixtures/generated.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { parse } from '../parser/parse.js';
import { tokenize } from '../parser/tokenize.js';
import { createMath } from '../api/math.js';

const registry = composeRegistry();
/** `src` over `params` as a WGSL function, run by the interpreter. */
function wgsl(src: string, params: string[]) {
  const { code, helpers } = generated(src, { target: 'wgsl', registry });
  const fn = `fn f(${params.map(p => `${p}: f32`).join(', ')}) -> f32 { return ${code}; }`;
  const module = parseWgsl([...helpers.values(), fn].join('\n'));
  return (...args: number[]) => module.call('f', args) as number;
}

test('factorial and binomial on JS', t => {
  t.deepEqual([0, 1, 2, 3, 4, 5].map(factorial), [1, 1, 2, 6, 24, 120], 'n! for n = 0..5');
  t.equal(factorial(170), 7.257415615307994e306, '170! is the last finite one');
  t.equal(factorial(171), Infinity, '171! overflows');
  t.ok(Number.isNaN(factorial(-1)), 'factorial(-1) is NaN');
  t.ok(Number.isNaN(factorial(2.5)), 'factorial(2.5) is NaN');
  t.equal(binomial(5, 2), 10, 'binomial(5, 2)');
  t.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map(k => binomial(6, k)),
    [1, 6, 15, 20, 15, 6, 1],
    'a row of Pascal’s triangle'
  );
  t.equal(binomial(50, 25), 126410606437752, 'exact below 2^53');
  t.equal(binomial(0, 0), 1, 'binomial(0, 0)');
  t.equal(binomial(5, 6), 0, 'k > n gives 0');
  t.equal(binomial(5, -1), 0, 'k < 0 gives 0');
  t.equal(binomial(2000, 1000), Infinity, 'overflows to ∞');
  t.ok(Number.isNaN(binomial(-1, 0)), 'negative n is NaN');
  t.ok(Number.isNaN(binomial(2.5, 1)), 'non-whole n is NaN');
  t.ok(Number.isNaN(binomial(5, 1.5)), 'non-whole k is NaN');
  t.end();
});

test('factorial and binomial through the compiler and the evaluator', t => {
  const math = createMath();
  t.equal(math.compile('binomial(n, k)')({ n: 5, k: 2 }), 10, 'compiled binomial(5, 2)');
  t.equal(math.compile('factorial(n)')({ n: 5 }), 120, 'compiled factorial(5)');
  t.equal(math.compile('binomial(5, 2) + factorial(5)')({}), 130, 'constants fold');
  t.end();
});

test('factorial and binomial on the GPU (WGSL interpreter)', t => {
  const f = wgsl('factorial(n)', ['n']);
  t.deepEqual(
    [0, 1, 2, 5, 10].map(n => f(n)),
    [1, 1, 2, 120, 3628800],
    'factorial'
  );
  const b = wgsl('binomial(n, k)', ['n', 'k']);
  t.equal(b(5, 2), 10, 'binomial(5, 2)');
  t.deepEqual(
    [0, 1, 2, 3, 4, 5, 6].map(k => b(6, k)),
    [1, 6, 15, 20, 15, 6, 1],
    'a row of Pascal’s triangle'
  );
  t.equal(b(5, 7), 0, 'k > n gives 0');
  t.equal(b(2.5, 1), 3.4028234e38, 'off the domain: the not-drawn value');
  t.end();
});

test('factorial and binomial in LaTeX', t => {
  const latex = (src: string) => toLatex(parse(tokenize(src)), { registry });
  t.equal(latex('factorial(n)'), 'n!');
  t.equal(latex('factorial(n + 1)'), '(n + 1)!');
  t.equal(latex('binomial(n, k)'), '\\binom{n}{k}');
  t.end();
});

test('factorial and binomial: domains, ranges and reference entries', t => {
  const fact = registry.findSignature('factorial', ['real'])!;
  const binom = registry.findSignature('binomial', ['real', 'real'])!;
  const index = { ...realConstraint(0, true, 6, true), integer: true as const };
  t.equal(realDomainStatus(fact.realDomain, [index]), 'inside', 'a sum index');
  t.equal(realDomainStatus(fact.realDomain, [realConstraint(0, true, 6, true)]), 'maybe');
  t.equal(realDomainStatus(fact.realDomain, [realLiteralConstraint(-2)]), 'outside');
  t.equal(
    realDomainStatus(binom.realDomain, [realLiteralConstraint(6), index]),
    'inside',
    'binomial(6, k), k an index'
  );
  t.equal(
    realDomainStatus(binom.realDomain, [realLiteralConstraint(6), realLiteralConstraint(0.5)]),
    'outside'
  );
  const range = fact.targets['js-runtime']!.constraintRule!([index]);
  t.deepEqual([range.real.min.value, range.real.max.value], [1, 720], 'factorial over 0..6');
  const b = binom.targets['js-runtime']!.constraintRule!([realLiteralConstraint(6), index]);
  t.equal(b.real.min.value, 0, 'binomial ≥ 0');
  for (const name of ['factorial', 'binomial']) {
    const op = registry
      .getLibraries()
      .flatMap(l => l.operations)
      .find(o => o.name === name);
    t.ok(op?.fullName && op.documentation && op.url, `${name} has reference metadata`);
  }
  t.end();
});
