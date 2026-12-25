/**
 * Phase 8: drawable (docs/compiler.md §2.8, ADR D29 O6, D27 §5).
 *
 * Decides what each cell draws from its elaborated statement and its root
 * nodes' annotations, with a reader-facing reason:
 *
 *   - "real" and "complex" are the inferred `type` (§2.5), which includes
 *     constraint narrowing, so `y = x + 1i - 1i` is a real curve;
 *   - the axes a side reads are its `rate`'s sample axes (§2.6), which
 *     already see through definitions and the view's complex variable.
 *
 * The rule table, its order and its reason texts came from ticket 0035's
 * inference in the old planner, which ticket 0060 deleted. What the
 * planner drew for the docs corpus and its test inputs is recorded, and
 * `drawable-recorded.test.ts` compares against it (ticket 0053).
 *
 * Drawing by value (D33 §1, ticket 0387). The rules infer the cell's
 * **value shape** (its form, its type and the screen axes it reads) and
 * the default drawing for it. `display.type` may name any drawing the
 * shape allows (`DRAWINGS`); the drawable is then built for the drawing
 * in effect, and `CellDrawing.inferred` keeps the default beside it. A
 * real value drawn as `domain-coloring` is a `complex-field` with a
 * real-typed `expr` (codegen widens it); a complex value drawn as
 * `scalar-field` is a `scalar-field` over a synthesized `abs(e)`, its
 * modulus (D58 P9 removed `scalar-field-part`), built like
 * the implicit curve's difference below. A drawing the shape does not
 * allow is a `warning` with code `display-type-fallback` (ticket 0417)
 * naming the shape and its choices, and the cell draws its default.
 *
 The meaning is decided by type and axes alone: a real expression over
 * the plane is a `scalar-field` whether it reads the axes directly or
 * through the view's complex variable (`abs(z)`, `re(z)`; ticket 0333
 * removed 0268's interim domain-coloring rule), so a complex field's
 * `expr` is always complex-typed.
 *
 * An implicit curve's equation `left = right` is drawn from one node for
 * `left − right` (ticket 0267). It is synthesized here as a `sum` node
 * (`left + (-1 * right)`, as the parser writes a subtraction) with fresh
 * ids and no `origin.range`, and annotated by the type, rate and
 * capability phases' own per-node rules, so it carries the annotations a
 * written `left - right` would. `program.node` reaches it.
 *
 * A `points` statement (a point or a collection of points, D54 §1) is a `point`, a `point-set`, a
 * `parametric-curve` (one, or a family over a stepped parameter) or a
 * `parametric-region` (two intervals: a filled region, ticket 1356), decided
 * by its shape and its parameters alone: a
 * continuous parameter has no step, a stepped one has one. Its element
 * is two real coordinates, or one complex number in the complex plane
 * (D52 §3). The checks that need types and rates are here: a complex
 * coordinate, a real element on its own, and, as limits (`not-supported`),
 * an element read through a definition that varies over the axes and a
 * range end that is not one real value for the whole set.
 *
 * A `drawing` statement (D54 §1) is a `text`, `circle`, `polygon`, `segment`
 * or `tex` drawable, one or a collection of them, decided by its
 * constructor alone (D34 §6). Its arguments are checked here as a point's
 * are: a position is two real coordinates or one number in the complex
 * plane, and a real argument is real. An argument that reads the axes,
 * directly or through a definition, is a limit (D34 §5).
 *
 * Cells that an earlier phase excluded draw nothing, with the reason
 * "not drawn: the cell has an error". Every drawing, `none` included,
 * gets one `info` diagnostic carrying its reason.
 */

import { curveFix } from './curve-fix.js';
import type { FieldGradient } from './field-gradient.js';
import { parseRecovering } from '../parser/recover.js';
import { isEmptySource } from './parse.js';
import type { Capable } from './capability.js';
import { capabilityOf } from './capability.js';
import {
  displayCellId,
  displayOwner,
  displayValueProblem,
  displayNodeProblem,
  COMPLEX_VALUE_HINT,
  isConditionProperty,
  isWholeDrawingCondition,
  noValueMessage,
  pixelFitMessage,
  type DisplaySampling,
  type DisplayValueProblem,
} from './display.js';
import type {
  CellInput,
  CompileContext,
  Diagnostic,
  Fix,
  MistakeCode,
  DisplayPart,
  PerSampleDrawing,
  PhaseResult,
  ProblemCode,
  ProgramInput,
  SourceRange,
} from './input.js';
import { problemCode } from './input.js';
import type {
  HoleTexts,
  DrawingCall,
  ElaboratedStatement,
  FitCall,
  FlowForm,
  Node,
  NodeId,
  Family,
  Program,
  SetBinding,
} from './ir.js';
import type { DrawingKind, DrawnKind as MemberKind } from './drawings.js';
import {
  COLOR_MESSAGES,
  COLOR_REASON,
  colorLeafFunctions,
  colorLeaves,
  grayTree,
} from './color.js';
import type { ColorTree } from './color.js';
import {
  DRAWING_CONSTRUCTORS,
  DRAWING_MESSAGES,
  breakPoint,
  drawnWords,
  isDrawingKind,
} from './drawings.js';
import { FIT_MESSAGES } from './fit.js';
import { regionEdges, type Kept } from './region-edges.js';
import {
  bindingNodes,
  children,
  fitNodes,
  flowNodes,
  isFitted,
  variesOver,
  readsSymbol,
  walkNodes,
  payloadOf,
  statementRoots,
  structuralHash,
} from './ir.js';
import { FLOW_MESSAGES, scalarFieldProblem } from './flow.js';
import type { LimitId } from './limits.js';
import { giveRanges, limitProblem } from './limits.js';
import type { Rated } from './rate.js';
import { readsPlane } from './pixel-fill.js';
import { axesOf, rateOf } from './rate.js';
import type { Scalar, SymbolId, SymbolTable } from './symbols.js';
import { drawnValueId, screenSymbols, symbolId } from './symbols.js';
import type { Typed } from './type.js';
import { typeNode } from './type.js';
import { nodeText, viewFraction } from './node-text.js';
import { keptCount, steppedCount, steppedValues, type MemberFactor } from './stepped.js';
import { omitOver, sampleOver } from './display-axes.js';
import type { Realness } from './realness.js';
import {
  firstMissingIn,
  missingBranches,
  nonRealPhrase,
  nonRealSources,
  projections,
  realnessOf,
} from './realness.js';
import { CONDITIONAL_MESSAGES, describeConditional } from './conditional.js';
import { strictPath } from './select.js';
import {
  type OperationRegistry,
  createConstraint,
  pointRange,
  unboundedConstraint,
  realDomainStatus,
} from '@versiera/mathlib';

/**
 * A point's expression (D52 §3): two real coordinates, or one complex
 * number read as `(re(w), im(w))`.
 */
export type PointExpr = { x: NodeId; y: NodeId } | { complex: NodeId };

/**
 * `flow(F, p, t)`'s slots (D52 §8, ticket 1070): the field over the
 * moving `state` (one `bound` symbol per view axis), the start, and the
 * time, a parameter of the set (`timeParameter`) or a constant or
 * uniform value.
 */
export interface FlowExpr {
  /**
   * The field's components, real, in the `state` symbols: one per state
   * component, in the same order.
   */
  field: readonly NodeId[];
  state: readonly SymbolId[];
  /** The start, when the state has two components; its first two otherwise. */
  start: PointExpr;
  /** The whole start, when the state does not have two components (ticket 1347). */
  begin?: readonly NodeId[];
  /**
   * What is drawn (ticket 1347), when it is not the state itself: a point
   * in `state` and the set's parameters.
   */
  project?: readonly NodeId[];
  /** Whether the drawn point reads the time, so the *at rest* stop (V4) does not apply. */
  restless?: true;
  time: NodeId;
  /** When the time is one of the set's parameters: that parameter. */
  timeParameter?: SymbolId;
}

/** A set's parameter, as written (D53 §3). */
export interface SetParameter {
  /** Its `bound` symbol. */
  symbol: SymbolId;
  /** No step: sampled over the closed interval. With one: a fixed grid. */
  continuous: boolean;
  start: NodeId;
  end: NodeId;
  step?: NodeId;
  /** An open end of an interval clause (ticket 1338): not sampled exactly. */
  openStart?: true;
  openEnd?: true;
  /** A written-out collection's members, read in turn (ticket 1346). */
  values?: readonly NodeId[];
  /** Stepped with the parameter before it (ticket 1347, `SetBinding.paired`). */
  paired?: true;
  /** The clause written, for a stand-in (ticket 1378, `SetBinding.written`). */
  written?: string;
  /** The clause written, for one that steps a collection's positions (ticket 2233). */
  over?: string;
  /** The name a paired group stands for (ticket 2231, `SetBinding.tuple`). */
  tuple?: string;
}

/** One side of a condition as a curve of its region's boundary (ticket 2787): `cpu-contour`'s fields. */
export interface RegionEdgeExpr {
  /** A number that is 0 on the curve, or a condition that changes there. */
  expr: NodeId;
  /** Where the curve is not the boundary. */
  omit?: NodeId;
  jumps: boolean;
}

/** What a cell draws (compiler.md §2.8). */
export type Drawable =
  | { kind: 'none'; reason: string }
  | {
      kind: 'explicit-curve';
      /** The axis the curve is sampled over. */
      independent: SymbolId;
      /** The axis the curve's value is plotted along. */
      dependent: SymbolId;
      /**
       * The screen direction of `independent`: 1 for `x = g(y)`, and for
       * `y = f(x)` in a cell with `display.axes: ["y", "x"]` (D33 §3 case 4).
       */
      independentAxis: 0 | 1;
      /** The function of `independent` to evaluate. */
      expr: NodeId;
      /** A family's member symbols (ticket 1346): one curve per value. */
      members?: readonly SymbolId[];
      reason: string;
    }
  | {
      kind: 'implicit-curve';
      /**
       * The synthesized `left − right` node (compiler.md §2.8): a `sum`
       * with no `origin.range`, annotated like a written difference. The
       * curve is its zero set.
       */
      expr: NodeId;
      /** The two sides as written. */
      left: NodeId;
      right: NodeId;
      /**
       * Set when `expr` is the base `g` of `g^n = 0` or `abs(g) = 0` (D58
       * P10.6, `touchingZeroBase`), not the difference; the reason says so.
       */
      fromBase?: true;
      /** The axes the equation reads, in the cell's screen order. */
      axes: readonly SymbolId[];
      /** A family's member symbols (ticket 1346): one curve per value. */
      members?: readonly SymbolId[];
      reason: string;
    }
  /**
   * `expr` is complex-typed when inferred; drawn by choice (D33 §1) it
   * may be real, which the domain coloring reads as `expr + 0i`.
   */
  | { kind: 'complex-field'; expr: NodeId; reason: string }
  | {
      kind: 'scalar-field';
      expr: NodeId;
      reason: string;
      /**
       * A complex value drawn as a scalar field (D33 §1, D58 P9): `expr`
       * is the synthesized `abs(of)`.
       */
      reduces?: { of: NodeId; part: DisplayPart };
    }
  /**
   * A shader cell (D31 §5): fixed by the cell kind, not inferred. Its
   * references are the statement's `refs`.
   */
  | { kind: 'shader'; reason: string }
  /** `(a, b)`: one point (D54 §1). Its coordinates are constant or uniform. */
  | { kind: 'point'; element: PointExpr; reason: string }
  /**
   * `{ p1, p2, … }` (`elements` as listed, no parameters), or a set whose
   * parameters are all stepped (one element, one point per value of the
   * product, the last parameter varying fastest).
   */
  | {
      kind: 'point-set';
      elements: readonly PointExpr[];
      parameters: readonly SetParameter[];
      reason: string;
    }
  /**
   * A set with one continuous parameter, `along`: one curve, or with a
   * stepped parameter too, one curve per value of it (a family).
   */
  | {
      kind: 'parametric-curve';
      element: PointExpr;
      parameters: readonly SetParameter[];
      along: SymbolId;
      reason: string;
    }
  /**
   * A set with two continuous parameters (D54 §1, ticket 1356): a filled
   * region, the image of the parameter rectangle `along[0]` × `along[1]`.
   */
  | {
      kind: 'parametric-region';
      element: PointExpr;
      parameters: readonly SetParameter[];
      along: readonly [SymbolId, SymbolId];
      reason: string;
    }
  /**
   * A condition that reads the axes (D43 R7, D54 §1, ticket 1005): the
   * region where it holds, computed per pixel. `expr` is the condition.
   * `edges`, only where the cell asks (`CellInput.boundaryLines`): its
   * boundary as curves, one per side of the condition.
   */
  | {
      kind: 'condition-region';
      expr: NodeId;
      edges?: readonly RegionEdgeExpr[];
      reason: string;
    }
  /**
   * `flow(F, p, t)` (D52 §8, ticket 1070): the solution of `F` from `p`,
   * integrated on the CPU (ticket 1071). `output` says what it draws:
   * `point`, the state at one time (no parameters); `points`, the state
   * at each value of the stepped parameters (beads, or one point per
   * start); `curves`, the trajectory in the continuous time `along`, one
   * per value of the stepped parameters (a family).
   */
  | {
      kind: 'trajectory';
      flow: FlowExpr;
      parameters: readonly SetParameter[];
      output: 'point' | 'points' | 'curves';
      /** With `curves`: the time parameter. */
      along?: SymbolId;
      reason: string;
    }
  /**
   * A drawing (D54 §1): one (`drawings` has one entry, no parameters),
   * a finite set of them (`drawings` as listed) or a set-builder (one
   * entry, evaluated once per value of the stepped `parameters`, the
   * last fastest). `kind` is the constructor.
   */
  | {
      kind: DrawingKind;
      drawings: readonly DrawingExpr[];
      parameters: readonly SetParameter[];
      /**
       * A listed collection of drawings of several kinds (D54 §1, ticket
       * 1374): the kinds in the order each first appears, `kind` the
       * first a constructor makes; each of `drawings` names its own.
       * Absent for one kind.
       */
      kinds?: readonly PartKind[];
      reason: string;
    };

/**
 * A kind of a collection's drawings: a constructor's, or the drawing of
 * its points, curves or regions (D68 L6, ticket 2785).
 */
export type PartKind = DrawingKind | 'point-set' | 'parametric-curve' | 'parametric-region';

/**
 * One drawing's arguments (D34 §2), by slot, in argument order. The
 * renderers read them flattened in this order: each position as two
 * numbers (x, y; a complex one as re, im), then each real.
 */
export interface DrawingExpr {
  /**
   * Its constructor, in a collection of drawings of several kinds (D54
   * §1, ticket 1374); absent when every member is the drawable's `kind`.
   */
  kind?: PartKind;
  /** Curves or regions (ticket 2785): `positions[0]` is their element over these. */
  parameters?: readonly SetParameter[];
  /** How many members of the collection it draws, when more than one. */
  members?: number;
  /**
   * `text` and `tex`: the content, as written; with placeholders, each
   * written `${…}` (ticket 0469).
   */
  content?: string;
  /**
   * `text` and `tex` with `${…}` placeholders (D34 §4, ticket 0469): the
   * literal text around them, one more than `holes`.
   */
  parts?: readonly string[];
  /**
   * The placeholders' expressions, each one number (real or complex),
   * flattened after the positions and reals as two numbers (re, im).
   */
  holes?: readonly NodeId[];
  /** Per placeholder, the texts its number is an index into, or null (ticket 2539). */
  texts?: HoleTexts;
  /**
   * `text`, `tex`: the anchor; `circle`: the center; `segment`: its start, its end;
   * `polygon`: its vertices, or with `vertices` the one element whose
   * points they are.
   */
  positions: readonly PointExpr[];
  /** `circle`: the radius. */
  reals: readonly NodeId[];
  /**
   * `polygon` with set-builders among its vertices: every set-builder's
   * stepped parameters, the sets in the order written. Each set's
   * vertices are its element at each value of its own parameters, in
   * D53 §4's order (`sets` says which are whose).
   */
  vertices?: readonly SetParameter[];
  /**
   * With `vertices`, one entry per set-builder in order (tickets 0973,
   * 1015): `positions[at]` is its element, and `parameters` of
   * `vertices`, following the previous set's, are its own. The other
   * positions are single vertices before, between and after the sets.
   */
  sets?: readonly VertexSet[];
  /** `polygon`: its last vertices may be past the end of a shorter list (`NaN`). */
  padded?: true;
}

/** A set-builder among a polygon's vertices (tickets 0973, 1015). */
export interface VertexSet {
  /** Its element's index in `positions`. */
  at: number;
  /** How many of the polygon's `vertices` parameters are its own. */
  parameters: number;
}

export type DrawableKind = Drawable['kind'];

/** A meaning that draws something. */
export type DrawnKind = Exclude<DrawableKind, 'none'>;

export interface CellDrawing {
  cellId: string;
  drawable: Drawable;
  /**
   * The cell's display properties that vary over its drawing (tickets
   * 0065, 0400), as the drawable phase accepted them: along an explicit
   * curve, at an implicit curve's vertices, per pixel of a field. Absent
   * when none do. `stage` makes each an attribute of the drawing's stage.
   */
  perSample?: readonly string[];
  /**
   * Those of `perSample` that vary across one drawing (ticket 2547): they
   * read the plane, and the fill's shader computes them per pixel.
   */
  perPixel?: readonly string[];
  /**
   * The drawing in effect (D33 §1): the cell's `displayType` if its value
   * shape allows it, else the shape's default. Null when nothing is drawn.
   */
  displayType: string | null;
  /**
   * Every `display.type` the cell's value shape allows (`DRAWINGS`), the
   * default first when there is one. Absent for a cell with no shape (a
   * definition, a constant, an error).
   */
  choices?: readonly string[];
  /**
   * The inferred default drawable, when `display.type` chose another
   * drawing (D33 §1, §4); `drawable` is then the drawing in effect.
   */
  inferred?: Drawable;
  /**
   * The value's type (D54 §1), the key of its row in `DRAWINGS`; absent
   * for a cell with nothing to draw.
   */
  type?: DrawnType;
  /**
   * The value's type in the language's words (D54 §2): "a set of 9
   * points", "a curve", "a real field". `describe` reports it.
   */
  typeText?: string;
  /** Which kind of collection the value is, where the cell draws one (ticket 2831). */
  collection?: 'list' | 'set';
  /** What is drawn is of several kinds, `type` being the first of them. */
  mixed?: true;
  /**
   * The names a display expression may read to vary over the drawing, as
   * the person writes them: a curve's own variable, both of a field's, a
   * set's parameters. Absent when it is drawn all alike.
   */
  variables?: readonly string[];
  /**
   * The cell's screen symbols, horizontal first (D33 §2): its
   * `display.axes`, or the view's axes. The drawable rules read these in
   * place of `view.axes`.
   */
  screen: readonly SymbolId[];
  /**
   * The display properties that are the drawing's defaults, not written
   * (D40 C12, ticket 2062: `CellInput.defaulted`), with their text. `stage`
   * marks their plans `default` and leaves this out of `Plan.cells`.
   */
  defaulted?: Readonly<Record<string, string>>;
}

export interface DrawnProgram extends Program<Capable> {
  /** One entry per input cell, in input order, excluded cells included. */
  drawings: ReadonlyMap<string, CellDrawing>;
  /** By cell, each scalar field's gradient, when asked for (`field-gradient.ts`). */
  gradients?: ReadonlyMap<string, FieldGradient>;
}

/**
 * What a cell's value is, as far as drawing goes (D54 §1): the key of
 * the one table from type to drawing (`DRAWINGS`). It is decided by the
 * value's type and by which of the screen axes it reads, never by how the
 * value was written. A collection is keyed by its members (D54 §1: the
 * table recurses): a set of circles is `circle`, a set of curves `curve`.
 */
export type DrawnType =
  /** A real number that reads one of the screen axes: its graph. */
  | 'graph'
  /** A real number that reads both screen axes. */
  | 'real-field'
  /** A complex number that reads the screen axes. */
  | 'complex-field'
  /** An equation that reads the screen axes: its curve. */
  | 'equation'
  /** A shader cell (D31): fixed by the cell, not inferred. */
  | 'shader'
  /** A point: a 2-tuple of reals, or a complex number (D52 §3). */
  | 'point'
  /** A finite collection of points. */
  | 'points'
  /** A collection of points over one interval: a curve, or a family of them. */
  | 'curve'
  /**
   * A filled region: a condition that reads the axes (ticket 1005), or a
   * collection of points over two intervals (ticket 1356).
   */
  | 'region'
  /** A drawing, or a collection of drawings of one kind. */
  | DrawingKind;

/** What a value type may be drawn as (D54 §2). */
export interface TypeDrawings {
  /** What the type is, for people and the docs: "a real number that reads one axis". */
  label: string;
  /** The drawing when the cell sets no `display.type`; null draws nothing. */
  default: string | null;
  /** Every allowed `display.type`, the default first. */
  types: readonly string[];
}

/**
 * The public names of the drawings (D54 §2): what `display.type` takes
 * and what `describe` reports. Nothing else reaches a definition.
 */
export const DRAWING_NAMES: readonly string[] = [
  'point',
  'points',
  'line',
  'scalar-field',
  'complex-field',
  'shader',
  'text',
  'circle',
  'polygon',
  'region',
  'tex',
];

/**
 * D54 §1–§2: from a value's type to its drawings. The one table: plot
 * maps each drawing in effect to a renderer, and the docs list it.
 */
export const DRAWINGS: Readonly<Record<DrawnType, TypeDrawings>> = {
  graph: {
    label: 'a real number that reads one axis',
    default: 'line',
    types: ['line', 'scalar-field', 'complex-field'],
  },
  'real-field': {
    label: 'a real number that reads both axes',
    default: 'scalar-field',
    types: ['scalar-field', 'complex-field'],
  },
  'complex-field': {
    label: 'a complex number that reads the axes',
    default: 'complex-field',
    types: ['complex-field', 'scalar-field'],
  },
  equation: { label: 'an equation that reads the axes', default: 'line', types: ['line'] },
  shader: { label: 'a shader cell', default: 'shader', types: ['shader'] },
  point: { label: 'a point', default: 'point', types: ['point'] },
  points: {
    label: 'a finite list or set of points',
    default: 'points',
    types: ['points'],
  },
  curve: { label: 'a list or set of points over one interval', default: 'line', types: ['line'] },
  // Where the condition holds (ticket 1005), or the image of the
  // parameter rectangle (ticket 1356), filled.
  region: {
    label: 'a condition that reads the axes, or a list or set of points over two intervals',
    default: 'region',
    types: ['region'],
  },
  // D54 §1: a drawing draws itself, and a collection of them each one.
  text: { label: 'text', default: 'text', types: ['text'] },
  // D68 L1 (ticket 2782): `line` and `segment` (D58 P4) are drawn as a `line`.
  line: { label: 'points joined by `line`', default: 'line', types: ['line'] },
  circle: { label: 'a circle', default: 'circle', types: ['circle'] },
  polygon: { label: 'a polygon', default: 'polygon', types: ['polygon'] },
  segment: { label: 'a segment', default: 'line', types: ['line'] },
  tex: { label: 'a TeX formula', default: 'tex', types: ['tex'] },
};

/** The library function that reduces a complex value to each `display.part` (D33 §1). */
export const PART_FUNCTIONS: Readonly<Record<DisplayPart, string>> = {
  modulus: 'abs',
  re: 're',
  im: 'im',
  arg: 'arg',
};

/** Drawings that need a real value at every point of the plane. */
const FIELD_TYPES: ReadonlySet<string> = new Set(['scalar-field', 'complex-field']);

/** Every drawing any shape allows. */
/**
 * Whether `stmt` is a set: a collection with no order (D53 §1). Lifting
 * decides for what it maps over, as `describedType` says it.
 */
function isUnordered(stmt: ElaboratedStatement<Capable> | undefined): boolean {
  if (stmt?.form !== 'points') return false;
  return !(stmt.lifted?.ordered ?? stmt.ordered === true);
}

const ALL_TYPES: ReadonlySet<string> = new Set(Object.values(DRAWINGS).flatMap(d => d.types));

/** "drawn as …", for reasons. */
const DRAWN_AS: Readonly<Record<string, string>> = {
  line: 'a line',
  'scalar-field': 'a scalar field',
  'complex-field': 'a complex field',
  point: 'a point',
  points: 'points',
  shader: 'a shader',
};

const PART_PHRASE: Readonly<Record<DisplayPart, string>> = {
  modulus: 'of its modulus',
  re: 'of its real part',
  im: 'of its imaginary part',
  arg: 'of its argument',
};

const TYPE_NOUN: Readonly<Record<DrawnType, string>> = {
  graph: 'a real value',
  'real-field': 'a value over the plane',
  'complex-field': 'a complex value',
  equation: 'a curve',
  shader: 'a shader cell',
  point: 'a point',
  points: 'a set of points',
  curve: 'a curve',
  region: 'a region',
  text: 'text',
  line: 'a line',
  circle: 'a circle',
  polygon: 'a polygon',
  segment: 'a segment',
  tex: 'a TeX formula',
};

/** Why a shader cell draws what it draws (D31 §5). */
export const SHADER_REASON = 'the cell is a shader cell';

/** The reason for a cell an earlier phase excluded. */
export const EXCLUDED_REASON = 'not drawn: the cell has an error';

/**
 * The reason for an equation with nothing after `=` (`y = `), which is a
 * warning, not an error (ticket 0545; owner, 2026-12-12: "I think `y =`
 * should probably draw nothing").
 */
export const EMPTY_SIDE_REASON = 'not drawn: nothing after `=` yet';

/**
 * The reason for an empty cell, whose text is empty or only whitespace
 * (ticket 1396): a cell with no value yet. It is not an error and is not
 * reported: the drawing's reason is not an `info` either.
 */
export const EMPTY_CELL_REASON = 'empty cell';

function isEmptySide(source: string | undefined): boolean {
  if (source === undefined) return false;
  try {
    return parseRecovering(source).ast === null;
  } catch {
    return false;
  }
}

type Problem = Pick<Diagnostic, 'severity' | 'phase' | 'message' | 'range' | 'fixes'> & ProblemCode;

interface Inferred {
  drawable: Drawable;
  /** A problem with the default drawing; dropped when `display.type` chooses another. */
  problem?: Problem;
  /** The value's type (D54 §1); absent when the cell has none to draw. */
  type?: DrawnType;
  /** What the value is, for the reason of a chosen drawing: "a real expression in x". */
  about?: string;
  /** The cell's value, for an expression; a relation's sides. */
  value?: Node<Capable>;
  sides?: [Node<Capable>, Node<Capable>];
}

/** The view, by name, for reason texts. */
interface View {
  symbols: SymbolTable;
  /**
   * Screen symbols, horizontal first: the view's axes, or in a cell with
   * `display.axes` that cell's (D33 §2).
   */
  axes: readonly SymbolId[];
  /** The view's own axes, whatever the cell maps. */
  viewAxes: readonly SymbolId[];
  /** The synthesized complex variable's name, or null. */
  complexName: string | null;
  /** Whether the plane is the complex plane (`view.complex` is not null; D52 §3). */
  complexPlane: boolean;
  /** Any node of the program by id, for reasons that quote arguments. */
  node: (id: NodeId) => Node<Capable>;
  /** Synthesizes the node for `left − right`. */
  difference: (left: Node<Capable>, right: Node<Capable>, cellId: string) => Node<Capable>;
  /** Top-level definitions' bodies, for the alias reason (ticket 0389) and realness. */
  definitions: ReadonlyMap<SymbolId, Node<Capable>>;
  /** The registry, for the real domains a `partial` drawing's info names (D30 §7). */
  registry: OperationRegistry;
  /** Each cell's text, by id, for messages that quote a definition (D33 §3). */
  sources: ReadonlyMap<string, string>;
  /** The cell is computed in ℝ (`"numbers": "real"`; ADR D30 §5, ticket 0212). */
  real?: boolean;
}

/** The reason text's suffix for a drawing `display.type` chose (D33 §4). */
function chosenBy(type: string, part: DisplayPart | null): string {
  const of = part ? ` ${PART_PHRASE[part]}` : '';
  return `drawn as ${DRAWN_AS[type] ?? type}${of} (display.type)`;
}

export function inferDrawables(
  program: Program<Capable>,
  input: ProgramInput,
  ctx: CompileContext
): PhaseResult<DrawnProgram> {
  const synth = new Synthesizer(program, ctx);
  const base = viewOf(program.symbols);
  const view: View = {
    ...base,
    viewAxes: base.axes,
    complexPlane: input.complex !== null,
    node: program.node,
    difference: synth.difference,
    definitions: program.definitions,
    registry: ctx.registry,
    sources: new Map(input.cells.map(c => [c.id, c.source])),
  };
  const diagnostics: Diagnostic[] = [];
  // What the notes of the cells so far found nothing below (ticket 2742).
  const firstMissing = firstMissingIn<Capable>();
  const loopless = new Set<NodeId>();
  const drawings = new Map<string, CellDrawing>();

  for (const cell of input.cells) {
    const cellId = cell.id;
    const stmt = program.cells.get(cellId);
    // D31 §2, S5: a shader reads values that are the same for every pixel.
    const perSample = stmt?.form === 'shader' ? perSampleReads(stmt, view.symbols, cellId) : [];
    diagnostics.push(...perSample);
    // D33 §2: a mapped cell's rules run on its own screen symbols.
    const screen = stmt && cell.axes ? screenSymbols(cell, input.axes) : view.axes;
    const real = cell.numbers === 'real';
    const cellView: View =
      screen === view.axes && !real ? view : { ...view, axes: screen, ...(real ? { real } : {}) };
    const unmapped = stmt && screen !== view.axes ? unmappedReads(stmt, cell, cellView) : null;
    // An empty cell (ticket 1396): nothing to draw and nothing to say.
    const empty = !stmt && cell.kind !== 'shader' && isEmptySource(cell.source);
    const inferred: Inferred =
      stmt?.form === 'shader' && perSample.length === 0 && input.options?.shaders === false
        ? shadersOff()
        : unmapped
          ? unmapped
          : stmt && perSample.length === 0
            ? computedInReal(
                mapped(inferStatement(stmt, cellView, cellId), cellView),
                stmt,
                cellView
              )
            : {
                drawable: {
                  kind: 'none',
                  reason: empty
                    ? EMPTY_CELL_REASON
                    : !stmt && isEmptySide(cell.source)
                      ? EMPTY_SIDE_REASON
                      : EXCLUDED_REASON,
                } as Drawable,
              };
    const chosen = choose(inferred, cell, cellView, synth, cellId, isUnordered(stmt));
    diagnostics.push(...chosen.diagnostics);
    const { drawable } = chosen;
    if (inferred.problem && drawable === inferred.drawable) {
      diagnostics.push({ ...inferred.problem, cellId });
    }
    // D45 B9 (ticket 1061): a drawing that may have no value says where.
    const gaps = drawable.kind === 'none' || !stmt ? '' : noValueNote(stmt, view, firstMissing);
    if (gaps) {
      diagnostics.push({
        severity: 'info',
        phase: 'type',
        message: gaps,
        cellId,
        code: 'partly-drawn',
      });
    }
    // Say that a sum or product runs as a loop (ticket 1010), and that the
    // value is piecewise (D45 B9).
    const notes =
      drawable.kind === 'none' || !stmt
        ? []
        : [conditionalNote(stmt, view), loopNote(stmt, view, loopless)];
    const loops = notes.filter(n => n !== '').join('; ');
    const said = loops
      ? ({ ...drawable, reason: `${drawable.reason}; ${loops}` } as Drawable)
      : drawable;
    const shown =
      said.kind === 'condition-region' && cell.boundaryLines
        ? { ...said, edges: synth.edges(program.node(said.expr), cellId) }
        : said;
    if (!empty)
      diagnostics.push({ severity: 'info', phase: 'plan', message: shown.reason, cellId });
    const drawn: CellDrawing = {
      cellId,
      drawable: shown,
      displayType: chosen.displayType,
      ...(inferred.type
        ? {
            choices: DRAWINGS[inferred.type].types,
            type: inferred.type,
            ...describedType(inferred.type, inferred.drawable, stmt, view),
          }
        : {}),
      ...(drawable !== inferred.drawable ? { inferred: inferred.drawable } : {}),
      screen,
      ...(cell.defaulted && cell.defaulted.length > 0
        ? {
            defaulted: Object.fromEntries(
              cell.defaulted.map(p => [p, cell.display?.[p] ?? ''] as const)
            ),
          }
        : {}),
    };
    const variables = variablesOf(drawn, view);
    drawings.set(cellId, variables.length > 0 ? { ...drawn, variables } : drawn);
  }

  // Display expressions (ticket 0063) draw nothing and are not drawings;
  // each must be a real value the same for every sample. `stage` gives
  // the ones that pass a slot or a constant.
  //
  // Tickets 0065, 0400: a property the viewer declares per-sample on
  // this cell's drawing (`perSample`) may instead vary over it: along an
  // explicit curve, over an implicit curve's or a field's plane.
  const inputs = new Map(input.cells.map(c => [c.id, c]));
  // D40 C5 (ticket 1313): `value` reads the number the owner draws. On a
  // drawing that draws none (rule 3) it is an error at the property, and
  // the expression is left out.
  const cells = new Map(program.cells);
  for (const [id, stmt] of program.cells) {
    const owner = displayOwner(id);
    if (owner === null) continue;
    const read = drawnRead(stmt, owner.cellId);
    if (read === undefined) continue;
    const kind = drawings.get(owner.cellId)?.drawable.kind;
    if (kind !== undefined && HAS_VALUE.has(kind)) continue;
    cells.delete(id);
    const range = read.origin.range;
    diagnostics.push({
      severity: 'error',
      phase: 'resolve',
      message: noValueMessage(
        (kind && NO_VALUE_PHRASE[kind]) ?? 'this cell',
        (drawings.get(owner.cellId)?.screen ?? view.axes).map(a => view.symbols.get(a).name)
      ),
      code: 'wrong-argument',
      cellId: id,
      ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
    });
  }
  for (const [id, own] of cells) {
    const owner = displayOwner(id);
    if (owner === null) continue;
    const drawing = drawings.get(owner.cellId);
    // D40 C1 (ticket 1311): what the expression is (a number or a color)
    // against what the viewer says the property takes.
    const written = inputs.get(owner.cellId)?.display?.[owner.property];
    const takesColor = inputs.get(owner.cellId)?.colors?.includes(owner.property) === true;
    // A real number where a color is required is a gray (ticket 2476).
    let stmt = own;
    if (takesColor && stmt.form === 'expression' && stmt.body.ann.type === 'real') {
      const range = statementRange(stmt);
      stmt = {
        form: 'color',
        tree: grayTree(stmt.body),
        ...(range ? { range } : {}),
        ...(stmt.fits ? { fits: stmt.fits } : {}),
      };
      cells.set(id, stmt);
    }
    const kindProblem = colorKindProblem(stmt, owner.property, takesColor, written);
    if (kindProblem !== null) {
      const range = statementRange(stmt);
      diagnostics.push({
        severity: 'error',
        phase: 'type',
        message: kindProblem,
        code: 'display-value',
        cellId: id,
        ...(range ? { range } : {}),
      });
      cells.delete(id);
      continue;
    }
    // D58 P9 (ticket 2272): a property that takes a list of numbers.
    const takesList = inputs.get(owner.cellId)?.lists?.[owner.property] === true;
    if (stmt.form === 'numbers' || takesList) {
      diagnostics.push(
        ...listDiagnostics(id, stmt, owner.property, takesList, written, view, cells)
      );
      continue;
    }
    // D40 C11 (ticket 1982): where a fitted call may be.
    const fitProblem = fitDiagnostic(id, stmt, owner.property, drawing);
    if (fitProblem !== null) {
      diagnostics.push(fitProblem);
      cells.delete(id);
      continue;
    }
    // Refused, it is dropped, so what `stage` is given it can plan.
    if (stmt.form === 'color') {
      const checked = colorDiagnostics(id, stmt, owner, drawing, drawings, view, inputs);
      diagnostics.push(...checked.diagnostics);
      if (checked.refused) cells.delete(id);
      continue;
    }
    if (isConditionProperty(owner.property)) {
      const problems = conditionDiagnostics(id, stmt, owner, drawing, view, written);
      diagnostics.push(...problems);
      if (problems.length > 0) cells.delete(id);
      continue;
    }
    // Rule 5 of `value` (D40 C5): on a complex field it is complex.
    const complexValue = drawnRead(stmt, owner.cellId)?.ann.type === 'complex';
    const sampling = {
      ...displaySampling(drawing, owner.property, inputs.get(owner.cellId)),
      ...(complexValue ? { hint: COMPLEX_VALUE_HINT } : {}),
    };
    const realness = {
      symbols: view.symbols,
      definition: (s: SymbolId) => view.definitions.get(s),
    };
    const problem = displayValueProblem(stmt, owner.property, realness, sampling);
    if (problem === null) {
      if (drawing && sampling.over !== undefined && isSampleRate(stmt)) {
        drawings.set(
          owner.cellId,
          withVarying(
            drawing,
            owner.property,
            stmt.form === 'expression' ? [stmt.body] : [],
            sampling
          )
        );
        // D38 §6: a per-sample value that is not real everywhere says
        // where, and what the drawing does there. The owner's, at the
        // property: the anonymous cell's own notes are dropped.
        const source = inputs.get(owner.cellId)?.display?.[owner.property];
        const info = partialDisplayInfo(
          stmt,
          owner.cellId,
          owner.property,
          sampling.over.drawing,
          view,
          source
        );
        if (info !== null) {
          const range = statementRange(stmt);
          diagnostics.push({
            severity: 'info',
            phase: 'type',
            message: info,
            code: 'partly-drawn',
            cellId: owner.cellId,
            path: ['cells', owner.cellId, 'display', owner.property],
            ...(range ? { range } : {}),
          });
        }
      }
      continue;
    }
    const range = statementRange(stmt);
    // Ticket 0417: a per-sample value on a drawing that cannot vary it
    // is a warning (the drawing inherits the value); the rest are errors,
    // a limit (ticket 2268) among them.
    diagnostics.push({
      severity: problem.code === 'display-not-per-sample' ? 'warning' : 'error',
      phase: problem.code === 'not-supported' ? 'type' : 'resolve',
      ...problem,
      cellId: id,
      ...(range ? { range } : {}),
    });
    cells.delete(id);
  }

  const node = (id: NodeId): Node<Capable> => synth.nodes.get(id) ?? program.node(id);
  return { value: { ...program, cells, node, drawings }, diagnostics };
}

/**
 * A display list's diagnostics (D58 P9, ticket 2272). A property that
 * takes no list reports one written; one that takes a list reads one
 * number as a list of one (the statement is replaced), and each member
 * must be a real number the same over the drawing, as a number
 * property's. A list may be of any length (ticket 2372). A statement with a problem is dropped, so nothing plans it.
 */
function listDiagnostics(
  id: string,
  stmt: ElaboratedStatement<Capable>,
  property: string,
  takesList: boolean,
  source: string | undefined,
  view: View,
  cells: Map<string, ElaboratedStatement<Capable>>
): Diagnostic[] {
  const written = (source ?? '').trim();
  const range = statementRange(stmt);
  const at = { cellId: id, ...(range ? { range } : {}) };
  const error = (message: string): Diagnostic[] => {
    cells.delete(id);
    return [{ severity: 'error', phase: 'type', message, code: 'display-value', ...at }];
  };
  if (!takesList) {
    return error(`\`${property}\` takes one number, and \`${written}\` is a list`);
  }
  let elements: readonly Node<Capable>[];
  if (stmt.form === 'numbers') elements = stmt.elements;
  else if (stmt.form === 'expression' && stmt.body.ann.type !== 'boolean') {
    elements = [stmt.body];
  } else {
    return error(
      `\`${property}\` takes a list of numbers, such as \`[0]\` or \`[1, a]\`, and \`${written}\` is ${
        stmt.form === 'expression'
          ? 'true or false'
          : stmt.form === 'color'
            ? 'a color'
            : 'not a list of numbers'
      }`
    );
  }
  const realness = { symbols: view.symbols, definition: (s: SymbolId) => view.definitions.get(s) };
  for (const element of elements) {
    const problem = displayNodeProblem(element, property, realness, {});
    if (problem !== null) {
      const own = element.origin.range;
      cells.delete(id);
      return [
        {
          severity: 'error',
          phase: 'resolve',
          ...problem,
          message: problem.message.replace(
            `\`${property}\` takes a real number`,
            `each member of \`${property}\` is a real number`
          ),
          cellId: id,
          ...(own && !element.origin.inlinedFrom
            ? { range: [own[0], own[1]] as SourceRange }
            : range
              ? { range }
              : {}),
        },
      ];
    }
  }
  if (stmt.form !== 'numbers') {
    cells.set(id, { form: 'numbers', elements, ...(range ? { range } : {}) });
  }
  return [];
}

/**
 * Message 8 or 9 of ticket 1311 (D40 C1): a color property whose
 * expression is a number or a condition, or a number or condition
 * property whose expression is a color. Null when they agree.
 */
function colorKindProblem(
  stmt: ElaboratedStatement<Capable>,
  property: string,
  takesColor: boolean,
  source: string | undefined
): string | null {
  const written = (source ?? '').trim();
  if (stmt.form === 'color') {
    if (takesColor) return null;
    return isConditionProperty(property)
      ? COLOR_MESSAGES.colorInCondition(property, written)
      : COLOR_MESSAGES.colorInNumberProperty(property, written);
  }
  if (!takesColor || stmt.form !== 'expression') return null;
  return COLOR_MESSAGES.notColorProperty(property, written, stmt.body.ann.type === 'boolean');
}

/**
 * A color property's diagnostics (D40 C1, C6, C7; ticket 1311): each
 * real leaf is checked as a number property is (`displayNodeProblem`),
 * with the color function it is an argument of. A leaf that varies on
 * a drawing that takes one color is `display-not-per-sample`'s warning;
 * one that varies where the drawing may vary it makes the property per
 * sample, and a `partial` one there gets the one `info` D38 §6 gives.
 * Records the property in the drawing's `perSample`. `refused` when a
 * leaf or a fitted argument has a problem.
 */
function colorDiagnostics(
  id: string,
  stmt: Extract<ElaboratedStatement<Capable>, { form: 'color' }>,
  owner: { cellId: string; property: string },
  drawing: CellDrawing | undefined,
  drawings: Map<string, CellDrawing>,
  view: View,
  inputs: ReadonlyMap<string, CellInput>
): { diagnostics: Diagnostic[]; refused: boolean } {
  const source = inputs.get(owner.cellId)?.display?.[owner.property];
  const sampling = displaySampling(drawing, owner.property, inputs.get(owner.cellId));
  const realness = { symbols: view.symbols, definition: (s: SymbolId) => view.definitions.get(s) };
  const leaves = colorLeaves(stmt.tree);
  const fns = colorLeafFunctions(stmt.tree);
  const range = statementRange(stmt);
  const out: Diagnostic[] = [];
  const said = new Set<string>();
  // A fitted call's argument is a display root of its own (D40 C11): the
  // error a leaf gets, as an argument of `normalize` or `centered`.
  const plane = sampling.over?.pixel ?? [];
  for (const fit of stmt.fits ?? []) {
    const problem: DisplayValueProblem | null =
      isFitted(fit) && readsPlane(fit.argument, plane)
        ? {
            message: pixelFitMessage(fit.call, fit.text, sampling.over?.drawing ?? ''),
            code: 'not-supported',
            limit: 'style-across-drawing',
          }
        : displayNodeProblem(fit.argument, owner.property, realness, sampling, {
            fn: fit.call.startsWith('@') ? fit.call.slice(0, fit.call.indexOf('(')) : fit.kind,
            text: fit.text,
          });
    if (problem === null || said.has(problem.message)) continue;
    said.add(problem.message);
    const at = fit.range ?? range;
    out.push({
      severity: severityOf(problem),
      phase: 'resolve',
      ...problem,
      cellId: id,
      ...(at ? { range: [at[0], at[1]] as SourceRange } : {}),
    });
  }
  if (out.some(d => d.severity === 'error')) return { diagnostics: out, refused: true };
  leaves.forEach((leaf, k) => {
    const text = writtenText(leaf, owner.cellId, owner.property, source, view);
    const problem = displayNodeProblem(leaf, owner.property, realness, sampling, {
      fn: fns[k],
      text,
    });
    if (problem === null || said.has(problem.message)) return;
    said.add(problem.message);
    const at = leaf.origin.range;
    out.push({
      severity: severityOf(problem),
      phase: 'resolve',
      ...problem,
      cellId: id,
      ...(at && !leaf.origin.inlinedFrom
        ? { range: [at[0], at[1]] as SourceRange }
        : range
          ? { range }
          : {}),
    });
  });
  if (out.length > 0) return { diagnostics: out, refused: true };
  // D40 C11 "A constant argument": fitted over the drawing, it cannot vary.
  for (const fit of stmt.fits ?? []) {
    if (!isFitted(fit) || fit.of !== undefined || fit.argument.ann.rate.kind === 'sample') continue;
    const at = fit.range ?? range;
    out.push({
      severity: 'warning',
      phase: 'type',
      message: FIT_MESSAGES.constant(fit.call, fit.text),
      code: 'measured-range',
      cellId: id,
      ...(at ? { range: [at[0], at[1]] as SourceRange } : {}),
    });
  }
  const perSample = variesOver(stmt);
  if (!drawing || sampling.over === undefined || !perSample) {
    return { diagnostics: out, refused: false };
  }
  drawings.set(owner.cellId, withVarying(drawing, owner.property, leaves, sampling));
  // D38 §6, D40 C7: where a leaf is not real the color is undefined, and
  // the drawing takes the inherited color there, or `d` where the leaf is
  // in the first argument of `fallback(c, d)` (C4). One `info`, the owner's;
  // leaves with the same ending share it.
  const endings = colorLeafEndings(stmt.tree, leaf =>
    writtenText(leaf, owner.cellId, owner.property, source, view)
  );
  const groups = new Map<string, string[]>();
  leaves.forEach((leaf, k) => {
    const ending = endings[k];
    const info = partialNodeInfo(leaf, owner.cellId, owner.property, view, source, ending);
    if (info === null) return;
    const group = groups.get(ending) ?? [];
    groups.set(ending, [...group, info]);
  });
  if (groups.size > 0) {
    const message = [...groups]
      .map(([ending, infos]) => {
        const tail = `; ${ending}`;
        return infos.length === 1
          ? infos[0]
          : infos.map(m => (m.endsWith(tail) ? m.slice(0, -tail.length) : m)).join('; ') + tail;
      })
      .join('; ');
    out.push({
      severity: 'info',
      phase: 'type',
      message,
      cellId: owner.cellId,
      path: ['cells', owner.cellId, 'display', owner.property],
      ...(range ? { range } : {}),
    });
  }
  return { diagnostics: out, refused: false };
}

/**
 * What each leaf of a color, in `colorLeaves` order, takes where it is
 * undefined (D40 C7): the inherited color, or, in the first argument of
 * `fallback(c, d)` (C4), `d` as written. A leaf in `d` takes what the
 * `fallback` itself would.
 */
function colorLeafEndings<L>(tree: ColorTree<L>, text: (leaf: L) => string): string[] {
  const out: string[] = [];
  const walk = (t: ColorTree<L>, ending: string): void => {
    switch (t.op) {
      case 'css':
        return;
      case 'map':
        out.push(ending);
        return;
      case 'phaseStyle':
        out.push(ending, ending);
        return;
      case 'rgb':
      case 'hsl':
      case 'oklch':
        out.push(ending, ending, ending);
        if (t.alpha !== undefined) out.push(ending);
        return;
      case 'interpolateOklab':
      case 'interpolateSRGB':
      case 'interpolateLinear':
        walk(t.a, ending);
        walk(t.b, ending);
        out.push(ending);
        return;
      case 'gradient':
        for (const stop of t.stops) walk(stop, ending);
        out.push(ending);
        return;
      case 'withAlpha':
      case 'lighten':
      case 'darken':
        walk(t.color, ending);
        out.push(ending);
        return;
      case 'fallback':
        walk(t.color, `there it takes \`${colorTreeText(t.otherwise, text)}\``);
        walk(t.otherwise, ending);
        return;
      case 'if':
        walk(t.no, ending);
        walk(t.yes, ending);
        out.push(ending);
        return;
    }
  };
  walk(tree, 'there it takes the inherited color');
  return out;
}

/** A color written back as a call, its leaves by `text`: `color('#999999')`. */
function colorTreeText<L>(tree: ColorTree<L>, text: (leaf: L) => string): string {
  const t = tree;
  const of = (c: ColorTree<L>) => colorTreeText(c, text);
  switch (t.op) {
    case 'css':
      return `color('${t.text}')`;
    case 'map':
      return `colormap(${text(t.t)}, '${t.map}')`;
    case 'phaseStyle':
      return `phase${t.style[0].toUpperCase()}${t.style.slice(1)}(${text(t.t)}, ${text(t.l)})`;
    case 'rgb':
    case 'hsl':
    case 'oklch':
      return `${t.op}(${[...t.channels, ...(t.alpha === undefined ? [] : [t.alpha])].map(text).join(', ')})`;
    case 'interpolateOklab':
    case 'interpolateSRGB':
    case 'interpolateLinear':
      return `${t.op}(${of(t.a)}, ${of(t.b)}, ${text(t.t)})`;
    case 'gradient':
      return `gradient('${t.space}', ${text(t.t)}, ${t.stops.map(of).join(', ')})`;
    case 'withAlpha':
      return `withAlpha(${of(t.color)}, ${text(t.alpha)})`;
    case 'lighten':
    case 'darken':
      return `${t.op}(${of(t.color)}, ${text(t.amount)})`;
    case 'fallback':
      return `fallback(${of(t.color)}, ${of(t.otherwise)})`;
    case 'if':
      return t.text;
  }
}

/**
 * Where a display statement's fitted calls may not be (D40 C11, ticket
 * 1982), first found: in a property that decides which samples are shown
 * (`omit`, and a field's `-opacity`) a cycle, a `type`
 * error; in any other number property the limit `fit-in-number-property`;
 * with an end or center that varies per sample the limit
 * `fit-ends-per-sample`. Null when there is none. A call with both ends
 * written is arithmetic, and may be anywhere.
 */
function fitDiagnostic(
  id: string,
  stmt: ElaboratedStatement<Capable>,
  property: string,
  drawing: CellDrawing | undefined
): Diagnostic | null {
  if (stmt.form !== 'color' && stmt.form !== 'expression') return null;
  const fits = stmt.fits ?? [];
  const at = (fit: FitCall<Capable>) => {
    const range = fit.range ?? statementRange(stmt);
    return { cellId: id, ...(range ? { range: [range[0], range[1]] as SourceRange } : {}) };
  };
  const kind = drawing?.drawable.kind;
  const field = kind === 'scalar-field' || kind === 'complex-field';
  const decides =
    isConditionProperty(property) ||
    (field && (property === 'scalar-field-opacity' || property === 'complex-field-opacity'));
  for (const fit of fits) {
    if (!isFitted(fit)) continue;
    if (decides) {
      return {
        severity: 'error',
        phase: 'type',
        message: FIT_MESSAGES.cycle(property, fit.call, fit.text),
        code: 'measured-range',
        ...at(fit),
      };
    }
    if (stmt.form === 'expression') {
      return {
        severity: 'error',
        phase: 'type',
        ...limitProblem('fit-in-number-property', `\`${fit.call}\` in \`${property}\``),
        ...at(fit),
      };
    }
  }
  for (const fit of fits) {
    const ends = fitNodes(fit).slice(1);
    const varies = ends.find(e => e.ann.rate.kind === 'sample');
    if (varies === undefined) continue;
    return {
      severity: 'error',
      phase: 'type',
      ...limitProblem('fit-ends-per-sample', `\`${fit.call}\``),
      ...at(fit),
    };
  }
  return null;
}

/** The drawings that draw a value, which `value` reads (D40 C5, ticket 1313). */
const HAS_VALUE: ReadonlySet<DrawableKind> = new Set([
  'explicit-curve',
  'scalar-field',
  'complex-field',
]);

/** How rule 3's message names a drawing with no value (D40 C5). */
const NO_VALUE_PHRASE: Partial<Record<DrawableKind, string>> = {
  'implicit-curve': 'an implicit curve',
  'parametric-curve': 'a parametric curve',
  'parametric-region': 'a region',
  'condition-region': 'a region',
  trajectory: 'a trajectory',
  point: 'a point',
  'point-set': 'a set of points',
  text: 'a text',
  line: 'a line',
  circle: 'a circle',
  polygon: 'a polygon',
  segment: 'a segment',
  tex: 'a formula',
  shader: 'a shader cell',
};

/** The first `value` a display statement of `cellId` reads (D40 C5), or undefined. */
export function drawnRead(
  stmt: ElaboratedStatement<Capable>,
  cellId: string
): Node<Capable> | undefined {
  const id = drawnValueId(cellId);
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>): Node<Capable> | undefined => {
    if (seen.has(n.id)) return undefined;
    seen.add(n.id);
    if (n.op === 'ref' && n.symbol === id) return n;
    for (const c of children(n)) {
      const found = visit(c);
      if (found) return found;
    }
    return undefined;
  };
  for (const r of statementRoots(stmt)) {
    const found = visit(r);
    if (found) return found;
  }
  return undefined;
}

/**
 * `its sum over k in 1..N runs as a loop` for each `sum`/`prod` a
 * statement computes, through definitions (D53 §6; ticket 1010).
 * Empty when there is none.
 */
/**
 * D45 B9 (ticket 1061): the drawing's one `info` when its value may have
 * no value, naming each call to `if` with no last value that leaves it
 * without one; empty when there is none.
 */
function noValueNote(
  stmt: ElaboratedStatement<Capable>,
  view: View,
  /** `firstMissingIn` for the program: n cells that read one chain walk it once (ticket 2742). */
  firstMissing: (
    node: Node<Capable>,
    definition: (symbol: SymbolId) => Node<Capable> | undefined
  ) => Node<Capable> | undefined
): string {
  const definition = (s: SymbolId) => view.definitions.get(s);
  const calls: string[] = [];
  for (const root of statementRoots(stmt)) {
    if (!firstMissing(root, definition)) continue;
    for (const m of missingBranches(root, definition)) {
      const c = m.origin.conditional;
      const text = c ? CONDITIONAL_MESSAGES.noValue(c) : undefined;
      if (text && !calls.includes(text)) calls.push(text);
    }
  }
  if (calls.length === 0) return '';
  const left = stmt.form === 'drawing' ? 'it is not drawn then' : 'those points are not drawn';
  return `${calls.join('; ')}; ${left}`;
}

/**
 * D45 B9 (ticket 1061): "piecewise in 3 pieces" for a drawing whose value
 * is a call to `if` (through a definition), "computed where `x > 1`" for
 * one with no last value; empty otherwise.
 */
function conditionalNote(stmt: ElaboratedStatement<Capable>, view: View): string {
  const found: string[] = [];
  const top = (root: Node<Capable>): Node<Capable> => {
    let n = root;
    while (n.op === 'ref') {
      const s = view.symbols.get(n.symbol);
      const body =
        s.kind === 'definition' && !s.slider ? view.definitions.get(n.symbol) : undefined;
      if (!body) break;
      n = body;
    }
    return n;
  };
  for (const root of statementRoots(stmt)) {
    const n = top(root);
    const c = n.op === 'pick' ? n.origin.conditional : undefined;
    if (!c || c.pair !== 0) continue;
    const text = describeConditional(c);
    if (!found.includes(text)) found.push(text);
  }
  return found.join('; ');
}

/** The most loops `loopNote` names. */
const NOTED_LOOPS = 4;

function loopNote(
  stmt: ElaboratedStatement<Capable>,
  view: View,
  /**
   * The nodes of the program with no loop below them, found by the walks
   * so far: a walk that names none has answered for every node it visited,
   * so n cells that read one chain of definitions walk it once (ticket 2742).
   */
  loopless: Set<NodeId>
): string {
  const found = new Set<string>();
  const seen = new Set<NodeId>();
  walkNodes(
    statementRoots(stmt),
    n => {
      if (loopless.has(n.id)) return undefined;
      // How far a range steps, worked out by the compiler (ticket 2000): no
      // loop the reader wrote.
      if (n.origin.standsFor !== undefined) return undefined;
      // A constant one folds to a number: no loop runs.
      if (n.op === 'reduce' && n.ann.rate.kind !== 'constant') {
        const [a, b, h] = n.bounds.map(x => nodeText(x, view.symbols));
        const what = n.reducer === 'prod' ? 'product' : n.reducer;
        const range = h === undefined || h === '1' ? `${a}..${b}` : `${a}..${b}..${h}`;
        // A loop over a collection's members has an index and a range the
        // compiler made up (`#sum`): nothing the reader would know.
        const { name } = view.symbols.get(n.symbol);
        const text = name.startsWith('#') ? what : `${what} over ${name} in ${range}`;
        found.add(text);
      }
      // Ticket 2160: a repeated step, one loop per call.
      if (n.op === 'iterate' && n.ann.rate.kind !== 'constant') {
        const what = n.counter ? 'fold' : 'iterate';
        const text = `${what} of ${nodeText(n.count, view.symbols)} steps`;
        found.add(text);
      }
      if (n.op === 'ref') {
        const s = view.symbols.get(n.symbol);
        const body =
          s.kind === 'definition' && !s.slider ? view.definitions.get(n.symbol) : undefined;
        return body && [body];
      }
      return children(n);
    },
    seen
  );
  if (found.size === 0) {
    for (const id of seen) loopless.add(id);
    return '';
  }
  const runs = found.size === 1 ? 'runs as a loop' : 'run as loops';
  // Each member of a list may have its own: an orbit's has one step more.
  const named = [...found].slice(0, found.size > NOTED_LOOPS ? NOTED_LOOPS - 1 : NOTED_LOOPS);
  if (found.size > named.length) named.push(`${found.size - named.length} more`);
  return `its ${named.join(' and ')} ${runs}`;
}

/** How people name the drawings a display property may vary on (ticket 0400). */
const PER_SAMPLE_LABEL: Record<PerSampleDrawing, string> = {
  'explicit-curve': 'explicit curve',
  'implicit-curve': 'implicit curve',
  'scalar-field': 'scalar field',
  'complex-field': 'complex field',
  'condition-region': 'region given by a condition',
  'point-set': 'stepped point set',
  'parametric-curve': 'parametric curve',
  trajectory: 'trajectory',
  line: 'set of lines',
  circle: 'set of circles',
  polygon: 'set of polygons',
  segment: 'set of segments',
  text: 'set of texts',
};

/**
 * Where `property` of the cell drawn as `drawing` may vary per sample
 * (tickets 0065, 0400), from the viewer's declaration `perSample`:
 * along an explicit curve's independent axis, computed on the CPU with
 * its samples; over an implicit curve's two axes, computed on the CPU at
 * its contour vertices; over a field's screen, computed in its shader;
 * in a parametric curve's parameters, at each vertex
 * of its sweep.
 */
export function displaySampling(
  drawing: CellDrawing | undefined,
  property: string,
  declared: Pick<CellInput, 'perSample' | 'perPixel'> | undefined
): DisplaySampling {
  const perSample = declared?.perSample;
  if (!perSample) return {};
  const allowedOn = (Object.keys(PER_SAMPLE_LABEL) as PerSampleDrawing[])
    .filter(k => perSample[k]?.includes(property))
    .map(k => PER_SAMPLE_LABEL[k]);
  const kind = drawing?.drawable.kind;
  if (!drawing || !kind || !(kind in PER_SAMPLE_LABEL)) return { allowedOn };
  if (!perSample[kind as PerSampleDrawing]?.includes(property)) return { allowedOn };
  const over = sampleOver(
    drawing,
    declared?.perPixel?.[kind as PerSampleDrawing]?.includes(property) === true
  );
  return over ? { allowedOn, over } : { allowedOn };
}

/** `drawing` with `property` recorded as varying, per pixel where a value of it reads the plane. */
function withVarying(
  drawing: CellDrawing,
  property: string,
  values: readonly Node<Capable>[],
  sampling: DisplaySampling
): CellDrawing {
  const plane = sampling.over?.pixel ?? [];
  return {
    ...drawing,
    perSample: [...(drawing.perSample ?? []), property],
    ...(values.some(n => readsPlane(n, plane))
      ? { perPixel: [...(drawing.perPixel ?? []), property] }
      : {}),
  };
}

/** How people name a drawing kind in a condition's warning. */
const DRAWING_PHRASE: Partial<Record<DrawableKind, string>> = {
  'scalar-field': 'a field',
  'complex-field': 'a field',
  'condition-region': 'a region',
};

/** D34's drawings: one of them alone has no drawn point and no parameters (ticket 0580). */
const SINGLE_DRAWINGS: ReadonlySet<DrawableKind> = new Set([
  'text',
  'line',
  'circle',
  'polygon',
  'segment',
  'tex',
]);

/**
 * A condition's diagnostics (D36 §1, §6; ticket 0487), the owner's at
 * `['cells', id, 'display', name]` where they are about the cell rather
 * than the text: on a shader it does not apply (one that is always true
 * is `stage`'s, after the last fold). The rest (not a condition, a name the drawing does not
 * have, a field) are `displayValueProblem`'s, readdressed later.
 */
function conditionDiagnostics(
  id: string,
  stmt: ElaboratedStatement<Capable>,
  owner: { cellId: string; property: string },
  drawing: CellDrawing | undefined,
  view: View,
  text: string | undefined
): Diagnostic[] {
  const at = { cellId: owner.cellId, path: ['cells', owner.cellId, 'display', owner.property] };
  const kind = drawing?.drawable.kind;
  if (kind === 'shader' && !isWholeDrawingCondition(owner.property)) {
    return [
      {
        severity: 'warning',
        phase: 'resolve',
        message: `\`${owner.property}\` does not apply to a shader cell; write the condition in WGSL`,
        code: 'display-not-applicable',
        ...at,
      },
    ];
  }
  const over = drawing ? omitOver(drawing) : undefined;
  const sampling: DisplaySampling = {
    ...(over ? { over } : {}),
    ...(kind && DRAWING_PHRASE[kind] ? { drawing: DRAWING_PHRASE[kind] } : {}),
    ...(!over && kind && SINGLE_DRAWINGS.has(kind) ? { single: kind } : {}),
    ...(over && kind && SINGLE_DRAWINGS.has(kind) ? { elements: kind } : {}),
    ...(text !== undefined ? { text } : {}),
  };
  const realness = { symbols: view.symbols, definition: (s: SymbolId) => view.definitions.get(s) };
  const problem = displayValueProblem(stmt, owner.property, realness, sampling);
  if (problem !== null) {
    const range = statementRange(stmt);
    return [
      {
        severity: severityOf(problem),
        phase: 'resolve',
        ...problem,
        cellId: id,
        ...(range ? { range } : {}),
      },
    ];
  }
  return [];
}

/**
 * A problem's severity on a color or a condition, whose drawing is kept
 * without it: a mistake is an `error`, anything else a `warning`.
 */
function severityOf(problem: DisplayValueProblem): 'error' | 'warning' {
  return problem.code === 'display-not-per-sample' || problem.code === 'not-supported'
    ? 'warning'
    : 'error';
}

/** Whether a display expression's statement varies from sample to sample. */
function isSampleRate(stmt: ElaboratedStatement<Capable>): boolean {
  return stmt.form === 'expression' && stmt.body.ann.rate.kind === 'sample';
}

/**
 * The drawn program over a rewritten `program` (one `fold` produced):
 * the same drawings, with each implicit curve's `left − right` built
 * again from its rewritten sides, so `node(expr)` reaches it and its
 * annotations follow the folded children (ticket 0073). Node ids of the
 * sides are kept by the rewrite, so only `expr` changes.
 */
export function redrawn(
  program: Program<Capable>,
  drawings: ReadonlyMap<string, CellDrawing>,
  ctx: CompileContext
): DrawnProgram {
  const synth = new Synthesizer(program, ctx);
  const out = new Map<string, CellDrawing>();
  for (const [cellId, drawing] of drawings) {
    const d = drawing.drawable;
    if (d.kind === 'implicit-curve') {
      const [left, right] = [program.node(d.left), program.node(d.right)];
      // A touching zero's base (D58 P10.6) is a node of the program: no
      // synthesis. Only where planning chose it, which the reason says.
      const base = d.fromBase ? touchingZeroBase(left, right) : null;
      const expr = (base ?? synth.difference(left, right, cellId, true)).id;
      out.set(cellId, { ...drawing, drawable: { ...d, expr } });
    } else if (d.kind === 'scalar-field' && d.reduces) {
      // A synthesized `abs(e)` (D33 §1) follows its rewritten argument.
      const expr = synth.part(program.node(d.reduces.of), d.reduces.part, cellId).id;
      out.set(cellId, { ...drawing, drawable: { ...d, expr } });
    } else if (d.kind === 'condition-region' && d.edges) {
      const edges = synth.edges(program.node(d.expr), cellId);
      out.set(cellId, { ...drawing, drawable: { ...d, edges } });
    } else out.set(cellId, drawing);
  }
  const node = (id: NodeId): Node<Capable> => synth.nodes.get(id) ?? program.node(id);
  return { ...program, node, drawings: out };
}

/**
 * Builds nodes after the annotation phases have run: fresh ids above every
 * id in the program, and each annotation from the type, rate and
 * capability phases' per-node rules.
 */
export class Synthesizer {
  readonly nodes = new Map<NodeId, Node<Capable>>();
  private next: number;

  constructor(
    private readonly program: Program<Capable>,
    private readonly ctx: CompileContext
  ) {
    this.next = maxNodeId(program) + 1;
  }

  /**
   * `left − right`, as the parser writes it: `left + (-1 * right)`. With
   * `folded`, a literal right side (`= 1`, or `= r^2` once `fold` has made
   * it 9) is negated instead, so the difference holds no constant subtree
   * that is not a literal (fold's invariant; `redrawn`, ticket 0073).
   */
  readonly difference = (
    left: Node<Capable>,
    right: Node<Capable>,
    cellId: string,
    folded = false
  ): Node<Capable> => {
    const v = folded && right.op === 'literal' ? right.value : undefined;
    const negated =
      typeof v === 'number'
        ? this.make({ op: 'literal', value: -v }, [], cellId)
        : v !== undefined && typeof v === 'object'
          ? this.make({ op: 'literal', value: { re: -v.re, im: -v.im } }, [], cellId)
          : this.make(
              { op: 'product' },
              [this.make({ op: 'literal', value: -1 }, [], cellId), right],
              cellId
            );
    return this.make({ op: 'sum' }, [left, negated], cellId);
  };

  /**
   * `abs(of)`, `re(of)`, `im(of)` or `arg(of)` (D33 §1): a complex value
   * reduced to the real one a heatmap or contour draws. `resolve` added
   * the library symbols (`PART_FUNCTIONS`).
   */
  readonly part = (of: Node<Capable>, part: DisplayPart, cellId: string): Node<Capable> =>
    this.make({ op: 'call', fn: symbolId(`lib:${PART_FUNCTIONS[part]}`) }, [of], cellId);

  /**
   * The boundary of the region where `condition` holds, as curves (ticket
   * 2787): where each side changes sign, left out where the condition
   * does not turn over with it, and where the cell's own `omit` holds.
   */
  readonly edges = (condition: Node<Capable>, cellId: string): RegionEdgeExpr[] => {
    const { symbols, definitions, cells } = this.program;
    // One node for each part, which several edges' conditions may share.
    const made = new Map<object, Node<Capable>>();
    const nodeOf = (k: Exclude<Kept, boolean>): Node<Capable> => {
      if ('id' in k) return k;
      const known = made.get(k);
      if (known) return known;
      const node =
        'not' in k
          ? this.node({ op: 'not', arg: nodeOf(k.not as Exclude<Kept, boolean>) }, cellId)
          : this.node(
              { op: k.op, terms: k.terms.map(t => nodeOf(t as Exclude<Kept, boolean>)) },
              cellId
            );
      made.set(k, node);
      return node;
    };
    const own = cells.get(displayCellId(cellId, 'omit'));
    const hidden = own?.form === 'expression' && own.body.ann.type === 'boolean' ? own.body : null;
    return regionEdges(condition, symbols, s => definitions.get(s)).flatMap(e => {
      const expr = 'holds' in e.sides ? e.sides.holds : this.difference(...e.sides, cellId, true);
      const cut =
        typeof e.kept === 'boolean' ? null : this.node({ op: 'not', arg: nodeOf(e.kept) }, cellId);
      const omit =
        cut && hidden ? this.node({ op: 'or', terms: [cut, hidden] }, cellId) : (cut ?? hidden);
      return [{ expr: expr.id, ...(omit ? { omit: omit.id } : {}), jumps: e.jumps }];
    });
  };

  private make(
    body:
      | { op: 'literal'; value: Scalar }
      | { op: 'sum' | 'product' }
      | { op: 'call'; fn: SymbolId },
    kids: readonly Node<Capable>[],
    cellId: string
  ): Node<Capable> {
    return this.node(
      body.op === 'literal'
        ? { op: 'literal', value: body.value }
        : body.op === 'call'
          ? { op: 'call', fn: body.fn, args: kids }
          : { op: body.op, terms: kids },
      cellId
    );
  }

  /** The node `body` describes, whose children are annotated; never a `ref`. */
  node(body: object, cellId: string): Node<Capable> {
    const { symbols } = this.program;
    const shape = body as Node<Capable>;
    const kids = children(shape);
    const base = {
      ...shape,
      id: this.next++ as NodeId,
      origin: { cellId },
      hash: structuralHash(
        shape.op,
        payloadOf(shape),
        kids.map(k => k.hash)
      ),
    };
    // A synthesized node is never a `ref`, so no definition lookup is needed.
    const noDefinition = () => undefined;
    const typed = typeNode(
      { ...base, ann: {} } as Node<object>,
      kids,
      noDefinition,
      symbols,
      this.ctx.registry
    );
    if ('error' in typed) throw new Error(`drawable: synthesized node: ${typed.error}`);
    const t: Typed = typed.ok;
    const rate = rateOf({ ...base, ann: t } as Node<Typed>, kids, symbols, noDefinition);
    const r: Rated = { ...t, rate };
    const capability = capabilityOf({ ...base, ann: r } as Node<Rated>, kids, noDefinition);
    const node = { ...base, ann: { ...r, capability } } as Node<Capable>;
    this.nodes.set(node.id, node);
    return node;
  }
}

/** The largest node id reachable from a program. */
function maxNodeId(program: Program<Capable>): number {
  let max = 0;
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    if (n.id > max) max = n.id;
    for (const c of children(n)) visit(c);
  };
  for (const body of program.definitions.values()) visit(body);
  for (const stmt of program.cells.values()) statementRoots(stmt).forEach(visit);
  return max;
}

interface Chosen {
  drawable: Drawable;
  displayType: string | null;
  diagnostics: Diagnostic[];
}

/**
 * The drawing in effect for a cell (D33 §1): the inferred default, or the
 * drawing its `display.type` names when its value's type allows it.
 */
function choose(
  inferred: Inferred,
  cell: CellInput,
  view: View,
  synth: Synthesizer,
  cellId: string,
  unordered: boolean
): Chosen {
  const diagnostics: Diagnostic[] = [];
  const { type: valueType } = inferred;
  if (!valueType) return { drawable: inferred.drawable, displayType: null, diagnostics };
  const entry = DRAWINGS[valueType];
  const complex = valueType === 'complex-field';
  const asked = cell.displayType;
  let type = entry.default;
  let drawable = inferred.drawable;
  if (asked !== undefined && asked !== entry.default) {
    if (entry.types.includes(asked)) type = asked;
    else if (valueType === 'points' && asked === 'line') {
      // D68 L2: points are joined by a function, not by a property.
      diagnostics.push({
        severity: 'error',
        phase: 'schema',
        message: unordered
          ? 'a set of points draws as points, and has no order to join them in; to join points, write `line([…])` around a list of them'
          : 'a list of points draws as points; to join them, write `line(…)` around the list and remove `type`',
        cellId,
        path: ['cells', cellId, 'display', 'type'],
        code: 'display-type-fallback',
      });
    } else {
      // Ticket 0417: a `display.type` the value cannot take is kept, not
      // wrong (the statement may change back); the default draws.
      diagnostics.push({
        severity: 'warning',
        phase: 'resolve',
        message: mismatchMessage(asked, valueType, inferred, view),
        cellId,
        path: ['cells', cellId, 'display', 'type'],
        code: 'display-type-fallback',
        fixes: [
          {
            title: `draw it as ${JSON.stringify(entry.default)}`,
            edits: [{ range: [0, asked.length], text: entry.default ?? '' }],
          },
        ],
      });
    }
  }

  // D58 P9: a complex value drawn as a scalar field draws its modulus;
  // another real number is written in the value (`re(f(z))`).
  if (type !== null && type !== entry.default) {
    const value = inferred.value;
    const about = inferred.about ?? drawable.reason;
    if (value && type === 'scalar-field') {
      const part = complex ? ('modulus' as const) : null;
      const reason = `${about}, ${chosenBy(type, part)}`;
      drawable = part
        ? {
            kind: 'scalar-field',
            expr: synth.part(value, part, cellId).id,
            reason,
            reduces: { of: value.id, part },
          }
        : { kind: 'scalar-field', expr: value.id, reason };
    } else if (value && type === 'complex-field') {
      drawable = {
        kind: 'complex-field',
        expr: value.id,
        reason: `${about}, ${chosenBy(type, null)}`,
      };
    }
  }
  return { drawable, displayType: type, diagnostics };
}

/** A complex number drawn as a point, in a view with no complex plane. */
function noPlane(w: Node<Capable>, view: View): string {
  const written = nodeText(w, view.symbols);
  const text = written.length <= 60 ? written : 'w';
  const pair = w.ann.type === 'real' ? `(${text}, 0)` : `(re(${text}), im(${text}))`;
  return (
    `this view has no complex plane, so ${text === written ? `\`${text}\`` : 'a complex number'} ` +
    `is no point of it; write \`${pair}\``
  );
}

/** A node's text as people type it: the serializer's ` ** ` is `^`. */
function writtenAs(text: string): string {
  return text.replace(/ \*\* /g, '^');
}

/**
 * Why `display.type` cannot draw this value (D54 §2), naming its type
 * and the drawings it allows.
 */
function mismatchMessage(asked: string, type: DrawnType, inferred: Inferred, view: View): string {
  const choices = DRAWINGS[type].types.map(c => JSON.stringify(c)).join(' or ');
  const quoted = JSON.stringify(asked);
  if (!ALL_TYPES.has(asked)) return `${quoted} is not a drawing; here \`type\` may be ${choices}`;
  const text = (n: Node<Capable>) => writtenAs(nodeText(n, view.symbols));
  const lead = (what: string) =>
    `${what} can't be drawn as ${quoted}; here \`type\` may be ${choices}`;
  // An expression to write instead, where it is short enough to read.
  const way = (what: string, written: string) =>
    written.length <= 60 ? `; for ${what}, write \`${written}\`` : '';
  if (inferred.sides && FIELD_TYPES.has(asked)) {
    const [left, right] = inferred.sides;
    const r = text(right);
    return lead('a curve') + way('a field', `${text(left)} - ${right.op === 'sum' ? `(${r})` : r}`);
  }
  if (inferred.value && asked === 'line' && (type === 'graph' || type === 'real-field')) {
    return lead('a value over the plane') + way('a level curve', `${text(inferred.value)} = 1`);
  }
  return lead(TYPE_NOUN[type]);
}

function viewOf(
  symbols: SymbolTable
): Omit<
  View,
  'difference' | 'complexPlane' | 'definitions' | 'viewAxes' | 'sources' | 'registry' | 'node'
> {
  const axes: { id: SymbolId; index: number }[] = [];
  let complexName: string | null = null;
  for (const s of symbols.all()) {
    if (s.kind === 'axis' && s.cellId === undefined) axes.push({ id: s.id, index: s.index });
    if (s.kind === 'definition' && s.origin === 'view') {
      complexName = s.name;
    }
  }
  axes.sort((a, b) => a.index - b.index);
  return { symbols, axes: axes.map(a => a.id), complexName };
}

function inferStatement(stmt: ElaboratedStatement<Capable>, view: View, cellId: string): Inferred {
  switch (stmt.form) {
    case 'function-definition':
      return none(`defines ${view.symbols.get(stmt.symbol).name}(…); definitions are not drawn`);
    case 'definition':
      return none(`defines ${view.symbols.get(stmt.symbol).name}; definitions are not drawn`);
    case 'collection':
      // D54 §1 (ticket 1342): a list or set with no drawing says what it is.
      if (!stmt.symbol && stmt.text === 'a color') return none(COLOR_REASON); // D40 C1
      return none(
        stmt.symbol
          ? `defines ${view.symbols.get(stmt.symbol).name}, ${stmt.text}; definitions are not drawn`
          : `${stmt.text}; it has no drawing; a list or set of points draws them`
      );
    case 'color':
      // A display property's color (ticket 1311); a cell's own value is a `collection`.
      return none(COLOR_REASON);
    case 'numbers':
      // A display property's list of numbers (ticket 2272).
      return none('a list of numbers for a display property; it has no drawing');
    case 'tuple':
      // D54 §1: a value with no drawing draws nothing, and is not an error.
      return none(
        stmt.symbol
          ? `defines ${view.symbols.get(stmt.symbol).name}, a ${stmt.type}; definitions are not drawn`
          : stmt.names
            ? `defines ${stmt.names.map(s => view.symbols.get(s).name).join(', ')} from a ${stmt.type}; definitions are not drawn`
            : `a ${stmt.type}; it has no drawing; a 2-tuple of numbers draws as a point`
      );
    case 'relation':
      return family(stmt, relation(stmt.left, stmt.right, view, cellId), view, cellId);
    case 'shader':
      return { drawable: { kind: 'shader', reason: SHADER_REASON }, type: 'shader' };
    case 'drawing': {
      const drawn = drawing(stmt, view);
      return drawn.problem ? drawn : { ...drawn, type: drawn.drawable.kind as DrawingKind };
    }
    case 'points': {
      if (stmt.flow) {
        const drawn = trajectory(stmt, stmt.flow, view);
        const d = drawn.drawable;
        if (d.kind !== 'trajectory') return drawn;
        const type: DrawnType =
          d.output === 'point' ? 'point' : d.output === 'points' ? 'points' : 'curve';
        return { ...drawn, type };
      }
      // A number is a point of the complex plane (D54 §1, ticket 2686).
      // Without one in the view a list or set of them has no drawing, as
      // true or false members have none in any.
      if (
        stmt.shape !== 'tuple' &&
        stmt.elements.length > 0 &&
        stmt.elements.every(e => e.length === 1 && e[0].ann.type !== 'complex') &&
        !(view.complexPlane && stmt.elements.some(e => e[0].ann.type === 'real'))
      ) {
        // Worded from the value (ticket 1900): its members' count and
        // what they range over; constant members written out are listed.
        const params = setParameters(stmt.bindings, view);
        const listed = stmt.bindings.length === 0;
        const n = listed
          ? stmt.elements.length
          : 'ok' in params
            ? steppedTotal(params.ok, view, stmt.omit)
            : undefined;
        // True or false members are booleans (ticket 2106); elaborate
        // refuses a collection that mixes them with numbers.
        const noun = stmt.elements.every(e => e[0].ann.type === 'boolean') ? 'boolean' : 'number';
        const words = (o: boolean) =>
          n === 1
            ? `a ${o ? 'list' : 'set'} of one ${noun}`
            : collectionWords(o, n, noun, `${noun}s`);
        const values =
          listed && stmt.elements.length <= 8 && stmt.elements.every(e => e[0].op === 'literal')
            ? ` (${stmt.elements.map(e => nodeText(e[0], view.symbols)).join(', ')})`
            : '';
        const what = collectionReason(stmt, words, stmt.elements.flat(), view);
        return none(`${what}${values}; it has no drawing; a list or set of points draws them`);
      }
      const drawn = points(stmt, view, cellId);
      const out = drawn.problem ? drawn : { ...drawn, ...pointsInfo(stmt, view) };
      const type = POINT_TYPES[out.drawable.kind];
      return type ? { ...out, type } : out;
    }
    case 'expression': {
      const body = stmt.body;
      if (stmt.family && (body.op === 'compare' || body.ann.type === 'boolean')) {
        return limited('family-of-fields', 'its members are inequalities');
      }
      if (stmt.family) return family(stmt, expression(body, view), view, cellId);
      const condition =
        body.op === 'compare' ||
        body.op === 'and' ||
        body.op === 'or' ||
        body.op === 'not' ||
        body.ann.type === 'boolean';
      // An inequality or a condition in the axes is a region (D55 §2,
      // ticket 2182); one that reads no axis draws nothing, as before.
      if (condition && viewAxesRead(body, view).length > 0) {
        // `E` with `E := x^2 + y^2 = 1`, or `e(1)`, draws as the
        // equation does (D52 §1, ticket 2780).
        const named = namedValue(body, view);
        if (named?.op === 'compare' && named.cmp === '=') {
          return relation(named.left, named.right, view, cellId);
        }
        if (body.op === 'compare' && body.cmp === '==' && comparesEqual(body, view)) {
          return equalityCurve(body, view, cellId);
        }
        if (comparesEqual(body, view)) {
          return failed('type', EQUALITY_IN_REGION, undefined, 'equality-region');
        }
        const drawable = {
          kind: 'condition-region' as const,
          expr: body.id,
          reason: 'the region where a condition holds',
        };
        return { drawable, type: 'region' };
      }
      if (condition) return none(`true or false; it has ${noAxis(view)}`);
      return expression(body, view);
    }
  }
}

/**
 * Whether a condition compares two numbers that read the axes with `==`
 * or `!=` (`x == 1`). They are tests, for an `if` or a set's condition,
 * and draw nothing: a region is given by `<` and `>`, a curve by `=`
 * (ticket 2787).
 */
function comparesEqual(condition: Node<Capable>, view: View): boolean {
  let found = false;
  walkNodes(condition, node => {
    if (found) return undefined;
    if (node.op === 'ref') {
      const body = view.definitions.get(node.symbol);
      return body && [body];
    }
    if (viewAxesRead(node, view).length === 0) return undefined;
    if (node.op === 'and' || node.op === 'or' || node.op === 'not') return children(node);
    found =
      node.op === 'compare' &&
      (node.cmp === '=' || node.cmp === '==' || node.cmp === '!=') &&
      node.left.ann.type !== 'boolean';
    return undefined;
  });
  return found;
}

const EQUALITY_IN_REGION =
  'a region is given by `<` and `>`, not `==` or `!=`; for a curve write `=`, as in `x = 1`';

/** `x == y`, a cell by itself: the curve is written `x = y`, and the fix writes it. */
function equalityCurve(
  body: Node<Capable> & { op: 'compare' },
  view: View,
  cellId: string
): Inferred {
  const { left, right } = body;
  const side = (n: Node<Capable>) => nodeText(n, view.symbols);
  const curve = `${side(left)} = ${side(right)}`;
  const out = failed(
    'type',
    `\`==\` is a test and draws nothing; for the curve, write \`${curve.length <= 60 ? curve : 'x = y'}\``,
    undefined,
    'equality-region'
  );
  // The one `==` of the cell's text, when it is written there.
  const source = view.sources.get(cellId) ?? '';
  const at = source.indexOf('==');
  if (!out.problem || at < 0 || source.indexOf('==', at + 2) >= 0) return out;
  const range: [number, number] = [at, at + 2];
  const fixes = [{ title: 'write `=` for the curve', edits: [{ range, text: '=' }] }];
  return { ...out, problem: { ...out.problem, range, fixes } };
}

/** What a name stands for, through names that stand for names. */
function namedValue(node: Node<Capable>, view: View): Node<Capable> | undefined {
  let at: Node<Capable> | undefined = node;
  while (at?.op === 'ref') at = view.definitions.get(at.symbol);
  return at;
}

/** A real number written with literals, sums and products (`-2`), else undefined. */
function constantNumber(n: Node<Capable>): number | undefined {
  if (n.op === 'literal') return typeof n.value === 'number' ? n.value : undefined;
  if (n.op !== 'sum' && n.op !== 'product') return undefined;
  const terms = n.terms.map(constantNumber);
  if (terms.some(t => t === undefined)) return undefined;
  return (terms as number[]).reduce(
    (a, t) => (n.op === 'sum' ? a + t : a * t),
    n.op === 'sum' ? 0 : 1
  );
}

/**
 * A family (ticket 1346): each member drawn as it would be alone. Curves
 * are drawn, once per member; a member drawn per pixel (a field) is a
 * limit. `describe` says how many: "a set of 6 curves: `y = a*x + c` for
 * each member of a and c".
 */
function family(
  stmt: Extract<ElaboratedStatement<Capable>, { form: 'relation' | 'expression' }>,
  inferred: Inferred,
  view: View,
  cellId: string
): Inferred {
  const fam = stmt.family;
  if (!fam || inferred.problem || inferred.drawable.kind === 'none') return inferred;
  const d = inferred.drawable;
  if (d.kind !== 'explicit-curve' && d.kind !== 'implicit-curve') {
    return limited('family-of-fields', `each member is ${inferred.about ?? d.reason}`);
  }
  const n = familyTotal(fam);
  const what = `a ${fam.lifted.ordered ? 'list' : 'set'} of ${n === undefined ? '' : `${n} `}${n === 1 ? 'curve' : 'curves'}`;
  const source = (view.sources.get(cellId) ?? '').trim();
  const each = fam.lifted.per.replace(/^one per /, '');
  const reason = `${what}: \`${source}\` for each ${each}`;
  const members = fam.bindings.flatMap(b => (b.kind === 'listed' ? b.symbols : [b.symbol]));
  return {
    ...inferred,
    drawable: { ...d, members, reason },
    ...(inferred.about ? { about: reason } : {}),
  };
}

/**
 * D33 §4: a drawing in a mapped cell whose view axes changed direction
 * says so, ", with x vertical (display.axes)". An explicit curve names
 * its independent axis; another drawing every moved axis it reads. A
 * cell-scoped name (`p`) has no other direction, so it adds nothing.
 */
function mapped(inferred: Inferred, view: View): Inferred {
  if (view.axes === view.viewAxes || inferred.drawable.kind === 'none') return inferred;
  const direction = (k: number) => (k === 0 ? 'horizontal' : k === 1 ? 'vertical' : `axis ${k}`);
  const moved = (a: SymbolId) => {
    const k = view.axes.indexOf(a);
    const was = view.viewAxes.indexOf(a);
    return k >= 0 && was >= 0 && k !== was;
  };
  const d = inferred.drawable;
  const reads =
    d.kind === 'explicit-curve'
      ? [d.independent]
      : view.viewAxes.filter(a =>
          [inferred.value, ...(inferred.sides ?? [])].some(n => n && axesRead(n, view).has(a))
        );
  const list = reads.filter(moved).map(a => `${name(view, a)} ${direction(view.axes.indexOf(a))}`);
  if (list.length === 0) return inferred;
  const suffix = `, with ${joinWords(list)} (display.axes)`;
  return {
    ...inferred,
    drawable: { ...d, reason: `${d.reason}${suffix}` },
    ...(inferred.about ? { about: `${inferred.about}${suffix}` } : {}),
  };
}

/**
 * D33 §3 cases 1 and 3: a mapped cell that reads a view axis its
 * `display.axes` leaves out, directly or through a definition (the
 * view's complex variable included). That axis has no screen direction
 * here, so the cell is an error and draws nothing. Definitions do not
 * follow a cell's mapping (M3: that would be dynamic scoping).
 */
function unmappedReads(
  stmt: ElaboratedStatement<Capable>,
  cell: CellInput,
  view: View
): Inferred | null {
  if (stmt.form !== 'expression' && stmt.form !== 'relation') return null;
  const roots = statementRoots(stmt);
  const read = new Set(roots.flatMap(r => axesOf(r.ann.rate)));
  const missing = view.viewAxes.filter(a => read.has(a) && !view.axes.includes(a));
  if (missing.length === 0) return null;

  const names = (ids: readonly SymbolId[]) => joinWords(ids.map(a => name(view, a)));
  const source = cell.source.trim();
  const text = source.length <= 60 ? `\`${source}\`` : 'this cell';
  const screenNames = names(view.axes);
  const here = `this cell's axes are ${screenNames}`;
  // A call's argument in the screen direction of each view axis.
  const along = (a: SymbolId) => name(view, view.axes[view.viewAxes.indexOf(a)]);
  // The cell's text with each written reference to `symbol` replaced.
  const rewrite = (symbol: SymbolId, by: string): string | null => {
    const ranges: [number, number][] = [];
    const seen = new Set<NodeId>();
    const visit = (n: Node<Capable>) => {
      if (seen.has(n.id)) return;
      seen.add(n.id);
      if (n.op === 'ref' && n.symbol === symbol && n.origin.cellId === cell.id && n.origin.range) {
        ranges.push([n.origin.range[0], n.origin.range[1]]);
      }
      children(n).forEach(visit);
    };
    roots.forEach(visit);
    if (ranges.length === 0) return null;
    let out = cell.source;
    for (const [a, b] of [...new Set(ranges.map(r => r.join(',')))]
      .map(r => r.split(',').map(Number) as [number, number])
      .sort((x, y) => y[0] - x[0])) {
      out = out.slice(0, a) + by + out.slice(b);
    }
    return out.trim();
  };
  const firstRange = (pred: (n: Node<Capable>) => boolean): [number, number] | undefined => {
    let found: [number, number] | undefined;
    const seen = new Set<NodeId>();
    const visit = (n: Node<Capable>) => {
      if (found || seen.has(n.id)) return;
      seen.add(n.id);
      if (pred(n) && n.origin.cellId === cell.id && n.origin.range) {
        found = [n.origin.range[0], n.origin.range[1]];
        return;
      }
      children(n).forEach(visit);
    };
    roots.forEach(visit);
    return found;
  };
  const fail = (message: string, range?: [number, number], fixes?: readonly Fix[]): Inferred => ({
    drawable: { kind: 'none', reason: message },
    problem: {
      severity: 'error',
      phase: 'resolve',
      message,
      code: 'axis-not-mapped',
      ...(range ? { range } : {}),
      ...(range && fixes ? { fixes } : {}),
    },
  });

  // Through a definition: the first one, left to right, that reads a missing axis.
  let through: { symbol: SymbolId; body: Node<Capable> } | null = null;
  const findSeen = new Set<NodeId>();
  const find = (n: Node<Capable>) => {
    if (through || findSeen.has(n.id)) return;
    findSeen.add(n.id);
    if (n.op === 'ref') {
      const s = view.symbols.get(n.symbol);
      const body = view.definitions.get(n.symbol);
      if (s.kind === 'definition' && body && missing.some(a => axesRead(body, view).has(a))) {
        through = { symbol: n.symbol, body };
      }
      return;
    }
    children(n).forEach(find);
  };
  roots.forEach(find);
  if (through === null) {
    const range = firstRange(n => n.op === 'ref' && missing.includes(n.symbol));
    return fail(
      `${text} reads ${names(missing)}, and ${here}; write it in ${screenNames}, or ` +
        `list ${names(missing)} in \`display.axes\``,
      range
    );
  }
  const { symbol, body } = through as { symbol: SymbolId; body: Node<Capable> };
  const s = view.symbols.get(symbol);
  if (s.kind !== 'definition') return null;
  const range = firstRange(n => n.op === 'ref' && n.symbol === symbol);
  const [h, v] = view.viewAxes.map(a => name(view, a));
  if (s.origin === 'view') {
    // Case 3: the view's complex variable is the view's definition x + i*y.
    const [sh, sv] = view.axes.map(a => name(view, a));
    const written = `${sh} + i * ${sv}`;
    return fail(
      `${s.name} is ${h} + i * ${v}, and ${here}; write \`${written}\` in place of ${s.name}`,
      range,
      range && [{ title: `write \`${written}\``, edits: [{ range, text: `(${written})` }] }]
    );
  }
  // Case 1: an axis-reading definition is reusable under other names only as a function.
  const params = view.viewAxes.filter(a => axesRead(body, view).has(a));
  const args = params.map(along).join(', ');
  const defining = view.sources.get(s.origin.cellId) ?? '';
  const at = defining.indexOf(':=');
  const bodyText = at >= 0 ? defining.slice(at + 2).trim() : nodeText(body, view.symbols);
  const call = `${s.name}(${args})`;
  const rewritten = rewrite(symbol, call);
  const fn = `${s.name}(${params.map(a => name(view, a)).join(', ')})`;
  const definition = `${fn} := ${bodyText}`;
  const use = rewritten ?? call;
  return fail(
    `\`${s.name}\` reads ${names(missing)}, and ${here}; define it as a function, ` +
      `\`${definition.length <= 50 ? definition : fn}\`, and write \`${use.length <= 50 ? use : call}\``,
    range
  );
}

/** The source range a statement's expression spans, when it has one. */
function statementRange(stmt: ElaboratedStatement<Capable>): [number, number] | undefined {
  const range =
    stmt.form === 'expression'
      ? stmt.body.origin.range
      : stmt.form === 'color' || stmt.form === 'numbers'
        ? stmt.range
        : undefined;
  return range ? [range[0], range[1]] : undefined;
}

/**
 * A `resolve` error for each shader reference to a value that varies
 * over the plane (`g := sin(x)`), with its range in the shader text.
 */
function perSampleReads(
  stmt: Extract<ElaboratedStatement<Capable>, { form: 'shader' }>,
  symbols: SymbolTable,
  cellId: string
): Diagnostic[] {
  const out: Diagnostic[] = [];
  stmt.refs.forEach((ref, i) => {
    if (ref.ann.rate.kind !== 'sample') return;
    const name = stmt.names[i];
    const axes = axesOf(ref.ann.rate).map(a => symbols.get(a).name);
    const range = ref.origin.range;
    out.push({
      severity: 'error',
      phase: 'resolve',
      message:
        `\`${name}\` depends on ${axes.join(' and ')}, so it is different at every pixel, and ` +
        `\`u\` holds one value for all of them; compute it from \`p\` in the shader`,
      code: 'shader-reads-pixel',
      cellId,
      ...(range ? { range: [range[0], range[1]] as [number, number] } : {}),
    });
  });
  return out;
}

/**
 * D31 S3: the host turned shaders off. The cell's references were still
 * checked; it draws nothing and says why.
 */
function shadersOff(): Inferred {
  return {
    drawable: { kind: 'none', reason: 'shaders are turned off for this plot' },
    problem: {
      severity: 'error',
      phase: 'plan',
      message:
        'shaders are turned off for this plot, so this cell draws nothing; the page that ' +
        'shows the plot can turn them on',
      code: 'shaders-off',
    },
  };
}

/** The axes a node reads, as a set of symbol ids. */
/** The axes `node` reads; a family's parameters (ticket 1346) are not axes. */
function axesRead(node: Node<Capable>, view: View): Set<SymbolId> {
  return new Set(axesOf(node.ann.rate).filter(a => view.symbols.get(a).kind !== 'bound'));
}

function name(view: View, id: SymbolId): string {
  return view.symbols.get(id).name;
}

/**
 * The screen axes' names. A headless caller may pass fewer than two
 * (`ProgramInput.axes: []`, ticket 2044); a cell then reads no axis.
 */
function screenNames(view: View): string[] {
  return view.axes.map(a => name(view, a));
}

/** "no x or y", or with no screen axes "no axis in the view". */
function noAxis(view: View): string {
  const names = screenNames(view);
  return names.length === 0 ? 'no axis in the view' : `no ${names.join(' or ')}`;
}

function relation(left: Node<Capable>, right: Node<Capable>, view: View, cellId: string): Inferred {
  const [X, Y] = view.axes;
  const [xName, yName] = screenNames(view);
  const l = axesRead(left, view);
  const r = axesRead(right, view);

  // `Y = f(X)` first, then `X = g(Y)`; for `y = x` that picks y over x.
  const candidates: [Node<Capable>, Node<Capable>, Set<SymbolId>][] = [
    [left, right, r],
    [right, left, l],
  ];
  for (const [depSide, other, otherAxes] of candidates) {
    if (depSide.op !== 'ref') continue;
    const dependent = depSide.symbol;
    const independentAxis = dependent === Y ? 0 : dependent === X ? 1 : -1;
    if (independentAxis === -1) continue;
    const independent = view.axes[independentAxis];
    if ([...otherAxes].some(a => a !== independent)) continue;
    const dep = name(view, dependent);
    const realness = realnessIn(other, view);
    if (realness === 'never-real') return neverReal(`${dep} is real but`, other, view);
    if (realness === 'complex') {
      return {
        drawable: { kind: 'none', reason: `${dep} is real but the right-hand side is complex` },
        problem: {
          severity: 'error',
          phase: 'type',
          message:
            `${dep} is real, and the right side is complex, so nothing is drawn; draw a real ` +
            `part of it, such as \`${dep} = re(…)\`, or the right side on its own, as a field`,
          code: 'complex-value',
        },
      };
    }
    return {
      drawable: {
        kind: 'explicit-curve',
        independent,
        dependent,
        independentAxis: independentAxis as 0 | 1,
        expr: other.id,
        reason:
          `\`${dep} = …\` with a real right-hand side in ${name(view, independent)}` +
          whereReal(realness),
      },
      type: 'equation',
      sides: [left, right],
      ...partialInfo(realness, other, view),
    };
  }

  // `y = x = 2`, `(x > 0) = 1` (ticket 2780): a side that is true or false
  // has no difference to draw. Before the difference, whose synthesis throws.
  const truth = [left, right].find(n => n.ann.type === 'boolean');
  if (truth && l.size + r.size > 0) {
    const side = writtenAs(nodeText(truth, view.symbols));
    const short = truth.op !== 'pick' && side.length <= 60;
    const what = short ? `\`${side}\`` : 'one side';
    const equation = truth.op === 'compare' && truth.cmp === '=';
    const message = `${what} is true or false, and an equation draws a curve where two numbers are equal; ${
      equation
        ? 'a cell holds one equation, so give each its own'
        : `to choose a number write \`if(${short ? side : 'c'}, 1, 0)\``
    }`;
    return failed('type', message, truth.origin.range, 'number-needed');
  }

  // D30 §4: an equation is a real drawing of `left − right`, drawn where
  // that is real. Only a side that is not real needs the difference built
  // to decide.
  let difference: Node<Capable> | undefined;
  let realness: Realness = 'real';
  if (left.ann.type === 'complex' || right.ann.type === 'complex') {
    const sides = [left, right].map(n => realnessIn(n, view));
    if (sides.includes('complex')) realness = 'complex';
    else {
      difference = view.difference(left, right, cellId);
      realness = realnessIn(difference, view);
    }
    if (realness === 'never-real' && difference) {
      return neverReal(
        'an equation is real only where both sides are equal, but',
        difference,
        view,
        true
      );
    }
    if (realness === 'complex' || realness === 'never-real') {
      const side = writtenAs(
        nodeText(realnessIn(left, view) === 'complex' ? left : right, view.symbols)
      );
      return {
        drawable: { kind: 'none', reason: 'an equation with a complex side is not drawn' },
        problem: {
          severity: 'error',
          phase: 'type',
          message:
            `${side.length <= 60 ? `\`${side}\`` : 'one side'} is complex, and an equation draws a curve ` +
            'where both sides are real; try `re(…)`, `im(…)` or `abs(…)` of it',
          code: 'complex-value',
        },
      };
    }
  }
  const axes = view.axes.filter(a => l.has(a) || r.has(a));
  if (axes.length === 0) {
    const reason = `an equation with ${noAxis(view)} is a constant, not a curve`;
    return {
      drawable: { kind: 'none', reason },
      problem: {
        severity: 'warning',
        phase: 'plan',
        message:
          `this equation has ${noAxis(view)}, so it draws no curve` +
          '; to compare two values write `==`',
        code: 'constant-equation',
      },
    };
  }
  // D58 P10.6 (ticket 2276): `g^n = 0` and `abs(g) = 0` are drawn from
  // `g = 0`, the same zero set, which `g` crosses where `h` only touches.
  // `g` is real, so it is drawn where it is real: a fractional power
  // (`(x - y)^(1/3)`, computed over ℂ) is not partial along its zeros.
  const touching = touchingZeroBase(left, right);
  if (touching) realness = realnessIn(touching, view);
  const fromBase = touching
    ? `; drawn from \`${nodeText(touching, view.symbols)} = 0\`, which has the same zero set ` +
      'and crosses it where the written side only touches 0'
    : '';
  return {
    drawable: {
      kind: 'implicit-curve',
      expr: (touching ?? difference ?? view.difference(left, right, cellId)).id,
      left: left.id,
      right: right.id,
      ...(touching ? { fromBase: true as const } : {}),
      axes,
      reason:
        (aliasReason(left, right, view) ??
          `an equation between real expressions in ${xName} and ${yName}`) +
        whereReal(realness) +
        fromBase,
    },
    type: 'equation',
    sides: [left, right],
    ...(touching
      ? partialInfo(realness, touching, view)
      : difference
        ? partialInfo(realness, difference, view)
        : {}),
  };
}

/**
 * D58 P10.6 (ticket 2276): the base `g` of an equation `h = 0` (either
 * side the literal 0) whose other side is `g^n`, for a positive constant
 * `n`, or `abs(g)`, either repeated (`abs(g)^2`); null for any other
 * equation. `h = 0` and `g = 0` have the same zero set, and where `h`
 * only touches 0 (a square never changes sign) `g` crosses it with a
 * gradient that does not vanish, so the contour draws it. Only against
 * 0: `g^2 = 4` is `g = ±2`, two curves the contour already finds. A
 * complex `g` is not rewritten (`abs(z) = 0` is not `z = 0` over ℝ).
 * The rewrite reads the nodes as written: it does not look through a
 * definition (`h := g^2`, `h = 0`), whose touching zero the renderer
 * draws by its distance to the level (implicit2d.ts).
 */
export function touchingZeroBase(left: Node<Capable>, right: Node<Capable>): Node<Capable> | null {
  const zero = (n: Node<Capable>) => n.op === 'literal' && n.value === 0;
  const h = zero(right) ? left : zero(left) ? right : null;
  if (!h) return null;
  let g = h;
  for (;;) {
    let inner: Node<Capable> | null = null;
    if (g.op === 'power' && g.terms.length === 2) {
      const n = constantValue(g.terms[1]);
      if (n !== null && n > 0) inner = g.terms[0];
    } else if (g.op === 'call' && g.fn === ABS && g.args.length === 1) inner = g.args[0];
    if (!inner || inner.ann.type !== 'real') break;
    g = inner;
  }
  return g === h ? null : g;
}

const ABS = symbolId('lib:abs');

/** The value of a constant written in numbers (`2`, `1 / 2`, `2^3`); null for anything else. */
function constantValue(n: Node<Capable>): number | null {
  if (n.op === 'literal') return typeof n.value === 'number' ? n.value : null;
  if (n.op === 'sum' || n.op === 'product' || n.op === 'power') {
    const vs = n.terms.map(constantValue);
    if (vs.some(v => v === null)) return null;
    const xs = vs as number[];
    if (n.op === 'sum') return xs.reduce((a, b) => a + b, 0);
    if (n.op === 'product') return xs.reduce((a, b) => a * b, 1);
    return xs.reduceRight((e, b) => b ** e);
  }
  return null;
}

/**
 * Ticket 0389 (D33 §3 case 9): why `y = sin(q)` with `q := y` is an
 * implicit curve. Null unless one side is a bare screen variable and the
 * other reads that variable only through a definition, so the text does
 * not show it.
 */
function aliasReason(left: Node<Capable>, right: Node<Capable>, view: View): string | null {
  const pairs: [Node<Capable>, Node<Capable>][] = [
    [left, right],
    [right, left],
  ];
  for (const [bare, other] of pairs) {
    if (bare.op !== 'ref') continue;
    const axis = bare.symbol;
    const index = view.axes.indexOf(axis);
    if (index !== 0 && index !== 1) continue;
    if (!axesRead(other, view).has(axis) || readsSymbol(other, axis)) continue;
    const alias = definitionReading(other, axis, view);
    if (!alias) continue;
    const text = (n: Node<Capable>) => nodeText(n, view.symbols);
    const s = name(view, axis);
    const free = name(view, view.axes[1 - index]);
    return (
      `${text(left)} = ${text(right)} is drawn as an implicit curve because ${alias.name} ` +
      `is defined as ${text(alias.body)} (cell ${JSON.stringify(alias.cellId)}), so both ` +
      `sides depend on ${s}. For a curve in ${free}, define ${alias.name} from ${free}`
    );
  }
  return null;
}

/** The first cell definition a node refers to whose value reads `axis`. */
function definitionReading(
  root: Node<Capable>,
  axis: SymbolId,
  view: View
): { name: string; cellId: string; body: Node<Capable> } | null {
  let found: { name: string; cellId: string; body: Node<Capable> } | null = null;
  walkNodes(root, node => {
    if (found) return undefined;
    if (node.op !== 'ref') return children(node);
    const s = view.symbols.get(node.symbol);
    const body = view.definitions.get(node.symbol);
    if (s.kind === 'definition' && s.origin !== 'view' && body && axesRead(body, view).has(axis)) {
      found = { name: s.name, cellId: s.origin.cellId, body };
    }
    return undefined;
  });
  return found;
}

function expression(body: Node<Capable>, view: View): Inferred {
  const [X, Y] = view.axes;
  const [xName, yName] = screenNames(view);
  const axes = axesRead(body, view);
  // A `partial` value (D30 §4) is drawn as a real one, where it is real.
  const realness = realnessIn(body, view);
  // Every number that reads no axis is a point of the plane, a real one on
  // the real axis (D54 §1, ticket 2686): 5 and 5 + 0.0000001i land together.
  if (axes.size === 0 && (view.complexPlane || (realness !== 'real' && realness !== 'partial'))) {
    if (!view.complexPlane) {
      return none('a complex number; it has no drawing without a complex plane in the view');
    }
    const kind = realness === 'real' ? 'real' : 'complex';
    const moves = readNames([body], view);
    const reason =
      moves.length > 0
        ? `a point (a ${kind} number that follows ${joinWords(moves)})`
        : `a point (a ${kind} number)`;
    return { drawable: { kind: 'point', element: { complex: body.id }, reason }, type: 'point' };
  }
  if (realness !== 'real' && realness !== 'partial') {
    if (axes.size === 2) {
      const via = view.complexName ? ` (via ${view.complexName})` : '';
      const reason = `a complex expression over the plane${via}`;
      return {
        drawable: { kind: 'complex-field', expr: body.id, reason },
        type: 'complex-field',
        about: reason,
        value: body,
      };
    }
    // D54 §1: a complex number that reads one axis is a field, constant
    // along the other.
    const axis = name(view, [...axes][0]);
    const reason = `a complex expression in ${axis}`;
    return {
      drawable: { kind: 'complex-field', expr: body.id, reason },
      type: 'complex-field',
      about: reason,
      value: body,
    };
  }
  if (axes.size === 0) return none(`a constant expression; it has ${noAxis(view)}`);
  const info = partialInfo(realness, body, view);
  if (axes.size === 2) {
    const about = `a real expression in both ${xName} and ${yName}`;
    const reason = about + whereReal(realness);
    return {
      drawable: { kind: 'scalar-field', expr: body.id, reason },
      type: 'real-field',
      about,
      value: body,
      ...info,
    };
  }
  if (axes.has(X)) {
    return {
      drawable: {
        kind: 'explicit-curve',
        independent: X,
        dependent: Y,
        independentAxis: 0,
        expr: body.id,
        reason: `a real expression in ${xName} is drawn as \`${yName} = …\`` + whereReal(realness),
      },
      type: 'graph',
      about: `a real expression in ${xName}`,
      value: body,
      ...info,
    };
  }
  // D54 §1: a real number that reads one axis is its graph, `x = g(y)`
  // for the vertical one.
  return {
    drawable: {
      kind: 'explicit-curve',
      independent: Y,
      dependent: X,
      independentAxis: 1,
      expr: body.id,
      reason: `a real expression in ${yName} is drawn as \`${xName} = …\`` + whereReal(realness),
    },
    type: 'graph',
    about: `a real expression in ${yName}`,
    value: body,
    ...info,
  };
}

/** How many values a collection's stepped parameters take, when their ranges are constant. */
function steppedTotal(
  parameters: readonly SetParameter[],
  view: View,
  omit?: Node<Capable>
): number | undefined {
  let n = 1;
  for (const p of parameters) {
    if (p.continuous || p.paired) continue;
    // A stand-in (ticket 1378): how many members pass is not counted here.
    if (p.written !== undefined) return undefined;
    if (p.values) {
      n *= p.values.length;
      continue;
    }
    const [start, end, step] = [p.start, p.end, p.step].map(id =>
      id === undefined ? undefined : constantNumber(view.node(id))
    );
    if (start === undefined || end === undefined || step === undefined) return undefined;
    n *= steppedCount(start, end, step);
  }
  return omit ? keptOf(n, parameters, view, omit) : n;
}

/**
 * Of `n` members, how many a comprehension's condition keeps (ticket
 * 2003), counted when it is decided when it compiles; undefined (no
 * count) when it reads a slider. A condition on a continuous parameter
 * leaves holes in each curve, not curves out, so `n` stands.
 */
function keptOf(
  n: number | undefined,
  parameters: readonly SetParameter[],
  view: View,
  omit: Node<Capable>
): number | undefined {
  if (n === undefined) return undefined;
  const reads = new Set<SymbolId>();
  // A node is walked once: the tree is a DAG, and a condition that reads a
  // list built from another list, three deep, is exponential as a tree.
  const seen = new Set<NodeId>();
  const walk = (node: Node<Capable>): void => {
    if (seen.has(node.id)) return;
    seen.add(node.id);
    if (node.op === 'ref') reads.add(node.symbol);
    children(node).forEach(walk);
  };
  walk(omit);
  if (parameters.some(p => p.continuous && reads.has(p.symbol))) return n;
  const factors: MemberFactor[] = [];
  for (const p of parameters) {
    if (p.continuous) continue;
    if (p.paired) return undefined;
    const values = p.values
      ? p.values.map(id => constantNumber(view.node(id)))
      : [p.start, p.end, p.step].map(id =>
          id === undefined ? undefined : constantNumber(view.node(id))
        );
    if (values.some(v => v === undefined)) return undefined;
    const [start, end, step] = values as number[];
    const rows = p.values ? (values as number[]) : steppedValues(start, end, step);
    factors.push({ symbols: [p.symbol], rows: rows.map(v => [v]) });
  }
  return keptCount(factors, omit);
}

/** A collection's condition (ticket 1344), where its statement has one. */
function omitOf(stmt: ElaboratedStatement<Capable> | undefined): Node<Capable> | undefined {
  return stmt && (stmt.form === 'points' || stmt.form === 'drawing') ? stmt.omit : undefined;
}

/** How many curves a family draws (ticket 1346), after its condition (ticket 2003). */
function familyTotal(fam: Family<Capable>): number | undefined {
  const factors: MemberFactor[] = [];
  let decided = true;
  let n = 1;
  for (const b of fam.bindings) {
    if (b.kind === 'listed') {
      n *= b.rows.length;
      const rows = b.rows.map(r => r.map(constantNumber));
      if (rows.some(r => r.some(v => v === undefined))) decided = false;
      else factors.push({ symbols: b.symbols, rows: rows as number[][] });
      continue;
    }
    const [start, end, step] = [b.start, b.end, b.step].map(constantNumber);
    if (start === undefined || end === undefined || step === undefined) return undefined;
    const values = steppedValues(start, end, step);
    n *= values.length;
    factors.push({ symbols: [b.symbol], rows: values.map(v => [v]) });
  }
  if (!fam.omit) return n;
  return decided ? keptCount(factors, fam.omit) : undefined;
}

/** What `describe` says of a value's type: in words, and the same as data. */
type DescribedType = Pick<CellDrawing, 'typeText' | 'collection' | 'mixed'>;

/** "a set of 3 points", "a list of curves": a collection's type in words. */
function collectionWords(
  ordered: boolean,
  n: number | undefined,
  one: string,
  many: string
): string {
  return `a ${ordered ? 'list' : 'set'} of ${n === undefined ? '' : `${n} `}${n === 1 ? one : many}`;
}

/** The noun of each drawing, one and many. */
const DRAWING_NOUNS: Readonly<Record<DrawingKind, [string, string]>> = {
  text: ['text', 'texts'],
  line: ['line', 'lines'],
  circle: ['circle', 'circles'],
  polygon: ['polygon', 'polygons'],
  segment: ['segment', 'segments'],
  tex: ['TeX formula', 'TeX formulas'],
};

/** The names a display expression of `drawing` may vary in (`CellDrawing.variables`). */
function variablesOf(drawing: CellDrawing, view: View): string[] {
  const over = sampleOver(drawing);
  if (!over) return [];
  const names = over.axes.filter(id => id !== over.drawn).map(id => name(view, id));
  return [...new Set(names)];
}

/**
 * A value's type in the language's words (D54 §2), from its type and
 * what was inferred: never a renderer's or a stage's name. A host reads
 * the fields beside the words, never the words (ticket 2831).
 */
function describedType(
  type: DrawnType,
  d: Drawable,
  stmt: ElaboratedStatement<Capable> | undefined,
  view: View
): DescribedType {
  const said = (typeText: string): DescribedType => ({ typeText });
  const collectionOf = (n: number | undefined, one: string, many: string): DescribedType => ({
    typeText: collectionWords(ordered, n, one, many),
    collection: ordered ? 'list' : 'set',
  });
  const family =
    stmt && (stmt.form === 'relation' || stmt.form === 'expression') ? stmt.family : undefined;
  const lifted =
    stmt && (stmt.form === 'points' || stmt.form === 'drawing') ? stmt.lifted : undefined;
  const ordered =
    family?.lifted.ordered ??
    lifted?.ordered ??
    (stmt && (stmt.form === 'points' || stmt.form === 'drawing') ? stmt.ordered === true : false);
  if (family) {
    return collectionOf(familyTotal(family), 'curve', 'curves');
  }
  switch (type) {
    case 'graph':
      return said(
        d.kind === 'explicit-curve'
          ? `a real number in ${name(view, d.independent)}`
          : 'a real number in one axis'
      );
    case 'real-field':
      return said('a real field');
    case 'complex-field':
      return said('a complex field');
    case 'equation':
      return said('an equation');
    case 'shader':
      return said('a shader');
    case 'point':
      return said('a point');
    case 'points': {
      const n =
        d.kind === 'point-set'
          ? d.parameters.length === 0
            ? d.elements.length
            : steppedTotal(d.parameters, view, omitOf(stmt))
          : d.kind === 'trajectory'
            ? steppedTotal(d.parameters, view, omitOf(stmt))
            : undefined;
      return collectionOf(n, 'point', 'points');
    }
    case 'curve': {
      const parameters =
        d.kind === 'parametric-curve' || d.kind === 'trajectory' ? d.parameters : [];
      const stepped = parameters.filter(p => !p.continuous);
      return stepped.length === 0
        ? said('a curve')
        : collectionOf(steppedTotal(parameters, view, omitOf(stmt)), 'curve', 'curves');
    }
    case 'region':
      return said('a region');
    default: {
      const mixed = 'kinds' in d && d.kinds !== undefined ? true : undefined;
      const [one, many] = mixed ? ['drawing', 'drawings'] : DRAWING_NOUNS[type];
      if (!('drawings' in d)) return said(`a ${one}`);
      const n =
        d.parameters.length === 0
          ? drawnCount(d.drawings)
          : steppedTotal(d.parameters, view, omitOf(stmt));
      if (d.parameters.length === 0 && d.drawings.length === 1 && !lifted) {
        return said(type === 'text' ? 'text' : `a ${one}`);
      }
      return { ...collectionOf(n, one, many), ...(mixed ? { mixed } : {}) };
    }
  }
}

/** The value type of each collection of points' drawable (D54 §1). */
const POINT_TYPES: Partial<Record<DrawableKind, DrawnType>> = {
  point: 'point',
  'point-set': 'points',
  'parametric-curve': 'curve',
  'parametric-region': 'region',
};

function none(reason: string): Inferred {
  return { drawable: { kind: 'none', reason } };
}

// ---------------------------------------------------------------------------
// Points, point sets and parametric curves (D54 §1)

type PointsStatement = Extract<ElaboratedStatement<Capable>, { form: 'points' }>;

function failed(
  phase: 'type' | 'resolve',
  message: string,
  range: readonly [number, number] | undefined,
  code: MistakeCode | ProblemCode
): Inferred {
  return {
    drawable: { kind: 'none', reason: message },
    problem: {
      severity: 'error',
      phase,
      message: writtenAs(message),
      ...(range ? { range: [range[0], range[1]] } : {}),
      ...problemCode(code),
    },
  };
}

/** A limit of the implementation (D55 §2, ticket 1336): `not-supported`. */
function limited(
  id: LimitId,
  detail?: string,
  phase: 'type' | 'resolve' = 'type',
  instead?: string,
  range?: readonly [number, number]
): Inferred {
  const { message, ...problem } = limitProblem(id, detail, instead);
  return failed(phase, message, range, problem);
}

/** The view's axes a node reads (not a set's own parameters). */
function viewAxesRead(node: Node<Capable>, view: View): SymbolId[] {
  return axesOf(node.ann.rate).filter(a => view.axes.includes(a));
}

/** What to write today for `(y, -x)`, a vector field: the grid of segments that shows it. */
function vectorField(
  element: readonly Node<Capable>[],
  [x, y]: readonly string[],
  view: View
): string {
  const field = `(${element.map(e => nodeText(e, view.symbols)).join(', ')})`;
  // A long field is left for the person to put in.
  const written = field.length <= 40 && !field.includes('…') ? field : `(-${y}, ${x})`;
  return (
    `draw a grid of segments, \`{ segment((${x}, ${y}), (${x}, ${y}) + 0.1*${written}) ` +
    `: ${x} in -5..5, ${y} in -5..5 }\``
  );
}

/**
 * An element's problem, or its `PointExpr`. `inSet` names the collection
 * that holds it (`set` or `list`); `widen` says a real member is read as
 * a complex number, because another member is complex (D53 §1, D52 §3).
 */
function pointExpr(
  element: readonly Node<Capable>[],
  view: View,
  inSet: 'set' | 'list' | false,
  cellId?: string,
  widen = false
): { ok: PointExpr } | { problem: Inferred } {
  for (const c of element) {
    const axes = viewAxesRead(c, view);
    if (axes.length > 0) {
      // The axis as written in this cell, when it is (ticket 1341).
      let range: [number, number] | undefined;
      const seen = new Set<NodeId>();
      const visit = (n: Node<Capable>) => {
        if (range || seen.has(n.id)) return;
        seen.add(n.id);
        const r = n.origin.range;
        if (n.op === 'ref' && axes.includes(n.symbol) && r && n.origin.cellId === cellId) {
          range = [r[0], r[1]];
        }
        children(n).forEach(visit);
      };
      visit(c);
      const names = view.axes
        .filter(a => element.some(e => viewAxesRead(e, view).includes(a)))
        .map(a => name(view, a));
      const limit = (id: LimitId, detail?: string, instead?: string) =>
        limited(id, detail, 'resolve', instead, range);
      const problem = inSet
        ? limit('set-over-axes', undefined, giveRanges(names))
        : element.length === 2 && names.length === 2
          ? limit('vector-field', undefined, vectorField(element, names, view))
          : limit('field-of-points', `this point reads ${names.join(' and ')}`);
      // `(x, x^2)`: the curve, when the pair is the cell (D68, ticket 1430).
      const own = view.axes.some((id, k) => id !== view.viewAxes[k]);
      const curve =
        inSet || own || names.length !== 1 || cellId === undefined
          ? undefined
          : curveFix(view.sources.get(cellId) ?? '', names[0]);
      if (curve && problem.problem) problem.problem.fixes = [curve.fix];
      return { problem };
    }
  }
  if (element.length === 2) {
    const [x, y] = element;
    for (const c of element) {
      if (c.ann.type === 'boolean') {
        return {
          problem: failed(
            'type',
            `a point's coordinates are numbers, and \`${nodeText(c, view.symbols)}\` is true or false`,
            undefined,
            'number-needed'
          ),
        };
      }
      // A `partial` coordinate is drawn where it is real (D30 §4).
      if (c.ann.type === 'complex' && realnessIn(c, view) !== 'partial') {
        return {
          problem: failed(
            'type',
            `a point's coordinates are real, and \`${nodeText(c, view.symbols)}\` is complex; ` +
              'take its `re(…)`, or write one complex number in place of the pair',
            undefined,
            'complex-value'
          ),
        };
      }
    }
    return { ok: { x: x.id, y: y.id } };
  }
  const [w] = element;
  // One implicit widening, real to complex (tickets 2105, 2686): in a view
  // with a complex plane a real member is a point on the real axis.
  if (w.ann.type !== 'complex' && !(widen && w.ann.type === 'real')) {
    return {
      problem: failed(
        'type',
        `a ${inSet || 'set'}'s member is a point \`(x, y)\` or a complex number, and ` +
          `\`${nodeText(w, view.symbols)}\` is ${w.ann.type === 'boolean' ? 'true or false' : 'real'}`,
        undefined,
        'mixed-members'
      ),
    };
  }
  if (!view.complexPlane) {
    return {
      problem: failed('type', noPlane(w, view), undefined, 'complex-value'),
    };
  }
  return { ok: { complex: w.id } };
}

/**
 * `0 <= t <= 2 * pi` for a continuous parameter (`<` at an open end,
 * D53 §3, ticket 1338), `k in 0..6..1` for a stepped one.
 */
function parameterText(p: PointsStatement['bindings'][number], view: View): string {
  const text = (n: Node<Capable>) => nodeText(n, view.symbols);
  const n = name(view, p.symbol);
  const clause = p.written ?? p.over;
  if (clause !== undefined) return clause;
  if (p.values) return `${n} = ${p.values.map(text).join(', ')}`;
  return p.step
    ? `${n} in ${text(p.start)}..${text(p.end)}..${text(p.step)}`
    : `${text(p.start)} ${p.openStart ? '<' : '<='} ${n} ${p.openEnd ? '<' : '<='} ${text(p.end)}`;
}

/**
 * Each parameter as written, a paired one (ticket 1347) with the one it
 * steps with: `(P[0], P[1]) = (1, 0), (2, 0)`.
 */
function parametersText(
  bindings: readonly PointsStatement['bindings'][number][],
  view: View
): string[] {
  const text = (n: Node<Capable>) => nodeText(n, view.symbols);
  const out: string[] = [];
  bindings.forEach((b, i) => {
    if (b.paired) return;
    const group = [b];
    for (let j = i + 1; j < bindings.length && bindings[j].paired; j++) {
      // The position beside them, for a style that reads it (ticket 2539).
      if (name(view, bindings[j].symbol) !== '@index') group.push(bindings[j]);
    }
    if (group.length === 1 || !b.values) {
      out.push(parameterText(b, view));
      return;
    }
    // A name over a list of tuples (ticket 2231) is written once, `p`.
    const names = b.tuple ?? `(${group.map(g => name(view, g.symbol)).join(', ')})`;
    const rows = b.values.map((_, k) => {
      const numbers = group.map(g => text(g.values![k]));
      return b.shape ? b.shape.replace(/·/g, () => numbers.shift()!) : `(${numbers.join(', ')})`;
    });
    out.push(`${names} = ${rows.join(', ')}`);
  });
  return out;
}

function joinWords(items: readonly string[]): string {
  return items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** The slider and host names a node reads, for reasons. */
function readNames(nodes: readonly Node<Capable>[], view: View): string[] {
  const out = new Set<string>();
  for (const n of nodes) {
    const rate = n.ann.rate;
    if (rate.kind !== 'constant') {
      for (const s of rate.reads) {
        // The window's corners are read through `view(u, v)` (ticket 1301).
        const read = view.symbols.get(s);
        // `pointer`'s parts are read through `pointer` (ticket 1391).
        out.add(
          read.kind === 'host' && read.name.startsWith('view.')
            ? 'the view'
            : read.kind === 'host' && read.name.startsWith('pointer.')
              ? 'pointer'
              : read.name
        );
      }
    }
  }
  return [...out].sort();
}

/**
 * A collection's reason (D54 §2, ticket 1900): its type in words, with
 * its members' count where known, what they range over and what it
 * follows. It words the value, so a list written out, a named list and a
 * comprehension that make one value give one reason, apart from the
 * names they mention.
 */
function collectionReason(
  stmt: PointsStatement | DrawingStatement,
  words: (ordered: boolean) => string,
  members: readonly Node<Capable>[],
  view: View
): string {
  const ordered = stmt.lifted?.ordered ?? stmt.ordered === true;
  let over = '';
  if (stmt.lifted) {
    over = `, ${stmt.lifted.per}`;
  } else {
    const continuous = parametersText(
      stmt.bindings.filter(b => b.continuous),
      view
    );
    const stepped = parametersText(
      stmt.bindings.filter(b => !b.continuous),
      view
    );
    if (continuous.length > 0) over += ` over ${joinWords(continuous)}`;
    if (stepped.length > 0) over += `, one per ${joinWords(stepped)}`;
  }
  const bound = new Set(stmt.bindings.map(b => name(view, b.symbol)));
  const ranges = stmt.bindings.flatMap(bindingNodes);
  const moves = readNames([...members, ...ranges], view).filter(m => !bound.has(m));
  const follows = moves.length > 0 ? `; it follows ${joinWords(moves)}` : '';
  return `${words(ordered)}${over}${follows}`;
}

function points(stmt: PointsStatement, view: View, cellId?: string): Inferred {
  const inSet = stmt.shape === 'tuple' ? false : stmt.ordered ? 'list' : 'set';
  // A real number is a point on the real axis, alone or beside any other
  // (tickets 2105, 2097, 2686).
  const widen =
    view.complexPlane || stmt.elements.some(e => e.length === 1 && e[0].ann.type === 'complex');
  const elements: PointExpr[] = [];
  for (const element of stmt.elements) {
    const e = pointExpr(element, view, inSet, cellId, widen);
    if ('problem' in e) return e.problem;
    elements.push(e.ok);
  }

  const params = setParameters(stmt.bindings, view);
  if ('problem' in params) return params.problem;
  const parameters = params.ok;

  const components = stmt.elements.flat();

  if (stmt.shape === 'tuple') {
    const moves = readNames(components, view);
    const reason =
      moves.length > 0
        ? `a point (a pair of real values that follow ${joinWords(moves)})`
        : 'a point (a pair of real numbers)';
    return { drawable: { kind: 'point', element: elements[0], reason } };
  }
  // Listed members or one member over stepped parameters: the fast
  // path's input, not a difference in the value (ticket 1900).
  if (stmt.shape === 'finite-set') {
    const n = elements.length;
    const reason = collectionReason(
      stmt,
      o => collectionWords(o, n, 'point', 'points'),
      components,
      view
    );
    return { drawable: { kind: 'point-set', elements, parameters: [], reason } };
  }

  const element = elements[0];
  const continuous = parameters.filter(p => p.continuous);
  const stepped = parameters.filter(p => !p.continuous);
  if (continuous.length === 0) {
    const n = steppedTotal(parameters, view, stmt.omit);
    return {
      drawable: {
        kind: 'point-set',
        elements: [element],
        parameters,
        reason: collectionReason(
          stmt,
          o => collectionWords(o, n, 'point', 'points'),
          components,
          view
        ),
      },
    };
  }
  if (continuous.length === 1) {
    const along = continuous[0].symbol;
    const n = steppedTotal(parameters, view, stmt.omit);
    const reason = collectionReason(
      stmt,
      o => (stepped.length === 0 ? 'a curve' : collectionWords(o, n, 'curve', 'curves')),
      components,
      view
    );
    return {
      drawable: {
        kind: 'parametric-curve',
        element,
        parameters,
        along,
        reason,
      },
    };
  }
  // D54 §1: two intervals name every point of a region, the image of
  // the parameter rectangle (ticket 1356). Its coordinate lines are two
  // families, each written with one parameter stepped (ticket 1355).
  const [first, second] = continuous;
  return {
    drawable: {
      kind: 'parametric-region',
      element,
      parameters,
      along: [first.symbol, second.symbol],
      reason: `a region, the image of ${joinWords(
        stmt.bindings.filter(b => b.continuous).map(b => parameterText(b, view))
      )}`,
    },
  };
}

// ─── flow (D46) ──────────────────────────────────────────────────────

/** `flow`'s state names as a tuple, `(x, y)`, or the complex variable, `z`. */
function stateText(flow: FlowForm<Capable>, view: View): string {
  if (flow.text.state) return flow.text.state;
  return `(${flow.state.map(s => name(view, s)).join(', ')})`;
}

/**
 * A cell whose value is `flow(F, p, t)`, or a collection of them (D52 §8,
 * D46 V7): its slots' rules, which need types and rates, and the
 * drawable with its reason.
 */
function trajectory(stmt: PointsStatement, flow: FlowForm<Capable>, view: View): Inferred {
  const params = setParameters(stmt.bindings, view);
  if ('problem' in params) return params.problem;
  const parameters = params.ok;
  const bound = new Set(parameters.map(p => p.symbol));
  const range = flow.range;
  const fail = (phase: 'type' | 'resolve', message: string, code: MistakeCode) =>
    failed(phase, message, range, code);
  const readsAxes = (axes: readonly SymbolId[]) =>
    limited(
      'flow-reads-axes',
      `it reads ${joinWords(axes.map(a => name(view, a)))}`,
      'resolve',
      undefined,
      range
    );
  const text = (n: Node<Capable>) => nodeText(n, view.symbols);

  // The time: a parameter of the set, or one value for the whole cell.
  const time = flow.time;
  const timeParameter =
    time.op === 'ref' && bound.has(time.symbol) ? (time.symbol as SymbolId) : undefined;
  if (timeParameter === undefined) {
    if (time.ann.type !== 'real') {
      const what = time.ann.type === 'boolean' ? 'true or false' : 'complex';
      return fail('type', FLOW_MESSAGES.timeNotReal(text(time), what), 'wrong-argument');
    }
    const axes = viewAxesRead(time, view);
    if (axes.length > 0) {
      return readsAxes(axes);
    }
  }

  // The field: real, in the moving state.
  const scalar = scalarFieldProblem(
    flow,
    flow.field[0],
    `\`${flow.text.field}\``,
    flow.state.map(s => name(view, s)).join(', ')
  );
  if (scalar) return fail('type', scalar.message, 'flow-field');
  for (const c of flow.field) {
    if (c.ann.type === 'boolean') return fail('type', FLOW_MESSAGES.field, 'flow-field');
    if (c.ann.type === 'complex' && realnessIn(c, view) !== 'partial') {
      return fail('type', FLOW_MESSAGES.fieldNotReal(text(c)), 'flow-field');
    }
  }

  // The start: a point (or as long as the state) that does not read the
  // axes. One that reads the time is not a trajectory (`trajectoryOf`).
  const startAxes = flow.start.flatMap(c => viewAxesRead(c, view));
  if (startAxes.length > 0) {
    return readsAxes(startAxes);
  }
  const two = flow.state.length === 2;
  const start = pointExpr(
    two ? flow.start : [flow.start[0], flow.start[1] ?? flow.start[0]],
    view,
    false
  );
  if ('problem' in start) return start.problem;
  // What is drawn of the state (ticket 1347).
  const project = flow.project;
  if (project) {
    for (const c of project) {
      if (c.ann.type === 'boolean') return fail('type', FLOW_MESSAGES.field, 'flow-field');
      const axes = viewAxesRead(c, view);
      if (axes.length > 0) {
        return readsAxes(axes);
      }
    }
  }
  const restless =
    project !== undefined &&
    timeParameter !== undefined &&
    project.some(c => axesOf(c.ann.rate).includes(timeParameter));

  const expr: FlowExpr = {
    field: flow.field.map(c => c.id),
    state: flow.state,
    start: start.ok,
    ...(two ? {} : { begin: flow.start.map(c => c.id) }),
    ...(project ? { project: project.map(c => c.id) } : {}),
    ...(restless ? { restless: true as const } : {}),
    time: time.id,
    ...(timeParameter !== undefined ? { timeParameter } : {}),
  };
  const timeParam = parameters.find(p => p.symbol === timeParameter);
  const output: 'point' | 'points' | 'curves' =
    parameters.length === 0 ? 'point' : timeParam?.continuous ? 'curves' : 'points';

  // The reasons (D54 §2).
  const drawn = project ? `, drawn as (${project.map(text).join(', ')})` : '';
  const solution = `the solution of ${stateText(flow, view)}′ = ${flow.text.field} from ${flow.text.start}${drawn}`;
  const stepped = stmt.bindings.filter(b => b.step && b.symbol !== timeParameter);
  const family =
    stepped.length > 0 ? `, one per value of ${joinWords(parametersText(stepped, view))}` : '';
  const moves = readNames([...flowNodes(flow), ...stmt.bindings.flatMap(bindingNodes)], view);
  const follows = moves.length > 0 ? `; it follows ${joinWords(moves)}` : '';
  let reason: string;
  if (output === 'point') {
    reason = `the point ${solution} reaches at t = ${text(time)}${follows}`;
  } else if (output === 'points') {
    const at =
      timeParam !== undefined
        ? ` at ${parameterText(stmt.bindings.find(b => b.symbol === timeParameter)!, view)}${family}: one point per value`
        : `${family}, at t = ${text(time)}: one point per value`;
    reason = `${solution}${at}${follows}`;
  } else {
    const b = stmt.bindings.find(x => x.symbol === timeParameter)!;
    // A constant end is one point of its constraint, folded or not.
    const known = (n: Node<Capable>): number | undefined => {
      if (n.op === 'literal') return typeof n.value === 'number' ? n.value : undefined;
      const r = n.ann.rate.kind === 'constant' ? n.ann.constraint?.real : undefined;
      return r && r.min.value === r.max.value && Number.isFinite(r.min.value)
        ? r.min.value
        : undefined;
    };
    const lo = known(b.start);
    const hi = known(b.end);
    const way =
      typeof lo === 'number' && typeof hi === 'number'
        ? lo < 0 && hi > 0
          ? 'forward and backward'
          : hi <= 0 && lo < 0
            ? 'backward'
            : 'forward'
        : 'forward or backward';
    reason =
      `${solution}${family}, over ${parameterText(b, view)}: integrated ${way} from t = 0 ` +
      `(adaptive Runge–Kutta, relative error 10⁻⁶)${follows}`;
  }
  return {
    drawable: {
      kind: 'trajectory',
      flow: expr,
      parameters,
      output,
      ...(output === 'curves' && timeParameter !== undefined ? { along: timeParameter } : {}),
      reason,
    },
  };
}

/** A set's parameters, or the problem with a range: its ends are real and, today, one value for the whole set. */
function setParameters(
  bindings: readonly SetBinding<Capable>[],
  view: View
): { ok: SetParameter[] } | { problem: Inferred } {
  const parameters: SetParameter[] = [];
  for (const b of bindings) {
    for (const end of bindingNodes(b)) {
      if (end.ann.type !== 'real') {
        return {
          problem: failed(
            'type',
            `a range's ends and step are real numbers, and \`${nodeText(end, view.symbols)}\` is ${end.ann.type === 'complex' ? 'complex' : 'true or false'}`,
            undefined,
            end.ann.type === 'complex' ? 'complex-value' : 'number-needed'
          ),
        };
      }
      if (end.ann.rate.kind === 'sample') {
        const names = joinWords(axesOf(end.ann.rate).map(a => name(view, a)));
        return {
          problem: limited('field-of-points', `a set's range reads ${names}`),
        };
      }
    }
    parameters.push({
      symbol: b.symbol,
      continuous: b.continuous === true,
      start: b.start.id,
      end: b.end.id,
      ...(b.step ? { step: b.step.id } : {}),
      ...(b.openStart ? { openStart: true as const } : {}),
      ...(b.openEnd ? { openEnd: true as const } : {}),
      ...(b.values ? { values: b.values.map(v => v.id) } : {}),
      ...(b.paired ? { paired: true as const } : {}),
      ...(b.written !== undefined ? { written: b.written } : {}),
      ...(b.over !== undefined ? { over: b.over } : {}),
      ...(b.tuple !== undefined ? { tuple: b.tuple } : {}),
    });
  }
  return { ok: parameters };
}

// ─── Drawings (D34) ──────────────────────────────────────────────────

type DrawingStatement = Extract<ElaboratedStatement<Capable>, { form: 'drawing' }>;

/** The axes problem for a drawing argument (D34 §5), through definitions too. */
function drawingAxes(nodes: readonly Node<Capable>[], view: View): Inferred | undefined {
  for (const n of nodes) {
    const axes = viewAxesRead(n, view);
    if (axes.length > 0) {
      const names = joinWords(axes.map(a => name(view, a)));
      return limited('field-of-points', DRAWING_MESSAGES.axes(names), 'resolve');
    }
  }
  return undefined;
}

/** A position argument (D34 §2): two real coordinates, or one number in the complex plane. */
function drawingPosition(
  element: readonly Node<Capable>[],
  view: View,
  what: string
): { ok: PointExpr } | { problem: Inferred } {
  if (element.length === 2) {
    for (const c of element) {
      if (c.ann.type === 'boolean') {
        return {
          problem: failed(
            'type',
            `${what}'s coordinates are numbers, and \`${nodeText(c, view.symbols)}\` is true or false`,
            undefined,
            'number-needed'
          ),
        };
      }
      if (c.ann.type === 'complex' && realnessIn(c, view) !== 'partial') {
        return {
          problem: failed(
            'type',
            `${what}'s coordinates are real, and \`${nodeText(c, view.symbols)}\` is complex; ` +
              'take its `re(…)`, or write one complex number in place of the pair',
            undefined,
            'complex-value'
          ),
        };
      }
    }
    return { ok: { x: element[0].id, y: element[1].id } };
  }
  const [w] = element;
  if (w.ann.type === 'boolean') {
    return {
      problem: failed(
        'type',
        `${what} is a point \`(x, y)\` or a number, and \`${nodeText(w, view.symbols)}\` is true or false`,
        undefined,
        'number-needed'
      ),
    };
  }
  // A number on its own is a point of the complex plane (D52 §3), a real
  // one on the real axis.
  if (!view.complexPlane)
    return { problem: failed('type', noPlane(w, view), undefined, 'complex-value') };
  return { ok: { complex: w.id } };
}

/** One call's arguments as a `DrawingExpr`, or its problem. */
function drawingExpr(
  call: DrawingCall<Capable>,
  view: View
): { ok: DrawingExpr } | { problem: Inferred } {
  const table = isDrawingKind(call.kind) ? DRAWING_CONSTRUCTORS[call.kind] : undefined;
  const swept = call.kind === 'curve' || call.kind === 'region';
  const positions: PointExpr[] = [];
  const reals: NodeId[] = [];
  let content: string | undefined;
  let template: Pick<DrawingExpr, 'parts' | 'holes' | 'texts'> | undefined;
  let vertices: SetParameter[] | undefined;
  const sets: VertexSet[] = [];
  let padded = false;
  for (const [i, arg] of call.args.entries()) {
    switch (arg.slot) {
      case 'string':
        content = arg.value;
        if (arg.holes && arg.parts) {
          for (const h of arg.holes) {
            if (h.ann.type === 'boolean') {
              return {
                problem: failed(
                  'type',
                  `${DRAWING_MESSAGES.placeholderType}, and ${nodeText(h, view.symbols)} is a boolean`,
                  h.origin.range,
                  'placeholder-value'
                ),
              };
            }
          }
          template = {
            parts: arg.parts,
            holes: arg.holes.map(h => h.id),
            ...(arg.texts ? { texts: arg.texts } : {}),
          };
        }
        break;
      case 'position': {
        const what =
          call.kind === 'segment'
            ? i === 0
              ? "a segment's start"
              : "a segment's end"
            : 'a position';
        const p = drawingPosition(arg.element, view, what);
        if ('problem' in p) return p;
        positions.push(p.ok);
        break;
      }
      case 'real': {
        const n = arg.node;
        const what = call.kind === 'circle' ? "a circle's radius" : `${table?.usage}'s argument`;
        if (n.ann.type === 'boolean') {
          return {
            problem: failed(
              'type',
              `${what} is a real number, not a boolean`,
              undefined,
              'number-needed'
            ),
          };
        }
        if (n.ann.type === 'complex' && realnessIn(n, view) !== 'partial') {
          return {
            problem: failed(
              'type',
              `${what} is a real number, and ${nodeText(n, view.symbols)} is complex`,
              undefined,
              'complex-value'
            ),
          };
        }
        reals.push(n.id);
        break;
      }
      case 'points': {
        const params = setParameters(arg.bindings, view);
        if ('problem' in params) return params;
        padded ||= arg.padded === true;
        if (arg.shape === 'set-builder') {
          vertices = [...(vertices ?? []), ...params.ok];
          sets.push({ at: positions.length, parameters: params.ok.length });
        }
        for (const e of arg.elements) {
          const p = drawingPosition(
            e,
            view,
            swept
              ? `a point of the ${call.kind}`
              : `${call.kind === 'line' ? 'point' : 'vertex'} ${positions.length + 1} of the ${call.kind}`
          );
          if ('problem' in p) return p;
          positions.push(p.ok);
        }
        break;
      }
    }
  }
  // A line through fewer than two points draws nothing (D68 L1).
  const min = call.kind === 'line' ? 0 : (table?.vertices?.min ?? 0);
  if (!vertices && positions.length < min) {
    const one = call.args.length === 1;
    return {
      problem: failed(
        'type',
        `a polygon needs at least ${min} vertices; ${one ? 'this set has' : 'these are'} ${positions.length}`,
        undefined,
        'wrong-argument'
      ),
    };
  }
  return {
    ok: {
      ...(content !== undefined ? { content } : {}),
      ...template,
      positions,
      reals,
      ...(swept ? { parameters: vertices } : vertices ? { vertices, sets } : {}),
      ...(call.members !== undefined ? { members: call.members } : {}),
      ...(padded ? { padded: true as const } : {}),
    },
  };
}

/** `(0, 1)`, or a complex position as written: `exp(2 * pi * i / 3)`. */
function positionText(p: PointExpr, view: View): string {
  const text = (id: NodeId) => nodeText(view.node(id), view.symbols);
  if ('complex' in p) return text(p.complex);
  // `view(u, v)` as written (ticket 1301).
  const x = viewFraction(view.node(p.x), view.symbols);
  const y = viewFraction(view.node(p.y), view.symbols);
  if (x?.axis === 0 && y?.axis === 1) {
    return `view(${nodeText(x.of, view.symbols)}, ${nodeText(y.of, view.symbols)})`;
  }
  return `(${text(p.x)}, ${text(p.y)})`;
}

/** Whether `p` is the break between two lines or rings of one call. */
function isBreak(kind: 'line' | 'polygon', p: PointExpr, view: View): boolean {
  const at = (id: NodeId) => {
    const n = view.node(id);
    return n.op === 'literal' && Object.is(n.value, breakPoint(kind));
  };
  return 'complex' in p ? at(p.complex) : at(p.x) && at(p.y);
}

/** What one drawing is, for its reason (D34 §6). */
function drawingPhrase(kind: DrawingKind, d: DrawingExpr, view: View): string {
  const pos = (k: number) => positionText(d.positions[k], view);
  switch (kind) {
    case 'text':
      return `text at ${pos(0)}`;
    case 'tex':
      return `a TeX formula at ${pos(0)}`;
    case 'circle':
      return `a circle with center ${pos(0)} and radius ${nodeText(view.node(d.reals[0]), view.symbols)}`;
    case 'segment':
      return `a segment from ${pos(0)} to ${pos(1)}`;
    case 'line':
    case 'polygon': {
      const [one, vertex, many] =
        kind === 'line' ? ['a line', 'a point', 'points'] : ['a polygon', 'a vertex', 'vertices'];
      const breaks = d.positions.filter(p => isBreak(kind, p, view)).length;
      if (breaks > 0) {
        return kind === 'line' ? `${breaks + 1} lines` : `a polygon with ${breaks + 1} rings`;
      }
      if (d.vertices && d.sets) {
        const vertices = d.vertices;
        let from = 0;
        const swept = d.sets.map(({ at, parameters }) => {
          const own = vertices.slice(from, (from += parameters));
          return `${vertex} at ${pos(at)} for each ${joinWords(own.map(p => parameterIdText(p, view)))}`;
        });
        const at = new Set(d.sets.map(s => s.at));
        const single = d.positions.map((_, k) => k).filter(k => !at.has(k));
        if (single.length === 0) return `${one} with ${joinWords(swept)}`;
        const others = `${single.length === 1 ? vertex : many} at ${joinWords(single.map(pos))}`;
        return `${one} with ${swept.join(', ')}, and ${others}`;
      }
      const n = d.positions.length;
      return `${one} with ${n} ${n === 1 ? vertex.slice(2) : many}`;
    }
  }
}

/** `k in 1..5..1`, from a `SetParameter`. */
function parameterIdText(p: SetParameter, view: View): string {
  const text = (id: NodeId) => nodeText(view.node(id), view.symbols);
  const n = name(view, p.symbol);
  return p.step !== undefined
    ? `${n} in ${text(p.start)}..${text(p.end)}..${text(p.step)}`
    : `${n} in [${text(p.start)}, ${text(p.end)}]`;
}

/** The drawable of each kind of drawing in a collection of several. */
const PART_KINDS: Readonly<Record<MemberKind, PartKind>> = {
  text: 'text',
  line: 'line',
  circle: 'circle',
  polygon: 'polygon',
  segment: 'segment',
  tex: 'tex',
  point: 'point-set',
  curve: 'parametric-curve',
  region: 'parametric-region',
};

/** How many members of a collection `drawings` are. */
const drawnCount = (drawings: readonly DrawingExpr[]): number =>
  drawings.reduce((n, d) => n + (d.members ?? 1), 0);

function drawing(stmt: DrawingStatement, view: View): Inferred {
  const kind = stmt.elements.map(c => c.kind).find(isDrawingKind)!;
  // A placeholder is one number for the whole text (ticket 0469); a
  // definition that reads the axes is caught here, a direct axis by resolve.
  const holes = stmt.elements.flatMap(c => c.args.flatMap(a => holeNodes(a)));
  for (const h of holes) {
    const read = viewAxesRead(h, view);
    if (read.length > 0) {
      const names = joinWords(read.map(a => name(view, a)));
      return limited('field-of-points', DRAWING_MESSAGES.placeholderAxes(names), 'resolve');
    }
  }
  // Bound parameters may vary; reading the axes is a limit (D34 §5).
  const axes = drawingAxes(
    stmt.elements.flatMap(c => c.args.flatMap(a => argNodes(a))),
    view
  );
  if (axes) return axes;
  const params = setParameters(stmt.bindings, view);
  if ('problem' in params) return params.problem;
  const kinds = [...new Set(stmt.elements.map(c => c.kind))];
  const mixed = kinds.length > 1;
  const drawings: DrawingExpr[] = [];
  for (const call of stmt.elements) {
    const d = drawingExpr(call, view);
    if ('problem' in d) return d.problem;
    drawings.push(mixed ? { ...d.ok, kind: PART_KINDS[call.kind] } : d.ok);
  }
  // A polygon whose vertices are a set is a sweep of its own; beside
  // drawings of other kinds it has no stage yet (ticket 1374).
  if (mixed && drawings.some(d => d.sets)) return limited('drawing-kinds-mixed');
  const roots = [...stmt.elements.flatMap(c => c.args.flatMap(a => argNodes(a))), ...holes];
  let reason: string;
  if (stmt.shape === 'call') {
    const moves = readNames(roots, view);
    // One of several, chosen when it runs (ticket 2056).
    reason =
      drawings.length === 1
        ? drawingPhrase(kind, drawings[0], view)
        : `${kinds.map(k => drawnWords(k).one).join(' or ')}, the one chosen`;
    if (moves.length > 0) reason += `; it follows ${joinWords(moves)}`;
  } else {
    // A collection (ticket 1900): listed or stepped members are one value.
    const n =
      params.ok.length === 0 ? drawnCount(drawings) : steppedTotal(params.ok, view, stmt.omit);
    const [one, many] = mixed ? ['drawing', 'drawings'] : DRAWING_NOUNS[kind];
    const words = kinds.map(k => (isDrawingKind(k) ? DRAWING_NOUNS[k][1] : drawnWords(k).many));
    const which = mixed ? ` (${joinWords(words)})` : '';
    reason = collectionReason(stmt, o => collectionWords(o, n, one, many) + which, roots, view);
  }
  const partial = roots.filter(n => n.ann.type === 'complex' && realnessIn(n, view) === 'partial');
  const info =
    partial.length > 0
      ? {
          problem: {
            severity: 'info' as const,
            phase: 'type' as const,
            code: 'partly-drawn' as const,
            message: partial.map(n => partialInfo('partial', n, view).problem!.message).join('; '),
          },
        }
      : {};
  return {
    drawable: {
      kind,
      drawings,
      parameters: params.ok,
      ...(mixed ? { kinds: kinds.map(k => PART_KINDS[k]) } : {}),
      reason,
    },
    ...info,
  };
}

/** A content argument's placeholder expressions (ticket 0469). */
function holeNodes(arg: DrawingCall<Capable>['args'][number]): Node<Capable>[] {
  return arg.slot === 'string' ? [...(arg.holes ?? [])] : [];
}

/** A drawing argument's nodes, without the ranges of a vertex set. */
function argNodes(arg: DrawingCall<Capable>['args'][number]): Node<Capable>[] {
  switch (arg.slot) {
    case 'string':
      return [];
    case 'position':
      return [...arg.element];
    case 'real':
      return [arg.node];
    case 'points':
      return arg.elements.flat();
  }
}

// ─── Realness (D30 §4, ticket 0213) ──────────────────────────────────

function realnessIn(node: Node<Capable>, view: View): Realness {
  return realnessOf(node, { symbols: view.symbols, definition: s => view.definitions.get(s) });
}

/** The reason's suffix for a drawing of a `partial` value. */
function whereReal(realness: Realness): string {
  return realness === 'partial' ? ', drawn where it is real' : '';
}

/**
 * D30 §7: a real drawing of a `partial` value gets one `type` `info`
 * naming the calls that may leave their real domain. A drawing that reads
 * a `partial` value in ℝ (D30 P3, ticket 0211: `asin(sqrt(x))`,
 * `sqrt(x) > 1`) gets the same `info`, naming where.
 */
function partialInfo(realness: Realness, node: Node<Capable>, view: View): { problem?: Problem } {
  const ctx = { symbols: view.symbols, definition: (s: SymbolId) => view.definitions.get(s) };
  const text = (n: Node<Typed>) => nodeText(n, view.symbols);
  const projected = projections(node, ctx).map(n => {
    const read = (n.ann.project ?? []).map(i => `\`${text(children(n)[i])}\``).join(' and ');
    if (n.op === 'compare') return `\`${text(n)}\` is false where ${read} is not real`;
    // ℝ cell (D30 §5): a ℂ definition is read in ℝ, real where it is real.
    if (view.real)
      return `\`${text(n)}\` reads ${read} in ℝ, so it is not drawn where ${read} is not real`;
    const fn = n.op === 'call' ? view.symbols.get(n.fn).name : text(n);
    return `\`${fn}\` has no complex implementation, so \`${text(n)}\` is computed in ℝ and is not drawn where ${read} is not real`;
  });
  if (realness !== 'partial' && projected.length === 0) return {};
  const sources = realness !== 'partial' ? [] : nonRealSources(node, ctx);
  const named = sources.map(n => {
    const fn =
      n.op === 'call'
        ? view.symbols.get(n.fn).name
        : n.op === 'sum'
          ? 'add'
          : n.op === 'product'
            ? 'multiply'
            : n.op === 'power'
              ? 'pow'
              : undefined;
    return nonRealPhrase(text(n), fn, children(n), view.registry);
  });
  // A call written twice is named once.
  const phrases = [...new Set(named)];
  // Where a source is not real, so is the value, unless a non-strict
  // parent (`^2`, `re`, `exp`) can make it real again (ticket 0211).
  const dropped = sources.every(n => strictPath(node, n, ctx.definition));
  const what =
    realness !== 'partial'
      ? ''
      : phrases.length === 0
        ? `\`${text(node)}\` may not be real; those points are not drawn`
        : dropped
          ? `${phrases.join('; ')}; those points are not drawn`
          : `${phrases.join('; ')}; \`${text(node)}\` is drawn where it is real`;
  const message = [what, ...projected].filter(m => m !== '').join('; ');
  return { problem: { severity: 'info', phase: 'type', message, code: 'partly-drawn' } };
}

/**
 * What an undefined value of a display property means (D38 §2): the
 * sample is not drawn (`line-width`, a field's `-opacity`), or the
 * cascade's next value applies (every other number property). Ticket
 * 0520 moves this to the plot's `DISPLAY_PROPERTIES` declaration; until
 * then it is read from the name.
 */
function undefinedEnding(property: string, drawing: string): string {
  // A set's element (tickets 0540, 0581), read as the plot declares it
  // (ticket 0520): an undefined `-line-width` leaves the element out.
  const element = SET_ELEMENT[drawing];
  if (element !== undefined) {
    if (property.endsWith('line-width')) return `there the ${element} is not drawn`;
    // A line fades out there (ticket 2266).
    if (property === 'line-opacity') return 'there the line is not drawn';
    return 'there the inherited value applies';
  }
  if (NOT_DRAWN.has(property)) {
    return `there the ${drawing === 'field' ? 'field' : 'curve'} is not drawn`;
  }
  return 'there the inherited value applies';
}

/** The properties whose undefined value leaves a curve or a field undrawn (D47 names). */
const NOT_DRAWN: ReadonlySet<string> = new Set([
  'line-width',
  'scalar-field-contour-width',
  // Ticket 2266 (D58 P3).
  'line-opacity',
  'scalar-field-opacity',
  'complex-field-opacity',
]);

/** A set's element, by the drawing `sampleOver` names (tickets 0540, 0581). */
const SET_ELEMENT: Readonly<Record<string, string>> = {
  'point set': 'point',
  'set of lines': 'line',
  'set of circles': 'circle',
  'set of polygons': 'polygon',
  'set of segments': 'segment',
  'set of texts': 'text',
};

/**
 * D38 §6: the `info` for a per-sample display expression that is
 * `partial`: the calls that may not be real, and what the property's
 * undefined value does there. Null when the expression is real.
 */
function partialDisplayInfo(
  stmt: ElaboratedStatement<Capable>,
  owner: string,
  property: string,
  drawing: string,
  view: View,
  source: string | undefined
): string | null {
  if (stmt.form !== 'expression') return null;
  return partialNodeInfo(
    stmt.body,
    owner,
    property,
    view,
    source,
    undefinedEnding(property, drawing)
  );
}

/** `node` as the property `property` of `owner` writes it, where it is its own text. */
function writtenText(
  n: Node<Typed>,
  owner: string,
  property: string,
  source: string | undefined,
  view: View
): string {
  const { range, cellId, inlinedFrom } = n.origin;
  return source !== undefined && range && cellId === displayCellId(owner, property) && !inlinedFrom
    ? source.slice(range[0], range[1])
    : nodeText(n, view.symbols);
}

/**
 * `partialDisplayInfo` for one number, a property's body or a color's
 * leaf: what is not real, then `ending`, what the property does there.
 */
function partialNodeInfo(
  node: Node<Capable>,
  owner: string,
  property: string,
  view: View,
  source: string | undefined,
  ending: string
): string | null {
  if (realnessIn(node, view) !== 'partial') return null;
  const ctx = { symbols: view.symbols, definition: (s: SymbolId) => view.definitions.get(s) };
  // As the property is written, where the node is its own text.
  const text = (n: Node<Typed>) => writtenText(n, owner, property, source, view);
  const sources = nonRealSources(node, ctx);
  const named = sources.map(n => {
    const fn =
      n.op === 'call'
        ? view.symbols.get(n.fn).name
        : n.op === 'sum'
          ? 'add'
          : n.op === 'product'
            ? 'multiply'
            : n.op === 'power'
              ? 'pow'
              : undefined;
    return nonRealPhrase(text(n), fn, children(n), view.registry);
  });
  // A call written twice is named once.
  const phrases = [...new Set(named)];
  if (phrases.length === 0) return `\`${property}\` may not be real; ${ending}`;
  // Through a non-strict parent (`^2`, `re`) the value may be real again
  // where a source is not (D30 §2): then it is undefined where it is not real.
  return sources.every(n => strictPath(node, n, ctx.definition))
    ? `${phrases.join('; ')}; ${ending}`
    : `${phrases.join('; ')}; where \`${text(node)}\` is not real, ${ending.slice('there '.length)}`;
}

/** The reason's suffix for a drawing of a cell computed in ℝ (D30 §5). */
export const COMPUTED_IN_REAL =
  "computed in ℝ: values outside a function's real domain are not drawn";

/**
 * ADR D30 §5, §7 (ticket 0212): a drawing of a cell computed in ℝ says so
 * in its reason, and gets one `info` naming the calls whose arguments may
 * leave the real domain ("`sqrt(x)` is undefined in ℝ where its argument
 * is outside [0, ∞)"), the ℝ wording of a `partial` drawing's info. The
 * calls are the cell's own (and any user function inlined into it); a
 * definition it reads by reference is that definition's cell's business.
 */
function computedInReal(
  inferred: Inferred,
  stmt: ElaboratedStatement<Capable>,
  view: View
): Inferred {
  if (!view.real || inferred.drawable.kind === 'none') return inferred;
  const drawable = {
    ...inferred.drawable,
    reason: `${inferred.drawable.reason}; ${COMPUTED_IN_REAL}`,
  } as Drawable;
  const text = (n: Node<Typed>) => nodeText(n, view.symbols);
  const phrases: string[] = [];
  const seen = new Set<NodeId>();
  const visit = (n: Node<Capable>) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    children(n).forEach(visit);
    const sig = n.ann.match?.signature;
    const domain = sig?.realDomain;
    if (!domain || n.op === 'ref' || n.op === 'literal') return;
    const kids = children(n);
    // A ℂ definition read in ℝ (`project`) is its real part.
    const constraints = kids.map(k => {
      const c = k.ann.constraint ?? unboundedConstraint();
      return k.ann.type === 'complex' ? createConstraint(c.real, pointRange(0)) : c;
    });
    if (realDomainStatus(domain, constraints) === 'inside') return;
    const fn = n.op === 'call' ? view.symbols.get(n.fn).name : n.op === 'power' ? 'pow' : undefined;
    const phrase = nonRealPhrase(text(n), fn, kids, view.registry, true);
    if (!phrases.includes(phrase)) phrases.push(phrase);
  };
  for (const root of statementRoots(stmt)) visit(root);
  const own =
    phrases.length > 0 ? `computed in ℝ: ${phrases.join('; ')}; those points are not drawn` : '';
  const prior = inferred.problem;
  if (prior && prior.severity !== 'info') return { ...inferred, drawable };
  const message = [own, prior?.message ?? ''].filter(m => m !== '').join('; ');
  if (message === '') return { ...inferred, drawable };
  return {
    ...inferred,
    drawable,
    problem: { severity: 'info', phase: 'type', message, code: 'partly-drawn' },
  };
}

/** D30 §4, §7: a real drawing of a value whose imaginary part is never 0. */
function neverReal(lead: string, node: Node<Capable>, view: View, sides = false): Inferred {
  const text = nodeText(node, view.symbols);
  const imag = node.ann.constraint?.imag;
  const point = imag && imag.min.value === imag.max.value ? imag.min.value : undefined;
  const why =
    point !== undefined ? `its imaginary part is always ${point}` : 'its imaginary part is never 0';
  const reason = `${lead} \`${text}\` is never real (${why})`;
  const said = sides
    ? `nothing is drawn: the sides of this equation are never equal, as \`${text}\` is never real (${why})`
    : undefined;
  return {
    drawable: { kind: 'none', reason },
    problem: {
      severity: 'error',
      phase: 'type',
      message: writtenAs(said ?? `nothing is drawn: ${lead} \`${text}\` is never real (${why})`),
      code: 'never-real',
    },
  };
}

/**
 * D30 §7 for points: a coordinate that is `partial` is drawn where it is
 * real, and the cell gets the same `info` as a curve. Only when the
 * statement has no other problem.
 */
function pointsInfo(stmt: PointsStatement, view: View): { problem?: Problem } | undefined {
  const coordinates = stmt.elements.filter(e => e.length === 2).flat();
  const partial = coordinates.filter(c => realnessIn(c, view) === 'partial');
  if (partial.length === 0) return undefined;
  const infos = partial.map(c => partialInfo('partial', c, view).problem!.message);
  return {
    problem: { severity: 'info', phase: 'type', message: infos.join('; '), code: 'partly-drawn' },
  };
}
