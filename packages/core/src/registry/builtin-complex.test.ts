/**
 * Tests for the builtin-complex library.
 *
 * Verifies:
 *   - Real signatures resolve at cost 0 (raw operator emission stays).
 *   - Complex signatures emit cmul/cdiv/cinv via WGSL helpers.
 *   - Mixed-type calls (real, complex) coerce the real arg.
 *   - Helper bodies are colocated on the signature for codegen pickup.
 */

import test from 'tape';
import {
  OperationRegistry,
  createComplexLibrary,
  createBuiltinRealLibrary,
} from '@versiera/mathlib';
import { cpow } from '@versiera/mathlib/numerics';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';

function setup(): OperationRegistry {
  const reg = new OperationRegistry();
  reg.registerLibrary(createComplexLibrary());
  return reg;
}

test('builtin-complex — multiply(real, real) picks real signature, no coercions', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('multiply', ['real', 'real']);
  t.ok(match, 'match found');
  t.equal(match!.signature.returnType, 'real', 'real returns real');
  t.equal(match!.cost, 0, 'cost 0 (exact match)');
  t.deepEqual(match!.coercions, [null, null], 'no coercions');
  t.end();
});

test('builtin-complex — multiply(complex, complex) picks complex signature with cmul helper', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('multiply', ['complex', 'complex']);
  t.ok(match, 'match found');
  t.equal(match!.signature.returnType, 'complex', 'complex returns complex');
  t.equal(match!.cost, 0, 'cost 0 (exact match)');

  const wgsl = match!.signature.targets.wgsl!;
  const out = wgsl.codegen('a', 'b');
  t.deepEqual(
    typeof out === 'string' ? null : out,
    { code: 'cmul(a, b)' },
    'WGSL codegen returns cmul call'
  );
  t.ok(wgsl.helpers && 'cmul' in wgsl.helpers, 'cmul helper body included');
  t.end();
});

test('builtin-complex — multiply(real, complex) coerces real to complex', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('multiply', ['real', 'complex']);
  t.ok(match, 'match found');
  t.equal(match!.signature.argTypes[0], 'complex', 'picks complex signature');
  t.deepEqual(match!.coercions, ['complex', null], 'real arg coerced to complex');
  t.equal(match!.cost, 2, 'real → complex priority delta is 2');
  t.end();
});

test('builtin-complex — divide(complex, complex) emits cdiv with helper', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('divide', ['complex', 'complex']);
  t.ok(match, 'match found');
  const wgsl = match!.signature.targets.wgsl!;
  const out = wgsl.codegen('p', 'q');
  t.equal(typeof out === 'string' ? out : out.code, 'cdiv(p, q)', 'WGSL codegen returns cdiv call');
  t.ok(wgsl.helpers && 'cdiv' in wgsl.helpers, 'cdiv helper body included');
  t.end();
});

test('builtin-complex — add(complex, complex) emits inline (a + b), no helpers', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('add', ['complex', 'complex']);
  t.ok(match, 'match found');
  const wgsl = match!.signature.targets.wgsl!;
  const out = wgsl.codegen('z', 'w');
  // Inline impl returns a string directly (no helper).
  t.equal(out, '(z + w)', 'add is inline vec2 +');
  t.end();
});

test('builtin-complex — inv(complex) emits cinv with helper', t => {
  const reg = setup();
  const match = reg.findSignatureMatch('inv', ['complex']);
  t.ok(match, 'match found');
  const wgsl = match!.signature.targets.wgsl!;
  const out = wgsl.codegen('z');
  t.equal(typeof out === 'string' ? out : out.code, 'cinv(z)', 'cinv call');
  t.ok(wgsl.helpers && 'cinv' in wgsl.helpers, 'cinv helper body included');
  t.end();
});

test('builtin-complex — js-runtime cmul matches direct math', t => {
  const reg = setup();
  const op = reg.findOperation('multiply', ['complex', 'complex']);
  t.ok(op, 'js-runtime op found');
  const result = op!.evaluate({ re: 1, im: 2 }, { re: 3, im: 4 }) as { re: number; im: number };
  // (1+2i)(3+4i) = (3 - 8) + (4 + 6)i = -5 + 10i
  t.equal(result.re, -5, 'real part');
  t.equal(result.im, 10, 'imaginary part');
  t.end();
});

test('builtin-complex — js-runtime cdiv matches direct math', t => {
  const reg = setup();
  const op = reg.findOperation('divide', ['complex', 'complex']);
  t.ok(op, 'js-runtime op found');
  // (1+2i)/(3+4i) = (1+2i)(3-4i)/(9+16) = (3+8 + (6-4)i)/25 = (11 + 2i)/25
  const result = op!.evaluate({ re: 1, im: 2 }, { re: 3, im: 4 }) as { re: number; im: number };
  t.ok(Math.abs(result.re - 11 / 25) < 1e-12, 'real part');
  t.ok(Math.abs(result.im - 2 / 25) < 1e-12, 'imaginary part');
  t.end();
});

test('2594: a quotient is finite wherever it is in range', t => {
  const reg = setup();
  type C = { re: number; im: number };
  const near = (got: unknown, re: number, im: number, what: string) => {
    const g = got as C;
    const off = Math.hypot(g.re - re, g.im - im) / Math.hypot(re, im);
    t.ok(off < 1e-14, `${what}: (${g.re}, ${g.im})`);
  };
  const divide = reg.findOperation('divide', ['complex', 'complex'])!;
  const inv = reg.findOperation('inv', ['complex'])!;
  for (const s of [1e-300, 1e-200, 1e-160, 1, 1e160, 1e200, 1e300]) {
    const z = { re: 3 * s, im: 4 * s };
    near(divide.evaluate(z, z), 1, 0, `z/z at ${s}`);
    near(inv.evaluate(z), 0.12 / s, -0.16 / s, `1/z at ${s}`);
    near(cpow(z, { re: -1, im: 0 }), 0.12 / s, -0.16 / s, `z^-1 at ${s}`);
  }
  near(cpow({ re: 1e-100, im: 1e-100 }, { re: -2, im: 0 }), 0, -5e199, 'z^-2 at 1e-100');
  // Where there is no finite answer the parts are what they were.
  const text = (v: unknown) => [(v as C).re, (v as C).im].map(String);
  t.deepEqual(text(inv.evaluate({ re: 0, im: 0 })), ['NaN', 'NaN'], '1/0');
  t.deepEqual(text(inv.evaluate({ re: Infinity, im: 1 })), ['NaN', '0'], '1/(∞ + i)');
  t.deepEqual(text(cpow({ re: 0, im: 0 }, { re: -1, im: 0 })), ['Infinity', '0'], '0^-1');
  // The shader's, which scales as well (ticket 0309).
  const { signature } = reg.findSignatureMatch('divide', ['complex', 'complex'])!;
  const { helpers } = signature.targets.wgsl as { helpers: Record<string, string> };
  const wgsl = parseWgsl(helpers.cdiv);
  for (let k = -18; k <= 18; k += 3) {
    const z = { x: 3 * 10 ** k, y: -4 * 10 ** k };
    const q = wgsl.call('cdiv', [z, z]) as { x: number; y: number };
    t.ok(Math.hypot(q.x - 1, q.y) < 1e-12, `WGSL z/z at 1e${k}`);
  }
  t.end();
});

// ── Complex elementary functions (ticket 0072) ──────────────────────

const UNARY_FUNCTIONS: Array<[string, 'complex' | 'real', string | null]> = [
  ['exp', 'complex', 'cexp'],
  ['log', 'complex', 'clog'],
  ['sqrt', 'complex', 'csqrt'],
  ['sin', 'complex', 'csin'],
  ['cos', 'complex', 'ccos'],
  ['tan', 'complex', 'ctan'],
  ['sinh', 'complex', 'csinh'],
  ['cosh', 'complex', 'ccosh'],
  ['tanh', 'complex', 'ctanh'],
  ['abs', 'real', 'cabs'],
  ['arg', 'real', 'carg'],
  ['conj', 'complex', null],
  ['re', 'real', null],
  ['im', 'real', null],
];

test('builtin-complex — each function has a complex signature with js-runtime and wgsl', t => {
  const reg = setup();
  for (const [name, returnType, helper] of UNARY_FUNCTIONS) {
    const match = reg.findSignatureMatch(name, ['complex']);
    t.ok(match && match.cost === 0, `${name}(complex) registered`);
    const sig = match!.signature;
    t.equal(sig.returnType, returnType, `${name}(complex) returns ${returnType}`);
    t.ok(sig.targets['js-runtime']?.evaluate, `${name}(complex) has js-runtime`);
    const wgsl = sig.targets.wgsl!;
    t.ok(wgsl, `${name}(complex) has wgsl`);
    const out = wgsl.codegen('z');
    const code = typeof out === 'string' ? out : out.code;
    if (helper) {
      t.equal(code, `${helper}(z)`, `${name} emits ${helper}(z)`);
      t.ok(wgsl.helpers && helper in wgsl.helpers, `${helper} helper body included`);
    } else {
      t.ok(code.includes('z'), `${name} emits inline: ${code}`);
    }
  }
  const pow = reg.findSignatureMatch('pow', ['complex', 'complex']);
  t.equal(pow?.signature.returnType, 'complex', 'pow(complex, complex) returns complex');
  const powWgsl = pow!.signature.targets.wgsl!;
  const powOut = powWgsl.codegen('z', 'w');
  t.equal(typeof powOut === 'string' ? powOut : powOut.code, 'cpow(z, w)', 'pow emits cpow');
  t.deepEqual(
    Object.keys(powWgsl.helpers ?? {}).sort(),
    ['cabs', 'carg', 'cexp', 'clog', 'cmul', 'cpow', 'real_exp'],
    'cpow declares itself and every helper it calls (real_exp: ticket 0305)'
  );
  t.deepEqual(powWgsl.helperDependencies?.cpow, ['cexp', 'clog', 'cmul'], 'cpow dependencies');
  t.end();
});

test('builtin-complex — real arguments keep the real signature next to builtin-real', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createComplexLibrary());
  for (const name of ['exp', 'log', 'sqrt', 'sin', 'abs']) {
    const match = reg.findSignatureMatch(name, ['real']);
    t.equal(match?.signature.argTypes[0], 'real', `${name}(real) stays real`);
    t.equal(match?.cost, 0, `${name}(real) is an exact match`);
  }
  // re/im/arg/conj have only a complex signature: a real argument is promoted.
  const re = reg.findSignatureMatch('re', ['real']);
  t.deepEqual(re?.coercions, ['complex'], 're(real) promotes its argument');
  t.end();
});

test('builtin-complex — js-runtime evaluate accepts complex and real values', t => {
  const reg = setup();
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-12;
  const log = reg.findOperation('log', ['complex'])!.evaluate(-1) as { re: number; im: number };
  t.ok(near(log.re, 0) && near(log.im, Math.PI), 'log(-1) = iπ (real argument promoted, +0i)');
  const sqrt = reg.findOperation('sqrt', ['complex'])!.evaluate(-4) as { re: number; im: number };
  t.ok(near(sqrt.re, 0) && near(sqrt.im, 2), 'sqrt(-4) = 2i');
  const exp = reg.findOperation('exp', ['complex'])!.evaluate({ re: 0, im: Math.PI }) as {
    re: number;
    im: number;
  };
  t.ok(near(exp.re, -1) && near(exp.im, 0), 'exp(iπ) ≈ −1');
  t.equal(reg.findOperation('abs', ['complex'])!.evaluate({ re: 3, im: 4 }), 5, 'abs is a number');
  t.equal(reg.findOperation('arg', ['complex'])!.evaluate(-1), Math.PI, 'arg is a number');
  t.equal(reg.findOperation('re', ['complex'])!.evaluate({ re: 3, im: 4 }), 3, 're is a number');
  t.equal(reg.findOperation('im', ['complex'])!.evaluate({ re: 3, im: 4 }), 4, 'im is a number');
  const pow = reg
    .findOperation('pow', ['complex', 'complex'])!
    .evaluate(-8, { re: 1 / 3, im: 0 }) as {
    re: number;
    im: number;
  };
  t.ok(near(pow.re, 1) && near(pow.im, Math.sqrt(3)), 'pow(-8, 1/3) = 1 + i√3 (principal)');
  t.end();
});

test('builtin-complex — real arithmetic declares raw-operator shader impls (ticket 0235)', t => {
  const reg = setup();
  const cases: [string, string[], string][] = [
    ['add', ['a', 'b'], '(a + b)'],
    ['subtract', ['a', 'b'], '(a - b)'],
    ['multiply', ['a', 'b'], '(a * b)'],
    ['divide', ['a', 'b'], '(a / b)'],
    ['neg', ['a'], '(-a)'],
    ['inv', ['a'], '(1.0 / a)'],
  ];
  for (const [name, args, expected] of cases) {
    const match = reg.findSignatureMatch(
      name,
      args.map(() => 'real')
    );
    t.equal(match?.signature.returnType, 'real', `${name}(real…) is the real signature`);
    const out = match?.signature.targets.wgsl?.codegen(...args);
    t.equal(typeof out === 'string' ? out : out?.code, expected, `${name} emits ${expected}`);
  }
  t.end();
});
