/**
 * Ticket 2010, ADR D40 C5: a field's display expression that reads
 * `value` reads the pixel's own value, not a second evaluation. The
 * renderers compute the value once (`versiera_field`, `fOfZ`) and hand it
 * to the opacity adapters, which call the attribute's `_at` form.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { PlotSpec } from '../src/declarative/spec.js';
import { newLog, stubPlot } from './gpu-stub.js';

// The complex field's range textures read it; the stub device ignores usage.
(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

/** The text of WGSL function `name` in `shader`, its braces matched. */
function fnText(shader: string, name: string): string {
  const start = shader.indexOf(`fn ${name}(`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = shader.indexOf('{', start); i < shader.length; i++) {
    if (shader[i] === '{') depth++;
    else if (shader[i] === '}' && --depth === 0) return shader.slice(start, i + 1);
  }
  return '';
}

const count = (s: string, text: string) => s.split(text).length - 1;

function shaders(cells: unknown): string[] {
  const log = newLog();
  const plot = stubPlot(log);
  plot.set({ view: { 'x-range': [-3, 3], 'y-range': [-3, 3] }, cells } as PlotSpec);
  const problems = plot.diagnostics().filter(d => d.severity !== 'info');
  if (problems.length > 0) throw new Error(problems.map(d => d.message).join('; '));
  return log.shaders;
}

test('value read once — a scalar field hands its value to the opacity', t => {
  const all = shaders([
    { id: 'f', value: 'sin(x) * cos(y)', display: { 'scalar-field-opacity': 'abs(@value)' } },
  ]);
  const draw = all.find(s => s.includes('fn sf_field'))!;
  const range = all.find(s => s.includes('fn sf_sample'))!;
  t.ok(draw && range, 'the draw and the range pass');
  for (const [pass, shader, fn, call] of [
    ['draw', draw, 'sf_field', 'versiera_opacity(pos, v)'],
    ['range', range, 'sf_sample', 'versiera_opacity(p, v)'],
  ] as const) {
    const body = fnText(shader, fn);
    t.equal(count(body, 'versiera_field('), 1, `${pass}: ${fn} computes the value once`);
    t.ok(body.includes(call), `${pass}: and hands it to the adapter`);
    const adapter = fnText(shader, 'versiera_opacity');
    t.ok(
      adapter.startsWith('fn versiera_opacity(p: vec2<f32>, w: f32) -> f32 {'),
      `${pass}: the adapter takes an f32`
    );
    t.ok(
      adapter.includes('versiera_field_scalar_field_opacity_at(p, w)'),
      `${pass}: it calls the _at form`
    );
    t.equal(count(adapter, 'versiera_field_value'), 0, `${pass}: not the value function`);
  }
  t.end();
});

test('value read once — a complex field hands w to its opacity and a contour opacity', t => {
  const all = shaders([
    {
      id: 'w',
      value: '(z - 1) / (z + 1)',
      // A fitted color (ticket 1314), so the module has its range pass.
      display: {
        'complex-field-opacity': 'min(1, abs(@value))',
        'complex-field-mag-contour-opacity': 'min(1, abs(@value))',
        'complex-field-color': "colormap(normalize(re(@value)), 'viridis')",
      },
    },
  ]);
  const draw = all.find(s => s.includes('fn fragmentMain') && s.includes('fn dc_fitSample'))!;
  t.ok(draw, 'the field shader');
  for (const [fn, call] of [
    ['fragmentMain', 'versiera_opacity(z, w)'],
    ['fragmentMain', 'dc_paint(0u, cartesian, z, w)'],
    ['dc_fitSample', 'versiera_opacity(p, w)'],
  ] as const) {
    const body = fnText(draw, fn);
    t.equal(count(body, 'fOfZ('), 1, `${fn} computes the value once`);
    t.equal(count(body, 'versiera_field('), 0, `${fn}: and only through fOfZ`);
    t.ok(body.includes(call), `${fn}: and hands it to ${call}`);
  }
  t.ok(
    fnText(draw, 'dc_paint').includes('versiera_contour_opacity_mag(p, w, opacity)'),
    'dc_paint hands it on to the contour adapter (ticket 2274)'
  );
  const adapter = fnText(draw, 'versiera_contour_opacity_mag');
  t.ok(
    adapter.startsWith(
      'fn versiera_contour_opacity_mag(p: vec2<f32>, w: vec2<f32>, inherited: f32) -> f32 {'
    ),
    'the adapter takes a vec2<f32>'
  );
  t.ok(
    adapter.includes('versiera_field_complex_field_mag_contour_opacity_at(p, w)'),
    'it calls the _at form'
  );
  t.ok(
    fnText(draw, 'versiera_opacity').includes('versiera_field_complex_field_opacity_at(p, w)'),
    "the field's opacity calls its _at form too"
  );
  t.ok(
    fnText(draw, 'dc_fitSample').includes('versiera_fit_value(j, p, w)'),
    'the fit reads the value it was handed (ticket 1314)'
  );
  t.ok(
    fnText(draw, 'versiera_fit_value').includes('versiera_field_fit_0_at(p, w)'),
    "and its adapter calls the fit's _at form"
  );
  t.end();
});
