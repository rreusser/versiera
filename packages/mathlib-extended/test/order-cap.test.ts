/**
 * Ticket 2596: a shader loop that runs to an order or a degree counts in
 * integers and stops at a cap. Counted in f32, `k + 1` is `k` from 2^24
 * on, and the loop never ended.
 */

import test from 'tape';
import { createExtendedOperations } from '@versiera/mathlib-extended';
import type { OperationSignature } from '@versiera/core';
import { parseWgsl } from './wgsl-eval.js';

const CAP = 10000;
const ops = createExtendedOperations();

function wgslOf(sig: OperationSignature): { code: string; helpers: string } | undefined {
  const impl = sig.targets.wgsl;
  if (!impl || !('codegen' in impl)) return undefined;
  const out = impl.codegen(...sig.argTypes.map((_, i) => `a${i}`));
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  return { code: typeof out === 'string' ? out : out.code, helpers: helpers.join('\n') };
}

test('2596: no shader loop counts in floating point', t => {
  let loops = 0;
  const floats = new Set<string>();
  for (const op of ops) {
    for (const sig of op.signatures) {
      const source = wgslOf(sig);
      if (!source) continue;
      for (const [, start, step] of source.helpers.matchAll(
        /for\s*\(\s*var\s+\w+(?:\s*:\s*\w+)?\s*=\s*([^;]*);[^;]*;([^{]*)\{/g
      )) {
        loops++;
        const integer = /^(\d+[iu]?|i32\(.*\)( - 1)?)$/.test(start.trim());
        if (!integer || /\d\.\d/.test(step)) floats.add(`${op.name}: ${start};${step}`);
      }
    }
  }
  t.ok(loops > 50, `${loops} loops`);
  t.deepEqual([...floats], [], 'each counts in integers');
  t.end();
});

const ORDERED = ops.filter(o => /^(spherical)?(bessel[jyik]|hankel[12])$|^legendrep$/.test(o.name));

test('2596: past the cap the value is NaN, on the CPU and the GPU', t => {
  t.equal(ORDERED.length, 13, 'the functions of an order');
  for (const op of ORDERED) {
    for (const sig of op.signatures) {
      const complex = sig.argTypes[1] === 'complex';
      const { code, helpers } = wgslOf(sig)!;
      const params = `a0: f32, a1: ${complex ? 'vec2<f32>' : 'f32'}`;
      const result = complex ? 'vec2<f32>' : 'f32';
      const shader = parseWgsl(
        `${helpers}\nfn __f(${params}) -> ${result} { return ${code}; }`,
        Math.fround
      );
      const js = sig.targets['js-runtime']!.evaluate;
      const name = `${op.name}(${sig.argTypes.join(', ')})`;
      for (const n of [CAP + 1, 2e7, 1e30]) {
        const gpu = complex ? shader.call2('__f', n, [1, 0.5]) : [shader.call('__f', n, 1)];
        const cpu = js(n, complex ? { re: 1, im: 0.5 } : 1) as number | { re: number };
        t.ok(
          gpu.every(v => Number.isNaN(v)),
          `${name}: order ${n} in WGSL`
        );
        t.ok(Number.isNaN(typeof cpu === 'number' ? cpu : cpu.re), `${name}: order ${n} in JS`);
        t.ok(sig.limit?.beyond(n, 1), `${name}: order ${n} is beyond its limit`);
      }
      t.notOk(sig.limit?.beyond(CAP, 1), `${name}: the cap itself is not`);
      t.notOk(sig.limit?.beyond(CAP + 0.5, 1), `${name}: nor a fraction, which has no value`);
    }
  }
  t.end();
});

test('2596: an order at the cap is computed, and agrees with the CPU', t => {
  for (const [name, x] of [
    ['besselj', CAP + 500],
    ['bessely', CAP + 500],
    ['sphericalbesselj', CAP + 500],
    ['legendrep', 0.3],
  ] as const) {
    const sig = ops.find(o => o.name === name)!.signatures[0];
    const { code, helpers } = wgslOf(sig)!;
    const f = parseWgsl(`${helpers}\nfn __f(a0: f32, a1: f32) -> f32 { return ${code}; }`);
    const want = sig.targets['js-runtime']!.evaluate(CAP, x) as number;
    const got = f.call('__f', CAP, x);
    t.ok(Number.isFinite(want) && want !== 0, `${name}(${CAP}, ${x}) is ${want}`);
    t.ok(Math.abs(got - want) < 1e-6 * Math.abs(want) + 1e-9, `${name}: ${got} in WGSL`);
  }
  t.end();
});
