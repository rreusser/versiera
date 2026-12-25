/**
 * Ticket 0510, ADR D37 §5: `inpolygon(z, v1, …, vn)`, a variadic
 * predicate. The CPU test, the WGSL a field's `omit` runs (through the
 * WGSL interpreter), both facades and the other targets agree.
 */

import test from 'tape';
import { createMath } from '../api/math.js';
import { createMath as createSafeMath } from '../api/safe.js';
import { composeRegistry } from './compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import type { Stage } from '../analysis/plan.js';
import type { ProgramInput } from '../analysis/input.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import { createComplexOperations, OperationRegistry } from '@versiera/mathlib';
import { inPolygon, polygonDistance } from '@versiera/mathlib/numerics';

const c = (re: number, im: number) => ({ re, im });

/** A non-convex polygon: a square with a notch cut down to (2, 1) from the top. */
const NOTCH = [c(0, 0), c(4, 0), c(4, 4), c(3, 4), c(2, 1), c(1, 4), c(0, 4)];
const NOTCH_SRC = '0, 4, 4 + 4i, 3 + 4i, 2 + 1i, 1 + 4i, 4i';

/** The grid: quarter steps, so many points fall on edges and vertices. */
const GRID = Array.from({ length: 25 }, (_, i) => -1 + i * 0.25);

test('inpolygon: even-odd, the boundary inside', t => {
  t.equal(inPolygon(c(1, 1), ...NOTCH), true, 'inside');
  t.equal(inPolygon(c(2, 3), ...NOTCH), false, 'in the notch');
  t.equal(inPolygon(c(5, 1), ...NOTCH), false, 'outside');
  t.equal(inPolygon(c(2, 0), ...NOTCH), true, 'on an edge');
  t.equal(inPolygon(c(2, 1), ...NOTCH), true, 'on the notch vertex');
  t.equal(inPolygon(c(4, 4), ...NOTCH), true, 'on a corner');
  t.equal(inPolygon(c(1.5, 2.5), ...NOTCH), true, 'on a slanted edge');
  t.equal(inPolygon(c(NaN, 1), ...NOTCH), false, 'NaN is outside');
  // A pentagram: even-odd leaves the center out.
  const star = [0, 2, 4, 1, 3].map(k => {
    const a = Math.PI / 2 + (2 * Math.PI * k) / 5;
    return c(Math.cos(a), Math.sin(a));
  });
  t.equal(inPolygon(c(0, 0), ...star), false, 'a pentagram: the center is out (even-odd)');
  t.equal(inPolygon(c(0, 0.7), ...star), true, 'a point of the star is in');
  t.equal(inPolygon(2, 0, 4, c(4, 4), c(0, 4)), true, 'reals are points on the real axis');
  t.end();
});

test('inpolygon: both facades, compiled and folded, agree with the CPU test', t => {
  const src = `inpolygon(x + y*i, ${NOTCH_SRC})`;
  const jit = createMath().compile(src);
  const safe = createSafeMath().compile(src);
  let bad = 0;
  for (const x of GRID) {
    for (const y of GRID) {
      const expected = inPolygon(c(x, y), ...NOTCH) ? 1 : 0;
      if (jit({ x, y }) !== expected || safe({ x, y }) !== expected) bad++;
    }
  }
  t.equal(bad, 0, `the JIT and safe facades agree at ${GRID.length ** 2} points`);
  t.equal(
    createMath().compile(`!inpolygon(x + y*i, ${NOTCH_SRC})`)({ x: 2, y: 3 }),
    1,
    '`!` negates it'
  );
  t.end();
});

test('inpolygon: the arity is "4 or more"', t => {
  t.throws(() => createMath().compile('inpolygon(x, 0, 1)'), /takes 4 or more arguments/);
  const registry = composeRegistry([]);
  t.equal(registry.acceptsArity('inpolygon', 3), false);
  t.equal(registry.acceptsArity('inpolygon', 12), true);
  t.equal(registry.getVariadicArity('inpolygon'), 4);
  const sig = registry.findSignature('inpolygon', ['complex', 'real', 'real', 'real', 'real']);
  t.deepEqual(
    sig?.argTypes,
    ['complex', 'complex', 'complex', 'complex', 'complex'],
    'spelled out'
  );
  t.equal(
    sig,
    registry.findSignature('inpolygon', ['real', 'real', 'real', 'real', 'real']),
    'one object per count'
  );
  t.ok('inpolygon$variadic' in registry.runtimeBindings(), 'one runtime binding for every count');
  t.equal(OperationRegistry.bindingNameOf('inpolygon', sig!), 'inpolygon$variadic');
  t.end();
});

test('inpolygon: every target emits it', t => {
  const m = createMath();
  const src = 'inpolygon(z, 0, 1, i)';
  const opts = { constraints: {} };
  t.equal(m.code(src, { ...opts, target: 'latex' }), '\\operatorname{inpolygon}(z, 0, 1, i)');
  t.equal(m.code(src, { ...opts, target: 'string' }), src);
  const code = m.code(src, { ...opts, target: 'wgsl' });
  t.ok(code.startsWith('versiera_pip_inside(versiera_pip_edge('), 'wgsl: unrolled');
  t.equal(code.split('versiera_pip_edge(').length - 1, 3, 'wgsl: one edge call per edge');
  // A branch for every edge hung SwiftShader on a complex field (ticket 2759).
  const op = createComplexOperations().find(o => o.name === 'inpolygon')!;
  const helpers = Object.values(op.signatures[0]!.targets.wgsl!.helpers ?? {});
  t.equal(helpers.length, 2, 'wgsl: two helpers');
  for (const h of helpers) t.notOk(/&&|\|\||\bif\b/.test(String(h)), 'wgsl: no branch');
  t.match(m.code(src, { ...opts, target: 'js-eval' }), /^inpolygon\$variadic\(/, 'js-eval');
  t.end();
});

const PER_SAMPLE = { 'complex-field': ['opacity'], 'scalar-field': ['opacity'] };
const MARKER = Number(NOT_DRAWN_WGSL);

function fieldOf(compiled: CompiledPlan) {
  const stage = compiled.plan.stages.find(
    (s): s is Extract<Stage, { kind: 'gpu-field' }> => s.kind === 'gpu-field'
  )!;
  const code = compiled.code[stage.id];
  if (code?.kind !== 'wgsl') throw new Error('no field module');
  return { stage, code, module: parseWgsl(code.module) };
}

test('inpolygon: a field omit, per pixel, agrees with the CPU test; a slider vertex is a uniform', t => {
  const input: ProgramInput = {
    cells: [
      { id: 'a', source: 'a := 2', slider: { min: 1, max: 3 } },
      {
        id: 'f',
        source: 'x * y',
        display: { omit: `!inpolygon(z, 0, 4, 4 + 4i, 3 + 4i, a + 1i, 1 + 4i, 4i)` },
      },
    ].map(cell => ({ ...cell, perSample: PER_SAMPLE })),
    axes: ['x', 'y'],
    complex: 'z',
  };
  const r = compileProgram(input, { registry: composeRegistry([]) });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  const { stage, code, module } = fieldOf(r.value);
  t.equal(stage.uniforms.length, 1, 'the slider vertex is one uniform');
  t.ok(
    stage.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes('def:a' as never)),
    'moving a redraws the field: a uniform trigger, not a new module'
  );
  t.match(code.module, /fn versiera_field_omit\(p: vec2<f32>\) -> bool/, 'in the omit function');
  const slot = stage.uniforms[0];
  for (const a of [2, 1.5, 3]) {
    const vertices = NOTCH.map((v, k) => (k === 4 ? c(a, 1) : v));
    let bad = 0;
    for (const x of GRID) {
      for (const y of GRID) {
        const v = module.call('versiera_field', [{ x, y }], { [slot]: { x: a, y: 1 } });
        const kept = inPolygon(c(x, y), ...vertices);
        if (kept ? v !== x * y : v !== MARKER) bad++;
      }
    }
    t.equal(bad, 0, `a = ${a}: the WGSL keeps exactly the points the CPU test puts inside`);
  }
  t.end();
});

/** The field `x * y` with `display.omit`, planned. */
function omitField(omit: string, extra: ProgramInput['cells'] = []) {
  const input: ProgramInput = {
    cells: [...extra, { id: 'f', source: 'x * y', display: { omit } }].map(cell => ({
      ...cell,
      perSample: PER_SAMPLE,
    })),
    axes: ['x', 'y'],
    complex: 'z',
  };
  return compileProgram(input, { registry: composeRegistry([]) });
}

const problems = (r: ReturnType<typeof omitField>) =>
  r.diagnostics
    .filter(d => d.severity !== 'info')
    .map(d => `${d.phase}${d.code ? ` [${d.code}]` : ''}: ${d.message}`);

const codes = (r: ReturnType<typeof omitField>) =>
  r.diagnostics.filter(d => d.severity !== 'info').map(d => d.code);

test('inpolygon: points as vertices draw as the complex form does (ticket 0612)', t => {
  const points = omitField(
    '!inpolygon(z, (0, 0), (4, 0), (4, 4), (3, 4), (a, 1), (1, 4), (0, 4))',
    [{ id: 'a', source: 'a := 2', slider: { min: 1, max: 3 } }]
  );
  t.deepEqual(problems(points), [], 'no problems');
  const { stage, module } = fieldOf(points.value);
  t.equal(stage.uniforms.length, 1, 'a slider coordinate is one uniform');
  const slot = stage.uniforms[0];
  for (const a of [2, 1.5]) {
    const vertices = NOTCH.map((v, k) => (k === 4 ? c(a, 1) : v));
    let bad = 0;
    for (const x of GRID) {
      for (const y of GRID) {
        const v = module.call('versiera_field', [{ x, y }], { [slot]: { x: a, y: 1 } });
        const kept = inPolygon(c(x, y), ...vertices);
        if (kept ? v !== x * y : v !== MARKER) bad++;
      }
    }
    t.equal(bad, 0, `a = ${a}: points and complex vertices keep the same pixels`);
  }
  t.deepEqual(
    problems(omitField('!inpolygon((x, y), 0, 1, (0, 1))')),
    [],
    'z itself may be a point, and its coordinates may read the axes'
  );
  t.end();
});

test('inpolygon: a point argument has real coordinates; a tuple elsewhere is a number only through the complex plane (tickets 0612, 1341)', t => {
  t.deepEqual(codes(omitField('!inpolygon(z, (0, 0), (1, 0), (1 + i, 1))')), ['complex-value']);
  t.deepEqual(codes(omitField('!inpolygon(z, (0, 0), (1, 0), (x > 1, 1))')), ['number-needed']);
  t.deepEqual(codes(omitField('!inpolygon(z, (0, 0), (1, 0), (0, 1, 2))')), ['wrong-argument']);
  t.deepEqual(codes(omitField('abs((1, 2)) < 1')), [], 'abs((1, 2)) is |1 + 2i| (D52 §3)');
  t.deepEqual(codes(omitField('!inpolygon(z, 0, 1, i) || (1, 2) < 1')), ['tuple-arithmetic']);
  t.end();
});

test('inpolygon: the facades read a point argument as x + y i (ticket 0612)', t => {
  const src = 'inpolygon(x + y*i, (0, 0), (4, 0), (4, 4), (3, 4), (2, 1), (1, 4), (0, 4))';
  const jit = createMath().compile(src);
  const safe = createSafeMath().compile(src);
  let bad = 0;
  for (const x of GRID) {
    for (const y of GRID) {
      const expected = inPolygon(c(x, y), ...NOTCH) ? 1 : 0;
      if (jit({ x, y }) !== expected || safe({ x, y }) !== expected) bad++;
    }
  }
  t.equal(bad, 0, 'the JIT and safe facades agree with the CPU test');
  const m = createMath();
  const opts = { constraints: {} };
  for (const target of ['wgsl', 'js-eval'] as const) {
    t.equal(
      m.code('inpolygon(z, (0, 0), (1, 0), (0, 1))', { ...opts, target }),
      m.code('inpolygon(z, 0, 1, i)', { ...opts, target }),
      `${target}: as the complex form`
    );
  }
  t.equal(m.compile('abs((3, 4))')(), 5, 'a point in any function of a complex number');
  t.end();
});

// ── polydist (ticket 0611) ──────────────────────────────────────────

test('polydist: signed distance, negative inside, 0 on the boundary', t => {
  t.equal(
    polygonDistance(c(0.5, 0.5), ...NOTCH),
    -0.5,
    'inside, 0.5 from the left and bottom edges'
  );
  t.equal(polygonDistance(c(0.5, 2), ...NOTCH), -0.5, 'inside, nearest the left edge');
  t.equal(polygonDistance(c(5, 1), ...NOTCH), 1, 'outside, 1 from the right edge');
  t.equal(polygonDistance(c(5, 5), ...NOTCH), Math.SQRT2, 'outside, nearest a corner');
  t.equal(polygonDistance(c(2, 0), ...NOTCH), 0, 'on an edge');
  t.equal(polygonDistance(c(2, 1), ...NOTCH), 0, 'on the notch vertex');
  t.equal(polygonDistance(c(1.5, 2.5), ...NOTCH), 0, 'on a slanted edge');
  t.ok(polygonDistance(c(2, 3), ...NOTCH) > 0, 'in the notch: outside');
  t.ok(Number.isNaN(polygonDistance(c(NaN, 1), ...NOTCH)), 'NaN in, NaN out');
  let bad = 0;
  for (const x of GRID) {
    for (const y of GRID) {
      const d = polygonDistance(c(x, y), ...NOTCH);
      const inside = inPolygon(c(x, y), ...NOTCH);
      if (d === 0 ? !inside : d < 0 !== inside) bad++;
    }
  }
  t.equal(bad, 0, 'its sign is inpolygon: negative or 0 exactly where inpolygon is true');
  t.end();
});

test('polydist: every target emits it, and the facades agree with the CPU', t => {
  const m = createMath();
  const opts = { constraints: {} };
  const src = 'polydist(z, 0, 1, i)';
  t.equal(m.code(src, { ...opts, target: 'latex' }), '\\operatorname{polydist}(z, 0, 1, i)');
  t.equal(m.code(src, { ...opts, target: 'string' }), src);
  const code = m.code(src, { ...opts, target: 'wgsl' });
  t.ok(code.startsWith('versiera_pd_signed(versiera_pd_join('), 'wgsl: unrolled');
  t.equal(code.split('versiera_pd_edge(').length - 1, 3, 'wgsl: one edge call per edge');
  t.equal(
    m.code('polydist(z, (0, 0), (1, 0), (0, 1))', { ...opts, target: 'wgsl' }),
    m.code(src, { ...opts, target: 'wgsl' }),
    'points as vertices (ticket 0612)'
  );
  const expr = `polydist(x + y*i, ${NOTCH_SRC})`;
  const jit = m.compile(expr);
  const safe = createSafeMath().compile(expr);
  let bad = 0;
  for (const x of GRID) {
    for (const y of GRID) {
      const d = polygonDistance(c(x, y), ...NOTCH);
      if (Math.abs(jit({ x, y }) - d) > 1e-12 || Math.abs(safe({ x, y }) - d) > 1e-12) bad++;
    }
  }
  t.equal(bad, 0, 'the JIT and safe facades agree');
  t.equal(composeRegistry([]).getVariadicArity('polydist'), 4, '4 or more arguments');
  t.end();
});

test('polydist: a field, per pixel, agrees with the CPU; a slider vertex builds nothing', t => {
  const input: ProgramInput = {
    cells: [
      { id: 'a', source: 'a := 2', slider: { min: 1, max: 3 } },
      { id: 'f', source: 'polydist(z, (0, 0), (4, 0), (4, 4), (3, 4), (a, 1), (1, 4), (0, 4))' },
    ].map(cell => ({ ...cell, perSample: PER_SAMPLE })),
    axes: ['x', 'y'],
    complex: 'z',
  };
  const r = compileProgram(input, { registry: composeRegistry([]) });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  const { stage, module } = fieldOf(r.value);
  t.equal(stage.uniforms.length, 1, 'the slider vertex is one uniform');
  t.ok(
    stage.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.includes('def:a' as never)),
    'moving a redraws the field: a uniform trigger, not a new module'
  );
  const slot = stage.uniforms[0];
  for (const a of [2, 1.5, 3]) {
    const vertices = NOTCH.map((v, k) => (k === 4 ? c(a, 1) : v));
    let worst = 0;
    let signs = 0;
    for (const x of GRID) {
      for (const y of GRID) {
        // The vertex (a, 1) reaches the shader as one complex uniform.
        const v = module.call('versiera_field', [{ x, y }], { [slot]: { x: a, y: 1 } }) as number;
        const d = polygonDistance(c(x, y), ...vertices);
        worst = Math.max(worst, Math.abs(v - d));
        if (Math.abs(d) > 1e-6 && Math.sign(v) !== Math.sign(d)) signs++;
      }
    }
    t.ok(worst < 1e-6, `a = ${a}: the WGSL is within ${worst.toExponential(1)} of the CPU`);
    t.equal(signs, 0, `a = ${a}: and has its sign off the boundary`);
  }
  t.end();
});
