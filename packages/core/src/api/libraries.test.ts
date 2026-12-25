/**
 * Ticket 0125: `createMath({ libraries })` on both entries. The real
 * the extended library check (`besselj0(2)`) lives in mathlib-extended's tests, since
 * math cannot depend on mathlib-extended; `twice` stands in for it here.
 */

import test from 'tape';
import { serialize } from '../parser/serialize.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { createCoreLibraries } from '@versiera/mathlib';
import { createMath as createJit, JitMath } from './math.js';
import { createMath as createSafe, SafeMath } from './safe.js';

/** `twice(x) = 2x` (js-runtime only, like the extended library) and a constant `seven`. */
function userLib(): MultiTargetLibrary {
  return {
    name: 'user',
    priority: 100,
    operations: [
      {
        name: 'twice',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: (x: unknown) => 2 * (x as number) } },
          },
        ],
      },
    ],
    constants: [{ name: 'seven', value: 7 }],
  };
}

/** `answer(real)` returning 42: a function no default library registers. */
function answerLib(): MultiTargetLibrary {
  return {
    name: 'odd-answer',
    priority: 100,
    operations: [
      {
        name: 'answer',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: () => 42 } },
          },
        ],
      },
    ],
  };
}

test('createMath (jit) - libraries reach evaluate, compile and code', t => {
  const m = createJit({ libraries: [userLib()] });
  t.equal(m.evaluate('twice(3) + seven'), 13, 'evaluate');
  t.equal(m.compile('twice(x) + seven')({ x: 4 }), 15, 'compile');
  t.ok(m.code('twice(x)', { target: 'js-runtime' }).includes('twice'), 'code emits the call');
  const u = createJit({ trust: 'untrusted', libraries: [userLib()] });
  t.equal(u.evaluate('twice(seven)'), 14, 'untrusted allowlist includes library names');
  t.end();
});

test('createMath (safe) - libraries reach evaluate, compile and simplify', t => {
  const m = createSafe({ libraries: [userLib()] });
  t.equal(m.evaluate('twice(3) + seven'), 13, 'evaluate');
  t.equal(m.compile('twice(x) + seven')({ x: 4 }), 15, 'compile');
  t.equal(serialize(m.simplify(m.parse('twice(3)'))), '6', 'simplify folds the library call');
  const u = createSafe({ trust: 'untrusted', libraries: [userLib()] });
  t.equal(u.evaluate('twice(seven)'), 14, 'untrusted allowlist includes library names');
  t.end();
});

test('createMath - without libraries, a library function is unknown', t => {
  t.throws(() => createJit().evaluate('twice(3)'), 'jit');
  t.throws(() => createSafe().evaluate('twice(3)'), 'safe');
  t.end();
});

test('createMath - the CAS fold registry agrees with the operation registry', t => {
  // simplify folds with the registry that evaluates (ticket 0262), so
  // the caller's library answers both.
  const jit = createJit({ libraries: [answerLib()] });
  const safe = createSafe({ libraries: [answerLib()] });
  t.equal(jit.evaluate('answer(0)'), 42, 'jit evaluate uses the library');
  t.equal(safe.evaluate('answer(0)'), 42, 'safe evaluate (CAS fold) uses the library');
  t.equal(serialize(jit.simplify(jit.parse('answer(0)'))), '42', 'simplify folds with the library');
  t.end();
});

test('createMath - simplify folds a call exactly when evaluate can run it (ticket 0262)', t => {
  for (const [label, m] of [
    ['jit', createJit()],
    ['safe', createSafe()],
  ] as const) {
    // `%` is mod(a, b), which builtin-real registers.
    t.equal(m.evaluate('-1 % 3'), 2, `${label}: evaluate mod`);
    t.equal(serialize(m.simplify(m.parse('-1 % 3'))), '2', `${label}: simplify folds mod`);
    // answer is not a default function: neither evaluates nor folds it.
    t.throws(() => m.evaluate('answer(0)'), `${label}: answer(0) does not evaluate`);
    t.equal(
      serialize(m.simplify(m.parse('answer(0)'))),
      'answer(0)',
      `${label}: answer(0) stays a call`
    );
    // A complex argument folds through builtin-complex's signature.
    t.equal(serialize(m.simplify(m.parse('abs(3+4i)'))), '5', `${label}: abs(3+4i) folds`);
  }
  t.end();
});

test('createMath - a duplicate of a default signature throws (ADR D12)', t => {
  const dup: MultiTargetLibrary = {
    name: 'dup',
    priority: 100,
    operations: [
      {
        name: 'sin',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: () => 0 } },
          },
        ],
      },
    ],
  };
  t.throws(() => createJit({ libraries: [dup] }), /sin\(real\)/);
  t.end();
});

test('createMath - both entries register createCoreLibraries() as defaults', t => {
  class JitProbe extends JitMath {
    names(): string[] {
      return this.ops.getLibraries().map(l => l.name);
    }
  }
  class SafeProbe extends SafeMath {
    names(): string[] {
      return this.ops.getLibraries().map(l => l.name);
    }
  }
  const core = createCoreLibraries().map(l => l.name);
  t.deepEqual(new JitProbe().names(), core, 'jit');
  t.deepEqual(new SafeProbe().names(), core, 'safe');
  t.deepEqual(
    new SafeProbe({ libraries: [userLib()] }).names(),
    [...core, 'user'],
    'then libraries'
  );
  t.end();
});

// The structural guarantee (safe.test.ts) is that the safe entry's
// import graph lacks `new Function`. This checks the runtime half with
// a library registered: evaluating, compiling and simplifying through
// the safe entry never reaches the global `Function` constructor.
test('createMath (safe) - no new Function with a library registered', t => {
  const original = globalThis.Function;
  let constructed = 0;
  const trap = new Proxy(original, {
    construct(target, args) {
      constructed++;
      return Reflect.construct(target, args);
    },
    apply(target, self, args) {
      constructed++;
      return Reflect.apply(target, self, args);
    },
  });
  globalThis.Function = trap;
  try {
    const m = createSafe({ libraries: [userLib()] });
    m.evaluate('twice(3) + seven');
    m.compile('twice(x)')({ x: 2 });
    m.simplify(m.parse('twice(3) + x'));
    t.equal(constructed, 0, 'safe entry: Function never constructed');

    createJit({ libraries: [userLib()] }).evaluate('twice(x)', { x: 3 });
    t.ok(constructed > 0, 'the trap does catch the jit entry');
  } finally {
    globalThis.Function = original;
  }
  t.end();
});

// Ticket 0291: a library listing f(complex) before f(real). A real argument
// whose type codegen cannot see (a compile variable, a library or built-in
// constant) must still reach f(real), not the by-name first signature.
test('createMath: an untyped real argument picks the real signature (0291)', t => {
  const lib: MultiTargetLibrary = {
    name: 'complex-first',
    priority: 100,
    operations: [
      {
        name: 'f',
        signatures: [
          {
            argTypes: ['complex'],
            returnType: 'complex',
            targets: { 'js-runtime': { evaluate: () => ({ re: 10, im: 0 }) } },
          },
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: (x: unknown) => 2 * (x as number) } },
          },
        ],
      },
    ],
    constants: [{ name: 'k', value: 3 }],
  };
  for (const [label, m] of [
    ['jit', createJit({ libraries: [lib] })],
    ['safe', createSafe({ libraries: [lib] })],
  ] as const) {
    t.equal(m.evaluate('f(2)'), 4, `${label}: literal`);
    t.equal(m.compile('f(x)')({ x: 2 }), 4, `${label}: compile variable`);
    t.equal(m.evaluate('f(k)'), 6, `${label}: library constant`);
    t.ok(Math.abs((m.evaluate('f(pi)') as number) - 2 * Math.PI) < 1e-12, `${label}: pi`);
  }
  t.end();
});

// A function whose only signature takes ℂ (the extended library's `hankel1(real, complex)`)
// called with a real argument matches by widening it. Codegen must be told
// that signature, or it cannot see the call is complex-valued and the
// enclosing `abs` takes the real algorithm: `abs(hankel1(0, x))` compiled to
// NaN. Like the extended library's, the implementation reads a number as a real ℂ value.
test('createMath: a complex-only signature called on a real argument', t => {
  const lib: MultiTargetLibrary = {
    name: 'complex-only',
    priority: 100,
    operations: [
      {
        name: 'h',
        signatures: [
          {
            argTypes: ['real', 'complex'],
            returnType: 'complex',
            targets: {
              'js-runtime': {
                evaluate: (n: unknown, z: unknown) => {
                  const { re, im } =
                    typeof z === 'number' ? { re: z, im: 0 } : (z as { re: number; im: number });
                  return { re: (n as number) + re, im: im + 1 };
                },
              },
            },
          },
        ],
      },
    ],
  };
  for (const [label, m] of [
    ['jit', createJit({ libraries: [lib] })],
    ['safe', createSafe({ libraries: [lib] })],
  ] as const) {
    t.equal(m.compile('abs(h(0, x))')({ x: 3 }), Math.hypot(3, 1), `${label}: abs of the call`);
    t.equal(m.compile('re(h(1, x))')({ x: 3 }), 4, `${label}: its real part`);
    t.ok(Number.isNaN(m.compile('h(0, x)')({ x: 3 })), `${label}: a value that is not real is NaN`);
    t.equal(m.evaluate('abs(h(0, 3))'), Math.hypot(3, 1), `${label}: folded`);
  }
  t.end();
});
