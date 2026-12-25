/**
 * MissingEmitError — codegen fails loudly when a call has no
 * implementation for the requested target (D4, ticket 0017).
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
  complexLiteralConstraint,
} from '@versiera/mathlib';
import { generated } from '../fixtures/generated.js';
import type { CodeTarget } from './codegen.js';
import { MissingEmitError, isMissingEmitError } from './errors.js';

/** The registry the ticket's reproduction uses: builtin-real + complex only. */
function realComplexRegistry(): OperationRegistry {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createComplexLibrary());
  return reg;
}

/** Register a js-runtime-only op, standing in for the extended library's `gamma`/`besselj0`. */
function registerJsOnly(reg: OperationRegistry, name: string): void {
  reg.registerOperation({
    name,
    signatures: [
      {
        argTypes: ['real'],
        returnType: 'real',
        targets: { 'js-runtime': { evaluate: (x: unknown) => x } },
      },
    ],
  });
}

function catchError(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

test('MissingEmitError — ticket reproduction: besselj0(x) to wgsl', t => {
  const registry = realComplexRegistry();
  const err = catchError(() => generated('besselj0(x)', { target: 'wgsl', registry }));

  t.ok(err instanceof MissingEmitError, 'throws MissingEmitError');
  t.ok(isMissingEmitError(err), 'isMissingEmitError recognizes it');
  const e = err as MissingEmitError;
  t.ok(e.message.includes('besselj0'), `message names the function: ${e.message}`);
  t.ok(e.message.includes('wgsl'), 'message names the target');
  t.ok(e.message.includes('besselj0(real)'), 'message names the argument types');
  t.equal(e.reason, 'not-registered');
  t.equal(e.operation, 'besselj0');
  t.equal(e.target, 'wgsl');
  t.deepEqual(e.argTypes, ['real']);
  t.end();
});

test('MissingEmitError — an extended function names the library to pass (ticket 0080)', t => {
  const bessel = new MissingEmitError({
    operation: 'besselj0',
    argTypes: ['real'],
    target: 'js-runtime',
    reason: 'not-registered',
  });
  t.ok(bessel.message.includes('versiera/extended'), `names the package: ${bessel.message}`);
  t.ok(bessel.message.includes('createExtendedLibrary()'), 'and how to pass it');
  const typo = new MissingEmitError({
    operation: 'nosuchfn',
    argTypes: ['real'],
    target: 'js-runtime',
    reason: 'not-registered',
  });
  t.notOk(typo.message.includes('extended'), `an unknown name gets no hint: ${typo.message}`);
  t.end();
});

test('MissingEmitError — unregistered function throws on every target', t => {
  const registry = realComplexRegistry();
  const targets: CodeTarget[] = ['wgsl', 'js-eval'];
  for (const target of targets) {
    const err = catchError(() => generated('nosuchfn(x) + 1', { target, registry }));
    t.ok(err instanceof MissingEmitError, `${target}: throws MissingEmitError`);
    const e = err as MissingEmitError;
    t.equal(e.reason, 'not-registered', `${target}: reason not-registered`);
    t.ok(e.message.includes('nosuchfn') && e.message.includes(target), `${target}: ${e.message}`);
  }
  t.end();
});

test('MissingEmitError — registered but no target impl lists the available targets', t => {
  const registry = realComplexRegistry();
  registerJsOnly(registry, 'gamma');
  const e = catchError(() =>
    generated('gamma(x)', { target: 'wgsl', registry })
  ) as MissingEmitError;
  t.ok(e instanceof MissingEmitError, 'throws MissingEmitError');
  t.equal(e.reason, 'no-target-impl', 'reason no-target-impl');
  t.deepEqual(e.availableTargets, ['js-runtime'], 'available targets');
  t.ok(
    ['gamma(real)', 'wgsl', 'js-runtime'].every(part => e.message.includes(part)),
    e.message
  );
  // JS, which calls the runtime implementation, is unaffected.
  t.doesNotThrow(() => generated('gamma(x)', { target: 'js-eval', registry }), 'js-eval ok');
  t.end();
});

test('MissingEmitError — real functions with shader built-ins still emit', t => {
  const registry = realComplexRegistry();
  const emit = (source: string, target: CodeTarget) =>
    generated(source, { target, registry }).code.replace(/\s/g, '');

  t.equal(emit('sin(x)', 'wgsl'), 'sin(x)', 'wgsl sin');
  t.equal(emit('atan2(y, x)', 'wgsl'), 'atan2(y,x)', 'wgsl atan2');
  t.end();
});

test('builtin-real — log10, cbrt and round emit inline shader forms (ticket 0091)', t => {
  const registry = realComplexRegistry();
  const emit = (source: string, target: CodeTarget) =>
    generated(source, { target, registry }).code.replace(/\s/g, '');

  t.equal(emit('log10(x)', 'wgsl'), '(log(x)*0.4342944819032518)', 'wgsl log10');
  t.equal(emit('round(x)', 'wgsl'), 'floor((x)+0.5)', 'wgsl round');
  // WGSL's cbrt calls the real_cbrt helper (ticket 0304).
  t.equal(emit('cbrt(x)', 'wgsl'), 'real_cbrt(x)', 'wgsl cbrt');
  t.end();
});

test('builtin-real — inline shader forms agree with Math.* (ticket 0091)', t => {
  // Evaluate the emitted shader expression in JS, standing in JS for the
  // shader built-ins it uses. Shaders run in f32, so compare loosely; the
  // round cases are exact and include the ties where WGSL `round` differs.
  const registry = realComplexRegistry();
  const shaderBuiltins = {
    log: Math.log,
    sign: Math.sign,
    pow: Math.pow,
    abs: Math.abs,
    floor: Math.floor,
  };
  const evalShader = (fn: string, x: number): number => {
    const code = generated(`${fn}(x)`, { target: 'wgsl', registry }).code;
    const names = Object.keys(shaderBuiltins);
    return new Function(...names, 'x', `return ${code};`)(...Object.values(shaderBuiltins), x);
  };
  const close = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b));

  for (const x of [1e-6, 0.5, 1, 2, 10, 1234.5, 1e10]) {
    t.ok(close(evalShader('log10', x), Math.log10(x)), `log10(${x})`);
  }
  for (const x of [-2.5, -1.5, -0.5, 0.4, 0.5, 1.5, 2.5, 3.7]) {
    t.equal(evalShader('round', x) + 0, Math.round(x) + 0, `round(${x})`);
  }
  t.end();
});

test('builtin-real — inline shader forms splice in as a single operand', t => {
  const registry = realComplexRegistry();
  const code = generated('2 * log10(x + 1)', { target: 'wgsl', registry }).code.replace(/\s/g, '');
  t.equal(code, '(2.0*(log((x+1.0))*0.4342944819032518))', code);
  t.end();
});

test('MissingEmitError — a complex argument does not bind to the real overload', t => {
  // `floor(z)` with z: vec2 would compile as component-wise floor. `floor`
  // has no complex signature, so this must fail. (Until ticket 0072 this
  // test used `sin(z)`; complex `sin` now exists — see the next test.)
  const registry = realComplexRegistry();
  const e = catchError(() =>
    generated('floor(z)', {
      target: 'wgsl',
      registry,
      constraints: { z: complexLiteralConstraint(0, 1) },
    })
  ) as MissingEmitError;
  t.ok(e instanceof MissingEmitError, 'throws MissingEmitError');
  t.deepEqual(e.argTypes, ['complex'], 'argument typed complex');
  t.ok(e.message.includes('floor(complex)'), e.message);
  t.end();
});

test('complex sin(z) emits csin; real sin(x) is unchanged (ticket 0072)', t => {
  const registry = realComplexRegistry();
  const constraints = { z: complexLiteralConstraint(0, 1) };
  const complex = generated('sin(z)', { target: 'wgsl', registry, constraints });
  t.equal(complex.code, 'csin(z)', complex.code);
  t.ok(complex.helpers.has('csin'), 'csin helper collected');
  const real = generated('sin(x)', { target: 'wgsl', registry, constraints });
  t.equal(real.code, 'sin(x)', real.code);
  t.notOk(real.helpers.has('csin'), 'no csin helper for real sin');
  t.end();
});

test('MissingEmitError — complex arithmetic still routes through cmul/cdiv', t => {
  const registry = realComplexRegistry();
  const result = generated('z * z / (z + 1)', {
    target: 'wgsl',
    registry,
    constraints: { z: complexLiteralConstraint(0, 1) },
  });
  t.ok(result.code.includes('cmul') && result.code.includes('cdiv'), result.code);
  t.end();
});

test('MissingEmitError — a complex argument with no complex signature fails alike on every target (0233)', t => {
  const registry = realComplexRegistry();
  const constraints = { z: complexLiteralConstraint(0, 1) };
  for (const target of ['js-eval', 'wgsl'] as CodeTarget[]) {
    const err = catchError(() => generated('floor(z)', { target, registry, constraints }));
    t.ok(
      err instanceof MissingEmitError,
      `${target}: throws MissingEmitError (got ${String(err)})`
    );
    const e = err as MissingEmitError;
    t.equal(e.reason, 'no-signature', `${target}: reason no-signature`);
    t.deepEqual(e.argTypes, ['complex'], `${target}: argument types`);
    t.ok(e.message.includes('floor(complex)'), `${target}: ${e.message}`);
  }
  t.end();
});

test('MissingEmitError — real calls and complex calls with a complex signature still compile (0233)', t => {
  const registry = realComplexRegistry();
  const constraints = { z: complexLiteralConstraint(0, 1) };
  for (const target of ['js-eval', 'wgsl'] as CodeTarget[]) {
    t.doesNotThrow(() => generated('floor(x)', { target, registry }), `${target}: floor(x)`);
    t.doesNotThrow(
      () => generated('sin(z)', { target, registry, constraints }),
      `${target}: sin(z)`
    );
  }
  t.end();
});

test('MissingEmitError — userMessage words each reason for the cell author (0260)', t => {
  const user = (opts: ConstructorParameters<typeof MissingEmitError>[0]) =>
    new MissingEmitError(opts).userMessage;
  t.equal(
    user({
      operation: 'nosuchfn',
      argTypes: ['unknown'],
      target: 'js-eval',
      reason: 'not-registered',
    }),
    '`nosuchfn` is not a known function'
  );
  t.equal(
    user({
      operation: 'sin',
      argTypes: ['real', 'real', 'real'],
      target: 'js-eval',
      reason: 'wrong-arity',
      expectedArities: [1],
    }),
    '`sin` takes 1 argument, not 3'
  );
  t.equal(
    user({
      operation: 'atan2',
      argTypes: ['real'],
      target: 'wgsl',
      reason: 'wrong-arity',
      expectedArities: [2],
    }),
    '`atan2` takes 2 arguments, not 1'
  );
  t.equal(
    user({ operation: 'floor', argTypes: ['complex'], target: 'wgsl', reason: 'no-signature' }),
    '`floor` takes real numbers, and this argument is complex'
  );
  t.equal(
    user({ operation: 'besselj0', argTypes: ['real'], target: 'wgsl', reason: 'no-target-impl' }),
    "`besselj0` can't run on the GPU yet"
  );
  t.end();
});
