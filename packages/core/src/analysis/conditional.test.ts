/**
 * Ticket 1061: the conditional `if(c, a, b)` (D45 B1–B5, B9), headless —
 * the name, elaboration onto `pick`, types, "no value", select, and a
 * constant condition folded away before anything is planned.
 */

import test from 'tape';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, Diagnostic } from './input.js';
import { children, statementRoots, type Node } from './ir.js';
import { nodeText } from './node-text.js';
import { codegenPlan } from '../compiler/stage-codegen.js';
import { CONDITIONAL_MESSAGES } from './conditional.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';

const registry = composeRegistry([]);
const ctx = { registry };
const VIEW = { ranges: { 'axis:x': [-4, 4], 'axis:y': [-3, 3] } } as ViewRanges;
const A: CellInput = { id: 'a', source: 'a := 1', slider: { min: -2, max: 2 } };

function run(cells: (CellInput | string)[]) {
  const list = cells.map((c, k) => (typeof c === 'string' ? { id: `c${k}`, source: c } : c));
  return analyzeAndPlan({ cells: list, axes: ['x', 'y'], complex: 'z' }, ctx);
}

type Run = ReturnType<typeof run>;

const notInfo = (r: Run) =>
  r.diagnostics
    .filter(d => d.severity !== 'info')
    .map(d => ({ severity: d.severity, phase: d.phase, cellId: d.cellId, message: d.message }));

const infos = (r: Run, cellId: string, phase: Diagnostic['phase']) =>
  r.diagnostics
    .filter(d => d.severity === 'info' && d.cellId === cellId && d.phase === phase)
    .map(d => d.message);

const reason = (r: Run, cellId: string) => infos(r, cellId, 'plan')[0];

/** Each call and pick a cell reads, through definitions: text → type and mode. */
function nodes(r: Run, cellId: string) {
  const { program } = r.value;
  const out = new Map<string, { type: string; mode?: string; rate?: string }>();
  const seen = new Set<unknown>();
  const visit = (n: Node<any>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.op === 'call' || n.op === 'pick') {
      out.set(nodeText(n, program.symbols), {
        type: n.ann.type,
        ...(n.ann.mode ? { mode: n.ann.mode } : {}),
        ...(n.ann.rate ? { rate: n.ann.rate.kind } : {}),
      });
    }
    if (n.op === 'ref') {
      const body = program.definitions.get(n.symbol);
      if (body) visit(body);
    }
    children(n).forEach(visit);
  };
  const stmt = program.cells.get(cellId);
  if (stmt) for (const root of statementRoots(stmt)) visit(root);
  return out;
}

/** What a plan runs: each stage's kind and its generated code. */
function code(r: Run) {
  const c = codegenPlan(r.value.plan, r.value.program, ctx);
  return {
    stages: r.value.plan.stages.map(s => s.kind),
    cells: Object.fromEntries(
      Object.entries(r.value.plan.cells).map(([id, cell]) => [id, cell.drawing.drawable.kind])
    ),
    code: JSON.stringify(c.value.code),
  };
}

test('if: a language function a library cannot define, and a cell can shadow', t => {
  const lib: MultiTargetLibrary = {
    name: 'mine',
    priority: 10,
    operations: [
      {
        name: 'if',
        signatures: [
          {
            argTypes: ['real', 'real', 'real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: () => 0 } },
          },
        ],
      },
    ],
  };
  t.throws(
    () => composeRegistry([lib]),
    /"if" is the language function if\(c, a, b\), registered by library "mine"/
  );

  const shadow = run(['if(x) := x', 'y = if(1)']);
  t.deepEqual(
    shadow.diagnostics
      .filter(d => d.severity !== 'info')
      .map(d => [d.severity, d.phase, d.cellId, d.code]),
    [['warning', 'resolve', 'c0', 'name-replaced']]
  );

  const arity = run(['y = if(x > 0)']);
  t.deepEqual(
    notInfo(arity).map(d => [d.phase, d.message]),
    [['type', CONDITIONAL_MESSAGES.arity]]
  );
  t.equal(CONDITIONAL_MESSAGES.arity, '`if` takes a condition and a value, as in `if(x > 0, x)`');
  t.end();
});

test('D45 worked examples 1 to 5: type, realness, algorithm, diagnostics', t => {
  const one = run(['y = if(x < 0, -x, x^2)']);
  t.deepEqual(notInfo(one), [], '1: no problem');
  t.deepEqual(nodes(one, 'c0').get('if(x < 0, -x, x ** 2)'), { type: 'real', rate: 'sample' });
  t.equal(reason(one, 'c0'), '`y = …` with a real right-hand side in x; piecewise in 2 pieces');

  const two = run(['y = if(abs(x) <= 1, sqrt(1 - x^2))']);
  t.deepEqual(notInfo(two), [], '2: no problem');
  t.deepEqual(
    nodes(two, 'c0').get('sqrt(1 - x ** 2)'),
    { type: 'real', mode: 'real-or-nan', rate: 'sample' },
    '2: sqrt is case B'
  );
  t.ok(
    infos(two, 'c0', 'type').includes(
      '`if(abs(x) <= 1, sqrt(1 - x^2))` has no value where `abs(x) <= 1` is false; those points are not drawn'
    ),
    "2: B9's info"
  );
  t.equal(
    reason(two, 'c0'),
    '`y = …` with a real right-hand side in x, drawn where it is real; computed where `abs(x) <= 1`'
  );

  const three = run(['y = if(x >= 0, sqrt(x), -sqrt(-x))']);
  t.deepEqual(notInfo(three), [], '3: no problem');
  const n3 = nodes(three, 'c0');
  t.equal(n3.get('sqrt(x)')?.mode, 'real-or-nan', '3: sqrt(x) case B');
  t.equal(n3.get('sqrt(-x)')?.mode, 'real-or-nan', '3: sqrt(-x) case B');
  t.equal(n3.get('if(x >= 0, sqrt(x), -sqrt(-x))')?.type, 'real');
  t.deepEqual(
    infos(three, 'c0', 'type').filter(m => m.includes('has no value')),
    [],
    '3: every branch has a value'
  );

  const four = run(['f(x) := if(x < -1, -1, x < 1, x, 1)', 'y = f(x)', 'y = f(x)^3']);
  t.deepEqual(notInfo(four), [], '4: no problem');
  t.equal(reason(four, 'c1'), '`y = …` with a real right-hand side in x; piecewise in 3 pieces');
  t.equal(
    four.value.plan.cells.c2.drawing.drawable.kind,
    four.value.plan.cells.c1.drawing.drawable.kind
  );
  t.ok(
    code(four).code.includes('-1') && !/complex|cpow|cmul/.test(code(four).code),
    '4: real code'
  );

  const five = run(['y = if(0 <= x <= 2, x * (2 - x))']);
  t.deepEqual(notInfo(five), [], '5: no problem');
  t.equal(
    reason(five, 'c0'),
    '`y = …` with a real right-hand side in x; computed where `0 <= x <= 2`'
  );
  t.ok(
    infos(five, 'c0', 'type').includes(
      '`if(0 <= x <= 2, x * (2 - x))` has no value where `0 <= x <= 2` is false; those points are not drawn'
    )
  );
  t.end();
});

test('D45 worked examples 12 and 19: no value is read through a slider and a definition', t => {
  const twelve = run([A, '(a, if(a > 0, sqrt(a)))']);
  const plain = run([A, '(a, sqrt(a))']);
  t.deepEqual(notInfo(twelve), [], '12: no problem');
  t.deepEqual(
    nodes(twelve, 'c1').get('sqrt(a)'),
    nodes(plain, 'c1').get('sqrt(a)'),
    '12: sqrt as in (a, sqrt(a)) (no narrowing)'
  );
  t.equal(nodes(twelve, 'c1').get('if(a > 0, sqrt(a))')?.rate, 'uniform');
  t.equal(twelve.value.plan.cells.c1.emptiedBy, undefined, '12: no "emptied" warning');
  t.ok(
    infos(twelve, 'c1', 'type').includes(
      '`if(a > 0, sqrt(a))` has no value where `a > 0` is false; those points are not drawn'
    )
  );

  // A slot that may have no value is not "emptied by a slider" (B9).
  t.ok(run([A, 'y = x + sqrt(a)']).value.plan.cells.c1.emptiedBy?.length, 'sqrt(a) empties');
  t.equal(run([A, 'y = x + if(a > 0, sqrt(a))']).value.plan.cells.c1.emptiedBy, undefined);

  const nineteen = run(['g := if(x > 0, log(x))', 'y = g', 'y = 2 * g']);
  t.deepEqual(notInfo(nineteen), [], '19: no problem');
  t.deepEqual(nodes(nineteen, 'c1').get('log(x)'), {
    type: 'real',
    mode: 'real-or-nan',
    rate: 'sample',
  });
  for (const cell of ['c1', 'c2']) {
    t.ok(
      infos(nineteen, cell, 'type').includes(
        '`if(x > 0, log(x))` has no value where `x > 0` is false; those points are not drawn'
      ),
      `19: no value flows through g into ${cell}`
    );
  }
  t.end();
});

test('D45 worked examples 21 to 23: the type errors, located', t => {
  const at = (r: Run) =>
    r.diagnostics
      .filter(d => d.severity === 'error')
      .map(d => ({ phase: d.phase, code: d.code, range: d.range }));
  t.deepEqual(at(run(['y = if(x, 1, 2)'])), [
    {
      phase: 'type',
      code: 'condition-needed',
      range: [7, 8],
    },
  ]);
  t.deepEqual(at(run(['y = if(x > 0, 1, x < -1)'])), [
    {
      phase: 'type',
      code: 'choice-values',
      range: [17, 23],
    },
  ]);
  t.deepEqual(at(run(['y = sum(if(k > 2, k), k in 1..5)'])), [
    {
      phase: 'type',
      code: 'choice-values',
      range: [8, 20],
    },
  ]);
  t.deepEqual(at(run(['y = sum(if(k > 2, k, 0), k in 1..5)'])), [], 'with a last value it is fine');
  t.end();
});

test('a constant condition is folded away before anything is planned', t => {
  t.deepEqual(
    code(run(['y = if(2 > 1, sin(x), cos(x))'])),
    code(run(['y = sin(x)'])),
    'if(2 > 1, sin(x), cos(x)) plans as sin(x)'
  );
  t.deepEqual(
    code(run(['y = if(2 < 1, sin(x), cos(x))'])),
    code(run(['y = cos(x)'])),
    'the other branch'
  );
  t.deepEqual(
    code(run(['n := 5', 'y = if(n > 3, sin(x), cos(x))'])),
    code(run(['n := 5', 'y = sin(x)'])),
    'through a definition that folds'
  );
  t.deepEqual(
    code(run(['if(2 > 1, sin(x * y), cos(x * y))'])),
    code(run(['sin(x * y)'])),
    'a field: the same WGSL'
  );
  t.equal(reason(run(['y = if(2 > 1, sin(x), cos(x))']), 'c0'), reason(run(['y = sin(x)']), 'c0'));

  // The dropped branch is still checked.
  t.deepEqual(
    run(['y = if(2 > 1, sin(x), cos(x) + true)'])
      .diagnostics.filter(d => d.severity !== 'info')
      .map(d => [d.phase, d.code]),
    [['type', 'number-needed']],
    'a type error in the dropped branch'
  );
  t.deepEqual(
    notInfo(run(['y = if(2 > 1, sin(x), cos(x) + q)'])).map(d => d.phase),
    ['resolve'],
    'a name error in the dropped branch'
  );
  t.end();
});

test('values of other types (B2, B3): tuples, drawings, strings and colors', t => {
  const point = run([A, 'if(a > 0, (1, 2), (-1, 0))']);
  t.deepEqual(notInfo(point), [], 'a tuple, componentwise');
  t.equal(
    reason(point, 'c1'),
    'a point (a pair of real values that follow a); piecewise in 2 pieces'
  );

  const drawing = run(['if(2 > 1, circle((0, 0), 1), polygon([(0, 0), (1, 0), (0, 1)]))']);
  t.deepEqual(notInfo(drawing), [], 'a constant choice of drawings');
  t.equal(reason(drawing, 'c0'), 'a circle with center (0, 0) and radius 1');

  const sameKind = run([A, 'if(a > 0, circle((0, 0), 1), circle((1, 1), 2))']);
  t.deepEqual(notInfo(sameKind), [], 'drawings of one kind, by a slider');

  const strings = run(['s := if(2 > 1, "ab", "c")', 'text(s, (0, 0))']);
  t.deepEqual(notInfo(strings), [], 'a constant choice of strings');
  t.equal(reason(strings, 'c0'), 'defines s, a string; definitions are not drawn');

  const color = run(['c := if(2 > 1, rgb(1, 0, 0), rgb(0, 0, 1))']);
  t.deepEqual(notInfo(color), [], 'a constant choice of colors');
  t.equal(reason(color, 'c0'), 'defines c, a color; definitions are not drawn');
  const property = run([
    'n := 5',
    {
      id: 'd',
      source: 'circle((0, 0), 1)',
      colors: ['color'],
      display: { color: 'if(n > 1, rgb(1, 0, 0), rgb(0, 0, 1))' },
    } as CellInput,
  ]);
  t.deepEqual(notInfo(property), [], 'a color property');

  // A boolean branch with no value is `false`.
  t.deepEqual(notInfo(run(['b := if(x > 0, x > 1)', 'y = if(b, 1, 2)'])), []);
  t.end();
});

test('what is not supported yet is a limit, never a type error', t => {
  const limits = (cells: (CellInput | string)[]) =>
    run(cells)
      .diagnostics.filter(d => d.severity === 'error')
      .map(d => d.code);
  t.deepEqual(limits([A, '[if(a > 0, circle((0, 0), 1), polygon([(0, 0), (1, 0), (0, 1)]))]']), [
    'not-supported',
  ]);
  t.deepEqual(limits(["s := if(x > 0, 'a', 'b${x}')"]), ['not-supported']);
  t.deepEqual(
    limits([
      A,
      {
        id: 'd',
        source: 'circle((0, 0), 1)',
        colors: ['color'],
        display: { color: 'if(a > 0, rgb(1, 0, 0), rgb(0, 0, 1))' },
      } as CellInput,
    ]),
    [],
    'two colors are chosen between'
  );
  t.deepEqual(limits([A, 'if(a > 0, polygon([ (t, t^2) : t in 0..3 ]))']), ['not-supported']);
  // A missing last value per pixel runs since ticket 1062.
  t.deepEqual(limits(['if(x^2 + y^2 < 4, sqrt(x * y))']), []);
  t.deepEqual(limits(['if(abs(z) < 1, z^2)']), []);
  t.deepEqual(limits(['if(x^2 + y^2 < 4, sqrt(x * y), 0)']), [], 'with a last value it runs');

  // A string or a list has no "no value" (B2): the last value must be written.
  const missing = run(['s := if(2 > 1, "a")']);
  t.deepEqual(
    missing.diagnostics.filter(d => d.severity === 'error').map(d => [d.phase, d.code]),
    [['type', 'choice-values']]
  );
  t.end();
});

test('2057: a drawing or a color with no last value', t => {
  const value = (a: number): CellInput => ({
    id: 'a',
    source: `a := ${a}`,
    slider: { min: -1, max: 1 },
  });
  const count = (source: string, a: number) => {
    const r = compileProgram(
      { cells: [value(a), { id: 'f', source }], axes: ['x', 'y'], complex: 'z' },
      ctx
    );
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error'),
      [],
      `${source}: plans`
    );
    const ev = createEvaluator(r.value, ctx);
    const out = ev.run(ev.all(), VIEW);
    return { values: Object.values(out.drawings ?? {})[0].values.length, r };
  };
  for (const [source, size] of [
    ['if(a > 0, circle((0, 0), 1))', 3],
    ['if(a > 0, polygon([(0, 0), (1, 0), (0, 1)]))', 6],
    ["if(a > 0, text('hi', (0, 0)))", 2],
    ['if(a > 0, segment((0, 0), (1, 1)))', 4],
  ] as const) {
    t.equal(count(source, 1).values, size, `${source}: drawn at a = 1`);
    t.equal(count(source, -1).values, 0, 'and not at a = -1');
  }
  t.ok(
    count('if(a > 0, circle((0, 0), 1))', 1).r.diagnostics.some(d =>
      d.message.endsWith('has no value where `a > 0` is false; it is not drawn then')
    ),
    "B9's info"
  );
  t.equal(count('{ if(k > 2, circle((k, 0), 1)) : k in 1..4 }', 1).values, 6, 'a set: two of 4');

  const colored = (a: number) => {
    const color = "if(a > 0, color('red'))";
    const cell = { id: 'f', source: 'circle((0, 0), 1)', colors: ['color'], display: { color } };
    const r = compileProgram({ cells: [value(a), cell], axes: ['x', 'y'], complex: 'z' }, ctx);
    const ev = createEvaluator(r.value, ctx);
    ev.run(ev.all(), VIEW);
    return ev.color('f', 'color');
  };
  t.deepEqual(colored(1), [1, 0, 0, 1], 'a color, where it holds');
  t.equal(colored(-1), null, 'undefined where it does not');
  t.end();
});

test('ticket 2147: functions that reach one `if` through different calls are checked apart', t => {
  // Each function is checked once with placeholder arguments. A condition
  // decided in that check leaves its branches to be typed, and they were
  // kept by node ids that every function counted from the same start.
  const r = run([
    'K := [0, 0, 0, 3, 5, 7, 10, 10, 10]',
    'N0(a, s) := if(K[a] <= s, 1, 0)',
    'N1(b, t) := t * N0(b + 1, t)',
    'N2(c, v) := v * N1(c + 1, v)',
    'y = N2(3, x)',
  ]);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
    []
  );
  t.end();
});

/** What cell `out` draws at each value of the slider `a`: kind and numbers, the finite ones only. */
function drawnAt(source: string, values: readonly number[], more: string[] = []) {
  const { diagnostics, value } = compileProgram(
    {
      cells: [
        { ...A, slider: { min: -5, max: 5 } },
        ...more.map((m, k) => ({ id: `m${k}`, source: m })),
        { id: 'out', source },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const problems = diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
  const ev = createEvaluator(value, ctx);
  ev.run(ev.all(), VIEW);
  const stages = value.plan.cells.out.stages;
  const shown = values.map(a => {
    ev.setUniform('def:a' as Parameters<typeof ev.setUniform>[0], a);
    const r = ev.run(ev.all(), VIEW);
    return stages.flatMap(id => {
      const set = r.sets[id];
      if (set) {
        return [...set.xs]
          .map((x, i) => [set.ys[i], x].reverse())
          .filter(p => p.every(Number.isFinite))
          .map(p => `point ${p}`);
      }
      const d = r.drawings[id];
      if (!d) return [];
      return Array.from({ length: d.starts.length - 1 }, (_, k) => {
        const numbers = [...d.values.slice(d.starts[k], d.starts[k + 1])];
        return `${d.drawing} ${numbers}`;
      }).filter(text => !/NaN/.test(text) && / ./.test(text));
    });
  });
  const codes = JSON.stringify(Object.values(value.code).filter(c => c?.kind === 'wgsl'));
  return { problems, shown, codes };
}

test('2056, 1930: a drawing of one kind or another, chosen when it runs', t => {
  const triangle = 'polygon([(0, 0), (1, 0), (0, 1)])';
  const square = 'polygon([(0, 0), (1, 0), (1, 1), (0, 1)])';
  const circle = ['circle 0,0,1'];
  const tri = ['polygon 0,0,1,0,0,1'];
  const choices: [string, number[], string[][], string[]?][] = [
    [`if(a > 0, circle((0, 0), 1), ${triangle})`, [1, -1], [circle, tri]],
    [
      `if(a > 0, circle((0, 0), 1), a < -2, circle((0, 0), 2), ${triangle})`,
      [1, -3, -1],
      [circle, ['circle 0,0,2'], tri],
    ],
    // With no last value: nothing where no condition holds.
    [`if(a > 1, circle((0, 0), 1), a > 0, ${triangle})`, [2, 1, -1], [circle, tri, []]],
    [
      `[circle((0, 0), 1), ${triangle}, circle((2, 2), 3)][a]`,
      [0, 1, 2, 3, 0.5],
      [circle, tri, ['circle 2,2,3'], [], []],
    ],
    // Named, and a choice of choices.
    ['c', [1, -1], [circle, tri], [`c := if(a > 0, circle((0, 0), 1), ${triangle})`]],
    [
      `if(a > 2, c, ${square})`,
      [3, 1],
      [circle, ['polygon 0,0,1,0,1,1,0,1']],
      [`c := if(a > 0, circle((0, 0), 1), ${triangle})`],
    ],
  ];
  for (const [source, at, want, more] of choices) {
    const { problems, shown } = drawnAt(source, at, more);
    t.deepEqual(problems, [], `${source}: no problems`);
    at.forEach((a, k) => t.deepEqual(shown[k], want[k], `${source} at a = ${a}`));
  }
  const r = run([A, `if(a > 0, circle((0, 0), 1), ${triangle})`]);
  t.equal(
    reason(r, 'c1'),
    'a polygon or a circle, the one chosen; it follows a; piecewise in 2 pieces'
  );
  t.end();
});

test('2056: lists and sets of different lengths, chosen when it runs', t => {
  const two = ['point 1,2', 'point 3,4'];
  const cases: [string, number[], string[][]][] = [
    ['if(a > 0, [(1, 2), (3, 4)], [(5, 6)])', [1, -1], [two, ['point 5,6']]],
    ['if(a > 0, {(1, 2), (3, 4)}, {(5, 6)})', [1, -1], [two, ['point 5,6']]],
    ['if(a > 0, [(1, 2), (3, 4)], [])', [1, -1], [two, []]],
    ['[[(1, 2), (3, 4)], [(5, 6)]][a]', [0, 1, 2], [two, ['point 5,6'], []]],
    ['(if(a > 0, {1, 2}, {3}), 0)', [1, -1], [['point 1,0', 'point 2,0'], ['point 3,0']]],
    [
      '{ (p, 1) : p in if(a > 0, [1, 2], [3]) }',
      [1, -1],
      [['point 1,1', 'point 2,1'], ['point 3,1']],
    ],
    [
      '(sum(if(a > 0, [1, 2], [3])), length(if(a > 0, [1, 2], [3])))',
      [1, -1],
      [['point 3,2'], ['point 3,1']],
    ],
    [
      '(if(a > 0, [1, 2], [3])[0], max(if(a > 0, [1, 2], [3])))',
      [1, -1],
      [['point 1,2'], ['point 3,3']],
    ],
    [
      'if(a > 0, [circle((0, 0), 1), circle((1, 1), 2)], [circle((3, 3), 3)])',
      [1, -1],
      [['circle 0,0,1', 'circle 1,1,2'], ['circle 3,3,3']],
    ],
  ];
  for (const [source, at, want] of cases) {
    const { problems, shown } = drawnAt(source, at);
    t.deepEqual(problems, [], `${source}: no problems`);
    at.forEach((a, k) => t.deepEqual(shown[k], want[k], `${source} at a = ${a}`));
  }
  const r = run([A, 'if(a > 0, [(1, 2), (3, 4)], [(5, 6)])']);
  t.match(
    reason(r, 'c1') ?? '',
    /^a list of points, one per member of if\(a > 0, /,
    reason(r, 'c1')
  );
  t.end();
});
