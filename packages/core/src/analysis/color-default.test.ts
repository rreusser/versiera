/**
 * A drawing's default color is a color expression math plans (D40 C12,
 * ticket 2062): `CellInput.colorDefaults`, the second run of `analyze`
 * (`applyColorDefaults`), and what a default does not inherit from being
 * text: the user's names, ranges into its text, and being told apart.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { analysisRuns, analyzeAndPlan, applyColorDefaults, analyze } from './analyze.js';
import { displayCellId } from './display.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import type { DisplayValuePlan, Plan } from './plan.js';

const ctx = { registry: composeRegistry([]) };

const WHEEL = "colormap(fract(arg(@value) / (2 * pi)), 'wheel')";
const VIRIDIS = "colormap(normalize(@value), 'viridis')";
const DEFAULTS: CellInput['colorDefaults'] = {
  'complex-field': { color: WHEEL },
  'scalar-field': { color: VIRIDIS },
};
// As plot declares them for a field (`perSampleFor`), less `color`.
const PER_SAMPLE = { 'scalar-field': ['opacity'], 'complex-field': ['opacity'] };

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, defaults = true): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) => ({
    id,
    perSample: PER_SAMPLE,
    ...(defaults ? { colorDefaults: DEFAULTS } : {}),
    ...(typeof c === 'string' ? { source: c } : c),
  })),
  axes: ['x', 'y'],
  complex: 'z',
});

const plan = (cells: Cells, defaults = true) => analyzeAndPlan(input(cells, defaults), ctx);

const problems = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity !== 'info');

type ColorPlan = Extract<DisplayValuePlan, { kind: 'color' }>;
function colorOf(p: Plan, cellId: string): ColorPlan | undefined {
  const v = p.display[cellId]?.color;
  return v?.kind === 'color' ? v : undefined;
}

test('2062: a complex field with no `color` plans the wheel, at sample rate, as a default', t => {
  const r = plan({ w: '(z^2 - 1) / (z^2 + 1)' });
  t.deepEqual(problems(r.diagnostics), [], 'no problem');
  const color = colorOf(r.value.plan, 'w');
  t.equal(color?.rate, 'sample', 'per sample');
  t.equal(color?.default, true, 'marked default');
  t.deepEqual(
    color?.tree,
    { op: 'map', map: 'wheel', t: { kind: 'sample', attribute: 'color_0' } },
    "the wheel's tree"
  );
  t.notOk('defaulted' in r.value.plan.cells.w.drawing, 'the drawing does not carry it');
  t.end();
});

test('2062: a written `color` is not a default, and a curve takes no field default', t => {
  const written = plan({
    w: {
      source: 'z^2',
      display: { color: WHEEL },
      colors: ['color'],
      perSample: { 'complex-field': ['opacity', 'color'] },
    },
  });
  const color = colorOf(written.value.plan, 'w');
  t.equal(color?.rate, 'sample', 'the written color plans');
  t.notOk(color && 'default' in color, 'with no `default`');
  const curve = plan({ c: 'y = sin(x)' });
  t.deepEqual(curve.value.plan.display, {}, 'a curve has no planned color');
  t.end();
});

test('2062: the plan of a default equals the plan of the default written out', t => {
  for (const [source, text] of [
    ['(z^2 - 1) / (z^2 + 1)', WHEEL],
    ['sin(x) * cos(y)', VIRIDIS],
  ] as const) {
    const byDefault = plan({ f: source }).value.plan;
    const kind = source.includes('z') ? 'complex-field' : 'scalar-field';
    const written = plan(
      {
        f: {
          source,
          display: { color: text },
          colors: ['color'],
          perSample: { ...PER_SAMPLE, [kind]: ['opacity', 'color'] },
        },
      },
      false
    ).value.plan;
    const { default: mark, ...rest } = colorOf(byDefault, 'f') ?? ({} as ColorPlan);
    t.equal(mark, true, `${source}: the default is marked`);
    t.deepEqual(
      { ...byDefault, display: { f: { color: rest } } },
      written,
      `${source}: the same plan apart from \`default\``
    );
  }
  t.end();
});

test('2062: a heatmap default plans one fit, of the field value', t => {
  const r = plan({ f: 'sin(x) * cos(y)' });
  t.deepEqual(problems(r.diagnostics), [], 'no problem');
  const fits = r.value.plan.fits?.f ?? [];
  t.equal(fits.length, 1, 'one fit');
  t.equal(fits[0]?.kind, 'normalize');
  t.equal(fits[0]?.ofValue, true, "of the field's own value");
  t.deepEqual(colorOf(r.value.plan, 'f')?.fits, [0], 'which the color reads');
  t.end();
});

test("2062: a default resolves in the library's scope", t => {
  const clean = plan({ w: 'z^2' });
  const shadowed = plan({
    p: 'pi := 3',
    a: 'arg(w) := 0',
    v: 'value := 2',
    w: 'z^2',
  });
  t.deepEqual(
    shadowed.value.plan.display.w,
    clean.value.plan.display.w,
    'the same color plan with pi, arg and value defined'
  );
  const nodesOf = (p: Plan) => {
    const color = colorOf(p, 'w');
    const stage = p.stages.find(s => s.id === color?.stage);
    const attr =
      stage && 'attributes' in stage
        ? (stage.attributes ?? []).find(a => a.property === 'color_0')
        : undefined;
    return attr ? JSON.stringify(p.nodes[attr.expr]) : undefined;
  };
  t.ok(nodesOf(clean.value.plan), 'the leaf is an attribute');
  t.equal(nodesOf(shadowed.value.plan), nodesOf(clean.value.plan), 'and the same tree');
  const onField = shadowed.diagnostics.filter(
    d => d.cellId === 'w' && d.severity !== 'info' && /value|pi|arg/.test(d.message)
  );
  t.deepEqual(onField, [], "no warning names value, pi or arg on the field's cell");
  t.end();
});

test('2062: a program with no cell that takes a default runs the phases once', t => {
  const once = (i: ProgramInput) => {
    const before = analysisRuns();
    analyze(i, ctx);
    return analysisRuns() - before;
  };
  t.equal(once(input({ c: 'y = sin(x)', a: 'a := 2' })), 1, 'curves: once');
  t.equal(once(input({ w: 'z^2' }, false)), 1, 'a field with no defaults sent: once');
  t.equal(
    once(input({ w: { source: 'z^2', display: { color: "color('red')" }, colors: ['color'] } })),
    1,
    'a field that writes its color: once'
  );
  t.equal(once(input({ w: 'z^2' })), 2, 'a field that takes its default: twice');
  t.end();
});

test('2062: applyColorDefaults adds what the drawing kind takes, and nothing else', t => {
  const i = input({ w: 'z^2', c: 'y = x', f: 'x * y' });
  const drawn = analyze(i, ctx).value;
  const out = applyColorDefaults(i, drawn);
  const cell = (id: string) => out?.cells.find(c => c.id === id);
  t.deepEqual(cell('w')?.display, { color: WHEEL }, 'the complex field: the wheel');
  t.deepEqual(cell('w')?.colors, ['color']);
  t.deepEqual(cell('w')?.perSample?.['complex-field'], ['opacity', 'color']);
  t.deepEqual(cell('w')?.defaulted, ['color']);
  t.deepEqual(cell('f')?.display, { color: VIRIDIS }, 'the real field: viridis');
  t.equal(cell('c'), i.cells[1], 'the curve: unchanged');
  t.equal(applyColorDefaults(input({ c: 'y = x' }), drawn), undefined, 'none: undefined');
  t.end();
});

test("2062: a default with a problem is the cell's diagnostic, and the cell still draws", t => {
  const bad = "colormap(@value, 'wheel')";
  const r = analyzeAndPlan(
    {
      ...input({ w: 'z^2' }),
      cells: [{ id: 'w', source: 'z^2', colorDefaults: { 'complex-field': { color: bad } } }],
    },
    ctx
  );
  const own = problems(r.diagnostics).filter(d => d.cellId === 'w');
  t.ok(own.length > 0, 'reported');
  for (const d of own) {
    t.deepEqual(d.path, ['cells', 'w'], 'at the cell');
    t.notOk('range' in d, 'with no range');
    t.ok(d.message.startsWith(`the default \`color\` (\`${bad}\`): `), d.message);
  }
  t.ok(
    !r.diagnostics.some(d => d.cellId === displayCellId('w', 'color')),
    'nothing at the anonymous cell'
  );
  t.equal(r.value.plan.cells.w.drawing.drawable.kind, 'complex-field', 'the cell still draws');
  t.ok(
    r.value.plan.stages.some(s => s.kind === 'gpu-field'),
    'with its field stage'
  );
  t.end();
});

test('2062: a real value drawn as a domain coloring takes the wheel', t => {
  const r = plan({ f: { source: 'abs(z)', displayType: 'complex-field' } });
  t.deepEqual(problems(r.diagnostics), [], 'no problem');
  t.equal(r.value.plan.cells.f.drawing.drawable.kind, 'complex-field');
  const color = colorOf(r.value.plan, 'f');
  t.equal(color?.default, true, 'the default');
  t.equal(color?.rate, 'sample');
  t.end();
});

test('2062: a default that reads `value` keeps a partly real field in ℝ⊥', t => {
  const cells = { a: { source: 'a := 1', slider: { min: -1, max: 2 } }, c: 'sqrt(a) + x*y' };
  const without = plan(cells, false).value;
  const withDefault = plan(cells).value;
  t.deepEqual(
    withDefault.plan.cells.c.emptiedBy,
    without.plan.cells.c.emptiedBy,
    'the same slot empties the field'
  );
  t.ok(withDefault.plan.cells.c.emptiedBy?.length, 'one does');
  const d = withDefault.program.drawings.get('c')!.drawable as {
    expr: Parameters<typeof withDefault.program.node>[0];
  };
  t.equal(withDefault.program.node(d.expr).ann.mode, 'real-or-nan', 'the field is computed in ℝ⊥');
  t.end();
});

const ERRED = "colormap(q, 'viridis')";
const written = (source: string, color: string, kind: string): Omit<CellInput, 'id'> => ({
  source,
  display: { color },
  colors: ['color'],
  perSample: { ...PER_SAMPLE, [kind]: ['opacity', 'color'] },
});

/** The plan of `f` with no `color` written, its kind's default. */
const byDefault = (source: string) => plan({ f: source }).value.plan;

const ownErrors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.severity === 'error');

test('2079: a real field whose color is in error plans its default, and keeps the error', t => {
  const r = plan({ f: written('sin(x) * cos(y)', ERRED, 'scalar-field') });
  const errors = ownErrors(r.diagnostics);
  t.equal(errors.length, 1, 'one error');
  t.deepEqual(errors[0]?.path, ['cells', 'f', 'display', 'color'], 'at the color');
  t.ok(/\bq\b/.test(errors[0]?.message ?? ''), `naming q: ${errors[0]?.message}`);
  t.deepEqual(errors[0]?.range, [9, 10], 'with the range of `q` in the written text');
  const color = colorOf(r.value.plan, 'f');
  t.equal(color?.default, true, 'the planned color is marked a default');
  t.deepEqual(r.value.plan, byDefault('sin(x) * cos(y)'), 'the plan of the cell with no color');
  t.end();
});

test('2079: a complex field whose color is in error plans the wheel', t => {
  const r = plan({ w: written('z^2', ERRED, 'complex-field') });
  const errors = ownErrors(r.diagnostics);
  t.equal(errors.length, 1, 'one error');
  t.deepEqual(errors[0]?.path, ['cells', 'w', 'display', 'color'], 'at the color');
  t.ok(/\bq\b/.test(errors[0]?.message ?? ''), 'naming q');
  t.ok(errors[0]?.range, 'with a range');
  const wheel = plan({ w: 'z^2' }).value.plan;
  t.equal(colorOf(r.value.plan, 'w')?.default, true, 'marked a default');
  t.deepEqual(r.value.plan, wheel, "the wheel's plan");
  t.end();
});

test('2079: a type error in the color is replaced the same way', t => {
  const text = "colormap(1, 'viridis') + 1";
  const r = plan({ f: written('sin(x) * cos(y)', text, 'scalar-field') });
  const errors = ownErrors(r.diagnostics);
  t.ok(errors.length >= 1, `reported: ${errors.map(e => e.message).join(' | ')}`);
  t.ok(
    errors.every(
      e => JSON.stringify(e.path) === JSON.stringify(['cells', 'f', 'display', 'color'])
    ),
    'at the color'
  );
  t.ok(
    errors.every(e => e.range !== undefined),
    'with a range'
  );
  t.equal(colorOf(r.value.plan, 'f')?.default, true, 'marked a default');
  t.deepEqual(r.value.plan, byDefault('sin(x) * cos(y)'), 'the plan of the cell with no color');
  t.end();
});

test('2079: a color under a limit (fit-count) plans nothing, so it is replaced too', t => {
  const fits =
    'normalize(@value) + normalize(x) + normalize(y) + normalize(x * y) + normalize(x + y)';
  const text = `colormap((${fits}) / 5, 'viridis')`;
  const limit = plan({ f: written('sin(x) * cos(y)', text, 'scalar-field') }, false);
  const limits = limit.diagnostics.filter(d => d.code === 'not-supported');
  t.equal(limits.length, 1, 'a not-supported limit, without defaults sent');
  t.equal(limits[0]?.severity, 'error', 'of severity error');
  t.equal(limit.value.plan.display.f?.color, undefined, 'which plans no color');
  const r = plan({ f: written('sin(x) * cos(y)', text, 'scalar-field') });
  t.deepEqual(
    r.diagnostics.filter(d => d.code === 'not-supported'),
    limits,
    'with defaults sent: the same limit, unchanged'
  );
  t.deepEqual(r.value.plan, byDefault('sin(x) * cos(y)'), 'and the default planned');
  t.end();
});

test('2079: a curve with a color in error is unchanged', t => {
  const curve = {
    source: 'y = sin(x)',
    display: { color: ERRED },
    colors: ['color'],
    perSample: { 'explicit-curve': ['color'] },
  };
  const withDefaults = plan({ c: curve });
  const without = plan({ c: curve }, false);
  t.ok(ownErrors(withDefaults.diagnostics).length > 0, 'the error is reported');
  t.deepEqual(
    withDefaults.value.plan,
    without.value.plan,
    'the same plan as with no defaults sent'
  );
  t.deepEqual(withDefaults.diagnostics, without.diagnostics, 'and the same diagnostics');
  t.end();
});

test('2079: a color that is undefined somewhere is not replaced', t => {
  const text = "colormap(sqrt(@value), 'viridis')";
  const r = plan({ f: written('sin(x) * cos(y)', text, 'scalar-field') });
  t.deepEqual(ownErrors(r.diagnostics), [], 'no error');
  const own = plan({ f: written('sin(x) * cos(y)', text, 'scalar-field') }, false);
  t.notOk(colorOf(r.value.plan, 'f')?.default, 'not a default');
  t.deepEqual(r.value.plan, own.value.plan, 'its plan is its own');
  t.end();
});

test('2079: the phases run twice for a color in error, and as before otherwise', t => {
  const runs = (i: ProgramInput) => {
    const before = analysisRuns();
    analyzeAndPlan(i, ctx);
    return analysisRuns() - before;
  };
  t.equal(runs(input({ c: 'y = sin(x)' })), 1, 'no default to add: once');
  t.equal(runs(input({ f: 'sin(x) * cos(y)' })), 2, 'a default to add: twice');
  t.equal(
    runs(input({ f: written('sin(x) * cos(y)', VIRIDIS, 'scalar-field') })),
    1,
    'a written color with no error: once'
  );
  t.equal(
    runs(input({ f: written('sin(x) * cos(y)', ERRED, 'scalar-field') })),
    2,
    'a color in error: twice'
  );
  t.equal(
    runs(
      input({
        f: written('sin(x) * cos(y)', ERRED, 'scalar-field'),
        w: 'z^2',
        g: written('x * y', "colormap(1, 'viridis') + 1", 'scalar-field'),
      })
    ),
    2,
    'several, with and without errors: twice'
  );
  t.end();
});
