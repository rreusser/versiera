/**
 * Ticket 0054: `fold` and `stage` (docs/compiler.md §2.9, §2.10).
 */

import test from 'tape';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  type TargetImplementations,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze, analyzeAndPlan } from './analyze.js';
import type { Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import { fold } from './fold.js';
import type { CellInput } from './input.js';
import { children, type Node, type NodeId } from './ir.js';
import { stagesTriggeredBy, type Plan, type Stage } from './plan.js';
import { symbolId } from './symbols.js';

/**
 * `gamma` and `besselj0` with JavaScript only, as the extended library provides them
 * (with stand-in values: gamma(t) = 2t, besselj0(t) = t), and `gpuonly`
 * with WGSL only.
 */
function specialLibrary(): MultiTargetLibrary {
  const op = (name: string, targets: TargetImplementations) => ({
    name,
    signatures: [{ argTypes: ['real'], returnType: 'real', targets }],
  });
  return {
    name: 'special',
    priority: 100,
    operations: [
      op('gamma', { 'js-runtime': { evaluate: (t: unknown) => 2 * (t as number) } }),
      op('besselj0', { 'js-runtime': { evaluate: (t: unknown) => t } }),
      op('gpuonly', { wgsl: { codegen: (t: string) => ({ code: `g(${t})` }) } }),
    ],
  };
}

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(specialLibrary());
  return { registry };
}

const slider = { min: 0, max: 10 };

/**
 * `simplify: false` where a test pins the tree as written: the CAS pass
 * (§8, ticket 0062) may reorder terms, which is not what these test.
 */
function plan(cells: Record<string, string> | CellInput[], simplify = true) {
  const input = {
    cells: Array.isArray(cells)
      ? cells
      : Object.entries(cells).map(([id, source]) => ({ id, source })),
    axes: ['x', 'y'],
    complex: 'z',
    options: { simplify },
  };
  return analyzeAndPlan(input, context());
}

const stagesOf = (p: Plan, cellId: string): Stage[] =>
  p.cells[cellId].stages.map(id => p.stages.find(s => s.id === id)!);

/** The slots a stage reads (a GPU stage's are its uniforms). */
const readsOf = (s: Stage) =>
  s.kind === 'gpu-field' || s.kind === 'gpu-shader' ? s.uniforms : s.reads;

const errors = (r: ReturnType<typeof plan>, cellId: string) =>
  r.diagnostics.filter(d => d.cellId === cellId && d.severity === 'error').map(d => d.message);

/** Every node a stage evaluates: from its expression, through definition refs, stopping at hoisted nodes. */
function stageWork(program: DrawnProgram, p: Plan, root: NodeId): Node<Capable>[] {
  const out: Node<Capable>[] = [];
  const seen = new Set<NodeId>();
  const walk = (n: Node<Capable>) => {
    if (seen.has(n.id) || p.hoisted[n.id] !== undefined) return;
    seen.add(n.id);
    out.push(n);
    if (n.op === 'ref') {
      const s = program.symbols.get(n.symbol);
      if (s.kind === 'definition' && !s.slider) walk(program.definitions.get(n.symbol)!);
    }
    for (const c of children(n)) walk(c);
  };
  walk(program.node(root));
  return out;
}

test('fold: maximal constant subtrees become literals, definitions fold into their uses', t => {
  const ctx = context();
  const drawn = analyze(
    {
      cells: [
        { id: 'm', source: 'm := gamma(3.5) + 1' },
        { id: 'a', source: 'a := 1.3', slider },
        { id: 'f', source: 'y = m * sin(x + a) + 2 * 3' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  ).value;
  const r = fold(drawn, ctx);
  t.deepEqual(r.diagnostics, [], 'no diagnostics');
  const m = r.value.definitions.get(symbolId('def:m'))!;
  t.equal(m.op, 'literal', "m's body is a literal");
  t.equal(m.op === 'literal' && m.value, 8, 'gamma(3.5) + 1 = 2·3.5 + 1 with the stand-in gamma');
  t.equal(m.op === 'literal' && m.folded?.from, drawn.definitions.get(symbolId('def:m'))!.id);
  t.equal(m.ann.match, undefined, 'a folded literal has no signature');
  t.deepEqual(m.ann.capability.targets, ['js', 'wgsl'], 'and runs on every target');

  const stmt = r.value.cells.get('f')!;
  if (stmt.form !== 'relation') return t.fail('f is a relation');
  const rhs = stmt.right;
  if (rhs.op !== 'sum') return t.fail('the right-hand side is a sum');
  const [prod, six] = rhs.terms;
  t.equal(six.op === 'literal' && six.value, 6, '2 * 3 folds');
  if (prod.op !== 'product') return t.fail('m * sin(…) is a product');
  t.equal(prod.terms[0].op === 'literal' && prod.terms[0].value, 8, 'the ref to m is its value');
  t.equal(prod.terms[0].id, drawn.node(prod.terms[0].id).id, 'the literal keeps the ref node id');
  const a = r.value.definitions.get(symbolId('def:a'))!;
  t.equal(a.op === 'literal' && a.value, 1.3, "a slider's body stays its literal");
  const sinArg = prod.terms[1].op === 'call' ? prod.terms[1].args[0] : undefined;
  t.ok(
    sinArg?.op === 'sum' && sinArg.terms[1].op === 'ref',
    'a slider reference is uniform rather than constant, and does not fold'
  );
  t.end();
});

test('fold: complex constants, narrowing and literals that share a value share a hash', t => {
  const r = plan({ c: 'c := (1 + 2i) * (1 - 2i)', d: 'd := 5', f: 'z + c', g: 'z + d' });
  const c = r.value.program.definitions.get(symbolId('def:c'))!;
  t.equal(c.ann.type, 'real', 'c is real by constraint narrowing');
  t.equal(c.op === 'literal' && c.value, 5, 'and folds to the real number 5');
  const d = r.value.program.definitions.get(symbolId('def:d'))!;
  t.equal(c.hash, d.hash, 'equal values, equal hashes');
  const i = plan({ f: 'z * (2 + 1i)' }, false).value.program;
  const body = i.cells.get('f')!;
  const lit = body.form === 'expression' && body.body.op === 'product' ? body.body.terms[1] : null;
  t.deepEqual(
    lit?.op === 'literal' && lit.value,
    { re: 2, im: 1 },
    '2 + 1i is one complex literal'
  );
  t.end();
});

test('stage: a curve has a CPU sampling stage re-run on view and on the sliders it reads', t => {
  const r = plan([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'a', source: 'a := 1.3', slider },
    { id: 'b', source: 'b := 2', slider },
    { id: 'curve', source: 'y = m * besselj0(x) * sin(x + a)' },
  ]);
  t.deepEqual(errors(r, 'curve'), [], 'a JS-only function is fine on a curve');
  const p = r.value.plan;
  const [s] = stagesOf(p, 'curve');
  t.equal(s.kind, 'cpu-sample-curve');
  if (s.kind !== 'cpu-sample-curve') return t.end();
  t.equal(s.independent, 'axis:x');
  t.equal(s.dependent, 'axis:y');
  t.deepEqual(readsOf(s), ['u_a'], 'reads the slider slot, not b');
  t.deepEqual(s.triggers, [
    { kind: 'uniform', symbols: ['def:a'] },
    { kind: 'view', axes: ['axis:x'] },
  ]);
  t.deepEqual(stagesTriggeredBy(p, { kind: 'view', axes: [symbolId('axis:x')] }), [s.id]);
  t.deepEqual(stagesTriggeredBy(p, { kind: 'view', axes: [symbolId('axis:y')] }), []);
  t.deepEqual(stagesTriggeredBy(p, { kind: 'uniform', symbol: symbolId('def:a') }), [s.id]);
  t.deepEqual(stagesTriggeredBy(p, { kind: 'uniform', symbol: symbolId('def:b') }), []);
  t.deepEqual(
    p.slots,
    [
      {
        id: 'u_a',
        type: 'real',
        source: { kind: 'slider', symbol: 'def:a', default: 1.3, min: 0, max: 10 },
      },
    ],
    'only the slider read is a slot'
  );
  t.equal(p.continuous, false);
  t.end();
});

test('stage: x = g(y) samples over y', t => {
  const p = plan({ c: 'x = cos(y)' }).value.plan;
  const [s] = stagesOf(p, 'c');
  t.ok(
    s.kind === 'cpu-sample-curve' && s.independent === 'axis:y' && s.dependent === 'axis:x',
    'independent y'
  );
  t.deepEqual(s.triggers, [{ kind: 'view', axes: ['axis:y'] }]);
  t.end();
});

test('stage: a complex field has a GPU stage whose uniforms are exactly the uniforms it reads', t => {
  const r = plan([
    { id: 'a', source: 'a := 0.5', slider },
    { id: 'b', source: 'b := 2', slider },
    { id: 'k', source: 'k := 3' },
    { id: 'f', source: '(z - k) / (z + a)' },
  ]);
  t.deepEqual(errors(r, 'f'), []);
  const p = r.value.plan;
  const [s] = stagesOf(p, 'f');
  if (s.kind !== 'gpu-field') return t.fail(`a gpu-field stage, got ${s.kind}`);
  t.equal(s.valueType, 'complex');
  t.deepEqual(s.uniforms, ['u_a'], 'a, not b (unread) and not k (folded)');
  t.deepEqual(s.textures, []);
  t.deepEqual(s.triggers, [
    { kind: 'uniform', symbols: ['def:a'] },
    { kind: 'view', axes: ['axis:x', 'axis:y'] },
  ]);
  t.end();
});

test('stage: uniform subtrees are hoisted into derived slots, shared by hash', t => {
  const r = plan(
    [
      { id: 'a', source: 'a := 1', slider },
      { id: 'f', source: 'sin(y + 2 * a) * x' },
      { id: 'g', source: 'y = cos(x + 2 * a) + a' },
      { id: 'h', source: 'z * (a + 1i)' },
    ],
    false
  );
  const p = r.value.plan;
  const [uniforms] = p.stages;
  if (uniforms.kind !== 'cpu-uniforms') return t.fail('the cpu-uniforms stage runs first');
  t.equal(uniforms.id, 's0');
  t.deepEqual(
    uniforms.computes.map(c => [c.slot, p.nodes[c.expr].text]),
    [
      ['u_d0', '2 * a'],
      ['u_d1', 'a + i'],
    ],
    'one slot for both 2 * a, one for the complex a + 1i'
  );
  t.deepEqual(uniforms.reads, ['u_a']);
  t.deepEqual(uniforms.triggers, [{ kind: 'uniform', symbols: ['def:a'] }]);
  const [f] = stagesOf(p, 'f');
  const [g] = stagesOf(p, 'g');
  const [h] = stagesOf(p, 'h');
  t.ok(
    f.kind === 'gpu-field' && f.valueType === 'real',
    'a real field over x and y is a gpu-field'
  );
  t.deepEqual(f.kind === 'gpu-field' && f.uniforms, ['u_d0']);
  t.deepEqual(readsOf(g), ['u_a', 'u_d0'], 'the curve reads the derived slot and the bare slider');
  t.deepEqual(h.kind === 'gpu-field' && h.uniforms, ['u_d1'], 'complex slots first (§5)');
  t.deepEqual(
    p.slots.map(s => [s.id, s.type, s.source.kind]),
    [
      ['u_a', 'real', 'slider'],
      ['u_d0', 'real', 'derived'],
      ['u_d1', 'complex', 'derived'],
    ]
  );
  t.deepEqual(
    stagesTriggeredBy(p, { kind: 'uniform', symbol: symbolId('def:a') }),
    ['s0', f.id, g.id, h.id],
    'a slider change re-runs the uniforms stage first, then its readers'
  );
  t.end();
});

test('stage: uniforms are hoisted through sample-rate definitions', t => {
  const r = plan([
    { id: 'a', source: 'a := 1', slider },
    { id: 'w', source: 'w := x + a' },
    { id: 'c', source: 'y = sin(w)' },
  ]);
  const p = r.value.plan;
  const [s] = stagesOf(p, 'c');
  t.deepEqual(readsOf(s), ['u_a'], 'a, inside w');
  t.deepEqual(
    p.slots.map(x => x.id),
    ['u_a']
  );
  t.end();
});

test('stage: a slider named like a derived slot keeps its name', t => {
  const p = plan([
    { id: 'd0', source: 'd0 := 1', slider },
    { id: 'f', source: 'sin(y + 2 * d0) * x' },
  ]).value.plan;
  t.deepEqual(
    p.slots.map(s => s.id),
    ['u_d0', 'u_d1']
  );
  t.equal(p.slots[0].source.kind, 'slider');
  t.end();
});

test('stage: time makes stages continuous; host values are slots', t => {
  const p = plan({ f: 'sin(x * y + @time)', g: 'y = x * @width', h: 'y = x' }).value.plan;
  t.equal(p.continuous, true);
  const [f] = stagesOf(p, 'f');
  const [g] = stagesOf(p, 'g');
  const [h] = stagesOf(p, 'h');
  t.ok(
    f.triggers.some(x => x.kind === 'frame'),
    'the field reading time redraws every frame'
  );
  t.notOk(
    g.triggers.some(x => x.kind === 'frame'),
    'the curve reading width does not'
  );
  t.deepEqual(g.triggers[0], { kind: 'uniform', symbols: ['host:width'] });
  t.deepEqual(stagesTriggeredBy(p, { kind: 'frame' }), [f.id]);
  t.deepEqual(readsOf(h), []);
  t.deepEqual(
    p.slots.map(s => s.source),
    [
      { kind: 'host', name: 'time', symbol: 'host:time' },
      { kind: 'host', name: 'width', symbol: 'host:width' },
    ]
  );
  t.equal(plan({ f: 'sin(x * y)' }).value.plan.continuous, false, 'no time, no frames');
  t.equal(
    plan({ t: 'time := 2', f: 'y = sin(x + time)' }).value.plan.continuous,
    false,
    "a cell named time is the user's, not @time: no frames (D63 S2)"
  );
  t.end();
});

test('stage: a field with a JS-only function of both axes is a plan error naming it', t => {
  const r = plan({ f: 'besselj0(x * y) * sin(y)', g: 'gamma(2) * sin(x * y)' });
  t.deepEqual(stagesOf(r.value.plan, 'f'), [], 'f draws nothing');
  t.equal(errors(r, 'f').length, 1);
  const err = r.diagnostics.find(d => d.cellId === 'f' && d.severity === 'error');
  t.equal(err?.limit, 'function-target');
  t.deepEqual(err?.range, [0, 15], 'the range is the call');
  t.equal(err?.phase, 'plan');
  t.equal(stagesOf(r.value.plan, 'g')[0]?.kind, 'gpu-field', 'a JS-only constant folds first');
  t.end();
});

test('stage: a JS-only function of one axis is baked into a lookup table (ticket 0059)', t => {
  const r = plan([
    { id: 'a', source: 'a := 2', slider },
    { id: 'b', source: 'b := 1', slider },
    { id: 'f', source: 'besselj0(a * x) * sin(y + b) + besselj0(y) + cos(y) * besselj0(a * x)' },
  ]);
  t.deepEqual(errors(r, 'f'), [], 'no error');
  const p = r.value.plan;
  const stages = stagesOf(p, 'f');
  t.deepEqual(
    stages.map(s => s.kind),
    ['cpu-bake-1d', 'cpu-bake-1d', 'gpu-field'],
    'one table per distinct subtree, then the field'
  );
  const [bx, by, field] = stages;
  if (bx.kind !== 'cpu-bake-1d' || by.kind !== 'cpu-bake-1d' || field.kind !== 'gpu-field') {
    return t.end();
  }
  t.equal(bx.axis, 'axis:x');
  t.equal(p.nodes[bx.expr].text, 'besselj0(a * x)', 'the maximal JS-only subtree over x');
  t.deepEqual(bx.reads, ['u_a'], 'the x table reads a');
  t.deepEqual(bx.triggers, [
    { kind: 'uniform', symbols: ['def:a'] },
    { kind: 'view', axes: ['axis:x'] },
  ]);
  t.deepEqual(bx.output, { kind: 'texture-1d', binding: 't_s0', resolution: 1024 });
  t.equal(by.axis, 'axis:y');
  t.deepEqual(by.triggers, [{ kind: 'view', axes: ['axis:y'] }], 'the y table reads nothing');
  t.deepEqual(field.uniforms, ['u_b'], 'a is read only inside the table: not a field uniform');
  t.deepEqual(field.textures, [
    { binding: 't_s0', from: bx.id, axis: 'axis:x' },
    { binding: 't_s1', from: by.id, axis: 'axis:y' },
  ]);
  t.deepEqual(
    stagesTriggeredBy(p, { kind: 'view', axes: [symbolId('axis:y')] }),
    [by.id, field.id],
    'a y pan re-bakes only the y table'
  );
  t.deepEqual(stagesTriggeredBy(p, { kind: 'uniform', symbol: symbolId('def:a') }), [
    bx.id,
    field.id,
  ]);
  t.end();
});

test('stage: a JS-only subtree that is not real is not baked', t => {
  const r = plan({ f: 're(besselj0(x) * z)' });
  t.deepEqual(
    stagesOf(r.value.plan, 'f').map(s => s.kind),
    ['cpu-bake-1d', 'gpu-field']
  );
  const c = plan({ c: 'besselj0(x) * z' });
  t.deepEqual(
    stagesOf(c.value.plan, 'c').map(s => s.kind),
    ['cpu-bake-1d', 'gpu-field'],
    'a complex field samples a real table'
  );
  t.end();
});

test('stage: a curve with a WGSL-only function is a plan error', t => {
  const r = plan({ c: 'y = gpuonly(x)' });
  t.deepEqual(stagesOf(r.value.plan, 'c'), []);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.limit),
    ['function-target']
  );
  t.end();
});

test('stage: an implicit curve is one cpu-contour stage (ticket 0073)', t => {
  const r = plan([
    { id: 'a', source: 'a := 1', slider },
    { id: 'circle', source: 'x^2 + y^2 = a^2' },
    { id: 'k', source: 'k := 2' },
    { id: 'c', source: '3 + 4' },
    { id: 'ineq', source: 'x < 1' },
  ]);
  const p = r.value.plan;
  t.deepEqual(p.cells.k.stages, [], 'k: none');
  // A condition's region is one field of true and false (ticket 1005).
  t.deepEqual(
    p.cells.ineq.stages.map(s => p.stages.find(x => x.id === s)?.kind),
    ['gpu-field'],
    'ineq'
  );
  // A number is a point of the complex plane (ticket 2686).
  t.deepEqual(
    stagesOf(p, 'c').map(s => s.kind),
    ['cpu-points'],
    'c: a number is a point'
  );
  const [st] = stagesOf(p, 'circle');
  t.equal(st?.kind, 'cpu-contour', 'contoured on the CPU');
  if (st?.kind === 'cpu-contour') {
    t.deepEqual(st.axes, ['axis:x', 'axis:y'], 'over the view plane');
    const d = p.cells.circle.drawing.drawable;
    t.equal(st.expr, d.kind === 'implicit-curve' ? d.expr : -1, 'of the synthesized left − right');
    t.deepEqual(st.reads, ['u_d0'], 'a^2 is hoisted to a derived slot');
    t.deepEqual(
      st.triggers.map(tr => tr.kind),
      ['uniform', 'view'],
      'a slider re-contours; so does the view'
    );
  }
  t.deepEqual(
    r.diagnostics.filter(d => d.cellId === 'circle' && d.phase === 'plan' && d.severity !== 'info'),
    [],
    'no plan problem'
  );
  t.notOk(
    r.diagnostics.some(d => /0073|no stage/.test(d.message)),
    'the 0054 info is gone'
  );
  t.end();
});

test('stage: an implicit curve with a WGSL-only function is a plan error', t => {
  const r = plan({ c: 'gpuonly(x * y) = 1' });
  t.deepEqual(stagesOf(r.value.plan, 'c'), []);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.limit),
    ['function-target']
  );
  t.end();
});

test('stage: constants appear in no stage, and the plan is plain JSON', t => {
  const r = plan([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'n', source: 'n := m * 2 + exp(1)' },
    { id: 'a', source: 'a := 1', slider },
    { id: 'f', source: 'n * (z - a * m) / (z + exp(2))' },
    { id: 'c', source: 'y = n * sin(x) + m * a' },
  ]);
  const { plan: p, program } = r.value;
  t.deepEqual(JSON.parse(JSON.stringify(p)), p, 'JSON round trip');
  for (const s of p.stages) {
    if (
      s.kind === 'gpu-shader' ||
      s.kind === 'cpu-sample-sweep' ||
      s.kind === 'cpu-points' ||
      s.kind === 'cpu-drawings'
    ) {
      continue;
    }
    const roots = s.kind === 'cpu-uniforms' ? s.computes.map(c => c.expr) : [s.expr];
    for (const root of roots) {
      const work = stageWork(program, p, root);
      const unfolded = work.filter(n => n.ann.rate.kind === 'constant' && n.op !== 'literal');
      t.deepEqual(
        unfolded.map(n => p.nodes[n.id]?.text ?? n.op),
        [],
        `${s.id}: no constant node is evaluated at run time`
      );
    }
    for (const trig of s.triggers) t.notEqual(trig.kind as string, 'recompile');
  }
  t.end();
});

test('stage: the §7 worked example, with ticket 0059', t => {
  const r = plan([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'a', source: 'a := 1.3', slider },
    { id: 'field', source: 'm * besselj0(x) * sin(y + a)' },
  ]);
  const p = r.value.plan;
  t.equal(p.cells.field.drawing.drawable.kind, 'scalar-field');
  t.equal(p.cells.field.drawing.displayType, 'scalar-field');
  t.deepEqual(errors(r, 'field'), []);
  const [bake, field] = stagesOf(p, 'field');
  t.deepEqual(
    { ...bake, expr: bake.kind === 'cpu-bake-1d' ? p.nodes[bake.expr]?.text : undefined },
    {
      kind: 'cpu-bake-1d',
      id: 's0',
      cellId: 'field',
      axis: 'axis:x',
      expr: 'besselj0(x)',
      reads: [],
      output: { kind: 'texture-1d', binding: 't_s0', resolution: 1024 },
      triggers: [{ kind: 'view', axes: ['axis:x'] }],
    }
  );
  t.deepEqual(
    { ...field, expr: undefined },
    {
      kind: 'gpu-field',
      id: 's1',
      cellId: 'field',
      valueType: 'real',
      expr: undefined,
      uniforms: ['u_a'],
      textures: [{ binding: 't_s0', from: 's0', axis: 'axis:x' }],
      triggers: [
        { kind: 'uniform', symbols: ['def:a'] },
        { kind: 'view', axes: ['axis:x', 'axis:y'] },
      ],
    }
  );
  const curve = plan([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'field', source: 'y = m * besselj0(x)' },
  ]).value.plan;
  const [s] = stagesOf(curve, 'field');
  t.equal(s.kind, 'cpu-sample-curve', 'the curve variant samples on the CPU');
  t.deepEqual(readsOf(s), []);
  t.deepEqual(s.triggers, [{ kind: 'view', axes: ['axis:x'] }]);
  t.equal(s.kind === 'cpu-sample-curve' && curve.nodes[s.expr].text, '7 * besselj0(x)');
  t.end();
});
