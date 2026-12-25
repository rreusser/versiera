/**
 * Ticket 1314, D40 C11: the rule from a measured range to a fit's numbers,
 * `fitRange` in JavaScript and `fitRangeWgsl` in WGSL, held equal by the
 * test interpreter; and the evaluator's side of it, `fitEnds` and the fit
 * of an argument that is the same everywhere on its drawing.
 */

import test from 'tape';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { FIT_MESSAGES } from '../analysis/fit.js';
import { mapColor } from './maps.js';
import {
  fitRange,
  fitRangeWgsl,
  measuredFits,
  type FitRangeInput,
  type FitRangeLayout,
  type FitRangePlan,
} from './fit-range.js';

const ctx = { registry: composeRegistry([]) };

/** Each row of the rule's table, with samples and with none. */
const ROWS: { name: string; fit: FitRangeInput; lo: number; hi: number; n: number; out: object }[] =
  [
    {
      name: 'both fitted',
      fit: { kind: 'normalize' },
      lo: -2,
      hi: 3,
      n: 40,
      out: { lo: -2, hi: 3 },
    },
    {
      name: 'both fitted, equal',
      fit: { kind: 'normalize', lo: 'auto', hi: 'auto' },
      lo: 2,
      hi: 2,
      n: 5,
      out: { lo: 1.5, hi: 2.5 },
    },
    {
      name: 'both fitted, none',
      fit: { kind: 'normalize' },
      lo: 0,
      hi: 1,
      n: 0,
      out: { lo: 0, hi: 1 },
    },
    {
      name: 'lo written',
      fit: { kind: 'normalize', lo: -1, hi: 'auto' },
      lo: -5,
      hi: 4,
      n: 9,
      out: { hi: 4 },
    },
    {
      name: 'lo written, equal',
      fit: { kind: 'normalize', lo: -1, hi: 'auto' },
      lo: -3,
      hi: -1,
      n: 9,
      out: { hi: 0 },
    },
    {
      name: 'lo written, none',
      fit: { kind: 'normalize', lo: -1, hi: 'auto' },
      lo: 0,
      hi: 1,
      n: 0,
      out: { hi: 0 },
    },
    {
      name: 'hi written',
      fit: { kind: 'normalize', lo: 'auto', hi: 2 },
      lo: -5,
      hi: 4,
      n: 9,
      out: { lo: -5 },
    },
    {
      name: 'hi written, equal',
      fit: { kind: 'normalize', lo: 'auto', hi: 2 },
      lo: 2,
      hi: 6,
      n: 9,
      out: { lo: 1 },
    },
    {
      name: 'hi written, none',
      fit: { kind: 'normalize', lo: 'auto', hi: 2 },
      lo: 0,
      hi: 1,
      n: 0,
      out: { lo: 1 },
    },
    { name: 'centered', fit: { kind: 'centered' }, lo: -2, hi: 5, n: 3, out: { m: 5 } },
    {
      name: 'centered about c',
      fit: { kind: 'centered', center: 4 },
      lo: -2,
      hi: 5,
      n: 3,
      out: { m: 6 },
    },
    {
      name: 'centered, zero width',
      fit: { kind: 'centered', center: 1 },
      lo: 1,
      hi: 1,
      n: 3,
      out: { m: 0.5 },
    },
    { name: 'centered, none', fit: { kind: 'centered' }, lo: 0, hi: 1, n: 0, out: { m: 1 } },
  ];

test('1314: fitRange, each row of the rule, with samples and with none', t => {
  for (const r of ROWS) t.deepEqual(fitRange(r.fit, r.lo, r.hi, r.n), r.out, r.name);
  t.deepEqual(
    fitRange({ kind: 'normalize', lo: 0, hi: 1 }, -3, 3, 9),
    {},
    'both ends written: nothing to fit'
  );
  t.end();
});

test('1314: fitRange, a result that is not finite is the no-sample value', t => {
  t.deepEqual(fitRange({ kind: 'normalize' }, NaN, 2, 4), { lo: 0, hi: 1 }, 'NaN: 0 and 1');
  t.deepEqual(
    fitRange({ kind: 'normalize', lo: 'auto', hi: 'auto' }, -Infinity, Infinity, 4),
    { lo: 0, hi: 1 },
    'infinite: 0 and 1'
  );
  t.deepEqual(fitRange({ kind: 'normalize', lo: 1, hi: 'auto' }, 0, NaN, 4), { hi: 2 }, 'lo + 1');
  t.deepEqual(fitRange({ kind: 'normalize', lo: 'auto', hi: 1 }, NaN, 0, 4), { lo: 0 }, 'hi − 1');
  t.deepEqual(fitRange({ kind: 'centered' }, -Infinity, 1, 4), { m: 1 }, 'm infinite: 1');
  t.deepEqual(fitRange({ kind: 'centered', center: NaN }, -1, 1, 4), { m: 1 }, 'NaN center: 1');
  t.ok(fitRange({ kind: 'centered' }, 0, 0, 1).m! > 0, 'm is above 0');
  t.end();
});

/** One fit per row, as `Plan.fits` lists it; a written end a number or a slot `u_end`. */
function planOf(fit: FitRangeInput, index: number, asSlot: boolean): FitRangePlan {
  const leaf = (v: number) =>
    asSlot
      ? { kind: 'slot' as const, slot: `u_end_${index}` }
      : { kind: 'constant' as const, value: v };
  const argument = { kind: 'sample' as const, attribute: `fit_${index}` };
  if (fit.kind === 'centered') {
    return {
      index,
      kind: 'centered',
      argument,
      ...(fit.center !== undefined ? { center: leaf(fit.center) } : {}),
      slots: { m: `u_fit_${index}_m` },
    };
  }
  const lo = fit.lo ?? 'auto';
  const hi = fit.hi ?? 'auto';
  return {
    index,
    kind: 'normalize',
    argument,
    lo: lo === 'auto' ? 'auto' : leaf(lo),
    hi: hi === 'auto' ? 'auto' : leaf(hi),
    slots: {
      ...(lo === 'auto' ? { lo: `u_fit_${index}_lo` } : {}),
      ...(hi === 'auto' ? { hi: `u_fit_${index}_hi` } : {}),
    },
  };
}

const LAYOUT = (n: number): FitRangeLayout => ({
  fields: Array.from({ length: n }, (_, k) => ({
    slot: `u_end_${k}`,
    name: `u_end_${k}`,
    type: 'f32',
  })),
});

/** The written end of a row, the value its slot holds. */
const written = (fit: FitRangeInput): number =>
  fit.kind === 'centered'
    ? (fit.center ?? 0)
    : typeof fit.lo === 'number'
      ? fit.lo
      : (fit.hi as number);

test('1314: fitRangeWgsl run by the interpreter equals fitRange, an end a number and a slot', t => {
  for (const asSlot of [false, true]) {
    const fits = ROWS.map((r, k) => planOf(r.fit, k, asSlot));
    const wgsl = parseWgsl(fitRangeWgsl('versiera_fit_finish', fits, LAYOUT(ROWS.length)));
    const uniforms: Record<string, number> = {};
    ROWS.forEach((r, k) => (uniforms[`u_end_${k}`] = written(r.fit)));
    ROWS.forEach((r, j) => {
      const got = wgsl.call('versiera_fit_finish', [j, r.lo, r.hi, r.n], uniforms) as {
        x: number;
        y: number;
      };
      const want = fitRange(r.fit, r.lo, r.hi, r.n);
      const pair =
        r.fit.kind === 'centered'
          ? { m: got.x }
          : {
              ...(want.lo !== undefined ? { lo: got.x } : {}),
              ...(want.hi !== undefined ? { hi: got.y } : {}),
            };
      t.deepEqual(pair, want, `${r.name}, the end ${asSlot ? 'a slot' : 'a number'}`);
      if (r.fit.kind === 'centered') t.equal(got.y, got.x, `${r.name}: (m, m)`);
    });
  }
  const nan = parseWgsl(fitRangeWgsl('f', [planOf({ kind: 'normalize' }, 0, false)], LAYOUT(0)));
  t.deepEqual(nan.call('f', [0, NaN, 2, 4]), { x: 0, y: 1 }, 'not finite: the no-sample value');
  t.end();
});

test('1314: j counts the fits a pass measures, not the plan’s index', t => {
  const fit0 = planOf({ kind: 'normalize' }, 0, false);
  const fit2 = planOf({ kind: 'centered' }, 2, false);
  // Index 1 ended in an error (ticket 1982): the list skips it. Index 3
  // has both ends written and index 4 a uniform argument: no pass measures them.
  const fit3: FitRangePlan = {
    ...planOf({ kind: 'normalize', lo: 0, hi: 1 }, 3, false),
    slots: {},
  };
  const fit4: FitRangePlan = {
    ...planOf({ kind: 'normalize' }, 4, false),
    argument: { kind: 'slot', slot: 'u_a' },
  };
  const list = [fit2, fit3, fit0, fit4];
  t.deepEqual(
    measuredFits(list).map(f => f.index),
    [0, 2],
    'the measured fits, by index'
  );
  const text = fitRangeWgsl('finish', list, LAYOUT(0));
  t.ok(text.includes('if (j == 0u)') && text.includes('if (j == 1u)'), 'j 0 and 1');
  t.notOk(text.includes('if (j == 2u)'), 'and no third');
  const wgsl = parseWgsl(text);
  t.deepEqual(wgsl.call('finish', [0, -1, 3, 9]), { x: -1, y: 3 }, 'j 0 is index 0, a normalize');
  t.deepEqual(wgsl.call('finish', [1, -1, 3, 9]), { x: 3, y: 3 }, 'j 1 is index 2, a centered');
  t.end();
});

const VIEW: ViewRanges = { ranges: { 'axis:x': [-4, 4], 'axis:y': [-3, 3] } } as ViewRanges;

const PER_SAMPLE = {
  'explicit-curve': ['lineWidth', 'color'],
  'complex-field': ['opacity', 'color'],
};

function compile(cells: Record<string, object>) {
  return compileProgram(
    {
      cells: Object.entries(cells).map(([id, c]) => ({
        id,
        perSample: PER_SAMPLE,
        colors: ['color'],
        ...c,
      })),
      axes: ['x', 'y'],
      complex: 'z',
    } as unknown as Parameters<typeof compileProgram>[0],
    ctx
  );
}

test('1314: evaluator.fitEnds, the written ends now', t => {
  const r = compile({
    a: { source: 'a := 0.5', slider: { min: -2, max: 2 } },
    c: {
      source: 'y = sin(x)',
      display: {
        color:
          "interpolateOklab(colormap(normalize(y, -1, a), 'viridis'), colormap(centered(y), 'magma'), normalize(x, 2, @max(x)))",
      },
    },
  });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    [],
    'plans'
  );
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  const fits = r.value.plan.fits?.c ?? [];
  const find = (kind: string, text: string) =>
    fits.find(f => f.kind === kind && f.text === text)!.index;
  const fixed = find('normalize', 'y');
  const centered = find('centered', 'y');
  const half = fits.find(f => f.of !== undefined)!.index;
  t.deepEqual(
    ev.fitEnds('c', fixed),
    { kind: 'normalize', lo: -1, hi: 0.5 },
    'a constant, a slider'
  );
  const a = r.value.plan.slots.find(s => s.source.kind === 'slider')!.source;
  if (a.kind === 'slider') ev.run(ev.setUniform(a.symbol, 1.5), VIEW);
  t.deepEqual(
    ev.fitEnds('c', fixed),
    { kind: 'normalize', lo: -1, hi: 1.5 },
    'it follows setUniform'
  );
  t.deepEqual(
    ev.fitEnds('c', half),
    { kind: 'normalize', lo: 2, hi: 'auto' },
    "a fitted end is 'auto'"
  );
  t.deepEqual(ev.fitEnds('c', centered), { kind: 'centered', center: 0 }, 'an absent center is 0');
  t.equal(ev.fitEnds('c', 7), undefined, 'an index the drawing has not');
  t.equal(ev.fitEnds('nope', 0), undefined, 'a drawing that is not');
  t.end();
});

test('1314: a uniform argument is fitted by the evaluator: always ½, in one run', t => {
  const r = compile({
    a: { source: 'a := 0', slider: { min: -3, max: 3 } },
    f: { source: 'z^2', display: { color: "colormap(normalize(a), 'viridis')" } },
  });
  const warnings = r.diagnostics.filter(d => d.severity === 'warning').map(d => d.message);
  t.deepEqual(
    warnings,
    [FIT_MESSAGES.constant('normalize(a)', 'a')],
    "ticket 1982's warning is still reported"
  );
  const ev = createEvaluator(r.value, ctx);
  const half = mapColor('viridis', 0.5);
  const near = (c: readonly number[] | null | undefined, why: string) =>
    t.ok(
      c && half && [0, 1, 2].every(k => Math.abs(c[k] - half[k]) < 1e-9),
      `${why}: ${JSON.stringify(c)}`
    );
  ev.run(ev.all(), VIEW);
  near(ev.color('f', 'color'), "colormap(0.5, 'viridis') at a = 0");
  const field = r.value.plan.stages.find(s => s.kind === 'gpu-field')!;
  const a = r.value.plan.slots.find(s => s.source.kind === 'slider')!.source;
  if (a.kind === 'slider') ev.run(ev.setUniform(a.symbol, 3), VIEW);
  near(ev.color('f', 'color'), 'and at a = 3');
  // The packed struct after that one run already holds ½ wherever the
  // color is a derived slot of the fit.
  const fit = r.value.plan.fits!.f[0];
  t.equal(fit.argument.kind, 'slot', 'the argument is a slot');
  const range = ev.fitEnds('f', fit.index);
  t.deepEqual(range, { kind: 'normalize', lo: 'auto', hi: 'auto' }, 'both ends fitted');
  const lo = r.value.plan.slots.find(s => s.id === fit.slots.lo)!.source;
  const hi = r.value.plan.slots.find(s => s.id === fit.slots.hi)!.source;
  t.deepEqual(
    [lo.kind === 'fit' ? ev.value(lo.symbol) : NaN, hi.kind === 'fit' ? ev.value(hi.symbol) : NaN],
    [2.5, 3.5],
    'the fit is [a − ½, a + ½]'
  );
  t.ok(field, 'the field has its stage');
  t.end();
});

test('1314: a uniform argument under a per-pixel color: the packed struct holds ½ after one run', t => {
  const r = compile({
    a: { source: 'a := 0', slider: { min: -3, max: 3 } },
    f: {
      source: 'z^2',
      display: {
        color:
          "interpolateOklab(colormap(normalize(a), 'viridis'), colormap(re(@value), 'magma'), 0.5)",
      },
    },
  });
  const ev = createEvaluator(r.value, ctx);
  const color = r.value.plan.display.f.color;
  const leaf =
    color?.kind === 'color' && color.tree.op === 'interpolateOklab' ? color.tree.a : null;
  const slot = leaf?.op === 'map' && leaf.t.kind === 'slot' ? leaf.t.slot : '';
  t.ok(slot !== '', 'normalize(a) is a derived slot of the color');
  const stage = r.value.plan.stages.find(s => s.kind === 'gpu-field')!.id;
  const code = r.value.code[stage];
  const offset =
    code?.kind === 'wgsl'
      ? code.uniformLayout.fields.find(f => f.slot === slot)?.offset
      : undefined;
  const packed = () => new Float32Array(ev.packUniforms(stage))[(offset ?? -4) / 4];
  ev.run(ev.all(), VIEW);
  t.equal(packed(), 0.5, '½ at a = 0, after the first run');
  const a = r.value.plan.slots.find(s => s.source.kind === 'slider')!.source;
  if (a.kind === 'slider') ev.run(ev.setUniform(a.symbol, 3), VIEW);
  t.equal(packed(), 0.5, 'and after the one run a slider move asks for');
  t.end();
});

test('2060: a written center is a slot, so the range pass reads U.<field> and not the number', t => {
  const write = (k: number) => {
    const r = compile({
      f: {
        source: '(z^2 - 1) / (z^2 + 1)',
        display: { color: `colormap(centered(abs(@value), ${k}), 'magma')` },
      },
    });
    const stage = r.value.plan.stages.find(s => s.kind === 'gpu-field')!.id;
    const code = r.value.code[stage];
    const fits = r.value.plan.fits?.f ?? [];
    const layout = code?.kind === 'wgsl' ? code.uniformLayout : { fields: [] };
    return { r, fits, layout, text: fitRangeWgsl('versiera_fit_finish', fits, layout) };
  };
  const zero = write(0);
  const one = write(1);
  const c = zero.fits[0].center;
  const slot = c?.kind === 'slot' ? c.slot : '';
  t.ok(slot !== '', 'the center is a slot leaf');
  // The struct names it by its place in the drawing (ticket 2455).
  const field = one.layout.fields.find(f => f.slot === slot)!;
  t.equal(field.name, 'f_0_c', 'the field is f_0_c');
  t.ok(zero.text.includes(`let fr_c = U.${field.name};`), `the pass reads U.${field.name}`);
  t.equal(zero.text, one.text, 'the same text for 0 and for 1');
  const ev = createEvaluator(one.r.value, ctx);
  ev.run(ev.all(), VIEW);
  const stage = one.r.value.plan.stages.find(s => s.kind === 'gpu-field')!.id;
  const U = { [field.name]: new Float32Array(ev.packUniforms(stage))[field.offset / 4] };
  t.equal(U[field.name], 1, 'the struct holds 1');
  const wgsl = parseWgsl(one.text);
  t.deepEqual(
    wgsl.call('versiera_fit_finish', [0, 0.5, 4, 10], U),
    { x: 3, y: 3 },
    'the interpreter reads the center from the struct: 3 from 1 to 4'
  );
  t.end();
});
