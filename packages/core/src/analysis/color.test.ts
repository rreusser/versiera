/**
 * Ticket 1311, ADR D40 C1–C4, C6, C7, C10: a color is a value in the
 * analysis. The color functions are language functions; a color can be
 * named, passed and collected; a display property the viewer declares a
 * color is planned as a tree of color functions over real leaves.
 * Nothing here computes a color (ticket 1974).
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { createMath } from '../api/math.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { parseCssColor } from '../color/css.js';
import { colorLeaves, mapColorTree, type ColorTree } from '../color/tree.js';
import { analyze, analyzeAndPlan } from './analyze.js';
import { COLOR_FUNCTION_NAMES, COLOR_FUNCTIONS, colorLeafFunctions } from './color.js';
import { displayCellId } from './display.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { limitMessage, subjectOf } from './limits.js';
import type { ColorLeafPlan, DisplayValuePlan, Stage } from './plan.js';
import { stagesTriggeredBy } from './plan.js';
import type { SymbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };

// As a viewer that draws color expressions would declare them.
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth', 'color'],
  'implicit-curve': ['lineWidth', 'color'],
  'scalar-field': ['opacity', 'color', 'fill'],
  'complex-field': ['opacity', 'color'],
  'parametric-curve': ['lineWidth', 'color'],
};
const COLORS = ['color', 'fill'];

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE, colors: COLORS }
      : { id, perSample: PER_SAMPLE, colors: COLORS, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  // `themeColor(n)`'s cycle (D63 S4), as the viewer passes its style's.
  themeColors: ['#1f77b4', '#ff7f0e'],
});

const compile = (cells: Cells) => compileProgram(input(cells), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

type ColorPlan = Extract<DisplayValuePlan, { kind: 'color' }>;
function colorOf(plan: CompiledPlan['plan'], cellId: string, property = 'color'): ColorPlan {
  const v = plan.display[cellId]?.[property];
  if (v?.kind !== 'color') throw new Error(`no color for ${cellId}.${property}`);
  return v;
}

function fieldOf(compiled: CompiledPlan) {
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = compiled.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return { stage, module: code.module };
}

/** One example call per color function. */
function example(name: string): string {
  const fn = COLOR_FUNCTIONS[name as keyof typeof COLOR_FUNCTIONS];
  if (name === 'color') return "color('tomato')";
  if (name === 'colormap') return "colormap(0.1, 'magma')";
  if (name === 'gradient')
    return "gradient('oklab', 0.2, color('red'), color('blue'), color('white'))";
  const args = fn.args.map((a, k) => (a === 'color' ? "color('red')" : String(0.1 * (k + 1))));
  return `${name}(${args.join(', ')})`;
}

test('1311, D64 M1: colormap names every map, and every color function elaborates', t => {
  t.equal(
    COLOR_FUNCTION_NAMES.length,
    5 + 1 + 5 + 8,
    'sources, colormap, phase styles, operations'
  );
  for (const name of COLOR_FUNCTION_NAMES) {
    const written = example(name);
    const r = compile({ c: written, d: { source: 'y = x', display: { color: written } } });
    t.deepEqual(problems(r.diagnostics), [], `${written}: in a cell and in a color property`);
    t.equal(r.value.plan.display.d?.color?.kind, 'color', `${written}: planned as a color`);
  }
  t.end();
});

test('1311: a named color and a color scale of your own, along a curve', t => {
  const r = compile({
    warm: "warm := color('#f80')",
    shade: "shade(t) := interpolateOklab(warm, color('navy'), t)",
    c: { source: 'y = sin(x)', display: { color: 'shade(x / 6)' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const plan = r.value.plan;
  const color = colorOf(plan, 'c');
  t.equal(color.rate, 'sample', 'it varies along the curve');
  const tree = color.tree;
  t.equal(tree.op, 'interpolateOklab', 'interpolateOklab(css, css, sample)');
  if (tree.op !== 'interpolateOklab') return t.end();
  t.deepEqual(tree.a, { op: 'css', rgba: [1, 0x88 / 255, 0, 1], text: '#f80' }, 'warm');
  t.deepEqual(tree.b, { op: 'css', rgba: [0, 0, 128 / 255, 1], text: 'navy' }, 'navy');
  t.deepEqual(tree.t, { kind: 'sample', attribute: 'color_0' }, 'the weight is per sample');
  const stage = plan.stages.find(s => s.id === color.stage);
  t.equal(stage?.kind, 'cpu-sample-curve', "the curve's stage");
  const attr = stage?.kind === 'cpu-sample-curve' ? stage.attributes : undefined;
  t.equal(attr?.length, 1, 'one attribute');
  t.equal(attr?.[0].property, 'color_0', 'named color_0');
  t.equal(
    plan.nodes[attr![0].expr]?.text,
    '0.16666666666666666 * x',
    'whose expression is x / 6, simplified'
  );
  t.end();
});

test('1311: each leaf carries a type, a rate and a capability', t => {
  const r = analyze(
    input({
      a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
      c: { source: 'y = x', display: { color: 'rgb(a, x / 4, 0)' } },
    }),
    ctx
  );
  const stmt = r.value.cells.get(displayCellId('c', 'color'));
  t.equal(stmt?.form, 'color', 'the display cell is a color statement');
  if (stmt?.form !== 'color') return t.end();
  const leaves = colorLeaves(stmt.tree);
  t.deepEqual(
    leaves.map(l => [l.ann.type, l.ann.rate.kind, l.ann.capability.targets.includes('js')]),
    [
      ['real', 'uniform', true],
      ['real', 'sample', true],
      ['real', 'constant', true],
    ],
    'real leaves, uniform, per sample and constant'
  );
  t.deepEqual(colorLeafFunctions(stmt.tree), ['rgb', 'rgb', 'rgb'], 'each an argument of rgb');
  t.end();
});

test('1311: a slider-driven hue is uniform; a CSS color is constant', t => {
  const r = compile({
    a: { source: 'a := 0.3', slider: { min: 0, max: 1 } },
    c: { source: 'y = x', display: { color: 'hsl(360 * a, 1, 0.5)' } },
    d: { source: 'y = 2 * x', display: { color: "color('red')" } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const hue = colorOf(r.value.plan, 'c');
  t.equal(hue.rate, 'uniform', 'rate uniform');
  if (hue.tree.op !== 'hsl') return t.end();
  const [h, s, l] = hue.tree.channels;
  t.equal(h.kind, 'slot', 'the hue is a slot');
  t.deepEqual(h.kind === 'slot' ? h.reads : undefined, ['def:a'], 'that reads a');
  t.deepEqual(
    [s, l],
    [
      { kind: 'constant', value: 1 },
      { kind: 'constant', value: 0.5 },
    ]
  );
  const red = colorOf(r.value.plan, 'd');
  t.equal(red.rate, 'constant', 'rate constant');
  t.deepEqual(red.tree, { op: 'css', rgba: [1, 0, 0, 1], text: 'red' }, 'one css node');
  t.end();
});

test('1311: on a scalar and a complex field the per-pixel leaf is a function of the module', t => {
  for (const source of ['sin(x) * cos(y)', 'z^2 + 1']) {
    const r = compile({ f: { source, display: { color: "colormap(x / 4, 'viridis')" } } });
    t.deepEqual(problems(r.diagnostics), [], `${source}: plans`);
    const { module } = fieldOf(r.value);
    t.ok(
      module.includes('fn versiera_field_color_0(p: vec2<f32>) -> f32'),
      `${source}: versiera_field_color_0`
    );
    t.deepEqual(colorOf(r.value.plan, 'f').tree, {
      op: 'map',
      map: 'viridis',
      t: { kind: 'sample', attribute: 'color_0' },
    });
  }
  t.end();
});

test("1311: on a field, a per-pixel color's uniform leaves are the field stage's", t => {
  const r = compile({
    a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
    f: { source: 'sin(x) * cos(y)', display: { color: 'rgb(a, x / 4, 0)' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const { stage } = fieldOf(r.value);
  const color = colorOf(r.value.plan, 'f');
  if (color.tree.op !== 'rgb') return t.end();
  const a = color.tree.channels[0] as Extract<ColorLeafPlan, { kind: 'slot' }>;
  t.equal(a.kind, 'slot', "a's leaf is a slot");
  t.ok(stage.uniforms.includes(a.slot), "the field stage's uniforms hold a's slot");
  t.deepEqual(
    stagesTriggeredBy(r.value.plan, { kind: 'uniform', symbol: 'def:a' as SymbolId }),
    [stage.id],
    "a triggers the field's stage"
  );
  t.deepEqual(color.tree.channels[1], { kind: 'sample', attribute: 'color_1' }, 'leaf 1 per pixel');
  t.deepEqual(color.tree.channels[2], { kind: 'constant', value: 0 }, 'leaf 2 constant');
  // A color that never varies adds nothing to any stage.
  const u = compile({
    a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
    f: { source: 'sin(x) * cos(y)', display: { color: 'rgb(a, 0.5, 0)' } },
  });
  t.deepEqual(fieldOf(u.value).stage.uniforms, [], 'a uniform color adds no uniform to the field');
  t.equal(colorOf(u.value.plan, 'f').rate, 'uniform');
  t.end();
});

test("1311: with `value`, a complex field's wheel evaluates the cell's expression once", t => {
  const r = compile({
    w: {
      source: '(z^2 - 1) / (z^2 + 1)',
      display: { color: "colormap(fract(arg(@value) / (2 * pi)), 'wheel')" },
    },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const { module } = fieldOf(r.value);
  t.equal(module.split('cdiv(').length - 1, 2, 'one division: its definition and one call');
  t.ok(module.includes('versiera_field_value(p)'), 'the color reads the field value function');
  t.end();
});

test('1311: a lifted cell gives each member its color', t => {
  const r = compile({
    a: 'a := [1, 2, 3]',
    c: { source: 'y = a * x', display: { color: "colormap(a / 3, 'viridis')" } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const color = colorOf(r.value.plan, 'c');
  const stage = r.value.plan.stages.find(s => s.id === color.stage);
  t.ok(stage?.kind === 'cpu-sample-curve' && stage.family, 'drawn once per member');
  const attr = stage?.kind === 'cpu-sample-curve' ? stage.attributes?.[0] : undefined;
  t.equal(attr?.property, 'color_0', "the map's t is an attribute of the family's stage");
  t.ok(
    r.value.plan.nodes[attr!.expr].rate.kind !== 'constant',
    'which reads the member the curve is drawn for'
  );
  t.end();
});

test('1311: a list of colors', t => {
  const r = compile({
    palette: "palette := [color('tomato'), color('teal')]",
    c: { source: 'y = x', display: { color: 'palette[1]' } },
  });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  t.equal(
    r.value.plan.cells.palette.drawing.drawable.reason,
    'defines palette, a list of 2 colors; definitions are not drawn',
    'describe says a list of 2 colors'
  );
  t.deepEqual(
    colorOf(r.value.plan, 'c').tree,
    { op: 'css', rgba: [0, 128 / 255, 128 / 255, 1], text: 'teal' },
    'palette[1] is teal'
  );
  const k = compile({
    palette: "palette := [color('tomato'), color('teal')]",
    k: { source: 'k := 0', slider: { min: 0, max: 1, step: 1 } },
    c: { source: 'y = x', display: { color: 'palette[k]' } },
  });
  t.deepEqual(problems(k.diagnostics), [], 'palette[k] follows a slider k (ticket 2539)');
  const tree = colorOf(k.value.plan, 'c').tree;
  t.equal(tree.op, 'rgb', 'each channel picked');
  t.end();
});

test('1311: a color as a value draws nothing and says what it is', t => {
  const r = compile({ n: "c := color('red')", b: "color('red')" });
  t.deepEqual(problems(r.diagnostics), [], 'no diagnostic');
  t.equal(r.value.plan.cells.n.drawing.drawable.kind, 'none', 'the definition draws nothing');
  t.equal(
    r.value.plan.cells.n.drawing.drawable.reason,
    'defines c, a color; definitions are not drawn'
  );
  t.equal(r.value.plan.cells.b.drawing.drawable.kind, 'none', 'the bare color draws nothing');
  t.equal(
    r.value.plan.cells.b.drawing.drawable.reason,
    'a color; it is a value to read, and draws nothing'
  );
  // A named color that reads the axes is a definition, read in a color property.
  const named = compile({
    n: "c := colormap(x, 'viridis')",
    k: { source: 'y = x', display: { color: 'c' } },
  });
  t.deepEqual(problems(named.diagnostics), [], "c := colormap(x, 'viridis'): no diagnostic");
  t.equal(colorOf(named.value.plan, 'k').rate, 'sample', 'and it colors a curve');
  t.end();
});

/** The one problem of `cells`, as [phase, message, range, code, path]. */
function only(cells: Cells) {
  const d = problems(compile(cells).diagnostics);
  return d.length === 1
    ? [d[0].phase, d[0].message, d[0].range, d[0].code, d[0].path]
    : d.map(x => x.message);
}

/** The same, with the code in place of the words: [phase, code, range, path]. */
function codeOf(cells: Cells) {
  const found = problems(compile(cells).diagnostics);
  return found.length === 1
    ? [found[0].phase, found[0].code, found[0].range, found[0].path]
    : found.map(d => d.code);
}

test('1311: the eleven messages', t => {
  t.deepEqual(
    codeOf({ c: "color('red') + 1" }),
    ['type', 'number-needed', [0, 12], undefined],
    '1: a color plus a number'
  );
  t.deepEqual(
    codeOf({ c: "sin(color('red'))" }),
    ['type', 'number-needed', [4, 16], undefined],
    '1: a color as an argument of sin'
  );
  t.deepEqual(
    codeOf({ c: "interpolateOklab((1, 2), color('red'), x)" }),
    ['type', 'color-argument', [0, 41], undefined],
    '2'
  );
  t.deepEqual(
    codeOf({ c: "colormap(color('red'), 'viridis')" }),
    ['type', 'color-argument', [0, 33], undefined],
    '3'
  );
  t.deepEqual(codeOf({ c: 'rgb(1, 0)' }), ['type', 'wrong-argument-count', [0, 9], undefined], '4');
  t.deepEqual(codeOf({ c: 'color(1)' }), ['type', 'color-argument', [0, 8], undefined], '5');
  t.deepEqual(
    codeOf({ c: "color('#ff00zz')" }),
    ['type', 'color-argument', [6, 15], undefined],
    "6: the parser's message, at the string"
  );
  t.deepEqual(
    only({ h: 'h := 30', c: "color('hwb(${h} 10% 10%)')" }),
    [
      'type',
      limitMessage('color-string-placeholder', 'a placeholder in `hwb()`'),
      [6, 25],
      'not-supported',
      undefined,
    ],
    '7: a placeholder in a color string with no channel function (ticket 1985)'
  );
  t.deepEqual(
    codeOf({ c: { source: 'y = x', display: { color: 'x + i' } } }),
    ['type', 'display-value', [0, 5], ['cells', 'c', 'display', 'color']],
    '8'
  );
  t.deepEqual(
    codeOf({ c: { source: 'y = x', display: { lineWidth: "colormap(x, 'viridis')" } } }),
    ['type', 'display-value', [0, 22], ['cells', 'c', 'display', 'lineWidth']],
    '9'
  );
  t.deepEqual(
    codeOf({ c: { source: 'y = x', display: { omit: "colormap(x, 'viridis')" } } }),
    ['type', 'display-value', [0, 22], ['cells', 'c', 'display', 'omit']],
    "9, in omit's wording"
  );
  t.deepEqual(
    codeOf({ c: { source: 'z^2', display: { color: "colormap(z, 'viridis')" } } }),
    ['resolve', 'color-argument', [9, 10], ['cells', 'c', 'display', 'color']],
    '10'
  );
  t.deepEqual(
    codeOf({ c: { source: 'z^2', display: { color: "colormap(@value, 'viridis')" } } }),
    ['resolve', 'color-argument', [9, 15], ['cells', 'c', 'display', 'color']],
    '10, reading value'
  );
  t.deepEqual(
    only({ c: "colormap(x, 'viridis')" }),
    ['type', limitMessage('color-picture', 'it reads `x`'), [0, 22], 'not-supported', undefined],
    '11: a color that reads the axes, as a cell'
  );
  t.end();
});

test('1311: a varying color on a drawing that takes one is not applied', t => {
  const r = compile({ c: { source: 'y = x', display: { fill: "colormap(x, 'viridis')" } } });
  const d = problems(r.diagnostics);
  t.equal(d.length, 1, 'one diagnostic');
  t.equal(d[0]?.severity, 'warning', 'a warning');
  t.equal(d[0]?.code, 'display-not-per-sample', 'display-not-per-sample');
  t.equal(r.value.plan.display.c?.fill, undefined, 'no plan entry for fill');
  t.end();
});

test('2065: a varying color on a paint no drawing varies is the same limit (D40 ruling 4)', t => {
  const r = compile({
    c: {
      source: '{ (k, 0) : k in 0..3 }',
      display: { fill: "colormap(k / 3, 'viridis')" },
      perSample: {},
    },
  });
  const d = problems(r.diagnostics);
  t.equal(d.length, 1, 'one diagnostic');
  t.equal(d[0]?.severity, 'warning', 'a warning, not an error');
  t.equal(d[0]?.code, 'display-not-per-sample', 'display-not-per-sample');
  t.equal(r.value.plan.display.c?.fill, undefined, 'no plan entry for fill');
  t.end();
});

test('1311: a leaf computed in ℝ, undefined where it is not real', t => {
  const r = compile({ c: { source: 'y = x', display: { color: "colormap(sqrt(x), 'viridis')" } } });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  const color = colorOf(r.value.plan, 'c');
  const code = r.value.code[color.stage!];
  const source = code?.kind === 'js' ? code.attributes?.[0].source : undefined;
  t.ok(source?.includes('sqrt(t)'), 'the attribute computes sqrt');
  t.notOk(/csqrt|\.re\b|\.im\b|complex/.test(source ?? ''), 'in ℝ: no complex arithmetic');
  const infos = r.diagnostics.filter(
    d => d.severity === 'info' && d.path?.join('.') === 'cells.c.display.color'
  );
  t.equal(infos.length, 1, 'one info');
  t.ok(infos[0]?.message.endsWith('there it takes the inherited color'), infos[0]?.message);
  t.end();
});

/** The `info` messages on a cell's `color` (D38 §6, D40 C7). */
const colorInfos = (display: string, source = 'y = sin(x)') =>
  compile({ c: { source, display: { color: display } } })
    .diagnostics.filter(d => d.severity === 'info' && d.path?.join('.') === 'cells.c.display.color')
    .map(d => d.message);

test('2043: a partial leaf under `fallback(c, d)` takes `d` there (D40 C4, C7)', t => {
  t.deepEqual(
    colorInfos("fallback(colormap(sqrt(x), 'viridis'), color('#999999'))"),
    [
      "`sqrt(x)` is not real where its argument is outside [0, ∞); there it takes `color('#999999')`",
    ],
    'the info names the fallback color'
  );
  t.deepEqual(
    colorInfos("fallback(color('#999999'), colormap(sqrt(x), 'viridis'))"),
    [
      '`sqrt(x)` is not real where its argument is outside [0, ∞); there it takes the inherited color',
    ],
    "a leaf in `d` falls through to the cascade's next color"
  );
  t.deepEqual(
    colorInfos(
      "fallback(fallback(colormap(sqrt(x), 'viridis'), colormap(log(x + 1), 'viridis')), color('red'))"
    ),
    [
      '`sqrt(x)` is not real where its argument is outside [0, ∞); there it takes ' +
        "`colormap(log(x + 1), 'viridis')`; " +
        "`log(x + 1)` is not real where its argument is outside [0, ∞); there it takes `color('red')`",
    ],
    'nested: each leaf names the color drawn where it is undefined'
  );
  t.deepEqual(
    colorInfos("interpolateOklab(colormap(sqrt(x), 'viridis'), color('red'), 0.5)"),
    [
      '`sqrt(x)` is not real where its argument is outside [0, ∞); there it takes the inherited color',
    ],
    'outside a fallback, as before'
  );
  t.end();
});

test('1311: the names share the namespace', t => {
  const r = compile({ r: 'rgb := 3', c: 'rgb + 1' });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'warning').map(d => d.code),
    ['name-replaced'],
    'a definition shadows a color function, with the warning a library name gets'
  );
  const folded = analyze(input({ r: 'rgb := 3', c: 'rgb + 1' }), ctx).value.cells.get('c');
  const range = folded?.form === 'expression' ? folded.body.ann.constraint?.real : undefined;
  t.ok(range?.min?.value === 4 && range?.max?.value === 4, 'rgb + 1 is 4');
  const magma: MultiTargetLibrary = {
    name: 'magma-lib',
    priority: 10,
    operations: [
      {
        name: 'colormap',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: () => 0 } },
          },
        ],
      },
    ],
  };
  t.throws(
    () => composeRegistry([magma]),
    /"colormap" is a color function, registered by library "magma-lib"/,
    'a library may not take colormap'
  );
  t.end();
});

const VIEW = {
  ranges: {
    ['axis:x' as SymbolId]: [-3, 3] as [number, number],
    ['axis:y' as SymbolId]: [-3, 3] as [number, number],
  },
  samples: 9,
};

test("1311: evaluator.display has no key for a color; the facade says it's a color", t => {
  const r = compile({
    a: { source: 'a := 0.5', slider: { min: 0, max: 1 } },
    c: { source: 'y = x', display: { color: 'hsl(360 * a, 1, 0.5)', lineWidth: '2 * a' } },
  });
  const evaluator = createEvaluator(r.value, ctx);
  evaluator.run(evaluator.all(), VIEW);
  t.deepEqual(Object.keys(evaluator.display('c')), ['lineWidth'], 'only the number property');
  const math = createMath();
  for (const source of ["color('red')", "colormap(0.5, 'viridis')"]) {
    t.throws(
      () => math.evaluate(source),
      (e: unknown) =>
        e instanceof Error &&
        e.message.startsWith(`${subjectOf('compile-value')} is not supported yet`),
      `evaluate(${source}): compile-value`
    );
  }
  t.end();
});

test('1311: the tree helpers', t => {
  const tree: ColorTree<string> = {
    op: 'interpolateOklab',
    a: { op: 'map', map: 'viridis', t: 'p' },
    b: { op: 'rgb', channels: ['r', 'g', 'b'], alpha: 'al' },
    t: 'w',
  };
  t.deepEqual(colorLeaves(tree), ['p', 'r', 'g', 'b', 'al', 'w'], 'depth first, left to right');
  t.deepEqual(
    colorLeaves(mapColorTree(tree, (l, k) => `${l}${k}`)),
    ['p0', 'r1', 'g2', 'b3', 'al4', 'w5'],
    'mapColorTree passes the place'
  );
  t.deepEqual(
    colorLeafFunctions(tree),
    ['colormap', 'rgb', 'rgb', 'rgb', 'rgb', 'interpolateOklab'],
    'the function each leaf is an argument of'
  );
  // Nothing about the plans of today changes: a number property is as before.
  const r = analyzeAndPlan(input({ c: { source: 'y = x', display: { lineWidth: '2' } } }), ctx);
  t.deepEqual(r.value.plan.display.c, { lineWidth: { kind: 'constant', value: 2 } });
  t.end();
});

test('1985: a placeholder that is a whole channel plans as the channel function', t => {
  const plans = (color: string, extra: Cells = {}) => {
    const r = compile({
      h: { source: 'h := 30', slider: { min: -360, max: 360 } },
      ...extra,
      c: { source: 'y = x', display: { color } },
    });
    t.deepEqual(problems(r.diagnostics), [], `${color}: plans`);
    return { plan: colorOf(r.value.plan, 'c'), compiled: r.value };
  };
  const written = plans("color('hsl(${h} 50% 50%)')");
  const channel = plans('hsl(h, 0.5, 0.5)');
  t.deepEqual(written.plan, channel.plan, 'the tree of hsl(h, 0.5, 0.5)');

  // Each converted channel, against the CSS string the text spells.
  const cases: [string, string, (h: number) => string][] = [
    ["color('hsl(${h} 50% 50%)')", 'hsl', h => `hsl(${h} 50% 50%)`],
    ["color('hsl(${h}deg, 80%, 40%)')", 'hsl', h => `hsl(${h}deg, 80%, 40%)`],
    ["color('hsl(0.1turn ${h / 4}% 50%)')", 'hsl', h => `hsl(0.1turn ${h / 4}% 50%)`],
    [
      "color('rgb(${h} 128 ${2 * h} / ${h / 60})')",
      'rgb',
      h => `rgb(${h} 128 ${2 * h} / ${h / 60})`,
    ],
    ["color('rgb(${h * 10} 0 0)')", 'rgb', h => `rgb(${h * 10} 0 0)`],
    ["color('rgba(${h}%, 0, 0, 50%)')", 'rgb', h => `rgba(${h}%, 0, 0, 50%)`],
    ["color('oklch(${h / 60} 0.1 ${h})')", 'oklch', h => `oklch(${h / 60} 0.1 ${h})`],
    [
      "color('oklch(${h}% ${h / 100} 120 / ${h}%)')",
      'oklch',
      h => `oklch(${h}% ${h / 100} 120 / ${h}%)`,
    ],
    ["color('color(srgb ${h / 60} 0.25 1)')", 'rgb', h => `color(srgb ${h / 60} 0.25 1)`],
    // CSS clamps rgb() to 0–255 when it reads it, before any mix.
    [
      "interpolateSRGB(color('rgb(${h * 10} 0 0)'), color('black'), 0.5)",
      'interpolateSRGB',
      h => `rgb(${Math.min(255, Math.max(0, h * 10)) / 2} 0 0)`,
    ],
  ];
  for (const [color, op, css] of cases) {
    const { plan, compiled } = plans(color);
    t.equal(plan.tree.op, op, `${color}: ${op}`);
    const evaluator = createEvaluator(compiled, ctx);
    for (const h of [30, -20, 90]) {
      evaluator.setUniform('def:h' as SymbolId, h);
      evaluator.run(evaluator.all(), VIEW);
      const got = evaluator.color('c', 'color');
      const want = parseCssColor(css(h));
      if (!want.ok || !got) {
        t.fail(`${css(h)}: ${want.ok ? 'no color' : want.message}`);
        continue;
      }
      const clamp = (c: readonly number[]) =>
        c.map(x => Math.round(Math.min(1, Math.max(0, x)) * 1e6));
      t.deepEqual(clamp(got), clamp(want.rgba), `${color} at h = ${h} is ${css(h)}`);
    }
  }
  t.end();
});

test('1985: what is still the limit, and what has no meaning', t => {
  const only = (color: string) => {
    const r = compile({
      h: { source: 'h := 30', slider: { min: 0, max: 360 } },
      c: { source: 'y = x', display: { color } },
    });
    const p = problems(r.diagnostics);
    return p.length === 1 ? [p[0].code, p[0].message] : p.map(d => d.message);
  };
  const limit = (detail: string) => [
    'not-supported',
    limitMessage('color-string-placeholder', detail),
  ];
  t.deepEqual(only("color('hwb(${h} 10% 10%)')"), limit('a placeholder in `hwb()`'));
  t.deepEqual(only("color('lab(${h} 20 30)')"), limit('a placeholder in `lab()`'));
  t.deepEqual(
    only("color('color(display-p3 ${h} 0 0)')"),
    limit('a placeholder in `color(display-p3 …)`')
  );
  t.deepEqual(only("color('#ff${h}')"), limit('a placeholder in a hex color'));
  t.deepEqual(only("color('${h}')"), limit('a placeholder in a color name'));
  t.deepEqual(
    only("color('rgb(${h}0 0 0)')"),
    limit('a placeholder that is part of a channel, such as `${a}0`')
  );
  t.deepEqual(
    only("color('rgb(0 0 0 / 0.${h})')"),
    limit('a placeholder that is part of the alpha')
  );
  t.deepEqual(only("color('color(${h} 1 0 0)')"), limit('a placeholder for the color space'));
  // No meaning at any value: the parser's message, a type error.
  t.deepEqual(only("color('hsl(${h} 50%)')"), [
    'color-argument',
    '`hsl(${…} 50%)` has 2 channels; `hsl()` takes 3, and an optional alpha',
  ]);
  t.deepEqual(only("color('hsl(${h}% 50% 50%)')"), [
    'color-argument',
    '`${…}%` in `hsl(${…}% 50% 50%)` is a hue, which is an angle; write degrees, such as `120` or `120deg`',
  ]);
  t.deepEqual(only("color('hsl(${h}, ${h}, 50%)')"), [
    'color-argument',
    '`hsl(${…}, ${…}, 50%)` gives saturation and lightness as numbers; they are percentages: `hsl(${…}, ${…}%, 50%)`',
  ]);
  t.deepEqual(only("color('hls(${h} 50% 50%)')"), [
    'color-argument',
    '`hls()` is not a CSS color function; did you mean `hsl()`?',
  ]);
  t.end();
});

test('2475: a string where a color is required is that CSS color', t => {
  const plain = compile({
    f: {
      source: 'sin(x) * cos(y)',
      display: { color: "interpolateOklab(color('black'), color('#ff8800'), x / 4)" },
    },
  });
  const coerced = compile({
    f: {
      source: 'sin(x) * cos(y)',
      display: { color: "interpolateOklab('black', '#ff8800', x / 4)" },
    },
  });
  t.deepEqual(problems(coerced.diagnostics), [], 'plans');
  t.deepEqual(
    colorOf(coerced.value.plan, 'f').tree,
    colorOf(plain.value.plan, 'f').tree,
    "interpolateOklab('black', '#ff8800', t) is interpolateOklab(color('black'), color('#ff8800'), t)"
  );
  t.equal(fieldOf(coerced.value).module, fieldOf(plain.value).module, 'the same WGSL');
  // Every color argument of every color function.
  for (const name of COLOR_FUNCTION_NAMES) {
    const fn = COLOR_FUNCTIONS[name];
    if (!fn.args.includes('color')) continue;
    const written =
      name === 'gradient'
        ? "gradient('oklab', 0.2, 'red', 'blue', 'white')"
        : `${name}(${fn.args.map((a, k) => (a === 'color' ? "'red'" : String(0.1 * (k + 1)))).join(', ')})`;
    const r = compile({ d: { source: 'y = x', display: { color: written } } });
    t.deepEqual(problems(r.diagnostics), [], `${written}: plans`);
  }
  // A named string, and a string with a hole (ticket 1985's template).
  const named = compile({
    w: "w := 'white'",
    a: { source: 'a := 120', slider: { min: 0, max: 360 } },
    d: { source: 'y = x', display: { color: "lighten('hsl(${a} 50% 50%)', 0.1)" } },
    e: { source: 'y = 2 * x', display: { color: "interpolateOklab(w, 'navy', 0.5)" } },
  });
  t.deepEqual(problems(named.diagnostics), [], 'a named string and a template plan');
  t.equal(colorOf(named.value.plan, 'd').tree.op, 'lighten', 'lighten of hsl(a, 0.5, 0.5)');
  // A string that names no color: the parser's type error at the string.
  t.deepEqual(only({ c: "interpolateOklab('blak', 'white', 0.5)" }), [
    'type',
    '`blak` is not a CSS color name; did you mean `black`?',
    [17, 23],
    'color-argument',
    undefined,
  ]);
  // A string is still not a number.
  t.equal(
    only({ c: "colormap('red', 'viridis')" })[0],
    'type',
    'a map of a string is a type error'
  );
  t.end();
});

test('2475: a string as a whole color property is that color', t => {
  const r = compile({ d: { source: 'y = x', display: { color: "'navy'" } } });
  t.deepEqual(problems(r.diagnostics), [], 'plans');
  t.deepEqual(colorOf(r.value.plan, 'd').tree, {
    op: 'css',
    rgba: [0, 0, 128 / 255, 1],
    text: 'navy',
  });
  t.deepEqual(
    only({ d: { source: 'y = x', display: { lineWidth: "'red'" } } })[1],
    "`lineWidth` takes a number, and `'red'` is a color",
    'a number property says it is a color'
  );
  t.end();
});

test('2476: a real number where a color is required is a gray', t => {
  const plain = compile({
    f: {
      source: 'sin(x) * cos(y)',
      display: { color: "colormap(normalize(@value), 'gray')" },
    },
  });
  const cast = compile({
    f: { source: 'sin(x) * cos(y)', display: { color: 'normalize(@value)' } },
  });
  t.deepEqual(problems(cast.diagnostics), [], 'a field colored by normalize(value) plans');
  t.deepEqual(
    colorOf(cast.value.plan, 'f').tree,
    colorOf(plain.value.plan, 'f').tree,
    "normalize(value) is colormap(normalize(value), 'gray')"
  );
  t.equal(fieldOf(cast.value).module, fieldOf(plain.value).module, 'the same WGSL');
  // Along a curve, per sample; and as a color function's argument.
  const curve = compile({
    d: { source: 'y = x', display: { color: 'x / 4' } },
    e: { source: 'y = 2 * x', display: { color: "interpolateOklab(0.2, 'tomato', 0.5)" } },
  });
  t.deepEqual(problems(curve.diagnostics), [], 'plans');
  t.equal(colorOf(curve.value.plan, 'd').rate, 'sample', 'x / 4 varies along the curve');
  const e = colorOf(curve.value.plan, 'e').tree;
  t.ok(e.op === 'interpolateOklab' && e.a.op === 'map' && e.a.map === 'gray', 'the 0.2 is a gray');
  // Only a real number: a complex one and a condition are still errors.
  t.equal(
    only({ f: { source: 'z^2', display: { color: '@value' } } })[1],
    '`color` takes a color, or a real number for a gray, and `@value` is complex; try `phaseChrome(@value)` or `colormap(normalize(abs(@value)))`'
  );
  t.equal(
    only({ d: { source: 'y = x', display: { color: 'x > 0' } } })[1],
    '`color` takes a color, and `x > 0` is a condition'
  );
  // Never in arithmetic: a color is still not a number.
  t.equal(only({ c: "color('red') + 1" })[0], 'type', "color('red') + 1 is a type error");
  t.end();
});
