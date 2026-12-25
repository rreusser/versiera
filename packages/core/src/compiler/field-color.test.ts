/**
 * Ticket 1974, D40 C6: a field's per-pixel color is one WGSL function
 * of its module, `versiera_field_<property>(p) -> vec4<f32>`, written by
 * `colorFunctionWgsl` over the color's per-pixel leaves (the attribute
 * functions `versiera_field_color_<k>`), its uniform leaves (`U.<slot>`)
 * and its constants (fields `U.c_<property>_<n>` of the struct, so a
 * constant is uniform data). A map reads the table of every map, its
 * row and wrap two more constants (ticket 2061), so changing the map
 * changes no text. The modules are read by the test interpreter, which
 * is what the neighboring field-module tests validate with; it is
 * handed the real table.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import type { ColorLeafPlan, Stage } from '../analysis/plan.js';
import { COLOR_MAPS, mapColor } from '../color/maps.js';
import { colorMapTable, colorMapTableLookup } from '../color/map-table.js';
import { phaseStyleRgb } from '../color/arb.js';
import { clampColor, parseCssColor } from '../color/css.js';
import { gradient, rgb } from '../color/operations.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { compileProgram } from './program.js';
import { FIELD_ENTRY, type CompiledPlan, type StageCode } from './stage-codegen.js';
import type { UniformLayout } from './uniform-layout.js';
import { parseWgsl } from './wgsl-interpreter.js';

const ctx = { registry: composeRegistry([]) };
const PER_SAMPLE = {
  'scalar-field': ['opacity', 'color'],
  'complex-field': ['opacity', 'color'],
};
const SLIDER = { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } };

type WgslCode = Extract<StageCode, { kind: 'wgsl' }>;

function compile(source: string, color?: string): { compiled: CompiledPlan; code: WgslCode } {
  const cell: CellInput = {
    id: 'f',
    source,
    perSample: PER_SAMPLE,
    colors: ['color'],
    ...(color !== undefined ? { display: { color } } : {}),
  };
  const input: ProgramInput = { cells: [SLIDER, cell], axes: ['x', 'y'], complex: 'z' };
  const r = compileProgram(input, ctx);
  const problems = r.diagnostics.filter(d => d.severity !== 'info');
  if (problems.length > 0) throw new Error(problems.map(d => d.message).join('; '));
  const stage = r.value.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = r.value.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return { compiled: r.value, code };
}

/** The text of `fn <name>(` up to its closing brace at the start of a line. */
function body(module: string, name: string): string {
  const start = module.indexOf(`fn ${name}(`);
  if (start < 0) return '';
  return module.slice(start, module.indexOf('\n}\n', start) + 3);
}

const count = (s: string, text: string) => s.split(text).length - 1;

/** The struct's values for the interpreter: each constant field, and the slots given. */
function uniforms(layout: UniformLayout, slots: Record<string, number> = {}) {
  return Object.fromEntries(
    layout.fields.map(f => [
      f.name,
      typeof f.constant === 'number' ? f.constant : (slots[f.name] ?? 0),
    ])
  ) as Record<string, number>;
}

type V = { x: number; y: number; z: number; w: number };
const list = (v: V) => [v.x, v.y, v.z, v.w];
const near = (a: readonly number[], b: readonly number[] | null, eps = 1e-9) =>
  b !== null && a.every((x, i) => Math.abs(x - b[i]) <= eps);

/**
 * How far a field's map, read from the table, may be from `mapColor`
 * (ticket 2061): half an 8-bit step (`map-table.test.ts` measures it).
 */
const TABLE = 0.002;
const table = colorMapTable();
/** A field's module in the interpreter, with the table of every map. */
const parse = (module: string) =>
  parseWgsl(module, {
    textures: {
      versiera_color_maps: (x, y) =>
        Array.from(table.data.subarray(4 * (y * table.width + x), 4 * (y * table.width + x) + 4)),
    },
  });

const POINTS = [
  { x: 0.3, y: -0.7 },
  { x: -1.2, y: 0.4 },
  { x: 2.1, y: 1.9 },
  { x: 0, y: 0 },
];

test('1974: a scalar field’s color is versiera_field_color, over the color library once', t => {
  const { code } = compile('sin(x) * cos(y)', "colormap(1 - (@value + 1) / 2, 'magma')");
  t.equal(count(code.module, 'fn color_toOklab('), 1, 'the color library once');
  t.equal(count(code.module, 'fn color_map_table('), 1, 'the table of the maps once (2061)');
  t.equal(count(code.module, 'fn color_magma('), 0, 'no map’s formula (2061)');
  t.ok(code.module.includes('fn versiera_field_color_0'), 'fn versiera_field_color_0');
  t.ok(
    code.module.includes('fn versiera_field_color(p: vec2<f32>) -> vec4<f32> {'),
    'fn versiera_field_color returns vec4<f32>'
  );
  t.deepEqual(
    code.colors?.map(c => [c.property, c.entry]),
    [['color', 'fn versiera_field_color(p: vec2<f32>) -> vec4<f32>']],
    'StageCode.colors names it'
  );
  const wgsl = parse(code.module);
  const U = uniforms(code.uniformLayout);
  const ok = POINTS.every(({ x, y }) =>
    near(
      list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], U) as V),
      mapColor('magma', 1 - (Math.sin(x) * Math.cos(y) + 1) / 2),
      TABLE
    )
  );
  t.ok(ok, 'the interpreter reads the module, and it gives magma of the expression');
  t.end();
});

test('1974, 2061: a map change is not in the text: one constant of the struct', t => {
  const magma = compile('sin(x) * cos(y)', "colormap(1 - (@value + 1) / 2, 'magma')");
  const viridis = compile('sin(x) * cos(y)', "colormap(1 - (@value + 1) / 2, 'viridis')");
  t.equal(magma.code.module, viridis.code.module, 'the two modules are one string');
  t.deepEqual(
    magma.code.uniformLayout.fields.map(f => f.name),
    ['c_color_0']
  );
  t.ok(
    body(magma.code.module, `${FIELD_ENTRY}_color_at`).includes('color_map_table(U.c_color_0, '),
    'the color function reads the table at the map’s row'
  );
  t.deepEqual(
    [packed(magma.compiled, magma.code), packed(viridis.compiled, viridis.code)],
    [{ c_color_0: 1 }, { c_color_0: 0 }],
    'the packed uniforms differ: magma’s row 1, viridis’s row 0'
  );
  t.deepEqual(magma.code.colorMaps, { binding: 'versiera_color_maps', index: 1 }, 'colorMaps');
  t.ok(
    magma.code.module.includes('@group(1) @binding(1) var versiera_color_maps: texture_2d<f32>;'),
    'declared at the index colorMaps gives'
  );
  t.end();
});

test('2083, D64: colormap(t, name) of every map clamps t, as color_map does (D40 C3)', t => {
  for (const name of COLOR_MAPS.map(m => m.name)) {
    const fn = `colormap(t, '${name}')`;
    const { code } = compile('sin(x) * cos(y)', `colormap(x, '${name}')`);
    const wgsl = parse(code.module);
    const index = COLOR_MAPS.findIndex(m => m.name === name);
    const U = uniforms(code.uniformLayout);
    t.equal(U.c_color_0, index, `${fn}: row ${index}`);
    const xs = [-0.3, 0, 0.4, 1, 1.7];
    const at = (x: number) => list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y: 0 }], U) as V);
    t.ok(
      xs.every(x => near(at(x), colorMapTableLookup(table, index, x), 1e-6)),
      `${fn}: the table's lookup at t in {-0.3, 0, 0.4, 1, 1.7}`
    );
    t.ok(
      xs.every(x => near(at(x), mapColor(name, x), TABLE)),
      `${fn}: within ${TABLE} of mapColor, which clamps the same way`
    );
  }
  t.end();
});

test('1974: a constant is uniform data', t => {
  const write = (c: string, k: number) =>
    compile(
      'sin(x) * cos(y)',
      `interpolateOklab(colormap((@value + 1) / 2, 'magma'), color('${c}'), ${k})`
    );
  const white = write('white', 0.25);
  const black = write('black', 0.5);
  t.equal(white.code.module, black.code.module, 'the same module');
  // magma's row (ticket 2061), the css color's four channels, k.
  t.deepEqual(
    white.code.uniformLayout.fields.map(f => f.name),
    ['c_color_0', 'c_color_1', 'c_color_2', 'c_color_3', 'c_color_4', 'c_color_5']
  );
  const bytes = (r: ReturnType<typeof write>) =>
    Array.from(new Float32Array(createEvaluator(r.compiled, ctx).packUniforms(r.code.stage)));
  t.deepEqual(bytes(white), [1, 1, 1, 1, 1, 0.25, 0, 0], 'magma, white and 0.25 in the bytes');
  t.deepEqual(bytes(black), [1, 0, 0, 0, 1, 0.5, 0, 0], 'magma, black and 0.5');
  t.end();
});

test('1974: a uniform leaf reads its slot from the struct', t => {
  const { compiled, code } = compile('sin(x) * cos(y)', 'rgb(a, x / 4, 0)');
  const color = compiled.plan.display.f.color;
  if (color.kind !== 'color' || color.tree.op !== 'rgb') return t.end();
  const a = color.tree.channels[0] as Extract<ColorLeafPlan, { kind: 'slot' }>;
  t.ok(
    body(code.module, `${FIELD_ENTRY}_color`).includes(`U.${a.slot}`),
    `the function reads U.${a.slot}`
  );
  t.ok(
    code.uniformLayout.fields.some(f => f.slot === a.slot && f.name === a.slot),
    'which is a field of the struct'
  );
  const wgsl = parse(code.module);
  const U = uniforms(code.uniformLayout, { [a.slot]: 0.7 });
  t.ok(
    near(list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x: 2, y: 0 }], U) as V), [0.7, 0.5, 0, 1]),
    'rgb(0.7, 0.5, 0) at a = 0.7, x = 2'
  );
  t.end();
});

test('0568: a gradient on a field agrees with gradient in JavaScript; a slider stop is a slot', t => {
  const source =
    "gradient('oklab', (@value + 1) / 2, color('navy'), rgb(a, 0.5, 0.5), color('tomato'))";
  const { compiled, code } = compile('sin(x) * cos(y)', source);
  const color = compiled.plan.display.f.color;
  if (color.kind !== 'color' || color.tree.op !== 'gradient') {
    t.fail('planned as a gradient');
    return t.end();
  }
  const mid = color.tree.stops[1];
  const a = mid.op === 'rgb' ? (mid.channels[0] as Extract<ColorLeafPlan, { kind: 'slot' }>) : null;
  t.ok(a?.kind === 'slot', 'the slider stop reads a slot');
  const wgsl = parse(code.module);
  const css = (s: string) => {
    const c = parseCssColor(s);
    if (!c.ok) throw new Error(s);
    return c.rgba;
  };
  let d = 0;
  for (const k of [0.1, 0.9]) {
    const U = uniforms(code.uniformLayout, { [a!.slot]: k });
    for (const { x, y } of POINTS) {
      const want = clampColor(
        gradient('oklab', (Math.sin(x) * Math.cos(y) + 1) / 2, [
          css('navy'),
          rgb(k, 0.5, 0.5),
          css('tomato'),
        ])
      );
      const got = list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], U) as V);
      d = Math.max(d, ...got.map((g, i) => Math.abs(g - want[i])));
    }
  }
  t.ok(d <= 1e-9, `at a = 0.1 and 0.9, ${POINTS.length} points each: ${d.toExponential(1)}`);
  t.end();
});

test('1974: on a complex field, `value` is computed once (D40 worked example 11)', t => {
  const w = (x: number, y: number) => {
    // (z^2 - 1) / (z^2 + 1)
    const [zr, zi] = [x * x - y * y, 2 * x * y];
    const d = (zr + 1) ** 2 + zi * zi;
    return [((zr - 1) * (zr + 1) + zi * zi) / d, (zi * (zr + 1) - (zr - 1) * zi) / d];
  };
  const turns = (re: number, im: number) => Math.atan2(im, re) / (2 * Math.PI);
  for (const [color, map, tOf] of [
    // The default (ticket 2083: fract takes the turn into 0..1).
    [
      "colormap(fract(arg(@value) / (2 * pi)), 'wheel')",
      'wheel',
      (re: number, im: number) => turns(re, im) - Math.floor(turns(re, im)),
    ],
    [
      "colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')",
      'viridis',
      (re: number, im: number) => turns(re, im) + 0.5,
    ],
  ] as const) {
    const { code } = compile('(z^2 - 1) / (z^2 + 1)', color);
    const wgsl = parse(code.module);
    t.equal(
      count(body(code.module, `${FIELD_ENTRY}_color_at`), `${FIELD_ENTRY}_value`),
      0,
      `${map}: versiera_field_color_at does not call versiera_field_value`
    );
    t.equal(
      count(body(code.module, `${FIELD_ENTRY}_color`), `${FIELD_ENTRY}_value(`),
      1,
      `${map}: versiera_field_color calls it once`
    );
    t.equal(
      code.colors?.[0]?.valueEntry,
      'fn versiera_field_color_at(p: vec2<f32>, versiera_value_in: vec2<f32>) -> vec4<f32>',
      `${map}: listed as the valueEntry`
    );
    const U = uniforms(code.uniformLayout);
    const ok = POINTS.slice(0, 3).every(({ x, y }) => {
      const [re, im] = w(x, y);
      return near(
        list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], U) as V),
        mapColor(map, tOf(re, im)),
        TABLE
      );
    });
    t.ok(ok, `${map}: the module validates and gives the map of arg(w)`);
  }
  t.end();
});

test('1974: two leaves reading `value` still compute it once', t => {
  const { code } = compile(
    'sin(x) * cos(y)',
    "interpolateOklab(colormap((@value + 1) / 2, 'magma'), color('white'), abs(@value))"
  );
  const called = [
    `${FIELD_ENTRY}_color`,
    `${FIELD_ENTRY}_color_at`,
    `${FIELD_ENTRY}_color_0_at`,
    `${FIELD_ENTRY}_color_1_at`,
  ]
    .map(name => body(code.module, name))
    .join('\n');
  t.ok(
    called.includes(`${FIELD_ENTRY}_color_1_at(p, versiera_value_in)`),
    'the _at forms are called'
  );
  t.equal(count(called, `${FIELD_ENTRY}_value(`), 1, 'one call of versiera_field_value');
  const plain = compile('sin(x) * cos(y)', "colormap(x / 4, 'viridis')").code;
  t.equal(count(plain.module, `fn ${FIELD_ENTRY}_color_at(`), 0, 'a color of x has no _at form');
  t.deepEqual(plain.colors, [
    {
      property: 'color',
      entry: 'fn versiera_field_color(p: vec2<f32>) -> vec4<f32>',
      // Ticket 1316: it reads x, not through `value`.
      valueOnly: false,
    },
  ]);
  t.end();
});

test('1974: a color that is one color adds nothing to the field’s module', t => {
  for (const source of ['sin(x) * cos(y)', '(z^2 - 1) / (z^2 + 1)']) {
    const without = compile(source).code;
    for (const color of ["color('red')", 'oklch(0.7, 0.15, 360 * a)']) {
      const { code } = compile(source, color);
      t.equal(code.module, without.module, `${source}, ${color}: the module without it`);
      t.deepEqual(code.uniformLayout, without.uniformLayout, 'the same layout: no c_ field');
      t.equal(code.colors, undefined, 'no colors listed');
      t.equal(code.colorMaps, undefined, 'no table of the maps');
      t.equal(count(code.module, 'color_'), 0, 'no COLOR_WGSL');
    }
  }
  t.end();
});

/** The struct's values as `packUniforms` packs them, by field name (`f32` fields). */
function packed(compiled: CompiledPlan, code: WgslCode): Record<string, number> {
  const ev = createEvaluator(compiled, ctx);
  ev.run(ev.all(), { ranges: { 'axis:x': [-4, 4], 'axis:y': [-3, 3] } } as never);
  const f32 = new Float32Array(ev.packUniforms(code.stage));
  return Object.fromEntries(
    code.uniformLayout.fields.filter(f => f.type === 'f32').map(f => [f.name, f32[f.offset / 4]])
  );
}

/** `(z^2 - 1) / (z^2 + 1)` at (x, y), as [re, im]. */
const W = (x: number, y: number) => {
  const [zr, zi] = [x * x - y * y, 2 * x * y];
  const d = (zr + 1) ** 2 + zi * zi;
  return [((zr - 1) * (zr + 1) + zi * zi) / d, (zi * (zr + 1) - (zr - 1) * zi) / d];
};

test('2060: a range end written as a number is uniform data, not the module’s text', t => {
  const SOURCE = '(z^2 - 1) / (z^2 + 1)';
  const cases: {
    name: string;
    write: (k: number) => string;
    ks: readonly [number, number];
    map: string;
    t: (re: number, im: number, k: number) => number;
  }[] = [
    {
      name: 'normalize(abs(@value), 0, k)',
      write: k => `colormap(normalize(abs(@value), 0, ${k}), 'magma')`,
      ks: [4, 5],
      map: 'magma',
      t: (re, im, k) => Math.hypot(re, im) / k,
    },
    {
      name: '1 - normalize(abs(@value), 0, k)^0.5',
      write: k => `colormap(1 - normalize(abs(@value), 0, ${k})^0.5, 'viridis')`,
      ks: [4, 5],
      map: 'viridis',
      t: (re, im, k) => 1 - (Math.hypot(re, im) / k) ** 0.5,
    },
    {
      // m starts at 1 (FIT_START): the viewer has not fitted it here.
      name: 'centered(re(@value), k)',
      write: k => `colormap(centered(re(@value), ${k}), 'viridis')`,
      ks: [0.5, 1],
      map: 'viridis',
      t: (re, _im, k) => 0.5 + (re - k) / 2,
    },
    {
      name: 'normalize(re(@value), k, 2)',
      write: k => `colormap(normalize(re(@value), ${k}, 2), 'viridis')`,
      ks: [-2, -3],
      map: 'viridis',
      t: (re, _im, k) => (re - k) / (2 - k),
    },
  ];
  for (const c of cases) {
    const [a, b] = c.ks.map(k => compile(SOURCE, c.write(k)));
    t.equal(a.code.module, b.code.module, `${c.name}: the two modules are one string`);
    const ua = packed(a.compiled, a.code);
    const ub = packed(b.compiled, b.code);
    t.notDeepEqual(ua, ub, `${c.name}: the packed uniforms differ`);
    const wgsl = parse(a.code.module);
    const ok = c.ks.every((k, i) => {
      const U = i === 0 ? ua : ub;
      return POINTS.slice(0, 3).every(({ x, y }) => {
        const [re, im] = W(x, y);
        return near(
          list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], U) as V),
          mapColor(c.map as never, c.t(re, im, k)),
          TABLE
        );
      });
    });
    t.ok(ok, `${c.name}: the pixels are the map of the expression at each number`);
  }
  t.end();
});

test('2061: viridis, magma and sinebow on a field are one module; the uniforms say which', t => {
  for (const [source, t0] of [
    ['sin(x) * cos(y)', '(@value + 1) / 2'],
    ['(z^2 - 1) / (z^2 + 1)', 'arg(@value) / (2 * pi) + 0.5'],
  ] as const) {
    const maps = [
      ['interpolateViridis', 'viridis'],
      ['interpolateMagma', 'magma'],
      ['interpolateSinebow', 'sinebow'],
    ] as const;
    const built = maps.map(([, name]) => compile(source, `colormap(${t0}, '${name}')`));
    t.ok(
      built.every(b => b.code.module === built[0].code.module),
      `${source}: the three modules are the same string`
    );
    const us = built.map(b => packed(b.compiled, b.code));
    t.deepEqual(
      us.map(u => u.c_color_0),
      maps.map(([, name]) => COLOR_MAPS.findIndex(m => m.name === name)),
      `${source}: the packed uniforms differ: each map's row`
    );
    const wgsl = parse(built[0].code.module);
    const ok = maps.every(([, name], i) =>
      POINTS.slice(0, 3).every(({ x, y }) => {
        const out = list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], us[i]) as V);
        const value =
          source === 'sin(x) * cos(y)'
            ? (Math.sin(x) * Math.cos(y) + 1) / 2
            : Math.atan2(W(x, y)[1], W(x, y)[0]) / (2 * Math.PI) + 0.5;
        return near(out, mapColor(name, value), TABLE);
      })
    );
    t.ok(ok, `${source}: one module draws each map from its uniforms`);
  }
  t.end();
});

test('2061: a color that calls no map declares no table', t => {
  for (const color of ['rgb(x / 4, 0.5, 0)', 'oklch(0.7, 0.15, 90 * x)']) {
    const { code } = compile('sin(x) * cos(y)', color);
    t.ok(code.colors?.length === 1, `${color}: a per-pixel color`);
    t.equal(code.colorMaps, undefined, `${color}: no StageCode.colorMaps`);
    t.equal(count(code.module, 'texture_2d'), 0, `${color}: no texture declared`);
    t.equal(count(code.module, 'color_map_table'), 0, `${color}: no table read`);
  }
  t.end();
});

test('2061: a color with two maps reads one table with two constants', t => {
  const { compiled, code } = compile(
    'sin(x) * cos(y)',
    "interpolateOklab(colormap((@value + 1) / 2, 'viridis'), colormap((@value + 1) / 2, 'magma'), 0.5)"
  );
  t.equal(count(code.module, 'var versiera_color_maps: texture_2d<f32>;'), 1, 'one table');
  t.equal(count(code.module, 'fn color_map_table('), 1, 'one reader');
  const fn = body(code.module, `${FIELD_ENTRY}_color_at`);
  t.ok(fn.includes('color_map_table(U.c_color_0, '), 'viridis: c_color_0');
  t.ok(fn.includes('color_map_table(U.c_color_1, '), 'magma: c_color_1');
  const u = packed(compiled, code);
  t.deepEqual(
    [u.c_color_0, u.c_color_1, u.c_color_2],
    [0, 1, 0.5],
    'viridis’s row, magma’s, then the mix’s 0.5'
  );
  t.end();
});

test('2236: phasePaint(@value) is Arb’s paint at arg(w) in turns and 1 - 1/(1 + |w|^0.2)', t => {
  const { code } = compile('z^2 - 1', 'phasePaint(@value)');
  const wgsl = parse(code.module);
  const U = uniforms(code.uniformLayout);
  for (const { x, y } of POINTS.slice(0, 3)) {
    const [re, im] = [x * x - y * y - 1, 2 * x * y];
    const l = 1 - 1 / (1 + Math.hypot(re, im) ** 0.2);
    const want = [...phaseStyleRgb('paint', Math.atan2(im, re) / (2 * Math.PI), l), 1];
    const got = list(wgsl.call(`${FIELD_ENTRY}_color`, [{ x, y }], U) as V);
    t.ok(near(got, want, 1e-5), `at (${x}, ${y}): ${got.map(v => v.toFixed(4))}`);
  }
  const lit = compile('z^2 - 1', 'phaseIce(@value, 0.3)');
  t.ok(
    lit.code.module.includes('color_phaseStyle('),
    'phaseIce(@value, l) takes the lightness given'
  );
  t.end();
});
