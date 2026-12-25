/**
 * The stages of a plan, from their drafts and the named slots (`stage.ts`):
 * one function per kind of stage, in the order they run.
 */

import type { DisplayDrafts, OmitDraft, PixelFillDraft } from './stage-display.js';
import type { CellDrawing, DrawnProgram } from './drawable.js';
import type { NodeId } from './ir.js';
import { liftedRoots } from './lift.js';
import {
  sweepComponents,
  type DrawingPlan,
  type FamilyPlan,
  type PixelFillPlan,
  type PointPlan,
  type ShaderInput,
  type Stage,
  type StageId,
  type SweepOutput,
  type SweepParameter,
  type Trigger,
} from './plan.js';
import { readsOf } from './rate.js';
import { layoutShaderFields } from './shader.js';
import {
  familyOf,
  type AttributeDraft,
  type CellDrafts,
  type CurveDraft,
  type EdgeDraft,
  type FamilyDraft,
  type FieldDraft,
  type PointDraft,
  type ShaderDraft,
  type SweepDraft,
  type ValuesDraft,
} from './stage-drafts.js';
import type { Slots, ValueDraft } from './stage-slots.js';
import { steppedCount } from './stepped.js';
import { isStraight } from './straight.js';
import { sweepFollows } from './sweep-follow.js';
import type { SymbolId } from './symbols.js';

/** A bake's sample count when the view gives no pixel size (ticket 0059). */
export const BAKE_DEFAULT_RESOLUTION = 1024;

const NO_READS: readonly SymbolId[] = [];

/** The keys of the values that are slots. */
const keysOf = (values: readonly ValueDraft[]): string[] =>
  values.flatMap(v => (v.kind === 'key' ? [v.key] : []));

const pointValues = (p: PointDraft): ValueDraft[] => ('complex' in p ? [p.complex] : [p.x, p.y]);

const attributePlan = (attributes: readonly AttributeDraft[]) => ({
  attributes: attributes.map(a => ({ property: a.property, expr: a.node.id })),
});

const attributesOf = (draft: { attributes: readonly AttributeDraft[] }) =>
  draft.attributes.length > 0 ? attributePlan(draft.attributes) : {};

const omitOf = (omit: OmitDraft | undefined) => (omit ? { omit: omit.node.id } : {});

/** The sliders and host values the nodes a stage computes beside its root read. */
const extraReads = (
  attributes: readonly AttributeDraft[],
  omit: OmitDraft | undefined
): readonly SymbolId[] => [
  ...attributes.flatMap(a => readsOf(a.node.ann.rate)),
  ...(omit ? readsOf(omit.node.ann.rate) : []),
];

export class StageBuilder {
  readonly stages: Stage[] = [];
  private readonly ofCell = new Map<string, readonly StageId[]>();
  /** The stage a cell's display is computed in: its last, but for a region's boundary. */
  private readonly displayStage = new Map<string, StageId>();
  /** By cell of several kinds, the sweeps that draw some of them, and what they read. */
  private readonly parts = new Map<string, { ids: StageId[]; keys: string[] }>();

  constructor(
    private readonly program: DrawnProgram,
    private readonly slots: Slots,
    private readonly display: DisplayDrafts,
    /** The view's axes. */
    private readonly axes: readonly SymbolId[],
    /** The host value `time`, if the program has it. */
    private readonly time: SymbolId | undefined
  ) {}

  stagesOf(cellId: string): readonly StageId[] {
    return this.ofCell.get(cellId) ?? [];
  }

  displayStageOf(cellId: string): StageId | undefined {
    return this.displayStage.get(cellId);
  }

  /** The stage of the derived slots first, then each cell's. */
  build(drafts: CellDrafts): void {
    this.uniforms();
    for (const draft of drafts.stages) {
      switch (draft.kind) {
        case 'shader':
          this.shader(draft);
          break;
        case 'edge':
          this.edge(draft);
          break;
        case 'sweep':
          this.sweep(draft);
          break;
        case 'field':
          this.field(draft);
          break;
        case 'curve':
          this.curve(draft);
          break;
        case 'contour':
          this.contour(draft);
          break;
      }
    }
    for (const [cellId, values] of drafts.values) {
      if (values.points) this.points(cellId, values, values.points);
    }
    for (const [cellId, values] of drafts.values) {
      if (values.drawings) this.drawings(cellId, values, values.drawings);
    }
  }

  private nextId(): StageId {
    return `s${this.stages.length}`;
  }

  /** Record that `ids` draw the cell, the last of them with its display. */
  private draws(cellId: string, ids: readonly StageId[]): void {
    this.ofCell.set(cellId, ids);
    this.displayStage.set(cellId, ids[ids.length - 1]);
  }

  /** What re-runs a stage: the symbols it reads, and the view's axes it samples over. */
  private triggers(reads: Iterable<SymbolId>, viewAxes: readonly SymbolId[]): Trigger[] {
    const symbols = [...new Set(reads)].sort();
    return [
      ...(symbols.length > 0 ? [{ kind: 'uniform' as const, symbols }] : []),
      ...(viewAxes.length > 0 ? [{ kind: 'view' as const, axes: viewAxes }] : []),
      ...(this.time !== undefined && symbols.includes(this.time)
        ? [{ kind: 'frame' as const }]
        : []),
    ];
  }

  /**
   * The cell's screen symbols when its `display.axes` makes them differ
   * from the view's (D33 §2), for the stage's `screen`.
   */
  private screenOf(drawing: CellDrawing): { screen?: SymbolId[] } {
    const { screen } = drawing;
    return screen.length === this.axes.length && screen.every((s, k) => s === this.axes[k])
      ? {}
      : { screen: [...screen] };
  }

  /**
   * The view axis a `view` trigger names for a drawing's `symbol`: the one
   * in the same screen direction (D33 §2), since panning moves a direction.
   */
  private onView(drawing: CellDrawing, symbol: SymbolId): SymbolId {
    const k = drawing.screen.indexOf(symbol);
    return k >= 0 && k < this.axes.length ? this.axes[k] : symbol;
  }

  /** A CPU stage's `lifted` (D45 B8, ticket 1067), when any of its roots is. */
  private liftedOf(
    roots: readonly NodeId[],
    allowed: readonly SymbolId[]
  ): { lifted?: readonly NodeId[] } {
    const lifted = liftedRoots(roots, new Set(allowed), this.program);
    return lifted.length > 0 ? { lifted } : {};
  }

  private point(p: PointDraft): PointPlan {
    const { slots } = this;
    return 'complex' in p
      ? { complex: slots.value(p.complex) }
      : { x: slots.value(p.x), y: slots.value(p.y) };
  }

  /** Every derived slot of the program, computed in one stage. */
  private uniforms(): void {
    const { derived } = this.slots;
    if (derived.length === 0) return;
    const symbols = new Set(derived.flatMap(({ node }) => readsOf(node.ann.rate)));
    this.stages.push({
      kind: 'cpu-uniforms',
      id: this.nextId(),
      computes: derived.map(d => ({ slot: d.slot, expr: d.node.id })),
      reads: [...symbols].map(s => this.slots.ofSymbol(s)).sort(),
      triggers: this.triggers(symbols, []),
    });
  }

  private shader(draft: ShaderDraft): void {
    const inputs: ShaderInput[] = layoutShaderFields(
      draft.inputs.map(input => ({
        name: input.name,
        type: input.type,
        value:
          input.value.kind === 'key'
            ? { kind: 'slot' as const, slot: this.slots.id(input.value.key) }
            : input.value,
      }))
    ).fields.map(({ offset: _offset, ...input }) => input);
    const id = this.nextId();
    this.stages.push({
      kind: 'gpu-shader',
      id,
      cellId: draft.cellId,
      source: draft.source,
      inputs,
      uniforms: [
        ...new Set(inputs.flatMap(i => (i.value.kind === 'slot' ? [i.value.slot] : []))),
      ].sort(),
      triggers: this.triggers(draft.reads, this.axes.slice(0, 2)),
    });
    this.draws(draft.cellId, [id]);
  }

  /** One side of a region's boundary: beside the field, which has the display. */
  private edge({ cellId, drawing, expr, keys, jumps, omit }: EdgeDraft): void {
    const id = this.nextId();
    this.stages.push({
      kind: 'cpu-contour',
      id,
      cellId,
      axes: [drawing.screen[0], drawing.screen[1]],
      expr: expr.id,
      ...(omit ? { omit: omit.id } : {}),
      edge: { jumps },
      reads: this.slots.ids(keys),
      output: { kind: 'contour-segments' },
      triggers: this.triggers(
        [...readsOf(expr.ann.rate), ...(omit ? readsOf(omit.ann.rate) : [])],
        this.axes.slice(0, 2)
      ),
    });
    this.ofCell.set(cellId, [...this.stagesOf(cellId), id]);
  }

  /** What a stage over the plane or an axis reads: its slots, and its triggers' symbols. */
  private planeReads(
    draft: CurveDraft | FieldDraft,
    familyReads: readonly SymbolId[] = NO_READS
  ): { omit: OmitDraft | undefined; keys: string[]; symbols: readonly SymbolId[] } {
    const omit = this.display.omits.get(draft.cellId);
    return {
      omit,
      keys: [...draft.keys, ...(omit?.keys ?? [])],
      symbols: [
        ...familyReads,
        ...readsOf(draft.expr.ann.rate),
        ...extraReads(draft.attributes, omit),
        ...(this.display.colorReads.get(draft.cellId) ?? []),
      ],
    };
  }

  private family(family: FamilyDraft | undefined): { family?: FamilyPlan } {
    if (!family) return {};
    const { slots } = this;
    return {
      family: {
        bindings: family.map(b =>
          b.kind === 'stepped'
            ? {
                kind: 'stepped' as const,
                slot: slots.ofMember(b.symbol),
                start: slots.value(b.start),
                end: slots.value(b.end),
                step: slots.value(b.step),
              }
            : {
                kind: 'listed' as const,
                slots: b.symbols.map(x => slots.ofMember(x)),
                rows: b.rows.map(r => r.map(v => slots.value(v))),
              }
        ),
      },
    };
  }

  private curve(draft: CurveDraft): void {
    const { cellId, drawing } = draft;
    const d = drawing.drawable;
    if (d.kind !== 'explicit-curve') return;
    const { omit, keys, symbols } = this.planeReads(draft, draft.familyReads);
    const lifted = this.liftedOf([d.expr], [d.independent, ...familySymbols(this.program, cellId)]);
    // Ticket 1400: a property or a condition along the line needs the samples.
    const straight =
      draft.attributes.length === 0 &&
      !omit &&
      !lifted.lifted &&
      isStraight(this.program.node(d.expr), d.independent, this.program);
    const id = this.nextId();
    this.stages.push({
      kind: 'cpu-sample-curve',
      id,
      cellId,
      independent: d.independent,
      dependent: d.dependent,
      expr: d.expr,
      ...attributesOf(draft),
      ...omitOf(omit),
      ...(omit?.keep
        ? {
            keep: {
              lo: omit.keep.lo.map(v => this.slots.value(v)),
              hi: omit.keep.hi.map(v => this.slots.value(v)),
            },
          }
        : {}),
      ...lifted,
      ...(straight ? { straight: true as const } : {}),
      ...this.screenOf(drawing),
      ...this.family(draft.family),
      reads: this.slots.ids(keys),
      output: { kind: 'curve-points' },
      triggers: this.triggers(symbols, [this.onView(drawing, d.independent)]),
    });
    this.draws(cellId, [id]);
  }

  private contour(draft: CurveDraft): void {
    const { cellId, drawing } = draft;
    const d = drawing.drawable;
    if (d.kind !== 'implicit-curve' || this.axes.length < 2) return;
    const { omit, keys, symbols } = this.planeReads(draft, draft.familyReads);
    const [x, y] = drawing.screen;
    const id = this.nextId();
    this.stages.push({
      kind: 'cpu-contour',
      id,
      cellId,
      axes: [x, y],
      expr: d.expr,
      ...attributesOf(draft),
      ...omitOf(omit),
      // The stage's root is the synthesized `left − right`, which no one
      // wrote: the sides are the drawing's roots (ticket 1067).
      ...this.liftedOf([d.left, d.right], [x, y, ...familySymbols(this.program, cellId)]),
      ...this.family(draft.family),
      reads: this.slots.ids(keys),
      output: { kind: 'contour-segments' },
      triggers: this.triggers(symbols, this.axes.slice(0, 2)),
    });
    this.draws(cellId, [id]);
  }

  /** A field, after its lookup tables (ticket 0059). */
  private field(draft: FieldDraft): void {
    const { cellId, drawing } = draft;
    const { omit, keys, symbols } = this.planeReads(draft);
    const screen = this.screenOf(drawing);
    const textures = draft.bakes.map(({ node, axis, keys }) => {
      const id = this.nextId();
      const binding = `t_${id}`;
      this.stages.push({
        kind: 'cpu-bake-1d',
        id,
        cellId,
        axis,
        ...screen,
        expr: node.id,
        reads: this.slots.ids(keys),
        output: { kind: 'texture-1d', binding, resolution: BAKE_DEFAULT_RESOLUTION },
        triggers: this.triggers(readsOf(node.ann.rate), [this.onView(drawing, axis)]),
      });
      return { binding, from: id, axis };
    });
    const id = this.nextId();
    const gradient = this.program.gradients?.get(cellId);
    const { kind } = drawing.drawable;
    this.stages.push({
      kind: 'gpu-field',
      id,
      cellId,
      valueType:
        kind === 'complex-field' ? 'complex' : kind === 'condition-region' ? 'boolean' : 'real',
      expr: draft.expr.id,
      ...(gradient ? { gradient } : {}),
      uniforms: this.slots.layout(keys),
      textures,
      ...attributesOf(draft),
      ...omitOf(omit),
      ...screen,
      triggers: this.triggers(symbols, this.axes.slice(0, 2)),
    });
    this.draws(cellId, [...textures.map(t => t.from), id]);
  }

  private sweepParameter({
    p,
    start,
    end,
    step,
    values,
  }: SweepDraft['parameters'][number]): SweepParameter {
    const { slots } = this;
    const count =
      step && start.kind === 'constant' && end.kind === 'constant' && step.kind === 'constant'
        ? steppedCount(start.value, end.value, step.value)
        : undefined;
    return {
      symbol: p.symbol,
      continuous: p.continuous,
      start: slots.value(start),
      end: slots.value(end),
      ...(step ? { step: slots.value(step) } : {}),
      ...(p.openStart ? { openStart: true as const } : {}),
      ...(p.openEnd ? { openEnd: true as const } : {}),
      ...(values ? { values: values.map(v => slots.value(v)) } : {}),
      ...(p.paired ? { paired: true as const } : {}),
      ...(count !== undefined ? { count } : {}),
    };
  }

  private sweep(draft: SweepDraft): void {
    const { cellId, flow, drawn, part, element } = draft;
    const omit = this.display.omits.get(cellId);
    const fill = this.display.fills.get(cellId);
    const parameters = draft.parameters.map(x => x.p);
    const output = flow?.output ?? drawn?.output ?? sweepOutput(parameters);
    // D45 B8 (ticket 1067): on lines only; points and drawings have no
    // edge to find, and a flow's start is not what is drawn.
    const along = output.kind === 'curves' && !flow ? output.along : undefined;
    const components = sweepComponents({ element, ...(drawn ? { drawing: drawn.sweep } : {}) });
    const follow =
      along === undefined ? [] : sweepFollows(draft.nodes, parameters, along, this.program);
    const flowTime = flow && ('value' in flow.time ? [flow.time.value] : []);
    const ranges = draft.parameters.flatMap(({ start, end, step, values }) => [
      start,
      end,
      ...(step ? [step] : []),
      ...(values ?? []),
    ]);
    const keys = [
      ...draft.keys,
      ...(omit?.keys ?? []),
      ...(fill?.keys ?? []),
      ...keysOf([...(flowTime ?? []), ...ranges]),
    ];
    const id = this.nextId();
    this.stages.push({
      kind: 'cpu-sample-sweep',
      id,
      cellId,
      element,
      ...(drawn ? { drawing: drawn.sweep } : {}),
      parameters: draft.parameters.map(p => this.sweepParameter(p)),
      output,
      ...(flow ? { flow: this.flow(flow) } : {}),
      ...attributesOf(draft),
      ...this.fill(cellId, fill),
      ...omitOf(omit),
      ...(along === undefined
        ? {}
        : this.liftedOf(
            components.map(c => c.node),
            parameters.map(p => p.symbol)
          )),
      ...(follow.length > 0 ? { follow } : {}),
      reads: this.slots.ids(keys),
      triggers: this.triggers(
        [
          ...draft.reads,
          ...(fill?.reads ?? []),
          ...extraReads(draft.attributes, omit),
          ...(this.display.colorReads.get(cellId) ?? []),
        ],
        []
      ),
    });
    if (part !== undefined) {
      const parts = this.parts.get(cellId) ?? { ids: [], keys: [] };
      parts.ids[part] = id;
      parts.keys.push(...keys);
      this.parts.set(cellId, parts);
    }
    this.draws(cellId, [...this.slots.stageFor(keys), id]);
  }

  private flow({ field, state, begin, project, restless, time }: NonNullable<SweepDraft['flow']>) {
    return {
      field,
      state,
      ...(begin ? { begin } : {}),
      ...(project ? { project } : {}),
      ...(restless ? { restless: true as const } : {}),
      time: 'value' in time ? { value: this.slots.value(time.value) } : time,
    };
  }

  /** The fill a cell's shader computes per pixel (ticket 2547). */
  private fill(cellId: string, fill: PixelFillDraft | undefined): { fill?: PixelFillPlan } {
    if (!fill) return {};
    return {
      fill: {
        properties: fill.properties,
        ...attributePlan(fill.attributes),
        inputs: [...fill.inputs.values()].map(i => ({ attribute: i.attribute, expr: i.node.id })),
        uniforms: this.slots.layout(fill.uniforms),
        ...this.screenOf(this.program.drawings.get(cellId)!),
      },
    };
  }

  private points(cellId: string, { reads }: ValuesDraft, points: readonly PointDraft[]): void {
    const omit = this.display.omits.get(cellId);
    const keys = [...keysOf(points.flatMap(pointValues)), ...(omit?.keys ?? [])];
    const id = this.nextId();
    this.stages.push({
      kind: 'cpu-points',
      id,
      cellId,
      points: points.map(p => this.point(p)),
      ...omitOf(omit),
      reads: this.slots.ids(keys),
      triggers: this.triggers([...reads, ...extraReads([], omit)], []),
    });
    this.draws(cellId, [...this.slots.stageFor(keys), id]);
  }

  private drawings(
    cellId: string,
    { reads }: ValuesDraft,
    kinds: NonNullable<ValuesDraft['drawings']>
  ): void {
    const fill = this.display.fills.get(cellId);
    const parts = this.parts.get(cellId);
    const ids: StageId[] = [...(parts?.ids ?? [])];
    const allKeys: string[] = [...(parts?.keys ?? [])];
    for (const { kind, part, items } of kinds) {
      const keys = items.flatMap(item =>
        keysOf([...item.positions.flatMap(pointValues), ...item.reals, ...(item.holes ?? [])])
      );
      keys.push(...(fill?.keys ?? []));
      const id = this.nextId();
      const common = {
        id,
        cellId,
        reads: this.slots.ids(keys),
        triggers: this.triggers([...reads, ...(fill?.reads ?? [])], []),
      };
      if (kind === 'point-set') {
        const points = items.map(i => this.point(i.positions[0]));
        this.stages.push({ kind: 'cpu-points', points, ...common });
      } else {
        this.stages.push({
          kind: 'cpu-drawings',
          drawing: kind,
          items: items.map(
            (item): DrawingPlan => ({
              ...(item.content !== undefined ? { content: item.content } : {}),
              ...(item.parts && item.holes
                ? { parts: item.parts, holes: item.holes.map(v => this.slots.value(v)) }
                : {}),
              ...(item.texts ? { texts: item.texts } : {}),
              ...(item.padded ? { padded: true as const } : {}),
              positions: item.positions.map(p => this.point(p)),
              reals: item.reals.map(v => this.slots.value(v)),
            })
          ),
          ...this.fill(cellId, fill),
          ...common,
        });
      }
      ids[part] = id;
      allKeys.push(...keys);
    }
    this.draws(cellId, [...this.slots.stageFor(allKeys), ...ids]);
  }
}

/** A family's member symbols (ticket 1346): each member's stage reads them. */
const familySymbols = (program: DrawnProgram, cellId: string): readonly SymbolId[] =>
  familyOf(program, cellId).flatMap(b => (b.kind === 'stepped' ? [b.symbol] : b.symbols));

/**
 * What a sweep produces (D54 §1): points, curves along its one
 * continuous parameter, or the filled region over its two (ticket 1356).
 */
function sweepOutput(parameters: SweepDraft['parameters'][number]['p'][]): SweepOutput {
  const continuous = parameters.filter(p => p.continuous).map(p => p.symbol);
  if (continuous.length === 2) return { kind: 'region', along: [continuous[0], continuous[1]] };
  return continuous.length === 0 ? { kind: 'points' } : { kind: 'curves', along: continuous[0] };
}
