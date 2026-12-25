/**
 * Ticket 2539: `@index` in a set whatever it is over, and a string or a
 * color chosen when the plot runs, read by a drawing or its style.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { referenceKernels } from './interpret.js';
import { drawingTexts } from './format.js';

const ctx = { registry: composeRegistry([]) };
const VIEW = { ranges: { [symbolId('axis:x')]: [-9, 9], [symbolId('axis:y')]: [-9, 9] } } as const;
const PER_SAMPLE = {
  'point-set': ['opacity'],
  'explicit-curve': ['opacity'],
  'parametric-curve': ['opacity'],
  circle: ['opacity'],
  polygon: ['opacity'],
  text: ['opacity'],
};
const WORD = { id: 'word', source: "word := if(a > 1, 'more', 'less')" };
const A = { id: 'a', source: 'a := 1', slider: { min: 0, max: 3 } };

/** Cell `c` evaluated by the compiled kernels and by the reference ones, which must agree. */
function run(source: string, opacity?: string, extra: CellInput[] = [A], a?: number) {
  const input: ProgramInput = {
    cells: [
      ...extra,
      { id: 'c', source, ...(opacity ? { display: { opacity }, perSample: PER_SAMPLE } : {}) },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const compiled = compileProgram(input, ctx);
  const problems = compiled.diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
  const plan = compiled.value.plan;
  const stage = plan.cells.c?.stages.at(-1);
  const read = (ev: ReturnType<typeof createEvaluator>) => {
    if (a !== undefined) ev.setUniform(symbolId('def:a'), a);
    const r = ev.run(ev.all(), VIEW);
    const drawn = stage === undefined ? undefined : r.drawings[stage];
    const out = drawn ?? (stage === undefined ? undefined : r.sets[stage]);
    const attribute = out?.attributes?.opacity;
    return {
      opacity: attribute && [...attribute].map(v => Math.round(v * 1e4) / 1e4),
      texts: drawn && drawingTexts(drawn),
      starts: drawn && [...drawn.starts],
    };
  };
  const made = read(createEvaluator(compiled.value, ctx));
  const reference = read(
    createEvaluatorFromKernels(
      plan,
      referenceKernels(plan, analyzeAndPlan(input, ctx).value.program, ctx)
    )
  );
  return { ...made, problems, reference };
}

const positions: [string, number[], number?][] = [
  ['{ (k, 0) : k in 0..9, mod(k, 2) == 0 }', [0, 1, 2, 3, 4]],
  ['{ (k, 0) : k in [5, 1, 4] }', [0, 1, 2]],
  ['{ circle((k, 0), 1) : k in [5, 1, 4] }', [0, 1, 2]],
  ['{ circle((k, 0), 1) : k in [5, 1, 4], k > a }', [0, 1]],
  ['{ circle((k, 0), 1) : k in [5, 1, 4], k > a }', [0, 1, 2], 0],
  ['{ (k, 0) : k in [5, 1, 4], k > a }', [0, 1]],
  ['{ circle(p, 1) : p in [(1, 2), (2, 3), (3, 0)], p[0] > 1 }', [0, 1]],
  ['{ circle(w, 1) : w in [1, i, 1 + i], abs(w) > 1 }', [0]],
  ['{ (j, k) : j in 0..2, k in 0..2, j != k }', [0, 1, 2, 3, 4, 5]],
  ['{ circle((j, k), 1) : j in 0..2, k in [5, 6], j != a }', [0, 1, 2, 3]],
  ['{ (k, 0) : k in 1..3..0.5, k > 1.5 }', [0, 1, 2]],
  ['{ (j, k) : j in 0..3, k in 0..j }', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ["{ text(s, (0, 0)) : s in ['a', 'bb', 'c'], s != 'a' }", [0, 1]],
  ['{ polygon(P) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1), (4, 4)]] }', [0, 1]],
];
for (const [source, want, a] of positions) {
  test(`@index: \`${source}\`${a === undefined ? '' : ` with a = ${a}`}`, t => {
    const r = run(source, '@index', [A], a);
    t.deepEqual(r.problems, []);
    t.deepEqual(r.opacity, want, 'each element its position among those drawn');
    t.deepEqual(r.reference.opacity, want, 'the reference kernels agree');
    t.end();
  });
}

test('a style reads the member and its position together', t => {
  t.deepEqual(
    run('{ circle((k, 0), 1) : k in [5, 1, 4], k > a }', '10 * k + @index').opacity,
    [50, 41]
  );
  t.deepEqual(
    run("{ text(s, (0, 0)) : s in ['a', 'b'] }", "if(s == 'a', 1, 0.5)").opacity,
    [1, 0.5]
  );
  t.deepEqual(
    run(
      '{ polygon(P) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1), (4, 4)]] }',
      'length(P)'
    ).opacity,
    [3, 4]
  );
  t.end();
});

test('polygons with different numbers of vertices keep their own', t => {
  const r = run(
    '{ polygon(P) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1), (4, 4)]] }'
  );
  t.deepEqual(r.problems, []);
  t.deepEqual(r.starts, [0, 6, 14], 'three vertices, then four');
  t.deepEqual(r.reference.starts, [0, 6, 14]);
  t.end();
});

const texts: [string, string[], number?][] = [
  ["text(['no', 'one', 'two', 'three'][a], (0, 0))", ['one']],
  ["text(['no', 'one', 'two', 'three'][a], (0, 0))", ['three'], 3],
  ["text(if(a > 1, 'more', 'less') + ' than 1', (0, 0))", ['more than 1'], 2],
  ["text('${word}: ${a}', (0, 0))", ['less: 1']],
  ["text(['n = ${a}', 'm = ${2 * a}'][a], (0, 0))", ['m = 2']],
  ["{ text(s, (0, 0)) : s in ['a', 'b${a}'] }", ['a', 'b2'], 2],
  ["{ text(s + '${k}', (k, 0)) : s in ['a', 'b'], k in 1..a }", ['a1', 'a2', 'b1', 'b2'], 2],
  ["{ text(if(s == 'a', s + 'x', s), (0, 0)) : s in ['a', 'b'] }", ['ax', 'b']],
  ["{ text(['p', 'q', 'r'][k], (k, 0)) : k in 0..2, k != a }", ['p', 'r']],
  // Placeholders in different places (ticket 1930).
  ["text(if(a > 1, 'a is ${a}', 'small'), (0, 0))", ['a is 2'], 2],
  ["text(if(a > 1, 'a is ${a}', 'small'), (0, 0))", ['small']],
  ["text(if(a > 2, '${a}!', a > 1, 'two', '${a} and ${a + 1}'), (0, 0))", ['3!'], 3],
  ["text(if(a > 2, '${a}!', a > 1, 'two', '${a} and ${a + 1}'), (0, 0))", ['two'], 2],
  ["text(if(a > 2, '${a}!', a > 1, 'two', '${a} and ${a + 1}'), (0, 0))", ['1 and 2'], 1],
  ["text(['${a}', '${a} and ${a + 1}', 'x', '${a}${a}'][a], (0, 0))", ['1 and 2']],
  ["text(['${a}', '${a} and ${a + 1}', 'x', '${a}${a}'][a], (0, 0))", ['33'], 3],
  ["text('<' + if(a > 1, '${a}', '') + '> ${a}', (0, 0))", ['<> 1']],
  ["text('<' + if(a > 1, '${a}', word) + '>', (0, 0))", ['<2>'], 2],
  ["text('<' + if(a > 1, '${a}', word) + '>', (0, 0))", ['<less>'], 1],
  ["text(if(a > 1, '${word} ${a}', word), (0, 0))", ['more 2'], 2],
  ["text(if(a > 2, 'n', if(a > 1, '${a}', '${a}, ${-a}')), (0, 0))", ['1, -1']],
  ["{ text(if(k > a, 'big ${k}', 'no'), (k, 0)) : k in 1..3 }", ['no', 'big 2', 'big 3']],
  ["{ text(['${k}', 'b', '${a} ${k}'][k], (k, 0)) : k in 0..2 }", ['0', 'b', '1 2']],
  ["if(a > 1, text('${a}', (0, 0)), text('none', (0, 0)))", ['none']],
  ["text(if(a > 1, if(a > 2, 'x${a}', 'y'), '${a}z${a}'), (0, 0))", ['x3'], 3],
  ["text(if(a > 1, if(a > 2, 'x${a}', 'y'), '${a}z${a}'), (0, 0))", ['y'], 2],
  ["text(if(a > 1, if(a > 2, 'x${a}', 'y'), '${a}z${a}'), (0, 0))", ['1z1'], 1],
  // A number with no value shows as such only where it is chosen.
  ["text(if(a > 1, 'r = ${sqrt(1 - a)^0.5 / 0}', 'real'), (0, 0))", ['real']],
];
for (const [source, want, a] of texts) {
  test(`a string chosen when it runs: \`${source}\`${a === undefined ? '' : ` with a = ${a}`}`, t => {
    const r = run(source, undefined, [A, WORD], a);
    t.deepEqual(r.problems, []);
    t.deepEqual(r.texts, want);
    t.deepEqual(r.reference.texts, want, 'the reference kernels agree');
    t.end();
  });
}

test('two chosen strings compare by the text they hold', t => {
  const same = (a: number) =>
    run("{ text(s, (0, 0)) : s in ['no', 'one'] }", "if(s == ['no', 'one', 'no'][a], 1, 0)", [A], a)
      .opacity;
  t.deepEqual(
    [same(0), same(1), same(2)],
    [
      [1, 0],
      [0, 1],
      [1, 0],
    ]
  );
  t.end();
});

test('1930: strings with placeholders in different places, compared and read as colors', t => {
  const W = { id: 'w', source: "w := if(a > 1, 'p${a}', a > 0, 'q', '${a}${a}')" };
  const cases: [string, number, number][] = [
    ["w == 'q'", 1, 1],
    ["w == 'q'", 2, 0],
    ["w == 'p2'", 2, 1],
    ["w == 'p2'", 3, 0],
    ["w != 'p3'", 3, 0],
    ["w + '!' == 'p3!'", 3, 1],
    ["'(${w})' == '(q)'", 1, 1],
    ["w == if(a > 1, 'p${a}', 'r')", 2, 1],
    ["w == if(a > 1, 'p${a}', 'r')", 1, 0],
  ];
  for (const [condition, a, want] of cases) {
    const V = { id: 'v', source: `v := if(${condition}, 1, 0)` };
    const plain = run("text('${v}', (0, 0))", undefined, [A, W, V], a);
    t.deepEqual(plain.problems, [], condition);
    t.deepEqual(plain.texts, [String(want)], `${condition} at a = ${a}`);
    t.deepEqual(plain.reference.texts, [String(want)], 'the reference kernels agree');
  }
  const C = {
    id: 'k',
    source: "k := color(if(a > 1, 'hsl(${a}, 2%, 3%)', a > 0, 'rgb(1, ${100 * a}, 2)', 'red'))",
  };
  const r = compileProgram(
    {
      cells: [A, C, { id: 'c', source: 'circle((0, 0), 1)' }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
    [],
    'a color whose strings cannot be read one after another'
  );
  t.end();
});

test('1930: one curve or another, chosen when it runs', t => {
  const ends = (source: string, a: number, extra: CellInput[] = [A]) => {
    const input: ProgramInput = {
      cells: [...extra, { id: 'c', source }],
      axes: ['x', 'y'],
      complex: 'z',
    };
    const r = compileProgram(input, ctx);
    t.deepEqual(
      r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
      [],
      source
    );
    const plan = r.value.plan;
    const stage = plan.cells.c.stages.at(-1)!;
    const kernels = referenceKernels(plan, analyzeAndPlan(input, ctx).value.program, ctx);
    const [made, reference] = [
      createEvaluator(r.value, ctx),
      createEvaluatorFromKernels(plan, kernels),
    ].map(ev => {
      ev.setUniform(symbolId('def:a'), a);
      const { xs, ys } = ev.run(ev.all(), VIEW).sets[stage];
      return [xs[0], ys[0], xs.at(-1)!, ys.at(-1)!].map(v => Math.round(v * 1e4) / 1e4);
    });
    t.deepEqual(reference, made, 'the reference kernels agree');
    return made;
  };
  const arc = '{ (cos(t), 2 * t) : 0 <= t <= 1 }';
  const line = '{ (s, a * s) : 2 <= s <= a + 3 }';
  t.deepEqual(ends(`if(a > 1, ${arc}, ${line})`, 2), [1, 0, 0.5403, 2], 'the first');
  t.deepEqual(ends(`if(a > 1, ${arc}, ${line})`, 1), [2, 2, 4, 4], 'the second, over its interval');
  t.deepEqual(ends(`[${arc}, ${line}][a]`, 1), [2, 2, 4, 4], 'by an index');
  const C = { id: 'L', source: `L := [${arc}, ${line}]` };
  t.deepEqual(ends('L[a]', 0, [A, C]), [1, 0, 0.5403, 2], 'of a named list');
  t.end();
});
