/**
 * Node benchmarks of planning and the CPU stages (ticket 2253, epic 2250).
 * It imports the built package (`dist`, through its exports) and times
 * only exported functions.
 *
 *   npm run build:libs
 *   npm run bench --workspace=packages/core                 # everything, about 2 min
 *   npm run bench --workspace=packages/core -- contour      # the benchmarks whose name contains a word
 *   npm run bench --workspace=packages/core -- --json a.json   # saved in packages/core/
 *   npm run perf:compare --workspace=packages/docs -- ../math/a.json ../math/b.json
 *
 * Three groups, on definitions written here and sized to take
 * milliseconds:
 *
 * - planning: each phase that is exported on its own (`parseProgram`,
 *   `analyze`, `simplifyProgram`, `analyzeAndPlan`, `codegenPlan`) and
 *   the whole of `compileProgram`. Planning over the docs corpus is
 *   `npm run bench:planning --workspace=packages/docs`: the corpus and the
 *   way the plot turns a definition into a program input live there.
 * - evaluator, by stage kind: `createEvaluator`, a first `run` of every
 *   stage, `run` after a slider moves, and `run` after the view pans far
 *   enough to resample.
 * - kernels with their own tickets: `sampleColors`, `sampleCurve`,
 *   `contourZero`, on plain JavaScript functions.
 *
 * A profile of one benchmark (docs/performance.md, "Node benchmarks"):
 *
 *   node --cpu-prof --cpu-prof-dir=prof --import tsx packages/core/bench/main.ts 'cpu-contour / first run'
 */
import {
  composeRegistry,
  compileProgram,
  codegenPlan,
  type CompiledPlan,
  type MultiTargetLibrary,
} from '@versiera/core';
import {
  HOST_NAMES,
  analyze,
  analyzeAndPlan,
  fold,
  parseProgram,
  realCellsOf,
  simplifyProgram,
  type CellInput,
  type ProgramInput,
  type SymbolId,
} from '@versiera/core/analysis';
import {
  CURVE_EXTRA_EVALS,
  CURVE_GRID_SAMPLES,
  contourZero,
  createEvaluator,
  loadContour,
  sampleCurve,
  type Evaluator,
  type ViewRanges,
} from '@versiera/core/evaluator';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOptions, runBenchmarks, staleBuilds, type Benchmark } from './harness.js';

const options = parseOptions(process.argv.slice(2), { minMs: 100 });

/**
 * A function with no GPU form, so a field that calls it is baked into
 * lookup tables on the CPU (`cpu-bake-1d`): a sawtooth's Fourier series.
 */
const benchLibrary: MultiTargetLibrary = {
  name: 'bench',
  priority: 200,
  operations: [
    {
      name: 'saw',
      signatures: [
        {
          argTypes: ['real'],
          returnType: 'real',
          targets: {
            'js-runtime': {
              evaluate: ((x: number) => {
                let s = 0;
                for (let k = 1; k <= 24; k++) s += Math.sin(k * x) / k;
                return s;
              }) as (...args: unknown[]) => unknown,
            },
          },
        },
      ],
    },
  ],
};
const ctx = { registry: composeRegistry([benchLibrary]) };

/** A slider `a` in [0, 2], then the cells; `a` moves for "uniform change". */
const program = (cells: readonly string[]): ProgramInput => ({
  cells: [
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    ...cells.map((source, i): CellInput => ({ id: `c${i + 1}`, source })),
  ],
  axes: ['x', 'y'],
  complex: 'z',
  host: HOST_NAMES,
});
const many = (n: number, f: (k: number) => string) => Array.from({ length: n }, (_, i) => f(i + 1));

/** One definition per stage kind, named by the kind it is made of. */
const DEFINITIONS: Record<string, { what: string; input: ProgramInput }> = {
  'cpu-uniforms': {
    what: '200 derived values in a chain',
    input: program([
      ...many(200, k => `b${k} := sin(a * ${k}) + ${k > 1 ? `0.5 * b${k - 1}` : 'a'}`),
      '(b200, 0)',
    ]),
  },
  'cpu-sample-curve': {
    what: '8 curves with poles, adaptive',
    input: program(
      many(8, k => `y = sin(a * x * ${k}) + 0.2 * sin(13 * x) * cos(a * x^2) + tan(x / ${k})`)
    ),
  },
  'cpu-contour': {
    what: 'one implicit curve',
    input: program(['sin(a * x * y) + cos(x) = 0.3 * y']),
  },
  'cpu-bake-1d': {
    what: 'a field over two lookup tables',
    input: program(['saw(a * x) + saw(a * y)']),
  },
  'gpu-field': {
    what: 'a complex field (uniforms packed only)',
    input: program(['z^2 + a']),
  },
  'cpu-sample-sweep': {
    what: 'a family of 20 parametric curves',
    input: program([
      '{ (cos(t) * (1 + 0.3 * cos(a * k * t)), sin(t) * (1 + 0.3 * sin(k * t))) : 0 <= t <= 2*pi, k in 1..20..1 }',
    ]),
  },
  'cpu-points': {
    what: '200 point cells',
    input: program(many(200, k => `(cos(a * ${k}), sin(${k} / a))`)),
  },
  'cpu-drawings': {
    what: '200 circle cells',
    input: program(many(200, k => `circle((cos(a * ${k}), sin(${k})), 0.05 * a)`)),
  },
};

// The view the plot would show, and one far enough away that every
// view-dependent stage resamples (past `SAMPLE_WINDOW_FACTOR` and the
// contour and table windows).
const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
const view = (dx: number): ViewRanges => ({
  ranges: { [X]: [-5 + dx, 5 + dx], [Y]: [-4, 4] },
  pixels: { [X]: 1000, [Y]: 800 },
});
const VIEWS = [view(0), view(40)];
const A = 'def:a' as SymbolId;

await loadContour();

const benches: Benchmark[] = [];
const add = <S>(b: Benchmark<S>) => benches.push(b as unknown as Benchmark);
const problem = (p: string) => console.log(`problem: ${p}`);

/**
 * `make()` once, on first use: a benchmark prepares in its untimed
 * `setup`, so a filtered run (and its CPU profile) prepares only what it
 * times.
 */
function once<T>(make: () => T): () => T {
  let made: { value: T } | undefined;
  return () => (made ??= { value: make() }).value;
}

/** The stage kinds a pan re-runs; the others have no "view change". */
const VIEW_KINDS = new Set(['cpu-sample-curve', 'cpu-contour', 'cpu-bake-1d']);

for (const [kind, { input }] of Object.entries(DEFINITIONS)) {
  /** The definition planned, checked once: no error, and it plans `kind`. */
  const planned = once(() => {
    const r = compileProgram(input, ctx);
    for (const d of r.diagnostics) if (d.severity === 'error') problem(`${kind}: ${d.message}`);
    const kinds = [...new Set(r.value.plan.stages.map(s => s.kind))];
    if (!kinds.includes(kind as never)) problem(`${kind}: plans ${kinds.join(', ')}`);
    const { program, plan } = analyzeAndPlan(input, ctx).value;
    return {
      compiled: r.value,
      folded: fold(analyze(input, ctx).value, ctx).value,
      realCells: realCellsOf(input),
      program,
      plan,
    };
  });
  type Planned = ReturnType<typeof planned>;

  // ── Planning ──
  const p = `planning / ${kind}`;
  const phase = (name: string, fn: (s: Planned) => unknown) =>
    add({ name: `${p} / ${name}`, setup: planned, fn });
  phase('parseProgram', () => parseProgram(input));
  phase('analyze', () => analyze(input, ctx));
  phase('simplifyProgram', s => simplifyProgram(s.folded, ctx, { realCells: s.realCells }));
  phase('analyzeAndPlan', () => analyzeAndPlan(input, ctx));
  phase('codegenPlan', s => codegenPlan(s.plan, s.program, ctx));
  phase('compileProgram', () => compileProgram(input, ctx));

  // ── The evaluator, by stage kind ──
  const g = `evaluator / ${kind}`;
  const compiled = (): CompiledPlan => planned().compiled;
  add({ name: `${g} / createEvaluator`, setup: compiled, fn: c => createEvaluator(c, ctx) });
  add({
    name: `${g} / first run`,
    setup: () => createEvaluator(compiled(), ctx),
    fn: (ev: Evaluator) => ev.run(ev.all(), VIEWS[0]),
  });
  /** An evaluator that has drawn `VIEWS[0]`, kept across iterations. */
  const drawn = () => {
    const ev = createEvaluator(compiled(), ctx);
    ev.run(ev.all(), VIEWS[0]);
    return ev;
  };
  // Each iteration moves `a` to the other value.
  const forSlider = once(() => {
    const ev = drawn();
    if (ev.setUniform(A, 1.25).length === 0) problem(`${kind}: moving a re-runs nothing`);
    return ev;
  });
  let flip = 0;
  add({
    name: `${g} / uniform change`,
    setup: forSlider,
    fn: ev => {
      flip ^= 1;
      return ev.run(ev.setUniform(A, flip ? 1 : 1.25), VIEWS[0]);
    },
  });
  if (!VIEW_KINDS.has(kind)) continue;
  // Each iteration pans to the other view; its own evaluator, so the slider's does not move.
  const forView = once(() => {
    const ev = drawn();
    if (ev.onViewChange(VIEWS[1]).length === 0) problem(`${kind}: a pan re-runs nothing`);
    return ev;
  });
  let at = 0;
  add({
    name: `${g} / view change`,
    setup: forView,
    fn: ev => {
      at ^= 1;
      const v = VIEWS[at];
      return ev.run(ev.onViewChange(v), v);
    },
  });
}

// ── Kernels ───────────────────────────────────────────────────────────

// `sampleColors` (ticket 2021): 2^18 samples of one per-sample color.
const N = 1 << 18;
for (const [label, color] of [
  ['viridis', 'interpolateViridis((y + 1) / 2)'],
  ['oklab mix', "interpolateOklab(interpolateViridis((y + 1) / 2), color('white'), 0.3)"],
] as const) {
  const prepared = once(() => {
    const r = compileProgram(
      {
        cells: [
          {
            id: 'c',
            source: 'y = sin(x)',
            display: { color },
            perSample: { 'explicit-curve': ['lineWidth', 'color'] },
            colors: ['color'],
          },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    const tree = (r.value.plan.display?.c?.color as { tree?: unknown } | undefined)?.tree;
    const leaves = [...JSON.stringify(tree ?? null).matchAll(/"attribute":"([^"]+)"/g)].map(
      m => m[1]
    );
    if (leaves.length === 0) problem(`sampleColors ${label}: no per-sample leaf`);
    const attrs: Record<string, Float64Array> = {};
    for (const a of leaves) {
      const col = new Float64Array(N);
      for (let i = 0; i < N; i++) col[i] = Math.sin(i * 0.001);
      attrs[a] = col;
    }
    return { ev: createEvaluator(r.value, ctx), attrs };
  });
  add({
    name: `kernels / sampleColors / ${label}, 2^18 samples`,
    setup: prepared,
    fn: ({ ev, attrs }) => ev.sampleColors('c', 'color', attrs, N),
  });
}

// `sampleCurve`: the grid and budget an adaptive curve stage uses, 100 px a unit.
const curveOptions = {
  gridSamples: CURVE_GRID_SAMPLES,
  maxExtraEvals: CURVE_EXTRA_EVALS,
  pxPerX: 100,
  pxPerY: 100,
};
for (const [label, f] of [
  ['sin(x), smooth', (x: number) => Math.sin(x)],
  ['tan(x), poles', (x: number) => Math.tan(x)],
  ['sin(1/x), oscillating', (x: number) => Math.sin(1 / x)],
] as const) {
  add({
    name: `kernels / sampleCurve / ${label}`,
    fn: () => sampleCurve(f, [-5, 5], curveOptions),
  });
}

// A large stepped set (ticket 2848): 250 000 points, alone and with a value computed at each.
for (const [label, display] of [
  ['points', undefined],
  ['with a size each', { pointSize: '2 + k / 1e5' }],
] as const) {
  const points = once(() => {
    const r = compileProgram(
      {
        cells: [
          {
            id: 'p',
            source: '{ ((0.5 + k / 1.32) % 1, (0.5 + k / 1.75) % 1) : k in 1..250000 }',
            ...(display ? { display, perSample: { 'point-set': ['pointSize'] } } : {}),
          },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    const ev = createEvaluator(r.value, ctx);
    const set = Object.values(ev.run(ev.all(), VIEWS[0]).sets)[0];
    if (set?.xs.length !== 250000) problem(`250000 points, ${label}: ${set?.xs.length} drawn`);
    if (display && !set?.attributes?.pointSize) problem(`250000 points, ${label}: no sizes`);
    return ev;
  });
  add({
    name: `kernels / 250000 points / ${label}`,
    setup: points,
    fn: ev => ev.run(ev.all(), VIEWS[0]),
  });
}

// `contourZero`: a 1000 × 800 px view at `CONTOUR_CELL_PX` 4.
const grid = { nx: 250, ny: 200 };
for (const [label, f] of [
  ['circle, smooth', (x: number, y: number) => x * x + y * y - 9],
  ['sin(3xy), many lines', (x: number, y: number) => Math.sin(3 * x * y)],
  ['tan(x) - y, poles', (x: number, y: number) => Math.tan(x) - y],
] as const) {
  add({
    name: `kernels / contourZero / ${label}`,
    fn: () => contourZero(f, [-5, 5], [-4, 4], grid),
  });
}

const mathDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const stale = staleBuilds([mathDir]);
if (stale.length > 0) {
  console.log('warning: packages/core/src is newer than its dist; run `npm run build:libs` first');
}
runBenchmarks('math bench', benches, options, {
  definitions: Object.fromEntries(Object.entries(DEFINITIONS).map(([k, d]) => [k, d.what])),
  ...(stale.length > 0 ? { staleBuild: true } : {}),
});
