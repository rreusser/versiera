/**
 * How each display property is planned (`stage.ts`; tickets 0063, 0065,
 * 0400): a folded number is a constant; one of sliders is a slot, so a
 * slider step updates it without a new plan; one that varies over its
 * drawing is computed by the drawing's own stage, at every sample of a
 * curve, every vertex of a contour, or per pixel in a field's shader.
 *
 * `drawable` has dropped every expression it refused, so each one here can
 * be planned, unless its drawing had an error and has no stage.
 */

import type { ColorTree } from '../color/tree.js';
import { colorLeaves, mapColorTree } from '../color/tree.js';
import type { Capable } from './capability.js';
import { omitOver, sampleOver } from './display-axes.js';
import { displayOwner, isConditionProperty, isWholeDrawingCondition } from './display.js';
import type { CellDrawing } from './drawable.js';
import { variesOver, type ElaboratedStatement, type FitCall, type Node } from './ir.js';
import { pixelCut, readsPlane } from './pixel-fill.js';
import type { ColorLeafPlan, DisplayValuePlan, FitPlan, ListMemberPlan, StageId } from './plan.js';
import { readsOf } from './rate.js';
import type { AttributeDraft, StageDraft, Staging, VaryingDraft } from './stage-drafts.js';
import type { SlotDrafts, Slots, ValueDraft } from './stage-slots.js';
import { drawnValueId, type SymbolId } from './symbols.js';

type Hash = Node<Capable>['hash'];

/** A number that is one for the whole drawing. */
type WholeDraft =
  | { kind: 'constant'; value: number }
  | { kind: 'slot'; key: string; reads: readonly SymbolId[] };

/** A color's real leaf: one that varies is an attribute of the drawing's stage. */
type LeafDraft = WholeDraft | { kind: 'sample'; attribute: string };

type PropertyDraft =
  | WholeDraft
  | { kind: 'sample' }
  | { kind: 'list'; items: readonly WholeDraft[] }
  | {
      kind: 'color';
      tree: ColorTree<Node<Capable>>;
      leaves: readonly LeafDraft[];
      fits: readonly number[];
      varies: boolean;
    };

/**
 * A drawing's fitted call (D40 C11, ticket 1982): the argument planned as a
 * color leaf is (per sample, the attribute `fit_<k>`), the written ends as
 * numbers for the whole drawing.
 */
interface FitDraft {
  fit: FitCall<Capable>;
  argument: LeafDraft;
  lo?: WholeDraft | 'auto';
  hi?: WholeDraft | 'auto';
  center?: WholeDraft;
}

/**
 * The condition that leaves out part of a drawing (`display.omit`, D36 §4,
 * and a comprehension's own, D53 §3), folded into the root of the drawing's
 * stage after the realness test.
 */
export interface OmitDraft {
  node: Node<Capable>;
  keys: Set<string>;
  /** What it leaves of an explicit curve's axis (`keepsOf`). */
  keep?: { lo: ValueDraft[]; hi: ValueDraft[] };
}

/**
 * Fills that vary across each drawing (ticket 2547): what the fill's shader
 * computes per pixel, and the set's numbers it takes.
 */
export interface PixelFillDraft {
  properties: string[];
  attributes: AttributeDraft[];
  inputs: Map<Hash, { attribute: string; node: Node<Capable> }>;
  /** The slots its shader reads, and the ones that re-run its stage. */
  uniforms: Set<string>;
  keys: Set<string>;
  reads: Set<SymbolId>;
}

export interface DisplayDrafts {
  /** In the order they are planned. */
  properties: { cellId: string; property: string; draft: PropertyDraft }[];
  // By cell:
  omits: Map<string, OmitDraft>;
  fills: Map<string, PixelFillDraft>;
  fits: Map<string, Map<number, FitDraft>>;
  /** What the uniform leaves of a color that varies read: triggers of the drawing's stage. */
  colorReads: Map<string, Set<SymbolId>>;
}

/** Drafts every display property, adding to the stages those that vary over their drawing. */
export function draftDisplay(staging: Staging, stages: readonly StageDraft[]): DisplayDrafts {
  const drafter = new DisplayDrafter(staging, stages);
  const { cells } = staging.program;
  const owned = [...cells].flatMap(([id, stmt]) => {
    const owner = displayOwner(id);
    return owner === null ? [] : [{ owner, stmt }];
  });
  // In this order, which the slots' ids follow.
  for (const { owner, stmt } of owned) {
    if (stmt.form === 'expression' && isConditionProperty(owner.property)) {
      drafter.condition(owner, stmt.body);
    }
  }
  for (const [cellId, stmt] of cells) drafter.comprehension(cellId, stmt);
  for (const { owner, stmt } of owned) {
    if (stmt.form === 'expression' && !isConditionProperty(owner.property)) {
      drafter.number(owner, stmt.body);
    }
  }
  for (const { owner, stmt } of owned) if (stmt.form === 'color') drafter.color(owner, stmt);
  for (const { owner, stmt } of owned) {
    if (stmt.form === 'numbers') drafter.list(owner, stmt.elements);
  }
  return drafter.out;
}

interface Owner {
  cellId: string;
  property: string;
}

/** A field's baked subtrees (ticket 0059) are sampled, not inlined. */
const bakedIn = (draft: VaryingDraft | undefined): ReadonlySet<Hash> | undefined =>
  draft?.kind === 'field' ? new Set(draft.bakes.map(b => b.node.hash)) : undefined;

class DisplayDrafter {
  readonly out: DisplayDrafts = {
    properties: [],
    omits: new Map(),
    fills: new Map(),
    fits: new Map(),
    colorReads: new Map(),
  };
  /** The stage a cell's varying properties are computed in: its first. */
  private readonly stageOf = new Map<string, VaryingDraft>();

  constructor(
    private readonly staging: Staging,
    stages: readonly StageDraft[]
  ) {
    for (const draft of stages) {
      if (draft.kind === 'shader' || draft.kind === 'edge') continue;
      if (!this.stageOf.has(draft.cellId)) this.stageOf.set(draft.cellId, draft);
    }
  }

  private get slots(): SlotDrafts {
    return this.staging.slots;
  }

  private drawingOf(cellId: string): CellDrawing | undefined {
    return this.staging.program.drawings.get(cellId);
  }

  private isPerPixel({ cellId, property }: Owner): boolean {
    return this.drawingOf(cellId)?.perPixel?.includes(property) === true;
  }

  private add(owner: Owner, draft: PropertyDraft): void {
    this.out.properties.push({ ...owner, draft });
  }

  private slot(node: Node<Capable>): WholeDraft {
    return { kind: 'slot', key: this.slots.hoist(node), reads: readsOf(node.ann.rate) };
  }

  /** A property that takes one number for the whole drawing, or a member of a list of them. */
  private whole(node: Node<Capable>): WholeDraft {
    return node.op === 'literal' && typeof node.value === 'number'
      ? { kind: 'constant', value: node.value }
      : this.slot(node);
  }

  /**
   * A condition (D36 §4, ticket 0487): folded true or false is a constant;
   * one of sliders a slot the plot reads to skip the draw; one that varies
   * over the drawn point is its stage's `omit`.
   */
  condition(owner: Owner, body: Node<Capable>): void {
    const drawing = this.drawingOf(owner.cellId);
    if (drawing === undefined) return;
    if (body.ann.rate.kind === 'sample') {
      // On a field it is a second function in the field's shader (ticket
      // 0488): its baked subtrees are sampled, as an attribute's are.
      const keys = this.slots.hoistUnder(body, bakedIn(this.stageOf.get(owner.cellId)));
      const d = drawing.drawable;
      const keep =
        d.kind === 'explicit-curve' ? this.keepsOf(body, d.independent, keys) : undefined;
      this.out.omits.set(owner.cellId, { node: body, keys, ...(keep ? { keep } : {}) });
      this.add(owner, { kind: 'sample' });
      return;
    }
    if (body.op !== 'literal' || typeof body.value !== 'boolean') {
      this.add(owner, this.slot(body));
      return;
    }
    this.add(owner, { kind: 'constant', value: body.value ? 1 : 0 });
    // `visible` (D47 N7) hides a drawing on purpose.
    if (
      body.value &&
      !isWholeDrawingCondition(owner.property) &&
      drawing.drawable.kind !== 'none'
    ) {
      this.staging.diagnostics.push({
        severity: 'info',
        phase: 'plan',
        message: `\`${owner.property}\` is always true, so nothing is drawn`,
        code: 'omit-everything',
        cellId: owner.cellId,
        path: ['cells', owner.cellId, 'display', owner.property],
      });
    }
  }

  /**
   * Ticket 2180: an explicit curve's condition `x < c || x > d || …` (c,
   * d constants or uniforms) leaves out every sample past c and d, so the
   * sampler need not look there. A disjunct of another shape bounds
   * nothing and leaves the rest sound.
   */
  private keepsOf(
    body: Node<Capable>,
    independent: SymbolId,
    keys: Set<string>
  ): OmitDraft['keep'] {
    const lo: ValueDraft[] = [];
    const hi: ValueDraft[] = [];
    const isSample = (n: Node<Capable>) => n.op === 'ref' && n.symbol === independent;
    for (const term of body.op === 'or' ? body.terms : [body]) {
      if (term.op !== 'compare') continue;
      const flip = !isSample(term.left);
      if (flip && !isSample(term.right)) continue;
      const other = flip ? term.left : term.right;
      if (other.ann.type !== 'real') continue;
      const less = term.cmp === '<' || term.cmp === '<=';
      if (!less && term.cmp !== '>' && term.cmp !== '>=') continue;
      const isNumber = other.op === 'literal' && typeof other.value === 'number';
      if (!isNumber && other.ann.rate.kind !== 'uniform') continue;
      const end = this.slots.value(other);
      if (end.kind === 'key') keys.add(end.key);
      // `x < c` (or `c > x`) leaves out what is below c.
      (less !== flip ? lo : hi).push(end);
    }
    return lo.length > 0 || hi.length > 0 ? { lo, hi } : undefined;
  }

  /**
   * A comprehension's conditions (D53 §3, ticket 1344), negated by
   * `elaborate` into the statement's `omit`: folded into the drawing's
   * stage as a per-sample `display.omit` is. (`elaborate` merges them
   * into the cell's `display.omit` when it has one.) A family's (ticket
   * 1346) leaves out every sample of a member.
   */
  comprehension(cellId: string, stmt: ElaboratedStatement<Capable>): void {
    const omit =
      stmt.form === 'points' || stmt.form === 'drawing'
        ? stmt.omit
        : stmt.form === 'relation' || stmt.form === 'expression'
          ? stmt.family?.omit
          : undefined;
    if (!omit || this.out.omits.has(cellId)) return;
    const drawing = this.drawingOf(cellId);
    if (drawing === undefined || omitOver(drawing) === undefined) return;
    this.out.omits.set(cellId, { node: omit, keys: this.slots.hoistUnder(omit) });
    this.add({ cellId, property: 'omit' }, { kind: 'sample' });
  }

  number(owner: Owner, body: Node<Capable>): void {
    if (this.isPerPixel(owner)) {
      this.fillOf(owner.cellId).properties.push(owner.property);
      this.pixelAttribute(owner.cellId, owner.property, body);
      this.add(owner, { kind: 'sample' });
      return;
    }
    if (body.ann.rate.kind !== 'sample') {
      this.add(owner, this.whole(body));
      return;
    }
    const stage = this.stageOf.get(owner.cellId);
    if (stage === undefined) return;
    this.attribute(stage, owner.property, body);
    this.add(owner, { kind: 'sample' });
  }

  /** Each member a constant or a slot (D58 P9, ticket 2272). */
  list(owner: Owner, elements: readonly Node<Capable>[]): void {
    this.add(owner, { kind: 'list', items: elements.map(e => this.whole(e)) });
  }

  /**
   * A color property (D40 C1, C6; ticket 1311): each real leaf planned as
   * a number property is, one that varies as an attribute of the drawing's
   * stage, `<property>_<k>`.
   */
  color(owner: Owner, stmt: Extract<ElaboratedStatement<Capable>, { form: 'color' }>): void {
    const { cellId, property } = owner;
    const varies = variesOver(stmt);
    const pixel = this.isPerPixel(owner);
    const stage = varies ? this.stageOf.get(cellId) : undefined;
    if (varies && !stage && !pixel) return;
    const fill = pixel ? this.fillOf(cellId) : undefined;
    fill?.properties.push(property);
    const leaves = colorLeaves(stmt.tree).map((leaf, k): LeafDraft => {
      if (leaf.ann.rate.kind !== 'sample') return this.whole(leaf);
      const attribute = `${property}_${k}`;
      if (fill) this.pixelAttribute(cellId, attribute, leaf);
      else this.attribute(stage!, attribute, leaf);
      return { kind: 'sample', attribute };
    });
    if (fill) {
      // A fill's whole tree is its shader's, as a field's is (ticket 2547).
      for (const leaf of leaves) {
        if (leaf.kind !== 'slot') continue;
        fill.uniforms.add(leaf.key);
        fill.keys.add(leaf.key);
        for (const r of leaf.reads) fill.reads.add(r);
      }
    } else if (stage) {
      // On a field the whole tree is computed in the shader (ticket 1974),
      // so its uniform leaves are the field stage's uniforms and triggers.
      // On a CPU drawing the tree is computed per sample when the stage's
      // output is uploaded (ticket 1315), so a move of a slider that only a
      // uniform leaf reads re-runs the stage, as one the drawing reads does
      // (ticket 2066); its slots are in the stage's reads, so plot's key
      // follows their values.
      const reads = this.out.colorReads.get(cellId) ?? new Set<SymbolId>();
      this.out.colorReads.set(cellId, reads);
      for (const leaf of leaves) {
        if (leaf.kind !== 'slot') continue;
        stage.keys.add(leaf.key);
        for (const r of leaf.reads) reads.add(r);
      }
    }
    const fits = stmt.fits ?? [];
    for (const fit of fits) this.fit(cellId, fit, stage, fill);
    this.add(owner, {
      kind: 'color',
      tree: stmt.tree,
      leaves,
      fits: fits.map(f => f.index),
      varies,
    });
  }

  private fit(
    cellId: string,
    fit: FitCall<Capable>,
    stage: VaryingDraft | undefined,
    fill: PixelFillDraft | undefined
  ): void {
    const drafts = this.out.fits.get(cellId) ?? new Map<number, FitDraft>();
    this.out.fits.set(cellId, drafts);
    const known = drafts.get(fit.index);
    if (known) {
      // Another property scales by the range this one only reads.
      if (fit.scales) known.fit = { ...known.fit, scales: true };
      return;
    }
    const { symbols } = this.staging.program;
    // A constant that did not fold to a real number is `NaN`.
    const number = (n: Node<Capable>): WholeDraft =>
      n.ann.rate.kind === 'constant' && !(n.op === 'literal' && typeof n.value === 'number')
        ? { kind: 'constant', value: Number.NaN }
        : this.whole(n);
    const end = (e: Node<Capable> | 'auto' | undefined) =>
      e === undefined || e === 'auto' ? e : number(e);
    const range = fit.of === undefined ? undefined : drafts.get(fit.of);
    const argument = range?.argument ?? this.fitArgument(cellId, fit, stage, fill, number);
    const lo = end(fit.lo);
    const hi = end(fit.hi);
    const center = fit.center ? number(fit.center) : undefined;
    // The fitted numbers, and the pinned ends (ticket 2060), are the
    // stage's uniforms (a field's struct, which the range pass reads).
    const pinned = [fit.lo, fit.hi, fit.center].flatMap(e =>
      e !== undefined && e !== 'auto' && e.op === 'ref' && symbols.get(e.symbol).kind === 'fit'
        ? [e.symbol]
        : []
    );
    for (const symbol of [...Object.values(fit.symbols), ...pinned]) {
      const key = this.slots.addSymbol(symbol);
      if (stage?.kind === 'field') stage.keys.add(key);
      fill?.uniforms.add(key);
      fill?.keys.add(key);
    }
    drafts.set(fit.index, {
      fit,
      argument,
      ...(lo !== undefined ? { lo } : {}),
      ...(hi !== undefined ? { hi } : {}),
      ...(center !== undefined ? { center } : {}),
    });
  }

  private fitArgument(
    cellId: string,
    fit: FitCall<Capable>,
    stage: VaryingDraft | undefined,
    fill: PixelFillDraft | undefined,
    number: (n: Node<Capable>) => WholeDraft
  ): LeafDraft {
    if (fit.argument.ann.rate.kind !== 'sample') return number(fit.argument);
    const plane = fill ? (sampleOver(this.drawingOf(cellId)!, true)?.pixel ?? []) : [];
    // It is measured nowhere when its leaves folded it away, or when both
    // ends are written and its value is the fill's shader's (ticket 2547).
    if (!stage || readsPlane(fit.argument, plane)) {
      return { kind: 'constant', value: Number.NaN };
    }
    const attribute = `fit_${fit.index}`;
    this.attribute(stage, attribute, fit.argument);
    return { kind: 'sample', attribute };
  }

  /** A number computed with the drawing, by its stage. */
  private attribute(stage: VaryingDraft, property: string, node: Node<Capable>): void {
    stage.attributes.push({ property, node });
    for (const key of this.slots.hoistUnder(node, bakedIn(stage))) stage.keys.add(key);
  }

  private fillOf(cellId: string): PixelFillDraft {
    let fill = this.out.fills.get(cellId);
    if (!fill) {
      fill = {
        properties: [],
        attributes: [],
        inputs: new Map(),
        uniforms: new Set(),
        keys: new Set(),
        reads: new Set(),
      };
      this.out.fills.set(cellId, fill);
    }
    return fill;
  }

  /** One number of a fill: its inputs become attributes of the sweep, the rest its shader's. */
  private pixelAttribute(cellId: string, property: string, node: Node<Capable>): void {
    const { program } = this.staging;
    const fill = this.fillOf(cellId);
    const over = sampleOver(this.drawingOf(cellId)!, true)!;
    const stage = this.stageOf.get(cellId);
    const realness = {
      symbols: program.symbols,
      definition: (s: SymbolId) => program.definitions.get(s),
    };
    const { inputs } = pixelCut(node, over.pixel!, realness, over.axes.length > 0);
    for (const input of inputs) {
      if (fill.inputs.has(input.hash) || stage?.kind !== 'sweep') continue;
      const attribute = `fill_in_${fill.inputs.size}`;
      fill.inputs.set(input.hash, { attribute, node: input });
      this.attribute(stage, attribute, input);
    }
    for (const key of this.slots.hoistUnder(node, new Set(inputs.map(n => n.hash)))) {
      fill.uniforms.add(key);
      fill.keys.add(key);
    }
    for (const r of readsOf(node.ann.rate)) fill.reads.add(r);
    fill.attributes.push({ property, node });
  }
}

/** Whether a property is the slot `key` itself. */
export function displayReads(drafts: DisplayDrafts, key: string): boolean {
  const reads = (d: { kind: string; key?: string }) => d.kind === 'slot' && d.key === key;
  return drafts.properties.some(({ draft }) =>
    draft.kind === 'list'
      ? draft.items.some(reads)
      : draft.kind === 'color'
        ? draft.leaves.some(reads)
        : reads(draft)
  );
}

function wholePlan(draft: WholeDraft, slots: Slots): ListMemberPlan;
function wholePlan(draft: LeafDraft, slots: Slots): ColorLeafPlan;
function wholePlan(draft: LeafDraft, slots: Slots): ColorLeafPlan {
  if (draft.kind !== 'slot') return draft;
  return {
    kind: 'slot',
    slot: slots.id(draft.key),
    ...(draft.reads.length > 0 ? { reads: [...draft.reads].sort() } : {}),
  };
}

/** `Plan.display`. `stageOf` is the stage a cell's varying properties are computed in. */
export function planDisplay(
  drafts: DisplayDrafts,
  slots: Slots,
  stageOf: (cellId: string) => StageId | undefined,
  drawings: ReadonlyMap<string, CellDrawing>
): Record<string, Record<string, DisplayValuePlan>> {
  const display: Record<string, Record<string, DisplayValuePlan>> = {};
  for (const { cellId, property, draft } of drafts.properties) {
    const plan = propertyPlan(draft, slots, stageOf(cellId));
    if (plan === undefined) continue;
    // D40 C12 (ticket 2062): planned from the drawing's default.
    const isDefault = drawings.get(cellId)?.defaulted?.[property] !== undefined;
    (display[cellId] ??= {})[property] =
      plan.kind === 'color' && isDefault ? { ...plan, default: true as const } : plan;
  }
  return display;
}

function propertyPlan(
  draft: PropertyDraft,
  slots: Slots,
  stage: StageId | undefined
): DisplayValuePlan | undefined {
  switch (draft.kind) {
    case 'constant':
    case 'slot':
      return wholePlan(draft, slots);
    case 'sample':
      return stage === undefined ? undefined : { kind: 'sample', stage };
    case 'list':
      return { kind: 'list', items: draft.items.map(d => wholePlan(d, slots)) };
    case 'color': {
      const { tree, leaves, fits, varies } = draft;
      if (varies && stage === undefined) return undefined;
      return {
        kind: 'color',
        tree: mapColorTree(tree, (_, k) => wholePlan(leaves[k], slots)),
        rate: varies ? 'sample' : leaves.some(l => l.kind === 'slot') ? 'uniform' : 'constant',
        ...(varies ? { stage: stage! } : {}),
        ...(fits.length > 0 ? { fits: [...fits] } : {}),
      };
    }
  }
}

/** `Plan.fits`: each drawing's fitted calls. */
export function planFits(drafts: DisplayDrafts, slots: Slots): Record<string, FitPlan[]> {
  const plans: Record<string, FitPlan[]> = {};
  for (const [cellId, byIndex] of drafts.fits) {
    plans[cellId] = [...byIndex.values()]
      .sort((a, b) => a.fit.index - b.fit.index)
      .map(draft => fitPlan(cellId, draft, slots));
  }
  return plans;
}

function fitPlan(
  cellId: string,
  { fit, argument, lo, hi, center }: FitDraft,
  slots: Slots
): FitPlan {
  const end = (e: WholeDraft | 'auto') => (e === 'auto' ? e : wholePlan(e, slots));
  const ofValue = fit.argument.op === 'ref' && fit.argument.symbol === drawnValueId(cellId);
  return {
    index: fit.index,
    kind: fit.kind,
    argument: wholePlan(argument, slots),
    ...(lo !== undefined ? { lo: end(lo) } : {}),
    ...(hi !== undefined ? { hi: end(hi) } : {}),
    ...(center !== undefined ? { center: wholePlan(center, slots) } : {}),
    slots: {
      ...(fit.symbols.lo ? { lo: slots.ofSymbol(fit.symbols.lo) } : {}),
      ...(fit.symbols.hi ? { hi: slots.ofSymbol(fit.symbols.hi) } : {}),
      ...(fit.symbols.m ? { m: slots.ofSymbol(fit.symbols.m) } : {}),
    },
    ...(fit.of !== undefined ? { of: fit.of } : {}),
    ...(fit.scales ? { scales: true as const } : {}),
    text: fit.text,
    call: fit.call,
    ...(ofValue ? { ofValue: true as const } : {}),
  };
}
