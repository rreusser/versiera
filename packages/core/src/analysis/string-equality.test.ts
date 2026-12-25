/**
 * Ticket 1373: two strings are equal when they are the same text (D52 §6),
 * and a placeholder's text is the shortest text that reads back as its
 * number (owner, 2026-12-14). `digits` rounds only what a drawing shows.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator, createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import type { Evaluator } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { drawingTexts } from '../evaluator/format.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';
import { exactText, parseExactText, textEquality } from './string-equality.js';
import type { TextCondition, TextShape } from './string-equality.js';
import { limitMessage } from './limits.js';

const ctx = { registry: composeRegistry([]) };
const VIEW = {
  ranges: {
    [symbolId('axis:x')]: [-1, 11] as [number, number],
    [symbolId('axis:y')]: [-3, 3] as [number, number],
  },
  samples: 61,
};

const input = (cells: CellInput[]): ProgramInput => ({ cells, axes: ['x', 'y'], complex: 'z' });

/**
 * Whether `condition` holds at `a = value` (a slider), by the compiled
 * kernels and by the interpreter: the condition keeps the members of
 * `{ (k, 0) : k in 1..3, condition }`, all three or none.
 */
function holds(condition: string, value: number): { compiled: boolean; reference: boolean } {
  const cells = input([
    { id: 'a', source: `a := ${value}`, slider: { min: -10, max: 10 } },
    { id: 'c', source: `{ (k, 0) : k in 1..3, ${condition} }` },
  ]);
  const r = compileProgram(cells, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  const { program } = analyzeAndPlan(cells, ctx).value;
  const kept = (ev: Evaluator) => {
    const set = Object.values(ev.run(ev.all(), VIEW).sets)[0];
    const n = [...set.xs].filter((x, i) => Number.isFinite(x + set.ys[i])).length;
    if (n !== 0 && n !== 3) throw new Error(`${condition}: ${n} of 3 members`);
    return n === 3;
  };
  return {
    compiled: kept(createEvaluator(r.value, ctx)),
    reference: kept(
      createEvaluatorFromKernels(r.value.plan, referenceKernels(r.value.plan, program, ctx))
    ),
  };
}

test('1373: a number’s text is the shortest that reads back as it', t => {
  const cases: [number, number, string][] = [
    [1, 0, '1'],
    [0.1, 0, '0.1'],
    [1 / 3, 0, '0.3333333333333333'],
    [1e21, 0, '1e+21'],
    [1e-7, 0, '1e-7'],
    [-0, 0, '0'],
    [-2, 0, '-2'],
    [NaN, 0, 'NaN'],
    [Infinity, 0, '∞'],
    [-Infinity, 0, '-∞'],
    [1, Infinity, '1 + ∞i'],
    [0, -Infinity, '-∞i'],
    [1, 1, '1 + i'],
    [1, -2.5, '1 - 2.5i'],
    [0, -1, '-i'],
    [0, 2, '2i'],
    [3, -0, '3'],
  ];
  for (const [re, im, text] of cases) {
    t.equal(exactText(re, im), text, `${re}, ${im} → ${text}`);
    const back = parseExactText(text);
    t.ok(
      back && Object.is(back.re, Object.is(re, -0) ? 0 : re) && back.im === im,
      `${text} reads back`
    );
  }
  for (const text of [
    '1.0',
    '01',
    '-0',
    '1e21',
    '1 + 1i',
    '0 + i',
    '.5',
    '1 +i',
    'x',
    '',
    'Infinity',
    '-Infinity',
    '−∞',
  ]) {
    t.equal(parseExactText(text), undefined, `'${text}' is no number's text`);
  }
  t.end();
});

test('1373: the condition two shapes are equal under', t => {
  const shape = (parts: string[], holes: string[] = []) => ({ parts, holes });
  t.deepEqual(textEquality(shape(['', ''], ['a']), shape(['1'])), {
    kind: 'is',
    hole: 'a',
    value: { re: 1, im: 0 },
  });
  t.deepEqual(textEquality(shape(['', ''], ['a']), shape(['', ''], ['b'])), {
    kind: 'same',
    left: 'a',
    right: 'b',
  });
  t.deepEqual(textEquality(shape(['', ' m'], ['a']), shape(['', ' m'], ['b'])), {
    kind: 'same',
    left: 'a',
    right: 'b',
  });
  t.deepEqual(textEquality(shape(['', ''], ['a']), shape(['x'])), { kind: 'false' });
  t.deepEqual(textEquality(shape(['', 'x'], ['a']), shape(['', 'y'], ['b'])), { kind: 'false' });
  t.deepEqual(
    textEquality(shape(['', '', ''], ['a', 'b']), shape(['11'])),
    {
      kind: 'and',
      terms: [
        { kind: 'is', hole: 'a', value: { re: 1, im: 0 } },
        { kind: 'is', hole: 'b', value: { re: 1, im: 0 } },
      ],
    },
    "'${a}${b}' == '11' is a = 1 and b = 1"
  );
  t.deepEqual(
    textEquality(shape(['x', '', ''], ['a', 'b']), shape(['x', '', ''], ['c', 'd'])),
    {
      kind: 'text',
      left: [{ hole: 'a' }, { hole: 'b' }],
      right: [{ hole: 'c' }, { hole: 'd' }],
    },
    'where one number ends inside another, the rest of both texts is compared'
  );
  t.deepEqual(textEquality(shape(['', ''], ['a']), shape(['1', ''], ['c'])), {
    kind: 'text',
    left: [{ hole: 'a' }],
    right: [{ char: '1' }, { hole: 'c' }],
  });
  t.end();
});

test("1373: '${a}' == '1' is true at a = 1 and false at a = 2", t => {
  for (const which of ['compiled', 'reference'] as const) {
    t.equal(holds("'${a}' == '1'", 1)[which], true, `${which}: a = 1`);
    t.equal(holds("'${a}' == '1'", 2)[which], false, `${which}: a = 2`);
    t.equal(holds("'${a}' == '1'", 1.00001)[which], false, `${which}: a = 1.00001 is not 1`);
    t.equal(holds("'${a}' != '1'", 1.00001)[which], true, `${which}: !=`);
  }
  t.end();
});

test('1373: a placeholder is compared by its exact text', t => {
  const cases: [string, number, boolean][] = [
    ["'${a}' == '${a + 0}'", 2.5, true],
    ["'${a}' == '${2*a}'", 2, false],
    ["'${a} m' == '${a} m'", 0.1, true],
    ["'x = ${a}' == 'x = 0.5'", 0.5, true],
    ["'(${a}, ${a})' == '(1, 1)'", 1, true],
    ["'${a}${a}' == '11'", 1, true],
    ["'${1/a}' == '0.3333333333333333'", 3, true],
    ["'${1/a}' == '0.3333'", 3, false],
    ["'${0/(a-1)}' == 'NaN'", 1, true],
    ["'${0/(a-1)}' == '${0/(a-1)}'", 1, true],
    ["'${1/(a-1)}' == '∞'", 1, true],
    ["'${1/(a-1)}' == 'Infinity'", 1, false],
    ["'${-1/(a-1)}' == '-∞'", 1, true],
    ["'${-1/(a-1)}' == '∞'", 1, false],
    ["'${-1/(a-1)}' == '−∞'", 1, false],
    ["'${-1/(a-1)}' == '-Infinity'", 1, false],
    ["'${1/(a-1)}' == '∞'", 2, false],
    ["'${a + i}' == '1 + i'", 1, true],
    ["'${a*i}' == '-i'", -1, true],
    ["'${a*i}' == '${a}'", 1, false],
  ];
  for (const [condition, a, expected] of cases) {
    const r = holds(condition, a);
    t.deepEqual(r, { compiled: expected, reference: expected }, `${condition} at a = ${a}`);
  }
  t.end();
});

test('1373: strings with no slider fold', t => {
  const lit = (source: string) => {
    const r = analyzeAndPlan(input([{ id: 'c', source }]), ctx);
    const s = r.value.program.cells.get('c');
    return s?.form === 'expression' && s.body.op === 'literal' ? s.body.value : undefined;
  };
  t.equal(lit("'${1/3}' == '0.3333'"), false, 'digits does not round a compared string');
  t.equal(lit("'${1/3}' == '0.3333333333333333'"), true);
  t.equal(lit("'${2}' != '2'"), false);
  t.equal(lit("'${1/0}' == '∞'"), true, 'ticket 1960: an infinity is ∞');
  t.equal(lit("'${1/0}' == 'Infinity'"), false);
  t.equal(lit("'${-1/0}' == '-∞'"), true);
  t.end();
});

test('1373: a drawn string is still rounded to digits', t => {
  const cells = input([
    { id: 'a', source: 'a := 3', slider: { min: 1, max: 5 } },
    { id: 'c', source: "text('${1/a}', (0, 0))" },
  ]);
  const r = compileProgram(cells, ctx);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const ev = createEvaluator(r.value, ctx);
  const out = Object.values(ev.run(ev.all(), VIEW).drawings)[0];
  t.deepEqual(drawingTexts(out), ['0.3333'], 'digits 4 by default');
  t.deepEqual(drawingTexts(out, 2), ['0.33'], 'digits 2');
  t.end();
});

test('1960: a compared infinity is the text a drawing shows', t => {
  const cells = input([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'p', source: "text('${1/(a-1)}', (0, 0))" },
    { id: 'n', source: "text('${-1/(a-1)}', (0, 0))" },
  ]);
  const r = compileProgram(cells, ctx);
  const ev = createEvaluator(r.value, ctx);
  const drawn = Object.values(ev.run(ev.all(), VIEW).drawings).map(out => drawingTexts(out)[0]);
  t.deepEqual(drawn, ['∞', '-∞'], 'drawn');
  t.deepEqual(drawn, [exactText(Infinity, 0), exactText(-Infinity, 0)], 'compared');
  t.end();
});

test('1955: the condition agrees with the texts written out, whatever the shape', t => {
  // A fixed sequence, so a failure repeats.
  let seed = 1955;
  const pick = <T>(of: readonly T[]): T => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return of[Math.floor((seed / 2147483648) * of.length)];
  };
  const numbers = [0, 1, 2, 11, 12, 21, -1, 0.1, 1.5, 1e21, 1e-7, NaN, Infinity, -Infinity];
  const literals = ['', '', '', '1', '2', '-', '.', ', ', ' + ', 'i', 'e', 'x'];
  const shape = (): TextShape<number> => {
    const holes = Array.from({ length: pick([0, 1, 2, 3]) }, () => pick(numbers));
    return { parts: Array.from({ length: holes.length + 1 }, () => pick(literals)), holes };
  };
  const written = (s: TextShape<number>) =>
    s.parts.map((p, k) => p + (k < s.holes.length ? exactText(s.holes[k], 0) : '')).join('');
  const truth = (c: TextCondition<number>): boolean => {
    switch (c.kind) {
      case 'true':
      case 'false':
        return c.kind === 'true';
      case 'and':
        return c.terms.every(truth);
      case 'or':
        return c.terms.some(truth);
      case 'same':
        return exactText(c.left, 0) === exactText(c.right, 0);
      case 'is':
        return exactText(c.hole, 0) === exactText(c.value.re, c.value.im);
      case 'text': {
        const text = (of: typeof c.left) =>
          of.map(i => ('char' in i ? i.char : exactText(i.hole, 0))).join('');
        return text(c.left) === text(c.right);
      }
    }
  };
  const wrong: string[] = [];
  let same = 0;
  for (let k = 0; k < 40000; k++) {
    const [a, b] = [shape(), shape()];
    const expected = written(a) === written(b);
    if (expected) same++;
    if (truth(textEquality(a, b)) !== expected) wrong.push(JSON.stringify([a, b]));
  }
  t.deepEqual(wrong.slice(0, 5), [], '40000 pairs');
  t.ok(same > 200, `${same} of them the same text`);
  t.end();
});

test('1955: strings whose numbers could run together compare when they run', t => {
  const cases: [string, number, boolean][] = [
    ["'${a}${23}' == '${12}${a + 2}'", 1, true],
    ["'${a}${23}' == '${12}${a + 2}'", 2, false],
    ["'${a}' == '1${a - 10}'", 11 - 10, false],
    ["'${a + 10}' == '1${a}'", 1, true],
    ["'${a + 10}' == '1${a}'", 0.5, true],
    ["'${a + 10}' == '1${a}'", -1, false],
    ["'${a}${a}' == '${a}${a}'", 1, true],
    ["'${a}${a}' != '${a}${a}'", 1, false],
    ["'${0/(a-1)}${a}' == 'NaN${a}'", 1, true],
    ["'${a*i}${a}' == '${a*i}${1}'", 1, true],
    ["'${a*i}${a}' == '${a}${a}'", 1, false],
  ];
  for (const [condition, a, expected] of cases) {
    const r = holds(condition, a);
    t.deepEqual(r, { compiled: expected, reference: expected }, `${condition} at a = ${a}`);
  }
  t.end();
});

test('1955: a field reads the comparison of sliders, and of a sum’s index it is a limit', t => {
  const plan = (source: string) =>
    compileProgram(
      input([
        { id: 'a', source: 'a := 1', slider: { min: 0, max: 20 } },
        { id: 'c', source },
      ]),
      ctx
    );
  const field = plan("if('${a}${2}' == '${1}${a + 1}', x * y, x + y)");
  t.deepEqual(
    field.diagnostics.filter(d => d.severity === 'error'),
    [],
    'a field may ask it of sliders'
  );
  t.ok(
    Object.values(field.value.plan.nodes).some(n => n.text.startsWith("if('${a}${2}' == '${1}${")),
    'and is described as it was written'
  );
  const per = plan("sum(if('${k}${a}' == '${a}${k}', x * y, x), k in 1..3)").diagnostics.filter(
    d => d.severity === 'error'
  );
  t.deepEqual(
    per.map(d => [d.code, d.message]),
    [['not-supported', limitMessage('string-compare-per-pixel')]]
  );
  const name = plan('y = text$same(1, 2)').diagnostics.filter(d => d.severity === 'error');
  t.ok(name.length > 0, 'the operation has no name an expression can write');
  t.end();
});
