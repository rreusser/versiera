/**
 * complexField — a domain coloring over the (Re, Im) plane.
 *
 * The math pipeline decides that a cell is a complex field and compiles
 * its `gpu-field` stage to a WGSL module (tickets 0054, 0055): helpers,
 * the `UserUniforms` struct at `@group(1)` and `fn versiera_field(p)`.
 * This layer hands that module to `DomainColoringRenderer` with a
 * one-line adapter to the renderer's `fOfZ` (ticket 0057). The field is
 * always complex-typed; a real function of `z` is a scalar field (0333).
 *
 * D58 P8 (ticket 2274): the field is its fill, with four families of
 * contours over it (`mag`, `phase`, `re`, `im`), of which
 * `complex-field-coordinates` draws two. Each family's color, width and
 * opacity may vary per pixel; a family whose opacity is the constant 0 is
 * built without its line code.
 *
 * Sliders (ADR D28) are uniform slots: the WGSL is the same for every
 * slider value, and the evaluator packs the slots into the struct's
 * bytes (`packUniforms`, docs/compiler.md §5). A slider step builds no
 * shader module or pipeline; it writes the uniform buffer (ticket 0248).
 */

import {
  CONTOUR_DEFAULT,
  CONTOUR_SPACING_DEFAULT,
  SHADING_EXPONENT_DEFAULT,
  SHADING_STRENGTH_DEFAULT,
  DomainColoringRenderer,
  FADE_STRENGTH_DEFAULT,
  OCTAVE_COUNT_DEFAULT,
  OCTAVE_STEPS_DEFAULT,
  type ContourStyle,
  type Coordinates,
  type Fill,
} from '../render/webgpu/domain-coloring.js';
import { CONTOUR_FAMILIES, type ContourFamily } from '../render/webgpu/domain-coloring-wgsl.js';
import {
  NO_REPORTER,
  ZOrder,
  type LayerReporter,
  type CellStage,
  type RerunCause,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import type { ResolvedStyle } from '../declarative/theme.js';
import type { StageCode } from '@versiera/core/evaluator';
import { fieldFunctionName } from '@versiera/core/evaluator';

import { BakeTextures } from './bake-textures.js';
import { RendererSlot, generatedProblem } from './renderer-slot.js';
import { colorMapEntries } from './color-map-table.js';
import { fillColorAdapter, fitAdapters, fitCopies, opacityAdapter } from './field-opacity.js';
import { parseColor } from '../declarative/display.js';
import { measuredFits } from '@versiera/core/color';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateField } from './locate.js';
import type { SelectionMark } from './selection.js';

/** The not-drawn marker the compiler emits in WGSL (`NOT_DRAWN_WGSL`). */
const NOT_DRAWN = '3.4028234e38';

/** The two families each coordinates draws (D58 P8): the first, then the second. */
export const FAMILIES_OF: Readonly<Record<Coordinates, readonly [ContourFamily, ContourFamily]>> = {
  polar: ['mag', 'phase'],
  cartesian: ['re', 'im'],
};

/**
 * The selection's halo along a contour (ticket 2683), as parts of its
 * opacity and width: enough to see the field become selected, not enough
 * to look like a halo. The contours cover the view, and wider ones would
 * run together and tint the fill.
 */
const MARK_OPACITY = 0.125;
const MARK_WIDTH = 1 / 3;

/**
 * A family's contours with the selection's halo (ticket 2683). A halo of
 * its own stays. The shader fades a halo with its family, which is taken
 * out here, so that a faint family's shows too.
 */
export function markedContour(c: ContourStyle, mark: SelectionMark | null): ContourStyle {
  if (!mark || mark.member === null || c.haloWidth > 0 || !(c.opacity > 0)) return c;
  const [r, g, b, a] = mark.color;
  return {
    ...c,
    haloWidth: mark.width * MARK_WIDTH,
    haloColor: [r, g, b, Math.min(1, (a * MARK_OPACITY) / c.opacity)],
  };
}

/** What the layer pushes, resolved from the display (D58 P8, ticket 2274). */
export interface FieldStyle {
  coordinates: Coordinates;
  /**
   * What fills the plane (ticket 1317), or null when nothing does: one
   * color that is undefined (D40 C7, ticket 2071). Then the layer draws
   * nothing, neither the fill nor the contours.
   */
  fill: Fill | null;
  /**
   * A flat fill's color, RGBA 0..1 (ticket 1317); read only when the
   * fill is `'flat'`. A color expression's undefined pixels take
   * nothing: they are not drawn (D40 C7, ticket 2071).
   */
  fillColor: readonly [number, number, number, number];
  /** The two families the coordinates draw, first then second. */
  families: readonly [ContourFamily, ContourFamily];
  /** Their uniforms. */
  contours: readonly [ContourStyle, ContourStyle];
  /** `complex-field-octave-steps` and `-octave-count`, as written or their defaults. */
  steps: number;
  count: number;
}

/** Whether a field stage computes its `color` per pixel (ticket 1317, `StageCode.colors`). */
export function hasPixelColor(stage: CellStage | undefined): boolean {
  const code = stage?.code;
  return (
    code?.kind === 'wgsl' && (code.colors?.some(c => c.property === 'complex-field-color') ?? false)
  );
}

/** `complex-field-<f>-contour-<attribute>`. */
export const contourProperty = (f: ContourFamily, attribute: string): string =>
  `complex-field-${f}-contour-${attribute}`;

/**
 * Resolve the field's display properties (D58 P8, ticket 2274): the
 * reconciler has checked them and filled in the declared and the theme's
 * defaults (a halo's color is the theme's background), so this reads
 * each family's uniforms as written.
 *
 * The fill (tickets 1317, 2071): the color expression where the stage
 * computes `color` per pixel (`pixelColor`; with nothing written, the
 * default math plans, ticket 2062), whose undefined pixels are not drawn
 * (D40 C7); else `color: "none"`, none, the contours alone; else a
 * `color` that parses (a CSS color, or one color from an expression),
 * that color. The field has no color when its one color is undefined
 * (D40 C7, ticket 2071): `Plot.cellDisplay` then hands `"transparent"` in
 * place of the expression the cell writes (`written`), so the plot's
 * color does not reach it; or when `color` is neither (no such display
 * comes from a plot). Then `fill` is null, and the field draws nothing,
 * neither the fill nor the contours. A `"transparent"` the cell writes
 * itself is a flat fill, under its contours, as before.
 */
export function resolveFieldStyle(
  display: { [k: string]: unknown },
  pixelColor = false,
  written?: unknown
): FieldStyle {
  const fillColor = display['complex-field-color'];
  const flat = typeof fillColor === 'string' && fillColor !== 'none' ? parseColor(fillColor) : null;
  const undefinedColor =
    fillColor === 'transparent' && typeof written === 'string' && written !== 'transparent';
  const fill: Fill | null = pixelColor
    ? 'expression'
    : fillColor === 'none'
      ? 'none'
      : flat !== null && !undefinedColor
        ? 'flat'
        : null;
  const coordinates: Coordinates =
    display['complex-field-coordinates'] === 'cartesian' ? 'cartesian' : 'polar';
  const families = FAMILIES_OF[coordinates];
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const color = (v: unknown, d: readonly number[]): readonly number[] =>
    (typeof v === 'string' ? parseColor(v) : null) ?? d;
  const contour = (f: ContourFamily): ContourStyle => ({
    color: color(display[contourProperty(f, 'color')], CONTOUR_DEFAULT.color),
    width: num(display[contourProperty(f, 'width')], CONTOUR_DEFAULT.width),
    opacity: num(display[contourProperty(f, 'opacity')], CONTOUR_DEFAULT.opacity),
    haloWidth: num(display[contourProperty(f, 'halo-width')], 0),
    haloColor: color(display[contourProperty(f, 'halo-color')], CONTOUR_DEFAULT.haloColor),
    spacing: num(display[contourProperty(f, 'spacing')], CONTOUR_SPACING_DEFAULT),
  });
  return {
    coordinates,
    fill,
    // Only a flat fill reads it: a plot's color does not reach a color
    // expression's uniforms (ticket 2071).
    fillColor: fill === 'flat' && flat !== null ? flat : [0, 0, 0, 1],
    families,
    contours: [contour(families[0]), contour(families[1])],
    steps: num(display['complex-field-octave-steps'], OCTAVE_STEPS_DEFAULT),
    count: num(display['complex-field-octave-count'], OCTAVE_COUNT_DEFAULT),
  };
}

/** What the cell writes for `key` in its own display, the plot-level expressions it inherits included. */
function writtenProperty(cell: LayerUpdateContext['cell'], key: string): unknown {
  return (cell as { display?: Record<string, unknown> }).display?.[key];
}

/**
 * Which of the two families the coordinates pick are built with their
 * line code (D58 P2.2, ticket 2274): not one whose opacity is the
 * constant 0, which draws nothing. An expression is computed whatever it
 * reads (a slider at 0 too), so a slider never rebuilds the renderer.
 */
export function drawsFamilies(
  cell: LayerUpdateContext['cell'],
  display: { [k: string]: unknown }
): [boolean, boolean] {
  const at = 'complex-field-coordinates';
  const now = display[at] === 'cartesian' ? 'cartesian' : 'polar';
  const draws = (f: ContourFamily): boolean => {
    const key = contourProperty(f, 'opacity');
    if (typeof writtenProperty(cell, key) === 'string') return true;
    return display[key] !== 0;
  };
  // Coordinates an expression picks (ticket 2693) may be either pair at
  // any time: the lines are built if either draws them.
  const written = writtenProperty(cell, at);
  const pairs =
    typeof written === 'string' && !Object.hasOwn(FAMILIES_OF, written)
      ? Object.values(FAMILIES_OF)
      : [FAMILIES_OF[now]];
  return [pairs.some(p => draws(p[0])), pairs.some(p => draws(p[1]))];
}

/**
 * The contours' adapters (D58 P8, ticket 2274), always declared, for each
 * family `<f>`: `fn versiera_contour_color_<f>(p, w) -> vec4<f32>`, the
 * per-pixel color (alpha -1 where it is undefined or not an expression,
 * so the renderer takes the uniform's), and `versiera_contour_opacity_<f>`
 * and `versiera_contour_width_<f>`, `(p, w, inherited) -> f32`, the
 * per-pixel number or `inherited`. Where a per-pixel opacity is undefined
 * the inherited value applies; where a width is, no line is drawn (0).
 */
export function contourAdapters(code: Extract<StageCode, { kind: 'wgsl' }>): string {
  const call = (property: string, entry: { valueEntry?: unknown } | undefined) => {
    const fn = fieldFunctionName(property);
    return entry?.valueEntry !== undefined ? `${fn}_at(p, w)` : `${fn}(p)`;
  };
  const one = (f: ContourFamily): string => {
    const colorProperty = contourProperty(f, 'color');
    const color = code.colors?.find(c => c.property === colorProperty);
    const colorBody =
      color === undefined
        ? 'return vec4<f32>(0.0, 0.0, 0.0, -1.0);'
        : `return ${call(colorProperty, color)};`;
    const number = (attribute: string, undefinedValue: string) => {
      const property = contourProperty(f, attribute);
      const attr = code.attributes?.find(a => a.property === property);
      const body = attr
        ? `let o = ${call(property, attr)};\n  return select(${undefinedValue}, o, abs(o) < ${NOT_DRAWN});`
        : 'return inherited;';
      return `fn versiera_contour_${attribute}_${f}(p: vec2<f32>, w: vec2<f32>, inherited: f32) -> f32 {\n  ${body}\n}\n`;
    };
    return (
      `fn versiera_contour_color_${f}(p: vec2<f32>, w: vec2<f32>) -> vec4<f32> {\n  ${colorBody}\n}\n` +
      number('opacity', 'inherited') +
      number('width', '0.0')
    );
  };
  return CONTOUR_FAMILIES.map(one).join('');
}

/** The `complex-field-color` a cell writes in its own display, if any. */
function writtenColor(cell: LayerUpdateContext['cell']): unknown {
  const display = (cell as { display?: Record<string, unknown> }).display;
  return display?.['complex-field-color'];
}

/** What the renderer is built from: its WGSL, the struct's size, and the fits (ticket 1314). */
export interface DomainColoringSource {
  wgsl: string;
  uniformBytes: number;
  /** How many fitted ranges the range pass measures, 0 to 4. */
  fitCount: number;
  /** Where each one's numbers go in the struct (`fitCopies`). */
  fitCopies: [number, number][];
}

/**
 * The renderer's WGSL for a field stage's generated module: the module,
 * the adapters to the renderer's names, and, for a color with fitted
 * ranges, the range pass's (ticket 1314).
 */
export function domainColoringWgsl(stage: CellStage): DomainColoringSource {
  const code = stage.code;
  if (stage.stage.kind !== 'gpu-field' || code?.kind !== 'wgsl') {
    throw new Error(
      `a complex field needs a complex expression over the plane, but ${stage.drawable.reason}`
    );
  }
  if (stage.stage.valueType !== 'complex') {
    throw new Error('a complex field needs a complex-valued field stage');
  }
  const wgsl =
    `${code.module}\nfn fOfZ(z: vec2<f32>) -> vec2<f32> {\n  return versiera_field(z);\n}\n` +
    opacityAdapter(code, 'vec2<f32>', 'complex-field-opacity') +
    // Ticket 1317: the fill's color expression, or none.
    fillColorAdapter(code, 'vec2<f32>', 'complex-field-color') +
    // Ticket 2274: the contour families' per-pixel paint.
    contourAdapters(code) +
    // Ticket 1314: the fitted ranges, or nothing.
    fitAdapters(code, stage.fits, 'vec2<f32>');
  const uniformBytes = code.uniformLayout.fields.length > 0 ? code.uniformLayout.size : 0;
  return {
    wgsl,
    uniformBytes,
    fitCount: measuredFits(stage.fits).length,
    fitCopies: fitCopies(code, stage.fits),
  };
}

export class ComplexFieldLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** kind tag — Plot's reconciler reads this for position-based reuse. */
  readonly kind = 'complexField';

  /** The renderer for the current WGSL; drawn once its module compiled. */
  private readonly slot: RendererSlot<DomainColoringRenderer>;
  /** The WGSL the current renderer was built from. */
  private wgsl: string;
  private view: View | null = null;
  private uniformBytes: number;
  private readonly services: LayerCreateContext['services'];
  private readonly report: LayerReporter;
  /** The stage drawn, and its lookup tables (ticket 0059). */
  private source: CellStage;
  private readonly bakes: BakeTextures;
  /** The fades' strengths, zero then pole (D58 P8, ticket 2275). */
  private fade: [number, number] = [FADE_STRENGTH_DEFAULT, FADE_STRENGTH_DEFAULT];
  /** `fadeExtent` (ticket 0501). */
  private fadeExtent = 0.1;
  /** The display as last applied. */
  private display: { [k: string]: unknown } = {};
  /** The `color` the cell writes itself (ticket 2071, `resolveFieldStyle`'s `written`). */
  private written: unknown;
  /** The selection's halo, while the field is selected (ticket 2683). */
  private mark: SelectionMark | null = null;
  /** The fill and the contours, resolved (D58 P8, ticket 2274). */
  private fieldStyle: FieldStyle = resolveFieldStyle({});
  /**
   * Which of the two families the renderer is built to draw (D58 P2.2,
   * ticket 2274, `drawsFamilies`): a change rebuilds it.
   */
  private lines: [boolean, boolean];
  /** The cell, for what it writes itself (`drawsFamilies`). */
  private cell: LayerUpdateContext['cell'];

  constructor(ctx: LayerCreateContext) {
    this.services = ctx.services;
    this.report = ctx.report ?? NO_REPORTER;
    this.source = ctx.stage;
    this.bakes = new BakeTextures(ctx.services.device);
    this.bakes.sync(ctx.stage, ctx.view);
    this.written = writtenColor(ctx.cell);
    this.cell = ctx.cell;
    this.lines = drawsFamilies(ctx.cell, ctx.display);
    const built = domainColoringWgsl(ctx.stage);
    this.wgsl = built.wgsl;
    this.uniformBytes = built.uniformBytes;
    this.slot = new RendererSlot(this.createRenderer(built), {
      report: this.report,
      problem: p => {
        const code = this.source.code;
        const module = code?.kind === 'wgsl' ? code.module : '';
        return generatedProblem(module, "the field's generated WGSL")(p);
      },
    });
    this.writeUniforms(ctx.stage);
    this.applyDisplay(ctx.display);
    this.setView(ctx.view);
  }

  setView(view: View): void {
    // Re-bake the tables this view or a slider made stale (ticket 0059).
    const synced = this.bakes.sync(this.source, view);
    if (synced === 'resized') this.renderer.setUserTextures(this.userTextures());
    // Tables re-baked for the view do not refit a fitted range: the view's
    // refit waits for it to settle (tickets 0433, 1314).
    if (synced !== 'none') this.writeUniforms(this.source, false);
    // After the uniforms: the renderer redraws its log2|f| texture here
    // when anything it reads changed (ticket 0504).
    for (const r of this.slot.all) {
      r.setPixelRatio(view.dpr);
      r.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    }
    this.view = view;
  }

  update(context: LayerUpdateContext): void {
    this.written = writtenColor(context.cell);
    this.cell = context.cell;
    // A recompile hands over a new stage; the expression (or a definition
    // it reads in another cell) may have changed. Rebuild the renderer only
    // when the generated WGSL differs: a slider is a uniform, so the text
    // is the same for every slider value. A stage with no field throws out
    // of here and the reconciler rejects the cell. Display-only updates
    // carry no stage.
    if (context.stage) {
      const built = domainColoringWgsl(context.stage);
      const { wgsl, uniformBytes } = built;
      this.source = context.stage;
      const synced = this.bakes.sync(context.stage, context.view);
      if (synced === 'resized' && wgsl === this.wgsl) {
        this.renderer.setUserTextures(this.userTextures());
      }
      if (wgsl !== this.wgsl) {
        this.slot.put(this.createRenderer(built));
        this.wgsl = wgsl;
        this.uniformBytes = uniformBytes;
        this.setView(context.view);
      }
      this.writeUniforms(context.stage);
    }
    this.applyDisplay(context.display);
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    this.source = stage;
    if (this.view) this.setView(this.view);
    // A frame (only `time` moved) holds the fitted ranges, as the real
    // field does (ticket 0830).
    this.writeUniforms(stage, cause === 'value');
  }

  /**
   * What the renderer binds after the user struct: the lookup tables
   * (ticket 0059) and, when the module reads a map, the table of every
   * map (ticket 2061), shared by every field on the device.
   */
  private userTextures(): GPUBindGroupEntry[] {
    return [...this.bakes.entries(), ...colorMapEntries(this.services.device, this.source.code)];
  }

  private createRenderer(source: DomainColoringSource): DomainColoringRenderer {
    const renderer = new DomainColoringRenderer({
      device: this.services.device,
      format: this.services.format,
      wgslFunction: source.wgsl,
      userUniformBytes: source.uniformBytes,
      userTextures: this.userTextures(),
      fitCount: source.fitCount,
      fitCopies: source.fitCopies,
      lines: this.lines,
      // A fitted range refitted once the view settles (tickets 0433, 1314): draw it.
      onRefit: () => this.report.invalidate(),
    });
    renderer.setFade(this.fade[0], this.fade[1], this.fadeExtent);
    this.pushStyle(renderer);
    return renderer;
  }

  /** The renderer of the stage as it is now, compiled or not. */
  private get renderer(): DomainColoringRenderer {
    return this.slot.current;
  }

  /** Copy the evaluator's packed slot values into the renderer's user uniforms. */
  private writeUniforms(stage: CellStage, refit = true): void {
    if (this.uniformBytes === 0) return;
    this.renderer.setUserUniforms(
      new Float32Array(stage.evaluator.packUniforms(stage.stage.id)),
      refit
    );
  }

  /** The theme: a halo's default color is in the display the plot resolves (D58 P8). */
  setStyle(_style: ResolvedStyle): void {}

  /** The fill and the contours' uniforms: writes only, no module or pipeline. */
  private pushStyle(r: DomainColoringRenderer): void {
    const s = this.fieldStyle;
    // A field with no color draws nothing (ticket 2071); its uniforms
    // say lines only, which reads the least.
    r.setGrid(s.coordinates, s.fill ?? 'none');
    r.setFillColor(s.fillColor);
    const [a, b] = s.contours.map(c => markedContour(c, this.mark));
    r.setContours(a, b, s.steps, s.count);
  }

  /** The selection's halo along the contours (ticket 2683): uniforms only. */
  highlight(mark: SelectionMark | null): void {
    this.mark = mark;
    for (const r of this.slot.all) this.pushStyle(r);
  }

  /** Compiling, or a fitted range held until the view settles (tickets 0433, 1314). */
  busy(): boolean {
    return this.slot.compiling || this.renderer.fitBusy;
  }

  draw(pass: GPURenderPassEncoder, _frame: FrameContext): void {
    // A field with no color (D40 C7, ticket 2071) draws nothing.
    if (this.fieldStyle.fill === null) return;
    this.slot.shown?.draw(pass);
  }

  drawPick(pass: GPURenderPassEncoder, _frame: FrameContext, entries: PickEntries): void {
    if (this.fieldStyle.fill === null) return;
    this.slot.shown?.drawPick(pass, entries.add());
  }

  /** D59 P1 (ticket 2313): the field's value at the position, with its modulus and argument. */
  locate(query: PickQuery): PickDetail | null {
    return locateField(this.source, query);
  }

  measured(): Promise<[number, number][] | null> {
    return this.renderer.readRanges();
  }

  destroy(): void {
    this.slot.destroy();
    this.bakes.destroy();
  }

  /**
   * Push the shading's strength and exponent, the fill and the contours, the
   * fades and `opacity` to the renderer (a per-pixel `opacity` is in the
   * module; here it is the inherited value, 1 by default, which
   * multiplies it). The reconciler checks them and fills in the declared
   * defaults (`declarative/display.ts`, ticket 0038), so an absent
   * property resets to its default. A family whose opacity turns to or
   * from the constant 0 rebuilds the renderer (D58 P2.2, ticket 2274).
   */
  private applyDisplay(display: { [k: string]: unknown }): void {
    const {
      'complex-field-shading-strength': shadingStrength,
      'complex-field-shading-exponent': shadingExponent,
      'complex-field-zero-fade-strength': zeroFade,
      'complex-field-pole-fade-strength': poleFade,
      'complex-field-fade-extent': fadeExtent,
      'complex-field-opacity': opacity,
    } = display;
    const strength = (v: unknown): number => (typeof v === 'number' ? v : FADE_STRENGTH_DEFAULT);
    this.fade = [strength(zeroFade), strength(poleFade)];
    this.fadeExtent = typeof fadeExtent === 'number' ? fadeExtent : 0.1;
    this.display = display;
    this.fieldStyle = resolveFieldStyle(display, hasPixelColor(this.source), this.written);
    const lines = drawsFamilies(this.cell, display);
    if (lines[0] !== this.lines[0] || lines[1] !== this.lines[1]) {
      this.lines = lines;
      this.rebuild();
    }
    for (const r of this.slot.all) {
      r.setFade(this.fade[0], this.fade[1], this.fadeExtent);
      this.pushStyle(r);
      r.setOpacity(typeof opacity === 'number' ? opacity : 1);
      r.setShadingStrength(
        typeof shadingStrength === 'number' ? shadingStrength : SHADING_STRENGTH_DEFAULT
      );
      r.setShadingExponent(
        typeof shadingExponent === 'number' ? shadingExponent : SHADING_EXPONENT_DEFAULT
      );
    }
  }

  /** A new renderer for the same stage (D58 P2.2: a family turned on or off). */
  private rebuild(): void {
    const built = domainColoringWgsl(this.source);
    this.slot.put(this.createRenderer(built));
    this.wgsl = built.wgsl;
    this.uniformBytes = built.uniformBytes;
    if (this.view) this.setView(this.view);
    this.writeUniforms(this.source);
  }
}
