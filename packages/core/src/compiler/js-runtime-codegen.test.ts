/** JS code calls each function by its name in the operation registry (ticket 0092). */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
  complexLiteralConstraint,
} from '@versiera/mathlib';
import { generated } from '../fixtures/generated.js';

/**
 * builtin-real + complex, plus a js-runtime-only `besselj0` standing in
 * for the extended library's (math cannot depend on mathlib-extended). It is not a
 * member of the global `Math`, which is what the bug hinged on.
 */
function registry(): OperationRegistry {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createComplexLibrary());
  reg.registerOperation({
    name: 'besselj0',
    signatures: [
      {
        argTypes: ['real'],
        returnType: 'real',
        targets: { 'js-runtime': { evaluate: (x: unknown) => 10 * (x as number) } },
      },
    ],
  });
  return reg;
}

/** Run js-runtime code the way the runtime does: registry bindings in scope. */
function run(reg: OperationRegistry, code: string, vars: Record<string, number> = {}): unknown {
  const scope = { ...reg.runtimeBindings(), ...vars };
  return new Function(...Object.keys(scope), `return ${code};`)(...Object.values(scope));
}

test('js-eval — non-Math registry functions are not emitted as Math.<name> (0092)', t => {
  const reg = registry();
  const { code } = generated('besselj0(x)', { target: 'js-eval', registry: reg });
  t.notOk(code.includes('Math.'), `no Math. prefix: ${code}`);
  t.equal(run(reg, code, { x: 2 }), 20, 'resolves to the registry impl');
  t.end();
});

test('js-eval — a complex argument dispatches to the complex signature (0219)', t => {
  const reg = registry();
  const constraints = { z: complexLiteralConstraint(0, 1) };
  const { code } = generated('sin(z)', { target: 'js-eval', registry: reg, constraints });
  const v = run(reg, code, { z: { re: 1, im: 1 } as unknown as number }) as {
    re: number;
    im: number;
  };
  t.ok(Math.abs(v.re - 1.2984575814159773) < 1e-12, `re(sin(1+i)) via ${code}`);
  t.ok(Math.abs(v.im - 0.6349639147847361) < 1e-12, 'im(sin(1+i))');
  t.end();
});

test('js-eval — real sin(x) still binds to Math.sin (0219)', t => {
  const reg = registry();
  const { code } = generated('sin(x)', { target: 'js-eval', registry: reg });
  t.equal(code, 'sin(x)', 'emitted by name');
  t.equal(run(reg, code, { x: 0.5 }), Math.sin(0.5), 'Math.sin(0.5)');
  const sin = reg.runtimeBindings().sin as (x: number) => number;
  t.equal(sin(0.5), Math.sin(0.5), 'by-name binding is the real sin');
  t.end();
});
