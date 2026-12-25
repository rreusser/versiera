/**
 * Ticket 1002 (D43 R5): `options.fieldGradients` writes each scalar field's
 * value and gradient as one shader function, `versiera_field_grad`. Checked
 * against the gradients written by hand for ticket 1000's spike, against
 * central differences for every operation that has shader code, and where
 * there is no gradient, that the plan says why.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import { createEvaluator } from '../evaluator/evaluator.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { Stage } from '../analysis/plan.js';
import { compileProgram } from './program.js';
import { parseWgsl } from './wgsl-interpreter.js';

const ctx = { registry: composeRegistry([]) };
const MARKER = 3.4028234e38;
type V3 = { x: number; y: number; z: number };

const SLIDERS = ['a := 0.5', 'b := 1.1', 'ecc := 0.7', 'c := 2'].map((source, k) => ({
  id: `s${k}`,
  source,
  slider: { min: 0.1, max: 3 },
}));
const DEFINITIONS = [
  ['A', '0.4 + 0.3 * i'],
  ['B', '-0.7 + 0.2 * i'],
  ['M', '0.1 - 0.9 * i'],
  ['F(z)', '(z - A) / (z - B) * (M - B) / (M - A)'],
].map(([name, body], k) => ({ id: `d${k}`, source: `${name} := ${body}` }));

/** The compiled field of `source`, with its gradient asked for. */
function field(source: string, display?: Record<string, string>, fieldGradients = true) {
  const r = compileProgram(
    {
      cells: [
        ...SLIDERS,
        ...DEFINITIONS,
        {
          id: 'f',
          source,
          ...(display ? { display, perSample: { 'scalar-field': ['opacity'] } } : {}),
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
      options: { fieldGradients },
    },
    ctx
  );
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  const stage = r.value.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field' && s.cellId === 'f'
  );
  const code = stage && r.value.code[stage.id];
  if (!stage || code?.kind !== 'wgsl') throw new Error(`${source}: no field module`);
  const module = parseWgsl(code.module);
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), { ranges: {}, pixels: {} });
  const packed = new Float32Array(ev.packUniforms(stage.id));
  const uniforms: Record<string, number | { x: number; y: number }> = {};
  for (const f of code.uniformLayout.fields) {
    const at = (k: number) => packed[f.offset / 4 + k];
    uniforms[f.name] = f.type === 'vec2<f32>' ? { x: at(0), y: at(1) } : at(0);
  }
  return {
    stage,
    code,
    value: (x: number, y: number) =>
      module.call('versiera_field', [{ x, y }], uniforms as never) as number,
    grad: (x: number, y: number) =>
      module.call('versiera_field_grad', [{ x, y }], uniforms as never) as unknown as V3,
  };
}

const POINTS = [
  [0.3, 0.7],
  [-1.2, 0.45],
  [1.35, -0.8],
  [-0.35, -1.4],
];
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * (1 + Math.abs(b));

test('1002: the gradients written by hand for the spike', t => {
  const cases: Record<string, [string, string]> = JSON.parse(
    readFileSync(new URL('../../test/hand-gradients.json', import.meta.url), 'utf8')
  );
  for (const [equation, hand] of Object.entries(cases)) {
    const [left, right] = equation.split(/ = /);
    const f = field(`(${left}) - (${right}) + 0 * x + 0 * y`);
    t.ok(f.stage.gradient && 'exprs' in f.stage.gradient, `${equation}: planned`);
    // As a field of both axes whatever the text reads.
    const [gx, gy] = hand.map(text => field(`${text} + 0 * x + 0 * y`));
    const wrong = POINTS.flatMap(([x, y]) => {
      const g = f.grad(x, y);
      const want = [f.value(x, y), gx.value(x, y), gy.value(x, y)];
      return [g.x, g.y, g.z].every((v, k) => near(v, want[k], 1e-6))
        ? []
        : [`(${x}, ${y}): ${[g.x, g.y, g.z]}, not ${want}`];
    });
    t.deepEqual(wrong, [], equation);
  }
  t.end();
});

test('1002: every operation with shader code has a gradient or says why not', t => {
  const names = ['x', 'y', 'c'];
  const without: string[] = [];
  for (const op of ctx.registry.getLibraries().flatMap(l => l.operations)) {
    const real = op.signatures.find(
      s => s.targets.wgsl && s.argTypes.length <= 3 && s.argTypes.every(a => a === 'real')
    );
    const complex = op.signatures.find(
      s => s.targets.wgsl && s.argTypes.length === 1 && s.argTypes[0] === 'complex'
    );
    const sources = [
      ...(real
        ? [`${op.name}(${names.slice(0, real.argTypes.length).join(', ')}) + 0 * x + 0 * y`]
        : []),
      ...(complex ? [`re(${op.name}(z)) + 2 * im(${op.name}(z))`] : []),
    ];
    for (const source of sources) {
      const f = field(source);
      const { gradient } = f.stage;
      if (!gradient || 'missing' in gradient) {
        t.ok(gradient?.missing, `${source}: ${gradient?.missing}`);
        if (!without.includes(op.name)) without.push(op.name);
        continue;
      }
      let checked = 0;
      const wrong: string[] = [];
      for (const [x, y] of [...POINTS, [1.3, 2.4], [0.62, 0.21]]) {
        const h = 1e-4;
        const slope = (dx: number, dy: number) =>
          (f.value(x + h * dx, y + h * dy) - f.value(x - h * dx, y - h * dy)) / (2 * h);
        const g = f.grad(x, y);
        const around = [f.value(x, y), f.value(x + h, y), f.value(x - h, y), f.value(x, y + h)];
        if (around.some(v => !(Math.abs(v) < 1e30))) {
          if (Math.abs(around[0]) > 1e30 && g.x !== MARKER) wrong.push(`(${x}, ${y}): no marker`);
          continue;
        }
        checked++;
        const want = [around[0], slope(1, 0), slope(0, 1)];
        if (![g.x, g.y, g.z].every((v, k) => near(v, want[k], 1e-5))) {
          wrong.push(`(${x}, ${y}): ${[g.x, g.y, g.z]}, not ${want}`);
        }
      }
      t.ok(checked > 0 && wrong.length === 0, `${source}: ${wrong[0] ?? `${checked} points`}`);
    }
  }
  t.deepEqual(without.sort(), WITHOUT, 'the operations with none');
  t.end();
});

/** Functions of whole numbers: no derivative rule without digamma. */
const WITHOUT = ['binomial', 'factorial'];

test('1002: what has no gradient says why, and draws as before', t => {
  for (const [source, why] of [
    ['factorial(x) + y', '`factorial` has no derivative rule'],
    ['prod(x + k * y, k in 1..3)', 'it has a product, which is not differentiated'],
  ]) {
    const f = field(source);
    t.deepEqual(f.stage.gradient, { missing: why }, source);
    t.notOk(f.code.gradient ?? f.code.module.includes('_grad'), 'no function');
  }
  const plain = field('sin(x) * y', undefined, false);
  t.notOk(plain.stage.gradient ?? plain.code.gradient, 'absent unless asked for');
  t.ok(field('sin(x) * y').code.module.includes(plain.code.module.trim()), 'the entry is the same');
  t.end();
});

test('1002: sliders, sums, conditionals and domains', t => {
  const f = field('sin(c^2 * x) * y');
  const g = f.grad(0.3, 0.7);
  t.ok(near(g.y, 4 * Math.cos(1.2) * 0.7, 1e-6), 'a factor the value reads only inside a sine');
  const sum = field('sum(sin(k * x) * y, k in 1..3)').grad(0.3, 0.7);
  const want = [1, 2, 3].reduce((s, k) => s + k * Math.cos(k * 0.3) * 0.7, 0);
  t.ok(near(sum.y, want, 1e-6), 'a sum');
  const cond = field('if(x < y, x^2, 3 * y)');
  t.deepEqual(Object.values(cond.grad(0.5, 1)), [0.25, 1, 0], 'one branch');
  t.deepEqual(Object.values(cond.grad(1, 0.5)), [1.5, 0, 3], 'the other');
  const root = field('sqrt(x) + y');
  t.ok(near(root.grad(4, 1).y, 0.25, 1e-6), 'inside the domain');
  t.deepEqual(Object.values(root.grad(-4, 1)), [MARKER, 0, 0], 'off it, the marker');
  const omitted = field('x * y', { omit: 'x > 1' });
  t.equal(omitted.value(2, 3), MARKER, 'the entry leaves the point out');
  t.deepEqual(Object.values(omitted.grad(2, 3)), [6, 3, 2], 'the gradient does not');
  t.end();
});
