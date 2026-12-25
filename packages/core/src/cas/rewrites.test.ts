/**
 * Ticket 0220 (ADR D30 §2, §8): every CAS rewrite declares the number
 * systems it holds in, and `simplify` applies it only there.
 */

import test from 'tape';
import { simplify } from './simplify.js';
import { createCASContext } from './context.js';
import { REWRITES, allows } from './rewrites.js';
import type { NumberSystem, RewriteName } from './rewrites.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { realConstraint, type Constraint } from '@versiera/mathlib';
import { parse, serialize, tokenize } from '../parser/main.js';

const registry = composeRegistry();
const REAL = realConstraint(-Infinity, false, Infinity, false);
const NONNEGATIVE = realConstraint(0, true, Infinity, false);

function simplified(
  source: string,
  numbers?: NumberSystem,
  constraints: Record<string, Constraint> = {}
): string {
  const context = createCASContext(registry, new Map(Object.entries(constraints)), numbers);
  return serialize(simplify(parse(tokenize(source)), context));
}

test('rewrites: every rule and the systems it holds in', t => {
  const table = Object.fromEntries(
    Object.entries(REWRITES).map(([name, rule]) => [name, [...rule.holdsIn]])
  );
  t.deepEqual(table, {
    'fold-literal-call': ['real', 'complex'],
    'fold-literal-arithmetic': ['real', 'complex'],
    'fold-logic': ['real', 'complex'],
    'fold-comparison': ['real', 'complex'],
    'combine-like-terms': ['real', 'complex'],
    'zero-product': ['real', 'complex'],
    'merge-integer-exponents': ['real', 'complex'],
    'power-one': ['real', 'complex'],
    'power-zero': ['real', 'complex'],
    'square-of-sqrt': ['complex'],
    'sqrt-of-square-nonnegative': ['real', 'complex'],
    'sqrt-of-square-real': ['real', 'complex'],
    'conditional-constant': ['real', 'complex'],
    'conditional-equal-values': ['real', 'complex'],
    'conditional-not': ['real', 'complex'],
    'conditional-merge': ['real', 'complex'],
  });
  for (const [name, rule] of Object.entries(REWRITES)) {
    t.ok(rule.holdsIn.length > 0 && rule.rule && rule.why, `${name} states where and why`);
  }
  t.end();
});

test('rewrites: a rule with no declaration is not applied', t => {
  const context = createCASContext(registry);
  t.notOk(allows(context, 'no-such-rule' as RewriteName), 'an undeclared name');
  t.ok(allows(context, 'square-of-sqrt'), 'the default system is ℂ');
  t.notOk(allows(createCASContext(registry, undefined, 'real'), 'square-of-sqrt'), 'not in ℝ');
  t.end();
});

test('rewrites: sqrt(u)^2 → u holds in ℂ only', t => {
  t.equal(simplified('sqrt(x)^2'), 'x', 'ℂ (the default)');
  t.equal(simplified('sqrt(x)^2', 'real'), 'sqrt(x) ** 2', 'ℝ: kept, NaN for x < 0');
  t.equal(simplified('sqrt(x) * sqrt(x)'), 'x', 'ℂ: the product merges, then the rule');
  t.equal(simplified('sqrt(x) * sqrt(x)', 'real'), 'sqrt(x) ** 2', 'ℝ: merges only');
  t.equal(simplified('sqrt(x)^4'), 'x ** 2', 'an even power');
  t.equal(simplified('sqrt(x)^-2'), 'x ** -1', 'a negative even power');
  t.equal(simplified('sqrt(x)^3'), 'sqrt(x) ** 3', 'an odd power is left');
  t.end();
});

test('rewrites: sqrt(u^2) is abs(u) for real u, and u for u ≥ 0', t => {
  for (const numbers of ['complex', 'real'] as const) {
    t.equal(simplified('sqrt(x^2)', numbers, { x: REAL }), 'abs(x)', `${numbers}: real x`);
    t.equal(simplified('sqrt(x^2)', numbers, { x: NONNEGATIVE }), 'x', `${numbers}: x ≥ 0`);
    t.equal(
      simplified('sqrt((x + 1)^2)', numbers, { x: NONNEGATIVE }),
      '1 + x',
      `${numbers}: x + 1 ≥ 1`
    );
  }
  t.equal(simplified('sqrt(x^2)'), 'sqrt(x ** 2)', 'x of unknown type: sqrt(i^2) is i, not 1');
  t.equal(simplified('sqrt(x^3)', undefined, { x: REAL }), 'sqrt(x ** 3)', 'only a square');
  t.end();
});

test('rewrites: a literal call folds with the system’s signature', t => {
  t.equal(simplified('sqrt(-4)'), '2i', 'ℂ: sqrt(-4) is 2i');
  t.equal(simplified('sqrt(-4)', 'real'), 'NaN', 'ℝ: NaN');
  t.equal(simplified('sqrt(4)'), '2', 'inside the real domain: the real algorithm');
  t.equal(simplified('log(-1)', 'real'), 'NaN', 'ℝ: log(-1) is NaN');
  t.notEqual(simplified('log(-1)'), 'NaN', 'ℂ: log(-1) is iπ');
  t.equal(simplified('(-8)^(1/3)', 'real'), 'NaN', 'ℝ: a fractional power of a negative');
  t.notEqual(simplified('(-8)^(1/3)'), 'NaN', 'ℂ: the principal cube root');
  t.equal(simplified('(-2)^3'), '-8', 'an integer power stays real');
  t.end();
});

test('rewrites: the conditional — D45 B6’s rewrites, in ℝ and in ℂ (ticket 1063)', t => {
  for (const numbers of ['complex', 'real'] as const) {
    const at = (s: string) => `${numbers}: ${s}`;
    t.equal(simplified('if(true, x, y)', numbers), 'x', at('if(true, a, b) → a'));
    t.equal(simplified('if(false, x, y)', numbers), 'y', at('if(false, a, b) → b'));
    t.equal(simplified('if(x > 0, y, y)', numbers), 'y', at('if(c, a, a) → a'));
    t.equal(simplified('if(!(x > 0), y, 1)', numbers), 'if(x > 0, 1, y)', at('if(!c, a, b)'));
    t.equal(
      simplified('if(x > 0, y, x < -1, y, 1)', numbers),
      'if(x > 0 || x < -1, y, 1)',
      at('equal adjacent values join their conditions')
    );
    // Through B1's nesting, each rule applies to a pair of a longer chain.
    t.equal(simplified('if(x > 0, y, false, 2, 3)', numbers), 'if(x > 0, y, 3)', at('false'));
    t.equal(simplified('if(x > 0, y, true, 2, 3)', numbers), 'if(x > 0, y, 2)', at('true'));
    t.equal(simplified('if(x > 0, y, true, 2)', numbers), 'if(x > 0, y, 2)', at('true, no else'));
    t.equal(simplified('if(false, x, y > 0, y)', numbers), 'if(y > 0, y)', at('a missing else'));
    t.equal(
      simplified('if(x > 0, 1, x < 1, 2, y > 0, 2, 2)', numbers),
      'if(x > 0, 1, 2)',
      at('merged, then equal to the last value')
    );
    t.equal(
      simplified('if(x > 0, y, !(x < -1), 2, 3)', numbers),
      'if(x > 0, y, x < -1, 3, 2)',
      at('! in the last pair')
    );
    // Not applied: a missing last value has no spelling, and `!` needs both values.
    t.equal(simplified('if(false, x)', numbers), 'if(false, x)', at('no value stays'));
    t.equal(simplified('if(!(x > 0), y)', numbers), 'if(!(x > 0), y)', at('! with no else'));
    // Each argument is simplified on its own; nothing is distributed in.
    t.equal(
      simplified('if(x > 0 && true, y + y, 2 * 3)', numbers),
      'if(x > 0 && true, 2 * y, 6)',
      at('values simplified')
    );
    t.equal(simplified('if(x > 0, y, 1) + 1', numbers), '1 + if(x > 0, y, 1)', at('+ 1 stays'));
    t.equal(simplified('2 * if(x > 0, y, 1)', numbers), '2 * if(x > 0, y, 1)', at('2 * stays'));
    t.equal(simplified('if(2 > 1, x, y)', numbers), 'x', at('a condition that folds'));
  }
  t.end();
});

test('rewrites: no canceling of a term that may have no value (D45 B6, ticket 1063)', t => {
  const g = 'if(x > 0, x)';
  for (const numbers of ['complex', 'real'] as const) {
    const at = (s: string) => `${numbers}: ${s}`;
    t.equal(simplified(`${g} - ${g}`, numbers), `${g} - ${g}`, at('u - u stays'));
    t.equal(simplified(`${g} / ${g}`, numbers), `${g} / ${g}`, at('u / u stays'));
    t.equal(simplified(`${g} ^ 0`, numbers), `${g} ** 0`, at('u^0 stays'));
    t.equal(simplified(`0 * ${g}`, numbers), `0 * ${g}`, at('0 * u stays'));
    t.equal(simplified(`0 * exp(${g})`, numbers), `0 * exp(${g})`, at('absorbing: exp(u)'));
    t.equal(simplified(`(${g} + 1) ^ 0`, numbers), `(1 + ${g}) ** 0`, at('absorbing: u + 1'));
    t.equal(simplified(`${g} + 2 * ${g} - 3 * ${g}`, numbers), `${g} + 2 * ${g} - 3 * ${g}`);
    // What does not drop a term still applies.
    t.equal(simplified(`${g} + ${g}`, numbers), `2 * ${g}`, at('u + u → 2u'));
    t.equal(simplified(`2 * ${g} - ${g}`, numbers), g, at('2u - u → u'));
    t.equal(simplified(`${g} * ${g}`, numbers), `${g} ** 2`, at('u · u → u²'));
    // A value everywhere: the rules fire.
    const h = 'if(x > 0, x, 1)';
    t.equal(simplified(`${h} - ${h}`, numbers), '0', at('both values: u - u → 0'));
    t.equal(simplified(`${h} / ${h}`, numbers), '1', at('both values: u / u → 1'));
    t.equal(simplified('if(x > 0, x) > 1 && true', numbers), 'if(x > 0, x) > 1 && true');
    t.equal(
      simplified('0 * if(if(x > 0, x) > 1, 1, 2)', numbers),
      '0',
      at('a condition has a value')
    );
    t.equal(simplified('x - x', numbers), '0', at('x - x still simplifies'));
    t.equal(simplified('x / x', numbers), '1', at('x / x still simplifies'));
    t.equal(simplified('x ^ 0', numbers), '1', at('x^0 still simplifies'));
    t.equal(simplified('0 * x', numbers), '0', at('0 * x still simplifies'));
  }
  t.end();
});

test('rewrites: names the context says may have no value are not canceled (ticket 1063)', t => {
  const context = { ...createCASContext(registry), noValue: new Set(['g']) };
  const run = (source: string) => serialize(simplify(parse(tokenize(source)), context));
  t.equal(run('g - g'), 'g - g', 'g - g');
  t.equal(run('g / g'), 'g / g', 'g / g');
  t.equal(run('g ^ 0'), 'g ** 0', 'g^0');
  t.equal(run('0 * g'), '0 * g', '0 * g');
  t.equal(run('h - h'), '0', 'another name cancels');
  t.end();
});

test('rewrites: a term undefined on an interval leaves a guard when it cancels (ticket 2591)', t => {
  for (const [source, expected] of [
    ['sqrt(x) - sqrt(x)', '0 * sqrt(x)'],
    ['x * sqrt(x) / sqrt(x)', 'x * (1 + 0 * sqrt(x))'],
    ['log(x) - log(x) + 1', '1 + 0 * log(x)'],
    ['2 * asin(x) - asin(x) - asin(x)', '0 * asin(x)'],
    ['0 * log(x)', '0 * log(x)'],
    ['exp(sqrt(x)) - exp(sqrt(x))', '0 * exp(sqrt(x))'],
    ['x ^ 0.5 - x ^ 0.5', '0 * x ** 0.5'],
  ] as const) {
    t.equal(simplified(source, 'real'), expected, `real: ${source}`);
    t.equal(simplified(expected, 'real'), expected, `real: ${expected} is a fixed point`);
  }
  // Over ℂ each has a value for every x but isolated points.
  t.equal(simplified('sqrt(x) - sqrt(x)', 'complex'), '0');
  t.equal(simplified('x * sqrt(x) / sqrt(x)', 'complex'), 'x');
  for (const numbers of ['complex', 'real'] as const) {
    const at = (s: string) => `${numbers}: ${s}`;
    // No complex signature: undefined off the domain in both systems.
    t.equal(simplified('factorial(x) - factorial(x)', numbers), '0 * factorial(x)', at('x!'));
    t.equal(simplified('mod(x, 0) - mod(x, 0)', numbers), '0 * mod(x, 0)', at('mod 0'));
    // Isolated points, and arguments inside the domain, still cancel.
    t.equal(simplified('mod(x, y) - mod(x, y)', numbers), '0', at('a divisor of 0 is a point'));
    t.equal(simplified('1 / x - 1 / x', numbers), '0', at('1/x'));
    t.equal(simplified('tan(x) / tan(x)', numbers), '1', at('tan'));
    t.equal(
      simplified('sqrt(exp(x)) - sqrt(exp(x))', numbers, { x: REAL }),
      '0',
      at('sqrt of a positive')
    );
    t.equal(simplified('3 * x - x', numbers), '2 * x', at('3x - x'));
    // Nothing is dropped, so nothing is guarded.
    t.equal(simplified('3 * log(x) - log(x)', numbers), '2 * log(x)', at('3u - u'));
  }
  const context = { ...createCASContext(registry), gaps: new Set(['g']) };
  t.equal(serialize(simplify(parse(tokenize('g - g + x')), context)), '0 * g + x', 'a listed name');
  t.end();
});
