/**
 * Ticket 0209 (ADR D30 §1–§2): real domains and strict positions as
 * registry data, checked against the implementations, and the range
 * rules constraint inference reads from the registry.
 */

import test from 'tape';
import { parse, tokenize } from '../parser/main.js';
import { createCASContext } from '../cas/context.js';
import { getNodeConstraint } from '../cas/constraint-inference.js';
import { simplify } from '../cas/simplify.js';
import type { ProgramInput } from '../analysis/input.js';
import { parseProgram } from '../analysis/parse.js';
import { resolve } from '../analysis/resolve.js';
import { order } from '../analysis/order.js';
import { elaborate } from '../analysis/elaborate.js';
import { inferTypes } from '../analysis/type.js';
import { composeRegistry } from './compose-registry.js';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  type OperationSignature,
  type RealDomain,
  complexLiteralConstraint,
  isPurelyReal,
  realConstraint,
  realLiteralConstraint,
  unboundedConstraint,
  type Constraint,
  POW_DOMAIN,
  auditRealDomains,
  describeRealDomain,
  interval,
  intervalDomain,
  isRealSignature,
  isStrictAt,
  realDomainGuard,
  realDomainStatus,
} from '@versiera/mathlib';

const REAL = realConstraint(-Infinity, false, Infinity, false);
const real = (min: number, max: number) => realConstraint(min, true, max, true);
const point = realLiteralConstraint;

function signature(registry: OperationRegistry, name: string, types: string[]) {
  const sig = registry.findSignature(name, types);
  if (!sig) throw new Error(`no ${name}(${types.join(', ')})`);
  return sig;
}

test('the core libraries: every real signature agrees with its declared domain', t => {
  const findings = auditRealDomains(composeRegistry());
  t.deepEqual(
    findings.map(f => `${f.signature}: ${f.problem} at (${f.at.join(', ')})`),
    [],
    'no findings'
  );
  t.end();
});

/**
 * The builtin-real functions whose real domain is not all of ℝ, as the
 * function reference shows it. A new restricted function fails the audit
 * until it declares a domain, then fails here until it is listed.
 */
const RESTRICTED: Record<string, string> = {
  sqrt: '[0, ∞)',
  log: '[0, ∞)',
  log2: '[0, ∞)',
  log10: '[0, ∞)',
  asin: '[−1, 1]',
  acos: '[−1, 1]',
  acosh: '[1, ∞)',
  atanh: '(−1, 1)',
  asec: '|x| ≥ 1',
  acsc: '|x| ≥ 1',
  asech: '(0, 1]',
  acoth: '|x| > 1',
  gcd: 'integers',
  lcm: 'integers',
  pow: 'base ≥ 0, or an integer exponent',
  mod: 'divisor ≠ 0',
  factorial: 'whole numbers n ≥ 0',
  binomial: 'whole numbers n ≥ 0, integers k',
};

test('builtin-real declares exactly the listed restricted domains', t => {
  const registry = composeRegistry();
  const declared: Record<string, string> = {};
  for (const lib of registry.getLibraries()) {
    for (const op of lib.operations) {
      for (const sig of op.signatures) {
        if (isRealSignature(sig) && sig.realDomain) {
          declared[op.name] = describeRealDomain(sig.realDomain, sig.argTypes.length);
        }
      }
    }
  }
  t.deepEqual(declared, RESTRICTED);
  t.equal(describeRealDomain(undefined, 1), 'ℝ', 'no declaration reads as ℝ');
  t.equal(describeRealDomain(undefined, 2), 'ℝ²');
  t.end();
});

/** A one-function library whose real signature is `fn` with `domain`. */
function oneFunction(fn: (x: number) => number, domain?: RealDomain): OperationRegistry {
  const sig: OperationSignature = {
    argTypes: ['real'],
    returnType: 'real',
    ...(domain ? { realDomain: domain } : {}),
    targets: { 'js-runtime': { evaluate: x => fn(x as number) } },
  };
  const lib: MultiTargetLibrary = {
    name: 'test',
    version: '0',
    priority: 10,
    operations: [{ name: 'f', signatures: [sig] }],
  };
  const registry = new OperationRegistry();
  registry.registerLibrary(lib);
  return registry;
}

test('the audit catches a missing, a too-wide and a wrongly strict declaration', t => {
  const missing = auditRealDomains(oneFunction(Math.sqrt));
  t.ok(
    missing.some(f => f.problem === 'returns NaN but declares no real domain'),
    'a NaN with no domain is reported'
  );
  const wide = auditRealDomains(
    oneFunction(Math.sqrt, intervalDomain([interval(-1, true, Infinity, false)], true))
  );
  t.ok(
    wide.some(f => f.problem === 'returns NaN inside its declared real domain'),
    'a domain that is too wide is reported'
  );
  // cbrt is real everywhere, so it is not NaN off [0, ∞).
  const notNaN = auditRealDomains(
    oneFunction(Math.cbrt, intervalDomain([interval(0, true, Infinity, false)], true))
  );
  t.ok(
    notNaN.some(f => f.problem.includes('declares nonRealOutside')),
    'nonRealOutside on a function that is real off its domain is reported'
  );
  const honest = auditRealDomains(
    oneFunction(Math.cbrt, intervalDomain([interval(0, true, Infinity, false)], false))
  );
  t.deepEqual(honest, [], 'with nonRealOutside false, the outside is not checked');
  t.end();
});

test('realDomainStatus: intervals, tests and non-real arguments', t => {
  const registry = composeRegistry();
  const sqrt = signature(registry, 'sqrt', ['real']).realDomain;
  t.equal(realDomainStatus(sqrt, [real(0, 10)]), 'inside', 'sqrt over [0, 10]');
  t.equal(realDomainStatus(sqrt, [real(-1, 10)]), 'maybe', 'sqrt over [−1, 10]');
  t.equal(realDomainStatus(sqrt, [real(-3, -1)]), 'outside', 'sqrt over [−3, −1]');
  t.equal(realDomainStatus(sqrt, [REAL]), 'maybe', 'sqrt over an axis');
  t.equal(
    realDomainStatus(sqrt, [complexLiteralConstraint(1, 1)]),
    'maybe',
    'a non-real argument is never inside'
  );
  const log = signature(registry, 'log', ['real']).realDomain;
  // log(0) is −∞ in ℝ and ℂ alike, so 0 is in the domain (ticket 2181).
  t.equal(realDomainStatus(log, [real(0, 1)]), 'inside', 'log over [0, 1]: 0 is in [0, ∞)');
  t.equal(realDomainStatus(log, [point(0)]), 'inside', 'log at 0');
  t.equal(realDomainStatus(log, [real(-1, 1)]), 'maybe', 'log over [−1, 1]');
  t.equal(realDomainStatus(log, [point(-1)]), 'outside', 'log at −1');
  t.equal(realDomainStatus(undefined, [REAL]), 'inside', 'no declaration: all of ℝ');

  t.equal(realDomainStatus(POW_DOMAIN, [REAL, point(2)]), 'inside', 'x^2');
  t.equal(realDomainStatus(POW_DOMAIN, [real(0, 4), point(0.5)]), 'inside', '[0, 4]^0.5');
  t.equal(realDomainStatus(POW_DOMAIN, [REAL, point(0.5)]), 'maybe', 'x^0.5');
  t.equal(realDomainStatus(POW_DOMAIN, [real(-3, -1), point(0.5)]), 'outside', '[−3, −1]^0.5');
  t.equal(realDomainStatus(POW_DOMAIN, [real(-3, -1), REAL]), 'maybe', 'negative^y');

  const mod = signature(registry, 'mod', ['real', 'real']).realDomain;
  t.equal(realDomainStatus(mod, [REAL, real(1, 2)]), 'inside', 'x mod [1, 2]');
  t.equal(realDomainStatus(mod, [REAL, point(0)]), 'outside', 'x mod 0');
  t.end();
});

test('realDomainGuard derives the in-domain test from the intervals', t => {
  const registry = composeRegistry();
  const domain = (name: string) => signature(registry, name, ['real']).realDomain;
  t.equal(realDomainGuard(domain('sqrt'), 'wgsl', ['u']), '((u) >= 0.0)');
  t.equal(realDomainGuard(domain('asin'), 'js-runtime', ['u']), '((u) >= -1 && (u) <= 1)');
  t.equal(realDomainGuard(domain('log'), 'wgsl', ['v']), '((v) >= 0.0)');
  t.equal(realDomainGuard(domain('log2'), 'wgsl', ['v']), '((v) >= 0.0)');
  t.equal(realDomainGuard(domain('asec'), 'wgsl', ['u']), '(((u) <= -1.0) || ((u) >= 1.0))');
  t.equal(realDomainGuard(domain('sin'), 'wgsl', ['u']), null, 'total: no guard');
  const pow = signature(registry, 'pow', ['real', 'real']).realDomain;
  t.equal(realDomainGuard(pow, 'wgsl', ['a', 'b']), '((a) >= 0.0 || floor(b) == (b))');
  t.end();
});

test('strict positions on the complex signatures (D30 §2)', t => {
  const registry = composeRegistry();
  const cx = (name: string, n: number) =>
    signature(
      registry,
      name,
      Array.from({ length: n }, () => 'complex')
    );
  const u = unboundedConstraint();
  t.ok(isStrictAt(cx('sqrt', 1), 0, [u]), 'sqrt is strict');
  t.ok(isStrictAt(cx('log', 1), 0, [u]), 'log is strict');
  t.notOk(isStrictAt(cx('exp', 1), 0, [u]), 'exp is not: exp(iπ) = −1');
  t.notOk(isStrictAt(cx('abs', 1), 0, [u]), 'abs is not');
  t.ok(isStrictAt(cx('add', 2), 0, [u, REAL]), 'u + r with r real');
  t.notOk(isStrictAt(cx('add', 2), 0, [u, u]), 'u + w with w maybe complex');
  t.ok(isStrictAt(cx('multiply', 2), 0, [u, real(1, 2)]), 'u · r with r ∈ [1, 2]');
  t.notOk(isStrictAt(cx('multiply', 2), 0, [u, real(0, 2)]), 'u · r with r ∋ 0: i · 0 = 0');
  t.ok(isStrictAt(cx('divide', 2), 0, [u, REAL]), 'u / r');
  t.notOk(isStrictAt(cx('divide', 2), 1, [REAL, u]), 'r / u with r ∋ 0');
  t.ok(isStrictAt(cx('divide', 2), 1, [real(1, 1), u]), '1 / u');
  t.ok(isStrictAt(cx('pow', 2), 0, [u, point(0.5)]), 'u^0.5');
  t.ok(isStrictAt(cx('pow', 2), 0, [u, point(-1)]), 'u^−1');
  t.notOk(isStrictAt(cx('pow', 2), 0, [u, point(2)]), 'u^2: i² = −1');
  t.notOk(isStrictAt(cx('pow', 2), 1, [point(2), u]), 'never in the exponent');
  t.notOk(
    isStrictAt(signature(registry, 'sqrt', ['real']), 0, [u]),
    'real signatures declare none'
  );
  t.end();
});

/**
 * The constraint the CAS infers for `src`, with `x` real. `simplify`
 * annotates bottom-up, types included, which is how a call finds its
 * signature's rule.
 */
function casConstraint(src: string): Constraint {
  const context = createCASContext(composeRegistry(), new Map([['x', REAL]]));
  return getNodeConstraint(simplify(parse(tokenize(src)), context));
}

test('constraint inference reads the range rules from the registry', t => {
  const s = casConstraint('sqrt(x^2 + 1)');
  t.ok(isPurelyReal(s), 'sqrt(x^2 + 1) is real');
  t.equal(s.real.min.value, 1, 'sqrt(x^2 + 1) ≥ 1');
  const e = casConstraint('exp(x)');
  t.ok(isPurelyReal(e), 'exp(x) is real');
  // ≥ 0, not > 0: the double result reaches 0 (exp(-800) is 0, ticket 0122).
  t.equal(e.real.min.value, 0, 'exp(x) ≥ 0');
  const l = casConstraint('log(x^2 + 1)');
  t.equal(l.real.min.value, 0, 'log(x^2 + 1) ≥ 0');
  const a = casConstraint('acos(sin(x))');
  t.deepEqual([a.real.min.value, a.real.max.value], [0, Math.PI], 'acos(sin(x)) ∈ [0, π]');
  const unknown = casConstraint('log(x)');
  t.equal(unknown.real.min.value, -Infinity, 'log(x) claims nothing: x may be ≤ 0');
  const p = casConstraint('pow(x, 2)');
  t.equal(p.real.min.value, 0, 'pow(x, 2) ≥ 0');
  const m = casConstraint('mod(x, 3)');
  t.deepEqual([m.real.min.value, m.real.max.value], [0, 3], 'mod(x, 3) ∈ [0, 3]');
  const g = casConstraint('sign(x)');
  t.deepEqual([g.real.min.value, g.real.max.value], [-1, 1], 'sign(x) ∈ [−1, 1]');
  t.end();
});

test('complex sqrt and log of a real argument (D30 §1 range rules)', t => {
  const registry = composeRegistry();
  const rule = (name: string) =>
    signature(registry, name, ['complex']).targets['js-runtime']!.constraintRule!;
  const s = rule('sqrt')([real(-4, 9)]);
  t.deepEqual(
    [s.real.min.value, s.real.max.value, s.imag.min.value, s.imag.max.value],
    [0, 3, 0, 2],
    'sqrt over [−4, 9]: re ∈ [0, 3], im ∈ [0, 2]'
  );
  const axis = rule('sqrt')([REAL]);
  t.deepEqual([axis.real.min.value, axis.imag.min.value], [0, 0], 're ≥ 0 and im ≥ 0');
  const l = rule('log')([REAL]);
  t.deepEqual([l.imag.min.value, l.imag.max.value], [0, Math.PI], 'log of a real: im ∈ [0, π]');
  t.end();
});

test('the type phase reads the same rules: sqrt(x^2 + 1) ≥ 1, exp(x) ≥ 0', t => {
  const ctx = { registry: composeRegistry() };
  const input: ProgramInput = {
    cells: [
      { id: 'a', source: 'y = sqrt(x^2 + 1)' },
      { id: 'b', source: 'y = exp(x)' },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const typed = inferTypes(
    elaborate(order(resolve(parseProgram(input).value, input, ctx).value).value).value,
    ctx
  ).value;
  const rhs = (id: string) => {
    const stmt = typed.cells.get(id);
    if (stmt?.form !== 'relation') throw new Error(`${id} is not a relation`);
    return stmt.right.ann;
  };
  t.equal(rhs('a').type, 'real');
  t.equal(rhs('a').constraint?.real.min.value, 1, 'sqrt(x^2 + 1) ≥ 1');
  t.equal(rhs('b').constraint?.real.min.value, 0, 'exp(x) ≥ 0');
  t.end();
});

// Ticket 2181: log's real domain includes 0 (log(0) is −∞ in ℝ and ℂ), so
// log of a possibly zero, never negative argument is real.
test('the type phase: log(abs(x)) is real, log(x) is not', t => {
  const ctx = { registry: composeRegistry() };
  const input: ProgramInput = {
    cells: [
      { id: 'a', source: 'y = log(abs(x))' },
      { id: 'b', source: 'y = log(x)' },
      { id: 'c', source: 'y = log(x^2)' },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const typed = inferTypes(
    elaborate(order(resolve(parseProgram(input).value, input, ctx).value).value).value,
    ctx
  ).value;
  const rhs = (id: string) => {
    const stmt = typed.cells.get(id);
    if (stmt?.form !== 'relation') throw new Error(`${id} is not a relation`);
    return stmt.right.ann;
  };
  t.equal(rhs('a').type, 'real', 'log(abs(x)) is real');
  t.equal(rhs('c').type, 'real', 'log(x^2) is real');
  t.equal(rhs('b').type, 'complex', 'log(x), x possibly negative, is complex');
  const l = casConstraint('log(abs(x))');
  t.ok(isPurelyReal(l), 'constraint inference: log(abs(x)) is real');
  t.equal(l.real.min.value, -Infinity, 'it reaches −∞ at 0');
  t.end();
});
