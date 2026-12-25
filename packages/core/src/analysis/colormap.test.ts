/**
 * D64 (ticket 2531): `colormap(t, name)`, the one spelling of a named
 * map, and what a theme provides, `@background`, `@foreground`,
 * `@sequential`, `@diverging` and `@cyclic`, each a constant of the plan.
 * The maps' WGSL is checked map by map in `compiler/field-color.test.ts`.
 */

import test from 'tape';
import { COLOR_MAPS, REMOVED_MAP_FUNCTIONS, mapColor } from '../color/maps.js';
import { parseCssColor } from '../color/css.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { foldConstantColor } from './constant-color.js';
import type { CellInput, Diagnostic, ProgramInput, ThemeValues } from './input.js';
import { symbolId } from './symbols.js';
import { createEvaluator } from '../evaluator/evaluator.js';

const ctx = { registry: composeRegistry([]) };

const THEME: ThemeValues = {
  background: '#101418',
  foreground: '#e8e2d6',
  sequential: 'magma',
  diverging: 'rdbu',
  cyclic: 'sinebow',
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, theme: ThemeValues | null = THEME): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, colors: ['point-color'], ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  ...(theme ? { theme } : {}),
});

const errors = (ds: readonly Diagnostic[]) =>
  ds.filter(d => d.severity === 'error').map(d => [d.phase, d.code, d.message]);

/** The planned color of a point's `point-color`: its rate, and its tree. */
const pointColor = (color: string, theme: ThemeValues | null = THEME) => {
  const r = compileProgram(
    input({ p: { source: '(0, 0)', display: { 'point-color': color } } }, theme),
    ctx
  );
  const plan = r.value.plan.display.p?.['point-color'];
  return { diagnostics: r.diagnostics, plan: plan?.kind === 'color' ? plan : undefined };
};

const near = (a: readonly number[] | null, b: readonly number[] | null) =>
  a !== null && b !== null && a.every((v, k) => Math.abs(v - b[k]) < 1e-9);

test('D64 M1: colormap(t, name) is the map, for every map in COLOR_MAPS', t => {
  for (const m of COLOR_MAPS) {
    for (const x of [-0.2, 0, 0.3, 0.75, 1, 1.4]) {
      const r = foldConstantColor(`colormap(${x}, '${m.name}')`, ctx);
      t.ok(r.ok && near(r.rgba, mapColor(m.name, x)), `${m.name} at ${x}`);
    }
  }
  t.end();
});

test("D64 M1: colormap(t) is colormap(t, @sequential), the theme's", t => {
  const bare = pointColor('colormap(0.4)');
  const named = pointColor("colormap(0.4, 'magma')");
  t.deepEqual(errors(bare.diagnostics), []);
  t.deepEqual(bare.plan?.tree, named.plan?.tree, "the theme's sequential map, magma");
  const plain = pointColor('colormap(0.4)', null);
  t.equal(plain.plan?.tree.op === 'map' && plain.plan.tree.map, 'viridis', 'no theme: viridis');
  t.end();
});

test("D64 M2: the theme's values fold to constants of the plan", t => {
  for (const [written, map] of [
    ['colormap(0.4, @sequential)', 'magma'],
    ['colormap(0.4, @diverging)', 'rdbu'],
    ['colormap(0.4, @cyclic)', 'sinebow'],
  ] as const) {
    const { plan, diagnostics } = pointColor(written);
    t.deepEqual(errors(diagnostics), [], `${written}: no error`);
    t.equal(plan?.rate, 'constant', `${written}: constant`);
    t.equal(plan?.tree.op === 'map' && plan.tree.map, map, `${written}: ${map}`);
  }
  for (const [written, css] of [
    ['@background', THEME.background],
    ['@foreground', THEME.foreground],
  ] as const) {
    const { plan, diagnostics } = pointColor(written);
    t.deepEqual(errors(diagnostics), [], `${written}: no error`);
    t.equal(plan?.rate, 'constant', `${written}: constant, no uniform`);
    const want = parseCssColor(css);
    t.ok(
      plan?.tree.op === 'css' && want.ok && near(plan.tree.rgba, want.rgba),
      `${written}: ${css}`
    );
  }
  const wash = pointColor('interpolateOklab(@background, @foreground, 0.2)');
  t.equal(wash.plan?.rate, 'constant', 'a blend of the two folds');
  t.deepEqual(
    errors(pointColor('@foreground', null).diagnostics).map(e => e[1]),
    ['color-argument'],
    'no theme: the colors are an error to read'
  );
  t.end();
});

test('D64 M1: a name that is no map, not a string, or decided when it runs', t => {
  const unknown = compileProgram(input({ c: "k := colormap(0.5, 'virdis')" }), ctx);
  t.deepEqual(
    errors(unknown.diagnostics).map(e => e[1]),
    ['unknown-color-map'],
    'an unknown name, with the nearest'
  );
  const number = compileProgram(input({ c: 'k := colormap(0.5, 2)' }), ctx);
  t.equal(errors(number.diagnostics)[0]?.[0], 'type', 'a number is no name');
  const held = compileProgram(
    input({
      a: { source: 'a := 1', slider: { min: 0, max: 3 } },
      c: "k := colormap(0.5, 'v${a}')",
    }),
    ctx
  );
  t.deepEqual(
    errors(held.diagnostics).map(e => e[1]),
    ['unknown-color-map'],
    'a number spells no name'
  );
  t.end();
});

test('D64 M5: each removed map function is an error naming colormap, never an alias', t => {
  for (const m of REMOVED_MAP_FUNCTIONS) {
    const r = compileProgram(input({ c: `k := ${m.fn}(0.5)` }), ctx);
    const [e] = r.diagnostics.filter(d => d.severity === 'error');
    t.equal(e?.code, 'removed-name', m.fn);
    t.ok(e?.message.includes(`'${m.name}'`), `${m.fn}: names the map`);
  }
  for (const kept of ['interpolateOklab', 'interpolateSRGB', 'interpolateLinear']) {
    const r = compileProgram(input({ c: `k := ${kept}('red', 'blue', 0.5)` }), ctx);
    t.deepEqual(errors(r.diagnostics), [], `${kept} stays`);
  }
  t.end();
});

test('2545: a map chosen when the plot runs is one of the maps its name may be', t => {
  const run = (color: string, a = 1, names = "names := ['viridis', 'magma', 'rdbu']") => {
    const r = compileProgram(
      input({
        names,
        a: { source: 'a := 1', slider: { min: 0, max: 3 } },
        p: {
          source: '{ (k, 0) : k in 0..2 }',
          display: { 'point-color': color },
          perSample: { 'point-set': ['point-color'] },
        },
      }),
      ctx
    );
    if (errors(r.diagnostics).length > 0) return errors(r.diagnostics);
    const ev = createEvaluator(r.value, ctx);
    ev.setUniform(symbolId('def:a'), a);
    const stage = r.value.plan.cells.p.stages.at(-1)!;
    const set = ev.run(ev.all(), { ranges: {} }).sets[stage];
    const c = ev.sampleColors('p', 'point-color', set.attributes, 3)!;
    return [0, 1, 2].map(k => [...c.slice(4 * k, 4 * k + 4)]);
  };
  const is = (got: unknown[][], maps: string[], at: number[], what: string) =>
    t.ok(
      got.every((c, k) =>
        mapColor(maps[k], at[k])!.every((v, j) => Math.abs(v - (c[j] as number)) < 1e-6)
      ),
      what
    );
  const at = [0, 0.5, 1];
  is(run('colormap(k / 2, names[a])', 0), ['viridis', 'viridis', 'viridis'], at, 'a = 0');
  is(run('colormap(k / 2, names[a])', 2), ['rdbu', 'rdbu', 'rdbu'], at, 'a = 2');
  is(run('colormap(0.3, names[k])'), ['viridis', 'magma', 'rdbu'], [0.3, 0.3, 0.3], 'per member');
  is(
    run("colormap(normalize(k, 0, 2), if(a > 1, 'frostfire', 'iris') + if(k > 0, 'Light', ''))", 2),
    ['frostfire', 'frostfireLight', 'frostfireLight'],
    at,
    'a name joined from two choices'
  );
  t.deepEqual(
    run('colormap(0.5, names[a])', 1, "names := ['viridis', 'virdis']").map(e => e[1]),
    ['unknown-color-map'],
    'a name that is no map is an error when the plan is made'
  );
  t.end();
});
