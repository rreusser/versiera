/**
 * mathlib-extended unit tests. Run against the built bundle (`dist/`), as a
 * downstream consumer would: raw `@stdlib` imports do not resolve under
 * tsx, so `npm run build` must run first.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import {
  OperationRegistry,
  EXTENDED_FUNCTION_NAMES,
  createBuiltinRealLibrary,
  createMath,
} from '@versiera/core';
import { createMath as createSafeMath } from '@versiera/core/safe';
import { readFileSync } from 'node:fs';
import { parseWgsl, Vec2 } from './wgsl-eval.js';

function jsImpl(name: string, arity: number): (...args: number[]) => number {
  const op = createExtendedOperations().find(o => o.name === name);
  if (!op) throw new Error(`the extended library registers no ${name}`);
  const sig = op.signatures.find(s => s.argTypes.length === arity);
  if (!sig) throw new Error(`the extended library registers no ${name} with ${arity} argument(s)`);
  const impl = sig.targets['js-runtime'];
  if (!impl || !('evaluate' in impl) || typeof impl.evaluate !== 'function') {
    throw new Error(`extended ${name} has no js-runtime evaluate`);
  }
  return impl.evaluate as (...args: number[]) => number;
}

test('the extended library has no core function (D69 P2, ticket 0124)', t => {
  const extended = createExtendedLibrary();
  const names = extended.operations.map(o => o.name);
  const core = createBuiltinRealLibrary().operations.map(o => o.name);
  t.deepEqual(
    names.filter(n => core.includes(n)),
    [],
    'none repeats a built-in one'
  );
  t.ok(names.includes('besselj0'), 'besselj0 is registered');

  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  t.doesNotThrow(() => reg.registerLibrary(extended), 'registers next to builtin-real');
  t.end();
});

test("math's extended hint list matches the library (ticket 0080)", t => {
  const names = createExtendedLibrary()
    .operations.map(o => o.name)
    .sort();
  t.deepEqual(
    [...EXTENDED_FUNCTION_NAMES].sort(),
    names,
    'EXTENDED_FUNCTION_NAMES in @versiera/core lists exactly the extended operations'
  );
  t.end();
});

test('createMath accepts the extended library as a library (ticket 0125)', t => {
  const besselj0At2 = 0.22389077914123567;
  t.ok(
    Math.abs(
      createMath({ libraries: [createExtendedLibrary()] }).evaluate('besselj0(2)') - besselj0At2
    ) < 1e-12,
    'jit: besselj0(2) ≈ 0.2239'
  );
  t.ok(
    Math.abs(
      createSafeMath({ libraries: [createExtendedLibrary()] }).evaluate('besselj0(2)') - besselj0At2
    ) < 1e-12,
    'safe: besselj0(2) ≈ 0.2239'
  );
  t.equal(
    createMath({ libraries: [createExtendedLibrary()] }).evaluate('eulerGamma'),
    0.5772156649015329,
    'extended constants reach evaluate'
  );
  t.throws(() => createMath().evaluate('besselj0(2)'), 'not registered by default');
  t.end();
});

test('si and ci evaluate (ticket 0446)', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-15;
  t.ok(close(m.compile('si(1)')({}), 0.9460830703671831), 'si(1) ≈ 0.946083');
  t.ok(close(m.compile('ci(1)')({}), 0.3374039229009681), 'ci(1) ≈ 0.337404');
  const si = m.compile('si(x)');
  const ci = m.compile('ci(x)');
  t.ok(close(si({ x: -1 }), -0.9460830703671831), 'si is odd');
  t.ok(close(si({ x: 50 }) - 1.551617072485936, 0), 'si(50) ≈ 1.5516');
  t.equal(ci({ x: 0 }), -Infinity, 'ci(0) = −∞');
  t.ok(Number.isNaN(ci({ x: -1 })), 'ci(x < 0) is NaN on the real path: Ci(−1) = Ci(1) + iπ');
  t.ok(close(ci({ x: 50 }), -0.005628386324116305), 'ci(50) ≈ −0.00563');
  // Interleaved calls share no state through the out array.
  t.deepEqual(
    [si({ x: 1 }), ci({ x: 2 }), si({ x: 1 })].map(v => v.toFixed(6)),
    ['0.946083', '0.422981', '0.946083']
  );
  t.end();
});

test('every registered extended function is callable (ticket 0446)', t => {
  const failures: string[] = [];
  let calls = 0;
  for (const op of createExtendedOperations()) {
    for (const sig of op.signatures) {
      const key = `${op.name}(${sig.argTypes.join(', ')})`;
      const impl = sig.targets['js-runtime'] as { evaluate?: unknown } | undefined;
      if (!impl || typeof impl.evaluate !== 'function') {
        failures.push(`${key}: no js-runtime evaluate`);
        continue;
      }
      if (!sig.argTypes.every(a => a === 'real')) continue;
      const f = impl.evaluate as (...args: number[]) => unknown;
      for (const x of [0.5, 2, -1.5]) {
        let v: unknown;
        try {
          v = f(...sig.argTypes.map(() => x));
        } catch (e) {
          failures.push(`${key} at ${x}: throws ${(e as Error).message}`);
          break;
        }
        calls++;
        if (typeof v !== 'number') failures.push(`${key} at ${x}: returns ${typeof v}`);
      }
    }
  }
  t.deepEqual(failures, [], `every signature has an implementation (${calls} real calls)`);
  t.end();
});

test('every extended operation carries a reference url (ticket 0265)', t => {
  const missing = createExtendedOperations()
    .filter(op => !op.url)
    .map(op => op.name);
  t.deepEqual(missing, [], 'no operation lacks a url');
  t.end();
});

test('extended calls render as notation in LaTeX (ticket 0320)', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  const cases: Array<[string, string]> = [
    ['riemannZeta(z + h * i)', '\\zeta(z + h i)'],
    [
      'besselj1(k * abs(z)) * z / abs(z)',
      '\\frac{J_1\\left(k \\left|z\\right|\\right)\\,z}{\\left|z\\right|}',
    ],
    ['gamma(x + 1)', '\\Gamma(x + 1)'],
    ['erf(x)', '\\operatorname{erf}(x)'],
    ['spence(x)', '\\operatorname{spence}(x)'],
  ];
  for (const [src, expected] of cases) t.equal(m.latex(src), expected, src);
  t.end();
});

test('the bundle imports @versiera/mathlib and holds no copy of it, nor debug (tickets 1250, 1251)', t => {
  const dist = new URL('../dist/', import.meta.url);
  const sources: string[] = JSON.parse(readFileSync(new URL('main.js.map', dist), 'utf8')).sources;
  t.deepEqual(
    sources.filter(s => /(math|mathlib)\/dist\//.test(s) || /node_modules\/(debug|ms)\//.test(s)),
    [],
    'no module of @versiera/mathlib or the engine, debug or ms is bundled'
  );
  const code = readFileSync(new URL('main.js', dist), 'utf8');
  t.ok(
    /from\s*"@versiera\/mathlib"/.test(code),
    'dist/main.js imports @versiera/mathlib at run time'
  );
  t.notOk(/localStorage|useColors/.test(code), "no trace of debug's browser build");
  t.end();
});

test('am, from stdlib ellipj (whose debug logger is a no-op), still evaluates', t => {
  const am = jsImpl('am', 2);
  t.ok(Math.abs(am(0.7, 0) - 0.7) < 1e-15, 'am(u, 0) = u');
  // am(u, 1) is the Gudermannian, atan(sinh u).
  t.ok(Math.abs(am(0.7, 1) - Math.atan(Math.sinh(0.7))) < 1e-12, 'am(u, 1) = gd(u)');
  t.end();
});

import './shaders.test.js';
import './complex.test.js';
import './complex-erf.test.js';
import '../src/numerics/faddeeva.test.js';
import './jacobi.test.js';
import './numerics/jacobi.test.js';
import './builtin-complex.test.js';
import './domains.test.js';
import './derivatives.test.js';
import './airy.test.js';
import './aaa.test.js';
import './numerics/airy.test.js';
import './numerics/zeros.test.js';
import './gamma-family.test.js';
import '../src/numerics/gamma-family.test.js';
import '../src/numerics/lambertw.test.js';
import './lambertw-wgsl.test.js';
import './numerics/bessel.test.js';
import './bessel.test.js';
import './numerics/legendre.test.js';
import './numerics/spherical-bessel.test.js';
import './spherical-bessel.test.js';
import './order-cap.test.js';

test('2828: `shader` gives every function that has WGSL the helpers it calls', t => {
  const math = createMath({ libraries: [createExtendedLibrary()] });
  let ran = 0;
  for (const { name, signatures } of createExtendedOperations()) {
    for (const { argTypes, returnType, targets } of signatures) {
      if (!targets.wgsl) continue;
      const names = argTypes.map((_, k) => `v${k}`);
      const complexInput = (k: number) => argTypes[k] === 'complex';
      const constraints = Object.fromEntries(
        names.flatMap((v, k) => (complexInput(k) ? [[v, 'complex']] : []))
      );
      const label = `${name}(${argTypes.join(', ')})`;
      try {
        const { code, helpers } = math.shader(`${name}(${names.join(', ')})`, { constraints });
        const parameters = names.map((v, k) => `${v}: ${complexInput(k) ? 'vec2<f32>' : 'f32'}`);
        const type = returnType === 'complex' ? 'vec2<f32>' : 'f32';
        const call = `fn f(${parameters.join(', ')}) -> ${type} { return ${code}; }`;
        const module = parseWgsl([...Object.values(helpers), call].join('\n'));
        // An order is a whole number, and most ranges hold 0.4.
        const defined = [0.4, 1].some(first => {
          const inputs = argTypes.map((_, k) =>
            complexInput(k) ? new Vec2(0.4, 0.2) : first + k
          ) as number[];
          const value: unknown = module.call('f', ...inputs);
          const numbers = value instanceof Vec2 ? [value.x, value.y] : [value];
          return numbers.every(v => typeof v === 'number' && !Number.isNaN(v));
        });
        if (!defined) t.fail(`${label} has no value at 0.4 or 1`);
        ran++;
      } catch (e) {
        t.fail(`${label}: ${(e as Error).message}`);
      }
    }
  }
  t.ok(ran > 30, `${ran} signatures`);
  t.end();
});

test('an operation has only the targets there are', t => {
  // Two spreads of a shader's own parts among the targets once took the
  // GPU from 14 functions, `gamma` and `besselj0` among them (ticket 2828).
  const targets = new Set(['js-runtime', 'js-eval', 'wgsl', 'latex', 'string']);
  const strange = createExtendedLibrary().operations.flatMap(op =>
    op.signatures.flatMap(s =>
      Object.keys(s.targets)
        .filter(key => !targets.has(key))
        .map(key => `${op.name}(${s.argTypes}): ${key}`)
    )
  );
  t.deepEqual(strange, []);
  t.end();
});
