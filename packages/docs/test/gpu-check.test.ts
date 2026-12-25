/**
 * The device accuracy check (ticket 0290), headless. WebGPU is not
 * available here, so these check the pure part: one case per `wgsl`
 * signature, the compute shader's shape, and that `compare` scores a
 * device that returns the f32-rounded reference as accurate and one that
 * does not as inaccurate.
 */
import test from 'tape';
import { buildCases, compare, resultRow, type CheckCase } from '../src/gpu-check.js';
import { allDocsLibraries } from '../src/libraries.js';

const cases = buildCases(allDocsLibraries());
const byId = (id: string): CheckCase => {
  const c = cases.find(x => x.id === id);
  if (!c) throw new Error(`no case ${id}`);
  return c;
};

test('gpu-check: one case per wgsl signature of the docs libraries', t => {
  const expected: string[] = [];
  for (const lib of allDocsLibraries()) {
    for (const op of lib.operations) {
      for (const sig of op.signatures) {
        if (!sig.targets.wgsl || !sig.targets['js-runtime']) continue;
        // A predicate (`inpolygon`, ticket 0510) has no accuracy to measure,
        // and a variadic one (`polydist`, ticket 0611) no fixed argument
        // grid; math's polygon.test.ts checks their WGSL against the CPU.
        if (sig.returnType === 'boolean' || sig.variadic) continue;
        expected.push(`${op.name}(${sig.argTypes.join(', ')})`);
      }
    }
  }
  t.deepEqual(
    cases.map(c => c.id),
    expected,
    'every wgsl signature, in registration order'
  );
  for (const id of ['exp(real)', 'gamma(complex)', 'riemannZeta(complex)', 'besselj0(real)']) {
    t.ok(
      cases.some(c => c.id === id),
      `${id} is checked`
    );
  }
  t.end();
});

test('gpu-check: each shader declares its helpers and reads its arguments', t => {
  const zeta = byId('riemannZeta(complex)');
  t.ok(zeta.shader.includes('fn ext_czeta('), 'the helper is declared');
  t.ok(
    zeta.shader.includes('let a0 = vec2<f32>(ins[i * 2u + 0u], ins[i * 2u + 1u]);'),
    'reads a complex argument'
  );
  t.ok(zeta.shader.includes('let r = ext_czeta(a0);'), 'calls the emit');
  t.ok(zeta.shader.includes('outs[2u * i + 1u] = r.y;'), 'writes both parts');
  const beta = byId('beta(real, real)');
  t.ok(beta.shader.includes('let a1 = ins[i * 2u + 1u];'), 'binary: two reals per point');
  t.ok(beta.shader.includes('outs[i] = ext_beta(a0, a1);'), 'calls a binary emit');
  t.equal(byId('exp(real)').inputs.length, byId('exp(real)').count, 'one f32 per real point');
  t.equal(zeta.inputs.length, 2 * zeta.count, 'two f32 per complex point');
  t.end();
});

/** What a device that rounds the true result to f32 would write. */
function perfectDevice(c: CheckCase, perturb = 0): Float32Array {
  const complex = c.returnType === 'complex';
  const out = new Float32Array(c.count * (complex ? 2 : 1));
  const stride = c.argTypes.reduce((n, a) => n + (a === 'complex' ? 2 : 1), 0);
  for (let i = 0; i < c.count; i++) {
    let o = i * stride;
    const args = c.argTypes.map(a =>
      a === 'real' ? c.inputs[o++] : { re: c.inputs[o++], im: c.inputs[o++] }
    );
    const v = c.evaluate(...args) as number | { re: number; im: number };
    if (complex) {
      const z = typeof v === 'number' ? { re: v, im: 0 } : v;
      out[2 * i] = z.re * (1 + perturb);
      out[2 * i + 1] = z.im * (1 + perturb);
    } else {
      out[i] = (v as number) * (1 + perturb);
    }
  }
  return out;
}

test('gpu-check: compare scores a correctly rounded device within its model', t => {
  for (const id of ['exp(real)', 'gamma(real)', 'gamma(complex)', 'divide(complex, complex)']) {
    const c = byId(id);
    const r = compare(c, perfectDevice(c));
    t.ok(r.compared > 1000, `${id}: ${r.compared} points compared`);
    t.ok(r.max <= 2 ** -23, `${id}: f32 rounding alone is ≤ 2^-23 (${r.max.toExponential(2)})`);
  }
  const c = byId('exp(real)');
  const bad = compare(c, perfectDevice(c, 1e-5));
  t.ok(bad.ratio !== undefined && bad.ratio > 10, 'a device 1e-5 off is flagged (> 10× model)');
  t.match(resultRow(bad), /^\| `exp\(real\)` \| builtin-real \| 1\.0e-5 \|/, 'markdown row');
  t.end();
});

test('gpu-check: every signature has points to compare (ticket 2644)', t => {
  // An order and a complex argument once read a grid of another shape, where
  // nothing could be compared, and the row said 0.
  for (const c of cases) {
    const stride = c.argTypes.reduce((n, a) => n + (a === 'complex' ? 2 : 1), 0);
    t.equal(c.inputs.length, stride * c.count, `${c.id}: the grid has the arguments' shape`);
  }
  const outputs = new Float32Array(byId('besselj(real, complex)').count * 2);
  const r = compare(byId('besselj(real, complex)'), outputs);
  t.ok(r.compared > 10000, `besselj(real, complex) compares its points: ${r.compared}`);
  t.ok(r.over > 0.9, 'and zeros are wrong at most of them');
  t.match(resultRow({ ...r, compared: 0 }), /\| not compared \|/, 'nothing compared says so');
  t.end();
});
