/**
 * Ticket 2787: the boundary of a region given by a condition as curves,
 * one per side of the condition, each drawn only where the whole
 * condition turns over with it. The compiled and the general kernels
 * agree.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import { symbolId } from '../analysis/symbols.js';
import { loadContour } from './contour-load.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { referenceKernels } from './interpret.js';

await loadContour();

const ctx = { registry: composeRegistry([]) };
const [X, Y] = [symbolId('axis:x'), symbolId('axis:y')];
const VIEW = { ranges: { [X]: [-4, 4], [Y]: [-4, 4] }, pixels: { [X]: 400, [Y]: 400 } } as const;

type Line = [number, number][];

/** The boundary of `source`: the visible part of each side's curves. */
function edges(source: string, others: string[] = [], cell: Partial<CellInput> = {}) {
  const input: ProgramInput = {
    cells: [
      ...others.map((s, k) => ({
        id: `d${k}`,
        source: s,
        ...(/^a := /.test(s) ? { slider: { min: 0, max: 3 } } : {}),
      })),
      { id: 'c', source, boundaryLines: true, ...cell },
    ],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const compiled = compileProgram(input, ctx);
  const { plan } = compiled.value;
  const read = (ev: ReturnType<typeof createEvaluator>): Line[][] => {
    const { contours } = ev.run(ev.all(), VIEW);
    return plan.stages
      .filter(s => s.kind === 'cpu-contour')
      .map(({ id }) => {
        const { xs, ys, breakBefore } = contours[id];
        const starts = [0, ...breakBefore, xs.length];
        return starts.slice(1).map((end, k) => {
          const line: Line = [];
          for (let i = starts[k]; i < end; i++) line.push([xs[i], ys[i]]);
          return line;
        });
      });
  };
  const program = analyzeAndPlan(input, ctx).value.program;
  return {
    plan,
    problems: compiled.diagnostics.filter(d => d.severity !== 'info').map(d => d.message),
    made: read(createEvaluator(compiled.value, ctx)),
    reference: read(createEvaluatorFromKernels(plan, referenceKernels(plan, program, ctx))),
  };
}

const seen = (line: Line) => line.filter(([x, y]) => Math.abs(x) <= 4 && Math.abs(y) <= 4);
/** The box of what is in view of one side's curves. */
const box = (lines: Line[]) => {
  const at = lines.flatMap(seen);
  const round = (v: number) => Math.round(v * 100) / 100 + 0;
  return [0, 1].flatMap(k => {
    const vs = at.map(p => p[k]);
    return [round(Math.min(...vs)), round(Math.max(...vs))];
  });
};

test('2787: each side of a condition is a curve, cut where the others take over', t => {
  const h = Math.SQRT2;
  const r = (v: number) => Math.round(v * 100) / 100;
  // The box of each side: x from, x to, y from, y to.
  const cases: [string, string[], number[][]][] = [
    ['y < x', [], [[-4, 4, -4, 4]]],
    ['x^2 + y^2 < 4', [], [[-2, 2, -2, 2]]],
    [
      'x^2 + y^2 < 4 && y > x',
      [],
      [
        [-2, r(h), -r(h), 2],
        [-r(h), r(h), -r(h), r(h)],
      ],
    ],
    [
      'x > 0 || y > 0',
      [],
      [
        [0, 0, -4, 0],
        [-4, 0, 0, 0],
      ],
    ],
    [
      '!(x > 0 && y > 0)',
      [],
      [
        [0, 0, 0, 4],
        [0, 4, 0, 0],
      ],
    ],
    [
      '0 <= y <= exp(-x^2)',
      [],
      [
        [-4, 4, 0, 0],
        [-4, 4, 0, 1],
      ],
    ],
    [
      '0 <= x <= a && y > 0',
      ['a := 2'],
      [
        [0, 0, 0, 4],
        [2, 2, 0, 4],
        [0, 2, 0, 0],
      ],
    ],
    [
      'inside && x > 0',
      ['inside := x^2 + y^2 < 4'],
      [
        [0, 2, -2, 2],
        [0, 0, -2, 2],
      ],
    ],
    ['{ (x, y) : x^2 + y^2 < 4 }', [], [[-2, 2, -2, 2]]],
    // The sides of a list of points a cell reads only through a slider.
    ['x^2 + y^2 < 4 && a > 1', ['a := 2'], [[-2, 2, -2, 2]]],
  ];
  for (const [source, others, boxes] of cases) {
    const { problems, made, reference } = edges(source, others);
    t.deepEqual(problems, [], `${source}: no problem`);
    t.deepEqual(made.map(box), boxes, `${source}: each side's part`);
    t.deepEqual(reference.map(box), boxes, `${source}: the general kernels agree`);
  }
  t.end();
});

test('2787: a corner is where two sides meet, exactly', t => {
  const { made } = edges('x < 1.234 && y < 0.567');
  for (const lines of made) {
    const near = lines.flat().map(([x, y]) => Math.hypot(x - 1.234, y - 0.567));
    t.ok(Math.min(...near) < 1e-6, 'its curve ends at the corner');
  }
  t.end();
});

test('2787: a boundary where no side is 0: a jump, a pole, the end of a domain', t => {
  const on = (source: string, x: number, y0: number, y1: number) => {
    const { made, reference } = edges(source);
    for (const out of [made, reference]) {
      const at = out.flat(2).filter(([px, py]) => Math.abs(px - x) < 1e-3 && py >= y0 && py <= y1);
      t.ok(at.length > (y1 - y0) * 10, `${source}: a line at x = ${x}`);
    }
  };
  on('y < floor(x)', 2, 1.1, 1.9);
  on('y < sqrt(x)', 0, -3.9, -0.1);
  on('1/x > y', 0, -3.9, 3.9);
  on('if(x < 1, y < 2, y < -2)', 1, -1.9, 1.9);
  t.end();
});

test('2787: a side that is touched and not crossed is no boundary', t => {
  for (const c of ['(x - y)^2 >= 0', '(x - y)^2 > 0', '(x - y)^2 <= 0', '(x - y)^2 < 0']) {
    t.equal(edges(c).made.flat(2).length, 0, c);
  }
  t.end();
});

test('2787: the boundary ends where the cell leaves the region out', t => {
  const { made } = edges('x^2 + y^2 < 4', [], { display: { omit: 'x < 0' } });
  t.deepEqual(made.map(box), [[0, 2, -2, 2]]);
  t.end();
});

test('2787: a region has no curves unless it is asked for them', t => {
  const { plan } = edges('y < x', [], { boundaryLines: false });
  t.deepEqual(
    plan.stages.map(s => s.kind),
    ['gpu-field']
  );
  t.end();
});
