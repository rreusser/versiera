/**
 * The renderer table: from the drawable the pipeline built for a cell's
 * drawing in effect to the renderer that draws it (ADR D22, D33 §1;
 * ticket 0037).
 *
 * What a cell may be drawn as is decided by the math pipeline's
 * drawable phase from the cell's value shape (`DRAWINGS` in
 * `analysis/drawable.ts`, ticket 0387): the one table of drawings. It
 * builds the drawable for the `display.type` in effect, so a complex
 * value drawn as a heatmap arrives here as a `scalar-field`. This
 * package does no AST analysis of its own; it only picks the renderer
 * kind for that drawable and `display.type`. A kind with no renderer
 * yet is reported as not drawn.
 *
 * This is an internal table, not an extension point: there is no
 * user-facing plot-type vocabulary (D22). Custom rendering goes through
 * `plot.attachLayer` (D14).
 *
 * Only the curve renderer is imported up front. Every other renderer is
 * a dynamic `import()`, loaded the first time a cell needs its kind, so
 * a page that draws curves ships none of them (ticket 0484). The
 * reconciler starts the load and plans again when it arrives
 * (`Plot.awaitRenderer`).
 */

import type { DrawableKind } from '@versiera/core/analysis';
import { loadContour } from '@versiera/core/evaluator';
import type { Layer, LayerCreateContext } from '../declarative/layer.js';
import { Function1DLayer } from './explicit2d.js';

/** A drawable kind the pipeline builds that draws something. */
export type DrawnMeaning = Exclude<DrawableKind, 'none'>;

/** What the reconciler decided a cell draws. */
export interface Drawing {
  /** The drawable the pipeline built for the drawing in effect (`analysis/drawable.ts`). */
  meaning: DrawnMeaning;
  /** The `display.type` in effect: the cell's own, or its value shape's default. */
  displayType: string;
  /** The renderer kind that `displayType` selects. */
  kind: string;
}

/**
 * For each drawable kind, the renderer kind of each `display.type` that
 * builds it (D33 §1); the first is used when the pipeline gives none.
 */
const RENDERER_KINDS: Record<DrawnMeaning, Record<string, string>> = {
  'explicit-curve': { line: 'explicit2D' },
  'implicit-curve': { line: 'implicit2D' },
  // A real value drawn as a complex field is a complex field too (D33 §1).
  'complex-field': { 'complex-field': 'complexField' },
  // Filled or not, one layer; the fill is a uniform (ticket 0074, D47, D58 P9).
  'scalar-field': { 'scalar-field': 'scalarField' },
  // A shader cell (D31 §5): fixed by the cell kind; one drawing.
  shader: { shader: 'shader' },
  // D54 §1: a point, points (ticket 0077) and curves (ticket 0076).
  point: { point: 'points' },
  'point-set': { points: 'points' },
  'parametric-curve': { line: 'parametric2D' },
  // D54 §1, ticket 1356: two intervals, a filled region.
  'parametric-region': { region: 'region' },
  // D43 R7, ticket 1005: a condition's region, per pixel.
  'condition-region': { region: 'conditionRegion' },
  // D54 §1, ticket 1347: a flow's curves are a sweep's, as a parametric
  // curve's; its point, or its points, a point set's points.
  trajectory: { line: 'parametric2D', point: 'points', points: 'points' },
  // D54 §1 (ticket 0465): each drawing is its own and only display.type.
  text: { text: 'text' },
  // D68 L1 (ticket 2782): points joined in order.
  line: { line: 'polyline' },
  circle: { circle: 'circle' },
  polygon: { polygon: 'polygon' },
  // D58 P4 (ticket 2267): a segment is a line, drawn with its heads.
  segment: { line: 'segment' },
  tex: { tex: 'tex' },
};

/** Builds a renderer kind's layer for a cell. */
export type RendererFactory = (ctx: LayerCreateContext) => Layer;

/**
 * A renderer kind's layer factory, loaded or not. `create` is set once
 * the module is loaded (at once for an eager one); `load` loads it,
 * once. A failed load sets `error` and stays failed, as the browser's
 * module map keeps a failed import.
 */
export interface Renderer {
  create?: RendererFactory;
  error?: string;
  load(): Promise<RendererFactory>;
}

/** A renderer whose module is imported up front. */
export function eagerRenderer(create: RendererFactory): Renderer {
  return { create, load: () => Promise.resolve(create) };
}

/** A renderer whose module `importer` loads on first use (ticket 0484). */
export function lazyRenderer(importer: () => Promise<RendererFactory>): Renderer {
  let pending: Promise<RendererFactory> | undefined;
  const renderer: Renderer = {
    load: () =>
      (pending ??= importer().then(
        create => (renderer.create = create),
        (e: unknown) => {
          renderer.error = e instanceof Error ? e.message : String(e);
          throw e;
        }
      )),
  };
  return renderer;
}

const setLines = (): Promise<RendererFactory> =>
  import('./set-lines.js').then(m => ctx => new m.SetLinesLayer(ctx));

const shapes = (): Promise<RendererFactory> =>
  import('./shapes.js').then(m => ctx => new m.ShapesLayer(ctx));

/**
 * Renderer kinds that can draw today. Exported only so tests can swap a
 * renderer; the package entry point does not re-export it.
 */
export const RENDERERS: Record<string, Renderer> = {
  explicit2D: eagerRenderer(ctx => new Function1DLayer(ctx)),
  complexField: lazyRenderer(() =>
    import('./complex-field.js').then(m => ctx => new m.ComplexFieldLayer(ctx))
  ),
  scalarField: lazyRenderer(() =>
    import('./scalar-field.js').then(m => ctx => new m.ScalarFieldLayer(ctx))
  ),
  // An implicit curve is the plan's only `cpu-contour` stage: its
  // renderer loads the evaluator's contour code too (ticket 0517).
  implicit2D: lazyRenderer(() =>
    Promise.all([import('./implicit2d.js'), loadContour()]).then(
      ([m]) =>
        ctx =>
          new m.ImplicitCurveLayer(ctx)
    )
  ),
  shader: lazyRenderer(() => import('./shader.js').then(m => ctx => new m.ShaderLayer(ctx))),
  parametric2D: lazyRenderer(setLines),
  points: lazyRenderer(() => import('./points.js').then(m => ctx => new m.PointsLayer(ctx))),
  polyline: lazyRenderer(setLines),
  region: lazyRenderer(() => import('./region.js').then(m => ctx => new m.RegionLayer(ctx))),
  // Its boundary's curves, where it is dashed (ticket 2787), are contours too.
  conditionRegion: lazyRenderer(() =>
    Promise.all([import('./condition-region.js'), loadContour()]).then(
      ([m]) =>
        ctx =>
          new m.ConditionRegionLayer(ctx)
    )
  ),
  // D34's shapes (tickets 0467, 0468) and D58's segment (ticket 2267): one module.
  circle: lazyRenderer(shapes),
  polygon: lazyRenderer(shapes),
  segment: lazyRenderer(shapes),
  // D34's text (ticket 0466).
  text: lazyRenderer(() => import('./text.js').then(m => ctx => new m.TextLayer(ctx))),
  // D35's TeX (ticket 0472): the outline renderer, fed by the host's typesetter.
  tex: lazyRenderer(() => import('./tex.js').then(m => ctx => new m.TexLayer(ctx))),
};

/**
 * Load the renderers of `kinds` (default: all), so the next `set`
 * builds their layers at once: for tests, and a host that would rather
 * not wait a frame for a renderer.
 */
export async function loadRenderers(
  kinds: readonly string[] = Object.keys(RENDERERS)
): Promise<void> {
  await Promise.all(kinds.map(k => RENDERERS[k]?.load()));
}

/**
 * The drawing for a drawable and the `display.type` in effect, which the
 * pipeline chose from the cell's value shape (`CellDrawing.displayType`).
 * `displayType` that is not a string (the cell's raw value, which the
 * pipeline never sees) yields the default drawing plus an error message
 * listing `choices`, the cell's allowed drawings.
 */
export function chooseDrawingFor(
  meaning: DrawnMeaning,
  displayType: unknown,
  choices: readonly string[] = []
): { drawing: Drawing; error?: string } {
  const types = RENDERER_KINDS[meaning];
  const first = Object.keys(types)[0];
  const fallback: Drawing = { meaning, displayType: first, kind: types[first] };
  if (displayType === undefined) return { drawing: fallback };
  if (typeof displayType === 'string' && Object.hasOwn(types, displayType)) {
    return { drawing: { meaning, displayType, kind: types[displayType] } };
  }
  const listed = (choices.length > 0 ? choices : Object.keys(types))
    .map(t => JSON.stringify(t))
    .join(', ');
  const got = typeof displayType === 'string' ? JSON.stringify(displayType) : String(displayType);
  return {
    drawing: fallback,
    error:
      `display.type ${got} is not a drawing's name; valid choices for this cell: ${listed}. ` +
      `Drawing the default, ${JSON.stringify(first)}`,
  };
}

/**
 * The renderer for a kind, loaded or not, or undefined when that kind
 * has none yet.
 */
export function rendererFor(kind: string): Renderer | undefined {
  return Object.hasOwn(RENDERERS, kind) ? RENDERERS[kind] : undefined;
}
