/**
 * Runs an accuracy battery headless (ticket 2578): each probe's cell
 * through the compiler and the evaluator as the plot drives them on a first
 * draw, and the polyline it returns against the oracle's curve.
 *
 * The probes (`probes/`) are copies of the survey's (`spikes/accuracy-2026-12/probes/`), so the
 * browser (`probe.mts` there) and this score the same views. What differs:
 * the lines are drawn from f64 here, so what the GPU's f32 does to them is
 * not seen, and each view is a first draw, never one reached from another.
 */
import { readFileSync } from 'node:fs';
import { composeRegistry } from '../../src/registry/compose-registry.js';
import type { SymbolId } from '../../src/analysis/symbols.js';
import { compileProgram } from '../../src/compiler/program.js';
import { createEvaluator } from '../../src/evaluator/evaluator.js';
import type { ViewRanges } from '../../src/evaluator/view-ranges.js';
import { loadContour } from '../../src/evaluator/contour-load.js';
import { score, strokeInk, truth, type Frame, type Ref, type Score } from './oracle.js';

interface Probe {
  name: string;
  definition: { cells: { value: string }[] };
  width?: number;
  height?: number;
  dpr?: number;
  ref?: Ref;
  views: { name: string; 'x-range': [number, number]; 'y-range': [number, number] }[];
}

export interface Scored extends Score {
  /** `<probe>.<view>`. */
  view: string;
  source: string;
}

const PROBES = new URL('./probes/', import.meta.url);
/** What the axis labels take of the probe's box: the plot rect of nearly every view of the survey. */
const MARGIN = { x: 68, y: 42 };

export interface BatteryResult {
  scored: Scored[];
  /** Views whose curve the plot draws per pixel, which have no polyline to score. */
  perPixel: string[];
}

/** Every scored view of a battery. `skip` names probes this package cannot run. */
export async function runBattery(
  name: string,
  skip: readonly string[] = []
): Promise<BatteryResult> {
  await loadContour();
  const registry = composeRegistry([]);
  const probes: Probe[] = JSON.parse(readFileSync(new URL(`${name}.json`, PROBES), 'utf8'));
  const scored: Scored[] = [];
  const perPixel: string[] = [];
  for (const probe of probes) {
    if (!probe.ref || skip.includes(probe.name)) continue;
    const source = probe.definition.cells[0].value;
    const compiled = compileProgram(
      { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
      { registry }
    );
    const errors = compiled.diagnostics.filter(d => d.severity === 'error');
    if (errors.length > 0) throw new Error(`${probe.name}: ${errors[0].message}`);
    const [X, Y] = compiled.value.plan.axes as [SymbolId, SymbolId];
    for (const view of probe.views) {
      const frame: Frame = {
        rect: {
          x: 0,
          y: 0,
          width: (probe.width ?? 600) - MARGIN.x,
          height: (probe.height ?? 450) - MARGIN.y,
        },
        xRange: view['x-range'],
        yRange: view['y-range'],
        dpr: probe.dpr ?? 1,
      };
      const contour = compiled.value.plan.stages.find(s => s.kind === 'cpu-contour');
      const ranges: ViewRanges = {
        perPixel: contour && [contour.id],
        ranges: { [X]: frame.xRange, [Y]: frame.yRange },
        pixels: { [X]: frame.rect.width, [Y]: frame.rect.height },
      };
      const ev = createEvaluator(compiled.value, { registry });
      // A first draw fits the dependent axis, then asks whether the view
      // it was given needs other samples (`explicit2d.ts`).
      const curve = compiled.value.plan.stages.find(s => s.kind === 'cpu-sample-curve');
      const dependent = curve?.kind === 'cpu-sample-curve' && curve.independent === Y ? X : Y;
      let run = ev.run(ev.all(), curve ? { ...ranges, fit: [dependent] } : ranges);
      const ink = new Float32Array(
        Math.round(frame.rect.width * frame.dpr) * Math.round(frame.rect.height * frame.dpr)
      );
      if (curve && ev.onViewChange(ranges).includes(curve.id)) run = ev.run([curve.id], ranges);
      // A dense implicit curve has no lines: the plot draws it per pixel, in f32.
      if (Object.values(run.contours).some(c => c.left)) {
        perPixel.push(`${probe.name}.${view.name}`);
        continue;
      }
      const lines = [
        ...Object.values(run.curves).map(c =>
          c.independent === Y ? { xs: c.ys, ys: c.xs, breakBefore: c.breakBefore } : c
        ),
        ...Object.values(run.contours),
        ...Object.values(run.sets),
      ];
      if (lines.length === 0) throw new Error(`${probe.name}: nothing drawn from a polyline`);
      for (const line of lines)
        strokeInk(line.xs, line.ys, line.breakBefore ?? [], frame).forEach((v, k) => {
          if (v > ink[k]) ink[k] = v;
        });
      scored.push({
        view: `${probe.name}.${view.name}`,
        source,
        ...score(ink, truth(probe.ref, frame), probe.ref.tol),
      });
    }
  }
  return { scored, perPixel };
}
