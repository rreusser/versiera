/** An expression laid out as code, and the colors in it (ticket 2520). */
import test from 'tape';
import { parseColor } from '@versiera/plot/internals';
import { colorCalls, layOut, newLineAt, oneLine, withColor } from '../src/main.js';

test('layOut: what fits stays on its line; a call that does not has an argument a line', t => {
  const short = "colormap(normalize(value, 0, 1), 'viridis')";
  t.equal(layOut(short, 48), short);
  t.equal(
    layOut("gradient('oklab', normalize(abs(vel(H)), 5, 37), color('navy'))", 40),
    "gradient(\n  'oklab',\n  normalize(abs(vel(H)), 5, 37),\n  color('navy')\n)"
  );
  t.equal(
    layOut('withAlpha(f(a, b), 0.3 + 0.7 * min(1, max(0, value)))', 30),
    'withAlpha(\n  f(a, b),\n  0.3 + 0.7 * min(\n    1, max(0, value)\n  )\n)',
    'and so on inside an argument, all on one line where they fit'
  );
  t.equal(layOut('1 + 2', 3), '1 + 2', 'with no bracket there is nowhere to break');
  t.equal(layOut('f(g(1, 2)', 4), 'f(g(1, 2)', 'brackets that do not match: left alone');
  t.equal(layOut("text('a, (b')", 5), "text(\n  'a, (b'\n)", 'a string is not read');
  t.equal(
    layOut("text('${f(a, '(b')}, c', p)", 24),
    "text(\n  '${f(a, '(b')}, c', p\n)",
    'nor one with a string of the same quote in a placeholder'
  );
  t.end();
});

test('layOut: a chain of one function has a line per level', t => {
  const chain =
    'interpolateSRGB(interpolateSRGB(interpolateSRGB(rgb(0.914, 0.541, 0.180), ' +
    'rgb(0.949, 0.714, 0.188), if(value < 7.5, 1, 0)), rgb(0.969, 0.831, 0.290), ' +
    'if(value < 5.5, 1, 0)), withAlpha(rgb(0, 0, 0), 0), if(value < 0.5, 1, 0))';
  const lines = [
    'interpolateSRGB(interpolateSRGB(interpolateSRGB(',
    '  rgb(0.914, 0.541, 0.180),',
    '  rgb(0.949, 0.714, 0.188), if(value < 7.5, 1, 0)),',
    '  rgb(0.969, 0.831, 0.290), if(value < 5.5, 1, 0)),',
    '  withAlpha(rgb(0, 0, 0), 0), if(value < 0.5, 1, 0))',
  ];
  t.equal(layOut(chain, 53), lines.join('\n'));
  t.deepEqual(
    layOut(chain, 34).split('\n').slice(0, 6),
    [
      'interpolateSRGB(interpolateSRGB(',
      'interpolateSRGB(',
      '  rgb(0.914, 0.541, 0.180),',
      '  rgb(0.949, 0.714, 0.188),',
      '    if(value < 7.5, 1, 0)),',
      '  rgb(0.969, 0.831, 0.290),',
    ],
    'narrower, the rest of a level is set in under its color'
  );
  t.equal(
    layOut(chain, 53, [{ at: chain.indexOf('rgb(0.969'), columns: 4 }]).split('\n')[3],
    '  rgb(0.969, 0.831, 0.290),',
    'a chip takes room: its line breaks sooner'
  );
  t.end();
});

test('oneLine: a layout folds back, and a line break that was typed goes', t => {
  t.equal(oneLine('f(\n  a,\n  b\n)'), 'f(a, b)');
  t.equal(oneLine('a +\n  b\n'), 'a + b');
  t.equal(oneLine("f('a  b',  c)"), "f('a  b',  c)", 'other spaces are kept');
  t.end();
});

test('colorCalls: each constant color, and no other', t => {
  const text =
    "interpolateSRGB(color('tomato'), rgb(1, .5, 0, 0.5), hsl(200, 0.8, 0.45) + oklch(0.6, 0.15, 150))";
  const calls = colorCalls(text);
  t.deepEqual(
    calls.map(c => text.slice(c.start, c.end)),
    ["color('tomato')", 'rgb(1, .5, 0, 0.5)', 'hsl(200, 0.8, 0.45)', 'oklch(0.6, 0.15, 150)']
  );
  t.ok(
    calls.every(c => parseColor(c.css) !== null),
    'and each is CSS the page reads'
  );
  t.deepEqual(parseColor(calls[1].css), [1, 0.5, 0, 0.5]);
  t.deepEqual(
    colorCalls("rgb(x, 0, 0) + 'rgb(1, 0, 0)' + myrgb(1, 0, 0) + color('hsl({h} 50% 50%)')"),
    [],
    'not one that varies, nor in a string, nor a longer name'
  );
  t.equal(colorCalls('rgb(\n  1,\n  0,\n  0\n)').length, 1, 'laid out over lines it still is');
  t.end();
});

test('withColor: a pick rewrites only that color, in its form', t => {
  const text = `f(color("red"), rgb(0.914, 0.541, 0.180), hsl(200, 0.8, 0.45))`;
  const [css, rgb, hsl] = colorCalls(text);
  t.equal(withColor(text, css, '#00ff00'), text.replace('"red"', '"#00ff00"'));
  t.equal(
    withColor(text, rgb, '#ff8000'),
    text.replace('rgb(0.914, 0.541, 0.180)', 'rgb(1, 0.502, 0)')
  );
  t.equal(
    withColor(text, hsl, '#00000080'),
    text.replace('hsl(200, 0.8, 0.45)', 'rgb(0, 0, 0, 0.502)'),
    'a picker gives sRGB, so hsl becomes rgb; an opacity is kept'
  );
  t.end();
});

test('2869: Enter in a statement keeps the indent, and goes in after a bracket', t => {
  /** The text after Enter at the `|`, or over what is between two, with the caret shown. */
  const enter = (shown: string) => {
    const [a, b, c] = shown.split('|');
    const text = a + b + (c ?? '');
    const at = newLineAt(text, a.length, c === undefined ? a.length : a.length + b.length);
    return `${text.slice(0, at.start)}${at.insert.slice(0, at.caret)}|${at.insert.slice(at.caret)}${text.slice(at.end)}`;
  };
  t.equal(enter('y = x|'), 'y = x\n|');
  t.equal(enter('|y = x'), '\n|y = x');
  t.equal(enter('y = if(|'), 'y = if(\n  |');
  t.equal(enter('y = if(|)'), 'y = if(\n  |\n)', 'the close goes on its own line');
  t.equal(enter('y = f(\n  [|]\n)'), 'y = f(\n  [\n    |\n  ]\n)');
  t.equal(enter('y = f(\n  a, | b)'), 'y = f(\n  a,\n  |b)', 'no space is left at the break');
  t.equal(enter('y = a| + b| + c'), 'y = a\n|+ c', 'over a selection');
  t.equal(enter('  |  a'), '\n  |a');
  t.end();
});
