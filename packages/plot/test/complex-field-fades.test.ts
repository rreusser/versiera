/**
 * Ticket 2275 (D58 P8): the complex field's fades are a strength for
 * zeros and one for poles, each on `fade-sharpness`'s old logarithmic
 * scale, s / (1 - s), so 0.5 on each is the old default exactly. Every
 * one is a uniform: a slider in it builds no shader. The removed names
 * are schema errors that name their replacements (D47 N4).
 *
 * Run with: npx tsx test/complex-field-fades.test.ts | tap-spec
 */

import './renderers.js';
import test from 'tape';
import { DC_UNIFORMS } from '../src/render/webgpu/domain-coloring-wgsl.js';
import { D58_RENAMES } from '../src/declarative/display.js';
import type { Cell } from '../src/declarative/spec.js';
import { newLog, stubPlot, type GpuLog } from './gpu-stub.js';

/** Float offsets into the uniforms. */
const { fadeExtent: FADE_EXTENT, fadeK: FADE_K } = DC_UNIFORMS.at;

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** The renderer's last uniform block, as floats. */
const lastUniforms = (log: GpuLog): number[] =>
  log.writes.filter(([label]) => label === 'domain-coloring-uniforms').at(-1)?.[1] ?? [];

/** (zero, pole) fade constants, k = s / (1 - s). */
const ks = (log: GpuLog): [number, number] => {
  const u = lastUniforms(log);
  return [u[FADE_K], u[FADE_K + 1]];
};

const errors = (plot: ReturnType<typeof stubPlot>) =>
  plot.diagnostics().filter(d => d.severity === 'error');

test('2275: nothing written is the old default, k = 1 on both sides', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ cells: [{ id: 'f', value: '(z^3 - 1) / (z^2 + 0.5)' }] as Cell[] });
  t.deepEqual(errors(plot), [], 'no error');
  t.deepEqual(ks(log), [1, 1], 'strength 0.5 on each side is k = 1, the old sharpness 0.5');
  t.equal(lastUniforms(log)[FADE_EXTENT], Math.fround(0.1), 'the extent is 0.1');
  t.end();
});

test('2275: each side has its own strength; 0 turns that side off', t => {
  const log = newLog();
  const plot = stubPlot(log);
  const at = (display: object): [number, number] => {
    plot.set({ cells: [{ id: 'f', value: 'z^2 / (z - 1)', display }] as Cell[] });
    t.deepEqual(errors(plot), [], `${JSON.stringify(display)}: no error`);
    return ks(log);
  };
  t.deepEqual(at({ 'complex-field-zero-fade-strength': 0 }), [0, 1], 'zeros off, poles fade');
  t.deepEqual(at({ 'complex-field-pole-fade-strength': 0 }), [1, 0], 'poles off, zeros fade');
  t.deepEqual(
    at({ 'complex-field-zero-fade-strength': 0.75, 'complex-field-pole-fade-strength': 0.25 }),
    [3, Math.fround(1 / 3)],
    'logarithmic: 0.75 is three times stronger, 0.25 three times softer'
  );
  const [zero] = at({ 'complex-field-zero-fade-strength': 1 });
  t.ok(zero > 1e5 && Number.isFinite(zero), '1 is a hard edge, kept finite');
  t.end();
});

test('2275: the shader reads each side by its own strength and always fades at f32 limits', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ cells: [{ id: 'f', value: 'z^2' }] as Cell[] });
  const shader = log.shaders.find(s => s.includes('fn fragmentMain(')) ?? '';
  t.ok(shader.includes('fadeK: vec2f,'), 'one k per side');
  t.ok(shader.includes('dc_ramp(d / DC_J_W, u.fadeK.x)'), 'zeros by the zero strength');
  t.ok(shader.includes('dc_ramp(-d / DC_J_W, u.fadeK.y)'), 'poles by the pole strength');
  t.ok(
    shader.includes('let toWhite = max(dc_fade(logMag, DC_FADE_LIMIT_HI), ranged.y);'),
    'the fade at f32 limits does not depend on the strengths'
  );
  t.notOk(/fadeMode|fadeFixed|fadesOn/.test(shader), 'no modes and no switch');
  t.end();
});

test('2275: a slider in a strength builds no shader', t => {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: [
      { id: 's', value: 's := 0.5', slider: { min: 0, max: 1 } },
      {
        id: 'f',
        value: 'z^2 / (z - 1)',
        display: {
          'complex-field-zero-fade-strength': 's',
          'complex-field-pole-fade-strength': '1 - s',
        },
      },
    ] as Cell[],
  });
  t.deepEqual(errors(plot), [], 'no error');
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.setValue('s', 0.75);
  t.deepEqual(ks(log), [3, Math.fround(1 / 3)], 'the move writes the uniforms');
  plot.setValue('s', 0);
  t.deepEqual(ks(log), [0, 1e6], 'down to none on one side and a hard edge on the other');
  t.equal(log.shaders.length, shaders, 'no shader module');
  t.equal(log.pipelines, pipelines, 'no pipeline');
  t.end();
});

test('2275: the removed names are schema errors that name their replacements (D47 N4)', t => {
  const removed: [string, unknown, RegExp][] = [
    ['complex-field-fade-min', 0.1, /complex-field-zero-fade-strength.*complex-field-color/],
    ['complex-field-fade-max', 'none', /complex-field-pole-fade-strength.*complex-field-color/],
    [
      'complex-field-fade-sharpness',
      0.5,
      /complex-field-zero-fade-strength` and `complex-field-pole-fade-strength/,
    ],
    // D47's old names reach the same messages.
    ['fadeMin', 'auto', /complex-field-zero-fade-strength/],
    ['fadeSharpness', 0, /complex-field-pole-fade-strength/],
  ];
  for (const [name] of removed.slice(0, 3)) {
    t.ok(Object.hasOwn(D58_RENAMES, name), `${name}: in D58_RENAMES`);
  }
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({
    cells: removed.map(([name, v], k) => ({
      id: `c${k}`,
      value: 'z^2',
      display: { type: 'complex-field', [name]: v },
    })) as Cell[],
  });
  const all = errors(plot);
  removed.forEach(([name, , re], k) => {
    const e = all.find(d => d.cellId === `c${k}`);
    t.equal(e?.phase, 'schema', `${name}: a schema error`);
    t.match(e?.message ?? '', re, `${name}: ${e?.message}`);
    t.ok(plot.dataLayers.has(`c${k}`), `${name}: the cell still draws`);
  });
  t.end();
});
