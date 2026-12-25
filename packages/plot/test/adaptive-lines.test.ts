/**
 * Ticket 0508 (D37 §3): one WGSL chunk for adaptive, faded contour lines,
 * included by both the complex and the scalar field renderers, and its
 * octave and weight arithmetic's JS twin.
 */

import './renderers.js';
import test from 'tape';
import { ADAPTIVE_LINES_WGSL, adaptiveOctaves } from '../src/render/webgpu/adaptive-lines.js';
import type { Cell } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/** The number of top-level arguments of each `needle…)` in `code`. */
function argCounts(code: string, needle: string): number[] {
  const out: number[] = [];
  for (let at = code.indexOf(needle); at >= 0; at = code.indexOf(needle, at + 1)) {
    let depth = 0;
    let args = 1;
    let empty = true;
    for (let i = at + needle.length; i < code.length; i++) {
      const ch = code[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        if (depth === 0) break;
        depth--;
      } else if (ch === ',' && depth === 0) args++;
      else if (!/\s/.test(ch!)) empty = false;
    }
    out.push(empty ? 0 : args);
  }
  return out;
}

test('adaptive lines — one definition, in both renderers (ticket 0508)', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 'c', value: 'z^2' },
      { id: 'r', value: 'x * y' },
    ] as Cell[],
  });
  const complex = log.shaders.find(s => s.includes('struct DCUniforms')) ?? '';
  const real = log.shaders.find(s => s.includes('struct FieldUniforms') && s.includes('@fragment'));
  t.ok(complex, 'the complex field built its module');
  t.ok(real, 'the scalar field built its draw module');
  for (const [name, code] of [
    ['complex', complex],
    ['scalar', real ?? ''],
  ] as const) {
    t.equal(count(code, ADAPTIVE_LINES_WGSL), 1, `the ${name} field includes the chunk once`);
    t.equal(count(code, 'fn al_octaves('), 1, `and defines the octave sum only there`);
  }
  // Ticket 0509: the scalar field's adaptive levels call the chunk.
  t.ok(count(real ?? '', 'al_lines(') >= 2, 'the scalar field calls al_lines for adaptive levels');
  // Ticket 0673: every call passes as many arguments as the chunk's
  // `al_lines` takes. A signature change that missed a caller compiled
  // to nothing on the GPU, and only the image test saw it.
  const arity = argCounts(ADAPTIVE_LINES_WGSL, 'fn al_lines(')[0];
  t.ok(arity !== undefined && arity > 0, 'al_lines has a parameter list');
  for (const [name, code] of [
    ['complex', complex],
    ['scalar', real ?? ''],
  ] as const) {
    const calls = argCounts(code.replace(ADAPTIVE_LINES_WGSL, ''), 'al_lines(');
    t.ok(calls.length > 0, `the ${name} field calls al_lines`);
    t.deepEqual(
      calls,
      calls.map(() => arity),
      `every al_lines call in the ${name} field has ${arity} arguments`
    );
  }
  for (const old of [
    'fn dc_octaves(',
    'fn dc_lines(',
    'fn cg_lines(',
    'complexContouringGridFunction',
  ]) {
    t.equal(count(complex, old), 0, `no second line function: ${old}`);
  }
  t.end();
});

test('adaptive lines — the octave and weight twin (ticket 0508)', t => {
  const steps = 2;
  const n = 8;
  const res = 4;
  const at = (g: number) => adaptiveOctaves(g, res, steps, n);

  const o = at(0.3);
  t.equal(o.length, n, 'n octaves');
  t.ok(Math.abs(o.reduce((a, b) => a + b.weight, 0) - 1) < 1e-6, 'the weights sum to 1');
  t.ok(
    o.every((x, i) => i === 0 || x.step === o[i - 1]!.step * steps),
    'each octave is steps times the one before'
  );
  // g * res = 1.2: tier 0, so the finest lines are at multiples of 1.
  t.equal(o[0]!.step, 1, 'the finest step is steps^floor(log_steps(g * res))');

  // As the gradient falls (zooming in), the finest octave fades in: from
  // nothing as g * res nears the next power of steps to full at one.
  t.ok(at(0.26)[0]!.weight > at(0.45)[0]!.weight, 'the finest octave grows as g falls');
  t.ok(at(0.25 * 1.999)[0]!.weight < 0.01, 'nothing as g * res nears the next tier');
  t.ok(at(0.25)[0]!.weight > 0.12, 'a full share at the tier');

  // Crossing a tier boundary changes no octave's weight: the octaves
  // shift by one and the end weights are ~0.
  const visible = (os: ReturnType<typeof at>) =>
    new Map(os.filter(x => x.weight > 1e-3).map(x => [x.step, x.weight]));
  const below = visible(at(0.25 * (1 - 1e-6)));
  const above = visible(at(0.25 * (1 + 1e-6)));
  t.deepEqual([...below.keys()], [...above.keys()], 'the same octaves either side of a tier');
  t.ok(
    [...below].every(([step, w]) => Math.abs(w - above.get(step)!) < 1e-4),
    'with the same weights'
  );

  // steps 10: decades.
  t.deepEqual(
    adaptiveOctaves(0.03, 4, 10, 4).map(x => x.step),
    [0.1, 1, 10, 100],
    'steps 10: decades from 10^floor(log10(g * res))'
  );
  t.end();
});
