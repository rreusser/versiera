/**
 * The Faddeeva family's registration (tickets 1100, 1130), `src/complex-erf.ts`.
 * The kernels' accuracy is `src/numerics/faddeeva.test.ts`; this checks
 * the wiring: which signatures exist, that the registered emits are the
 * kernels' (run through `wgsl-eval.ts`), that the complex kernels agree
 * with stdlib's real ones on ℝ, and that a real call stays real.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { OperationRegistry, createBuiltinRealLibrary, createMath } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';

interface C {
  re: number;
  im: number;
}

const ops = createExtendedOperations();

function signature(name: string, argType: 'real' | 'complex') {
  const sig = ops.find(o => o.name === name)?.signatures.find(s => s.argTypes[0] === argType);
  if (!sig) throw new Error(`the extended library registers no ${name}(${argType})`);
  return sig;
}

function js<F>(name: string, argType: 'real' | 'complex'): F {
  const impl = signature(name, argType).targets['js-runtime'];
  if (!impl || !('evaluate' in impl)) throw new Error(`${name} has no js-runtime`);
  return impl.evaluate as unknown as F;
}

/** The registered WGSL emit as `fn __f(a0) -> ...`, through `wgsl-eval`. */
function wgslModule(name: string, argType: 'real' | 'complex') {
  const impl = signature(name, argType).targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name} has no wgsl target`);
  const out = impl.codegen('a0');
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const t = argType === 'real' ? 'f32' : 'vec2<f32>';
  return parseWgsl(
    `${helpers.join('\n\n')}\nfn __f(a0: ${t}) -> ${t} { return ${code}; }\n`,
    Math.fround
  );
}

const NAMES = ['faddeeva', 'erf', 'erfc', 'fresnelc', 'fresnels', 'erfi', 'dawson'];

test('faddeeva family: registered beside the real signatures, faddeeva complex only', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  reg.registerLibrary(createExtendedLibrary());
  for (const name of ['erf', 'erfc', 'fresnelc', 'fresnels', 'erfi', 'dawson']) {
    t.equal(reg.findSignature(name, ['real'])?.returnType, 'real', `${name}(real) stays real`);
    const cx = reg.findSignature(name, ['complex']);
    t.equal(cx?.returnType, 'complex', `${name}(complex) is complex`);
    t.ok(cx?.targets.wgsl, `${name}(complex) has a wgsl target`);
  }
  t.deepEqual(
    ops.find(o => o.name === 'faddeeva')?.signatures.map(s => s.argTypes),
    [['complex']],
    'faddeeva has a complex signature only'
  );
  t.deepEqual(
    reg.findSignatureMatch('faddeeva', ['real'])?.coercions,
    ['complex'],
    'a real argument to faddeeva is promoted'
  );
  t.ok(signature('fresnelc', 'real').targets.wgsl, 'real C draws on the GPU (the real kernel)');
  for (const name of ['erfi', 'dawson']) {
    const code = JSON.stringify(signature(name, 'real').targets.wgsl);
    t.ok(
      code.includes('faddeeva_dawson_real') && !code.includes('faddeeva_upper'),
      `real ${name} draws with the real kernel, no complex w`
    );
  }
  t.end();
});

test('faddeeva family: the complex kernels agree with stdlib on ℝ', t => {
  let worst = 0;
  for (const name of ['erf', 'erfc', 'fresnelc', 'fresnels']) {
    const cx = js<(z: C) => C>(name, 'complex');
    const re = js<(x: number) => number>(name, 'real');
    for (let x = -6; x <= 6; x += 0.01) {
      const z = cx({ re: x, im: 0 });
      const r = re(x);
      worst = Math.max(worst, Math.hypot(z.re - r, z.im) / Math.max(1e-3, Math.abs(r)));
    }
  }
  t.ok(worst < 2e-14, `erf, erfc, C, S (worst ${worst.toExponential(2)})`);
  t.end();
});

test('faddeeva family: the registered emits run (f32)', t => {
  for (const name of NAMES) {
    const ref = js<(z: C) => C>(name, 'complex')({ re: 1.5, im: 0.75 });
    const [re, im] = wgslModule(name, 'complex').call2('__f', [1.5, 0.75]);
    const e = Math.hypot(re - ref.re, im - ref.im) / Math.hypot(ref.re, ref.im);
    t.ok(e < 1e-5, `${name}(1.5 + 0.75i): ${e.toExponential(2)}`);
  }
  for (const name of ['fresnelc', 'fresnels']) {
    const real = js<(x: number) => number>(name, 'real');
    const mod = wgslModule(name, 'real');
    let worst = 0;
    for (let x = -10; x <= 10; x += 0.013) {
      const xf = Math.fround(x);
      worst = Math.max(worst, Math.abs(mod.call('__f', xf) - real(xf)));
    }
    t.ok(worst < 1e-6, `real ${name} against stdlib on [−10, 10]: ${worst.toExponential(2)}`);
  }
  t.end();
});

test('erfi and dawson: the complex kernels agree with the real ones on ℝ, and the real emits run (f32)', t => {
  let worst = 0;
  for (const name of ['erfi', 'dawson']) {
    const cx = js<(z: C) => C>(name, 'complex');
    const re = js<(x: number) => number>(name, 'real');
    for (let x = -8; x <= 8; x += 0.013) {
      // Just off the axis: the complex kernel proper, not its real shortcut.
      const z = cx({ re: x, im: 1e-300 });
      const r = re(x);
      worst = Math.max(worst, Math.hypot(z.re - r, z.im) / Math.max(1e-3, Math.abs(r)));
    }
  }
  t.ok(
    worst < 2e-14,
    `erfi, F at x + 1e-300 i against the real kernels (worst ${worst.toExponential(2)})`
  );
  for (const name of ['erfi', 'dawson']) {
    const real = js<(x: number) => number>(name, 'real');
    const mod = wgslModule(name, 'real');
    let w = 0;
    for (let x = -9; x <= 9; x += 0.0131) {
      const xf = Math.fround(x);
      w = Math.max(
        w,
        Math.abs(mod.call('__f', xf) - real(xf)) / Math.abs(real(xf)) / (1 + (xf * xf) / 16)
      );
    }
    t.ok(w < 1e-6, `real ${name} emit against the JS on [−9, 9]: ${w.toExponential(2)}`);
  }
  t.end();
});

test('faddeeva family: through createMath', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  t.equal(m.latex('faddeeva(z)'), 'w(z)', 'w(z) in LaTeX');
  t.equal(m.latex('erfi(x)'), '\\operatorname{erfi}(x)', 'erfi in LaTeX');
  t.equal(m.latex('dawson(x)'), '\\operatorname{daw}(x)', 'daw(x) in LaTeX');
  // mpmath: erfi(1) = 1.6504257587975428, F(1) = 0.5380795069127684.
  t.ok(Math.abs(m.compile('erfi(x)')({ x: 1 }) - 1.6504257587975428) < 1e-14, 'erfi(1)');
  t.ok(Math.abs(m.compile('dawson(x)')({ x: 1 }) - 0.5380795069127684) < 1e-14, 'F(1)');
  const fi = m.compile('im(dawson(i * y))')({ y: 2 });
  // F(iy) = i (√π/2) e^(y²) erf(y): 48.1600… at y = 2 (mpmath).
  t.ok(Math.abs(fi / 48.16001211429123 - 1) < 1e-14, `Im F(2i) = ${fi}`);
  t.ok(Math.abs(m.compile('erf(x)')({ x: 0.5 }) - 0.5204998778130465) < 1e-15, 'erf(0.5)');
  const w = m.compile('re(faddeeva(x + 0.5 * i))')({ x: 1 });
  t.ok(Math.abs(w - 0.354900332867578) < 1e-13, `Re w(1 + ½i) = ${w}`);
  t.end();
});

/** The functions checked here; complex.test.ts's coverage test reads it. */
export const ERF_CHECKED = NAMES;
