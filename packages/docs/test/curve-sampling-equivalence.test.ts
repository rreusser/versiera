/**
 * Ticket 0301: the math evaluator's adaptive curve sampling against the
 * plot's sampler as `Function1DLayer` drives it today
 * (`packages/plot/src/plot-types/explicit2d.ts` `resample`, tickets 0070,
 * 0071, 0255), on every docs curve and on ticket 0071's discontinuity
 * cases.
 *
 * Today's side is modeled here from the layer, step for step: the 3×
 * window, the 4800-point grid, a fit pass (refine at the in-view grid
 * range, fit the view to the grid without samples near poles, refine
 * again when the fit moved the dependent span more than 4×) or a plain
 * view-driven pass, with the plot's own `sampleGrid`/`refineCurve`.
 * The evaluator's side is `createEvaluator(compileProgram(...))`:
 * `run` with `fit`, the same fit, then `onViewChange` and `run`.
 *
 * Two comparisons per curve and view:
 *
 * - **Port**: the plot's sampler on the evaluator's own kernel. Equal
 *   point for point (xs, ys, breaks, poles): the sampler and the window
 *   policy moved without change.
 * - **Pipeline**: the plot's sampler on the old planner-compiled function
 *   (the code the plot ran before ticket 0057). Equal point for point
 *   wherever the two functions agree bit for bit; codegen writes operands
 *   as written rather than CAS-simplified (compiler.md §2.11), so where a
 *   value differs in the last bits a refinement or bisection may decide
 *   differently. The tolerance is then on the picture: the same number of
 *   points, breaks and poles. The test reports how many curves matched
 *   exactly.
 *
 * Ticket 0060 deleted the planner. The pipeline side is
 * `recorded/adaptive-curves.json` (see `recorded.ts`): per sampling, its
 * point, break and pole counts and a fingerprint of every number, so
 * "point for point" is a fingerprint match. Before the deletion the 8
 * samplings within tolerance (the `notes` curves, `x / width`) were also
 * checked to lie on each other's polyline within 1e-9; the old points are
 * not recorded, and `evaluator-equivalence` checks those curves' values
 * against the recorded old samples to 1e-9 instead.
 */

import test from 'tape';
import {
  OperationRegistry,
  compileProgram,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/core';
import { viewAxisOf, type CellInput, type SymbolId } from '@versiera/core/analysis';
import {
  createEvaluator,
  instantiateKernels,
  type CurveOutput,
  type Evaluator,
  type ViewRanges,
} from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { isShaderCell, isTextCell, identifyCells } from '@versiera/plot/internals';
// Ticket 0057 deleted the plot's copy of the sampler; math's is the same
// code (ticket 0301), so the old layer is modeled with it.
import { refineCurve, sampleGrid, type CurveSamples } from '@versiera/core/evaluator';
import { corpusFiles } from './corpus-files.js';
import { curveFingerprint, loadRecorded } from './recorded.js';

// explicit2d.ts's constants.
const SAMPLE_COUNT = 4800;
const MAX_EXTRA_EVALS = 8192;
const SAMPLE_WINDOW_FACTOR = 3;
const DEP_RESAMPLE_FACTOR = 4;
const POLE_MARGIN = 1 / 40;

/** A view: visible ranges along the independent and dependent axis, and the plot's size. */
interface Screen {
  name: string;
  indep: [number, number];
  dep: [number, number];
  indepPx: number;
  depPx: number;
}
const SCREENS: Screen[] = [
  { name: '640×480 [-5,5]²', indep: [-5, 5], dep: [-5, 5], indepPx: 640, depPx: 480 },
  { name: '800×600 zoomed', indep: [0.5, 2.5], dep: [-3, 3], indepPx: 800, depPx: 600 },
];

/** Ticket 0071's discontinuity cases (and 0192's domain edges). */
const DISCONTINUITIES = [
  'y = tan(x)',
  'y = 1 / x',
  'y = floor(x)',
  'y = atan(1000 * x)',
  'y = sin(1 / x)',
  'y = sqrt(4 - x * x)',
  'y = sqrt(x * x - 4)',
  'y = log(x)',
  'y = x - floor(x)',
];

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(createExtendedLibrary());
  return { registry };
}

/** `finiteRangeInWindow` from explicit2d.ts. */
function finiteRangeInWindow(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  xWindow: [number, number],
  poles: readonly number[],
  margin: number
): [number, number] | null {
  const [xLo, xHi] = xWindow;
  const near = poles.filter(p => p >= xLo - margin && p <= xHi + margin);
  let min = Infinity;
  let max = -Infinity;
  let any = false;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (x < xLo || x > xHi) continue;
    if (near.some(p => Math.abs(x - p) < margin)) continue;
    const v = ys[i];
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
      any = true;
    }
  }
  return any ? [min, max] : null;
}

/**
 * Today's `Function1DLayer.resample(plan, view, reportExtent)`, with the
 * View's auto-fit taken as "the dependent range becomes the reported
 * extent". Returns the samples and the dependent range the view ends at.
 */
function plotResample(
  f: (x: number) => number,
  s: Screen,
  fit: boolean
): { samples: CurveSamples; dep: [number, number] } {
  const [lo, hi] = s.indep;
  const half = (hi - lo) / 2;
  const center = (lo + hi) / 2;
  const span = half * SAMPLE_WINDOW_FACTOR;
  const grid = sampleGrid(f, [center - span, center + span], SAMPLE_COUNT);
  const pxPerX = s.indepPx / (hi - lo);
  let viewDep: [number, number] = s.dep;
  let sampledDepSpan = 0;
  const refine = (dep: [number, number]): CurveSamples => {
    sampledDepSpan = dep[1] - dep[0];
    return refineCurve(f, grid, {
      maxExtraEvals: MAX_EXTRA_EVALS,
      pxPerX,
      pxPerY: s.depPx / sampledDepSpan,
      yCenter: (dep[0] + dep[1]) / 2,
      ySpan: sampledDepSpan,
    });
  };
  if (!fit) return { samples: refine(viewDep), dep: viewDep };
  const raw = finiteRangeInWindow(grid.xs, grid.ys, [lo, hi], [], 0);
  let out = refine(raw && raw[1] > raw[0] ? raw : viewDep);
  const fitted = out.poles.length
    ? finiteRangeInWindow(grid.xs, grid.ys, [lo, hi], out.poles, POLE_MARGIN * (hi - lo))
    : raw;
  const range = fitted ?? raw;
  if (range !== null && range[1] > range[0]) viewDep = range;
  const ratio = (viewDep[1] - viewDep[0]) / sampledDepSpan;
  if (!(ratio > 1 / DEP_RESAMPLE_FACTOR && ratio < DEP_RESAMPLE_FACTOR)) out = refine(viewDep);
  return { samples: out, dep: viewDep };
}

/** The same two flows through the evaluator. */
function evaluatorResample(
  ev: Evaluator,
  stage: { id: string; independent: SymbolId; dependent: SymbolId },
  s: Screen,
  fit: boolean
): CurveOutput {
  const view = (dep: [number, number]): ViewRanges => ({
    ranges: { [stage.independent]: s.indep, [stage.dependent]: dep },
    pixels: { [stage.independent]: s.indepPx, [stage.dependent]: s.depPx },
  });
  let out = ev.run([stage.id], { ...view(s.dep), fit: fit ? [stage.dependent] : [] }).curves[
    stage.id
  ];
  if (!fit) return out;
  // The view's auto-fit (stays in plot): the grid without samples near poles.
  const [lo, hi] = s.indep;
  const grid = out.grid!;
  const raw = finiteRangeInWindow(grid.xs, grid.ys, [lo, hi], [], 0);
  const fitted = out.poles!.length
    ? finiteRangeInWindow(grid.xs, grid.ys, [lo, hi], out.poles!, POLE_MARGIN * (hi - lo))
    : raw;
  const range = fitted ?? raw;
  const dep = range !== null && range[1] > range[0] ? range : s.dep;
  // Other curves of the program may be listed too (never sampled here).
  if (ev.onViewChange(view(dep)).includes(stage.id)) {
    out = ev.run([stage.id], view(dep)).curves[stage.id];
  }
  return out;
}

/** The old pipeline's sampling of one curve on one screen (see the header). */
interface RecordedSampling {
  points: number;
  breaks: number;
  poles: number;
  fingerprint: string;
}

const RECORDED = loadRecorded<RecordedSampling>('adaptive-curves');

const same = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.from(a).every((v, i) => Object.is(v, b[i]));

interface Curve {
  label: string;
  stage: { id: string; independent: SymbolId; dependent: SymbolId };
  ev: Evaluator;
  /** The evaluator's own kernel, for the port check. */
  kernel: (x: number) => number;
  /** The old pipeline's samplings, by `<label> <screen>[ fit]`. */
  old: Record<string, RecordedSampling>;
}

/** Every curve stage of one program, with its kernel and the old pipeline's samplings. */
function curvesOf(
  label: string,
  cells: readonly {
    id: string;
    value: string;
    slider?: { min?: number; max?: number };
    display?: { axes?: unknown };
  }[],
  axes: readonly string[] | undefined,
  complex: string | null | undefined
): Curve[] {
  const ctx = context();
  const input: CellInput[] = cells.map(c =>
    c.slider
      ? { id: c.id, source: c.value, slider: { min: c.slider.min ?? 0, max: c.slider.max ?? 1 } }
      : {
          id: c.id,
          source: c.value,
          ...(Array.isArray(c.display?.axes) ? { axes: c.display.axes as readonly string[] } : {}),
        }
  );
  const compiled = compileProgram(
    { cells: input, axes: axes ?? ['x', 'y'], complex: complex === undefined ? 'z' : complex },
    ctx
  ).value;
  const ev = createEvaluator(compiled, ctx);
  ev.run(ev.all(), { ranges: {} }); // derived slots
  const { kernels } = instantiateKernels(compiled, ctx.registry);

  const old = RECORDED[label] ?? {};

  return compiled.plan.stages.flatMap(stage => {
    if (stage.kind !== 'cpu-sample-curve') return [];
    const k = kernels[stage.id];
    if (k?.kind !== 'sample') return [];
    const source = cells.find(c => c.id === stage.cellId)?.value;
    return [
      {
        label: `${label} \`${source}\``,
        // Ranges are per screen direction (D33 §2): keyed by the view axis.
        stage: {
          id: stage.id,
          independent: viewAxisOf(stage, compiled.plan, stage.independent),
          dependent: viewAxisOf(stage, compiled.plan, stage.dependent),
        },
        ev,
        kernel: (x: number) => k.run(x, ev.slots),
        old,
      },
    ];
  });
}

let ported = 0;
let exact = 0;
let toleranced = 0;

function compare(t: test.Test, curve: Curve): void {
  for (const s of SCREENS) {
    for (const fit of [true, false]) {
      const what = `${curve.label} ${s.name}${fit ? ' fit' : ''}`;
      const got = evaluatorResample(curve.ev, curve.stage, s, fit);

      const port = plotResample(curve.kernel, s, fit).samples;
      const portSame =
        same(got.xs, port.xs) &&
        same(got.ys, port.ys) &&
        same(got.breakBefore!, port.breakBefore) &&
        same(got.poles!, port.poles);
      t.ok(portSame, `${what}: equals the plot's sampler on the same kernel, point for point`);
      ported++;

      const want = curve.old[what];
      if (!want) {
        t.fail(`${what}: nothing recorded (the planner did not precompute it)`);
        continue;
      }
      if (curveFingerprint(got.xs, got.ys, got.breakBefore!, got.poles!) === want.fingerprint) {
        exact++;
        t.pass(`${what}: equals the old plot sampling point for point`);
        continue;
      }
      toleranced++;
      t.equal(got.xs.length, want.points, `${what}: same number of points`);
      t.equal(got.breakBefore!.length, want.breaks, `${what}: same breaks`);
      t.equal(
        new Set(got.poles!.map(p => p.toPrecision(6))).size,
        want.poles,
        `${what}: same poles`
      );
    }
  }
}

const files = corpusFiles();

for (const { slug, load } of files) {
  // An example added after ticket 0060 deleted the planner has no recorded
  // baseline; corpus.test.ts and the new pipeline's own tests cover it.
  if (!(slug in RECORDED)) continue;
  test(`curve sampling equivalence: ${slug}`, t => {
    const example = load();
    const spec = parsePlotSpec(example.definition);
    const cells = identifyCells(spec.cells ?? []).flatMap(c =>
      isTextCell(c) || isShaderCell(c) ? [] : [c]
    );
    const curves = curvesOf(slug, cells, spec.view?.axes, spec.view?.complex);
    if (curves.length === 0) t.comment('no curves');
    for (const curve of curves) compare(t, curve);
    t.end();
  });
}

test('curve sampling equivalence: ticket 0071 discontinuities', t => {
  for (const source of DISCONTINUITIES) {
    for (const curve of curvesOf('0071', [{ id: 'c', value: source }], undefined, undefined)) {
      compare(t, curve);
    }
  }
  t.end();
});

test('curve sampling equivalence: coverage', t => {
  t.ok(ported > 50, `${ported} samplings compared with the plot's sampler on the same kernel`);
  t.comment(`${exact} equal today's pipeline point for point; ${toleranced} within tolerance`);
  // Not asserted: the old side is a recording (ticket 0060), and V8 versions
  // differ in the last bit of some Math functions, so how many are bit-exact
  // depends on the Node that runs this (Node 26 locally: all; CI's 24: 52 of
  // 144). Every sampling must still match within tolerance.
  t.end();
});
