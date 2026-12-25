/**
 * What each drawn cell would stage (`stage.ts`, steps 2 to 8), before slots
 * have ids: the nodes each stage computes, the slots they read by key, and
 * the sliders and host values that re-run it. `stage-build.ts` makes the
 * stages.
 */

import { bakeCut } from './bakes.js';
import { TARGET_LABEL, blocked, blockedAt, limitOfBlocker, operationName } from './blocked.js';
import type { Capable } from './capability.js';
import type {
  CellDrawing,
  DrawingExpr,
  DrawnProgram,
  PointExpr,
  SetParameter,
} from './drawable.js';
import type { DrawingKind } from './drawings.js';
import type { Diagnostic, SourceRange } from './input.js';
import type { FamilyBinding, HoleTexts, Node, NodeId } from './ir.js';
import { limitMessage } from './limits.js';
import { sweepStride, type ShaderInput, type SweepDrawing, type SweepOutput } from './plan.js';
import { axesOf, readsOf } from './rate.js';
import type { SlotDrafts, ValueDraft } from './stage-slots.js';
import type { Scalar, SymbolId } from './symbols.js';

/** What the planning of every cell shares. */
export interface Staging {
  readonly program: DrawnProgram;
  readonly slots: SlotDrafts;
  readonly diagnostics: Diagnostic[];
}

type DrawableOf<K extends CellDrawing['drawable']['kind']> = Extract<
  CellDrawing['drawable'],
  { kind: K }
>;

/** A display property a stage computes with its drawing. */
export interface AttributeDraft {
  property: string;
  node: Node<Capable>;
}

/** What every stage of one drawing has. */
interface DrawingDraftBase {
  cellId: string;
  drawing: CellDrawing;
  /** The slots it reads. */
  keys: Set<string>;
  /** Display properties that vary over the drawing (tickets 0065, 0400, 0540, 0581). */
  attributes: AttributeDraft[];
}

/** A family's bindings (ticket 1346), each end and row a value for the whole cell. */
export type FamilyDraft = readonly (
  | { kind: 'stepped'; symbol: SymbolId; start: ValueDraft; end: ValueDraft; step: ValueDraft }
  | { kind: 'listed'; symbols: readonly SymbolId[]; rows: readonly (readonly ValueDraft[])[] }
)[];

/** An explicit or implicit curve, once per member of its family. */
export interface CurveDraft extends DrawingDraftBase {
  kind: 'curve' | 'contour';
  expr: Node<Capable>;
  family?: FamilyDraft;
  /** What the family's ranges and rows read. */
  familyReads?: readonly SymbolId[];
}

export interface FieldDraft extends DrawingDraftBase {
  kind: 'field';
  expr: Node<Capable>;
  /** Its baked subtrees (ticket 0059), one per distinct hash. */
  bakes: { node: Node<Capable>; axis: SymbolId; keys: Set<string> }[];
}

/** One side of a region's boundary (ticket 2787), beside its field. */
export interface EdgeDraft {
  kind: 'edge';
  cellId: string;
  drawing: CellDrawing;
  expr: Node<Capable>;
  keys: Set<string>;
  jumps: boolean;
  omit?: Node<Capable>;
}

export interface SweepDraft extends DrawingDraftBase {
  kind: 'sweep';
  element: PointExpr;
  /** A set of drawings, or `polygon(S)`'s vertices (D34). */
  drawn?: { sweep: SweepDrawing; output: SweepOutput };
  /** `flow(F, p, t)` (D46, ticket 1071): `element` is the start. */
  flow?: {
    field: readonly NodeId[];
    state: readonly SymbolId[];
    time: { parameter: SymbolId } | { value: ValueDraft };
    output: SweepOutput;
    begin?: readonly NodeId[];
    project?: readonly NodeId[];
    restless?: true;
  };
  /** The curves or regions of a collection of several kinds: which of its kinds (ticket 2785). */
  part?: number;
  /** The element's components. */
  nodes: readonly Node<Capable>[];
  parameters: readonly {
    p: SetParameter;
    start: ValueDraft;
    end: ValueDraft;
    step?: ValueDraft;
    values?: readonly ValueDraft[];
  }[];
  /** Sliders and host values the element and the ranges read. */
  reads: readonly SymbolId[];
}

/** A shader cell's (D31, ticket 0067): each input with its slot or constant value. */
export interface ShaderDraft {
  kind: 'shader';
  cellId: string;
  source: string;
  inputs: readonly {
    name: string;
    type: ShaderInput['type'];
    value: { kind: 'key'; key: string } | { kind: 'constant'; value: Scalar };
  }[];
  /** The sliders and host values the inputs read. */
  reads: readonly SymbolId[];
}

/** The drafts a display property may be computed in. */
export type VaryingDraft = CurveDraft | FieldDraft | SweepDraft;
export type StageDraft = VaryingDraft | EdgeDraft | ShaderDraft;

export type PointDraft = { x: ValueDraft; y: ValueDraft } | { complex: ValueDraft };

/** A drawing's arguments (D34). */
export interface DrawingDraft {
  content?: string;
  parts?: readonly string[];
  holes?: ValueDraft[];
  texts?: HoleTexts;
  positions: PointDraft[];
  reals: ValueDraft[];
  padded?: true;
}

/** Points, or drawings, whose every argument is a value: nothing to compile. */
export interface ValuesDraft {
  /** Sliders and host values they read. */
  reads: Set<SymbolId>;
  points?: PointDraft[];
  /**
   * One stage per kind (ticket 1374: a list of several kinds draws each
   * kind in its own stage, in order of first appearance; `part` is the
   * kind's place).
   */
  drawings?: { kind: DrawingKind | 'point-set'; part: number; items: DrawingDraft[] }[];
}

export interface CellDrafts {
  /** In the order their stages run. */
  stages: StageDraft[];
  /** By cell. */
  values: Map<string, ValuesDraft>;
}

/** Drafts the stages of every drawn cell, in order. */
export function draftDrawings(staging: Staging): CellDrafts {
  const out: CellDrafts = { stages: [], values: new Map() };
  for (const drawing of staging.program.drawings.values()) draftDrawing(staging, drawing, out);
  return out;
}

function draftDrawing(staging: Staging, drawing: CellDrawing, out: CellDrafts): void {
  const d = drawing.drawable;
  const add = (draft: StageDraft | undefined) => {
    if (draft) out.stages.push(draft);
  };
  switch (d.kind) {
    case 'explicit-curve':
      return add(curveDraft(staging, drawing, 'curve', d.expr));
    case 'implicit-curve':
      return add(curveDraft(staging, drawing, 'contour', d.expr));
    case 'complex-field':
    case 'scalar-field':
    case 'condition-region': {
      const field = fieldDraft(staging, drawing, d);
      if (!field) return;
      add(field);
      if (d.kind === 'condition-region') edgeDrafts(staging, drawing, d).forEach(add);
      return;
    }
    case 'shader':
      return add(shaderDraft(staging, drawing.cellId));
    case 'point':
      out.values.set(drawing.cellId, pointsDraft(staging, [d.element]));
      return;
    case 'point-set':
    case 'parametric-curve':
    case 'parametric-region': {
      if (d.kind === 'point-set' && d.parameters.length === 0) {
        out.values.set(drawing.cellId, pointsDraft(staging, d.elements));
        return;
      }
      const element = d.kind === 'point-set' ? d.elements[0] : d.element;
      const nodes = pointNodes(staging.program, element);
      return add(sweepDraft(staging, drawing, element, nodes, d.parameters));
    }
    case 'trajectory':
      return add(flowDraft(staging, drawing, d));
    case 'text':
    case 'line':
    case 'circle':
    case 'polygon':
    case 'segment':
    case 'tex':
      return draftSymbols(staging, drawing, d, out);
    case 'none':
      return;
  }
}

/** The nodes of a point's components. */
function pointNodes(program: DrawnProgram, e: PointExpr): Node<Capable>[] {
  return 'complex' in e ? [program.node(e.complex)] : [program.node(e.x), program.node(e.y)];
}

/** The nodes of a drawing's arguments. */
function drawingNodes(program: DrawnProgram, d: DrawingExpr): Node<Capable>[] {
  return [
    ...d.positions.flatMap(e => pointNodes(program, e)),
    ...d.reals.map(id => program.node(id)),
    ...(d.holes ?? []).map(id => program.node(id)),
  ];
}

function pointDraft({ program, slots }: Staging, e: PointExpr): PointDraft {
  return 'complex' in e
    ? { complex: slots.value(program.node(e.complex)) }
    : { x: slots.value(program.node(e.x)), y: slots.value(program.node(e.y)) };
}

/** The first of `nodes` that cannot run on the CPU is an error of the cell, and it draws nothing. */
function runsOnCpu(
  { program, diagnostics }: Staging,
  cellId: string,
  nodes: readonly Node<Capable>[],
  drawn: 'curve' | 'set'
): boolean {
  const blocker = nodes.find(n => !n.ann.capability.targets.includes('js'));
  if (!blocker) return true;
  diagnostics.push(blocked(cellId, blocker, 'js', `this ${drawn} needs it there`, program));
  return false;
}

function curveDraft(
  staging: Staging,
  drawing: CellDrawing,
  kind: CurveDraft['kind'],
  root: NodeId
): CurveDraft | undefined {
  const { cellId } = drawing;
  const expr = staging.program.node(root);
  if (!runsOnCpu(staging, cellId, [expr], 'curve')) return undefined;
  const keys = staging.slots.hoistUnder(expr);
  const family = familyDraft(staging, cellId, keys);
  return { kind, cellId, drawing, expr, keys, ...family, attributes: [] };
}

/** The bindings of a cell that is drawn once per member. */
export function familyOf(program: DrawnProgram, cellId: string): readonly FamilyBinding<Capable>[] {
  const stmt = program.cells.get(cellId);
  const family = stmt?.form === 'relation' || stmt?.form === 'expression' ? stmt.family : undefined;
  return family?.bindings ?? [];
}

function familyDraft(
  { program, slots }: Staging,
  cellId: string,
  keys: Set<string>
): Pick<CurveDraft, 'family' | 'familyReads'> {
  const bindings = familyOf(program, cellId);
  if (bindings.length === 0) return {};
  const reads = new Set<SymbolId>();
  const draft = (n: Node<Capable>) => {
    for (const r of readsOf(n.ann.rate)) reads.add(r);
    const v = slots.value(n);
    if (v.kind === 'key') keys.add(v.key);
    return v;
  };
  const family: FamilyDraft = bindings.map(b =>
    b.kind === 'stepped'
      ? {
          kind: 'stepped' as const,
          symbol: b.symbol,
          start: draft(b.start),
          end: draft(b.end),
          step: draft(b.step),
        }
      : { kind: 'listed' as const, symbols: b.symbols, rows: b.rows.map(r => r.map(draft)) }
  );
  return { family, familyReads: [...reads] };
}

function fieldDraft(
  staging: Staging,
  drawing: CellDrawing,
  d: DrawableOf<'complex-field' | 'scalar-field' | 'condition-region'>
): FieldDraft | undefined {
  const { program, slots, diagnostics } = staging;
  const { cellId } = drawing;
  const expr = program.node(d.expr);
  const cut = bakeCut(expr, program);
  if ('blocker' in cut) {
    diagnostics.push(fieldBlocked(program, cellId, d.kind, cut.blocker));
    return undefined;
  }
  const stop = new Set(cut.bakes.map(b => b.hash));
  const keys = slots.hoistUnder(expr, stop);
  const gradient = program.gradients?.get(cellId);
  for (const id of gradient && 'exprs' in gradient ? gradient.exprs : []) {
    for (const key of slots.hoistUnder(program.node(id), stop)) keys.add(key);
  }
  return {
    kind: 'field',
    cellId,
    drawing,
    expr,
    keys,
    bakes: cut.bakes.map(node => ({
      node,
      axis: axesOf(node.ann.rate)[0],
      keys: slots.hoistUnder(node),
    })),
    attributes: [],
  };
}

/** Why a field cannot run on the GPU: the operation at `id`. */
function fieldBlocked(
  program: DrawnProgram,
  cellId: string,
  kind: CellDrawing['drawable']['kind'],
  id: NodeId
): Diagnostic {
  const { symbols } = program;
  const node = program.node(id);
  if (kind === 'condition-region' && limitOfBlocker(node, symbols) === undefined) {
    const { range } = node.origin;
    return {
      severity: 'error',
      phase: 'plan',
      message: limitMessage(
        'region-function',
        `${operationName(node, symbols)} can't run on the ${TARGET_LABEL.wgsl} yet`
      ),
      code: 'not-supported',
      limit: 'region-function',
      cellId,
      ...(range && node.origin.cellId === cellId && !node.origin.inlinedFrom
        ? { range: [range[0], range[1]] as SourceRange }
        : {}),
    };
  }
  const axes = node.ann.rate.kind === 'sample' ? axesOf(node.ann.rate) : [];
  const from = axes.length > 1 ? `, from ${axes.map(a => symbols.get(a).name).join(' and ')}` : '';
  const why = `this field computes it for every pixel${from}`;
  return blockedAt(cellId, id, 'wgsl', why, program);
}

/** The curves of a region's boundary; one that cannot run is left out. */
function edgeDrafts(
  { program, slots }: Staging,
  drawing: CellDrawing,
  d: DrawableOf<'condition-region'>
): EdgeDraft[] {
  return (d.edges ?? []).flatMap((edge): EdgeDraft[] => {
    const expr = program.node(edge.expr);
    const omit = edge.omit === undefined ? undefined : program.node(edge.omit);
    if (![expr, omit].every(n => !n || n.ann.capability.targets.includes('js'))) return [];
    const keys = slots.hoistUnder(expr);
    if (omit) for (const key of slots.hoistUnder(omit)) keys.add(key);
    return [
      {
        kind: 'edge',
        cellId: drawing.cellId,
        drawing,
        expr,
        keys,
        jumps: edge.jumps,
        ...(omit ? { omit } : {}),
      },
    ];
  });
}

const SHADER_TYPE = { real: 'f32', complex: 'vec2f', boolean: 'u32' } as const;

function shaderDraft(
  { program, slots, diagnostics }: Staging,
  cellId: string
): ShaderDraft | undefined {
  const stmt = program.cells.get(cellId);
  if (stmt?.form !== 'shader') return undefined;
  let failed = false;
  const reads = new Set<SymbolId>();
  const inputs: ShaderDraft['inputs'][number][] = [];
  stmt.refs.forEach((ref, i) => {
    const name = stmt.names[i];
    const type = SHADER_TYPE[ref.ann.type];
    if (ref.ann.rate.kind !== 'constant') {
      for (const s of readsOf(ref.ann.rate)) reads.add(s);
      // D31 §2: a slider or host value is its own slot; anything else
      // uniform, a boolean included (as 0 or 1), is a derived slot.
      inputs.push({ name, type, value: { kind: 'key', key: slots.read(ref) } });
      return;
    }
    if (ref.op === 'literal') {
      inputs.push({ name, type, value: { kind: 'constant', value: ref.value } });
      return;
    }
    // `fold` could not evaluate it (it would be NaN in a statement too).
    failed = true;
    const range = ref.origin.range;
    diagnostics.push({
      severity: 'error',
      phase: 'plan',
      message: `this is a bug in Versiera, not in the plot: \`u.${name}\` is a constant with no value`,
      code: 'internal-error',
      cellId,
      ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
    });
  });
  if (failed) return undefined;
  return { kind: 'shader', cellId, source: stmt.source, inputs, reads: [...reads].sort() };
}

function pointsDraft(staging: Staging, elements: readonly PointExpr[]): ValuesDraft {
  const nodes = elements.flatMap(e => pointNodes(staging.program, e));
  return {
    reads: new Set(nodes.flatMap(n => readsOf(n.ann.rate))),
    points: elements.map(e => pointDraft(staging, e)),
  };
}

/** A sweep over a set's element or a collection of drawings (D54 §1). */
function sweepDraft(
  staging: Staging,
  drawing: CellDrawing,
  element: PointExpr,
  nodes: readonly Node<Capable>[],
  parameters: readonly SetParameter[],
  own: Pick<SweepDraft, 'drawn' | 'flow' | 'part'> = {}
): SweepDraft | undefined {
  const { program, slots } = staging;
  const { cellId } = drawing;
  if (!runsOnCpu(staging, cellId, nodes, 'set')) return undefined;
  const keys = new Set<string>();
  for (const n of nodes) for (const k of slots.hoistUnder(n)) keys.add(k);
  const reads = new Set<SymbolId>(nodes.flatMap(n => readsOf(n.ann.rate)));
  const ranges = parameters.map(p => {
    const ends = [p.start, p.end, ...(p.step !== undefined ? [p.step] : [])].map(id =>
      program.node(id)
    );
    const listed = (p.values ?? []).map(id => program.node(id));
    for (const n of [...ends, ...listed]) for (const s of readsOf(n.ann.rate)) reads.add(s);
    const [start, end, step] = ends.map(n => slots.value(n));
    const values = p.values ? listed.map(n => slots.value(n)) : undefined;
    return { p, start, end, ...(step ? { step } : {}), ...(values ? { values } : {}) };
  });
  return {
    kind: 'sweep',
    cellId,
    drawing,
    element,
    ...own,
    nodes,
    keys,
    parameters: ranges,
    reads: [...reads].sort(),
    attributes: [],
  };
}

/**
 * D46 V2–V7 (ticket 1071): the start is the sweep's element, the field a
 * kernel of its own in the moving state; integrated on the CPU, never per
 * pixel.
 */
function flowDraft(
  staging: Staging,
  drawing: CellDrawing,
  d: DrawableOf<'trajectory'>
): SweepDraft | undefined {
  const { program, slots } = staging;
  const { flow } = d;
  const time = program.node(flow.time);
  const nodesOf = (ids: readonly NodeId[] = []) => ids.map(id => program.node(id));
  const nodes = [
    ...pointNodes(program, flow.start),
    ...nodesOf(flow.begin),
    ...nodesOf(flow.field),
    ...nodesOf(flow.project),
    ...(flow.timeParameter === undefined ? [time] : []),
  ];
  return sweepDraft(staging, drawing, flow.start, nodes, d.parameters, {
    flow: {
      field: flow.field,
      state: flow.state,
      time:
        flow.timeParameter !== undefined
          ? { parameter: flow.timeParameter }
          : { value: slots.value(time) },
      output:
        d.output === 'curves' && d.along !== undefined
          ? { kind: 'curves', along: d.along }
          : { kind: 'points' },
      ...(flow.begin ? { begin: flow.begin } : {}),
      ...(flow.project ? { project: flow.project } : {}),
      ...(flow.restless ? { restless: true as const } : {}),
    },
  });
}

/** Texts, lines, circles and the like (D34): a sweep over a set of them, or values. */
function draftSymbols(
  staging: Staging,
  drawing: CellDrawing,
  d: DrawableOf<'text' | 'line' | 'circle' | 'polygon' | 'segment' | 'tex'>,
  out: CellDrafts
): void {
  const { program, slots } = staging;
  const add = (draft: SweepDraft | undefined) => {
    if (draft) out.stages.push(draft);
  };
  const first = d.drawings[0];
  const sweep: SweepDrawing = {
    kind: d.kind,
    ...(first.content !== undefined ? { content: first.content } : {}),
    ...(first.parts && first.holes ? { parts: first.parts, holes: first.holes } : {}),
    ...(first.texts ? { texts: first.texts } : {}),
    positions: first.positions,
    ...(first.padded ? { padded: true as const } : {}),
    reals: first.reals,
  };
  if (first.vertices && first.sets) {
    // A polygon with set-builders among its vertices: each gives its
    // points in order, between any single vertices written around
    // it (tickets 0973, 1015). The kernel computes every position;
    // a single vertex reads no parameter.
    const { sets } = first;
    // A set of them (ticket 2500): the set's parameters first, one
    // polygon per member, the vertices' after them. The elaborator
    // steps a polygon's vertices in a set only when they are one list.
    const polygons = d.parameters.length;
    const parameters = [...d.parameters, ...first.vertices];
    const output: SweepOutput = {
      kind: 'vertices',
      ...(first.positions.length > 1 ? { sets } : {}),
      ...(polygons > 0 ? { polygons } : {}),
    };
    const element = first.positions[sets[0].at];
    const nodes = drawingNodes(program, first);
    add(sweepDraft(staging, drawing, element, nodes, parameters, { drawn: { sweep, output } }));
    return;
  }
  if (d.parameters.length > 0) {
    const [element] = first.positions;
    const output: SweepOutput = {
      kind: 'drawings',
      drawing: d.kind,
      stride: sweepStride({ element, drawing: sweep }),
    };
    const nodes = drawingNodes(program, first);
    add(sweepDraft(staging, drawing, element, nodes, d.parameters, { drawn: { sweep, output } }));
    return;
  }
  // The curves of a mixed collection, and its regions, are a sweep each.
  const kinds = d.kinds ?? [d.kind];
  for (const item of d.drawings) {
    if (item.parameters === undefined) continue;
    const [element] = item.positions;
    const nodes = pointNodes(program, element);
    const part = kinds.indexOf(item.kind!);
    add(sweepDraft(staging, drawing, element, nodes, item.parameters, { part }));
  }
  const values = d.drawings.filter(item => item.parameters === undefined);
  const nodes = values.flatMap(item => drawingNodes(program, item));
  out.values.set(drawing.cellId, {
    reads: new Set(nodes.flatMap(n => readsOf(n.ann.rate))),
    drawings: kinds.flatMap((kind, part) =>
      kind === 'parametric-curve' || kind === 'parametric-region'
        ? []
        : [
            {
              kind,
              part,
              items: values
                .filter(item => (item.kind ?? d.kind) === kind)
                .map(
                  (item): DrawingDraft => ({
                    ...(item.content !== undefined ? { content: item.content } : {}),
                    ...(item.parts && item.holes
                      ? {
                          parts: item.parts,
                          holes: item.holes.map(id => slots.value(program.node(id))),
                        }
                      : {}),
                    ...(item.texts ? { texts: item.texts } : {}),
                    ...(item.padded ? { padded: true as const } : {}),
                    positions: item.positions.map(e => pointDraft(staging, e)),
                    reals: item.reals.map(id => slots.value(program.node(id))),
                  })
                ),
            },
          ]
    ),
  });
}
