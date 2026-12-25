/**
 * Lambert W's WGSL (ticket 1104), real and complex, through `wgsl-eval.ts`:
 * the registered emit (helpers included) against the f64 kernels at the
 * same f32 input.
 *
 * In f64 the WGSL is the JS algorithm pared down: the branch-point series
 * takes over at |p| < 0.2 with 10 terms, real W₀ is its Taylor series for
 * |x| < 0.03, and there are at most two Fritsch or eight Halley steps. Its
 * error is therefore truncation, about 1e-9. In f32 (with correctly
 * rounded built-ins), the error is relative to |W| and bounded below.
 */

import test from 'tape';
import { createExtendedOperations } from '@versiera/mathlib-extended';
import { lambertW0, lambertWComplex, lambertWm1 } from '../src/numerics/lambertw.js';
import { parseWgsl } from './wgsl-eval.js';

const ops = createExtendedOperations();
const f32 = Math.fround;
const f64 = (x: number): number => x;

function source(name: string, argType: 'real' | 'complex'): string {
  const sig = ops.find(o => o.name === name)?.signatures.find(s => s.argTypes[0] === argType);
  const impl = sig?.targets.wgsl;
  if (!impl || !('codegen' in impl)) throw new Error(`${name}(${argType}) has no wgsl`);
  const out = impl.codegen('a0');
  const code = typeof out === 'string' ? out : out.code;
  const helpers = 'helpers' in impl && impl.helpers ? Object.values(impl.helpers) : [];
  const t = argType === 'real' ? 'f32' : 'vec2<f32>';
  return `${helpers.join('\n\n')}\nfn __f(a0: ${t}) -> ${t} { return ${code}; }\n`;
}

/** Real inputs: dense near −1/e, then out to 3e38 (W₀) or −1e-37 (W₋₁). */
function realPoints(branch: 0 | -1): number[] {
  const xs: number[] = [];
  for (let i = 0; i <= 3000; i++) xs.push(-0.36787944 + (i * i) / 3e6);
  for (let i = 1; i <= 2000; i++) xs.push(-0.3678 + i * 0.002);
  for (let k = -37; k <= 38; k++) xs.push(10 ** k, 3.3 * 10 ** k, -(10 ** k));
  return xs
    .map(f32)
    .filter(x => (branch === 0 ? x >= -0.36787944 && x < 3.4e38 : x >= -0.36787944 && x < 0));
}

function complexPoints(): number[][] {
  const pts: number[][] = [];
  for (let i = -60; i <= 60; i++) for (let j = -60; j <= 60; j++) pts.push([i / 6 + 0.0013, j / 6]);
  for (let i = -200; i <= 200; i++) {
    for (const y of [0, 1e-5, -1e-5]) pts.push([-0.367879 + i * 1e-3, y], [i * 0.05, y]);
  }
  for (const r of [1e-30, 1e-5, 1e5, 1e15, 1e30]) {
    for (let a = 0; a < 16; a++)
      pts.push([r * Math.cos(a * 0.41 + 0.1), r * Math.sin(a * 0.41 + 0.1)]);
  }
  return pts.map(([x, y]) => [f32(x), f32(y)]);
}

const REAL: Array<[string, 0 | -1, (x: number) => number]> = [
  ['lambertW', 0, lambertW0],
  ['lambertWm1', -1, lambertWm1],
];

for (const [name, branch, js] of REAL) {
  test(`${name}(real), WGSL: against the f64 kernel`, t => {
    for (const [mode, round, bound] of [
      ['f64', f64, 2e-9],
      ['f32', f32, 1e-6],
    ] as const) {
      const mod = parseWgsl(source(name, 'real'), round);
      let worst = 0;
      let at = NaN;
      const xs = realPoints(branch);
      for (const x of xs) {
        const want = js(x);
        const e = Math.abs(mod.call('__f', x) - want) / Math.max(Math.abs(want), 1e-30);
        if (!(e <= worst)) [worst, at] = [e, x];
      }
      t.ok(
        worst < bound,
        `${mode}: ${xs.length} points, worst ${worst.toExponential(2)} at ${at} (bound ${bound})`
      );
    }
    t.end();
  });

  test(`${name}(complex), WGSL: against the f64 kernel`, t => {
    for (const [mode, round, bound] of [
      ['f64', f64, 2e-9],
      ['f32', f32, 1e-6],
    ] as const) {
      const mod = parseWgsl(source(name, 'complex'), round);
      let worst = 0;
      let at: number[] = [];
      const pts = complexPoints();
      for (const [x, y] of pts) {
        const [a, b] = mod.call2('__f', [x, y]);
        const [c, d] = lambertWComplex(x, y, branch);
        const e = Math.hypot(a - c, b - d) / Math.max(Math.hypot(c, d), 1e-30);
        if (!(e <= worst)) [worst, at] = [e, [x, y]];
      }
      t.ok(
        worst < bound,
        `${mode}: ${pts.length} points, worst ${worst.toExponential(2)} at ${at.join(', ')} (bound ${bound})`
      );
    }
    t.end();
  });
}

test('lambertW, lambertWm1: real signatures run the real kernel', t => {
  for (const name of ['lambertW', 'lambertWm1']) {
    const op = ops.find(o => o.name === name);
    const real = op?.signatures.find(s => s.argTypes[0] === 'real');
    const cx = op?.signatures.find(s => s.argTypes[0] === 'complex');
    t.ok(real && cx, `${name} has a real and a complex signature`);
    const wgsl = real?.targets.wgsl;
    const helpers = wgsl && 'helpers' in wgsl ? Object.keys(wgsl.helpers ?? {}) : [];
    t.notOk(
      helpers.some(h => h.includes('complex') || h.startsWith('lambertw_c')),
      `${name}(real)'s WGSL has no complex helper`
    );
  }
  t.end();
});
