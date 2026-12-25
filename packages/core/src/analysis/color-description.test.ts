/**
 * Ticket 1983, ADR D40 C9: the description of one color property's
 * text for an editor, with ranges that slice the text.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { describeColorProperty, type ColorDescription } from './color-description.js';
import type { CellInput, ProgramInput, SourceRange } from './input.js';

const ctx = { registry: composeRegistry([]) };

/** Cell `c` is `y = sin(x)` with `color` = `text`, beside `others`. */
function describe(text: string, others: Record<string, string> = {}): ColorDescription | undefined {
  const cells: CellInput[] = [
    ...Object.entries(others).map(([id, source]) => ({ id, source })),
    { id: 'c', source: 'y = sin(x)', display: { color: text }, colors: ['color'] },
  ];
  const input: ProgramInput = { cells, axes: ['x', 'y'], complex: 'z' };
  return describeColorProperty(input, ctx, 'c', 'color');
}

const slice = (text: string, r: SourceRange | undefined) =>
  r ? text.slice(r[0], r[1]) : undefined;

test('1983: a constant: a CSS literal, or one color(s), with its range', t => {
  const lit = '  tomato ';
  const d = describe(lit);
  t.equal(d?.kind, 'constant');
  if (d?.kind === 'constant') {
    t.equal(slice(lit, d.range), 'tomato', 'the literal, without its spaces');
    t.deepEqual(
      d.rgba.map(c => Math.round(c * 255)),
      [255, 99, 71, 255]
    );
  }
  const call = "color('#f80')";
  const e = describe(call);
  t.equal(e?.kind, 'constant');
  if (e?.kind === 'constant') {
    t.equal(slice(call, e.range), call, 'the whole call');
    t.deepEqual(e.rgba, [1, 0x88 / 255, 0, 1]);
  }
  t.equal(describe("color('tomatoe')")?.kind, 'expression', 'a string that is not a color');
  t.equal(
    describe("color('hsl(${h} 50% 50%)')", { h: 'h := 30' })?.kind,
    'expression',
    'a placeholder'
  );
  t.equal(describe('hsl(30, 0.8, y)')?.kind, 'expression', 'a channel function is an expression');
  t.equal(
    describe('rgb(1, 0.5, 0)')?.kind,
    'constant',
    'a CSS literal, out of 255, as the viewer reads it'
  );
  t.end();
});

test('1983, D64: a map: its name, the name as written, t, and no fit for a plain t', t => {
  const text = "colormap(0.5 + 0.5 * y, 'magma')";
  const d = describe(text);
  t.equal(d?.kind, 'map');
  if (d?.kind !== 'map') return t.end();
  t.equal(d.name, 'magma');
  t.equal(d.role, undefined, 'a map by name is no role');
  t.equal(slice(text, d.nameRange!), "'magma'", 'nameRange is the second argument as written');
  t.equal(d.t.text, '0.5 + 0.5 * y');
  t.equal(slice(text, d.t.range), '0.5 + 0.5 * y');
  t.equal(d.fit, undefined, 'no fitted call');
  t.end();
});

test("D64 M6: the theme's map, written or left out", t => {
  const bare = describe('colormap(y)');
  t.ok(
    bare?.kind === 'map' && bare.role === 'sequential' && bare.name === 'viridis',
    'colormap(t)'
  );
  t.equal(bare?.kind === 'map' ? bare.nameRange : null, undefined, 'no name to replace');
  const text = 'colormap(y, @diverging)';
  const role = describe(text);
  t.ok(role?.kind === 'map' && role.role === 'diverging', '@diverging is the role');
  t.equal(role?.kind === 'map' ? role.name : '', 'frostfireLight', "the default theme's light map");
  t.equal(role?.kind === 'map' ? slice(text, role.nameRange!) : '', '@diverging');
  t.equal(describe("colormap(y, 'nope')")?.kind, 'expression', 'an unknown name is an expression');
  t.end();
});

test('1983: fit for each form, with each end as written', t => {
  const fitOf = (text: string) => {
    const d = describe(text, { v: 'v := 2' });
    if (d?.kind !== 'map') throw new Error(`${text}: ${d?.kind}`);
    return d;
  };

  let text = "colormap(normalize(y), 'viridis')";
  let d = fitOf(text);
  t.equal(slice(text, d.fit?.range), 'normalize(y)', 'normalize(v): the call');
  t.deepEqual(
    [d.fit?.kind, d.fit?.argument.text, slice(text, d.fit?.argument.range), d.fit?.inverted],
    ['normalize', 'y', 'y', false]
  );
  t.deepEqual(
    [d.fit?.lo, d.fit?.hi],
    [{ value: 'auto' }, { value: 'auto' }],
    'both fitted, unwritten'
  );

  text = "colormap(normalize(y, -2, 2), 'viridis')";
  d = fitOf(text);
  t.deepEqual(
    [
      d.fit?.lo?.value,
      slice(text, d.fit?.lo?.range),
      d.fit?.hi?.value,
      slice(text, d.fit?.hi?.range),
    ],
    [-2, '-2', 2, '2'],
    'normalize(v, -2, 2)'
  );

  text = "colormap(normalize(y, 0, @max(y)), 'viridis')";
  d = fitOf(text);
  t.deepEqual(
    [
      d.fit?.lo?.value,
      slice(text, d.fit?.lo?.range),
      d.fit?.hi?.value,
      slice(text, d.fit?.hi?.range),
    ],
    [0, '0', 'auto', '@max(y)'],
    'normalize(v, 0, @max(v))'
  );

  text = "colormap(1 - normalize(y), 'viridis')";
  d = fitOf(text);
  t.equal(d.fit?.inverted, true, '1 - normalize(v) is inverted');
  t.equal(slice(text, d.fit?.range), 'normalize(y)');
  t.equal(slice(text, d.t.range), '1 - normalize(y)', 't is the whole difference');

  text = "colormap(centered(y, 0.5), 'rdbu')";
  d = fitOf(text);
  t.deepEqual(
    [d.fit?.kind, d.fit?.center?.value, slice(text, d.fit?.center?.range), d.fit?.inverted],
    ['centered', 0.5, '0.5', false],
    'centered(v, c)'
  );
  d = fitOf("colormap(centered(y), 'rdbu')");
  t.deepEqual(d.fit?.center, { value: 0 }, 'centered(v): the center is 0, unwritten');
  d = fitOf("colormap(1 - centered(y), 'rdbu')");
  t.deepEqual([d.fit?.kind, d.fit?.inverted], ['centered', true], '1 - centered(v)');

  // Not exactly one fitted call: a map with no fit.
  for (const other of [
    "colormap(normalize(y)^2, 'viridis')",
    "colormap(2 - normalize(y), 'viridis')",
    "colormap(normalize(y, v, 1), 'viridis')",
    "colormap(0.5 * normalize(y), 'viridis')",
  ]) {
    t.equal(fitOf(other).fit, undefined, `${other}: no fit`);
  }
  t.end();
});

test('1983: expression: a map through a user function, a definition, a shadowed name', t => {
  t.equal(
    describe('shade(y)', { s: "shade(t) := colormap(t, 'viridis')" })?.kind,
    'expression',
    'a map reached through a user function'
  );
  t.equal(describe('warm', { w: "warm := color('#f80')" })?.kind, 'expression', 'a defined name');
  t.equal(
    describe('interpolateOklab(color("red"), color("blue"), 0.5)')?.kind,
    'expression',
    'a mix'
  );
  t.equal(
    describe("withAlpha(colormap(y, 'viridis'), 0.5)")?.kind,
    'expression',
    'a map below the root'
  );
  const shadowed = describe("colormap(normalize(y), 'viridis')", { n: 'normalize(v) := v / 2' });
  t.equal(shadowed?.kind, 'map');
  t.equal(
    shadowed?.kind === 'map' ? shadowed.fit : null,
    undefined,
    'a defined normalize is no fit'
  );
  t.equal(describe("colormap(y, 2, 'viridis')")?.kind, 'expression', 'the wrong arity');
  t.end();
});

test('1983: the text given overrides the input, and no text is undefined', t => {
  const input: ProgramInput = {
    cells: [{ id: 'c', source: 'y = x' }],
    axes: ['x', 'y'],
    complex: 'z',
  };
  t.equal(describeColorProperty(input, ctx, 'c', 'color'), undefined);
  t.equal(describeColorProperty(input, ctx, 'c', 'color', 'red')?.kind, 'constant');
  t.equal(describeColorProperty(input, ctx, 'c', 'color', "colormap(y, 'wheel')")?.kind, 'map');
  t.end();
});
