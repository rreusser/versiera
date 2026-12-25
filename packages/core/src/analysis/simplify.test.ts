import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/main.js';
import { analyze, analyzeAndPlan } from './analyze.js';
import { fold } from './fold.js';
import type { CellInput } from './input.js';
import { simplifyProgram } from './simplify.js';
import { symbolId } from './symbols.js';
import { children, statementRoots, type Node } from './ir.js';

const ctx = { registry: composeRegistry() };

function input(cells: Record<string, string> | CellInput[], simplify?: boolean) {
  return {
    cells: Array.isArray(cells)
      ? cells
      : Object.entries(cells).map(([id, source]) => ({ id, source })),
    axes: ['x', 'y'],
    complex: 'z',
    ...(simplify === undefined ? {} : { options: { simplify } }),
  };
}

const bodyText = (cells: Record<string, string>, cellId: string, simplify?: boolean) => {
  const { plan } = analyzeAndPlan(input(cells, simplify), ctx).value;
  const stage = plan.stages.find(s => 'cellId' in s && s.cellId === cellId && 'expr' in s);
  return stage && 'expr' in stage ? plan.nodes[stage.expr].text : undefined;
};

test('simplifyProgram: runs by default and is off with simplify: false', t => {
  t.equal(bodyText({ c: 'y = x * x + 0 * x' }, 'c'), 'x ** 2', 'on by default');
  t.equal(bodyText({ c: 'y = x * x + 0 * x' }, 'c', true), 'x ** 2', 'on with true');
  t.equal(bodyText({ c: 'y = x * x + 0 * x' }, 'c', false), 'x * x + 0 * x', 'off: as written');
  t.end();
});

test('simplifyProgram: a rewritten root keeps its id, origin and drawing', t => {
  const folded = fold(analyze(input({ c: 'x * y * x' }), ctx).value, ctx).value;
  const out = simplifyProgram(folded, ctx).value;
  const before = folded.cells.get('c');
  const after = out.cells.get('c');
  if (before?.form !== 'expression' || after?.form !== 'expression') {
    t.fail('an expression cell');
    return t.end();
  }
  t.equal(after.body.id, before.body.id, 'the root keeps its id');
  t.deepEqual(after.body.origin, before.body.origin, 'and its origin');
  t.equal(after.body.op, 'product', 'x * y * x is x ** 2 * y');
  t.notEqual(after.body.hash, before.body.hash, 'rewritten');
  t.equal(after.body.ann.type, 'real', 're-typed');
  t.deepEqual(out.drawings, folded.drawings, 'the drawing is carried over');
  t.deepEqual(simplifyProgram(folded, ctx).diagnostics, [], 'no diagnostics');
  t.end();
});

test('simplifyProgram: a tree the CAS leaves alone is the same program', t => {
  const folded = fold(analyze(input({ c: 'sin(x) * y' }), ctx).value, ctx).value;
  t.equal(simplifyProgram(folded, ctx).value, folded, 'nothing to do, the same object');
  t.end();
});

test('simplifyProgram: a rewrite that changes the type is put back', t => {
  // `z - z` would become the real literal 0; the cell's value is complex.
  const on = bodyText({ c: 'z - z + 0 * z' }, 'c');
  t.equal(on, bodyText({ c: 'z - z + 0 * z' }, 'c', false), 'kept as written');
  t.end();
});

test('simplifyProgram: a slider stays a uniform the CAS does not fold', t => {
  // Refs are lowered as symbol ids (`def:k`), so the CAS combines them as
  // opaque names and the slider is still read from its slot.
  const cells: CellInput[] = [
    { id: 'k', source: 'k := 2', slider: { min: 0, max: 3 } },
    { id: 'c', source: 'y = k * x + k * x' },
  ];
  const { plan } = analyzeAndPlan(input(cells), ctx).value;
  const stage = plan.stages.find(s => s.kind === 'cpu-sample-curve');
  if (stage?.kind !== 'cpu-sample-curve') {
    t.fail('a curve');
    return t.end();
  }
  t.equal(plan.nodes[stage.expr].text, '2 * k * x', 'k * x + k * x combines');
  t.ok(
    plan.slots.some(s => s.source.kind === 'slider'),
    'k is still a slider slot'
  );
  t.end();
});

test('simplifyProgram: values agree with the CAS on and off', t => {
  const cells: CellInput[] = [
    { id: 'k', source: 'k := 1.5', slider: { min: 0, max: 3 } },
    { id: 'c', source: 'y = x * x * k - x * k + 2 * x * x' },
    { id: 'd', source: 'y = x ** 0.5 * x ** 0.5' },
  ];
  const run = (simplify: boolean) => {
    const compiled = compileProgram(input(cells, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), {
      ranges: { [symbolId('axis:x')]: [-2, 2] as const },
      samples: 16,
    });
    return Object.fromEntries(
      Object.values(out.curves).map(c => [
        c.cellId,
        [...c.ys].map(y => (Number.isNaN(y) ? 'NaN' : y)),
      ])
    );
  };
  const on = run(true);
  const off = run(false);
  for (const id of ['c', 'd']) {
    const bad = on[id].findIndex(
      (y, i) =>
        typeof y !== typeof off[id][i] ||
        (typeof y === 'number' && Math.abs(y - (off[id][i] as number)) > 1e-12)
    );
    t.equal(bad, -1, `${id}: the same samples (first difference at ${bad})`);
  }
  // ℂ-correct (D30, ticket 0211): for x < 0 each factor is i·√|x|, and
  // their product is x, a real number, so it is drawn.
  t.ok(
    on.d.every((y, i) => typeof y === 'number' && Math.abs(y - (-2 + (4 * i) / 15)) < 1e-9),
    'x ** 0.5 * x ** 0.5 is x for every x, x < 0 included (D30)'
  );
  t.end();
});

// Ticket 0365 (owner ruling, 2026-12-11): the CAS assumes the generic
// point, as graphing calculators do. `x / x` is `1` everywhere, `x = 0`
// included; `simplify: false` keeps the text as written, `NaN` there.
test('simplifyProgram: x / x is 1 at x = 0 with the CAS on, NaN with it off (generic point)', t => {
  const at0 = (simplify: boolean): number => {
    const compiled = compileProgram(input({ c: 'y = x / x' }, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), {
      ranges: { [symbolId('axis:x')]: [-1, 1] as const },
      samples: 3,
    });
    const curve = Object.values(out.curves).find(c => c.cellId === 'c');
    const i = curve ? [...curve.xs].indexOf(0) : -1;
    t.ok(i >= 0, `simplify: ${simplify}: the curve is sampled at x = 0`);
    return curve!.ys[i];
  };
  t.equal(bodyText({ c: 'y = x / x' }, 'c'), '1', 'the CAS folds x / x to 1');
  t.equal(at0(true), 1, 'CAS on: 1 at x = 0');
  t.ok(Number.isNaN(at0(false)), 'CAS off: NaN at x = 0, as written');
  t.end();
});

test('simplifyProgram: rewrites hold in the cell’s number system (ticket 0220)', t => {
  t.equal(bodyText({ c: 'y = sqrt(x)^2' }, 'c'), 'x', 'ℂ (the default): sqrt(x)^2 is x');
  t.equal(bodyText({ c: 'y = sqrt(x)^2' }, 'c', false), 'sqrt(x) ** 2', 'the CAS off: as written');
  t.equal(bodyText({ c: 'y = sqrt(x^2)' }, 'c'), 'abs(x)', 'an axis is real: abs(x)');

  // A slider's range is its constraint: a in [0, 3] is ≥ 0.
  const slider = (min: number) =>
    analyzeAndPlan(
      input([
        { id: 'a', source: 'a := 1', slider: { min, max: 3 } },
        { id: 'c', source: 'y = sqrt(a^2) + x' },
      ]),
      ctx
    ).value;
  const text = (min: number) => {
    const { plan } = slider(min);
    const stage = plan.stages.find(s => 'cellId' in s && s.cellId === 'c' && 'expr' in s);
    return stage && 'expr' in stage ? plan.nodes[stage.expr].text : undefined;
  };
  t.equal(text(0), 'a + x', 'a ≥ 0: sqrt(a^2) is a');
  t.equal(text(-1), 'abs(a) + x', 'a real: sqrt(a^2) is abs(a)');

  // ℝ (ticket 0212 sets it per cell): sqrt(u)^2 → u does not hold.
  const folded = fold(analyze(input({ c: 'y = sqrt(x)^2' }), ctx).value, ctx).value;
  const real = simplifyProgram(folded, ctx, {}, () => 'real').value;
  t.equal(real, folded, 'ℝ: nothing rewritten');
  const complex = simplifyProgram(folded, ctx).value.cells.get('c');
  t.ok(complex?.form === 'relation' && complex.right.op === 'ref', 'ℂ: the right-hand side is x');
  t.end();
});

test('simplifyProgram: a "numbers": "real" cell runs the CAS in ℝ (tickets 0212, 0220)', t => {
  const text = (cells: CellInput[], cellId = 'c') => {
    const { plan } = analyzeAndPlan(input(cells), ctx).value;
    const stage = plan.stages.find(s => 'cellId' in s && s.cellId === cellId && 'expr' in s);
    return stage && 'expr' in stage ? plan.nodes[stage.expr].text : undefined;
  };
  const a = (min: number): CellInput => ({ id: 'a', source: 'a := 1', slider: { min, max: 3 } });
  // The CAS runs: the rules that hold in ℝ apply.
  t.equal(
    text([a(0), { id: 'c', source: 'y = sqrt(a^2) + x', numbers: 'real' }]),
    'a + x',
    'ℝ, a ≥ 0: sqrt(a^2) is a'
  );
  t.equal(
    text([a(-1), { id: 'c', source: 'y = sqrt(a^2) + x', numbers: 'real' }]),
    'abs(a) + x',
    'ℝ, a real: sqrt(a^2) is abs(a)'
  );
  t.equal(
    text([{ id: 'c', source: 'y = 2*x - x', numbers: 'real' }]),
    'x',
    'ℝ: like terms combine'
  );
  // The rules that hold in ℂ only do not.
  t.equal(
    text([{ id: 'c', source: 'y = sqrt(x)^2', numbers: 'real' }]),
    'sqrt(x) ** 2',
    'ℝ: sqrt(x)^2 is kept (NaN for x < 0)'
  );
  t.equal(text([{ id: 'c', source: 'y = sqrt(x)^2' }]), 'x', 'ℂ: sqrt(x)^2 is x');
  t.end();
});

test('simplifyProgram: y = sqrt(x)^2 samples to x for every x, with the CAS on or off', t => {
  for (const simplify of [true, false]) {
    const compiled = compileProgram(input({ c: 'y = sqrt(x)^2' }, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), {
      ranges: { [symbolId('axis:x')]: [-2, 2], [symbolId('axis:y')]: [-2, 2] },
      samples: 9,
    });
    const curve = Object.values(out.curves)[0];
    t.ok(
      [...curve.xs].every((x, i) => Math.abs(curve.ys[i] - x) < 1e-12),
      `CAS ${simplify ? 'on' : 'off'}: y = x, x < 0 included`
    );
  }
  t.end();
});

test('fold and the CAS evaluate a constant with its ℂ-correct signature (ticket 0220)', t => {
  for (const simplify of [false, true]) {
    const at = `CAS ${simplify ? 'on' : 'off'}`;
    t.equal(
      bodyText({ c: 'y = im(sqrt(-4)) + x' }, 'c', simplify),
      '2 + x',
      `${at}: sqrt(-4) is 2i`
    );
    t.match(
      bodyText({ c: 'y = im((-8)^(1/3)) + x' }, 'c', simplify) ?? '',
      /^1\.73205080756887\d* \+ x$/,
      `${at}: the principal cube root of -8 is 1 + 1.73i`
    );
    t.equal(bodyText({ c: 'y = (-2)^3 + x' }, 'c', simplify), '-8 + x', `${at}: real stays real`);
  }
  t.equal(bodyText({ c: 'y = re(sqrt(-4)) + x' }, 'c', false), '0 + x', 're(2i) is 0, not NaN');
  t.end();
});

test('simplifyProgram: no canceling of a term that may have no value (D45 B6, ticket 1063)', t => {
  const cells = (body: string) => [
    { id: 'g', source: 'g := if(x > 0, x)' },
    { id: 'c', source: `y = ${body}` },
  ];
  const samples = (body: string, simplify: boolean) => {
    const compiled = compileProgram(input(cells(body), simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: [-2, 2] }, samples: 5 });
    const curve = Object.values(out.curves).find(c => c.cellId === 'c')!;
    return [...curve.xs].map((x, i) => [x, curve.ys[i]] as const);
  };
  const text = (body: string) => {
    const { plan } = analyzeAndPlan(input(cells(body)), ctx).value;
    const stage = plan.stages.find(s => 'cellId' in s && s.cellId === 'c' && 'expr' in s);
    return stage && 'expr' in stage ? plan.nodes[stage.expr].text : undefined;
  };
  for (const [body, value] of [
    ['g - g', 0],
    ['g / g', 1],
    ['0 * g', 0],
    ['if(x > 0, x) - if(x > 0, x)', 0],
  ] as const) {
    t.equal(text(body), body, `${body}: kept as written`);
    for (const simplify of [true, false]) {
      const s = samples(body, simplify);
      t.ok(
        s.every(([x, y]) => (x <= 0 ? Number.isNaN(y) : y === value)),
        `${body}, CAS ${simplify ? 'on' : 'off'}: no value for x <= 0, ${value} for x > 0`
      );
    }
  }
  t.equal(text('g^0'), 'g ** 0', 'g^0: kept as written');
  for (const simplify of [true, false]) {
    t.ok(
      samples('g^0', simplify).every(([x, y]) => (x <= 0 ? Number.isNaN(y) : y === 1)),
      `g^0, CAS ${simplify ? 'on' : 'off'}: no value for x <= 0, 1 for x > 0 (ticket 1062)`
    );
  }
  t.equal(text('x - x + g'), 'g', 'a term with a value still cancels');
  t.equal(text('g + g'), '2 * g', 'g + g drops nothing');
  t.end();
});

test('fold: a constant missing value has no value under any power, ^0 included (D45 B2, ticket 2085)', t => {
  const samples = (source: string, simplify: boolean) => {
    const compiled = compileProgram(input({ c: source }, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: [-2, 2] }, samples: 5 });
    const curve = Object.values(out.curves).find(c => c.cellId === 'c');
    return curve ? [...curve.ys] : [];
  };
  for (const simplify of [true, false]) {
    const at = `CAS ${simplify ? 'on' : 'off'}`;
    for (const source of [
      'y = if(1 > 3, 2)^0 + x',
      'y = (if(1 > 3, 2) + 1)^0 + x',
      'y = if(1 > 3, 2)^(x - x)',
      'y = (if(1 > 3, 2) + 1)^(x - x)',
      'y = 2^if(1 > 3, 2)^0 + x',
    ]) {
      const text = bodyText({ c: source }, 'c', simplify) ?? '';
      t.notOk(/^1\b|\(1 \+ 0i\)/.test(text), `${at}: ${source} is not folded to 1 (${text})`);
      const ys = samples(source, simplify);
      t.ok(
        ys.length > 0 && ys.every(y => Number.isNaN(y)),
        `${at}: ${source} has no value anywhere`
      );
    }
    t.equal(bodyText({ c: 'y = 2^0 + x' }, 'c', simplify), '1 + x', `${at}: 2^0 still folds to 1`);
    t.equal(
      bodyText({ c: 'y = if(3 > 1, 2)^0 + x' }, 'c', simplify),
      '1 + x',
      `${at}: a taken branch has a value: if(3 > 1, 2)^0 is 1`
    );
  }
  // The folded `NaN` keeps the mark, so a later phase still reads it as "no value".
  const folded = fold(analyze(input({ c: 'y = (if(1 > 3, 2) + 1) * x' }), ctx).value, ctx).value;
  const stmt = folded.cells.get('c');
  const roots =
    stmt?.form === 'relation'
      ? [stmt.left, stmt.right]
      : stmt?.form === 'expression'
        ? [stmt.body]
        : [];
  const literals: Node<unknown>[] = [];
  const walk = (n: Node<unknown>) => {
    if (n.op === 'literal' && n.folded) literals.push(n);
    children(n).forEach(walk);
  };
  roots.forEach(walk);
  t.equal(literals.length, 1, 'one folded constant');
  t.equal(literals[0]?.origin.missing, true, 'a folded constant with no value is marked missing');
  t.end();
});

test('simplifyProgram: inside a conditional (D45 B6, ticket 2086)', t => {
  const cases: [string, string][] = [
    ['if(x > 0, x + x)', 'if(x > 0, 2 * x)'],
    ['if(x > 0, x + x, 1)', 'if(x > 0, 2 * x, 1)'],
    ['if(x + x > 1, x, 1)', 'if(2 * x > 1, x, 1)'],
    ['if(x > 0, sin(x), sin(x))', 'sin(x)'],
    ['if(!(x > 0), 1, x)', 'if(x > 0, x, 1)'],
    ['if(x < 0, 1, x > 2, 1, x)', 'if(x < 0 || x > 2, 1, x)'],
    ['if(x < 0, 1, x > 2, x + x)', 'if(x < 0, 1, x > 2, 2 * x)'],
    ['if(x > 0, if(x > 1, x + x, 3), 1)', 'if(x > 0, if(x > 1, 2 * x, 3), 1)'],
    ['0 + if(x > 0, x * x)', 'if(x > 0, x ** 2)'],
  ];
  const samples = (source: string, simplify: boolean) => {
    const compiled = compileProgram(input({ c: `y = ${source}` }, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: [-3, 3] }, samples: 13 });
    const curve = Object.values(out.curves).find(c => c.cellId === 'c')!;
    const at = (x: number) => curve.ys[[...curve.xs].indexOf(x)];
    return [-2.5, -0.5, 0.5, 1.5, 2.5].map(at);
  };
  for (const [source, want] of cases) {
    t.equal(bodyText({ c: `y = ${source}` }, 'c'), want, source);
    t.deepEqual(samples(source, true), samples(source, false), `${source}: the same curve`);
  }
  // The call a node came from is kept, its missing last value too.
  const root = (source: string) => {
    const folded = fold(analyze(input({ c: `y = ${source}` }), ctx).value, ctx).value;
    const stmt = simplifyProgram(folded, ctx).value.cells.get('c');
    return stmt?.form === 'relation' ? (stmt.right as Node<object>) : undefined;
  };
  const kept = root('if(x > 0, x + x)');
  t.equal(kept?.origin.conditional?.call, 'if(x > 0, x + x)', 'the call as written');
  t.ok(kept && children(kept)[1].origin.missing, 'the member that has no value');
  t.equal(kept && children(kept)[2].op, 'product', 'and the value is simplified');
  t.equal(root('if(x > 0, sin(x), sin(x))')?.origin.conditional, undefined, 'gone with the call');
  t.end();
});

test('simplifyProgram: a term undefined on an interval is not drawn where it cancels (ticket 2591)', t => {
  const at = (cells: object[], simplify: boolean) => {
    const compiled = compileProgram(input(cells as never, simplify), ctx).value;
    const ev = createEvaluator(compiled, ctx);
    const out = ev.run(ev.all(), { ranges: { [symbolId('axis:x')]: [-2, 2] }, samples: 9 });
    const curve = Object.values(out.curves).find(c => c.cellId === 'c')!;
    return [...curve.xs].map((x, i) => [x, curve.ys[i]] as const);
  };
  const real = { numbers: 'real' };
  for (const [name, cells, value] of [
    ['x·√x/√x', [{ id: 'c', source: 'y = x * sqrt(x) / sqrt(x)', ...real }], (x: number) => x],
    ['log − log', [{ id: 'c', source: 'y = log(x) - log(x) + 1', ...real }], () => 1],
    [
      'through a name',
      [
        { id: 'g', source: 'g := sqrt(x)', ...real },
        { id: 'c', source: 'y = x + g - g', ...real },
      ],
      (x: number) => x,
    ],
  ] as const) {
    for (const simplify of [true, false]) {
      const s = at(cells as never, simplify);
      const told = `${name}, CAS ${simplify ? 'on' : 'off'}`;
      t.ok(
        s.filter(([x]) => x < 0).every(([, y]) => Number.isNaN(y)),
        `${told}: nothing for x < 0`
      );
      const right = s.filter(([x]) => x > 0);
      t.ok(
        right.every(([x, y]) => Math.abs(y - value(x)) < 1e-14),
        `${told}: the value for x > 0`
      );
    }
  }
  // Over ℂ √x has a value there.
  const s = at([{ id: 'c', source: 'y = x * sqrt(x) / sqrt(x)' }], true);
  t.ok(
    s.every(([x, y]) => x === y),
    'the same curve over ℂ is drawn on both sides'
  );
  t.end();
});

test('simplifyProgram: a coordinate and a drawing’s argument are simplified as a curve is (ticket 2650)', t => {
  const a = { id: 'a', source: 'a := 0', slider: { min: 0, max: 2 } };
  const drawn = (source: string, extra: object = {}): (number | null)[] => {
    const compiled = compileProgram(input([a, { id: 'p', source, ...extra }] as never), ctx);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
      [],
      `${source}: no errors`
    );
    const ev = createEvaluator(compiled.value, ctx);
    const out = ev.run(ev.all(), { ranges: {}, samples: 5 });
    const s = Object.values(out.sets)[0];
    if (s) return [...s.xs].flatMap((x, k) => [x, s.ys[k]]);
    return [...Object.values(out.drawings)[0].values];
  };
  t.deepEqual(drawn('(a / a, 0)'), [1, 0], 'a quotient, as y = a / a is drawn');
  t.deepEqual(drawn('(sin(a) - sin(a) + 1, 0)'), [1, 0], 'a difference');
  t.deepEqual(drawn('{ (k * a / a, k) : k in 1..2 }'), [1, 1, 2, 2], 'in a set');
  t.deepEqual(
    drawn('polygon([(0, 0), (a / a, 0), (0, 1)])').slice(0, 6),
    [0, 0, 1, 0, 0, 1],
    "a polygon's vertex"
  );
  t.end();
});

test('a constant list whose members are computed by iterate is read from its members (ticket 2591)', t => {
  const cells = [
    { id: 'D', source: 'D := [ abs(sin(3 * u + v) - cos(u - v)) : u in 0..4, v in 0..4 ]' },
    {
      id: 'twice',
      source:
        'twice(U) := [ min([ max(U[5 * u + k], U[5 * k + v]) : k in 0..4 ]) : u in 0..4, v in 0..4 ]',
    },
    { id: 'U', source: 'U := iterate(twice, D, 3)' },
    { id: 'c', source: 'y = sum(if(U[f] < x, 1, 0), f in 0..24)' },
  ];
  const { plan, program } = analyzeAndPlan(input(cells), ctx).value;
  const stage = plan.stages.find(s => 'cellId' in s && s.cellId === 'c');
  t.ok(stage, 'it plans');
  // By the formula each step was repeated at the index: the program had
  // hundreds of thousands of nodes, and five points never finished.
  const seen = new Set<object>();
  const go = (n: Parameters<typeof children>[0]): void => {
    if (seen.has(n)) return;
    seen.add(n);
    children(n).forEach(go);
  };
  for (const s of program.cells.values()) statementRoots(s).forEach(go);
  t.ok(seen.size < 500, `${seen.size} nodes`);
  t.end();
});
