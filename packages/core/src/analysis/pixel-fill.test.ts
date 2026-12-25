/**
 * Ticket 2547: a fill that varies across each drawing. What reads the
 * plane is WGSL; what the set's names give each drawing is computed in
 * its sweep.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { CellInput, PerSample } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const FILLS: PerSample = {
  circle: ['circle-fill-color', 'circle-fill-opacity'],
  polygon: ['polygon-fill-color', 'polygon-fill-opacity'],
};
const PER_SAMPLE: PerSample = {
  circle: [...FILLS.circle!, 'circle-line-width', 'circle-line-color'],
  polygon: [...FILLS.polygon!, 'polygon-line-width'],
};
const COLORS = ['circle-fill-color', 'polygon-fill-color', 'circle-line-color'];

const compile = (source: string, display: Record<string, string>, rest: CellInput[] = []) =>
  compileProgram(
    {
      cells: [
        { id: 'a', source: 'a := 1', slider: { min: -2, max: 3 } },
        ...rest,
        { id: 'c', source, display, perSample: PER_SAMPLE, perPixel: FILLS, colors: COLORS },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
const said = (r: ReturnType<typeof compile>) =>
  r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
const fillOf = (r: ReturnType<typeof compile>) => Object.values(r.value.fills ?? {})[0];

const SET = '{ polygon([(k, 0), (k + 1, 0), (k, 1)]) : k in 0..2 }';

test('pixel fill: the plane is the shader’s, the set’s numbers are the sweep’s (2547)', t => {
  const r = compile(SET, { 'polygon-fill-opacity': 'a * x * exp(k)' });
  t.deepEqual(said(r), []);
  const fill = fillOf(r);
  t.deepEqual(fill.inputs, ['fill_in_0'], 'one number per polygon');
  t.match(fill.module, /fn versiera_field_polygon_fill_opacity\(p: vec2<f32>\) -> f32/);
  t.match(fill.module, /versiera_in\[0\]/);
  t.notOk(/exp/.test(fill.module), 'exp(k) is not computed per pixel');
  t.deepEqual(
    fill.uniformLayout.fields.map(f => f.name),
    ['u_a'],
    'a slider is a uniform'
  );
  const ev = createEvaluator(r.value, ctx);
  const [out] = Object.values(ev.run(ev.all(), { ranges: {} }).drawings);
  t.deepEqual([...out.attributes!.fill_in_0], [1, Math.exp(1), Math.exp(2)]);
  const sweep = r.value.plan.cells.c.stages.at(-1)!;
  t.ok(ev.setUniform(symbolId('def:a'), 2).includes(sweep), 'the slider redraws the set');
  t.equal(
    new Float32Array(ev.packUniforms(sweep, fill.uniformLayout))[0],
    2,
    'with its new value packed'
  );
  t.end();
});

test('pixel fill: conditions, partial numbers and sums of the set’s names are inputs (2547)', t => {
  const branch = compile(SET, { 'polygon-fill-opacity': 'if(k == 1, x, if(k > 0, k) * y)' });
  t.deepEqual(said(branch), []);
  t.equal(fillOf(branch).inputs.length, 2, 'the condition, and if(k > 0, k)');
  t.match(fillOf(branch).module, /!= 0\.0/, 'a condition is read as 1 or 0');
  const ev = createEvaluator(branch.value, ctx);
  const [out] = Object.values(ev.run(ev.all(), { ranges: {} }).drawings);
  const columns = Object.values(out.attributes!).map(c => [...c]);
  t.ok(
    columns.some(c => c.join() === '0,1,0'),
    'k == 1'
  );
  t.ok(
    columns.some(c => c.join() === 'NaN,1,2'),
    'if(k > 0, k), undefined at 0'
  );

  // The index of a sum over x is bound in its loop, so nothing that reads it is an input.
  const sum = compile(SET, { 'polygon-fill-opacity': 'sum(sin(n * x) * k / n, n in 1..3)' });
  t.deepEqual(said(sum), []);
  t.deepEqual(fillOf(sum).inputs, ['fill_in_0'], 'k alone is the input');
  t.end();
});

test('pixel fill: a color, with its constants uniforms and its other colors the CPU’s (2547)', t => {
  const r = compile('{ circle((k, 0), 1) : k in 1..3 }', {
    'circle-fill-color': "colormap(y / k, 'viridis')",
    'circle-line-color': "colormap(k / 3, 'viridis')",
  });
  t.deepEqual(said(r), []);
  const fill = fillOf(r);
  t.deepEqual(
    fill.colors?.map(c => c.property),
    ['circle-fill-color'],
    'the outline’s is per circle'
  );
  t.ok(fill.colorMaps, 'it reads the table of maps');
  const sweep = r.value.code[r.value.plan.cells.c.stages.at(-1)!];
  t.ok(
    sweep.kind === 'js' && sweep.attributes?.some(a => a.property === 'circle-line-color_0'),
    'the sweep computes the outline’s'
  );
  // Fitted over the set: the shader takes the fitted numbers.
  const fitted = compile('{ circle((k, 0), 1) : k in 1..3 }', {
    'circle-fill-color': "colormap(normalize(k) + x, 'viridis')",
  });
  t.deepEqual(said(fitted), []);
  const names = fillOf(fitted).uniformLayout.fields.map(f => f.name);
  t.ok(names.includes('f_0_lo') && names.includes('f_0_hi'), names.join());
  t.end();
});

test('pixel fill: one drawing, and polygon(S), may vary across itself too (2547)', t => {
  for (const source of [
    'polygon([(0, 0), (a, 0), (0, 1)])',
    '[polygon([(0, 0), (1, 0), (0, 1)]), polygon([(1, 1), (2, 1), (1, 2)])]',
    'polygon([ (cos(t), sin(t)) : t in 0..6 ])',
  ]) {
    const r = compile(source, { 'polygon-fill-opacity': 'a * x' });
    t.deepEqual(said(r), [], source);
    t.deepEqual(fillOf(r)?.inputs, [], `${source}: no numbers of its own`);
    const stage = r.value.plan.cells.c.stages.at(-1)!;
    const ev = createEvaluator(r.value, ctx);
    t.ok(ev.setUniform(symbolId('def:a'), 2).includes(stage), `${source}: follows a slider`);
  }
  t.end();
});

test('pixel fill: `selected` is one of a drawing’s numbers (2547)', t => {
  const r = compile(SET, { 'polygon-fill-opacity': 'if(selected, x, 0.2)' });
  t.deepEqual(said(r), []);
  t.equal(fillOf(r)?.inputs.length, 1, 'one per polygon');
  t.notOk(/selected/.test(fillOf(r)?.module ?? 'selected'), 'the shader reads only its input');
  t.end();
});

test('pixel fill: what is left is a limit (2547)', t => {
  t.deepEqual(said(compile(SET, { 'polygon-line-width': 'x' })), [
    "`polygon-line-width` can't vary across a polygon yet, so it can't use x",
  ]);
  const fit = compile(SET, { 'polygon-fill-color': "colormap(normalize(x), 'viridis')" });
  t.equal(said(fit).length, 1);
  t.equal(fit.diagnostics.find(d => d.severity !== 'info')?.limit, 'style-across-drawing');
  for (const source of [SET, 'polygon([(0, 0), (1, 0), (0, 1)])']) {
    const ends = compile(source, {
      'polygon-fill-color': "colormap(normalize(x, 0, a), 'viridis')",
    });
    t.deepEqual(said(ends), [], `${source}: with both ends written it draws`);
    t.equal(fillOf(ends)?.colors?.length, 1);
  }
  t.end();
});
