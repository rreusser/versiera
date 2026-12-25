/**
 * D63 (ticket 2528): a name that starts with `@` is a value the system
 * provides; a bare name is the user's, an axis or the library's. The
 * host values, `@value`, `@index` and `@cell`, and `themeColor(n)`.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { tokenize } from '../parser/tokenize.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { SYSTEM_NAMES, nearestSystemName } from './system-names.js';

const ctx = { registry: composeRegistry([]) };
const PER_SAMPLE = {
  'point-set': ['point-color'],
  'explicit-curve': ['line-color', 'line-width'],
  'scalar-field': ['scalar-field-color'],
};
const COLORS = ['point-color', 'line-color', 'scalar-field-color'];
const PALETTE = ['#ff0000', '#00ff00', '#0000ff'];
const THEME = {
  background: '#fafafa',
  foreground: '#202020',
  sequential: 'magma',
  diverging: 'rdbu',
  cyclic: 'sinebow',
} as const;

type Cell = string | Omit<CellInput, 'id'>;
const input = (cells: Record<string, Cell>): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, perSample: PER_SAMPLE, colors: COLORS, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  themeColors: PALETTE,
  theme: THEME,
});
const compile = (cells: Record<string, Cell>) => compileProgram(input(cells), ctx);
const errors = (ds: readonly Diagnostic[]) =>
  ds.filter(d => d.severity === 'error').map(d => `${d.cellId}: ${d.message}`);

test('S1: `@` before a name is one identifier token', t => {
  t.deepEqual(
    tokenize('@time + time').map(k => [k.type, k.value]),
    [
      ['Identifier', '@time'],
      ['Punctuator', '+'],
      ['Identifier', 'time'],
    ]
  );
  t.throws(() => tokenize('@ time'), 'a lone `@` is no token');
  t.end();
});

test('S2: every host value resolves with `@`, and its bare word is an error naming it', t => {
  const hosts = SYSTEM_NAMES.filter(s => s.scope === 'everywhere');
  t.deepEqual(
    hosts.map(s => s.name),
    [
      '@colorScheme',
      '@width',
      '@height',
      '@pixelRatio',
      '@time',
      '@playing',
      '@background',
      '@foreground',
      '@sequential',
      '@diverging',
      '@cyclic',
      '@pointer',
      '@pointerOver',
      '@pressed',
    ],
    'the host values'
  );
  const read: Record<string, string> = {
    '@colorScheme': "y = if(@colorScheme == 'dark', 1, 2)",
    '@pointer': 'y = x + @pointer[0]',
    '@pointerOver': 'y = if(@pointerOver, 1, 2)',
    '@pressed': 'y = if(@pressed, 1, 2)',
    '@playing': 'y = if(@playing, 1, 2)',
    '@background': 'c := @background',
    '@foreground': 'c := @foreground',
    '@sequential': 'c := colormap(0.5, @sequential)',
    '@diverging': 'c := colormap(0.5, @diverging)',
    '@cyclic': 'c := colormap(0.5, @cyclic)',
  };
  for (const { name } of hosts) {
    const source = read[name] ?? `y = x + ${name}`;
    t.deepEqual(errors(compile({ c: source }).diagnostics), [], `${source}: resolves`);
    const bare = name.slice(1);
    t.deepEqual(
      errors(compile({ c: source.split(name).join(bare) }).diagnostics),
      [`c: \`${bare}\` is not defined; the system's ${bare} is written \`${name}\``],
      `${bare}: an error that names ${name}`
    );
  }
  t.end();
});

test('S2: a cell named time, width or value, beside the system value, with no warning', t => {
  const r = compile({
    time: 'time := 3',
    width: 'width := 2 * time',
    value: 'value := 1',
    c: 'y = width * sin(x + @time) + value',
    f: {
      source: 'sin(x) * cos(y)',
      display: { 'scalar-field-color': "colormap(@value + 0 * value, 'gray')" },
    },
  });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no warning, no error'
  );
  t.ok(r.value.plan.continuous, '@time animates; the cell named time does not shadow it');
  t.end();
});

test('S1: `@a = 3`, `@a := 3`, an unknown `@` name and `@value` out of scope', t => {
  const taken = (c: string) =>
    compile({ c })
      .diagnostics.filter(d => d.severity === 'error')
      .flatMap(d => [d.code, d.fixes?.[0]?.title]);
  t.deepEqual(taken('@a = 3'), ['system-name', 'Define `a`']);
  t.deepEqual(taken('@a := 3'), ['system-name', 'Write `a`']);
  t.deepEqual(taken('f(@t) := @t'), ['system-name', 'Write `t`']);
  t.deepEqual(taken('{ (k, k) : @k in 0..3 }'), ['system-name', 'Write `k`'], 'nor a binding');
  t.deepEqual(errors(compile({ c: 'y = sin(x + @tme)' }).diagnostics), [
    'c: `@tme` is not a value the system provides; did you mean `@time`?',
  ]);
  t.equal(nearestSystemName('@zzzzzzzz'), undefined, 'nothing near: no guess');
  t.deepEqual(errors(compile({ c: 'y = @value' }).diagnostics), [
    "c: `@value` has no value here; it works only in a cell's `display` settings, such as a color; write a number or a name of your own",
  ]);
  t.deepEqual(
    errors(
      compile({
        c: 'y = sin(x)',
        d: { source: '(1, 2)', display: { 'point-color': 'themeColor(@index)' } },
      }).diagnostics
    ),
    ['d: @index is the position of an element of a list or a set, and this cell draws one value'],
    '@index on one value'
  );
  t.end();
});

/** The sweep's point colors of cell `id`, as `[r, g, b]` per point, rounded. */
function pointColors(r: ReturnType<typeof compile>, id: string): number[][] {
  const ev = createEvaluator(r.value, ctx);
  const out = ev.run(ev.all(), { ranges: { 'axis:x': [-1, 1], 'axis:y': [-1, 1] } } as never);
  const stage = r.value.plan.stages.find(
    s => s.kind === 'cpu-sample-sweep' && (s as { cellId?: string }).cellId === id
  );
  if (!stage) return [];
  const points = out.sets[stage.id];
  const c = ev.sampleColors(id, 'point-color', points.attributes, points.xs.length)!;
  return Array.from({ length: points.xs.length }, (_, k) =>
    [0, 1, 2].map(i => +c[4 * k + i].toFixed(3))
  );
}

const R = [1, 0, 0];
const G = [0, 1, 0];
const B = [0, 0, 1];

test('S4: themeColor(n) is color n of the cycle, from 0, wrapping; a constant folds', t => {
  for (const [n, text] of [
    ['0', '#ff0000'],
    ['4', '#00ff00'],
    ['-1', '#0000ff'],
    ['2.7', '#0000ff'],
  ]) {
    const r = compile({ c: { source: '(0, 0)', display: { 'point-color': `themeColor(${n})` } } });
    const plan = r.value.plan.display.c?.['point-color'];
    t.deepEqual(
      plan?.kind === 'color' ? plan.tree : undefined,
      {
        op: 'css',
        rgba: [
          parseInt(text.slice(1, 3), 16) / 255,
          parseInt(text.slice(3, 5), 16) / 255,
          parseInt(text.slice(5), 16) / 255,
          1,
        ],
        text,
      },
      `themeColor(${n}) is ${text}, a constant`
    );
  }
  const none = compileProgram({ ...input({ c: 'themeColor(0)' }), themeColors: undefined }, ctx);
  t.deepEqual(errors(none.diagnostics), [
    "c: themeColor(n) reads the theme's colors, and this plot has none",
  ]);
  t.end();
});

test('S4: @index on a set and on a written list, each element its color', t => {
  const set = compile({
    s: { source: '{ (k, k) : k in 0..4 }', display: { 'point-color': 'themeColor(@index)' } },
  });
  t.deepEqual(errors(set.diagnostics), []);
  t.deepEqual(pointColors(set, 's'), [R, G, B, R, G], 'a set: 0, 1, 2, 0, 1');
  const stepped = compile({
    s: { source: '{ (k, 0) : k in 1..2..0.5 }', display: { 'point-color': 'themeColor(@index)' } },
  });
  t.deepEqual(pointColors(stepped, 's'), [R, G, B], 'a step of 0.5: the position, not the value');
  const grid = compile({
    s: {
      source: '{ (a, b) : a in 0..1, b in 0..1 }',
      display: { 'point-color': 'themeColor(@index)' },
    },
  });
  t.deepEqual(pointColors(grid, 's'), [R, G, B, R], 'two parameters, the last fastest');
  const list = compile({
    l: {
      source: '[(0, 1), (1, 1), (2, 1), (3, 1)]',
      display: { 'point-color': 'themeColor(@index + 1)' },
    },
  });
  t.deepEqual(errors(list.diagnostics), []);
  t.deepEqual(pointColors(list, 'l'), [G, B, R, G], 'a written list, offset by one');
  const plain = compile({ l: '[(0, 1), (1, 1)]' });
  t.notOk(
    plain.value.plan.stages.some(s => s.kind === 'cpu-sample-sweep'),
    'a written list that does not read @index is drawn as before'
  );
  t.end();
});

test('S4: @index counts the members a condition keeps, and a list read in turn (ticket 2539)', t => {
  const colors = (source: string) => {
    const r = compile({ s: { source, display: { 'point-color': 'themeColor(@index)' } } });
    t.deepEqual(errors(r.diagnostics), [], source);
    return pointColors(r, 's');
  };
  t.deepEqual(colors('{ (k, 0) : k in 0..9, mod(k, 2) == 0 }'), [R, G, B, R, G], '0 to 4');
  t.deepEqual(colors('{ (k, 0) : k in [5, 1, 4] }'), [R, G, B], 'a list');
  const long = compile({
    s: {
      source: '{ (k, 0) : k in 0..99999, k > 4 }',
      display: { 'point-color': 'themeColor(@index)' },
    },
  });
  t.equal(
    long.diagnostics.find(d => d.severity === 'error')?.code,
    'not-supported',
    'more members than a sum takes say so'
  );
  t.end();
});

test('S4: @cell counts the cells that draw; a hidden one and a colored one count', t => {
  const color = (r: ReturnType<typeof compile>, id: string) => {
    const p = r.value.plan.display[id]?.['point-color'];
    return p?.kind === 'color' && p.tree.op === 'css' ? p.tree.text : undefined;
  };
  const own = { 'point-color': 'themeColor(@cell)' };
  const r = compile({
    a: { source: '(0, 0)', display: own },
    k: 'k := 2',
    h: { source: '(1, 0)', display: { ...own, visible: 'false' } },
    c: { source: '(2, 0)', display: { 'point-color': "'#123456'" } },
    d: { source: '(3, 0)', display: own },
    e: 'e := @cell',
  });
  t.equal(color(r, 'a'), '#ff0000', 'the first cell that draws is 0');
  t.equal(color(r, 'h'), '#00ff00', 'a definition between does not count; a hidden cell is 1');
  t.equal(color(r, 'd'), '#ff0000', 'a cell with its own color counts: d is 3');
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => [d.cellId, d.code]),
    [['e', 'system-name-scope']]
  );
  const plain = compile({ a: 'y = x', b: 'y = 2 + @cell', c: 'y = 3' });
  t.deepEqual(errors(plain.diagnostics), [], 'in a formula');
  t.end();
});
