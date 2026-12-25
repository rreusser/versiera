/**
 * D42 W2 (ticket 2753): a stage's run is a function of its slots, its
 * view and its record. Two evaluators of one plan, one that has run a
 * sequence of views and a fresh one that only `load`s the first's slots
 * and `adopt`s its record, give the same outputs number for number and
 * the same records after; an evaluator that never runs the stage and
 * only adopts its records decides and reports as the one that ran it.
 *
 * Not purity: a kernel keeps the orbits and trajectories it computed
 * (`kernels.ts`). Their values are the same bit for bit, but a kept orbit
 * costs no steps, so an over-budget verdict can differ between a first
 * and a second run in one evaluator. Every comparison here is between
 * evaluators that are fresh where it matters: B is new for each step.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from '../analysis/input.js';
import type { StageId } from '../analysis/plan.js';
import { createEvaluator, type Evaluator } from './evaluator.js';
import type { StageOutputs, StageRecord } from './outputs.js';
import type { ViewRanges } from './view-ranges.js';
import { loadContour } from './contour-load.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { symbolId } from '../analysis/symbols.js';
import { selectionSliderName } from '../analysis/parse.js';

/** A JavaScript-only function (a field's lookup table) and one with a limit (`beyondLimits`). */
const LIBRARY: MultiTargetLibrary = {
  name: 'records-test',
  priority: 100,
  operations: [
    {
      name: 'jsonly',
      signatures: [
        {
          argTypes: ['real'],
          returnType: 'real',
          targets: { 'js-runtime': { evaluate: (x: unknown) => Math.cos(3 * (x as number)) } },
        },
      ],
    },
    {
      name: 'capped',
      signatures: [
        {
          argTypes: ['real', 'real'],
          returnType: 'real',
          limit: { beyond: (n: unknown) => (n as number) > 100, detail: 'below order 100' },
          targets: {
            'js-runtime': {
              evaluate: (n: unknown, t: unknown) => Math.sin((n as number) * (t as number)),
            },
          },
        },
      ],
    },
  ],
};

const ctx = { registry: composeRegistry([LIBRARY]) };

function compile(cells: readonly (string | Omit<CellInput, 'id'>)[]): CompiledPlan {
  const compiled = compileProgram(
    {
      cells: cells.map((c, i) =>
        typeof c === 'string' ? { id: `c${i}`, source: c } : { ...c, id: `c${i}` }
      ),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  if (!compiled.value || errors.length > 0) throw new Error(errors[0]?.message ?? 'no plan');
  return compiled.value;
}

/** A view of `[x0, x1] × [y0, y1]` at 800 × 600 px, with the plan's axes. */
function viewOf(
  ev: Evaluator,
  x: readonly [number, number],
  y: readonly [number, number],
  extra: Partial<ViewRanges> = {}
): ViewRanges {
  const [ax, ay] = ev.plan.axes;
  return { ranges: { [ax]: x, [ay]: y }, pixels: { [ax]: 800, [ay]: 600 }, ...extra };
}

type Box = readonly [readonly [number, number], readonly [number, number]];
/** A first view, a pan out of its refined rectangle, a zoom past the resample factors, the first again. */
const SEQUENCE: readonly Box[] = [
  [
    [-4, 4],
    [-3, 3],
  ],
  [
    [1.5, 9.5],
    [-3, 3],
  ],
  [
    [-0.5, 0.5],
    [-0.375, 0.375],
  ],
  [
    [-4, 4],
    [-3, 3],
  ],
];
/** Halfway between two boxes, for the decisions between the views. */
const between = (a: Box, b: Box): Box =>
  [0, 1].map(k => [0, 1].map(e => (a[k][e] + b[k][e]) / 2)) as unknown as Box;

/** The first place `a` and `b` differ, or undefined: numbers by `Object.is`, arrays element by element. */
function difference(
  a: unknown,
  b: unknown,
  skip: ReadonlySet<string>,
  path = ''
): string | undefined {
  if (typeof a === 'number' || typeof b === 'number') {
    return Object.is(a, b) ? undefined : `${path}: ${String(a)} ≠ ${String(b)}`;
  }
  if (a === b) return undefined;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return `${path}: ${String(a)} ≠ ${String(b)}`;
  }
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b) || Array.isArray(a) || Array.isArray(b)) {
    const x = a as ArrayLike<unknown>;
    const y = b as ArrayLike<unknown>;
    if (a.constructor !== b.constructor)
      return `${path}: ${a.constructor.name} ≠ ${b.constructor.name}`;
    if (x.length !== y.length) return `${path}.length: ${x.length} ≠ ${y.length}`;
    for (let i = 0; i < x.length; i++) {
      const d = difference(x[i], y[i], skip, `${path}[${i}]`);
      if (d) return d;
    }
    return undefined;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    const d = difference(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
      skip,
      `${path}.${k}`
    );
    if (d) return d;
  }
  return undefined;
}

const NOTHING = new Set<string>();
/** What a sweep that reused its samples counts differently: work done, not what it drew. */
const COUNTERS = new Set(['evals', 'omitEvals', 'refineEvals', 'microEvals', 'intervalEvals']);

/** The stage's output, whatever kind it is. */
function outputOf(out: StageOutputs, id: StageId): unknown {
  return out.curves[id] ?? out.contours[id] ?? out.sets[id] ?? out.drawings[id] ?? out.bakes[id];
}

interface Case {
  name: string;
  cells: readonly (string | Omit<CellInput, 'id'>)[];
  /** The cell whose stage is followed. */
  cell?: string;
  kind: string;
  /** The sequence's boxes times this: a dense curve seen zoomed out. */
  scale?: number;
  /** Views after the sequence, not scaled: where the record decides. */
  more?: readonly Box[];
  /** More of the view (`perPixel`, …), given the stage. */
  view?: (stage: StageId) => Partial<ViewRanges>;
}

const slider = (source: string, min = 0, max = 4): Omit<CellInput, 'id'> => ({
  source,
  slider: { min, max },
});

const CASES: readonly Case[] = [
  {
    name: 'an explicit curve',
    cells: [slider('a := 1'), 'y = a * sin(1 / x) + x^2 / 8'],
    kind: 'cpu-sample-curve',
  },
  {
    name: 'a family of curves',
    cells: ['{ y = k * sin(x) : k in 1..3 }'],
    kind: 'cpu-sample-curve',
  },
  {
    name: 'an implicit curve (lines)',
    cells: [slider('a := 0.5', -1, 1), 'sin(x * y) = a'],
    kind: 'cpu-contour',
  },
  {
    name: 'an implicit curve left to the per-pixel renderer',
    cells: ['tan(x * y) = 1'],
    kind: 'cpu-contour',
    scale: 4,
    // Zoomed in to where a curve left before stays left and a fresh one is not: the record decides.
    more: [
      [
        [-2.8, 2.8],
        [-2.1, 2.1],
      ],
      [
        [-2.4, 2.4],
        [-1.8, 1.8],
      ],
    ],
    view: stage => ({ perPixel: [stage] }),
  },
  {
    name: 'a dense implicit curve (lines), zoomed out',
    cells: ['tan(x * y) = 1'],
    kind: 'cpu-contour',
    scale: 4,
  },
  {
    name: 'a family of implicit curves',
    cells: ['{ x^2 + y^2 = k : k in 1..3 }'],
    kind: 'cpu-contour',
  },
  {
    name: 'a parametric curve',
    cells: ['{ (cos(3 * t), sin(2 * t)) : 0 <= t <= 2 * pi }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a family of parametric curves',
    cells: ['{ (k * cos(t), sin(t) / k) : 0 <= t <= 2 * pi, k in 1..3 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a region',
    cells: ['{ (x, y) : -1 <= x <= 1, x^2 <= y <= 1 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a flow',
    cells: ['{ flow((-y, x), (1, 0), t) : -1 <= t <= 2 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a flow that blows up (flowStops)',
    cells: ['{ flow((x^2, 1), (1, 0), t) : 0 <= t <= 3 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a lookup table',
    cells: [slider('k := 1', 0.5, 4), '3 * jsonly(k * x) * sin(y)'],
    cell: 'c1',
    kind: 'cpu-bake-1d',
  },
  {
    name: 'a parametric curve over its budget (overBudget)',
    cells: ['{ (t, sum(sin(k * t), k in 1..65536)) : 0 <= t <= 6 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a parametric curve beyond a limit (beyondLimits)',
    cells: ['{ (t, capped(20000, t)) : 0 <= t <= 6 }'],
    kind: 'cpu-sample-sweep',
  },
  {
    name: 'a family cut short (cutShort, cut)',
    cells: [slider('n := 1500', 1, 2000), 'A := { k : k in 1..n }', 'x^2 + y^2 = A / 100'],
    cell: 'c2',
    kind: 'cpu-contour',
  },
];

/** The case's plan, the stage followed, and a maker of evaluators with every shared value computed. */
function setUp(c: Case) {
  const compiled = compile(c.cells);
  const cellId = c.cell ?? `c${c.cells.length - 1}`;
  const plan = compiled.plan;
  const stage = plan.cells[cellId].stages.find(
    id => plan.stages.find(s => s.id === id)?.kind === c.kind
  );
  if (!stage) throw new Error(`${c.name}: no ${c.kind} stage in ${plan.cells[cellId].stages}`);
  const uniforms = plan.stages.filter(s => s.kind === 'cpu-uniforms').map(s => s.id);
  const make = (): Evaluator => {
    const ev = createEvaluator(compiled, ctx);
    ev.run(uniforms, { ranges: {} });
    return ev;
  };
  const k = c.scale ?? 1;
  const view = (ev: Evaluator, box: Box) => viewOf(ev, box[0], box[1], c.view?.(stage) ?? {});
  const scaled = (box: Box): Box => [
    [box[0][0] * k, box[0][1] * k],
    [box[1][0] * k, box[1][1] * k],
  ];
  const sequence = [...SEQUENCE.map(scaled), ...(c.more ?? [])];
  return { stage, make, view, sequence };
}

/** What a cell reads of the last runs: the decisions and the readouts that come from a run. */
function readouts(ev: Evaluator, view: ViewRanges) {
  return {
    overBudget: ev.overBudget(),
    cutShort: ev.cutShort(),
    beyondLimits: ev.beyondLimits(view),
    flowStops: ev.flowStops(),
    cut: ev.plan.stages.map(s => ('cellId' in s ? (ev.cut(s.cellId) ?? null) : null)),
  };
}

test('2753: two evaluators with equal slots and an equal record run a stage to equal outputs and records', async t => {
  await loadContour();
  for (const c of CASES) {
    const { stage, make, view, sequence } = setUp(c);
    const a = make();
    let failures = 0;
    for (const [i, box] of sequence.entries()) {
      const before = a.record(stage);
      const b = make();
      b.load(a.slots.slice());
      b.adopt(stage, before);
      const outA = outputOf(a.run([stage], view(a, box)), stage);
      const outB = outputOf(b.run([stage], view(b, box)), stage);
      const skip = c.kind === 'cpu-sample-sweep' ? COUNTERS : NOTHING;
      const out = difference(outA, outB, skip, 'output');
      const rec = difference(a.record(stage), b.record(stage), NOTHING, 'record');
      if (outA === undefined) t.fail(`${c.name}, view ${i}: no output`);
      if (out) t.fail(`${c.name}, view ${i}: ${out}`);
      if (rec) t.fail(`${c.name}, view ${i}: ${rec}`);
      if (outA === undefined || out || rec) failures++;
    }
    if (failures === 0) t.pass(`${c.name}: ${sequence.length} views, same outputs and records`);
  }
  t.end();
});

test('2753: an evaluator that only adopts the records decides and reports as the one that ran', async t => {
  await loadContour();
  for (const c of CASES) {
    const { stage, make, view, sequence } = setUp(c);
    const a = make();
    const only = make();
    let failures = 0;
    const check = (what: string, d: string | undefined) => {
      if (d) {
        t.fail(`${c.name}, ${what}: ${d}`);
        failures++;
      }
    };
    for (const [i, box] of sequence.entries()) {
      a.run([stage], view(a, box));
      only.load(a.slots.slice());
      only.adopt(stage, a.record(stage));
      const next = sequence[(i + 1) % sequence.length];
      for (const probe of [...sequence, between(box, next)]) {
        const v = view(a, probe);
        const mine = (ids: readonly StageId[]) => ids.filter(id => id === stage);
        check(
          `after view ${i}, onViewChange at ${JSON.stringify(probe)}`,
          difference(mine(a.onViewChange(v)), mine(only.onViewChange(v)), NOTHING)
        );
        check(
          `after view ${i}, onViewRest at ${JSON.stringify(probe)}`,
          difference(mine(a.onViewRest(v)), mine(only.onViewRest(v)), NOTHING)
        );
      }
      const v = view(a, box);
      check(`after view ${i}, readouts`, difference(readouts(a, v), readouts(only, v), NOTHING));
    }
    if (failures === 0) t.pass(`${c.name}: the same decisions and readouts from the records alone`);
  }
  t.end();
});

test('2753: the test programs report what they are there for', async t => {
  await loadContour();
  const reported = (name: string) => {
    const c = CASES.find(k => k.name.startsWith(name))!;
    const { stage, make, view, sequence } = setUp(c);
    const a = make();
    a.run([stage], view(a, sequence[0]));
    return { a, record: a.record(stage), view: view(a, sequence[0]) };
  };
  t.ok(reported('a parametric curve over').a.overBudget().length > 0, 'over budget');
  t.ok(reported('a family cut short').a.cutShort().length > 0, 'cut short');
  t.ok(reported('a flow that blows up').a.flowStops().length > 0, 'a flow stop');
  const beyond = reported('a parametric curve beyond');
  t.ok(beyond.a.beyondLimits(beyond.view).length > 0, 'beyond a limit');
  t.ok(beyond.record.swept?.beyond !== undefined, 'kept in the sweep record too');
  t.ok(reported('an implicit curve left').record.leftDense, 'left to the per-pixel renderer');
  t.end();
});

test('2753: an adopted sweep record with `beyond` reports it through beyondLimits', t => {
  const c = CASES.find(k => k.name.startsWith('a parametric curve beyond'))!;
  const { stage, make, view, sequence } = setUp(c);
  const a = make();
  const v = view(a, sequence[0]);
  a.run([stage], v);
  a.run([stage], v); // the second run reuses its samples and calls nothing
  const record = a.record(stage);
  t.ok(record.swept?.beyond, 'the record keeps the warning with the samples');
  const only = make();
  only.adopt(stage, { swept: record.swept! });
  t.deepEqual(
    only.beyondLimits(v).map(d => d.limit),
    [],
    'the sweep entry alone is not a run that asked beyond'
  );
  only.adopt(stage, record);
  t.deepEqual(
    only.beyondLimits(v).map(d => d.limit),
    a.beyondLimits(v).map(d => d.limit),
    'the whole record: the same warning'
  );
  only.run([stage], v);
  t.deepEqual(
    only.beyondLimits(v).map(d => d.limit),
    ['function-range'],
    'and its next run, which samples afresh, still reports it'
  );
  t.end();
});

test('2753: a record is plain data, and adopt and load replace what was there', async t => {
  await loadContour();
  for (const c of CASES) {
    const { stage, make, view, sequence } = setUp(c);
    const a = make();
    for (const box of sequence) a.run([stage], view(a, box));
    for (const s of a.plan.stages) {
      const r = a.record(s.id);
      const d = difference(structuredClone(r), r, NOTHING);
      if (d) t.fail(`${c.name}, ${s.id}: structuredClone changes it: ${d}`);
    }
    const r = a.record(stage);
    t.notEqual(a.record(stage), r, `${c.name}: each record is a copy`);
    a.adopt(stage, {});
    t.deepEqual(a.record(stage), {}, `${c.name}: an empty record deletes every entry`);
    a.adopt(stage, r);
    t.equal(
      difference(a.record(stage), r, NOTHING),
      undefined,
      `${c.name}: and adopt puts it back`
    );
  }
  const { make } = setUp(CASES[0]);
  const ev = make();
  t.throws(
    () => ev.load(new Float64Array(ev.slots.length + 1)),
    RangeError,
    'load: another length'
  );
  t.throws(() => ev.adopt('nope' as StageId, {}), RangeError, 'adopt: no such stage');
  const values = ev.slots.map((_, k) => k + 0.5);
  ev.load(values);
  t.deepEqual(Array.from(ev.slots), Array.from(values), 'load copies every slot value in');
  t.end();
});

test('2753: attributesAt leaves the record of a sweep whose members read `selected` unchanged', t => {
  const compiled = compileProgram(
    {
      cells: [
        {
          id: 'p',
          source: '{ (k * cos(t), sin(t)) : 0 <= t <= 2 * pi, k in 1..3 }',
          perSample: { 'parametric-curve': ['line-width'] },
          display: { 'line-width': 'if(selected, 3, 1) * (1 + k)' },
        },
        {
          id: 'q',
          source: '{ (k, k^2 / 1000000) : k in 1..3000 }',
          perSample: { 'point-set': ['point-size'] },
          display: { 'point-size': 'if(selected, 3, 1) * k' },
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const errors = compiled.diagnostics.filter(d => d.severity === 'error');
  t.deepEqual(errors, [], 'no error');
  const ev = createEvaluator(compiled.value, ctx);
  const selectedOf = (cellId: string) =>
    compiled.value.plan.slots.find(
      s =>
        s.source.kind === 'slider' &&
        s.source.symbol === symbolId(`def:${selectionSliderName(cellId)}`)
    );
  for (const cellId of ['p', 'q']) {
    const stage = ev.plan.cells[cellId].stages.find(
      id => ev.plan.stages.find(s => s.id === id)?.kind === 'cpu-sample-sweep'
    )!;
    const v = viewOf(ev, [-4, 4], [-3, 3]);
    const out = ev.run(ev.all(), v);
    const slot = selectedOf(cellId);
    t.ok(slot, `${cellId}: has a selected slider`);
    if (!slot || slot.source.kind === 'derived') continue;
    const before: StageRecord = ev.record(stage);
    const output = out.sets[stage] ?? out.drawings[stage];
    t.ok(
      ev.attributesAt(stage, output, new Map([[slot.source.symbol, 1]]), v),
      `${cellId}: attributes`
    );
    t.equal(
      difference(ev.record(stage), before, NOTHING),
      undefined,
      `${cellId}: the record is as it was`
    );
    // What a record does not show: the kept samples are still the ones for these slots.
    const again = ev.run([stage], v);
    t.equal(
      difference(outputOf(again, stage), output, COUNTERS),
      undefined,
      `${cellId}: the next run draws the same`
    );
    const evals = (o: unknown) => (o as { evals: number }).evals;
    const fresh = createEvaluator(compiled.value, ctx);
    fresh.run(fresh.all(), v);
    const reused = evals(outputOf(fresh.run([stage], v), stage));
    t.equal(
      evals(outputOf(again, stage)),
      reused,
      `${cellId}: and reuses its samples, as without attributesAt`
    );
  }
  t.end();
});
