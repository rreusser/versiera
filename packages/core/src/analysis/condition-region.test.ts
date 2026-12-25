/**
 * Ticket 1005 (D43 R7, D54 §1, D68 L5): a condition that reads the axes
 * is a region, whatever it is made of and however it is named, and
 * `{ (x, y) : c }` is the region `c`.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { codegenPlan, type StageCode } from '../compiler/stage-codegen.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput } from './input.js';
import { statementRoots, type Node } from './ir.js';
import { nodeText } from './node-text.js';
import { regionEdges, type Kept } from './region-edges.js';
import type { Capable } from './capability.js';

type Wgsl = Extract<StageCode, { kind: 'wgsl' }>;

function plan(source: string, others: readonly string[] = [], cell: Partial<CellInput> = {}) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary({
    name: 'js-only',
    operations: [
      {
        name: 'special',
        signatures: [1, 2].map(n => ({
          argTypes: Array.from({ length: n }, () => 'real' as const),
          returnType: 'real' as const,
          targets: { 'js-eval': { type: 'inline', emit: ([a]: string[]) => a } },
        })),
      },
    ],
  } as unknown as Parameters<OperationRegistry['registerLibrary']>[0]);
  const ctx = { registry };
  const { value, diagnostics } = analyzeAndPlan(
    {
      cells: [
        { id: 'c', source, ...cell },
        ...others.map((s, k) => ({
          id: `d${k}`,
          source: s,
          ...(/^\w+ := [\d.]+$/.test(s) ? { slider: { min: 0, max: 9 } } : {}),
        })),
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const generated = codegenPlan(value.plan, value.program, ctx);
  const { drawing, stages } = value.plan.cells.c;
  const id = stages.find(s => value.plan.stages.some(x => x.id === s && x.kind === 'gpu-field'));
  return {
    program: value.program,
    kind: drawing.drawable.kind,
    type: drawing.displayType,
    code: id === undefined ? undefined : (generated.value.code[id] as Wgsl),
    stage: value.plan.stages.find(s => s.id === id),
    problems: [...diagnostics, ...generated.diagnostics].filter(d => d.severity !== 'info'),
  };
}

test('1005: a condition that reads the axes is a region', t => {
  const cases: [string, string[]][] = [
    ['y < x', []],
    ['x < 1', []],
    ['x^2 + y^2 < 1 && y > 0', []],
    ['x < 0 || y < 0', []],
    ['!(abs(x) < 1)', []],
    ['-1 < x < 1', []],
    ['if(x < 0, y < x^2, y < 1)', []],
    ['x^2 + y^2 < 1 && y > x', []],
    ['inside', ['inside := x^2 + y^2 < 1']],
    ['inside(x, y)', ['inside(u, v) := u^2 + v^2 < 1']],
    ['y < special(x)', []],
    ['x < a', ['a := 2']],
  ];
  for (const [source, others] of cases) {
    const r = plan(source, others);
    t.equal(r.kind, 'condition-region', source);
    t.equal(r.type, 'region', `${source}: drawn as a region`);
    t.ok(r.code?.region, `${source}: has its shader`);
    t.deepEqual(
      r.problems.map(p => p.message),
      [],
      `${source}: no problem`
    );
  }
  t.equal(plan('inside := y < x').kind, 'none', 'a definition is not drawn');
  const constant = plan('a < 3', ['a := 2']);
  t.equal(constant.kind, 'none', 'one that reads no axis draws nothing');
  t.deepEqual(constant.problems, [], 'and is no error');
  t.end();
});

test('1005: the sides of a condition, and how they combine', t => {
  const region = (source: string, others: string[] = []) => {
    const { code } = plan(source, others);
    const combine = /_combine\(s: [^)]*\) -> f32 \{\s*return ([^;]*);/.exec(code!.module)![1];
    return { ...code!.region!, combine };
  };
  t.deepEqual(region('y < x'), { sides: 1, jumps: false, combine: 's[0]' });
  t.equal(region('x < 0 || y < 0').combine, 'min(s[0], s[1])', '|| is the lesser');
  t.equal(
    region('!(x < 0) && y < 0').combine,
    'max((-s[0]), s[1])',
    '&& the greater, ! the negative'
  );
  t.equal(region('0 < x < 1').sides, 2, 'a chain is its comparisons');
  t.equal(region('c', ['c := x < 1 && y < 1']).sides, 2, 'a name is what it stands for');
  for (const smooth of ['y < x^2', 'y < sin(x)', 'x^2 + y^2 < a', 'abs(x) + abs(y) < 1']) {
    t.notOk(region(smooth, ['a := 2']).jumps, `${smooth}: its edge is where a side is 0`);
  }
  for (const broken of ['y < floor(x)', 'x/(x - 1) < 2', 'y < sqrt(x)', 'tan(x*y) < 1']) {
    t.ok(region(broken).jumps, `${broken}: it may change elsewhere`);
  }
  t.end();
});

test('1005: a side that is undefined makes its own comparison false', t => {
  const { code } = plan('y < sqrt(x) || x < -1');
  const side = (k: number) => new RegExp(`_side_${k}\\(p[^{]*\\{([^}]*)\\}`).exec(code!.module)![1];
  t.match(side(0), /select\(3\.4028234e38/, 'the square root is marked where it is not real');
  t.doesNotMatch(side(1), /select/, 'the other side is not');
  t.end();
});

test('1005: a slider in a condition is a uniform', t => {
  const { code } = plan('x < a && a > 1', ['a := 2']);
  t.ok(code!.uniformLayout.fields.length > 0, 'it reads the slider');
  t.equal(
    plan('x < a && a > 1', ['a := 3']).code!.module,
    code!.module,
    'its value is not in the text'
  );
  t.end();
});

test('1005: { (x, y) : c } is the region c (D68 L5)', t => {
  const same: [string, string][] = [
    ['{ (x, y) : x^2 + y^2 < 1 }', 'x^2 + y^2 < 1'],
    ['{ (x, y) : y < x, x > 0 }', 'y < x && x > 0'],
    ['{ (x, y) : 0 <= x < 1 }', '0 <= x < 1'],
    ['{ (x, y) : 0 <= x <= 1, y < x }', '0 <= x <= 1 && y < x'],
    ['{ z : abs(z) < 1 }', 'abs(z) < 1'],
  ];
  for (const [set, condition] of same) {
    const r = plan(set);
    t.equal(r.kind, 'condition-region', set);
    t.equal(r.code?.module, plan(condition).code!.module, `${set}: the same shader`);
    t.deepEqual(r.problems, [], `${set}: no problem`);
  }
  t.equal(plan('D', ['D := { (x, y) : y < x }']).kind, 'condition-region', 'named');
  t.equal(plan('{ (x, y) : x^2 + y^2 = 1 }').kind, 'implicit-curve', 'an equation is its curve');
  t.equal(
    plan('{ (x, y) : 0 <= x <= 1, 0 <= y <= x }').kind,
    'parametric-region',
    'with both ranges, the image of the parameters'
  );
  t.equal(plan('{ (x^2, y) : y < x }').problems[0]?.code, 'not-supported', 'a mapped point');
  const own = plan('{ (p, q) : p < q }', [], { axes: ['p', 'q'] });
  t.equal(own.kind, 'condition-region', "the cell's own axes");
  t.end();
});

test('2787: `==` is a test, and gives no region', t => {
  for (const source of ['x == 1', 'x != 1', 'x == 1 && y > 0', '!(x^2 == y)']) {
    t.deepEqual(
      plan(source).problems.map(p => p.code),
      ['equality-region'],
      source
    );
  }
  t.end();
});

test('1005: what a region cannot do yet is a limit', t => {
  const limits = (source: string, cell: Partial<CellInput> = {}) =>
    plan(source, [], cell).problems.map(p => [p.code, p.limit]);
  t.deepEqual(
    limits('special(x, y) < 1'),
    [['not-supported', 'region-function']],
    'a function of both axes with no shader code'
  );
  t.end();
});

test('1005, 2787: a fill color varies over the plane, over a range written or fitted', t => {
  const cases = ['normalize(x, -1, 1)', 'normalize(x)', 'centered(x)'].flatMap(scaled =>
    [false, true].map(boundaryLines => ({ scaled, boundaryLines }))
  );
  for (const { scaled, boundaryLines } of cases) {
    const r = plan('y < x', [], {
      // Dashed: the color is still the shader's, not its boundary's.
      boundaryLines,
      display: { 'region-fill-color': `colormap(${scaled}, 'viridis')` },
      colors: ['region-fill-color'],
      perSample: { 'condition-region': ['region-fill-color'] },
    });
    t.deepEqual(r.problems, [], `${scaled}: no problem`);
    t.ok(
      r.code?.colors?.some(c => c.property === 'region-fill-color'),
      `${scaled}: in the shader`
    );
  }
  t.end();
});

/** Conditions of three comparisons that read some of their parts more than once. */
const SHARED: [string, string[]][] = [
  ['x < 0 && y < 0 || !(x < 0) && x + y < 0', []],
  ['(p && !q) || (!p && q)', ['p := x < 0 || y < 0', 'q := x + y < 0']],
  ['(p && x + y < 0) || (p && y < 0)', ['p := x < 0']],
  ['!p && (q || p)', ['p := x < 0 && y < 0', 'q := x + y < 0']],
  ['r && !p || q && r', ['p := x < 0', 'q := y < 0', 'r := !(x + y < 0 && p)']],
];

/** Every way three comparisons can come out, by their text. */
const OUTCOMES = Array.from({ length: 8 }, (_, bits) => ({
  'x < 0': (bits & 1) > 0,
  'y < 0': (bits & 2) > 0,
  'x + y < 0': (bits & 4) > 0,
})) as Record<string, boolean>[];

/** Whether a condition holds, given how its comparisons come out. */
function holds(n: Node<Capable>, r: ReturnType<typeof plan>, outcome: Record<string, boolean>) {
  const visit = (c: Node<Capable>): boolean => {
    if (c.op === 'ref') return visit(r.program.definitions.get(c.symbol)!);
    if (c.op === 'not') return !visit(c.arg);
    if (c.op === 'and') return c.terms.every(visit);
    if (c.op === 'or') return c.terms.some(visit);
    const text = nodeText(c, r.program.symbols);
    if (!(text in outcome)) throw new Error(`no outcome for ${text}`);
    return outcome[text];
  };
  return visit(n);
}

test('2815: a condition with shared parts combines as it reads', t => {
  for (const [source, others] of SHARED) {
    const r = plan(source, others);
    const root = statementRoots(r.program.cells.get('c')!)[0] as Node<Capable>;
    const module = r.code!.module;
    const body = /_combine\(s: [^)]*\) -> f32 \{([^}]*)\}/.exec(module)![1];
    const combine = new Function('s', 'min', 'max', body.replace(/\blet\b/g, 'const')) as (
      s: number[],
      min: typeof Math.min,
      max: typeof Math.max
    ) => number;
    // A comparison written twice is two sides; a name for one is one, however often it is read.
    const count = others.length === 0 ? 4 : 3;
    t.equal(r.code!.region!.sides, count, `${source}: ${count} sides`);
    // Which comparison each side is: the operands are the only text in its function.
    const sides = Array.from({ length: count }, (_, k) => {
      const text = new RegExp(`_side_${k}\\(p[^{]*\\{([^}]*)\\}`).exec(module)![1];
      const [x, y] = [/p\.x/.test(text), /p\.y/.test(text)];
      return x && y ? 'x + y < 0' : x ? 'x < 0' : 'y < 0';
    });
    const wrong = OUTCOMES.filter(o => {
      const distance = combine(
        sides.map(side => (o[side] ? -1 : 1) * (side.length + Number(side[0] === 'x'))),
        Math.min,
        Math.max
      );
      return distance < 0 !== holds(root, r, o);
    });
    t.deepEqual(wrong, [], `${source}: negative exactly where it holds`);
  }
  t.end();
});

test('2815: a shared comparison is one edge, kept where it decides', t => {
  for (const [source, others] of SHARED) {
    const r = plan(source, others);
    const { symbols, definitions } = r.program;
    const root = statementRoots(r.program.cells.get('c')!)[0] as Node<Capable>;
    const edges = regionEdges(root, symbols, s => definitions.get(s));
    t.equal(edges.length, others.length === 0 ? 4 : 3, `${source}: an edge for each side`);
    const kept = (k: Kept, o: Record<string, boolean>): boolean =>
      typeof k === 'boolean'
        ? k
        : 'id' in k
          ? holds(k, r, o)
          : 'not' in k
            ? !kept(k.not, o)
            : k.op === 'and'
              ? k.terms.every(c => kept(c, o))
              : k.terms.some(c => kept(c, o));
    const textOf = (e: (typeof edges)[number]) =>
      (e.sides as readonly Node<Capable>[]).map(n => nodeText(n, symbols)).join(' < ');
    for (const side of new Set(edges.map(textOf))) {
      const places = edges.filter(e => textOf(e) === side);
      // On the curve the comparison may be either: where that changes the whole, it is an edge.
      const wrong = OUTCOMES.filter(o => {
        const [on, off] = [true, false].map(v => holds(root, r, { ...o, [side]: v }));
        return (
          on !== off &&
          !places.some(e => kept(e.kept, o) || kept(e.kept, { ...o, [side]: !o[side] }))
        );
      });
      t.deepEqual(wrong, [], `${source}: no part of the edge of ${side} is missing`);
    }
  }
  t.end();
});
