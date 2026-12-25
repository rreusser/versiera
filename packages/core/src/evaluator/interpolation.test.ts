/**
 * Ticket 0469 (D34 §4): `${expr}` placeholders in the text of `text` and
 * `tex`. Parsed as expressions of the cell with ranges in the string,
 * resolved, typed and rated; computed with the drawing's other arguments
 * (a slider moves them with no new plan) and formatted to `digits`.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator } from './evaluator.js';
import { drawingTexts, formatReal, formatValue } from './format.js';
import { tokenize } from '../parser/tokenize.js';
import { parse } from '../parser/parse.js';
import { serialize } from '../parser/serialize.js';
import { ParserError, TokenizerError } from '../parser/error.js';
import { isExpressionStatementNode, isTemplateNode } from '../parser/ast.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import { createMath } from '../api/math.js';

const registry = composeRegistry([]);
const ctx = { registry };

const input = (value: string, extra: CellInput[] = []): ProgramInput => ({
  cells: [
    { id: 'a', source: 'a := 1.5', slider: { min: -1e6, max: 1e6 } },
    ...extra,
    { id: 'c', source: value },
  ],
  axes: ['x', 'y'],
  complex: 'z',
});

/** The texts cell `c` draws at each value of `a`, and the plan built once. */
function textsAt(value: string, values: number[], digits?: number, extra: CellInput[] = []) {
  const compiled = compileProgram(input(value, extra), ctx);
  const ev = createEvaluator(compiled.value, ctx);
  const stages = compiled.value.plan.stages;
  const uniforms = stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  const drawing = stages.find(
    s => (s.kind === 'cpu-drawings' || s.kind === 'cpu-sample-sweep') && s.cellId === 'c'
  );
  const out: string[][] = [];
  for (const a of values) {
    ev.setUniform(symbolId('def:a'), a);
    ev.run(uniforms, { ranges: {} });
    const result = drawing ? ev.run([drawing.id], { ranges: {} }).drawings[drawing.id] : undefined;
    out.push(result ? drawingTexts(result, digits) : []);
  }
  return {
    texts: out,
    diagnostics: compiled.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error'),
  };
}

test('interpolation: the parser splits a string at its placeholders', t => {
  const ast = parse(tokenize("text('a = ${a}, b = ${2*b}!', p)"));
  const call = (isExpressionStatementNode(ast) ? ast.expression : ast) as unknown as {
    args: unknown[];
  };
  const s = call.args[0];
  t.ok(isTemplateNode(s), 'a Template node');
  if (isTemplateNode(s)) {
    t.deepEqual(s.parts, ['a = ', ', b = ', '!'], 'the parts');
    t.deepEqual(
      s.holes.map(h => [serialize(h), h.range]),
      [
        ['a', [12, 13]],
        ['2 * b', [22, 25]],
      ],
      'the holes, with ranges in the whole input'
    );
  }
  t.equal(
    serialize(ast),
    'text("a = ${a}, b = ${2 * b}!", p)',
    'serialize writes the placeholders back'
  );
  t.deepEqual([...collectFreeIdentifiers(ast)].sort(), ['a', 'b', 'p'], 'their names are read');
  t.equal(
    parse(tokenize(serialize(ast))).hash,
    ast.hash,
    'the serialized text parses to the same tree'
  );
  t.notEqual(
    parse(tokenize("'${a}'")).hash,
    parse(tokenize("'${b}'")).hash,
    'the hash sees the holes'
  );
  t.notEqual(parse(tokenize("'x${a}'")).hash, parse(tokenize("'${a}x'")).hash, 'and the parts');
  t.end();
});

test('interpolation: escapes, and what is not a placeholder', t => {
  const text = (src: string) => {
    const ast = parse(tokenize(src));
    return serialize(isExpressionStatementNode(ast) ? ast.expression : ast);
  };
  t.equal(text("'\\${a}'"), '"\\${a}"', '`\\${` is the characters themselves');
  t.equal(text("'$5 and {a}'"), '"$5 and {a}"', 'a lone `$` and braces are text');
  t.equal(text("'\\\\${a}'"), '"\\\\${a}"', 'a backslash before a placeholder');
  t.equal(text("'${ {1, 2} }'").includes('${'), true, 'braces nest inside a placeholder');
  t.end();
});

test('interpolation: a string in a placeholder may use the same quote', t => {
  for (const [src, strings] of [
    ["'a ${f(a, 'x')} b'", 1],
    ["'${f('${g('x')}')}'", 1],
    ["'${f('}')}'", 1],
    ["'${f(\"}\")}' + 'b'", 2],
    ["['${a}', '${b}']", 2],
  ] as const) {
    const tokens = tokenize(src);
    t.equal(tokens.filter(x => x.type === 'String').length, strings, `${src}: strings`);
    const written = serialize(parse(tokens));
    t.equal(serialize(parse(tokenize(written))), written, `${src}: written back as ${written}`);
  }
  // Many unclosed ones, each in the one before, are read in little time.
  t.throws(() => parse(tokenize("'${".repeat(5000))));
  t.end();
});

test('interpolation: errors point into the placeholder', t => {
  const cases: [string, string, [number, number]][] = [
    ["text('a = ${a', p)", 'unclosed-placeholder', [10, 14]],
    ["text('a = ${}', p)", 'empty-placeholder', [10, 13]],
    ["text('a = ${a +}', p)", 'ends-early', [15, 15]],
    ["text('a = ${a # b}', p)", 'unquoted-color', [14, 15]],
    ["text('${b := 1}', p)", 'definition-inside', [8, 14]],
  ];
  for (const [src, code, range] of cases) {
    try {
      parse(tokenize(src));
      t.fail(`${src} parses`);
    } catch (e) {
      t.ok(e instanceof ParserError || e instanceof TokenizerError, `${src}: a parse error`);
      t.equal((e as ParserError).code, code, `${src}: ${code}`);
      const r = (e as ParserError).range;
      t.ok(r && r[0] >= range[0] && r[1] <= Math.max(range[1], r[0]), `${src}: range ${r}`);
      t.deepEqual(r?.[0], range[0], `${src}: starts at ${range[0]}`);
    }
  }
  t.end();
});

test('interpolation: a slider updates the text with no new plan', t => {
  const { texts, diagnostics } = textsAt("text('a = ${a}', (a, 1))", [1.5, 2, -1 / 3, 1234.5678]);
  t.deepEqual(diagnostics, [], 'no error');
  t.deepEqual(texts, [['a = 1.5'], ['a = 2'], ['a = -0.3333'], ['a = 1235']], 'four digits');
  t.deepEqual(
    textsAt("text('a = ${a}', (a, 1))", [Math.PI], 8).texts,
    [['a = 3.1415927']],
    '`digits` 8'
  );
  t.deepEqual(
    textsAt("text('${a} and ${a*a} at ${2*a}', (0, 0))", [3]).texts,
    [['3 and 9 at 6']],
    'several placeholders, any expression'
  );
  t.deepEqual(
    textsAt("text('${b}', (0, 0))", [2], 4, [{ id: 'b', source: 'b := a + 1' }]).texts,
    [['3']],
    'through a definition'
  );
  t.end();
});

test('interpolation: complex values, a constant, and NaN', t => {
  t.deepEqual(
    textsAt("text('w = ${a + 2i}', (0, 0))", [1, 0, -1]).texts,
    [['w = 1 + 2i'], ['w = 2i'], ['w = -1 + 2i']],
    'a + bi'
  );
  t.deepEqual(
    textsAt("text('${exp(i*pi/a)}', (0, 0))", [2]).texts,
    [['i']],
    'a part that rounds to 0 drops out'
  );
  t.deepEqual(
    textsAt("text('pi = ${pi}', (0, 0))", [0]).texts,
    [['pi = 3.142']],
    'a constant folds'
  );
  t.deepEqual(
    textsAt("text('${a}', (0, 0))", [NaN]).texts,
    [['NaN']],
    'a NaN prints; the label still draws'
  );
  t.end();
});

test('interpolation: a set-builder gives each element its own text', t => {
  t.deepEqual(
    textsAt("{ text('k=${k}', (k, 0)) : k in 1..4..1 }", [0]).texts,
    [['k=1', 'k=2', 'k=3', 'k=4']],
    'one per k'
  );
  t.deepEqual(
    textsAt("{ text('${k*a}', (k, 0)) : k in 1..3..1 }", [0.5, 2]).texts,
    [
      ['0.5', '1', '1.5'],
      ['2', '4', '6'],
    ],
    'reading a slider too'
  );
  t.deepEqual(
    textsAt("{ text('a${a}', (0, 0)), text('plain', (0, 1)) }", [7]).texts,
    [['a7', 'plain']],
    'a finite set: each its own template'
  );
  t.deepEqual(
    textsAt("tex('\\alpha = ${a}', (0, 0))", [0.25]).texts,
    [['\\alpha = 0.25']],
    'tex: the same'
  );
  t.end();
});

test('interpolation: resolve and type errors inside a placeholder', t => {
  const at = (value: string) => {
    const c = compileProgram(input(value), ctx).diagnostics.filter(
      d => d.cellId === 'c' && d.severity === 'error'
    );
    return c.map(d => [d.phase, d.message, d.range, d.code]);
  };
  t.deepEqual(
    at("text('${x}', (0, 0))"),
    [
      [
        'resolve',
        'a point, a set or a drawing whose position reads the axes is not supported yet (a placeholder `${…}` reads x); use a set over an interval `{ … : a <= t <= b }` or an equation `y = …`',
        [8, 9],
        'not-supported',
      ],
    ],
    'an axis'
  );
  const undef = at("text('${q}', (0, 0))");
  t.deepEqual(
    undef.map(d => [d[0], d[2], d[3]]),
    [['resolve', [8, 9], 'undefined-name']],
    `an undefined name: ${undef[0]?.[1]}`
  );
  const bool = at("text('${a > 1}', (0, 0))");
  t.deepEqual(
    bool.map(d => [d[0], d[2]]),
    [['type', [8, 13]]],
    `a boolean: ${bool[0]?.[1]}`
  );
  // A tuple is shown as written, `(1, 2)` (ticket 1391).
  t.deepEqual(at("text('${(1, 2)}', (0, 0))"), [], 'a point is no error');
  t.deepEqual(
    textsAt("text('P = ${(a, 2 * a)}', (0, 0))", [1.5]).texts,
    [['P = (1.5, 3)']],
    'a point is shown as written'
  );
  const drawing = at("text('${circle((0, 0), 1)}', (0, 0))");
  t.deepEqual(
    drawing.map(d => [d[0], d[2]]),
    [['type', [8, 25]]],
    `a drawing: ${drawing[0]?.[1]}`
  );
  const outside = at("y = '${a}'");
  t.ok(outside.length > 0, `outside text: ${outside[0]?.[1]}`);
  t.end();
});

test('interpolation: number formatting', t => {
  const cases: [number, string][] = [
    [0, '0'],
    [-0, '0'],
    [1.5, '1.5'],
    [2, '2'],
    [1 / 3, '0.3333'],
    [-2 / 3, '-0.6667'],
    [1234.5678, '1235'],
    [123456, '123500'],
    [0.000123456, '0.0001235'],
    [1e-7, '1e-7'],
    [1e21, '1e+21'],
    [NaN, 'NaN'],
    [Infinity, '∞'],
    [-Infinity, '-∞'],
  ];
  for (const [v, s] of cases) t.equal(formatReal(v), s, `${v} → ${s}`);
  t.equal(formatValue(1, 1), '1 + i');
  t.equal(formatValue(0, -1), '-i');
  t.equal(formatValue(-1.5, -2.25), '-1.5 - 2.25i');
  t.equal(formatValue(1, 1e-9), '1', 'a part below the digits of the other drops out');
  t.equal(formatValue(1e-9, 1e-9), '1e-9 + 1e-9i', 'small but alike, both show');
  t.end();
});

test('interpolation: latex shows the placeholders', t => {
  const m = createMath();
  t.equal(
    m.latex("text('a = ${a/2}', (0, 1))"),
    '\\operatorname{text}\\left(\\texttt{"a = \\$\\{$\\frac{a}{2}$\\}"}, \\left(0, 1\\right)\\right)'
  );
  t.end();
});

// Ticket 2862: `format(v, spec)`, a number written as a d3-format specifier says.
test('format: writes a number as its specifier says', t => {
  const at = (value: string, a: number[], extra?: CellInput[]) => {
    const { texts, diagnostics } = textsAt(value, a, undefined, extra);
    t.deepEqual(diagnostics, [], `${value}: no error`);
    return texts.map(x => (x.length === 1 ? x[0] : x));
  };
  const cases: [string, number[], string[]][] = [
    ['.2f', [1.5, 2, -0.001, NaN], ['1.50', '2.00', '0.00', 'NaN']],
    ['.3g', [1.5, 1234.5], ['1.50', '1.23e+3']],
    ['.3~g', [1.5], ['1.5']],
    [',.1f', [12345.678, -12345.678], ['12,345.7', '-12,345.7']],
    ['.0%', [0.256], ['26%']],
    ['$.2f', [3], ['$3.00']],
    ['+d', [2, -2], ['+2', '-2']],
    ['.2e', [12345], ['1.23e+4']],
    ['.2s', [42000], ['42k']],
    ['6.1f', [1.5], ['   1.5']],
    ['_>6', [1.5], ['___1.5']],
    ['', [1.5], ['1.5']],
  ];
  for (const [spec, a, texts] of cases) {
    t.deepEqual(at(`text(format(a, '${spec}'), (0, 0))`, a), texts, `'${spec}'`);
  }
  t.deepEqual(
    at("text('L = ${format(a, '.2f')}, ${a}', (0, 0))", [1 / 3]),
    ['L = 0.33, 0.3333'],
    'inside a longer string, beside a plain placeholder'
  );
  t.deepEqual(
    at("text(format(1/(a - 1), '+6.1f'), (0, 0))", [1]),
    ['    +∞'],
    'an infinity, with its sign and width'
  );
  t.deepEqual(at("text('L = ' + format(a, '.1f'), (0, 0))", [2]), ['L = 2.0'], 'joined with +');
  t.deepEqual(at("text(format((a, -a), '.1f'), (0, 0))", [2]), ['(2.0, -2.0)'], 'a tuple');
  t.deepEqual(
    at("text(format(a + 2*i, '+.1f'), (0, 0))", [1, 0]),
    ['+1.0 + 2.0i', '+0.0 + 2.0i'],
    'each part of a complex number'
  );
  t.deepEqual(at("text(format(exp(i*pi), '.1f'), (0, 0))", [1]), ['-1.0'], 'no rounding error');
  t.deepEqual(
    at("{ text(format(k/2, '.1f'), (k, 0)) : k in 1..3 }", [1]),
    [['0.5', '1.0', '1.5']],
    'a set of labels'
  );
  t.deepEqual(
    at("text(label(a, '.1f'), (0, 0))", [2], [{ id: 'f', source: 'label(v, s) := format(v, s)' }]),
    ['2.0'],
    'through a function'
  );
  t.end();
});

test('format: a string chosen when it runs keeps its own format', t => {
  const at = (value: string, a: number[]) => {
    const { texts, diagnostics } = textsAt(value, a);
    t.deepEqual(diagnostics, [], `${value}: no error`);
    return texts.map(x => x[0]);
  };
  const cases: [string, number[], string[]][] = [
    ["if(a > 1, format(a, '.1f'), format(a, '.3f'))", [2, 0], ['2.0', '0.000']],
    ["if(a > 1, format(a, '.1f'), format(-a, '.1f'))", [2, 0.5], ['2.0', '-0.5']],
    ["if(a > 1, format(a, '.1f'), '${a}')", [2, 0.5], ['2.0', '0.5']],
    ["if(a > 1, format(a, '.1f'), 'low')", [2, 0.5], ['2.0', 'low']],
    [
      "if(a > 2, format(a, '.1f') + '!', a > 1, '<${a}>', 'low')",
      [3, 2, 0],
      ['3.0!', '<2>', 'low'],
    ],
    [
      "[format(a, '.1f'), 'b', format(a, '.2f') + '${a}'][floor(a)]",
      [0, 1, 2],
      ['0.0', 'b', '2.002'],
    ],
  ];
  for (const [s, a, texts] of cases) t.deepEqual(at(`text(${s}, (0, 0))`, a), texts, s);
  t.end();
});

test('format: what it does not take', t => {
  const error = (value: string) => textsAt(value, []).diagnostics[0];
  for (const [value, message, code] of [
    ["text(format(a, '%3f'), (0, 0))", /'%3f' is not a number format/, 'wrong-argument'],
    ["text(format(a, '.2z'), (0, 0))", /'\.2z' is not a number format/, 'wrong-argument'],
    ["text(format(a, '99999d'), (0, 0))", /not a number format/, 'wrong-argument'],
    ['text(format(a), (0, 0))', /takes 2 arguments/, 'wrong-argument-count'],
    ['text(format(a, 2), (0, 0))', /second argument says how/, 'wrong-argument'],
    ["text(format('b', '.2f'), (0, 0))", /not a string/, 'wrong-argument'],
    ["text(format(a > 1, '.2f'), (0, 0))", /boolean/, 'placeholder-value'],
    ["format(a, '.2f') + 1", /string/, 'string-arithmetic'],
    ["2 * format(a, '.2f')", /string/, undefined],
    ["format(a, '.1f') == '1.5'", /not supported yet/, 'not-supported'],
    ["text(format(a, '.${a}f'), (0, 0))", /not supported yet/, 'not-supported'],
  ] as const) {
    const d = error(value);
    t.ok(d && message.test(d.message), `${value}: ${d?.message}`);
    if (code) t.equal(d?.code, code, `${value}: ${code}`);
  }
  t.end();
});
