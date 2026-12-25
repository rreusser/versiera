/**
 * Phase 4: elaborate (docs/compiler.md §2.4, §3).
 *
 * Builds the fresh, immutable IR tree that annotation phases attach to.
 *
 * - Calls to user functions are inlined at every call site, arguments
 *   substituted for parameters. Free names in the body keep the symbols
 *   `resolve` gave them, so inlining never captures (parameters are
 *   distinct `SymbolId`s). Ported from `planner/inlining` over symbols
 *   instead of names; it does not import it. Equal calls under one
 *   written call share one body (ticket 2600).
 * - Value definitions are not inlined: a use stays a `ref`, and the body
 *   is elaborated once into `definitions`.
 * - Node ids come from one counter, in `order`, so they are deterministic
 *   for a given input.
 *
 * - Structure is resolved here (epic 1330's strategy, ticket 1341). Every
 *   expression elaborates to a `Value`: a scalar node, a tuple of scalar
 *   nodes (D52 §3), a collection (D53), a drawing (D52 §7), a string
 *   (D52 §6) or a color (D40 C1). A definition of a structured value is inlined where it is
 *   read, and a collection read where one value is expected is lifted
 *   (D53 §7). Every phase after this one sees only scalar nodes.
 *
 * - A cell's value is lowered to the statement its stages consume (D54
 *   §1): `points` for a point or a collection of points (with `flow` when
 *   the element is `flow(F, p, t)`, D52 §8), `drawing` for a drawing or a
 *   collection of drawings (each call's arguments in the constructor's
 *   slots, D34 §2), `tuple` or `collection` for a value with no drawing,
 *   and `expression` or `relation` (with a `family` when it is lifted)
 *   otherwise.
 *
 * Errors here are `resolve` diagnostics (O8); a `type` error where the
 * program has no meaning (D52 §1); and a `not-supported` limit where it is
 * meaningful but not supported yet (D55 §2, `limits.ts`). A cell that fails
 * is excluded, along with every cell that depends on it (one warning
 * each).
 */

import { createDerivatives } from './elaborate/derivatives.js';
import { createRoots } from './elaborate/roots.js';
import { createFits } from './elaborate/fits.js';
import { createColors } from './elaborate/colors.js';
import { createStrings } from './elaborate/strings.js';
import {
  arithmetic,
  constant,
  literal,
  make,
  originOf,
  pickNode,
  replaceNodes,
} from './elaborate/nodes.js';
import type { Body } from './elaborate/nodes.js';
import { newPass, bare, writtenIn, describeArgument } from './elaborate/context.js';
import {
  componentAt,
  componentCount,
  componentsOf,
  describeCurve,
  describePoints,
  describeValue,
  drawingCalls,
  inShapeOf,
  isPair,
  keyed,
  memberOf,
  plural,
  shapeText,
  tupleOf,
  tupleType,
  LIST_MAX,
  scalarValue,
} from './elaborate/values.js';
import {
  argString,
  holeNode,
  holeTexts,
  isLiveHole,
  isTextHole,
  type Place,
  placesOf,
  stringArg,
} from './elaborate/text.js';
import {
  ElaborationError,
  NotDrawn,
  TooDeep,
  limitError,
  misplaced,
  notApplicable,
  tooDeep,
  typeError,
} from './elaborate/errors.js';
import type {
  Collection,
  ColorValue,
  ContinuousCollection,
  DrawingValue,
  FamilyParts,
  FiniteCollection,
  Hole,
  ScalarValue,
  StringValue,
  TextHole,
  TupleValue,
  Value,
} from './elaborate/values.js';
import type {
  Argument,
  Context,
  DisplayFits,
  Drawn,
  Found,
  FunctionValue,
  LiftScope,
  Lifted,
  Local,
} from './elaborate/context.js';
import { dependsOnError } from './name-messages.js';
import { nodeText } from './node-text.js';
import { FORMAT_MESSAGES } from './number-format.js';
import type {
  AST,
  BindingNode,
  RangeNode,
  CallExpressionNode,
  IndexNode,
  FunctionDefinitionNode,
  ReduceNode,
  SetBuilderNode,
} from '../parser/ast.js';
import {
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isCallExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isProductNode,
  isRangeNode,
  isFiniteSetNode,
  isPointFormNode,
  isSetBuilderNode,
  isIndexNode,
  isContinuousBinding,
  createRealNode,
  isReduceNode,
  isTupleNode,
  isSumNode,
  isValueNode,
  isTemplateNode,
  isBindingNode,
  isDefinitionClause,
  isDestructureNode,
  isPatternClause,
  patternNames,
  BindingNode as BindingClass,
  ComparisonNode as ComparisonClass,
  IdentifierNode as IdentifierClass,
  LogicalAndNode as LogicalAndClass,
  LogicalOrNode as LogicalOrClass,
  PowerNode as PowerClass,
  ProductNode as ProductClass,
  RangeNode as RangeClass,
  SetBuilderNode as SetBuilderClass,
  SumNode as SumClass,
  IdentifierNode,
  TupleNode,
  setRange,
} from '../parser/ast.js';
import { isBooleanValue, isComplexValue, isRealValue, isStringValue } from '../values/main.js';
import { drawingUsed, type DrawingKind } from './drawings.js';
import { DRAWING_CONSTRUCTORS, breakPoint, isDrawingKind } from './drawings.js';
import { FLOW_MESSAGES } from './flow.js';
import {
  ITERATE_MESSAGES,
  STATE_NUMBERS_MAX,
  WRITTEN_STEPS_MAX,
  isIterateName,
  type IterateName,
} from './iterate.js';
import { APPLY_NAME, isDerivativeName } from './derivative.js';
import { VIEW_HOSTS, VIEW_MESSAGES } from './view.js';
import { CONDITIONAL_MESSAGES, CONDITIONAL_USAGE } from './conditional.js';
import type { ColorTree } from './color.js';
import {
  COLOR_FUNCTIONS,
  COLOR_MESSAGES,
  colorLeaves,
  firstColorLeaf,
  isColorFunctionName,
} from './color.js';
import { FIT_MESSAGES, isFitFunctionName, isMeasureName } from './fit.js';
import { parseCssColor } from '../color/css.js';
import type { Diagnostic, Fix, PhaseResult, SourceRange } from './input.js';
import { BOOLEAN_HOSTS, POINTER_HOSTS } from './input.js';
import { textIndex } from './editable.js';
import { giveRanges } from './limits.js';
import { isOverflow } from './overflow.js';
import { NESTING_MAX } from '../parser/codes.js';
import { type OperationRegistry, isFourierName } from '@versiera/mathlib';
import { mapChildren } from '../parser/map-children.js';
import { serialize } from '../parser/serialize.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import type {
  InlinedFrom,
  ComparisonOperator,
  ConditionalOrigin,
  DrawingArg,
  DrawingCall,
  Coordinate,
  ElaboratedStatement,
  Family,
  FamilyBinding,
  FlowForm,
  Node,
  NodeId,
  Origin,
  PairedLengths,
  PointElement,
  Program,
  Reducer,
  SetBinding,
} from './ir.js';
import {
  children,
  depthOf,
  indexNodes,
  longChain,
  payloadOf,
  pickList,
  pickMembers,
  statementRoots,
  readsSymbol,
  walkNodes,
} from './ir.js';
import type { OrderedProgram } from './order.js';
import { createInterpreter } from './fold.js';
import { INNER_MEMBERS, SHAPE_MEMBERS, type ShapeRequest, type ValueShape } from './cell-value.js';
import { displayOwner, noValueMessage } from './display.js';
import type { ResolvedCell } from './resolve.js';
import type {
  CollectionFunction,
  Scalar,
  Symbol as SymbolDef,
  SymbolId,
  SymbolTable,
} from './symbols.js';
import {
  createSymbolTable,
  drawnValueId,
  elementIndexId,
  elementIndexParameterId,
  symbolId,
} from './symbols.js';
import { REDUCE_MAX, stepCount } from './type.js';

/** How a cell that draws no value is named in rule 3's message (D40 C5, ticket 1313). */
function drawnPhrase(stmt: ElaboratedStatement<object> | undefined): string {
  switch (stmt?.form) {
    case 'relation':
      return 'an implicit curve';
    case 'points':
      if (stmt.flow) return 'a trajectory';
      if (stmt.shape === 'tuple') return 'a point';
      return stmt.bindings.some(b => b.continuous) ? 'a parametric curve' : 'a set of points';
    case 'drawing': {
      const kind = stmt.elements[0]?.kind ?? 'drawing';
      const many = kind === 'text' ? 'texts' : `${kind}s`;
      return stmt.shape === 'call' ? `a ${kind}` : `a set of ${many}`;
    }
    case 'shader':
      return 'a shader cell';
    default:
      return 'this cell';
  }
}

/**
 * A function inlined inside another counts as this many levels, about what
 * its body is made of: the result is measured too, once it is built.
 */
const CALL_LEVELS = 2;

/** A range whose step is 0 (D53 §2: an error; tickets 1340, 1370, 1369). */
export const ZERO_STEP =
  "a range's step is 0, so it never reaches its end; write a step other than 0";

/** The most members `compile` and `evaluate` compute one by one (ticket 2826). */
const COMPUTED_MEMBERS_MAX = 10_000;

/** Vertices of a `polygon` or a `line`: a drawing call's `points` argument. */
type PointsArg = Extract<DrawingArg<object>, { slot: 'points' }>;

type StrokeKind = 'line' | 'polygon';

/** How a message speaks of what `line` and `polygon` take. */
const STROKE_WORDS: Readonly<
  Record<StrokeKind, { does: string; example: string; vertices: string; part: string }>
> = {
  line: {
    does: 'joins points',
    example: 'line((0, 0), (1, 1))',
    vertices: 'points',
    part: 'line',
  },
  polygon: {
    does: 'goes round its vertices',
    example: 'polygon((0, 0), (1, 0), (0, 1))',
    vertices: 'vertices',
    part: 'ring',
  },
};

/** The key of the members of the lifted collection keyed `outer`, where they are collections (ticket 1381). */
class MemberKey {
  constructor(readonly outer: unknown) {}
}

/** A level of a pattern that does not fit the value it reads. */
interface Mismatch {
  pattern: TupleNode;
  value: Value;
  path: readonly number[];
}

/**
 * Where `v` is not what `pattern` reads (D52 §3, ticket 1911): a tuple
 * with as many components as the pattern has entries, at every level. An
 * entry that expects a tuple where there is a number is named before a
 * count that differs: `((a, b), n)` of `(1, 2, 3)` is a flat tuple read
 * as a nested one.
 */
function mismatch(
  pattern: TupleNode,
  value: Value,
  path: readonly number[] = []
): Mismatch | undefined {
  if (value.kind !== 'tuple') return { pattern, value, path };
  const parts = componentsOf(value);
  const inner = pattern.elements.flatMap((e, k) =>
    isTupleNode(e) && k < parts.length ? [mismatch(e, parts[k], [...path, k])] : []
  );
  const number = inner.find(m => m?.value.kind === 'scalar');
  if (number) return number;
  if (parts.length !== pattern.elements.length) return { pattern, value, path };
  return inner.find(m => m !== undefined);
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

/** `the second component of the first component of t`. */
const partText = (path: readonly number[], whole: string): string =>
  path.reduce(
    (of, k) => (ORDINALS[k] ? `the ${ORDINALS[k]} component of ${of}` : `component ${k} of ${of}`),
    whole
  );

/** `pattern` with the level at `path` replaced. */
function replaceAt(pattern: AST, path: readonly number[], by: AST): AST {
  if (path.length === 0 || !isTupleNode(pattern)) return by;
  const [k, ...rest] = path;
  return new TupleNode(pattern.elements.map((e, j) => (j === k ? replaceAt(e, rest, by) : e)));
}

/** ``write 3 names, such as `(a, b, u)` ``, keeping the entries `pattern` has. */
function writeNames(pattern: TupleNode, n: number): string {
  const count = `write ${n} name${n === 1 ? '' : 's'}`;
  if (n > 5) return count;
  const taken = patternNames(pattern).map(p => p.name.name);
  const more = ['u', 'v', 'w', 's', 't'].filter(name => !taken.includes(name));
  const entries = [...pattern.elements.map(e => serialize(e)), ...more].slice(0, n);
  return `${count}, such as \`(${entries.join(', ')}${n === 1 ? ',' : ''})\``;
}

const joinAnd = (words: readonly string[]): string =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;

/** `(1, 2)` as `a 2-tuple`, a number as `a number`: for type messages. */
/** A function as its call is written, `f(u, v)`; the bare name where a parameter is a pattern. */
function usageOf(name: string, params: readonly { readonly name: string }[]): string {
  const names = params.map(p => p.name);
  return names.every(n => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(n))
    ? `${name}(${names.join(', ')})`
    : name;
}

/** The fix that makes a set written here a list: its braces become brackets. */
function asList(ast: AST): Fix[] {
  const set = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (!set.range || !(isFiniteSetNode(set) || isSetBuilderNode(set))) return [];
  const [a, b] = set.range;
  return [
    {
      title: 'Write it as a list, `[…]`',
      edits: [
        { range: [a, a + 1], text: '[' },
        { range: [b - 1, b], text: ']' },
      ],
    },
  ];
}

/** A round step that gives an interval of this length from 20 to 200 members. */
function roundStep(length: number): number {
  return length > 0 && Number.isFinite(length)
    ? Number((10 ** Math.floor(Math.log10(length / 20))).toPrecision(1))
    : 0.1;
}

export function elaborate(
  ordered: OrderedProgram,
  registry?: OperationRegistry,
  request?: ShapeRequest,
  maxNesting = NESTING_MAX
): PhaseResult<Program<object>> {
  const diagnostics: Diagnostic[] = [];
  // `resolve`'s symbols, and the index symbols lifting makes (ticket 1345).
  const fresh = new Map<SymbolId, SymbolDef>();
  const symbols: SymbolTable = {
    get: id => fresh.get(id) ?? ordered.symbols.get(id),
    all: () => ordered.symbols.all(),
  };
  let counter = 0;
  const alloc = () => ++counter as NodeId;
  /** Ids of the nodes built to check a function with placeholder arguments: negative, never planned. */
  let dryCounter = 0;
  /**
   * Coordinates of points written as arguments (ticket 0612), → their
   * text; or a `view(u, v)` fraction, → its text and the refusal when it
   * is not real (ticket 1301).
   */
  const coordinates = new Map<NodeId, Coordinate>();
  /** The program's table of texts (ticket 2391), with those this phase adds. */
  const texts = [...(ordered.texts ?? [])];
  /** Whether the window's corners are in scope, for `view(u, v)` (ticket 1301). */
  const hasHosts = (() => {
    const ids = new Set(VIEW_HOSTS.map(name => symbolId(`host:${name}`)));
    return ordered.symbols.all().filter(s => ids.has(s.id)).length === ids.size;
  })();

  const cellsById = new Map(ordered.cells.map(c => [c.id, c]));
  const functionCell = new Map<SymbolId, { cell: ResolvedCell; def: FunctionDefinitionNode }>();
  for (const cell of ordered.cells) {
    if (cell.form?.kind !== 'function-definition' || !cell.defines || !cell.ast) continue;
    const top = isExpressionStatementNode(cell.ast) ? cell.ast.expression : cell.ast;
    if (isFunctionDefinitionNode(top)) functionCell.set(cell.defines, { cell, def: top });
  }

  /** The constructor a call names, when `ast` is a call of a drawing (D34 §1). */
  const drawingKindOf = (ast: AST, ctx: Context): DrawingKind | undefined => {
    const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
    if (!isCallExpressionNode(inner)) return undefined;
    const symbol = ctx.cell.bindings.get(inner.callee);
    if (!symbol || ctx.subst.has(symbol)) return undefined;
    const s = symbols.get(symbol);
    return s.kind === 'language-function' && isDrawingKind(s.name) ? s.name : undefined;
  };

  // ---- Values (ticket 1341) -------------------------------------------

  /** Tuple-valued definitions, inlined where they are read (as functions are). */
  const tupleDefs = new Map<SymbolId, { cell: ResolvedCell; body: AST }>();
  /** `(u, v) := p`: each name is a component of the tuple `p`, inlined. */
  const componentDefs = new Map<
    SymbolId,
    { cell: ResolvedCell; body: AST; path: readonly number[] }
  >();
  const complexView = ordered.view.complex !== null && ordered.view.axes.length >= 2;
  const library = (name: string): SymbolId | undefined =>
    symbols.all().find(s => s.kind === 'library-function' && s.name === name)?.id;

  const ix = arithmetic(library);

  /** `x + y i` from the components of a 2-tuple (D52 §3). */
  const asComplex = (items: readonly Node<object>[], ast: AST, ctx: Context): Node<object> => {
    const truth = items.find(c => isBooleanNode(c));
    if (truth) {
      throw typeError(
        `a point's coordinates are numbers, and \`${nodeText(truth, symbols)}\` is true or false`,
        ast,
        'number-needed'
      );
    }
    const origin = originOf(ctx, ast);
    const i = make({ op: 'literal', value: { re: 0, im: 1 } }, origin, ctx.alloc);
    const im = make({ op: 'product', terms: [i, items[1]] }, origin, ctx.alloc);
    return make({ op: 'sum', terms: [items[0], im] }, origin, ctx.alloc);
  };

  /** A tuple a function's parameter holds, read where a number is needed (D52 §3). */
  const convertible = (v: Value): v is TupleValue => isPair(v) && v.param === true && complexView;

  /**
   * The key of a lifted collection's members when they are themselves
   * collections (D53 §7, ticket 1381): each is lifted again, inside each
   * member of the outer one. One key per outer key, so a collection read
   * twice is one factor at every depth.
   */
  const memberKeys = new Map<unknown, MemberKey>();
  const memberKey = (outer: unknown): MemberKey => {
    let k = memberKeys.get(outer);
    if (!k) memberKeys.set(outer, (k = new MemberKey(outer)));
    return k;
  };

  /**
   * `v` where one value is expected (D53 §7, ticket 1345): a collection
   * is read once per member. The first pass records it and reads a
   * stand-in; later passes read the member they fixed. A member that is
   * itself a collection is read once per member again (ticket 1381).
   */
  const single = (v: Value, ast: AST, ctx: Context): Value => {
    if (v.kind !== 'collection' || !ctx.lift) return v;
    const written = serialize(bare(ast));
    if (v.curve) {
      const { how, fixes } = stepTheInterval(v, ast);
      throw typeError(
        `\`${written}\` is ${describeValue(v)}, and only separate members are read one by one; change the points inside its own brackets, or, for separate points, ${how}`,
        ast,
        'step-needed',
        fixes
      );
    }
    const key = v.key ?? ast;
    const { found, fixed } = ctx.lift;
    // A member that is a collection: lifted again, under its own key.
    const again = (m: Value): Value =>
      m.kind === 'collection' ? single({ ...m, key: memberKey(key) }, ast, ctx) : m;
    const m = fixed?.get(key);
    if (m) return again(m);
    if (!found) {
      throw limitError(
        'lifted-display',
        ast.range,
        `\`${written}\` is ${describeValue(v)} that the cell's value does not read`
      );
    }
    if (!found.has(key)) found.set(key, { c: v, ast, ctx });
    const c = found.get(key)!.c;
    if (c.items) {
      return again(c.items[0] ?? { kind: 'scalar', node: literal(NaN, ast, ctx) });
    }
    if (c.at) return again(c.at(literal(0, ast, ctx)));
    return { kind: 'scalar', node: literal(NaN, ast, ctx) };
  };

  /** `v` where a number is needed: a tuple is a `type` error, except a point as a complex number. */
  const asScalar = (w: Value, ast: AST, ctx: Context): Node<object> => {
    const v = single(w, ast, ctx);
    if (v.kind === 'scalar') return v.node;
    if (v.kind === 'collection') {
      // Every expression is lifted (D53 §7, ticket 1345): `single` has read a member.
      throw typeError(
        `\`${serialize(bare(ast))}\` is ${describeValue(v)}, where a number is needed`,
        ast,
        'number-needed'
      );
    }
    if (v.kind === 'drawing') {
      throw typeError(
        `\`${serialize(bare(ast))}\` is ${describeValue(v)}, and a drawing has no arithmetic`,
        ast,
        'drawing-arithmetic'
      );
    }
    if (v.kind === 'string') {
      throw typeError(
        `\`${serialize(bare(ast))}\` is a string, where a number is needed; the only string operators are +, == and !=`,
        ast,
        'number-needed'
      );
    }
    if (v.kind === 'color')
      throw typeError(COLOR_MESSAGES.notANumber(writtenIn(ast, ctx)), ast, 'number-needed');
    if (convertible(v)) return asComplex(v.numbers, ast, ctx);
    throw typeError(
      `\`${serialize(bare(ast))}\` is ${describeValue(v)}, where a number is needed`,
      ast,
      'number-needed'
    );
  };

  const elab = (ast: AST, ctx: Context): Node<object> => asScalar(value(ast, ctx), ast, ctx);

  /** A component of a tuple: a number or a tuple (D52 §3). */
  const component = (ast: AST, ctx: Context): ScalarValue | TupleValue => {
    const v = single(value(ast, ctx), ast, ctx);
    if (v.kind === 'scalar' || v.kind === 'tuple') return v;
    throw typeError(
      `a tuple's components are numbers or tuples; \`${serialize(bare(ast))}\` is ${describeValue(v)}`,
      ast,
      'wrong-argument'
    );
  };

  /**
   * The index of `p[k]` when it is written in place: a whole number from
   * 0 (D53 §5), or `undefined` when it is computed. A negative or
   * fractional constant is a `type` error.
   */
  const literalIndex = (ast: AST, owner: AST): number | undefined => {
    const k = bare(ast);
    const written = serialize(owner);
    if (isValueNode(k) && isRealValue(k.value)) {
      if (Number.isInteger(k.value.value) && k.value.value >= 0) return k.value.value;
      throw typeError(`\`${written}\`: an index is a whole number from 0`, owner, 'member-index');
    }
    const minusOne = (f: AST) => isValueNode(f) && isRealValue(f.value) && f.value.value === -1;
    if (
      isProductNode(k) &&
      k.factors.length === 2 &&
      minusOne(k.factors[0]) &&
      isValueNode(k.factors[1])
    ) {
      throw typeError(
        `\`${written}\`: an index counts from 0, so it is never negative; a list's last member is \`last(L)\``,
        owner,
        'member-index'
      );
    }
    return undefined;
  };

  /** `p[k]` (D52 §3, D53 §5): a component of a tuple, a member of a list; a complex number's are `re` and `im`. */
  const index = (ast: IndexNode, ctx: Context): Value => {
    // Indexing reads the collection itself: nothing lifts (D53 §7).
    const obj = closed(ast.object, ctx);
    let k = literalIndex(ast.index, ast);
    // Arithmetic on numbers known now (`L[12 * u + k]`, both bound to
    // members): the member itself, not a pick that lists them all (ticket
    // 2220). Off the indices it has no value, as when it runs.
    let computed: number | undefined;
    // The index, built once: built again where it is used, an index that
    // is itself an index was built 2^depth times (ticket 2742).
    let built: Node<object> | undefined;
    const indexNode = () => (built ??= elab(ast.index, ctx));
    if (k === undefined && !ctx.dry) {
      // An index bound to a member (`L[k]` with `k in 0..2`) is one by now.
      const n = indexNode();
      if (n.op === 'literal' && typeof n.value === 'number') {
        if (!Number.isInteger(n.value) || n.value < 0) {
          throw typeError(
            `\`${serialize(ast)}\`: an index is a whole number from 0`,
            ast,
            'member-index'
          );
        }
        k = n.value;
      } else computed = constant(n);
    }
    const within = (n: number) =>
      computed !== undefined && Number.isInteger(computed) && computed >= 0 && computed < n;
    // Written for a message alone: at each level of `L[0][0]…[0]` it was n² characters (ticket 2745).
    const name = () => serialize(bare(ast.object));
    if (obj.kind === 'collection') finiteOnly(obj, 'an index', ast, ast.object);
    if (obj.kind === 'collection') {
      if (!obj.ordered) {
        throw typeError(
          `\`${serialize(ast)}\`: \`${name()}\` is ${describeValue(obj)}, and a set has no order; write it as a list, \`[…]\``,
          ast,
          'no-order'
        );
      }
      const known = obj.items?.length ?? constant(obj.count);
      if (known !== undefined && obj.items && within(known)) return obj.items[computed!];
      if (k !== undefined && known !== undefined) {
        const n = known;
        if (k >= n) {
          throw typeError(
            n === 0
              ? `\`${serialize(ast)}\`: \`${name()}\` is empty`
              : `\`${serialize(ast)}\`: \`${name()}\` has ${n} member${n === 1 ? '' : 's'}, so its indexes are 0 to ${n - 1}`,
            ast,
            'member-index'
          );
        }
        if (obj.items) return obj.items[k];
      }
      // An index known only when it runs (ticket 1372): its member's
      // formula, `NaN` off the indices, or a pick of the members.
      const i = k !== undefined ? literal(k, ast, ctx) : indexNode();
      const m = memberAt(obj, i, ast, ctx);
      // A pick of members written out is `NaN` off its indices already.
      if (uniformMembers(obj)) return m;
      return obj.at || obj.pieces || known === undefined ? inRange(i, obj.count, m, ast, ctx) : m;
    }
    if (k === undefined) {
      // A function checked once with placeholder arguments (below).
      if (ctx.dry) return obj.kind === 'tuple' ? componentsOf(obj)[0] : obj;
      // A component chosen when it runs (ticket 1372), as a list's member.
      if (obj.kind === 'tuple') {
        const parts = componentsOf(obj);
        if (within(parts.length)) return parts[computed!];
        return pickValue(indexNode(), componentsOf(obj), ast, ctx);
      }
      const parts = complexView ? [library('re'), library('im')] : [];
      if (obj.kind === 'scalar' && parts.length === 2 && parts.every(p => p !== undefined)) {
        const items = parts.map(
          (fn): Value => ({
            kind: 'scalar',
            node: make({ op: 'call', fn: fn!, args: [obj.node] }, originOf(ctx, ast), ctx.alloc),
          })
        );
        return pickValue(indexNode(), items, ast, ctx);
      }
    }
    if (obj.kind === 'tuple' && k !== undefined) {
      const n = componentCount(obj);
      if (k >= n) {
        throw typeError(
          `\`${serialize(ast)}\`: \`${name()}\` is a ${tupleType(obj)}, so its indexes are 0 to ${n - 1}`,
          ast,
          'member-index'
        );
      }
      return componentsOf(obj)[k];
    }
    if (obj.kind === 'drawing' || obj.kind === 'string' || obj.kind === 'color') {
      throw typeError(
        `\`${serialize(ast)}\`: \`${name()}\` is ${describeValue(obj)}; a tuple or a list has members to index`,
        ast,
        'member-index'
      );
    }
    // A function checked once with placeholder arguments (below) does not
    // know what its parameters hold.
    if (ctx.dry) return obj;
    const fn = complexView && k !== undefined && k < 2 ? library(k === 0 ? 're' : 'im') : undefined;
    if (!fn || obj.kind !== 'scalar') {
      throw typeError(
        `\`${serialize(ast)}\`: \`${name()}\` is a number, and only a tuple has components`,
        ast,
        'member-index'
      );
    }
    return {
      kind: 'scalar',
      node: make({ op: 'call', fn, args: [obj.node] }, originOf(ctx, ast), ctx.alloc),
    };
  };

  // ---- Collections (ticket 1342, D53) ---------------------------------

  const liftSize = (total: number, most: number, ast: AST) =>
    limitError('lift-size', ast.range, `it has ${total} members, more than ${most}`);
  /** The most curves a family draws (ticket 1346). */
  const FAMILY_MAX = 1024;

  /** Collection definitions, inlined where they are read. */
  const collectionDefs = new Map<SymbolId, { cell: ResolvedCell; body: AST }>();

  // ---- A member by its index (ticket 1372) ------------------------------

  /**
   * Member `i` of values of one type (D53 §1), chosen when it runs: a
   * `pick` per number they hold. The general lookup by index (ticket
   * 1372): `L[k]` with a slider `k`, `join`'s parts, and a collection read
   * where its members have no formula.
   */
  const pickValue = (
    i: Node<object>,
    items: readonly Value[],
    ast: AST,
    ctx: Context,
    pickAll?: (nodes: readonly Node<object>[]) => Node<object>
  ): Value => {
    // The same index into the same members, written at the same place and
    // read under the same call, is one node (ticket 2735): `L[j]` under
    // `[ sum(L[j], j in 0..k) : k in 0..n - 1 ]` was built once a member,
    // n picks of n members each, and every phase after paid for n² operands.
    if (pickAll || ctx.dry) return pickValueAt(i, items, ast, ctx, pickAll);
    let kept = pickedValues.get(items);
    if (!kept) pickedValues.set(items, (kept = new Map()));
    const key = `${i.hash}|${ctx.cell.id}|${serialOf(ast)}|${serialOf(ctx.inlinedFrom)}|${serialOf(ctx.alloc)}`;
    const known = kept.get(key);
    if (known) return known;
    const v = pickValueAt(i, items, ast, ctx);
    // Numbers only: a picked collection has an index of its own, a new
    // one at each read.
    if (v.kind === 'scalar' || v.kind === 'tuple') kept.set(key, v);
    return v;
  };
  /**
   * The values `pickValue` keeps: by the members read (the array a named
   * list's value holds, the same at every read, ticket 2168), then by the
   * index's hash, the cell and the place it is written, the call it is
   * read under and what numbers the nodes.
   */
  const pickedValues = new WeakMap<readonly Value[], Map<string, Value>>();
  /**
   * Number `k` of each of `items` as one `list` node (ticket 2736), the
   * same node at every read: kept by the members (the array a named
   * list's value holds) and by what numbers the nodes. Its origin is the
   * first read's; a list reports nothing of its own.
   */
  const memberList = (
    items: readonly Value[],
    k: number,
    nodes: () => readonly Node<object>[],
    ast: AST,
    ctx: Context
  ): Node<object> => {
    let kept = memberLists.get(items);
    if (!kept) memberLists.set(items, (kept = new Map()));
    const key = `${k}|${serialOf(ctx.alloc)}`;
    let list = kept.get(key);
    if (!list) {
      list = make({ op: 'list', members: nodes() }, originOf(ctx, ast), ctx.alloc);
      kept.set(key, list);
    }
    return list;
  };
  const memberLists = new WeakMap<readonly Value[], Map<string, Node<object>>>();
  /**
   * Whether `items` are all numbers (or none), or all tuples of one type:
   * asked of a list once, where n reads of it each asked its n members.
   */
  const membersAlike = (items: readonly Value[]): 'scalar' | 'tuple' | undefined => {
    if (alikeMembers.has(items)) return alikeMembers.get(items);
    const [first] = items;
    const alike =
      first === undefined || items.every(m => m.kind === 'scalar')
        ? 'scalar'
        : first.kind === 'tuple' &&
            items.every(m => m.kind === 'tuple' && tupleType(m) === tupleType(first))
          ? 'tuple'
          : undefined;
    alikeMembers.set(items, alike);
    return alike;
  };
  const alikeMembers = new WeakMap<readonly Value[], 'scalar' | 'tuple' | undefined>();
  const serials = new WeakMap<object, number>();
  let lastSerial = 0;
  /** A number for an object, the same at every ask; 0 for none. */
  const serialOf = (o: object | undefined): number => {
    if (o === undefined) return 0;
    let n = serials.get(o);
    if (n === undefined) serials.set(o, (n = ++lastSerial));
    return n;
  };
  const pickValueAt = (
    i: Node<object>,
    items: readonly Value[],
    ast: AST,
    ctx: Context,
    pickOf?: (nodes: readonly Node<object>[]) => Node<object>
  ): Value => {
    const pickAll =
      pickOf ?? ((nodes: readonly Node<object>[]): Node<object> => pickNode(i, nodes, ast, ctx));
    // The members' numbers as one node, which every read of them at an
    // index picks from (ticket 2736). Written out in each read, `L[k - j]`
    // for n values of `k` was n picks of n members. Not a choice by a
    // condition, which is the pick of two members that the phases know
    // (§2.14), and not what a caller picks its own way.
    const asList = !pickOf && !ctx.dry && items.length >= 3 && !isBooleanNode(i);
    const members = (k: number, nodes: () => readonly Node<object>[]): Node<object> =>
      asList
        ? make(
            { op: 'pick', terms: [i, memberList(items, k, nodes, ast, ctx)] },
            originOf(ctx, ast),
            ctx.alloc
          )
        : pickAll(nodes());
    const [first] = items;
    const alike = membersAlike(items);
    if (alike === 'scalar') {
      return {
        kind: 'scalar',
        node: members(0, () => items.map(m => (m as { node: Node<object> }).node)),
      };
    }
    if (alike === 'tuple' && first.kind === 'tuple') {
      const ts = items as readonly TupleValue[];
      return inShapeOf(
        first,
        first.numbers.map((_, k) => members(k, () => ts.map(t => t.numbers[k])))
      );
    }
    if (first.kind === 'collection' && items.every(m => m.kind === 'collection')) {
      return pickCollection(i, items as readonly Collection[], ast, ctx, pickAll);
    }
    if (first.kind === 'string' && items.every(m => m.kind === 'string')) {
      return pickString(
        pickAll,
        items as readonly StringValue[],
        serialize(bare(ast)),
        originOf(ctx, ast),
        ctx
      );
    }
    if (first.kind === 'drawing' && items.every(m => m.kind === 'drawing')) {
      const d = pickDrawings(pickAll, items as readonly DrawingValue[], originOf(ctx, ast), ctx);
      if (d) return d;
    }
    if (items.every(m => m.kind === 'color')) {
      return pickColor(i, items as readonly ColorValue[], ast, ctx);
    }
    throw limitError('pick-member', ast.range, `\`${serialize(bare(ast))}\``);
  };

  /**
   * One of `strings`, chosen when it runs: where their text differs, a
   * text hole; where each has a number, the number picked. Strings with
   * placeholders in different places (ticket 1930) are lined up place by
   * place, so a long list of them has no more holes than its longest.
   */
  const pickString = (
    pickAll: (nodes: readonly Node<object>[]) => Node<object>,
    strings: readonly StringValue[],
    written: string,
    origin: Origin,
    ctx: Context
  ): StringValue => {
    const lit = (value: number) => make({ op: 'literal', value }, origin, ctx.alloc);
    const zero = lit(0);
    const split = strings.map(placesOf);
    const n = Math.max(...split.map(s => s.places.length));
    const parts: string[] = [''];
    const holes: Hole[] = [];
    const add = (h: Hole) => {
      holes.push(h);
      parts.push('');
    };
    /** Place `k` of each string, those that have one, their numbers written one way. */
    const addPlaces = (places: readonly (Place | undefined)[], format?: string) => {
      const shownNumber = (at: Node<object>): Hole => (format === undefined ? at : { at, format });
      if (places.some(p => p?.text && isLiveHole(p.text))) {
        // One is an editable string's (ticket 2391): each text is its
        // index in the program's table, and a number is an empty one
        // beside a text hole that says where the number shows.
        const text = (x: string | null) => lit(textIndex(texts, x ?? ''));
        const at = places.map(p => {
          if (!p?.text) return text('');
          if (isLiveHole(p.text)) return p.text.at;
          return make(
            { op: 'pick', terms: [p.text.at, ...p.text.of.map(text)] },
            origin,
            ctx.alloc
          );
        });
        add({ at: pickAll(at), of: 'live' });
        if (!places.some(p => p?.number)) return;
        const shown = places.map(p => {
          const t = p?.text;
          if (!p?.number || (t && !isTextHole(t))) return zero;
          if (!t) return lit(1);
          return make(
            { op: 'pick', terms: [t.at, ...t.of.map(x => lit(x === null ? 1 : 0))] },
            origin,
            ctx.alloc
          );
        });
        add({ at: pickAll(shown), of: ['', null] });
        add(shownNumber(pickAll(places.map(p => p?.number ?? zero))));
        return;
      }
      if (!places.every(p => p && !p.text)) {
        // Each one's texts after those of the ones before it; a number
        // is the text `null`, and a string with no placeholder here has ''.
        const of: (string | null)[] = [];
        const shared = new Map<string | null, Node<object>>();
        const one = (text: string | null) => {
          if (!shared.has(text)) shared.set(text, lit(of.push(text) - 1));
          return shared.get(text)!;
        };
        const at = places.map(p => {
          if (!p) return one('');
          if (!p.text) return one(null);
          const before = of.length;
          of.push(...(p.text as TextHole).of);
          return before === 0
            ? p.text.at
            : make({ op: 'sum', terms: [p.text.at, lit(before)] }, origin, ctx.alloc);
        });
        add({ at: pickAll(at), of });
      }
      if (places.some(p => p?.number))
        add(shownNumber(pickAll(places.map(p => p?.number ?? zero))));
    };
    for (let k = 0; k <= n; k++) {
      const literals = split.map(s => s.parts[k] ?? '');
      if (literals.every(x => x === literals[0])) parts[parts.length - 1] += literals[0];
      else {
        const of = [...new Set(literals)];
        const index = new Map(of.map((x, j) => [x, lit(j)]));
        add({ at: pickAll(literals.map(x => index.get(x)!)), of });
      }
      if (k === n) break;
      const places = split.map(s => s.places[k]);
      // Numbers `format` writes in different ways (ticket 2862) have a
      // hole for each way, and only the chosen string's is shown.
      const way = (p: Place | undefined) => (p?.number ? p.format : first?.format);
      const first = places.find(p => p?.number);
      const ways = [...new Set(places.map(way))];
      for (const w of ways)
        addPlaces(ways.length === 1 ? places : places.map(p => (way(p) === w ? p : undefined)), w);
    }
    if (!holes.some(isTextHole)) return { kind: 'string', parts, holes, written };
    const at = pickAll(strings.map((_, j) => lit(j)));
    return { kind: 'string', parts, holes, written, oneOf: { at, strings } };
  };

  /** Drawings of one kind whose arguments have one shape: each number picked; else undefined. */
  const pickDrawing = (
    pickAll: (nodes: readonly Node<object>[]) => Node<object>,
    calls: readonly DrawingCall<object>[],
    origin: Origin,
    ctx: Context
  ): DrawingCall<object> | undefined => {
    const [first] = calls;
    if (!calls.every(c => c.kind === first.kind && c.args.length === first.args.length)) {
      return undefined;
    }
    const args: DrawingArg<object>[] = [];
    for (let k = 0; k < first.args.length; k++) {
      const a = first.args[k];
      const all = calls.map(c => c.args[k]);
      if (a.slot === 'real') {
        args.push({ slot: 'real', node: pickAll(all.map(x => (x as typeof a).node)) });
        continue;
      }
      if (
        a.slot === 'position' &&
        all.every(x => x.slot === 'position' && x.element.length === a.element.length)
      ) {
        const ps = all as readonly (typeof a)[];
        args.push({
          slot: 'position',
          element: a.element.map((_, j) => pickAll(ps.map(x => x.element[j]))),
        });
        continue;
      }
      if (a.slot === 'string' && all.every(x => x.slot === 'string')) {
        const ss = (all as readonly (typeof a)[]).map(argString);
        args.push(stringArg(pickString(pickAll, ss, a.value, origin, ctx)));
        continue;
      }
      if (
        a.slot === 'points' &&
        a.shape === 'finite-set' &&
        all.every(
          x =>
            x.slot === 'points' &&
            x.shape === 'finite-set' &&
            x.elements.every(e => e.length === a.elements[0]?.length)
        )
      ) {
        const ps = all as readonly (typeof a)[];
        const longest = ps.reduce((m, x) => (x.elements.length > m.elements.length ? x : m), a);
        // A polygon leaves out a vertex that is not finite (D10), and a
        // line ends at one, so one with fewer vertices is filled up with
        // those (ticket 2539).
        const none = make({ op: 'literal', value: NaN }, origin, ctx.alloc);
        args.push({
          ...a,
          elements: longest.elements.map((e, j) =>
            e.map((_, c) => pickAll(ps.map(x => x.elements[j]?.[c] ?? none)))
          ),
          ...(ps.some(x => x.padded || x.elements.length < longest.elements.length)
            ? { padded: true as const }
            : {}),
        });
        continue;
      }
      return undefined;
    }
    return { ...first, args };
  };

  /**
   * `call` with no value: each of its numbers `none`, which draws nothing
   * (D10). Undefined for a polygon of a list with bindings.
   */
  const absent = (
    call: DrawingCall<object>,
    none: () => Node<object>
  ): DrawingCall<object> | undefined => {
    const args: DrawingArg<object>[] = [];
    for (const a of call.args) {
      if (a.slot === 'string') args.push(a);
      else if (a.slot === 'real') args.push({ slot: 'real', node: none() });
      else if (a.slot === 'position') {
        args.push({ slot: 'position', element: a.element.map(none) });
      } else if (a.shape === 'finite-set') {
        args.push({ ...a, elements: a.elements.map(e => e.map(none)) });
      } else return undefined;
    }
    return { ...call, args };
  };

  /**
   * One of `drawings`, chosen when it runs: one drawing whose numbers are
   * picked where their arguments line up, else one for each kind (or each
   * drawing, where those of a kind do not line up), without a value where
   * another is chosen.
   */
  const pickDrawings = (
    pickAll: (nodes: readonly Node<object>[]) => Node<object>,
    drawings: readonly DrawingValue[],
    origin: Origin,
    ctx: Context
  ): DrawingValue | undefined => {
    if (drawings.every(d => !d.others)) {
      const call = pickDrawing(
        pickAll,
        drawings.map(d => d.call),
        origin,
        ctx
      );
      if (call) return { kind: 'drawing', call };
    }
    const none = () => make({ op: 'literal', value: NaN }, origin, ctx.alloc);
    /** `members[j]` where drawing `j` is chosen, nothing where it has none. */
    const oneOf = (members: readonly (DrawingCall<object> | undefined)[]) => {
      const like = members.find(m => m !== undefined)!;
      const empty = absent(like, none);
      return (
        empty &&
        pickDrawing(
          pickAll,
          members.map(m => m ?? empty),
          origin,
          ctx
        )
      );
    };
    const calls = drawings.map(drawingCalls);
    const out: DrawingCall<object>[] = [];
    for (const kind of new Set(calls.flat().map(c => c.kind))) {
      const of = calls.map(cs => cs.filter(c => c.kind === kind));
      const most = Math.max(...of.map(cs => cs.length));
      for (let k = 0; k < most; k++) {
        const members = of.map(cs => cs.at(k));
        const together = oneOf(members);
        if (together) {
          out.push(together);
          continue;
        }
        for (const [j, m] of members.entries()) {
          const alone = m && oneOf(members.map((_, l) => (l === j ? m : undefined)));
          if (m && !alone) return undefined;
          if (alone) out.push(alone);
        }
      }
    }
    const [call, ...others] = out;
    return { kind: 'drawing', call, ...(others.length > 0 ? { others } : {}) };
  };

  /** Member `i` of collections of one type: its count and members picked. */
  const pickCollection = (
    i: Node<object>,
    cs: readonly Collection[],
    ast: AST,
    ctx: Context,
    pickAll: (nodes: readonly Node<object>[]) => Node<object>
  ): Collection => {
    const curve = pickCurve(cs, ast, ctx, pickAll, i);
    if (curve) return curve;
    if (!cs.every(hasMember))
      throw limitError('pick-member', ast.range, `\`${serialize(bare(ast))}\``);
    const counts = cs.map(c => constant(c.count));
    const n = counts[0];
    const same = n !== undefined && counts.every(m => m === n);
    const base = {
      kind: 'collection' as const,
      ordered: cs[0].ordered,
      count: same ? literal(n, ast, ctx) : pickAll(cs.map(c => c.count)),
      member: (cs.find(c => constant(c.count) !== 0) ?? cs[0]).member,
    };
    if (same && n <= LIST_MAX && cs.every(c => c.items)) {
      return {
        ...base,
        items: Array.from({ length: n }, (_, j) =>
          pickValue(
            i,
            cs.map(c => c.items![j]),
            ast,
            ctx,
            pickAll
          )
        ),
      };
    }
    const most = Math.max(...counts.map(m => m ?? Infinity));
    const isEmpty = (c: FiniteCollection) => constant(c.count) === 0;
    const at = (j: Node<object>) => {
      const members = cs.map(c => (isEmpty(c) ? undefined : memberAt(c, j, ast, ctx)));
      // An empty one has no member to read; any of the right shape will do.
      const like = members.find(m => m !== undefined)!;
      return pickValue(
        i,
        members.map(m => m ?? like),
        ast,
        ctx,
        pickAll
      );
    };
    return {
      ...base,
      ...(most <= LIST_MAX ? { most } : {}),
      at,
      ...(ctx.dry ? {} : { sweep: positions(base.count, at, ast, ctx) }),
    };
  };

  /**
   * One of several curves (ticket 1930): one parameter, whose ends are the
   * chosen curve's, and the chosen curve's element at it. Undefined unless
   * each is over one interval, all open at the same ends, with no condition.
   */
  const pickCurve = (
    cs: readonly Collection[],
    ast: AST,
    ctx: Context,
    pickAll: (nodes: readonly Node<object>[]) => Node<object>,
    i: Node<object>
  ): Collection | undefined => {
    const curves = cs.flatMap(c => (c.curve ? [c.curve] : []));
    const [first] = curves;
    if (!first || curves.length < cs.length) return undefined;
    const [t] = first.bindings;
    const alike = curves.every(({ bindings: [b, ...more], omit }) => {
      const open = b.openStart === t.openStart && b.openEnd === t.openEnd;
      return b.continuous && more.length === 0 && !omit && open;
    });
    if (!alike) return undefined;
    const read = (at: ReadonlyMap<SymbolId, Node<object>>): Value => {
      const here = at.get(t.symbol)!;
      const members = curves.map(c => c.read(new Map([...at, [c.bindings[0].symbol, here]])));
      return pickValue(i, members, ast, ctx, pickAll);
    };
    const own = make({ op: 'ref', symbol: t.symbol }, originOf(ctx, ast), ctx.alloc);
    const end = (of: (c: ContinuousCollection['curve']) => Node<object>) => {
      const ends = curves.map(of);
      const known = constant(ends[0]);
      const same = known !== undefined && ends.every(e => constant(e) === known);
      return same ? ends[0] : pickAll(ends);
    };
    return {
      kind: 'collection',
      ordered: cs[0].ordered,
      member: cs[0].member,
      curve: {
        bindings: [
          {
            ...t,
            start: end(c => c.bindings[0].start),
            end: end(c => c.bindings[0].end),
          },
        ],
        element: read(new Map([[t.symbol, own]])),
        read,
      },
    };
  };

  /** A collection read by position, to draw it: one index over its members. */
  const positions = (
    count: Node<object>,
    at: (j: Node<object>) => Value,
    ast: AST,
    ctx: Context
  ): NonNullable<Collection['sweep']> => {
    const { num, plus } = ix(ast, ctx);
    const symbol = freshIndex('k', ctx);
    return {
      symbol,
      element: at(make({ op: 'ref', symbol }, originOf(ctx, ast), ctx.alloc)),
      range: { start: num(0), end: plus(count, num(-1)), step: num(1) },
      per: `one per member of ${serialize(bare(ast))}`,
    };
  };

  /** A node of `c`, for where it was read: one that lists no members to get it. */
  const nodeOf = (c: Collection): Node<object> => {
    if (c.curve) return c.curve.bindings[0].start;
    return (c.stepped && c.family?.().bindings[0]?.start) || c.count;
  };

  /** A finite collection whose member `i` can be read when it runs (ticket 1372). */
  const hasMember = (c: Collection): c is FiniteCollection =>
    !c.curve &&
    (c.at !== undefined || c.items !== undefined || (c.pieces?.every(hasMember) ?? false));

  /**
   * The members of `c`, written out, as rows of numbers: one for a number,
   * one per component for tuples of one shape. Undefined for other members,
   * where one reads the axes (`y = [x^2, x]`, ticket 1364), which has no one
   * value to list, and where one may be complex, as the parameter a row is
   * written into is real: such a member is read by its index (`memberAt`).
   */
  const listedRows = (c: Collection): (readonly Node<object>[])[] | undefined => {
    const [first] = c.items ?? [];
    if (first?.kind !== 'scalar' && first?.kind !== 'tuple') return undefined;
    const shape = first.kind === 'tuple' ? tupleType(first) : undefined;
    const rows: (readonly Node<object>[])[] = [];
    for (const m of c.items!) {
      if (m.kind !== first.kind || (m.kind === 'tuple' && tupleType(m) !== shape)) return undefined;
      const row = m.kind === 'tuple' ? m.numbers : [(m as { node: Node<object> }).node];
      if (row.some(n => readsAxes(n) || mayBeComplex(n))) return undefined;
      rows.push(row);
    }
    return rows;
  };

  /**
   * `listedRows` of the numbers a collection of collections holds, at any
   * depth, in the order a lift inside each member reads them: `{1..10}`,
   * a set that holds one list, and `[[1, 2], [3]]`. Undefined when a
   * member at some level is neither such a collection nor a number.
   */
  const leafRows = (c: Collection): (readonly Node<object>[])[] | undefined => {
    const flat = listedRows(c);
    if (flat) return flat.every(r => r.length === 1) ? flat : undefined;
    if (!c.items || c.items.length === 0) return undefined;
    const rows: (readonly Node<object>[])[] = [];
    for (const m of c.items) {
      const inner = m.kind === 'collection' ? leafRows(m) : undefined;
      if (!inner) return undefined;
      rows.push(...inner);
    }
    return rows;
  };

  /**
   * Member `i` of a finite collection, `i` known only when it runs: its
   * formula, a pick of its members written out, or `join`'s part. Where
   * `i` is not one of its indices, read through `inRange`.
   */
  const memberAt = (c: Collection, i: Node<object>, ast: AST, ctx: Context): Value => {
    if (uniformMembers(c)) return pickValue(i, c.items!, ast, ctx);
    if (c.at) return c.at(i);
    if (c.items) return pickValue(i, c.items, ast, ctx);
    if (c.pieces && hasMember(c)) return joinAt(c.pieces, i, ast, ctx);
    // A curve is reported where it is read.
    throw new ElaborationError(
      'this collection has no member by index',
      ast.range,
      'resolve',
      'internal-error'
    );
  };

  /**
   * What a node reads, through definitions (ticket 2168): 2 where it reads
   * something that varies per sample (an axis, a parameter, an index), 1
   * where it reads only sliders, host values (`time`) and fitted numbers,
   * 0 where it is a constant.
   */
  type Reads = { rate: 0 | 1 | 2; bound?: ReadonlySet<SymbolId> };
  const bodyOfDefinition = (s: SymbolId) => definitions.get(s);
  const readRate = new Map<NodeId, Reads>();
  const readsOfNode = (n: Node<object>): Reads => {
    const known = readRate.get(n.id);
    if (known !== undefined) return known;
    if (n.op === 'ref') {
      for (const body of longChain(n, bodyOfDefinition))
        if (!readRate.has(body.id)) readsOfNode(body);
    }
    readRate.set(n.id, { rate: 2 }); // a cycle reads what it reads elsewhere
    let out: Reads = { rate: 0 };
    if (n.op === 'ref') {
      const s = fresh.get(n.symbol) ?? symbols.get(n.symbol);
      if (s.kind === 'host' || s.kind === 'fit') out = { rate: 1 };
      else if (s.kind === 'library-constant') out = { rate: 0 };
      else if (s.kind === 'bound') out = { rate: 0, bound: new Set([n.symbol]) };
      else if (s.kind === 'definition') {
        const body = s.slider ? undefined : definitions.get(n.symbol);
        out = s.slider ? { rate: 1 } : body ? readsOfNode(body) : { rate: 2 };
      } else out = { rate: 2 };
    } else {
      let rate: 0 | 1 | 2 = 0;
      const bound = new Set<SymbolId>();
      for (const c of children(n)) {
        const k = readsOfNode(c);
        if (k.rate > rate) rate = k.rate;
        if (rate === 2) break;
        for (const b of k.bound ?? []) bound.add(b);
      }
      // A sum's index and a flow's state are bound inside it.
      if (n.op === 'reduce') bound.delete(n.symbol);
      if (n.op === 'flow') for (const b of n.state) bound.delete(b);
      if (n.op === 'iterate') {
        for (const b of n.state) bound.delete(b);
        if (n.counter) bound.delete(n.counter);
      }
      out = bound.size > 0 ? { rate, bound } : { rate };
    }
    readRate.set(n.id, out);
    return out;
  };
  /** 2 where `n` varies per sample, 1 where it reads only sliders and host values, 0 for a constant. */
  const rateOf = (n: Node<object>): 0 | 1 | 2 => {
    const r = readsOfNode(n);
    return r.bound ? 2 : r.rate;
  };

  /** The most members a list read at a varying index is computed once for. */
  const UNIFORM_LIST_MAX = 1024;
  /** The nodes of a constant list's member past which the list is picked from, not its formula. */
  const CONSTANT_MEMBER_NODES = 100;
  const uniformOf = new WeakMap<Collection, boolean>();
  /** Whether `roots` have more than `most` distinct nodes between them. */
  const largerThan = (roots: readonly Node<object>[], most: number): boolean => {
    const seen = new Set<Node<object>>();
    const visit = (n: Node<object>): boolean => {
      if (seen.has(n)) return false;
      seen.add(n);
      return seen.size > most || children(n).some(visit);
    };
    return roots.some(visit);
  };
  /**
   * Whether a list's members, written out, read sliders or `time` and
   * nothing that varies per sample (ticket 2168). Read at an index known
   * only when it runs, such a list is a pick of its members: each member
   * is then a uniform, computed once per change of what it reads, and the
   * read indexes them. Its formula would compute the member at each read.
   * A constant list is read by its formula (`k^2`), unless a member is a
   * computation of its own, as one found by `iterate` is: written out it
   * folds to a number, where the formula repeats every step at the index,
   * and a list of seven points never finished planning (ticket 2591).
   */
  const uniformMembers = (c: Collection): boolean => {
    const known = uniformOf.get(c);
    if (known !== undefined) return known;
    let rate = 0;
    let large = false;
    const items = c.items;
    const ok =
      items !== undefined &&
      items.length >= 2 &&
      items.length <= UNIFORM_LIST_MAX &&
      items.every(m => {
        const nodes =
          m.kind === 'scalar' ? [m.node] : m.kind === 'tuple' && !m.param ? m.numbers : undefined;
        if (!nodes) return false;
        for (const n of nodes) rate = Math.max(rate, rateOf(n));
        if (rate === 0) large ||= largerThan(nodes, CONSTANT_MEMBER_NODES);
        return rate < 2;
      }) &&
      (rate === 1 || large);
    uniformOf.set(c, ok);
    return ok;
  };

  /** Member `i` of `join`'s parts: the part `i` falls in, at `i` less the parts before it. */
  const joinAt = (
    pieces: readonly FiniteCollection[],
    i: Node<object>,
    ast: AST,
    ctx: Context
  ): Value => {
    const { num, plus, neg, call } = ix(ast, ctx);
    let offset: Node<object> | undefined;
    const members: Value[] = [];
    const steps: Node<object>[] = [];
    for (const p of pieces) {
      const local = offset ? plus(i, neg(offset)) : i;
      members.push(memberAt(p, local, ast, ctx));
      // 1 where `i` is at or past this part's start, for a whole `i`.
      if (offset) steps.push(call('min', num(1), call('max', num(0), plus(local, num(1)))));
      offset = offset ? plus(offset, p.count) : p.count;
    }
    const which = steps.length === 0 ? num(0) : steps.length === 1 ? steps[0] : plus(...steps);
    return pickValue(which, besideDrawings(members, ast, ctx), ast, ctx);
  };

  /**
   * `v`, read as member `i` of a collection of `count` members by its
   * formula, or `NaN` where `i` is not one of `0..count-1` (D10, ticket
   * 1372): a pick of `v` at an index that is 0 exactly when `i` is a whole
   * number in range, and positive otherwise.
   */
  const inRange = (
    i: Node<object>,
    count: Node<object>,
    v: Value,
    ast: AST,
    ctx: Context
  ): Value => {
    const { num, plus, neg, call } = ix(ast, ctx);
    const off = plus(
      i,
      neg(call('floor', i)),
      call('max', num(0), neg(i)),
      call('max', num(0), plus(i, neg(count), num(1)))
    );
    return pickValue(off, [v], ast, ctx);
  };

  /** The index of each factor at member `i` of every combination of `counts`, the last fastest. */
  const digits = (
    i: Node<object>,
    counts: readonly Node<object>[],
    ast: AST,
    ctx: Context
  ): Node<object>[] => {
    const { plus, neg, times, over, call } = ix(ast, ctx);
    const out: Node<object>[] = [];
    let r = i;
    for (let g = counts.length - 1; g > 0; g--) {
      const q = call('floor', over(r, counts[g]));
      out.unshift(plus(r, neg(times(q, counts[g]))));
      r = q;
    }
    out.unshift(r);
    return out;
  };

  /** `digits` for counts known now, as picks from a table: a program of written lists has no `floor`. */
  const digitTables = (
    i: Node<object>,
    counts: readonly number[],
    total: number,
    ast: AST,
    ctx: Context
  ): Node<object>[] => {
    let below = total;
    return counts.map(count => {
      below /= count;
      const size = below;
      const digit = (n: number) => literal(Math.floor(n / size) % count, ast, ctx);
      return pickNode(
        i,
        Array.from({ length: total }, (_, n) => digit(n)),
        ast,
        ctx
      );
    });
  };

  /**
   * A fresh index for a loop `elaborate` writes (`min`, `max`, `sum` of a
   * collection). Its `#` says the reader wrote no such index, so a
   * description does not quote its range.
   */
  const loopIndex = (name: string, reduction: Reducer, ctx: Context): SymbolId => {
    const id = symbolId(`${ctx.cell.id}/loop/${fresh.size}`);
    fresh.set(id, {
      kind: 'bound',
      id,
      name: `#${name}`,
      cellId: ctx.cell.id,
      continuous: false,
      reduction,
    });
    return id;
  };

  /** `a..b..h` (D53 §2): `a + i*h` for `i` from 0, up to `b` within rounding. */
  const rangeValue = (ast: RangeNode, ctx: Context): FiniteCollection => {
    const start = elab(ast.start, ctx);
    const end = elab(ast.end, ctx);
    const step = ast.step ? elab(ast.step, ctx) : literal(1, ast, ctx);
    if (constant(step) === 0) {
      throw new ElaborationError(ZERO_STEP, ast.step?.range ?? ast.range, 'resolve', 'zero-step');
    }
    return rangeFrom(start, end, step, ast, ctx);
  };

  /** The range `start..end..step` of nodes already elaborated (D53 §2); `orbit`'s indices too. */
  const rangeFrom = (
    start: Node<object>,
    end: Node<object>,
    step: Node<object>,
    ast: AST,
    ctx: Context
  ): FiniteCollection => {
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const [a, b, h] = [start, end, step].map(constant);
    const at = (i: Node<object>): Value => ({
      kind: 'scalar',
      node: node({ op: 'sum', terms: [start, node({ op: 'product', terms: [i, step] })] }),
    });
    const range = { start, end, step };
    if (a !== undefined && b !== undefined && h !== undefined) {
      const q = (b - a) / h;
      const n = Math.max(0, Math.floor(q + 1e-9 * Math.max(1, Math.abs(q))) + 1);
      const base = {
        kind: 'collection' as const,
        ordered: true,
        count: literal(n, ast, ctx),
        at,
        range,
        member: 'number',
      };
      if (n > LIST_MAX) return base;
      const items = Array.from(
        { length: n },
        (_, i): Value => ({ kind: 'scalar', node: literal(a + i * h, ast, ctx) })
      );
      return { ...base, items };
    }
    // `max(0, floor((b - a) / h + ε) + 1)`: the count follows a slider.
    const floor = library('floor');
    const max = library('max');
    if (!floor || !max)
      throw new ElaborationError(
        'floor and max are needed to count a range',
        ast.range,
        'resolve',
        'internal-error'
      );
    const q = node({
      op: 'product',
      terms: [
        node({
          op: 'sum',
          terms: [end, node({ op: 'product', terms: [literal(-1, ast, ctx), start] })],
        }),
        node({ op: 'power', terms: [step, literal(-1, ast, ctx)] }),
      ],
    });
    const fl = node({
      op: 'call',
      fn: floor,
      args: [node({ op: 'sum', terms: [q, literal(1e-9, ast, ctx)] })],
    });
    const count = node({
      op: 'call',
      fn: max,
      args: [literal(0, ast, ctx), node({ op: 'sum', terms: [fl, literal(1, ast, ctx)] })],
    });
    return { kind: 'collection', ordered: true, count, at, range, member: 'number' };
  };

  /**
   * Whether a scalar is true or false rather than a number (ticket 2106),
   * as the type phase will find: a comparison, `!`, `&&`, `||`, a boolean
   * literal, a definition whose body is one, and a pick (`L[k]`, `if`)
   * whose members are. Everything else (arithmetic, a call, a sum, a
   * slider, an axis, a bound name) is a number.
   */
  const isBooleanNode = (node: Node<object>, seen = new Set<NodeId>()): boolean => {
    // Through names for names (`b := a`), without recursion.
    let n = node;
    while (n.op === 'ref' && !seen.has(n.id)) {
      const def = definitions.get(n.symbol);
      if (def === undefined) return false;
      seen.add(n.id);
      n = def;
    }
    if (seen.has(n.id)) return false;
    seen.add(n.id);
    switch (n.op) {
      case 'compare':
      case 'not':
      case 'and':
      case 'or':
        return true;
      case 'literal':
        return typeof n.value === 'boolean';
      case 'pick': {
        // Members that are one node are asked once for every pick of them
        // (ticket 2736): n reads of n members asked n² times.
        const list = pickList(n);
        if (!list) return n.terms.slice(1).some(m => !m.origin.missing && isBooleanNode(m, seen));
        let known = booleanLists.get(list);
        if (known === undefined) {
          known = list.members.some(m => !m.origin.missing && isBooleanNode(m));
          booleanLists.set(list, known);
        }
        return known;
      }
      default:
        return false;
    }
  };
  const booleanLists = new WeakMap<Node<object>, boolean>();
  const kindOf = (v: Value): string => memberOf(v, isBooleanNode);

  /** Members of one type (D53 §1), or a `type` error that names them. */
  const oneType = (items: readonly Value[], ast: AST): string => {
    const kinds = [...new Set(items.map(v => kindOf(v)))];
    if (kinds.length > 1) {
      throw typeError(
        `\`${serialize(bare(ast))}\` has members of different types (${kinds.map(k => (k === 'boolean' ? 'true or false' : `a ${k}`)).join(' and ')}); a collection's members have one type`,
        ast,
        'mixed-members'
      );
    }
    return kinds[0] ?? 'number';
  };

  /**
   * Numbers beside points (D52 §3, ticket 2097): with a complex plane, a
   * point and a complex number name the same point, so `[1, (1, 2)]` is a
   * collection of complex numbers, `[1, 1 + 2i]`, and draws two points as
   * `{1, i}` does (ticket 2105). Other members are left as they are.
   */
  const pointsAsNumbers = (items: readonly Value[], ast: AST, ctx: Context): readonly Value[] => {
    if (!complexView) return items;
    const kinds = new Set(items.map(v => kindOf(v)));
    if (kinds.size !== 2 || !kinds.has('number') || !kinds.has('2-tuple')) return items;
    return items.map(v =>
      v.kind === 'tuple' ? { kind: 'scalar', node: asComplex(v.numbers, ast, ctx) } : v
    );
  };

  /**
   * A point, a curve or a region as its drawing (D68 L6, ticket 2785), or
   * undefined for a value that is none of them.
   */
  const asDrawing = (v: Value, ast: AST, ctx: Context): DrawingValue | undefined => {
    if (v.kind === 'drawing') return v;
    const point = (element: PointElement<object>): DrawingValue => ({
      kind: 'drawing',
      call: { kind: 'point', args: [{ slot: 'position', element }] },
    });
    if (isPair(v)) return point(v.numbers);
    if (v.kind === 'scalar') {
      if (readsAxes(v.node)) throw limitError('field-beside-drawing', ast.range);
      // A parameter of a function being checked may be a point where it is called.
      return (complexView || ctx.dry) && !isBooleanNode(v.node) ? point([v.node]) : undefined;
    }
    if (v.kind !== 'collection' || !v.curve) return undefined;
    const { bindings, element, omit } = v.curve;
    if (element.kind !== 'scalar' && !isPair(element)) return undefined;
    const numbers = element.kind === 'scalar' ? [element.node] : element.numbers;
    if (numbers.some(readsFlow)) throw limitError('field-beside-drawing', ast.range);
    // Where its condition leaves a point out, it has no value there.
    const none = literal(NaN, ast, ctx);
    const kept = omit ? numbers.map(n => pickNode(omit, [n, none], ast, ctx)) : numbers;
    const regions = bindings.filter(b => b.continuous).length > 1;
    const points: PointsArg = { slot: 'points', shape: 'set-builder', elements: [kept], bindings };
    return { kind: 'drawing', call: { kind: regions ? 'region' : 'curve', args: [points] } };
  };

  /**
   * Points, curves and regions beside a drawing (D68 L6, ticket 2785): in
   * a collection with a drawing in it each is taken as its drawing, as `3`
   * is a complex number beside `1 + i`. Others are left as they are.
   */
  const besideDrawings = (items: readonly Value[], ast: AST, ctx: Context): readonly Value[] =>
    items.some(v => v.kind === 'drawing') && !items.every(v => v.kind === 'drawing')
      ? items.map(v => asDrawing(v, ast, ctx) ?? v)
      : items;

  const listed = (
    ordered: boolean,
    written: readonly Value[],
    ast: AST,
    ctx: Context
  ): FiniteCollection => {
    const items = besideDrawings(pointsAsNumbers(written, ast, ctx), ast, ctx);
    return {
      kind: 'collection',
      ordered,
      count: literal(items.length, ast, ctx),
      items,
      member: oneType(items, ast),
    };
  };

  /**
   * A value read as a collection: a tuple is a list of its numbers (D52
   * §3). `what` reads it, and is `index in …` where it is a domain.
   */
  const asCollection = (
    v: Value,
    ast: AST,
    what: string,
    ctx: Context,
    index?: string
  ): Collection => {
    if (v.kind === 'collection') return v;
    if (v.kind === 'tuple') {
      const items = componentsOf(v);
      if (!v.shape) return listed(true, items, ast, ctx);
      // Its length is the one thing asked of components of several types.
      if (what === 'length') {
        const count = literal(items.length, ast, ctx);
        return { kind: 'collection', ordered: true, count, items, member: 'component' };
      }
      const k = items.findIndex(m => m.kind === 'tuple');
      const text = serialize(bare(ast));
      throw typeError(
        `${what} takes numbers, and \`${text}[${k}]\` is ${describeValue(items[k])}`,
        ast,
        'number-needed'
      );
    }
    // A function checked with placeholder arguments: its parameter may be
    // a list where it is called (`length(L)`; ticket 2172). The calls are
    // checked with what they pass.
    if (ctx.dry) return listed(true, [v], ast, ctx);
    // `k in n`: counting up to `n` is the usual meaning.
    const counts = index
      ? `, and to count up to it write \`${index} in 1..${serialize(bare(ast))}\``
      : '';
    throw typeError(
      `${what} takes a list or a set; \`${serialize(bare(ast))}\` is a number${counts}`,
      ast,
      'wrong-argument'
    );
  };

  /** Bind `symbol` to a member: a number, a tuple or a collection. */
  const bindMember = (ctx: Context, symbol: SymbolId, v: Value): Context => {
    if (v.kind === 'scalar') return { ...ctx, subst: new Map([...ctx.subst, [symbol, v.node]]) };
    if (v.kind === 'tuple') {
      return { ...ctx, tsubst: new Map([...(ctx.tsubst ?? []), [symbol, v]]) };
    }
    // Read twice, it is one factor (D53 §7), as a named collection is.
    const c = v.kind === 'collection' ? keyed(v, symbol) : v;
    return { ...ctx, csubst: new Map([...(ctx.csubst ?? []), [symbol, c]]) };
  };

  /**
   * Per cell: the names of its set that stand for a member of a list, for
   * its display expressions, and those of a set written out a drawing per
   * member, which a display cannot read yet (ticket 2233).
   */
  const memberScopes = new Map<string, ReadonlyMap<SymbolId, Value>>();
  const writtenOut = new Map<string, ReadonlySet<SymbolId>>();
  const withMembers = (ctx: Context, members: ReadonlyMap<SymbolId, Value>): Context =>
    [...members].reduce((inner, [symbol, v]) => bindMember(inner, symbol, v), ctx);

  /** The names `clauses` define, added to `ctx` (D53 §3, ticket 1344). */
  const withClauses = (clauses: readonly AST[] | undefined, ctx: Context): Context => {
    if (!clauses || clauses.length === 0) return ctx;
    const locals = new Map(ctx.locals ?? []);
    for (const c of clauses) {
      if (isAssignmentExpressionNode(c) && c.operator === ':=') {
        const symbol = ctx.cell.bindings.get(c.left);
        if (symbol) locals.set(symbol, { right: c.right, written: serialize(c) });
      } else if (isDestructureNode(c)) {
        patternNames(c.pattern).forEach(({ name, path }) => {
          const symbol = ctx.cell.bindings.get(name);
          if (symbol) {
            locals.set(symbol, {
              right: c.right,
              component: { pattern: c.pattern, path },
              written: serialize(c),
              ...(isPatternClause(c) ? { pattern: c } : {}),
            });
          }
        });
      }
    }
    clauseCycle(clauses);
    return { ...ctx, locals };
  };

  /**
   * Clauses are ordered by what they read (D53 §3), so a cycle among the
   * definitions has no order: one error, whether or not the element reads
   * the names.
   */
  const clauseCycle = (clauses: readonly AST[]): void => {
    const reads = new Map<string, { names: Set<string>; at: AST }>();
    for (const c of clauses) {
      if (!isDefinitionClause(c)) continue;
      const names = isDestructureNode(c)
        ? patternNames(c.pattern).map(n => n.name.name)
        : [c.left.name];
      const free = collectFreeIdentifiers(c.right);
      for (const n of names) reads.set(n, { names: free, at: c });
    }
    const state = new Map<string, 'open' | 'done'>();
    const path: string[] = [];
    const visit = (name: string): void => {
      if (state.get(name) === 'done') return;
      if (state.get(name) === 'open') {
        const cycle = [...path.slice(path.indexOf(name)), name];
        throw new ElaborationError(
          `the clauses define ${cycle.length > 2 ? 'these names from each other' : `${name} from itself`} (${cycle.join(' → ')}); a clause can't read the name it defines`,
          reads.get(name)!.at.range,
          'type',
          'clause-cycle'
        );
      }
      state.set(name, 'open');
      path.push(name);
      for (const next of reads.get(name)!.names) if (reads.has(next)) visit(next);
      path.pop();
      state.set(name, 'done');
    };
    for (const name of reads.keys()) visit(name);
  };

  /**
   * What is wrong at `miss`, a level inside a pattern (ticket 1911), or
   * with the whole of one before `in`. `whole` is what the pattern
   * reads, in words, and `hint` adds what to write.
   */
  const levelError = (
    pattern: TupleNode,
    miss: Mismatch,
    read: Value,
    whole: string,
    at?: AST,
    hint = true
  ) => {
    const level = serialize(miss.pattern);
    const part = partText(miss.path, whole);
    const own = patternNames(pattern).map(n => n.name.name);
    if (miss.value.kind !== 'tuple') {
      const flat = read.kind === 'tuple' && !read.shape && read.numbers.length === own.length;
      const name = ['p', 'q', 'u', 'v'].find(n => !own.includes(n)) ?? 'w';
      const write = flat
        ? `(${own.join(', ')})`
        : serialize(replaceAt(pattern, miss.path, new IdentifierNode(name)));
      return typeError(
        `\`${level}\` reads ${part}, which is ${describeValue(miss.value)}, not a tuple${hint ? `; write \`${write}\`` : ''}`,
        at ?? miss.pattern,
        'names-mismatch'
      );
    }
    const of = miss.pattern.elements.length;
    return typeError(
      `\`${level}\` names ${of} component${of === 1 ? '' : 's'}, and ${part} is ${describeValue(miss.value)}${hint ? `; ${writeNames(miss.pattern, componentCount(miss.value))}` : ''}`,
      at ?? miss.pattern,
      'names-mismatch'
    );
  };

  /**
   * `(u, v) in C` over members its pattern does not fit (ticket 1910).
   * `clause` is as written as far as it is known: the pattern, or the
   * pattern and its collection.
   */
  const patternError = (
    clause: string,
    pattern: TupleNode,
    miss: Mismatch,
    member: Value,
    at: AST
  ) => {
    if (miss.path.length > 0) return levelError(pattern, miss, member, 'each member');
    const of = pattern.elements.length;
    const names = `\`${clause}\` names ${of} component${of === 1 ? '' : 's'}`;
    return typeError(
      `${names}, and each member is ${describeValue(member)}; ${
        member.kind === 'tuple'
          ? writeNames(pattern, componentCount(member))
          : 'write one name, such as `k in …`'
      }`,
      at,
      'names-mismatch'
    );
  };

  /**
   * The members of `c`, which the binding `b` ranges over, have the
   * components `b`'s pattern names, whether or not a name is read.
   */
  const checkPattern = (
    b: BindingNode,
    c: Value,
    ctx: Context,
    clauses: readonly AST[] = []
  ): void => {
    const clause = clauses.filter(isPatternClause).find(p => p.right.name === b.variable.name);
    // A position in a collection: its members were checked when counted.
    if (!clause || c.kind !== 'collection' || pickSteps.has(b)) return;
    const { pattern } = clause;
    const of = pattern.elements.length;
    if (c.range) {
      const domain = serialize(bare(b.domain));
      throw typeError(
        `\`${serialize(b)}\` names ${of} component${of === 1 ? '' : 's'}, and the members of \`${domain}\` are numbers; write one name, \`k in ${domain}\`, or a range for each`,
        b,
        'names-mismatch'
      );
    }
    for (const m of c.items ?? []) {
      const miss = mismatch(pattern, m);
      if (miss && !unknown(miss, ctx)) throw patternError(serialize(b), pattern, miss, m, b);
    }
  };

  /** In a function checked with placeholder arguments, a number may stand for a tuple. */
  const unknown = (miss: Mismatch, ctx: Context): boolean =>
    ctx.dry === true && miss.value.kind === 'scalar';

  /** `node`, shown to the reader as `written` (ticket 2000). */
  const standsFor = (node: Node<object>, written: string): Node<object> => ({
    ...node,
    origin: { ...node.origin, standsFor: written },
  });

  /** Member `at` of the collection `domain`, a step `pickKeeps` keeps to its members. */
  const memberRead = (domain: AST, at: IdentifierNode | 'count' | 'steps', ctx: Context): Value => {
    if (at === 'steps') {
      const { num } = ix(domain, ctx);
      const body: Body = { op: 'compare', cmp: '==', left: elab(domain, ctx), right: num(0) };
      const zero = make(body, originOf(ctx, domain), ctx.alloc);
      const node = pickNode(zero, [num(1), num(0)], domain, ctx);
      return { kind: 'scalar', node: standsFor(node, serialize(bare(domain))) };
    }
    const c = asCollection(closed(domain, ctx), domain, '`v in …`', ctx, 'v');
    finiteOnly(c, '`v in …`', domain);
    if (at === 'count') return { kind: 'scalar', node: c.count };
    const i = elab(at, ctx);
    const k = constant(i);
    if (k === undefined || !c.items) return memberAt(c, i, domain, ctx);
    return c.items[k] ?? { kind: 'scalar', node: literal(NaN, domain, ctx) };
  };

  /** A clause-defined name where it is read: its right side, inlined. */
  const readLocal = (symbol: SymbolId, local: Local, ast: AST, ctx: Context): Value => {
    if (ctx.defining?.includes(symbol)) {
      // `clauseCycle` reports a cycle first; this guards the recursion.
      throw new ElaborationError(
        `${symbols.get(symbol).name} is defined from itself`,
        ast.range,
        'resolve',
        'clause-cycle'
      );
    }
    if (local.given) return { kind: 'scalar', node: local.given };
    // The right side is built once for all its reads in one place (ticket
    // 2745): `w1 := w0 / 2 + 1 / (1 + w0^2)` reads `w0` twice, and built it
    // twice, so n such clauses built the first 2ⁿ times; `(u, v) := e` built
    // `e` once for `u` and once for `v`. "One place" is everything the value
    // can follow from, each by identity. Numbers only, as `pickValue`.
    let kept = localValues.get(local.right);
    if (!kept) localValues.set(local.right, (kept = new Map()));
    const key = [
      ctx.locals,
      ctx.subst,
      ctx.tsubst,
      ctx.csubst,
      ctx.fsubst,
      ctx.lift,
      ctx.inlinedFrom,
      ctx.alloc,
      ctx.cell,
      typeof local.at === 'object' ? local.at : undefined,
    ]
      .map(serialOf)
      .concat(ctx.dry ? 1 : 0, ctx.fitArg ? 1 : 0, ctx.depth ?? 0, ctx.inlining.length)
      .join('|')
      .concat('|', typeof local.at === 'string' ? local.at : '');
    let v = kept.get(key);
    if (!v) {
      const inner = { ...ctx, defining: [...(ctx.defining ?? []), symbol] };
      v = local.at ? memberRead(local.right, local.at, inner) : value(local.right, inner);
      if (v.kind === 'scalar' || v.kind === 'tuple') kept.set(key, v);
    }
    if (!local.component) {
      return v.kind === 'collection' ? keyed(v, symbol) : v;
    }
    const { pattern, path } = local.component;
    const miss = mismatch(pattern, v);
    if (miss && unknown(miss, ctx)) return miss.value;
    // A display of points drawn member by member has no member to take apart:
    // it reads the member's name, which the drawable phase reports.
    const member = v.kind === 'scalar' && v.node.op === 'ref' ? symbols.get(v.node.symbol) : null;
    if (miss && member?.kind === 'bound' && displayOwner(ctx.cell.id)?.cellId === member.cellId) {
      return v;
    }
    if (miss && local.pattern) {
      throw patternError(serialize(local.right), pattern, miss, v, local.pattern);
    }
    const right = `\`${serialize(bare(local.right))}\``;
    if (miss && miss.path.length > 0) throw levelError(pattern, miss, v, right);
    if (miss) {
      const of = pattern.elements.length;
      throw typeError(
        `\`${local.written}\` names ${of} component${of === 1 ? '' : 's'}, and ${right} is ${describeValue(v)}`,
        local.right,
        'names-mismatch'
      );
    }
    return componentAt(v as TupleValue, path);
  };

  /** A clause's right side → its value, by where it is read (`readLocal`). */
  const localValues = new WeakMap<AST, Map<string, Value>>();

  // ---- Ranges that read the comprehension's own names (ticket 1378) ----

  /**
   * A binding whose range reads another name of its comprehension stands
   * for a binding over fixed ends: its stand-in, made once per clause so
   * that every elaboration of the cell (and its display) reads the same
   * symbol.
   */
  const standIns = new Map<BindingNode, { variable: IdentifierNode; symbol: SymbolId }>();
  /** A stand-in binding → the clause it stands for, as written (for `describe`). */
  const standInText = new Map<BindingNode, string>();
  const withWritten = <T extends object>(made: T, b: BindingNode): T => {
    const written = standInText.get(b);
    return written === undefined ? made : { ...made, written };
  };
  /** Per cell: the scope its stand-ins add, for its display expressions (D54 §3). */
  const rangeScopes = new Map<
    string,
    {
      cell: ResolvedCell;
      bindings: ReadonlyMap<IdentifierNode, SymbolId>;
      locals: ReadonlyMap<SymbolId, Local>;
    }
  >();
  /** The conditions that keep a position inside the collection it picks from (ticket 2001). */
  const pickKeeps = new WeakSet<AST>();
  /** The bindings that step such a position. */
  const pickSteps = new WeakSet<BindingNode>();
  /** The most members counted to find how far a stand-in steps. */
  const RANGE_COUNT_MAX = 1 << 16;

  const standIn = (b: BindingNode, continuous: boolean, ctx: Context) => {
    const known = standIns.get(b);
    if (known) return known;
    const variable = new IdentifierClass(b.variable.name);
    if (b.variable.range) setRange(variable, b.variable.range);
    const symbol = symbolId(`${ctx.cell.id}/range/${standIns.size}`);
    fresh.set(symbol, {
      kind: 'bound',
      id: symbol,
      name: b.variable.name,
      cellId: ctx.cell.id,
      continuous,
      ...(b.variable.range ? { range: b.variable.range } : {}),
    });
    const made = { variable, symbol };
    standIns.set(b, made);
    return made;
  };

  /** A synthesized AST node, placed at `at`'s source range. */
  const placed = <T extends AST>(node: T, at: AST): T =>
    at.range ? setRange(node, at.range) : node;
  const real = (v: number) => createRealNode(v);
  const minus = (a: AST, b: AST): AST => new SumClass([a, new ProductClass([real(-1), b])]);

  /**
   * The finite collection a membership clause runs over. A list is built
   * from lists only (D53 §3); `braces` is the set to write instead.
   */
  const clauseCollection = (
    b: BindingNode,
    ctx: Context,
    ordered: boolean,
    braces: () => string
  ): FiniteCollection => {
    const c = asCollection(
      closed(b.domain, ctx),
      b.domain,
      `\`${b.variable.name} in …\``,
      ctx,
      b.variable.name
    );
    if (c.curve) {
      const { how, fixes } = stepTheInterval(c, b.domain);
      throw typeError(
        `\`${b.variable.name} in …\` takes a finite collection, and \`${serialize(bare(b.domain))}\` is ${describeCurve(c)}; ${how}`,
        b.domain,
        'step-needed',
        fixes
      );
    }
    if (ordered && !c.ordered) {
      throw typeError(
        `\`${serialize(bare(b.domain))}\` is ${describeValue(c)}, and a list is built from lists only: a set has no order to give it; write a set, \`${braces()}\``,
        b.domain,
        'no-order'
      );
    }
    return c;
  };

  /**
   * Ranges that read another name of their comprehension (D53 §3: every
   * name it binds or defines is visible in all of its clauses; ticket
   * 1378), rewritten as bindings over fixed ends:
   *
   * - an interval `lo <= t <= hi` is `0 <= τ <= 1` with `t := lo + (hi - lo)·τ`,
   *   kept where `lo <= hi` (`lo < hi` with an open end). Sampling τ
   *   uniformly samples t uniformly over each member's own interval.
   * - a stepped range `k in a..b..h` is `m in 0..M-1` with `k := a + m·h`,
   *   kept where `m` is one of the range's own members, `0 <= m <=
   *   (b - a)/h` within the rounding of D53 §2. `M`, the most members it
   *   has, is counted now, over every value of the bindings it reads.
   * - `v in C`, `C` any other collection (ticket 2001), is `m in 0..M-1`
   *   with `v` the member of `C` at `m`, kept where `C` has one.
   *
   * The stand-ins keep the clauses' positions, so a list keeps its order
   * (D53 §4). Undefined when no range reads the comprehension's names.
   */
  /** By binding: the most and fewest members it has, or undefined where that is not known now. */
  type MemberCounts = Map<number, { most: number; least: number } | undefined>;
  /** The comprehension `independentRanges` counted last, and its counts. */
  let lastCounts:
    | {
        ast: AST;
        bindings: readonly BindingNode[];
        others: readonly AST[];
        ctx: Context;
        counts: MemberCounts;
      }
    | undefined;
  const sameItems = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((x, k) => x === b[k]);
  /** Whether two contexts differ in nothing but where a lifted collection is recorded: counting sets that aside. */
  const sameButLift = (a: Context, b: Context): boolean => {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof Context>) {
      if (k !== 'lift' && a[k] !== b[k]) return false;
    }
    return true;
  };

  const independentRanges = (
    bindings: readonly BindingNode[],
    others: readonly AST[],
    ordered: boolean,
    ast: AST,
    ctx: Context
  ): { bindings: BindingNode[]; others: AST[]; ctx: Context } | undefined => {
    const names = bindings.map(b => b.variable.name);
    // What each definition clause reads, by name: a range may read a
    // binding through one.
    const defined = new Map<string, Set<string>>();
    for (const c of others) {
      if (!isDefinitionClause(c)) continue;
      const free = collectFreeIdentifiers(c.right);
      for (const n of patternNames(isDestructureNode(c) ? c.pattern : c.left)) {
        defined.set(n.name.name, free);
      }
    }
    const bindingsRead = (free: ReadonlySet<string>): Set<number> => {
      const out = new Set<number>();
      const seen = new Set<string>();
      const visit = (n: string): void => {
        if (seen.has(n)) return;
        seen.add(n);
        const i = names.indexOf(n);
        if (i >= 0) out.add(i);
        else for (const m of defined.get(n) ?? []) visit(m);
      };
      for (const n of free) visit(n);
      return out;
    };
    const reads = bindings.map(b => bindingsRead(collectFreeIdentifiers(b.domain)));
    if (reads.every(r => r.size === 0)) return undefined;

    // Clauses are ordered by what they read (D53 §3); a cycle has no order.
    const order: number[] = [];
    const state = new Map<number, 'open' | 'done'>();
    const path: number[] = [];
    const visit = (i: number): void => {
      if (state.get(i) === 'done') return;
      if (state.get(i) === 'open') {
        const cycle = [...path.slice(path.indexOf(i)), i].map(k => names[k]);
        throw typeError(
          cycle.length === 2
            ? `the range of \`${names[i]}\` reads \`${names[i]}\` itself; give it ends that do not read \`${names[i]}\``
            : `the ranges of ${[...new Set(cycle)].map(x => `\`${x}\``).join(' and ')} read each other, \`${cycle.join(' → ')}\`; give one of them ends that do not read the next`,
          bindings[i].domain,
          'clause-cycle'
        );
      }
      state.set(i, 'open');
      path.push(i);
      for (const j of reads[i]) visit(j);
      path.pop();
      state.set(i, 'done');
      order.push(i);
    };
    bindings.forEach((_, i) => visit(i));
    if (ordered) {
      bindings.forEach((b, i) => {
        const later = [...reads[i]].find(j => j > i);
        if (later !== undefined) {
          throw limitError(
            'range-reads-later-binding',
            b.domain.range,
            `\`${names[i]}\` reads \`${names[later]}\``
          );
        }
      });
    }

    const symbolsOf = bindings.map(b => {
      const symbol = ctx.cell.bindings.get(b.variable);
      if (!symbol)
        throw new ElaborationError(
          `${b.variable.name} was not resolved`,
          b.range,
          'resolve',
          'internal-error'
        );
      return symbol;
    });
    // A cell that is a set is counted as a set of drawings, then as one of
    // points (`pointsOf`), with the same clauses in the same place: the
    // counts are those of the first time (ticket 2734).
    const again =
      lastCounts !== undefined &&
      lastCounts.ast === ast &&
      sameItems(lastCounts.bindings, bindings) &&
      sameItems(lastCounts.others, others) &&
      sameButLift(lastCounts.ctx, ctx);
    const counts: MemberCounts = again ? lastCounts!.counts : new Map();
    lastCounts = { ast, bindings, others, ctx, counts };
    // Counting: the clauses' definitions, the bindings read as numbers,
    // nodes thrown away.
    let scratch = 0;
    const { lift: _lift, ...plain } = ctx;
    const counting: Context = withClauses(others, { ...plain, alloc: () => --scratch as NodeId });
    const fold = (n: Node<object>): number | undefined => {
      const c = constant(n);
      if (c !== undefined) return c;
      const v = interpreter?.raw(n, definitions);
      return typeof v === 'number' ? v : undefined;
    };
    const number = (v: number, at: Context): Value => ({
      kind: 'scalar',
      node: literal(v, ast, at),
    });
    /** The collection binding `i` runs over, with the bindings it reads fixed in `at`. */
    const collectionOf = (i: number, at: Context): FiniteCollection => {
      const c = clauseCollection(bindings[i], at, ordered, () =>
        serialize(ast).replace(/^\[(.*)\]$/, '{$1}')
      );
      checkPattern(bindings[i], c, at, others);
      return c;
    };
    /** A range's first value, step and count with the bindings it reads fixed in `at`; undefined if not known now. */
    const stepsOf = (
      d: RangeNode,
      at: Context
    ): { a: number; h: number; n: number } | undefined => {
      const [a, z, h] = [d.start, d.end, d.step].map(x =>
        x === undefined ? 1 : fold(elab(x, at))
      );
      if (a === undefined || z === undefined || h === undefined) return undefined;
      if (h === 0) {
        throw new ElaborationError(ZERO_STEP, d.step?.range ?? d.range, 'resolve', 'zero-step');
      }
      if (!Number.isFinite(a) || !Number.isFinite(z) || !Number.isFinite(h)) return { a, h, n: 0 };
      if (h > 0 ? z < a : z > a) return { a, h, n: 0 };
      const q = (z - a) / h;
      const n = Math.floor(q + 1e-9 * Math.max(1, Math.abs(q))) + 1;
      return n > RANGE_COUNT_MAX ? undefined : { a, h, n };
    };
    /** A stepped binding's values with the bindings it reads fixed in `at`; undefined if not known now. */
    const valuesOf = (i: number, at: Context): readonly Value[] | undefined => {
      const d = bindings[i].domain;
      if (!isRangeNode(d)) return collectionOf(i, at).items;
      const steps = stepsOf(d, at);
      return steps && Array.from({ length: steps.n }, (_, k) => number(steps.a + k * steps.h, at));
    };
    /** How many values `valuesOf` has, without a node for each of a range's (ticket 2734). */
    const countOf = (i: number, at: Context): number | undefined => {
      const d = bindings[i].domain;
      return isRangeNode(d) ? stepsOf(d, at)?.n : collectionOf(i, at).items?.length;
    };
    const closure = (i: number): Set<number> => {
      const out = new Set<number>();
      const add = (j: number) => {
        if (out.has(j)) return;
        out.add(j);
        for (const k of reads[j]) add(k);
      };
      for (const j of reads[i]) add(j);
      return out;
    };
    const cellBindings = new Map(ctx.cell.bindings);
    const locals = new Map(ctx.locals ?? []);
    const added = new Map<IdentifierNode, SymbolId>();
    const depsOf = (i: number) => order.filter(j => closure(i).has(j));
    /**
     * The most members binding `i` has, and the fewest, over every value of
     * the bindings it reads; undefined where those are not known now.
     */
    const memberCounts = (i: number): { most: number; least: number } | undefined => {
      if (counts.has(i)) return counts.get(i);
      const deps = depsOf(i);
      if (deps.some(j => isContinuousBinding(bindings[j]))) return undefined;
      let most = 0;
      let least = Infinity;
      let counted = 0;
      const walk = (k: number, at: Context): boolean => {
        if (k === deps.length) {
          const n = countOf(i, at);
          if (n === undefined) return false;
          most = Math.max(most, n);
          least = Math.min(least, n);
          return true;
        }
        const vs = valuesOf(deps[k], at);
        if (!vs) return false;
        return vs.every(
          v => ++counted <= RANGE_COUNT_MAX && walk(k + 1, bindMember(at, symbolsOf[deps[k]], v))
        );
      };
      const found = walk(0, counting) ? { most, least } : undefined;
      counts.set(i, found);
      return found;
    };
    /** A name no program can write, read as `local` says. */
    const hidden = (name: string, i: number, local: Local): IdentifierNode => {
      const node = new IdentifierClass(name);
      const id = symbolId(`${ctx.cell.id}/range/${standIns.size}/${name}/${i}/${fresh.size}`);
      fresh.set(id, { kind: 'local', id, name, cellId: ctx.cell.id });
      cellBindings.set(node, id);
      added.set(node, id);
      locals.set(id, local);
      return node;
    };
    /** How many members binding `i` has, at the values of the bindings it reads. */
    const countName = (i: number) =>
      hidden('count', i, {
        right: bindings[i].domain,
        written: serialize(bindings[i]),
        at: 'count',
      });
    /** The greatest, or least, `read` over every value of the bindings `i` reads, when it runs. */
    const overDeps = (i: number, which: 'min' | 'max', read: IdentifierNode): Node<object> => {
      const at: Context = {
        ...ctx,
        cell: { ...ctx.cell, bindings: new Map(cellBindings) },
        locals: new Map([...(ctx.locals ?? []), ...locals]),
      };
      const deps = depsOf(i).sort((a, b) => a - b);
      const values = comprehension(
        read,
        deps.map(j => bindings[j]),
        false,
        ast,
        at,
        others.filter(isDefinitionClause)
      );
      return asScalar(extreme(library(which)!, which, values, ast, at), ast, at);
    };
    /**
     * The stand-in's step where the range's own is known only when it runs:
     * 1, or 0 where that one is 0 for some member, which the evaluator
     * reports as it does any step (ticket 1370).
     */
    const stepName = (i: number, step: AST): AST => {
      const written = serialize(step);
      const read = hidden('step', i, { right: step, written, at: 'steps' });
      if (bindingsRead(collectFreeIdentifiers(step)).size === 0) return read;
      const given = standsFor(overDeps(i, 'min', read), written);
      return hidden('least', i, { right: step, written, given });
    };
    /** Whether binding `j`'s values are numbers, as `counting` reads it. */
    const readsAsNumber = (j: number): boolean =>
      isRangeNode(bindings[j].domain) || collectionOf(j, counting).member === 'number';
    /**
     * How far binding `i`'s stand-in steps: known now, or worked out each
     * time the plot runs (ticket 2000), the most members it has over the
     * values of the bindings it reads, which follow a slider. An interval
     * has no list of values to take the most over, so only a collection of
     * one length beside it, `[t, 2*t]`, has an end.
     */
    const ends = (i: number): { end: AST; fixed: boolean; known?: true } => {
      const known = memberCounts(i);
      if (known)
        return { end: real(known.most - 1), fixed: known.least >= known.most, known: true };
      const d = bindings[i].domain;
      const deps = depsOf(i);
      const interval = deps.find(j => isContinuousBinding(bindings[j]));
      if (!isRangeNode(d) && deps.every(readsAsNumber)) {
        const n = constant(collectionOf(i, counting).count);
        if (n !== undefined) return { end: real(n - 1), fixed: true };
      }
      if (interval !== undefined) {
        throw limitError(
          'range-reads-interval',
          d.range,
          `it reads \`${names[interval]}\`, which runs over an interval`
        );
      }
      const { num, plus } = ix(ast, ctx);
      const most = overDeps(i, 'max', countName(i));
      // With no values to read there is no most, `NaN`: no members.
      const some = make(
        { op: 'compare', cmp: '>=', left: most, right: num(0) },
        originOf(ctx, ast),
        ctx.alloc
      );
      const written = serialize(d);
      const given = standsFor(plus(pickNode(some, [num(0), most], ast, ctx), num(-1)), written);
      return { end: hidden('most', i, { right: d, written, given }), fixed: false };
    };

    const keeps: AST[] = [];
    const rewritten = bindings.map((b, i): BindingNode => {
      if (reads[i].size === 0) return b;
      const d = b.domain;
      const continuous = isContinuousBinding(b);
      const { variable, symbol } = standIn(b, continuous, ctx);
      cellBindings.set(variable, symbol);
      added.set(variable, symbol);
      let right: AST;
      let domain: RangeNode;
      const picks = !isRangeNode(d);
      if (picks) {
        const { end, fixed } = ends(i);
        right = d;
        domain = new RangeClass(real(0), end);
        if (!fixed) {
          const keep = placed(new ComparisonClass('<', variable, countName(i)), d);
          pickKeeps.add(keep);
          keeps.unshift(keep);
        }
      } else if (continuous) {
        const open = b.interval?.openStart || b.interval?.openEnd;
        right = new SumClass([d.start, new ProductClass([minus(d.end, d.start), variable])]);
        domain = new RangeClass(real(0), real(1));
        keeps.push(placed(new ComparisonClass(open ? '<' : '<=', d.start, d.end), d));
      } else {
        const step = d.step ?? real(1);
        right = new SumClass([d.start, new ProductClass([variable, step])]);
        const { end, known } = ends(i);
        domain = new RangeClass(real(0), end, d.step && !known ? stepName(i, d.step) : undefined);
        const q = new ProductClass([minus(d.end, d.start), new PowerClass([step, real(-1)])]);
        keeps.push(
          placed(
            new LogicalAndClass([
              new ComparisonClass('>=', q, real(0)),
              new LogicalOrClass([
                new ComparisonClass('<=', variable, new SumClass([q, real(1e-9)])),
                new ComparisonClass('<=', variable, new ProductClass([q, real(1 + 1e-9)])),
              ]),
            ]),
            d
          )
        );
      }
      locals.set(symbolsOf[i], {
        right: picks ? d : placed(right, d),
        written: serialize(b),
        ...(picks ? { at: variable } : {}),
      });
      const made = placed(new BindingClass(variable, placed(domain, d), b.interval), b);
      standInText.set(made, serialize(b));
      if (picks) pickSteps.add(made);
      return made;
    });
    const cell: ResolvedCell = { ...ctx.cell, bindings: cellBindings };
    if (!ctx.inlinedFrom && !ctx.dry) {
      const clauseLocals = withClauses(others, ctx).locals ?? new Map<SymbolId, Local>();
      const before = rangeScopes.get(ctx.cell.id);
      rangeScopes.set(ctx.cell.id, {
        cell: { ...cell, bindings: new Map([...(before?.cell.bindings ?? []), ...cellBindings]) },
        bindings: new Map([...(before?.bindings ?? []), ...added]),
        locals: new Map([...(before?.locals ?? []), ...clauseLocals, ...locals]),
      });
    }
    return { bindings: rewritten, others: [...keeps, ...others], ctx: { ...ctx, cell, locals } };
  };

  /** A comprehension's conditions (D53 §3): the clauses that neither bind nor define. */
  const conditionClauses = (clauses: readonly AST[] | undefined): AST[] =>
    (clauses ?? []).filter(c => !isBindingNode(c) && !isDefinitionClause(c));

  /** The conjunction of `conditions`, or undefined when there are none. */
  const conditionNode = (conditions: readonly AST[], ast: AST, ctx: Context) => {
    if (conditions.length === 0) return undefined;
    const nodes: Node<object>[] = [];
    for (const c of conditions) {
      const node = elab(c, ctx);
      // Past the members of a collection there is nothing the others can read.
      if (pickKeeps.has(c) && interpreter?.raw(node, definitions) === false) return node;
      nodes.push(node);
    }
    return nodes.length === 1
      ? nodes[0]
      : make({ op: 'and', terms: nodes }, originOf(ctx, ast), ctx.alloc);
  };

  /** Whether `n` reads a comprehension's or a lift's index. */
  const readsIndex = (root: Node<object>): boolean => {
    let found = false;
    walkNodes(root, n => {
      if (found) return undefined;
      if (n.op !== 'ref') return children(n);
      found = (fresh.get(n.symbol) ?? symbols.get(n.symbol)).kind === 'bound';
      return undefined;
    });
    return found;
  };

  /** Whether `n` reads an axis of the plane, itself or through a definition. */
  const readsAxes = (root: Node<object>): boolean => {
    let found = false;
    walkNodes(root, n => {
      if (found) return undefined;
      if (n.op !== 'ref') return children(n);
      const symbol = fresh.get(n.symbol) ?? symbols.get(n.symbol);
      found = symbol.kind === 'axis' && !symbol.input;
      const def = definitions.get(n.symbol);
      return def && [def];
    });
    return found;
  };

  /**
   * A set over the points of the plane (D53 §3 has none): a member kept or
   * not, or placed, by the axes (ticket 1363). It names the axes it reads.
   */
  const overAxes = (ast: AST, ctx: Context): ElaborationError => {
    const names = new Set<string>();
    const visit = (e: AST): AST => {
      if (isIdentifierNode(e)) {
        const symbol = ctx.cell.bindings.get(e);
        if (symbol && symbols.get(symbol).kind === 'axis') names.add(e.name);
        return e;
      }
      return mapChildren(e, visit);
    };
    visit(ast);
    const instead = names.size > 0 ? giveRanges([...names].sort()) : undefined;
    return limitError('set-over-axes', ast.range, undefined, 'type', instead);
  };

  /** Where the conditions fail, for a drawn comprehension's `omit` (ticket 1344). */
  const omitOf = (conditions: readonly AST[], ast: AST, ctx: Context) => {
    const keep = conditionNode(conditions, ast, ctx);
    if (keep && readsAxes(keep)) throw overAxes(ast, ctx);
    return (
      keep && make({ op: 'not', arg: keep }, { ...originOf(ctx, ast), clause: true }, ctx.alloc)
    );
  };

  const interpreter = registry ? createInterpreter(registry, symbols) : undefined;

  /**
   * Whether a member is kept, when its conditions can be decided now: true,
   * false, or undefined when they read something known only when it runs.
   */
  const decide = (keep: Node<object>, conditions: readonly AST[]): boolean | undefined => {
    const v = interpreter?.raw(keep, definitions);
    if (v === undefined) return undefined;
    if (typeof v !== 'boolean') {
      throw typeError(
        `a condition is true or false; \`${conditions.map(c => serialize(c)).join(', ')}\` is a number`,
        conditions[0],
        'condition-needed'
      );
    }
    return v;
  };

  /**
   * Whether `ast`, read in `ctx`, can differ from member to member of the
   * comprehension written in `outer` that binds `own`: it reads one of
   * those names, or one given its value inside (a parameter of a function
   * the element calls, a clause's definition).
   */
  const readsMember = (
    ast: AST,
    ctx: Context,
    outer: Context,
    own: ReadonlySet<SymbolId>
  ): boolean => {
    const given = (id: IdentifierNode): boolean => {
      const symbol = ctx.cell.bindings.get(id);
      if (!symbol) return false;
      return (
        own.has(symbol) ||
        ctx.subst.get(symbol) !== outer.subst.get(symbol) ||
        ctx.tsubst?.get(symbol) !== outer.tsubst?.get(symbol) ||
        ctx.csubst?.get(symbol) !== outer.csubst?.get(symbol) ||
        ctx.locals?.get(symbol) !== outer.locals?.get(symbol)
      );
    };
    const reads = (n: unknown): boolean => {
      if (Array.isArray(n)) return n.some(reads);
      if (typeof n !== 'object' || n === null) return false;
      const node = n as AST;
      return isIdentifierNode(node) ? given(node) : Object.values(node).some(reads);
    };
    return reads(ast);
  };

  /**
   * One member of a comprehension: `element` in `at` (D53 §7, ticket
   * 2030). Lifting is shorthand for a comprehension inside this one, so a
   * collection that reads the clauses' names, `[ (k, [k, 2*k]) : k in
   * 1..3 ]`, is read once per member here, where `k` has a value, with
   * whatever is read beside it. One that reads none of them is left to
   * the expression around the comprehension.
   */
  const memberLifted = (
    element: AST,
    at: Context,
    outer: Context,
    own: ReadonlySet<SymbolId>
  ): Value => {
    if (!at.lift || at.dry) return value(element, at);
    const { found, fixed } = at.lift;
    const here: Found = new Map();
    const first = value(element, { ...at, lift: { found: here, ...(fixed ? { fixed } : {}) } });
    if (here.size === 0) return first;
    if ([...here.values()].some(f => readsMember(f.ast, f.ctx, outer, own))) {
      const factors = [...here].filter(
        ([key]) => !(key instanceof MemberKey && here.has(key.outer))
      );
      const run = (c: Context): Value =>
        value(element, {
          ...c,
          lift: { ...c.lift, fixed: new Map([...(fixed ?? []), ...(c.lift?.fixed ?? [])]) },
        });
      return close(factors, element, at, run, first);
    }
    // Nothing outside reads them: the error `single` gives.
    if (!found) return value(element, at);
    for (const [key, f] of here) if (!found.has(key)) found.set(key, f);
    return first;
  };

  /** A comprehension over ranges, whose members `list` gives when one is read. */
  const steppedCollection = (
    known: { ordered: boolean; member: string; family: () => FamilyParts },
    list: () => FiniteCollection
  ): FiniteCollection => {
    let made: FiniteCollection | undefined;
    const c = { kind: 'collection', stepped: true, ...known };
    for (const key of ['count', 'items', 'at', 'sweep', 'filtered'] as const) {
      Object.defineProperty(c, key, { enumerable: true, get: () => (made ??= list())[key] });
    }
    return c as unknown as FiniteCollection;
  };

  /**
   * `[ e : k in C, … ]` and `{ e : k in C, … }` with membership clauses
   * (D53 §3): every combination, the last clause varying fastest. A list
   * is built from lists only.
   */
  const comprehension = (
    element: AST,
    clauses: readonly BindingNode[],
    ordered: boolean,
    ast: AST,
    outer: Context,
    others: readonly AST[] = []
  ): Collection => {
    // A range that reads the comprehension's names (ticket 1378).
    const r = independentRanges(clauses, others, ordered, ast, outer);
    if (r) return comprehension(element, r.bindings, ordered, ast, r.ctx, r.others);
    if (clauses.some(isContinuousBinding)) {
      return continuousComprehension(element, clauses, ordered, ast, outer, others);
    }
    // The bindings' domains are read outside; the element and the other
    // clauses see the names the clauses define (D53 §3, ticket 1344).
    const ctx = withClauses(others, outer);
    const conditions = conditionClauses(others);
    /** The element, with what it reads of the clauses' names lifted inside it. */
    const elementIn = (at: Context): Value => memberLifted(element, at, outer, own);
    const own = new Set<SymbolId>();
    const domains = clauses.map(b => {
      const symbol = ctx.cell.bindings.get(b.variable);
      if (!symbol)
        throw new ElaborationError(
          `${b.variable.name} was not resolved`,
          b.range,
          'resolve',
          'internal-error'
        );
      const c = clauseCollection(
        b,
        outer,
        ordered,
        () => `{ ${serialize(element)} : ${clauses.map(x => serialize(x)).join(', ')} }`
      );
      checkPattern(b, c, ctx, others);
      own.add(symbol);
      return { symbol, c };
    });
    if (clauses.length === 1) intervalHint(clauses[0], outer);
    // Its members over one binding per clause (ticket 1346), for a family
    // of graphs or relations: a range's parameter stepped, a written-out
    // collection's numbers or tuples listed, else member `i` over a stepped
    // index. Built only when drawn.
    // An empty list has no family: there is nothing to read its name as. An
    // empty range still has its parameter.
    const empty = domains.some(d => !d.c.range && d.c.items?.length === 0);
    const family =
      !empty && domains.every(d => d.c.range || hasMember(d.c))
        ? (): FamilyParts => {
            const scope = new Map<SymbolId, Value>();
            const bindings = domains.flatMap((d, k) =>
              clauseBindings(d.symbol, clauses[k], d.c, ctx, scope).map(b =>
                withWritten(b, clauses[k])
              )
            );
            const inner = withMembers(ctx, scope);
            const omit = omitOf(conditions, ast, inner);
            return {
              bindings,
              element: elementIn({ ...inner, inSet: true }),
              scope,
              ...(omit ? { omit } : {}),
            };
          }
        : undefined;
    // Once: its symbols are fresh, and a display reads the same ones.
    let parts: FamilyParts | undefined;
    const once = family && (() => (parts ??= family()));
    const members = (): FiniteCollection => {
      const withFamily = (c: FiniteCollection): FiniteCollection =>
        once ? { ...c, family: once } : c;
      // Over one range, the element over the range's parameter, for today's
      // stepped lowering of a drawing or a polygon's vertices (ticket 1343),
      // with where its conditions fail (ticket 1344).
      const sweepOf = (one: (typeof domains)[number]) => {
        // An element that reads an enclosing comprehension's index is not
        // stepped by this range alone; a function's argument, such as a
        // slider passed on, is one value (ticket 2172).
        if ([...ctx.subst.values()].some(readsIndex)) return undefined;
        if (!one.c.range) return composedSweep(one);
        try {
          const free = elementIn(ctx);
          const omit = omitOf(conditions, ast, ctx);
          return {
            symbol: one.symbol,
            element: free,
            range: one.c.range,
            ...(omit ? { omit } : {}),
          };
        } catch (e) {
          notApplicable(e);
          return undefined;
        }
      };
      // `v in E` over a comprehension with a sweep of its own, `E := [ g(k) :
      // k in 0..n - 1 ]` or one whose conditions read a slider (tickets 2186,
      // 2191): the same parameter, with `v` its element there, and the
      // members either leaves out omitted. Without this a count known only
      // when it runs drew nothing.
      const composedSweep = (one: (typeof domains)[number]) => {
        let inner: Collection['sweep'];
        try {
          inner = one.c.sweep ?? one.c.filtered?.sweep();
        } catch (e) {
          notApplicable(e);
          return undefined;
        }
        if (!inner) return undefined;
        try {
          const bound = bindMember(ctx, one.symbol, inner.element);
          const free = elementIn(bound);
          const own = omitOf(conditions, ast, bound);
          const omit =
            inner.omit && own
              ? make({ op: 'or', terms: [inner.omit, own] }, originOf(ctx, ast), ctx.alloc)
              : (inner.omit ?? own);
          return {
            symbol: inner.symbol,
            element: free,
            range: inner.range,
            ...(omit ? { omit } : {}),
          };
        } catch (e) {
          notApplicable(e);
          return undefined;
        }
      };
      // A count known only when it runs (ticket 1372): member `i` binds each
      // clause to its member at `i`'s digit, the last clause fastest.
      const one = domains.length === 1 ? domains[0] : undefined;
      const counts = domains.map(d => d.c.count);
      const known = counts.map(constant);
      const count = one
        ? one.c.count
        : known.every(n => n !== undefined)
          ? literal(
              (known as number[]).reduce((a, b) => a * b, 1),
              ast,
              ctx
            )
          : make({ op: 'product', terms: counts }, originOf(ctx, ast), ctx.alloc);
      const bind = (i: Node<object>): Context => {
        const at = one ? [i] : digits(i, counts, ast, ctx);
        return domains.reduce(
          (inner, d, g) => bindMember(inner, d.symbol, memberAt(d.c, at[g], ast, ctx)),
          ctx
        );
      };
      // Conditions known only when it runs (ticket 1383): its members are
      // the candidates, every combination, that the conditions keep.
      const filteredCollection = (member: string): FiniteCollection =>
        filtered(ordered, member, {
          total: count,
          candidate: j => elementIn(bind(j)),
          keep: j => conditionNode(conditions, ast, bind(j))!,
          own: one ? () => sweepOf(one) : undefined,
          ast,
          ctx,
        });
      // Points that read a flow are drawn from its family (ticket 2221), one
      // trajectory a start: written out, each would integrate on its own.
      const many = domains.length > 1 && conditions.length === 0 && constant(count) !== 0;
      const first = many ? elementIn(bind(literal(0, ast, ctx))) : undefined;
      const flows = first !== undefined && memberReadsFlow(first) && once !== undefined;
      const total = domains.every(d => d.c.items)
        ? domains.reduce((n, d) => n * d.c.items!.length, 1)
        : undefined;
      // Too many to write out (ticket 1379): one element over the bindings.
      if (total !== undefined && total > REDUCE_MAX) throw liftSize(total, REDUCE_MAX, ast);
      if (total !== undefined && total <= LIST_MAX && !flows) {
        // Over one range with no condition (ticket 2500): its members are
        // built when read. A polygon draws its sweep and reads none; building
        // a few hundred elements up front, each inlining what it calls, took
        // most of a second for a set of them.
        const sweep =
          one?.c.range && one.c.at && conditions.length === 0 ? sweepOf(one) : undefined;
        const at = one?.c.at;
        if (one && at && sweep && total > 1) {
          const memberOf = (m: Value) => elementIn(bindMember(ctx, one.symbol, m));
          // The first member, now: its type, and any error in the element.
          const first = listed(ordered, [memberOf(one.c.items![0])], ast, ctx);
          let built: FiniteCollection | undefined;
          const c = withFamily({
            kind: 'collection',
            ordered,
            count: literal(total, ast, ctx),
            member: first.member,
            at: (i: Node<object>) => elementIn(bindMember(ctx, one.symbol, at(i))),
            sweep,
          });
          // After `withFamily`: a spread would read it.
          Object.defineProperty(c, 'items', {
            enumerable: true,
            get: () => (built ??= listed(ordered, one.c.items!.map(memberOf), ast, ctx)).items,
          });
          return c;
        }
        const items: Value[] = [];
        // Each kept member's clause values, one per clause.
        const rows: Value[][] = [];
        let undecided: Context | undefined;
        const visit = (k: number, inner: Context, row: Value[]) => {
          if (k === domains.length) {
            const keep = conditionNode(conditions, ast, inner);
            const kept = keep ? decide(keep, conditions) : true;
            if (kept === undefined) undecided ??= inner;
            if (kept !== false) {
              items.push(elementIn(inner));
              rows.push(row);
            }
            return;
          }
          for (const m of domains[k].c.items!) {
            visit(k + 1, bindMember(inner, domains[k].symbol, m), [...row, m]);
          }
        };
        visit(0, ctx, []);
        if (undecided) {
          const member = items.length > 0 ? oneType(items, ast) : 'number';
          return withFamily(filteredCollection(member));
        }
        const c = listed(ordered, items, ast, ctx);
        // Member `i` is also a formula in `i`: `P[k]` with a slider `k` reads
        // it (ticket 1342), and a graph lifted over the members (`y = {a
        // sin(x - k) : k in 1..3, a in 1..3}`) is drawn from it, as members
        // that read the axes are not numbers to list (ticket 2540). Over
        // every combination, each clause is bound to its digit of `i`; where
        // a condition removed some, to its value in the kept row `i`.
        const nth =
          items.length === 0
            ? undefined
            : items.length === total
              ? one?.c.at && one.c.range
                ? (i: Node<object>) => elementIn(bindMember(ctx, one.symbol, one.c.at!(i)))
                : (i: Node<object>) => elementIn(bind(i))
              : (i: Node<object>) =>
                  value(
                    element,
                    domains.reduce(
                      (inner, d, g) =>
                        bindMember(
                          inner,
                          d.symbol,
                          pickValue(
                            i,
                            rows.map(r => r[g]),
                            ast,
                            ctx
                          )
                        ),
                      ctx
                    )
                  );
        const ownSweep = one?.c.at && one.c.range ? sweepOf(one) : undefined;
        return withFamily({
          ...c,
          ...(nth ? { at: nth } : {}),
          ...(ownSweep ? { sweep: ownSweep } : {}),
        });
      }
      const sample = first ?? elementIn(bind(literal(0, ast, ctx)));
      const sweep = one ? sweepOf(one) : undefined;
      if (conditions.length > 0) {
        // How many members pass is known only when it runs (ticket 1383).
        return withFamily(filteredCollection(kindOf(sample)));
      }
      return withFamily({
        kind: 'collection',
        ordered,
        count,
        at: i => elementIn(bind(i)),
        ...(sweep ? { sweep } : {}),
        member: kindOf(sample),
      });
    };
    /** What the element is over the clauses' parameters, where it has a meaning there. */
    const steppedMember = (): string | undefined => {
      try {
        const v = once?.().element;
        // One of several kinds has no one drawing to step.
        return v && !(v.kind === 'drawing' && v.others) ? kindOf(v) : undefined;
      } catch (e) {
        notApplicable(e);
        return undefined;
      }
    };
    // Over ranges, and as a drawing over anything, it is drawn by stepping
    // through its clauses: its members are listed when something reads one.
    const many = domains.reduce((n, d) => n * (d.c.stepped ? NaN : (d.c.items?.length ?? NaN)), 1);
    const ranges = domains.every(d => d.c.range);
    if (ranges || many > LIST_MAX) {
      const member = steppedMember();
      if (member === 'drawing' || (ranges && member !== undefined)) {
        return steppedCollection({ ordered, member, family: once! }, members);
      }
    }
    const listedOut = members();
    // A list that holds drawings stays one: they are written out already.
    const holdsDrawings = domains.some(d => d.c.member === 'drawing');
    if (listedOut.member !== 'drawing' || !once || holdsDrawings) return listedOut;
    if (steppedMember() === 'drawing') {
      return steppedCollection({ ordered, member: 'drawing', family: once }, () => listedOut);
    }
    // A clause's member cannot be read by its position: a style cannot read it.
    return { ...listedOut, unread: new Set(domains.map(d => d.symbol)) };
  };

  /**
   * A comprehension with an interval clause (D53 §4, ticket 1344): a
   * curve, or with order a path, as a value. Its stepped bindings make it
   * a family; two intervals are a region (ticket 1355).
   */
  const continuousComprehension = (
    element: AST,
    clauses: readonly BindingNode[],
    ordered: boolean,
    ast: AST,
    outer: Context,
    others: readonly AST[]
  ): Collection => {
    const conditions = conditionClauses(others);
    const members = new Map<SymbolId, Value>();
    const bindings = curveBindings(clauses, ordered, ast, outer, others, members);
    const ctx = withClauses(others, withMembers(outer, members));
    const here: Found = new Map();
    const free = value(
      element,
      ctx.lift?.found ? { ...ctx, lift: { ...ctx.lift, found: here } } : ctx
    );
    const own = new Set(bindings.map(b => b.symbol));
    for (const [key, f] of here) {
      // One curve per member, the members changing along the set (ticket
      // 2030): `{ (t, [k, 2*k]) : k in 1..2, 0 <= t <= 1 }`.
      if (readsMember(f.ast, f.ctx, outer, own)) {
        throw limitError(
          'family-over-list',
          f.ast.range,
          `\`${serialize(bare(f.ast))}\` reads a name of the set it is in`
        );
      }
      if (!ctx.lift!.found!.has(key)) ctx.lift!.found!.set(key, f);
    }
    if (free.kind === 'collection' && free.curve) throw limitError('continuous-value', ast.range);
    const omit = omitOf(conditions, ast, ctx);
    return {
      kind: 'collection',
      ordered,
      curve: {
        bindings,
        element: free,
        scope: members,
        ...(omit ? { omit } : {}),
        read: at => value(element, { ...ctx, subst: new Map([...ctx.subst, ...at]) }),
      },
      member: kindOf(free),
    };
  };

  /** The bindings of a comprehension over an interval; `members` gets what each name reads. */
  const curveBindings = (
    clauses: readonly BindingNode[],
    ordered: boolean,
    ast: AST,
    ctx: Context,
    others: readonly AST[],
    members: Map<SymbolId, Value>
  ): SetBinding<object>[] => {
    const set = new SetBuilderClass(ast, [...clauses], ordered, [...others]);
    try {
      return setBindings(ast.range ? setRange(set, ast.range) : set, ctx, members);
    } catch (e) {
      if (!(e instanceof NotDrawn)) throw e;
    }
    // A clause over something whose members cannot be stepped through.
    for (const b of clauses) {
      if (isRangeNode(b.domain)) continue;
      const c = value(b.domain, ctx);
      if (c.kind === 'collection' && c.curve) {
        throw typeError(
          `\`${b.variable.name} in …\` takes a finite collection, and \`${serialize(bare(b.domain))}\` is ${describeValue(c)}`,
          b.domain,
          'wrong-argument'
        );
      }
      if (c.kind === 'collection' && hasMember(c) && !(ordered && !c.ordered)) continue;
      throw limitError('family-over-list', b.domain.range);
    }
    throw limitError('family-over-list', ast.range);
  };

  /** An equality condition over an interval keeps isolated points (design ticket 1352). */
  const equalityOnInterval = (conditions: readonly AST[]): void => {
    const equality = (c: AST): boolean =>
      (isComparisonNode(c) && c.operator === '==') ||
      (isLogicalAndNode(c) && c.terms.some(equality));
    const eq = conditions.find(equality);
    if (eq) throw limitError('equality-condition', eq.range);
  };

  /**
   * `first(P)`, `last(P)` of a path (D53 §4): its element at the ends of
   * its bindings. An open end (`0 < t`) has no first member.
   */
  const pathEnd = (
    c: Collection,
    name: 'first' | 'last',
    ast: CallExpressionNode,
    ctx: Context
  ): Value => {
    const curve = c.curve!;
    const written = serialize(bare(ast));
    const at = new Map<SymbolId, Node<object>>();
    for (const b of curve.bindings) {
      if (b.continuous) {
        if (name === 'first' ? b.openStart : b.openEnd) {
          throw typeError(
            `\`${written}\`: the path's interval is open at its ${name === 'first' ? 'start' : 'end'} (\`<\`), so it has no ${name} member; write \`<=\``,
            ast,
            'step-needed'
          );
        }
        at.set(b.symbol, name === 'first' ? b.start : b.end);
        continue;
      }
      if (name === 'first') {
        at.set(b.symbol, b.start);
        continue;
      }
      // The last member of a stepped range: a + floor((b - a) / h) * h.
      const [a, e, h] = [b.start, b.end, b.step ?? literal(1, ast, ctx)].map(constant);
      if (a === undefined || e === undefined || h === undefined) {
        // Ends known only when it runs (ticket 1372): the same formula, and
        // `NaN` where the range is empty.
        const { num, plus, neg, times, over, call } = ix(ast, ctx);
        const step = b.step ?? num(1);
        const fl = call('floor', plus(over(plus(b.end, neg(b.start)), step), num(1e-9)));
        const end = plus(b.start, times(fl, step));
        at.set(b.symbol, pickNode(call('max', num(0), neg(fl)), [end], ast, ctx));
        continue;
      }
      const q = (e - a) / h;
      at.set(b.symbol, literal(a + Math.floor(q + 1e-9 * Math.max(1, Math.abs(q))) * h, ast, ctx));
    }
    return curve.read(at);
  };

  /**
   * How to step the interval of `at`, in the names it was written with:
   * `step it, `t in 0..1..0.01``; and the edit, where `at` is written here.
   */
  const stepTheInterval = (c: Collection, at: AST): { how: string; fixes: Fix[] } => {
    const b = c.curve?.bindings.find(x => x.continuous);
    if (!b) return { how: 'step its interval, such as `t in 0..1..0.01`', fixes: [] };
    const [a, e] = [constant(b.start), constant(b.end)];
    const by = a !== undefined && e !== undefined ? roundStep(Math.abs(e - a)) : 0.1;
    const [from, to] = [nodeText(b.start, symbols), nodeText(b.end, symbols)];
    const text = `${symbols.get(b.symbol).name} in ${from}..${to}..${by}`;
    const written = bare(at);
    const clause = isSetBuilderNode(written)
      ? written.bindings.find(isContinuousBinding)
      : undefined;
    const range = clause?.range;
    return {
      how: `step it, \`${text}\``,
      fixes: range
        ? [{ title: `Write \`${text}\``, edits: [{ range: [range[0], range[1]], text }] }]
        : [],
    };
  };

  /** A finite-only function of a curve or a path: a `type` error (D53 §4). */
  const finiteOnly: (
    c: Collection,
    what: string,
    ast: AST,
    at?: AST
  ) => asserts c is FiniteCollection = (c, what, ast, at = ast) => {
    if (!c.curve) return;
    const { how, fixes } = stepTheInterval(c, at);
    throw typeError(
      `${what} needs a finite collection, and \`${serialize(bare(at))}\` is ${describeCurve(c)}; ${how}`,
      ast,
      'step-needed',
      fixes
    );
  };

  /**
   * A finite comprehension whose conditions read something known only when
   * it runs, such as a slider (tickets 1344, 1383): an ordinary collection
   * whose members are found when it runs. Its `count` counts the
   * candidates kept; member `i` is candidate `j`, where `j` is how many
   * candidates have fewer than `i + 1` kept up to and including them.
   * Both are loops (`reduce`) over the candidates, and the choice between
   * a candidate and nothing is a `pick` by the condition, so no array
   * exists when it runs and a slider changes only uniforms. It is drawn as
   * its candidates with the ones left out omitted: over its range's own
   * parameter (`own`) where it has one, else over a fresh index.
   */
  const filtered = (
    ordered: boolean,
    member: string,
    parts: {
      total: Node<object>;
      candidate: (j: Node<object>) => Value;
      keep: (j: Node<object>) => Node<object>;
      own?: () => Collection['sweep'];
      ast: AST;
      ctx: Context;
    }
  ): FiniteCollection => {
    const { total, candidate, keep, own, ast, ctx } = parts;
    const { num, plus, neg } = ix(ast, ctx);
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const last = plus(total, neg(num(1)));
    /** `reduce sum` over the candidates `j` of `body(j)`. */
    const over = (name: string, body: (j: Node<object>) => Node<object>): Node<object> => {
      const symbol = loopIndex(name, 'sum', ctx);
      return node({
        op: 'reduce',
        reducer: 'sum',
        symbol,
        domain: 'range',
        bounds: [num(0), last, num(1)],
        body: body(node({ op: 'ref', symbol })),
      });
    };
    /** 1 where `c` holds, else 0. */
    const one = (c: Node<object>) => pickNode(c, [num(0), num(1)], ast, ctx);
    const count = over('j', j => one(keep(j)));
    /**
     * The candidate that is member `i`: past the last when there is none.
     * One pass, whose state is how many were kept so far and the one found
     * (ticket 2220).
     */
    const candidateOf = (i: Node<object>): Node<object> => {
      const state = [iterateSymbol('kept', 0, ctx, ast), iterateSymbol('found', 1, ctx, ast)];
      const counter = iterateSymbol('candidate', 'counter', ctx, ast);
      const [seen, found, j] = [...state, counter].map(symbol => node({ op: 'ref', symbol }));
      const isKept = keep(j);
      const here = node({ op: 'compare', cmp: '==', left: seen, right: i });
      return node({
        op: 'iterate',
        index: 1,
        state,
        counter,
        step: [
          pickNode(isKept, [seen, plus(seen, num(1))], ast, ctx),
          pickNode(isKept, [found, pickNode(here, [found, j], ast, ctx)], ast, ctx),
        ],
        start: [num(0), total],
        count: total,
      });
    };
    const sweep = (): NonNullable<Collection['sweep']> => {
      const mine = own?.();
      if (mine) return mine;
      const symbol = freshIndex('j', ctx);
      const j = node({ op: 'ref', symbol });
      const kept = keep(j);
      if (readsAxes(kept)) throw overAxes(ast, ctx);
      return {
        symbol,
        element: candidate(j),
        range: { start: num(0), end: last, step: num(1) },
        omit: node({ op: 'not', arg: kept }),
      };
    };
    let drawn: Collection['sweep'];
    try {
      drawn = sweep();
    } catch (e) {
      notApplicable(e);
      drawn = undefined;
    }
    return {
      kind: 'collection',
      ordered,
      count,
      at: i => inRange(i, count, candidate(candidateOf(i)), ast, ctx),
      filtered: { total, candidate, keep, sweep },
      ...(drawn ? { sweep: drawn } : {}),
      member,
    };
  };

  /** `sum(C)`, `prod(C)` (D53 §6): componentwise for tuples; 0 and 1 when empty. */
  /**
   * Past this many members, `sum`, `prod`, `min` and `max` of a collection
   * that gives a member by index loop over it (ticket 2186): a chain as
   * long as the list made code that grew with it (800 members, 340k
   * characters). Fewer stay a chain, which folds.
   */
  const LOOP_FROM = 16;
  /**
   * How many members `c` has, when they are read by index in a loop. Asked
   * of the count and not of `items`, which would build them (ticket 2200).
   */
  const loopLength = (c: Collection): number | undefined => {
    const n = c.at ? constant(c.count) : undefined;
    return n !== undefined && n > LOOP_FROM ? n : undefined;
  };

  const reduceCollection = (
    op: 'sum' | 'prod',
    c: Collection,
    ast: CallExpressionNode | AST,
    ctx: Context,
    index?: SymbolId
  ): Value => {
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const name = serialize(bare(ast));
    finiteOnly(c, op, ast, isCallExpressionNode(ast) ? (ast.args[0] ?? ast) : ast);
    if (c.member !== 'number' && !/tuple$/.test(c.member)) {
      throw typeError(
        `\`${name}\`: ${op} takes numbers or tuples, and \`${serialize(bare(isCallExpressionNode(ast) ? (ast.args[0] ?? ast) : ast))}\` has ${plural(c.member)}`,
        ast,
        'wrong-argument'
      );
    }
    if (op === 'prod' && c.member !== 'number') {
      throw typeError(
        `\`${name}\` multiplies ${plural(c.member)}; tuples have no product`,
        ast,
        'tuple-arithmetic'
      );
    }
    const combine = (terms: Node<object>[]): Node<object> =>
      terms.length === 0
        ? literal(op === 'sum' ? 0 : 1, ast, ctx)
        : terms.length === 1
          ? terms[0]
          : node({ op: op === 'sum' ? 'sum' : 'product', terms });
    if (c.filtered) {
      // Conditions known only when it runs (ticket 1383): a loop over the
      // candidates, each a term where it is kept and the identity where not.
      const f = c.filtered;
      const symbol = index ?? loopIndex('j', op, ctx);
      const j = node({ op: 'ref', symbol });
      const kept = f.keep(j);
      const unit = literal(op === 'sum' ? 0 : 1, ast, ctx);
      const loop = (body: Node<object>) =>
        node({
          op: 'reduce',
          reducer: op,
          symbol,
          domain: 'range',
          bounds: [
            literal(0, ast, ctx),
            node({ op: 'sum', terms: [f.total, literal(-1, ast, ctx)] }),
            literal(1, ast, ctx),
          ],
          body: pickNode(kept, [unit, body], ast, ctx),
        });
      const m = f.candidate(j);
      if (m.kind === 'scalar') return { kind: 'scalar', node: loop(m.node) };
      if (m.kind === 'tuple') return inShapeOf(m, m.numbers.map(loop));
      throw typeError(`\`${name}\`: ${op} takes numbers or tuples`, ast, 'wrong-argument');
    }
    const many = loopLength(c);
    if (many !== undefined) {
      // Many members, each a member of a range (ticket 2186): a loop, not a
      // sum as long as the list.
      const symbol = index ?? loopIndex('i', op, ctx);
      const m = c.at!(node({ op: 'ref', symbol }));
      const loop = (body: Node<object>) =>
        node({
          op: 'reduce',
          reducer: op,
          symbol,
          domain: 'range',
          bounds: [literal(0, ast, ctx), literal(many - 1, ast, ctx), literal(1, ast, ctx)],
          body,
        });
      if (m.kind === 'scalar') return { kind: 'scalar', node: loop(m.node) };
      if (m.kind === 'tuple') return inShapeOf(m, m.numbers.map(loop));
    }
    if (c.items) {
      if (c.member === 'number') {
        return {
          kind: 'scalar',
          node: combine(c.items.map(v => (v as { node: Node<object> }).node)),
        };
      }
      const ts = c.items as readonly TupleValue[];
      return inShapeOf(
        ts[0],
        ts[0].numbers.map((_, k) => combine(ts.map(t => t.numbers[k])))
      );
    }
    // A count known only when it runs: a loop over member `i` (ticket 1372).
    const symbol = index ?? loopIndex('i', op, ctx);
    const i = make({ op: 'ref', symbol }, originOf(ctx, ast), ctx.alloc);
    const member = memberAt(c, i, ast, ctx);
    const last = node({ op: 'sum', terms: [c.count, literal(-1, ast, ctx)] });
    const loop = (body: Node<object>) =>
      node({
        op: 'reduce',
        reducer: op,
        symbol,
        domain: 'range',
        bounds: [literal(0, ast, ctx), last, literal(1, ast, ctx)],
        body,
      });
    if (member.kind === 'scalar') return { kind: 'scalar', node: loop(member.node) };
    if (member.kind === 'tuple') return inShapeOf(member, member.numbers.map(loop));
    throw typeError(`\`${name}\`: ${op} takes numbers or tuples`, ast, 'wrong-argument');
  };

  /**
   * `min(C)`, `max(C)` (D53 §5): a chain of the two-argument functions; a
   * loop over member `i` when the count is known only when it runs (ticket
   * 1372), `NaN` when it is then empty.
   */
  const extreme = (
    fn: SymbolId,
    which: 'min' | 'max',
    c: Collection,
    ast: AST,
    ctx: Context
  ): Value => {
    finiteOnly(c, which, ast, isCallExpressionNode(ast) ? (ast.args[0] ?? ast) : ast);
    if (c.member !== 'number') {
      throw typeError(
        `\`${serialize(bare(ast))}\`: ${which} takes real numbers, not ${plural(c.member)}`,
        ast,
        'wrong-argument'
      );
    }
    if (c.filtered) {
      // Conditions known only when it runs (ticket 1383): one pass over the
      // candidates, whose state is the best kept so far and whether there is
      // one (ticket 1379); `NaN` when none is kept.
      const f = c.filtered;
      const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
      const state = [iterateSymbol('best', 0, ctx, ast), iterateSymbol('some', 1, ctx, ast)];
      const counter = iterateSymbol('member', 'counter', ctx, ast);
      const [best, some, j] = [...state, counter].map(symbol => node({ op: 'ref', symbol }));
      const m = f.candidate(j);
      if (m.kind !== 'scalar') {
        throw typeError(
          `\`${serialize(bare(ast))}\`: ${which} takes real numbers`,
          ast,
          'wrong-argument'
        );
      }
      const kept = f.keep(j);
      const [zero, one] = [literal(0, ast, ctx), literal(1, ast, ctx)];
      const better = node({ op: 'call', fn, args: [best, m.node] });
      const after = (index: number) =>
        node({
          op: 'iterate',
          index,
          state,
          counter,
          step: [
            pickNode(kept, [best, pickNode(some, [m.node, better], ast, ctx)], ast, ctx),
            pickNode(kept, [some, one], ast, ctx),
          ],
          start: [zero, zero],
          count: f.total,
        });
      const found = node({ op: 'compare', cmp: '>=', left: after(1), right: one });
      const none = pickNode(found, [one, zero], ast, ctx);
      return { kind: 'scalar', node: pickNode(none, [after(0)], ast, ctx) };
    }
    const many = loopLength(c);
    if (many !== undefined) {
      // Many members, each a member of a range (ticket 2186): a loop, not a
      // chain as long as the list.
      const symbol = loopIndex('i', which, ctx);
      const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
      const member = c.at!(node({ op: 'ref', symbol }));
      if (member.kind === 'scalar') {
        return {
          kind: 'scalar',
          node: node({
            op: 'reduce',
            reducer: which,
            symbol,
            domain: 'range',
            bounds: [literal(0, ast, ctx), literal(many - 1, ast, ctx), literal(1, ast, ctx)],
            body: member.node,
          }),
        };
      }
    }
    if (!c.items) {
      const symbol = loopIndex('i', which, ctx);
      const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
      const member = memberAt(c, node({ op: 'ref', symbol }), ast, ctx);
      if (member.kind !== 'scalar') {
        throw typeError(
          `\`${serialize(bare(ast))}\`: ${which} takes real numbers`,
          ast,
          'wrong-argument'
        );
      }
      const reduce = node({
        op: 'reduce',
        reducer: which,
        symbol,
        domain: 'range',
        bounds: [
          literal(0, ast, ctx),
          node({ op: 'sum', terms: [c.count, literal(-1, ast, ctx)] }),
          literal(1, ast, ctx),
        ],
        body: member.node,
      });
      return { kind: 'scalar', node: reduce };
    }
    if (c.items.length === 0)
      throw typeError(
        `\`${serialize(bare(ast))}\`: an empty collection has no ${which}`,
        ast,
        'empty-list'
      );
    const nodes = c.items.map(v => (v as { node: Node<object> }).node);
    const node = nodes.reduce((acc, n) =>
      make({ op: 'call', fn, args: [acc, n] }, originOf(ctx, ast), ctx.alloc)
    );
    return { kind: 'scalar', node };
  };

  /** What `join`'s parts' members are: one type (D53 §1), an empty part aside. */
  const joinedMember = (parts: readonly Collection[], ast: AST): string => {
    const some = parts.filter(x => !(x.items && x.items.length === 0));
    const kinds = [...new Set(some.map(x => x.member))];
    // Points beside drawings are drawings (D68 L6), as `joinAt` reads them.
    if (kinds.includes('drawing')) {
      const point = (k: string) => k === '2-tuple' || (k === 'number' && complexView);
      if (kinds.every(k => k === 'drawing' || point(k))) return 'drawing';
    }
    if (kinds.length > 1) {
      throw typeError(
        `\`${serialize(bare(ast))}\` has members of different types (${kinds.map(k => (k === 'boolean' ? 'true or false' : `a ${k}`)).join(' and ')}); a collection's members have one type`,
        ast,
        'mixed-members'
      );
    }
    return kinds[0] ?? 'number';
  };

  /**
   * `argmin(L)`, `argmax(L)` (ticket 2505): the index of the least (most)
   * member of the list L, the first one where it repeats; no value for an
   * empty list or one of `NaN`s. A fold along L (ticket 2160) whose state is
   * the best index and member so far, from `(0, L[0])`. Every comparison with
   * `NaN` is false, so a member that is a real number replaces a `NaN` best,
   * and a member that is not (`NaN`, or `sqrt(-1)` computed in ℂ) never
   * replaces anything. There is no `NaN` literal, which the
   * domain analysis would read as never defined: where the best is not a
   * number, the index is picked out of range, as `first` of an empty list is.
   */
  const argBest = (
    name: 'argmin' | 'argmax',
    c: FiniteCollection,
    ast: CallExpressionNode,
    ctx: Context
  ): Value => {
    const origin = originOf(ctx, ast);
    const node = (body: Body) => make(body, origin, ctx.alloc);
    const notNumbers = () =>
      typeError(
        `\`${serialize(bare(ast))}\`: ${name} takes a list of numbers, and \`${serialize(bare(ast.args[0]))}\` has ${plural(c.member)}`,
        ast.args[0],
        'wrong-argument'
      );
    if (c.member !== 'number') throw notNumbers();
    const state = [iterateSymbol('index', 0, ctx, ast), iterateSymbol('best', 1, ctx, ast)];
    const counter = iterateSymbol('member', 'counter', ctx, ast);
    const [index, best, k] = [...state, counter].map(symbol => node({ op: 'ref', symbol }));
    const m = memberAt(c, k, ast.args[0], ctx);
    const zero = literal(0, ast, ctx);
    const head = inRange(zero, c.count, memberAt(c, zero, ast.args[0], ctx), ast, ctx);
    if (m.kind !== 'scalar' || head.kind !== 'scalar') throw notNumbers();
    const v = m.node;
    // Kept where the member is no better than the best, or is `NaN`.
    const noBetter = node({
      op: 'compare',
      cmp: name === 'argmin' ? '>=' : '<=',
      left: v,
      right: best,
    });
    // `<=` reads its sides as reals, `NaN` where one is not real; `==`
    // compares complex numbers, and `i == i` holds.
    const isNumber = node({ op: 'compare', cmp: '<=', left: v, right: v });
    const next = (kept: Node<object>, taken: Node<object>) =>
      node({
        op: 'pick',
        terms: [noBetter, node({ op: 'pick', terms: [isNumber, kept, taken] }), kept],
      });
    const after = (component: number) =>
      node({
        op: 'iterate',
        index: component,
        state,
        counter,
        step: [next(index, k), next(best, v)],
        start: [zero, head.node],
        count: c.count,
      });
    const found = after(1);
    const real = node({ op: 'compare', cmp: '<=', left: found, right: found });
    const missing = node({ op: 'pick', terms: [real, literal(1, ast, ctx), zero] });
    return pickValue(missing, [{ kind: 'scalar', node: after(0) }], ast, ctx);
  };

  /** `length`, `first`, `last`, `join`, `set`, `sum`, `prod`, `argmin`, `argmax` (D53 §5, §6). */
  const collectionCall = (
    name: CollectionFunction,
    ast: CallExpressionNode,
    ctx: Context
  ): Value => {
    const written = serialize(bare(ast));
    const arity = name === 'join' ? undefined : 1;
    if (arity !== undefined && ast.args.length !== arity) {
      throw typeError(`\`${written}\`: ${name} takes one list or set`, ast, 'wrong-argument-count');
    }
    // A collection is required: nothing lifts, and a lifted argument is
    // closed into one (D53 §7).
    const args = ast.args.map(a => asCollection(closed(a, ctx), a, name, ctx));
    const [c] = args;
    const needsOrder = (x: Collection, a: AST) => {
      if (!x.ordered) {
        throw typeError(
          `\`${written}\`: \`${serialize(bare(a))}\` is ${describeValue(x)}, and a set has no order; ${name} takes lists`,
          a,
          'no-order',
          asList(a)
        );
      }
    };
    switch (name) {
      case 'length':
        finiteOnly(c, '`length`', ast, ast.args[0]);
        return { kind: 'scalar', node: c.count };
      case 'first':
      case 'last': {
        needsOrder(c, ast.args[0]);
        if (c.curve) return pathEnd(c, name, ast, ctx);
        if (c.items) {
          if (c.items.length === 0)
            throw typeError(`\`${written}\`: the list is empty`, ast, 'empty-list');
          return c.items[name === 'first' ? 0 : c.items.length - 1];
        }
        // A count known only when it runs (ticket 1372): `NaN` when empty.
        const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
        const i =
          name === 'first'
            ? literal(0, ast, ctx)
            : node({ op: 'sum', terms: [c.count, literal(-1, ast, ctx)] });
        return inRange(i, c.count, memberAt(c, i, ast, ctx), ast, ctx);
      }
      case 'join': {
        args.forEach((x, k) => needsOrder(x, ast.args[k]));
        const joined = args.map((x, k) => {
          finiteOnly(x, '`join`', ast, ast.args[k]);
          return x;
        });
        if (!joined.every(x => x.items)) {
          // Counts known only when they run: the parts in order (ticket
          // 1343), which a polygon reads one after another.
          const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
          const pieces = joined.flatMap(x => x.pieces ?? [x]);
          // Member `i` is read from the part it falls in (ticket 1372).
          return {
            kind: 'collection',
            ordered: true,
            count: node({ op: 'sum', terms: joined.map(x => x.count) }),
            pieces,
            at: i => joinAt(pieces, i, ast, ctx),
            member: joinedMember(joined, ast),
          };
        }
        // Known members, and the parts too: a polygon reads a part over a
        // range as today's stepped vertex set (ticket 1343).
        return {
          ...listed(
            true,
            joined.flatMap(x => x.items!),
            ast,
            ctx
          ),
          ...(joined.length > 1 ? { pieces: joined.flatMap(x => x.pieces ?? [x]) } : {}),
        };
      }
      case 'set':
        needsOrder(c, ast.args[0]);
        return { ...c, ordered: false };
      case 'sum':
      case 'prod':
        return reduceCollection(name, c, ast, ctx, ctx.cell.reductions?.get(ast));
      case 'argmin':
      case 'argmax':
        needsOrder(c, ast.args[0]);
        finiteOnly(c, `\`${name}\``, ast, ast.args[0]);
        return argBest(name, c, ast, ctx);
      default:
        throw new ElaborationError(
          `${name as string} is not a function of a collection`,
          ast.range,
          'resolve',
          'internal-error'
        );
    }
  };

  /**
   * A collection's members when how many is known now, one by one where a
   * formula gives them: a length written with a named constant, `0..N - 1`
   * with `N := 64`, is known (ticket 2183).
   */
  const knownMembers = (c: Collection, ast: AST, ctx: Context): readonly Value[] | undefined => {
    if (c.items) return c.items;
    const n = c.at && interpreter?.raw(c.count, definitions);
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > LIST_MAX) return undefined;
    return Array.from({ length: n }, (_, k) => c.at!(literal(k, ast, ctx)));
  };

  /**
   * `fft(L)`, `ifft(L)` (ticket 2183): the list of the transform's
   * members, member `k` the call `fft(k, x0, x1, …)` of the registered
   * signature. The members read the whole list, so it must be the same
   * for every sample: a list of sliders' values (computed once per change
   * as a block of uniforms) or of constants (folded).
   */
  const fourierList = (
    fn: SymbolId,
    name: string,
    ast: CallExpressionNode,
    ctx: Context
  ): Value => {
    const written = serialize(bare(ast));
    if (ast.args.length !== 1)
      throw typeError(`\`${written}\`: ${name} takes one list`, ast, 'wrong-argument-count');
    const c = asCollection(closed(ast.args[0], ctx), ast.args[0], name, ctx);
    if (!c.ordered) {
      throw typeError(
        `\`${written}\`: \`${serialize(bare(ast.args[0]))}\` is ${describeValue(c)}, and a set has no order; ${name} takes a list`,
        ast.args[0],
        'no-order',
        asList(ast.args[0])
      );
    }
    finiteOnly(c, `\`${name}\``, ast, ast.args[0]);
    if (ctx.dry) return { ...c, member: 'number' };
    const members = knownMembers(c, ast, ctx);
    if (!members)
      throw limitError('list-function-per-sample', ast.range, 'its length follows a slider');
    const args = members.map(m => {
      if (m.kind === 'scalar') return m.node;
      if (isPair(m)) return asComplex(m.numbers, ast.args[0], ctx);
      throw typeError(
        `\`${written}\`: ${name} takes a list of numbers, and a member is ${describeValue(m)}`,
        ast.args[0],
        'wrong-argument'
      );
    });
    if (args.some(a => rateOf(a) === 2)) {
      throw limitError(
        'list-function-per-sample',
        ast.range,
        'its members vary from point to point'
      );
    }
    // The members are one node, which each member of the result reads
    // (ticket 2736): written out in each, n members held n values each.
    const list = make({ op: 'list', members: args }, originOf(ctx, ast), ctx.alloc);
    const items = args.map(
      (_, k): Value => ({
        kind: 'scalar',
        node: make(
          { op: 'call', fn, args: [literal(k, ast, ctx), list] },
          originOf(ctx, ast),
          ctx.alloc
        ),
      })
    );
    return listed(true, items, ast, ctx);
  };

  /** A tuple definition read where it is used: its body, inlined (ticket 1341). */
  const readTuple = (symbol: SymbolId, ctx: Context): Value => {
    if (ctx.dry) return readTupleAt(symbol, ctx);
    // A named list that reads no other list as a value is the same value
    // wherever it is read (ticket 2168): elaborated once, not at each read,
    // which for a long list of long members was most of the work.
    //
    // So is a named tuple (ticket 2734), under one written call: the body
    // was built again at each read, and a point that reads another twice
    // (a midpoint, a rotation) doubled the work at every level. Under
    // another call it is built again, as a function's body is (ticket
    // 2600), so that a node leads a message to the call it was read under.
    const scope = collectionDefs.has(symbol) ? undefined : ctx.inlinedFrom?.call;
    let scopes = readValues.get(ctx.alloc);
    if (!scopes) readValues.set(ctx.alloc, (scopes = new Map()));
    let values = scopes.get(scope);
    if (!values) scopes.set(scope, (values = new Map()));
    const known = values.get(symbol);
    if (known === null) return liftedRead(symbol, ctx, scope, values);
    if (known) return known;
    const found: Found = new Map();
    const v = readTupleAt(symbol, { ...ctx, lift: { found } });
    if (found.size > 0) {
      values.set(symbol, null);
      if (v.kind === 'scalar' || v.kind === 'tuple') {
        let firsts = firstReads.get(values);
        if (!firsts) firstReads.set(values, (firsts = new Map()));
        firsts.set(symbol, { value: v, found });
      }
      return liftedRead(symbol, ctx, scope, values);
    }
    values.set(symbol, v);
    return v;
  };
  /**
   * A definition that reads a collection once per member, read under a
   * lift (ticket 2742). `L1 := L0 / 2 + 1 / (2 + L0)` reads `L0` twice, so
   * a chain of n such definitions built the first 2^n times; and each cell
   * of the chain, which is a list itself, built every definition under it
   * again for each of its members, n² bodies. It is built once:
   *
   * - where collections are being found and none stands at a member, it is
   *   the value of its first read, when each collection that read found is
   *   the one already found under its key (they are added, in order);
   * - where every collection stands at a member, it is kept by those
   *   members (the same objects at every cell that reads a named list);
   * - elsewhere (members that are collections), by the lift itself.
   *
   * Each also by name, the written call and what numbers the nodes.
   * Numbers only, as `pickValue`.
   */
  const liftedRead = (
    symbol: SymbolId,
    ctx: Context,
    scope: object | undefined,
    values: object
  ): Value => {
    const lift = ctx.lift;
    if (!lift) return readTupleAt(symbol, ctx);
    if (lift.found && !lift.fixed) {
      const first = firstReads.get(values)?.get(symbol);
      const into = lift.found;
      if (first && [...first.found].every(([key, f]) => (into.get(key)?.c ?? f.c) === f.c)) {
        for (const [key, f] of first.found) if (!into.has(key)) into.set(key, f);
        return first.value;
      }
    }
    const base = `${symbol}|${serialOf(scope)}|${serialOf(ctx.alloc)}`;
    let kept = liftedValues.get(lift);
    let key = base;
    if (lift.fixed && !lift.found) {
      kept = membersValues;
      key = `${base}|${membersKey(lift.fixed)}`;
    } else if (!kept) liftedValues.set(lift, (kept = new Map()));
    const known = kept.get(key);
    if (known) return known;
    const v = readTupleAt(symbol, ctx);
    if (v.kind === 'scalar' || v.kind === 'tuple') kept.set(key, v);
    return v;
  };
  const firstReads = new WeakMap<object, Map<SymbolId, { value: Value; found: Found }>>();
  const liftedValues = new WeakMap<LiftScope, Map<string, Value>>();
  const membersValues = new Map<string, Value>();
  const membersKeys = new WeakMap<ReadonlyMap<unknown, Value>, string>();
  /** The members a lift stands at, as text: each collection's key and its member, by identity. */
  const membersKey = (fixed: ReadonlyMap<unknown, Value>): string => {
    let key = membersKeys.get(fixed);
    if (key === undefined) {
      key = [...fixed]
        .map(
          ([k, m]) => `${typeof k === 'string' ? k : `#${serialOf(k as object)}`}=${serialOf(m)}`
        )
        .join(',');
      membersKeys.set(fixed, key);
    }
    return key;
  };
  /**
   * The values `readTuple` keeps: by what numbers the nodes (a count that
   * throws its nodes away has its own), then by the written call they were
   * read under (none for a list, and at a cell's own level), then by name.
   * Null for one that reads a collection once per member: built each time.
   */
  const readValues = new WeakMap<() => NodeId, Map<unknown, Map<SymbolId, Value | null>>>();
  const readTupleAt = (symbol: SymbolId, ctx: Context): Value => {
    const def = tupleDefs.get(symbol) ?? componentDefs.get(symbol) ?? collectionDefs.get(symbol)!;
    const inlinedFrom: InlinedFrom = {
      callee: symbol,
      callSite: 0 as NodeId,
      ...(ctx.inlinedFrom?.call ? { call: ctx.inlinedFrom.call } : {}),
    };
    const v = value(def.body, {
      cell: def.cell,
      subst: new Map(),
      inlinedFrom,
      inlining: [...ctx.inlining, symbol],
      // A definition that reads a collection is the same member where it
      // is read (D53 §7: `d := 2*a` then `(a, d)`).
      ...(ctx.lift ? { lift: ctx.lift } : {}),
      pass: ctx.pass,
      alloc: ctx.alloc,
    });
    if (v.kind === 'tuple' && v.numbers.length > 0) inlinedFrom.callSite = v.numbers[0].id;
    if (v.kind === 'collection') inlinedFrom.callSite = nodeOf(v).id;
    if (v.kind === 'string' && v.holes.length > 0) inlinedFrom.callSite = holeNode(v.holes[0]).id;
    if (v.kind === 'color') inlinedFrom.callSite = firstColorLeaf(v.tree)?.id ?? (0 as NodeId);
    const path = componentDefs.get(symbol)?.path;
    if (path && v.kind === 'tuple') return componentAt(v, path);
    if (v.kind === 'collection') return keyed(v, symbol);
    return v.kind === 'tuple' ? inShapeOf(v, v.numbers) : v;
  };

  /** Componentwise, or a `type` error that names the lengths or types (D52 §3). */
  const sameLength = (vs: readonly Value[], ast: AST, what: string): number => {
    const lengths = vs.map(v => (v.kind === 'tuple' ? v.numbers.length : 0));
    const kinds = [...new Set(vs.map(describeValue))];
    if (kinds.length === 1) return lengths[0];
    throw typeError(
      `\`${serialize(bare(ast))}\` ${what} ${kinds.join(' and ')}; ${
        lengths.includes(0)
          ? 'a tuple and a number do not mix'
          : vs.some(v => v.kind === 'tuple' && v.shape)
            ? 'tuples of different shapes do not mix'
            : 'tuples of different lengths do not mix'
      }`,
      ast,
      'tuple-arithmetic'
    );
  };

  /**
   * The operands of arithmetic or a comparison: a list or a set among
   * them is read once per member (D53 §7, ticket 1345).
   */
  const lifted = (asts: readonly AST[], ctx: Context): Value[] =>
    asts.map(a => {
      const v = single(value(a, ctx), a, ctx);
      if (v.kind === 'collection' || v.kind === 'color') asScalar(v, a, ctx);
      return v;
    });

  // ---- Lifting (D53 §7, ticket 1345) --------------------------------

  /** `a`, `a and b`, `a, b and c`. */
  const words = (xs: readonly string[]) =>
    xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;

  /** Index symbols made for lifted values: one per factor of a product. */
  const freshIndex = (name: string, ctx: Context): SymbolId => {
    const id = symbolId(`${ctx.cell.id}/lift/${fresh.size}`);
    fresh.set(id, { kind: 'bound', id, name, cellId: ctx.cell.id, continuous: false });
    return id;
  };

  /**
   * `ast`'s value where a collection may be the result: at a cell's root
   * and wherever a collection is required (D53 §7). A collection read as
   * one value inside it is read once per member, and the result is the
   * collection of the results. Elsewhere `single` reads the member.
   */
  const closed = (
    ast: AST,
    ctx: Context,
    run: (c: Context) => Value = c => value(ast, c),
    relation = false
  ): Value => {
    const found: Found = new Map();
    const first = run({ ...ctx, lift: { found } });
    if (found.size === 0 || ctx.dry) return first;
    // The members of a collection found here are lifted inside each of
    // its members (ticket 1381), not as factors of this lift.
    const factors = [...found.entries()].filter(
      ([key]) => !(key instanceof MemberKey && found.has(key.outer))
    );
    return close(factors, ast, ctx, run, first, relation);
  };

  /**
   * The lifted value over `factors` (D53 §7): lists pair by position and
   * share one index, slowest; each set is a factor of its own, in the
   * order first read. Its members, when the counts are constants; drawn
   * over one stepped index per factor when each has a formula for member
   * `i`.
   */
  const close = (
    factors: readonly [unknown, { c: FiniteCollection; ast: AST }][],
    ast: AST,
    ctx: Context,
    run: (c: Context) => Value,
    probe?: Value,
    /** `run` gives a relation's two sides, as a 2-tuple. */
    relation = false
  ): FiniteCollection => {
    // A relation's lifting closes around the whole relation, as written.
    const written = relation ? ctx.cell.source.trim() : serialize(bare(ast));
    // A member that reads the axes is a graph or a relation (ticket 1346):
    // drawn over the stepped indices, never written out.
    const nodesOf = (v: Value | undefined) =>
      v?.kind === 'scalar' ? [v.node] : v?.kind === 'tuple' ? v.numbers : [];
    // A curve read once per member (`{ (r*cos(t), r*sin(t)) : 0 <= t <= 2*pi }`
    // with `r` lifted): a family of curves, drawn as a sweep.
    const curves = probe?.kind === 'collection' && probe.curve !== undefined;
    const graphs =
      curves || ((probe?.kind === 'scalar' || relation) && nodesOf(probe).some(n => readsAxes(n)));
    // Members that read a flow are also one element over the starts (ticket
    // 2221), so that a set of them keeps one trajectory a start.
    const flows = !relation && !graphs && memberReadsFlow(probe);
    const origin = originOf(ctx, ast);
    const nameOf = ([key, f]: (typeof factors)[number]) =>
      typeof key === 'string' ? symbols.get(key as SymbolId).name : serialize(bare(f.ast));
    const lists = factors.filter(([, f]) => f.c.ordered);
    const sets = factors.filter(([, f]) => !f.c.ordered);
    const lengths = lists.map(e => constant(e[1].c.count));
    const known = lengths.filter((n): n is number => n !== undefined);
    if (known.some(n => n !== known[0])) {
      const each = lists.map((e, j) =>
        lengths[j] === undefined
          ? `\`${nameOf(e)}\`'s follows a slider`
          : `\`${nameOf(e)}\` has ${lengths[j]}`
      );
      throw typeError(
        `\`${written}\` pairs lists of different lengths (${each.join(', ')}); for every pair write \`[ … : p in ${nameOf(lists[0])}, q in ${nameOf(lists[1])} ]\``,
        ast,
        'lengths-differ'
      );
    }
    // Lists whose lengths follow sliders: where they differ, nothing is drawn.
    const unknown = lists.filter((_, j) => lengths[j] === undefined);
    const listCount =
      known.length > 0 ? literal(known[0], ast, ctx) : (lists[0]?.[1].c.count as Node<object>);
    const mismatch =
      lists.length > 1 && unknown.length > 0
        ? lists
            .filter(e => e[1].c.count !== listCount)
            .map(e =>
              make(
                { op: 'compare', cmp: '!=', left: e[1].c.count, right: listCount },
                origin,
                ctx.alloc
              )
            )
        : [];
    const omit =
      mismatch.length === 0
        ? undefined
        : mismatch.length === 1
          ? mismatch[0]
          : make({ op: 'or', terms: mismatch }, origin, ctx.alloc);
    // What the evaluator reports where they differ (ticket 1382).
    const lengthsOf: PairedLengths<object> | undefined = omit
      ? {
          text: written,
          ...(ast.range ? { range: ast.range } : {}),
          lists: lists.map(e => ({ name: nameOf(e), count: e[1].c.count })),
        }
      : undefined;
    const groups = [
      ...(lists.length > 0 ? [{ factors: lists, count: listCount }] : []),
      ...sets.map(e => ({ factors: [e], count: e[1].c.count })),
    ];
    const counts = groups.map(g => constant(g.count));
    const total = counts.every(n => n !== undefined)
      ? counts.reduce((a, b) => a! * b!, 1)!
      : undefined;
    // Members that are collections are lifted again inside each member
    // (ticket 1381), from the members written out.
    const nested = factors.some(([, f]) => f.c.member === 'list' || f.c.member === 'set');
    const formulas = !nested && factors.every(([, f]) => f.c.at);
    // Member `i` of a factor: written out, or its formula (a list whose
    // length follows a slider, paired with one written out).
    // Graphs over written-out members are drawn over listed rows (ticket 1346).
    // Members that are numbers, or tuples of one shape: one listed
    // parameter per component (tickets 1347, 1402).
    const listedOk =
      !nested && total !== undefined && factors.every(([, f]) => listedRows(f.c) !== undefined);
    const indexed = !nested && factors.every(([, f]) => hasMember(f.c));
    // A graph over one collection of collections of numbers written out
    // (`x*y = {1..10}`, a set that holds one list): drawn over every
    // number, listed, as over a flat collection (ticket 2730). Lifted
    // inside each member it is a pick by an index a level, which builds an
    // array a level at every sample and has no bounds over a box.
    const leaves = graphs && nested && factors.length === 1 ? leafRows(factors[0][1].c) : undefined;
    const most = formulas || listedOk || indexed ? REDUCE_MAX : LIST_MAX;
    if (total !== undefined && total > most) throw liftSize(total, most, ast);
    // Too many to write out: one element over the listed members (ticket 1379).
    const large = total !== undefined && total > LIST_MAX;
    // A graph over lists paired with one whose length follows a slider
    // (ticket 1920), or whose members are not such rows (they read the
    // axes, or are lists or strings): a member written out is a pick by the
    // shared index.
    const picked =
      graphs &&
      !formulas &&
      !listedOk &&
      total !== undefined &&
      factors.every(([, f]) => hasMember(f.c));
    const numbered = (c: Collection, i: number) =>
      c.items ? c.items[i] : c.at!(literal(i, ast, ctx));
    // One member, where members are collections: the collections it
    // holds are lifted inside it, the outer members staying fixed.
    const within = (outer: ReadonlyMap<unknown, Value>): Value =>
      closed(
        ast,
        ctx,
        c =>
          run({
            ...c,
            lift: { ...c.lift, fixed: new Map([...outer, ...(c.lift?.fixed ?? [])]) },
          }),
        relation
      );
    let items: Value[] | undefined;
    if (
      total !== undefined &&
      total <= LIST_MAX &&
      factors.every(([, f]) => f.c.items || f.c.at) &&
      !(formulas && omit) &&
      !(graphs && (formulas || listedOk || picked || nested))
    ) {
      const out: Value[] = [];
      const visit = (g: number, fixed: Map<unknown, Value>) => {
        if (g === groups.length) {
          out.push(nested ? within(fixed) : run({ ...ctx, lift: { fixed } }));
          return;
        }
        for (let i = 0; i < counts[g]!; i++) {
          const next = new Map(fixed);
          for (const [key, f] of groups[g].factors) next.set(key, numbered(f.c, i));
          visit(g + 1, next);
        }
      };
      visit(0, new Map());
      items = out;
    }
    let grid: Collection['grid'];
    let one: { symbol: SymbolId; at: (i: Node<object>) => Value } | undefined;
    // A count known only when it runs, and a factor written out (ticket
    // 1372): its member `i` is a pick of its members.
    const viaMember =
      picked ||
      (nested && graphs) ||
      (!formulas && total === undefined && factors.every(([, f]) => hasMember(f.c))) ||
      (!formulas && large && !listedOk && indexed);
    // Members that are collections, and a count that runs (ticket 2030):
    // member `i` is lifted inside, as a member written out is.
    const nestedRuns = nested && viaMember;
    const memberOfAll = (fixed: ReadonlyMap<unknown, Value>): Value =>
      nested ? within(fixed) : run({ ...ctx, lift: { fixed } });
    const factorAt = (c: Collection, i: Node<object>) =>
      c.at ? c.at(i) : memberAt(c, i, ast, ctx);
    let each: Value | undefined;
    if (nestedRuns) {
      each = memberOfAll(
        new Map(
          groups.flatMap(g => {
            const symbol = freshIndex(g.factors.map(nameOf).join(', '), ctx);
            const ref = make({ op: 'ref', symbol }, origin, ctx.alloc);
            return g.factors.map(([key, f]): [unknown, Value] => [key, factorAt(f.c, ref)]);
          })
        )
      );
    } else if (formulas || viaMember) {
      const syms = groups.map(g => freshIndex(g.factors.map(nameOf).join(', '), ctx));
      const members = new Map<unknown, Value>();
      groups.forEach((g, j) => {
        const ref = make({ op: 'ref', symbol: syms[j] }, origin, ctx.alloc);
        for (const [key, f] of g.factors) members.set(key, factorAt(f.c, ref));
      });
      const element = run({ ...ctx, lift: { fixed: members } });
      const bindings = groups.map((g, j) => ({
        symbol: syms[j],
        start: literal(0, ast, ctx),
        end:
          counts[j] !== undefined
            ? literal(counts[j]! - 1, ast, ctx)
            : make({ op: 'sum', terms: [g.count, literal(-1, ast, ctx)] }, origin, ctx.alloc),
        step: literal(1, ast, ctx),
      }));
      grid = { bindings, element, members, ...(omit ? { omit } : {}) };
      if (groups.length === 1) {
        const [g] = groups;
        one = {
          symbol: syms[0],
          at: i =>
            run({
              ...ctx,
              lift: { fixed: new Map(g.factors.map(([k, f]) => [k, factorAt(f.c, i)])) },
            }),
        };
      }
    }
    // A graph or a relation (ticket 1346): drawn once per member over the
    // grid's stepped indices, or over the members' listed values.
    let parts: FamilyParts | undefined;
    if (graphs && grid) {
      parts = {
        bindings: grid.bindings,
        element: grid.element,
        ...(grid.omit ? { omit: grid.omit } : {}),
        members: grid.members,
      };
    } else if ((graphs || flows || large) && listedOk) {
      const members = new Map<unknown, Value>();
      const bindings = groups.flatMap((g, j) => {
        const syms = g.factors.flatMap(e => {
          const w = listedRows(e[1].c)![0].length;
          const own = Array.from({ length: w }, (_, k) =>
            freshIndex(w === 1 ? nameOf(e) : `${nameOf(e)}[${k}]`, ctx)
          );
          const refs = own.map(sym => make({ op: 'ref', symbol: sym }, origin, ctx.alloc));
          members.set(
            e[0],
            w === 1
              ? { kind: 'scalar', node: refs[0] }
              : inShapeOf(e[1].c.items![0] as TupleValue, refs)
          );
          return own;
        });
        const rows = Array.from({ length: counts[j]! }, (_, i) =>
          g.factors.flatMap(([, f]) => {
            const m = f.c.items![i];
            return m.kind === 'scalar'
              ? [m.node]
              : (m as Extract<Value, { kind: 'tuple' }>).numbers;
          })
        );
        return listedBindings(syms, rows, ast, ctx);
      });
      parts = { bindings, element: run({ ...ctx, lift: { fixed: members } }), members };
    } else if (leaves) {
      // The value keeps its levels (`each`); only its drawing is flat.
      const [[key]] = factors;
      const symbol = freshIndex(nameOf(factors[0]), ctx);
      const member: Value = {
        kind: 'scalar',
        node: make({ op: 'ref', symbol }, origin, ctx.alloc),
      };
      parts = {
        bindings: listedBindings([symbol], leaves, ast, ctx),
        element: run({ ...ctx, lift: { fixed: new Map([[key, member]]) } }),
      };
    }
    // Every finite collection has a member `i` by now (tickets 1372, 1383);
    // one that is not finite was reported where it was read.
    if (!items && !grid && !parts && !each) {
      throw new ElaborationError(
        'a collection read once per member has no member by index',
        ast.range,
        'resolve',
        'internal-error'
      );
    }
    // Points that read the axes are a field of points.
    const [first] = items ?? [];
    if (!parts && !relation && first?.kind === 'tuple' && nodesOf(first).some(n => readsAxes(n))) {
      throw limitError(
        'field-of-points',
        ast.range,
        `each member of \`${written}\` reads the axes`
      );
    }
    /** What each factor stands for at member `i` of the result. */
    const fixedAt = (i: Node<object>): Map<unknown, Value> => {
      const at =
        total !== undefined && total <= LIST_MAX && groups.length > 1 && !library('floor')
          ? digitTables(i, counts as number[], total, ast, ctx)
          : digits(
              i,
              groups.map(g => g.count),
              ast,
              ctx
            );
      return new Map(
        groups.flatMap((g, j) =>
          g.factors.map(([key, f]): [unknown, Value] => [key, factorAt(f.c, at[j])])
        )
      );
    };
    const count =
      total !== undefined
        ? literal(total, ast, ctx)
        : groups.length === 1
          ? groups[0].count
          : make({ op: 'product', terms: groups.map(g => g.count) }, origin, ctx.alloc);
    return {
      kind: 'collection',
      lifted: [
        ...(lists.length > 0 ? [`position of ${words(lists.map(nameOf))}`] : []),
        ...(sets.length > 0
          ? [`${lists.length > 0 ? 'each ' : ''}member of ${words(sets.map(nameOf))}`]
          : []),
      ].join(', for '),
      ordered: sets.length === 0,
      count,
      ...(items ? { items } : {}),
      ...(grid ? { grid } : {}),
      ...(parts ? { family: () => parts } : {}),
      ...(omit && !grid ? { mismatch: omit } : {}),
      ...(lengthsOf ? { lengths: lengthsOf } : {}),
      // Several factors whose counts are known only when it runs (ticket
      // 1372), or members listed (ticket 1402): member `i` is each
      // factor's member at its digit.
      ...((grid && !one && !items) || (parts && !grid && !items) || each
        ? {
            at: (i: Node<object>) => memberOfAll(fixedAt(i)),
          }
        : {}),
      ...(nested ? {} : { readsAt: { keys: new Set(factors.map(([key]) => key)), at: fixedAt } }),
      ...(one && grid
        ? {
            at: one.at,
            sweep: {
              symbol: one.symbol,
              element: grid.element,
              range: {
                start: grid.bindings[0].start,
                end: grid.bindings[0].end,
                step: grid.bindings[0].step!,
              },
              ...(omit ? { omit } : {}),
            },
          }
        : {}),
      member: items ? oneType(items, ast) : kindOf(each ?? (grid ?? parts)!.element),
    };
  };

  /** What the subjects in modules of their own read an expression with. */
  const reader = {
    value: (ast: AST, ctx: Context): Value => value(ast, ctx),
    single,
    asScalar,
    library,
  };

  const { template, joinStrings, compareStrings, formatCall } = createStrings({ ...reader, texts });
  const { colorCall, themeMap, stringColor, pickColor } = createColors({
    ...reader,
    known: n => interpreter?.raw(n, definitions),
    theme: ordered,
  });
  const { rootsSet, aaaSet } = createRoots({
    ...reader,
    closed: (ast, ctx) => closed(ast, ctx),
    asComplex,
    symbols,
    complexVariable: complexView ? ordered.view.complex! : undefined,
    known: n => interpreter?.raw(n, definitions),
    readsOf: readsOfNode,
    membersOf: (at, name, call, ctx) => {
      const c = asCollection(closed(at, ctx), at, name, ctx);
      finiteOnly(c, `\`${name}\``, call, at);
      return knownMembers(c, call, ctx);
    },
    listed,
    inRange,
    freshIndex,
  });
  const { derivativeFunction, derivativeValue } = createDerivatives({
    ...reader,
    symbols,
    functionValue: (ast, ctx) => functionValue(ast, ctx),
    ruleOf: fn => registry?.getDerivative(fn),
    variable: (name, at, ctx) => {
      const id = symbolId(`${ctx.cell.id}/diff/${fresh.size}`);
      fresh.set(id, {
        kind: 'bound',
        id,
        name,
        cellId: ctx.cell.id,
        continuous: true,
        ...(at.range ? { range: at.range } : {}),
      });
      return id;
    },
    readsAxes: n => readsAxes(n),
    recordChecked: (v, ctx) => recordChecked(v, ctx),
    mustBeReal: (node, message) => coordinates.set(node.id, { text: '', complex: message }),
  });
  const fits = createFits({ ...reader, symbols, declare: s => fresh.set(s.id, s) });

  const value = (ast: AST, ctx: Context): Value => {
    const scalar = (node: Node<object>): Value => ({ kind: 'scalar', node });
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    if (isExpressionStatementNode(ast)) return value(ast.expression, ctx);
    if (isTupleNode(ast)) {
      return tupleOf(ast.elements.map(e => component(e, ctx)));
    }
    if (isIndexNode(ast)) return index(ast, ctx);
    // Collections (D53 §1–§3, ticket 1342).
    if (isArrayExpressionNode(ast)) {
      return listed(
        true,
        ast.elements.map(e => value(e, ctx)),
        ast,
        ctx
      );
    }
    if (isFiniteSetNode(ast)) {
      return listed(
        false,
        ast.elements.map(e => value(e, ctx)),
        ast,
        ctx
      );
    }
    if (isRangeNode(ast)) return rangeValue(ast, ctx);
    if (isSetBuilderNode(ast)) {
      return comprehension(ast.element, ast.bindings, ast.ordered === true, ast, ctx, ast.clauses);
    }
    if (
      isReduceNode(ast) &&
      ast.operator === 'sum' &&
      !ast.clauses &&
      isRangeNode(ast.binding.domain)
    ) {
      // A sum of points adds them componentwise (D53 §6: it is the sum of
      // the comprehension, and the list form already does): one loop per
      // component over the same index (ticket 2172).
      const body = value(ast.body, ctx);
      if (body.kind === 'tuple' && !body.param) {
        return inShapeOf(
          body,
          body.numbers.map(item => reduce(ast, ctx, item))
        );
      }
      // Not a tuple: `reduce` takes this body, where reading it again
      // would read a sum nested `d` deep `2^d` times (ticket 2742).
      sumBodies.set(ast, { ctx, body });
    }
    if (isReduceNode(ast) && (ast.clauses || !isRangeNode(ast.binding.domain))) {
      // `sum(body, k in C, …)` is `sum({ body : k in C, … })` (D53 §6).
      const more = ast.clauses ?? [];
      const bindings = [ast.binding, ...more.filter(isBindingNode)];
      if (bindings.some(isContinuousBinding)) {
        throw typeError(
          `\`${serialize(bare(ast))}\` ${ast.operator === 'sum' ? 'adds' : 'multiplies'} over a continuous interval; ${ast.operator} needs separate values: step it, such as \`k in 0..1..0.1\``,
          ast,
          'step-needed'
        );
      }
      const others = more.filter(c => !isBindingNode(c));
      const c = comprehension(ast.body, bindings, false, ast, ctx, others);
      return reduceCollection(ast.operator, c, ast, ctx);
    }
    if (isValueNode(ast) && isStringValue(ast.value)) {
      const text = ast.value.value;
      return { kind: 'string', parts: [text], holes: [], written: text };
    }
    if (isTemplateNode(ast)) return template(ast, ctx);
    if (isIdentifierNode(ast)) {
      const symbol = ctx.cell.bindings.get(ast);
      if (symbol) {
        const local = ctx.locals?.get(symbol);
        if (local) return readLocal(symbol, local, ast, ctx);
        const t = ctx.tsubst?.get(symbol);
        if (t) return { ...t, param: true };
        const c = ctx.csubst?.get(symbol);
        if (c) return c;
        if (
          !ctx.subst.has(symbol) &&
          (tupleDefs.has(symbol) || componentDefs.has(symbol) || collectionDefs.has(symbol))
        ) {
          return readTuple(symbol, ctx);
        }
        if (!ctx.subst.has(symbol)) {
          const host = hostValue(symbol, ast, ctx);
          if (host) return host;
          const s = symbols.get(symbol);
          if (s.kind === 'definition' && s.text) {
            // An editable string's hidden number (ticket 2391) reads as its text.
            const at = elabScalar(ast, ctx);
            const holes = [{ at, of: 'live' as const }];
            return { kind: 'string', parts: ['', ''], holes, written: `\${${s.name}}` };
          }
        }
      }
      return scalar(elabScalar(ast, ctx));
    }
    if (isSumNode(ast)) {
      // D34: `text(…) + 1` says why it fails, not "no operation +".
      const kinds = ast.terms.map(t => drawingKindOf(t, ctx));
      if (kinds.some(k => k !== undefined)) {
        const written = ast.terms.map((t, i) => (kinds[i] ? `${kinds[i]}(…)` : serialize(t)));
        throw new ElaborationError(
          `\`${written.join(' + ')}\` adds to a drawing, and a drawing has no arithmetic; change the numbers in its call`,
          ast.range,
          'type',
          'drawing-arithmetic'
        );
      }
      const vs = lifted(ast.terms, ctx);
      if (vs.every(v => v.kind === 'scalar')) {
        return scalar(node({ op: 'sum', terms: vs.map(v => (v as { node: Node<object> }).node) }));
      }
      const drawn = vs.find(v => v.kind === 'drawing');
      if (drawn) {
        throw typeError(
          `\`${serialize(bare(ast))}\` adds to ${describeValue(drawn)}; a drawing has no arithmetic`,
          ast,
          'drawing-arithmetic'
        );
      }
      if (vs.some(v => v.kind === 'string')) return joinStrings(vs, ast.terms, ast, ctx);
      if (
        vs.some(v => v.kind === 'scalar') &&
        vs.every(v => v.kind === 'scalar' || convertible(v))
      ) {
        return scalar(node({ op: 'sum', terms: vs.map((v, i) => asScalar(v, ast.terms[i], ctx)) }));
      }
      // Checked with placeholder numbers for its parameters, a function's
      // `p + (0, 1)` adds a number to a tuple; its calls are checked.
      const tuples = vs.filter(v => v.kind === 'tuple');
      const widest = tuples.reduce((a, b) => (b.numbers.length > a.numbers.length ? b : a));
      if (!ctx.dry) sameLength(vs, ast, 'adds');
      const numbers = widest.numbers.map((_, k) =>
        node({
          op: 'sum',
          terms: vs.map(v =>
            v.kind === 'tuple' ? v.numbers[k] : (v as { node: Node<object> }).node
          ),
        })
      );
      return inShapeOf(widest, numbers);
    }
    if (isProductNode(ast)) {
      const vs = lifted(ast.factors, ctx);
      const tuples = vs.filter(v => v.kind === 'tuple');
      if (tuples.length === 0 || (tuples.length > 1 && tuples.every(convertible))) {
        return scalar(
          node({ op: 'product', terms: vs.map((v, i) => asScalar(v, ast.factors[i], ctx)) })
        );
      }
      if (tuples.length > 1) {
        throw typeError(
          `\`${serialize(bare(ast))}\` multiplies ${tuples.map(describeValue).join(' and ')}; tuples have no product: a number times a tuple scales it`,
          ast,
          'tuple-arithmetic'
        );
      }
      const t = tuples[0];
      const numbers = t.numbers.map(item =>
        node({
          op: 'product',
          terms: vs.map((v, i) => (v.kind === 'tuple' ? item : asScalar(v, ast.factors[i], ctx))),
        })
      );
      return inShapeOf(t, numbers);
    }
    if (isPowerNode(ast)) {
      const vs = lifted(ast.terms, ctx);
      const bad = vs.find(v => v.kind === 'tuple' && !convertible(v));
      if (bad) {
        // `p / 2` is `p * 2^-1`; a tuple in a power is neither.
        throw typeError(
          `\`${serialize(bare(ast))}\` raises ${describeValue(bad)} to a power; tuples have no powers`,
          ast,
          'tuple-arithmetic'
        );
      }
      return scalar(node({ op: 'power', terms: vs.map((v, i) => asScalar(v, ast.terms[i], ctx)) }));
    }
    if (isComparisonNode(ast)) {
      const [left, right] = lifted([ast.left, ast.right], ctx);
      if (left.kind === 'string' || right.kind === 'string') {
        return scalar(compareStrings(left, right, ast, ctx));
      }
      if (left.kind === 'tuple' || right.kind === 'tuple') {
        const op = ast.operator;
        if ((op === '==' || op === '!=') && left.kind === 'tuple' && right.kind === 'tuple') {
          const n = sameLength([left, right], ast, 'compares');
          const terms = Array.from({ length: n }, (_, k) =>
            node({
              op: 'compare',
              cmp: op as ComparisonOperator,
              left: left.numbers[k],
              right: right.numbers[k],
            })
          );
          return scalar(node({ op: op === '==' ? 'and' : 'or', terms }));
        }
        if (op !== '==' && op !== '!=') {
          throw typeError(
            `\`${serialize(bare(ast))}\` orders ${describeValue(left)} and ${describeValue(right)}; tuples are compared only with \`==\` and \`!=\``,
            ast,
            'tuple-arithmetic'
          );
        }
        sameLength([left, right], ast, 'compares');
      }
      return scalar(
        node({
          op: 'compare',
          cmp: ast.operator as ComparisonOperator,
          left: asScalar(left, ast.left, ctx),
          right: asScalar(right, ast.right, ctx),
        })
      );
    }
    if (isCallExpressionNode(ast)) {
      const symbol = ctx.cell.bindings.get(ast.callee);
      const s = symbol ? symbols.get(symbol) : undefined;
      // A parameter bound to a function (D52 §4, ticket 2696).
      const passed = symbol ? passedFunction(symbol, ctx) : undefined;
      if (passed) return callPassed(ast, passed, ctx);
      if (symbol && s?.kind === 'parameter') {
        // Bound to an expression in the axes: a function of the point.
        const number = ctx.subst.get(symbol);
        const field: ScalarValue | TupleValue | undefined =
          ctx.tsubst?.get(symbol) ?? (number && { kind: 'scalar', node: number });
        const nodes = field?.kind === 'scalar' ? [field.node] : (field?.numbers ?? []);
        if (field && nodes.some(n => readsAxes(n))) return callField(ast, field, nodes, ctx);
      }
      if (symbol && s?.kind === 'function-definition' && !ctx.subst.has(symbol)) {
        return call(ast, symbol, ctx);
      }
      if (symbol && s?.kind === 'language-function') {
        if (s.name === 'if') return conditional(ast, ctx);
        if (s.name === 'flow') return flowValue(ast, ctx);
        if (isIterateName(s.name)) return iterateValue(ast, s.name, ctx);
        if (isDerivativeName(s.name) || s.name === APPLY_NAME) return derivativeValue(ast, ctx);
        if (s.name === 'view') return viewValue(ast, ctx);
        if (s.name === 'format') return formatCall(ast, ctx);
        if (isDrawingKind(s.name)) {
          return { kind: 'drawing', call: drawingCall(ast, s.name, ctx, ctx.inSet === true) };
        }
        if (isColorFunctionName(s.name)) return colorCall(ast, s.name, ctx);
        if (isFitFunctionName(s.name)) return fits.fitCall(ast, s.name, ctx);
        if (isMeasureName(s.name))
          return { kind: 'scalar', node: fits.measure(ast, s.name, ctx).node };
        return collectionCall(s.name, ast, ctx);
      }
      if (
        symbol &&
        s?.kind === 'library-function' &&
        (s.name === 'min' || s.name === 'max') &&
        ast.args.length === 1
      ) {
        // One collection argument reduces it (D53 §5).
        const c = asCollection(closed(ast.args[0], ctx), ast.args[0], s.name, ctx);
        return extreme(symbol, s.name, c, ast, ctx);
      }
      if (symbol && s?.kind === 'library-function' && isFourierName(s.name)) {
        return fourierList(symbol, s.name, ast, ctx);
      }
      if (symbol && s?.kind === 'library-function' && s.name === 'roots') {
        return rootsSet(symbol, ast, ctx);
      }
      if (symbol && s?.kind === 'library-function' && (s.name === 'zeros' || s.name === 'poles')) {
        return aaaSet(symbol, s.name, ast, ctx);
      }
      if (
        symbol &&
        s?.kind === 'library-function' &&
        (s.name === 'min' || s.name === 'max') &&
        !ctx.lift
      ) {
        // `min(a, b)` compares numbers; where nothing lifts, a list among
        // them has no meaning there.
        for (const a of ast.args) {
          const v = value(a, ctx);
          if (v.kind === 'collection') {
            throw typeError(
              `\`${serialize(ast)}\`: ${s.name} of ${ast.args.length} arguments takes numbers, and \`${serialize(bare(a))}\` is ${describeValue(v)}; \`${s.name}(${serialize(bare(a))})\` is its ${s.name === 'min' ? 'least' : 'greatest'} member`,
              a,
              'wrong-argument'
            );
          }
        }
      }
      if (symbol && s?.kind === 'library-function' && (s.points || complexView)) {
        // A point where a function takes a complex argument (ticket 0612,
        // D52 §3; the owner, 2026-12-13: `sin(p)` is `sin(p[0] + p[1] i)`).
        const args = ast.args.map(a => {
          const inner = bare(a);
          if (s.points && isTupleNode(inner)) return pointArgument(inner, ctx);
          const v = single(value(a, ctx), a, ctx);
          if (isPair(v) && complexView) {
            return asComplex(v.numbers, a, ctx);
          }
          return asScalar(v, a, ctx);
        });
        return scalar(node({ op: 'call', fn: symbol, args }));
      }
    }
    return scalar(elabScalar(ast, ctx));
  };

  /** `a(2)` where `a` is a value: a product, or a member, written as a call. */
  const notAFunction = (ast: CallExpressionNode, ctx: Context): ElaborationError => {
    const name = ast.callee.name;
    const v = value(ast.callee, ctx);
    const [arg, ...more] = ast.args.map(a => bare(a));
    const member = v.kind === 'collection' ? !v.curve && v.ordered : v.kind === 'tuple';
    let way: string | undefined;
    if (arg && more.length === 0) {
      const text = serialize(arg);
      if (member) way = `${name}[${text}]`;
      else if (v.kind === 'scalar')
        way = `${name} * ${isValueNode(arg) || isIdentifierNode(arg) ? text : `(${text})`}`;
    }
    const then = way ? `; to ${member ? 'read a member' : 'multiply'} write \`${way}\`` : '';
    // A parameter is whatever the call passes: the definition may be right
    // and the argument wrong (ticket 2696).
    const symbol = ctx.cell.bindings.get(ast.callee);
    const parameter = symbol !== undefined && symbols.get(symbol).kind === 'parameter';
    return new ElaborationError(
      parameter
        ? `\`${name}\` is called as a function, and it is ${describeValue(v)} here${then}`
        : `\`${name}\` is ${describeValue(v)}, not a function${then}`,
      ast.range,
      'resolve',
      'not-a-function',
      way && ast.range
        ? [
            {
              title: `Write \`${way}\``,
              edits: [{ range: [ast.range[0], ast.range[1]], text: way }],
            },
          ]
        : undefined
    );
  };

  /** A user function's call, inlined (D52 §4): its arguments may be tuples. */
  const call = (ast: CallExpressionNode, symbol: SymbolId, ctx: Context): Value => {
    const s = symbols.get(symbol);
    if (s.kind !== 'function-definition')
      throw new ElaborationError(
        `${s.name} is not a function`,
        undefined,
        'resolve',
        'internal-error'
      );
    const fn = functionCell.get(symbol);
    if (!fn)
      throw new ElaborationError(
        `${s.name} has an error`,
        ast.callee.range,
        'resolve',
        'internal-error'
      );
    if (fn.def.params.length !== ast.args.length) {
      const n = fn.def.params.length;
      throw new ElaborationError(
        `\`${usageOf(s.name, fn.def.params)}\` takes ${n} argument${n === 1 ? '' : 's'}, not ${ast.args.length}`,
        ast.range,
        'resolve',
        'wrong-argument-count'
      );
    }
    const args = ast.args.map(a => argument(a, ctx));
    return apply(symbol, args, ast, ctx);
  };

  /**
   * An argument of a user function's call: the function it names (D52 §4:
   * a function's name is a value; ticket 2696), or its value.
   */
  const argument = (a: AST, ctx: Context): Argument => {
    const inner = bare(a);
    const symbol = isIdentifierNode(inner) ? ctx.cell.bindings.get(inner) : undefined;
    // A placeholder is a number or a function: it is passed on as it is.
    const f =
      symbol !== undefined && isPlaceholder(symbol, ctx) ? undefined : functionValue(a, ctx);
    if (f) return f;
    if (symbol !== undefined && symbols.get(symbol).kind === 'language-function') {
      const name = symbols.get(symbol).name;
      throw limitError('language-function-argument', inner.range, `\`${name}\``);
    }
    // A collection passed in keeps its identity, so reading the parameter
    // twice is one factor (D53 §7).
    const v = value(a, ctx);
    return v.kind === 'collection' ? keyed(v, a) : v;
  };

  /** The parameters of the function being checked with placeholder arguments. */
  const placeholders = new WeakSet<Node<object>>();
  const isPlaceholder = (symbol: SymbolId, ctx: Context): boolean => {
    const bound = ctx.dry ? ctx.subst.get(symbol) : undefined;
    return bound !== undefined && placeholders.has(bound);
  };

  /**
   * The function a parameter is bound to (ticket 2696). In a function
   * checked with placeholder arguments, a parameter the body uses as a
   * function is one nothing is known of: its result is the placeholder.
   */
  const passedFunction = (symbol: SymbolId, ctx: Context): FunctionValue | undefined => {
    const passed = ctx.fsubst?.get(symbol);
    if (passed || !isPlaceholder(symbol, ctx)) return passed;
    const placeholder = ctx.subst.get(symbol)!;
    return {
      kind: 'function',
      key: '?',
      text: symbols.get(symbol).name,
      params: [],
      unknown: true,
      apply: () => ({ kind: 'scalar', node: placeholder }),
    };
  };

  /** `g(…)` where the parameter `g` is bound to the function `f` (ticket 2696). */
  const callPassed = (ast: CallExpressionNode, f: FunctionValue, ctx: Context): Value => {
    if (!f.unknown && f.params.length !== ast.args.length) {
      const n = f.params.length;
      throw new ElaborationError(
        `\`${ast.callee.name}\` is \`${f.text}\` here, which takes ${n} argument${n === 1 ? '' : 's'}, not ${ast.args.length}`,
        ast.range,
        'resolve',
        'wrong-argument-count'
      );
    }
    const args = ast.args.map(a => argument(a, ctx));
    return f.apply(args, ast, ctx);
  };

  /** A parameter bound to a function, read where a value is. */
  const functionRead = (ast: IdentifierNode, f: FunctionValue): ElaborationError =>
    new ElaborationError(
      `\`${ast.name}\` is read as a value, and it is the function \`${f.text}\` here`,
      ast.range,
      'resolve',
      'function-without-arguments'
    );

  /**
   * `site` for the body of a function named where `inlining` were being
   * inlined: a function passed in and called deeper is not defined in
   * terms of the functions between, and is still as deep as its call.
   */
  const namedAt = (site: Context, inlining: readonly SymbolId[]): Context => {
    if (site.inlining === inlining) return site;
    const depth = Math.max(0, site.inlining.length + (site.depth ?? 0) - inlining.length);
    return { ...site, inlining, depth };
  };

  /** The record of a call's inlined body; its `callSite` is set once the body is built. */
  const inlinedAt = (symbol: SymbolId, ast: AST, ctx: Context): InlinedFrom => {
    const { cellId, range } = originOf(ctx, ast);
    const call = ctx.inlinedFrom?.call ?? { cellId, ...(range ? { range } : {}) };
    return { callee: symbol, callSite: 0 as NodeId, call };
  };

  /**
   * The inlined bodies of one written call (ticket 2600), by the function,
   * its arguments and how deep it is. Functions that each call the one
   * before twice would otherwise be built 2ⁿ times. Every body under one
   * written call has the same `call` record, so a shared node's origin
   * leads a message to the same place.
   */
  const inlinedBodies = new WeakMap<object, Map<string, { value: Value; height: number }>>();
  /**
   * The deepest level of calls entered under the body being built
   * (`ctx.inlining.length + ctx.depth`): a body taken from a memo stands
   * for the calls below it, which count toward the nesting limit.
   */
  let reached = 0;
  /** A number for each different node (`sameNode`), and the numbers by node. */
  const nodeNumbers = new Map<string, number>();
  const numberOf = new WeakMap<Node<object>, number>();
  /**
   * The same number for two nodes exactly when they are one expression: the
   * operation, the payload and the children, and what the hash leaves out
   * but a later phase reads (`Origin`'s notes).
   */
  const sameNode = (n: Node<object>): number => {
    const known = numberOf.get(n);
    if (known !== undefined) return known;
    const { conditional, missing, clause, standsFor } = n.origin;
    const notes =
      conditional || missing || clause || standsFor !== undefined || coordinates.has(n.id)
        ? `#${n.id}`
        : '';
    const key = `${n.op}(${payloadOf(n)})${notes}[${children(n).map(sameNode).join(',')}]`;
    const number = nodeNumbers.get(key) ?? nodeNumbers.size;
    nodeNumbers.set(key, number);
    numberOf.set(n, number);
    return number;
  };
  /**
   * `build()`, the body of `symbol` with `args`, or the one an equal call
   * under the same written call built. A collection is built each time:
   * two reads of one function's set are two factors (D53 §7). So is a body
   * that reads a collection once per member.
   */
  const shared = (
    symbol: SymbolId,
    args: readonly Argument[],
    ctx: Context,
    build: () => Value
  ): Value => {
    const call = ctx.inlinedFrom?.call;
    if (!call || ctx.lift?.fixed) return build();
    const numbers: string[] = [];
    for (const a of args) {
      if (a.kind === 'scalar') numbers.push(String(sameNode(a.node)));
      else if (a.kind === 'tuple') numbers.push(`${tupleType(a)}:${a.numbers.map(sameNode)}`);
      else if (a.kind === 'function' && !a.unknown) numbers.push(`fn:${a.key}`);
      else return build();
    }
    const deep = ctx.inlining.length + (ctx.depth ?? 0);
    const key = `${symbol}@${deep}(${numbers.join(';')})`;
    let bodies = inlinedBodies.get(call);
    if (!bodies) inlinedBodies.set(call, (bodies = new Map()));
    const known = bodies.get(key);
    if (known) {
      reached = Math.max(reached, deep + known.height);
      return known.value;
    }
    const read = ctx.lift?.found?.size;
    // How many levels of calls the body enters below this one. Measured
    // here, not in a helper: each helper is a frame at every level of a
    // deep chain of calls, and the call stack is what runs out first.
    const outer = reached;
    reached = deep;
    try {
      const v = build();
      if ((v.kind === 'scalar' || v.kind === 'tuple') && ctx.lift?.found?.size === read) {
        bodies.set(key, { value: v, height: reached - deep });
      }
      return v;
    } finally {
      reached = Math.max(outer, reached);
    }
  };

  /**
   * In a function's check with placeholder arguments, the body of a
   * function called with a placeholder for each argument, kept from one
   * check to the next (ticket 2742): it is what that function's own check
   * builds, whichever placeholder it is given. Each of n functions that
   * call the one before would otherwise build every function below it
   * again, n² bodies in all.
   *
   * `height` is how many levels of calls the body entered, so that a call
   * too deep for the nesting limit is built, and says so, as it did;
   * `dropped` are the branches a constant condition dropped in it, which
   * the type phase checks for the cell being elaborated (`checked`).
   */
  const checkedCalls = new Map<
    SymbolId,
    { value: Value; height: number; dropped: readonly Node<object>[] }
  >();
  /**
   * What `build` makes of the body of `symbol`, called at `ast`. An error in
   * the body has its range in the function's text, which is another cell's:
   * it is marked at the call, and names the function.
   */
  const inBody = <T>(symbol: SymbolId, ast: AST, build: () => T): T => {
    try {
      return build();
    } catch (e) {
      if (!(e instanceof ElaborationError)) throw e;
      const said = e.inlined ? e.message : `${e.message} (in ${symbols.get(symbol).name})`;
      throw new ElaborationError(said, ast.range, e.phase, e.problem, undefined, true);
    }
  };

  /** The user functions whose bodies are being built, outermost first. */
  const entered: SymbolId[] = [];

  /**
   * A user function `symbol` applied to `args`, already values: its body
   * inlined. In a function's check, a call with a placeholder for each
   * argument is the body kept in `checkedCalls`. (Written out here, not in
   * a helper: see `shared` on frames.)
   */
  const apply = (symbol: SymbolId, args: readonly Argument[], ast: AST, ctx: Context): Value => {
    const build = () => applied(symbol, args, ast, ctx);
    if (!ctx.dry || ctx.lift?.fixed) return shared(symbol, args, ctx, build);
    for (const a of args) {
      if (a.kind !== 'scalar' || !placeholders.has(a.node)) return shared(symbol, args, ctx, build);
    }
    const at = ctx.inlining.length + (ctx.depth ?? 0);
    const kept = checkedCalls.get(symbol);
    if (kept) {
      if ((at + kept.height) * CALL_LEVELS >= maxNesting || ctx.inlining.includes(symbol)) {
        return shared(symbol, args, ctx, build);
      }
      reached = Math.max(reached, at + kept.height);
      ctx.pass.dropped.push(...kept.dropped);
      return kept.value;
    }
    const before = ctx.pass.dropped.length;
    const read = ctx.lift?.found?.size;
    const outer = reached;
    reached = at;
    try {
      const v = shared(symbol, args, ctx, build);
      if ((v.kind === 'scalar' || v.kind === 'tuple') && ctx.lift?.found?.size === read) {
        const dropped = ctx.pass.dropped.slice(before);
        checkedCalls.set(symbol, { value: v, height: reached - at, dropped });
      }
      return v;
    } finally {
      reached = Math.max(outer, reached);
    }
  };

  const applied = (symbol: SymbolId, args: readonly Argument[], ast: AST, ctx: Context): Value => {
    const s = symbols.get(symbol);
    if (s.kind !== 'function-definition')
      throw new ElaborationError(
        `${s.name} is not a function`,
        undefined,
        'resolve',
        'internal-error'
      );
    const fn = functionCell.get(symbol)!;
    reached = Math.max(reached, ctx.inlining.length + (ctx.depth ?? 0));
    if ((ctx.inlining.length + (ctx.depth ?? 0)) * CALL_LEVELS >= maxNesting) {
      // This deep through a function passed as an argument, and inside
      // itself: it reaches itself that way, without end (ticket 2696).
      if (ctx.depth && entered.includes(symbol)) {
        throw limitError('recursion', ast.range, `${s.name}, through an argument`);
      }
      throw new TooDeep(maxNesting);
    }
    if (ctx.inlining.includes(symbol)) {
      throw new ElaborationError(
        `${s.name} is defined in terms of itself`,
        ast.range,
        'resolve',
        'clause-cycle'
      );
    }
    // A pattern parameter reads a tuple of as many components as it
    // names, as `(a, b) := p` does (D52 §3, ticket 2477).
    fn.def.written?.params.forEach((pattern, i) => {
      const given = args[i];
      if (!isTupleNode(pattern)) return;
      if (given.kind === 'function') {
        throw typeError(
          `${s.name}'s argument \`${serialize(pattern)}\` names the components of a tuple, and it is given ${describeArgument(given)}`,
          ast,
          'names-mismatch'
        );
      }
      if (given.kind !== 'tuple') return;
      const miss = mismatch(pattern, given);
      if (miss && !unknown(miss, ctx)) {
        throw levelError(pattern, miss, given, `${s.name}'s argument`, ast, false);
      }
    });
    const subst = new Map<SymbolId, Node<object>>();
    const tsubst = new Map<SymbolId, TupleValue>();
    const csubst = new Map<SymbolId, Value>();
    const fsubst = new Map<SymbolId, FunctionValue>();
    s.params.forEach((p, i) => {
      const v = args[i];
      if (v.kind === 'function') fsubst.set(p, v);
      else if (v.kind === 'tuple') tsubst.set(p, v);
      else if (v.kind === 'scalar') subst.set(p, v.node);
      else csubst.set(p, v);
    });
    // The call site is the inlined body's root; its id is known only once
    // the body is built, so the shared record is completed right after.
    const inlinedFrom = inlinedAt(symbol, ast, ctx);
    entered.push(symbol);
    let result: Value;
    try {
      result = inBody(symbol, ast, () =>
        value(fn.def.body, {
          cell: fn.cell,
          subst,
          tsubst,
          csubst,
          ...(fsubst.size > 0 ? { fsubst } : {}),
          inlinedFrom,
          inlining: [...ctx.inlining, symbol],
          ...(ctx.depth ? { depth: ctx.depth } : {}),
          ...(ctx.lift ? { lift: ctx.lift } : {}),
          pass: ctx.pass,
          alloc: ctx.alloc,
          // A function checked with placeholder arguments checks the functions
          // it calls the same way: a placeholder number passed on is not the
          // caller's number (`d(P, G)` with `G` a tuple; ticket 2173).
          ...(ctx.dry ? { dry: true } : {}),
        })
      );
    } finally {
      entered.pop();
    }
    inlinedFrom.callSite =
      result.kind === 'scalar'
        ? result.node.id
        : result.kind === 'tuple'
          ? (result.numbers[0]?.id ?? (0 as NodeId))
          : result.kind === 'collection'
            ? nodeOf(result).id
            : result.kind === 'color'
              ? (firstColorLeaf(result.tree)?.id ?? (0 as NodeId))
              : (0 as NodeId);
    return result.kind === 'tuple' ? inShapeOf(result, result.numbers) : result;
  };

  /** Each `flow(…)` call, by its first state symbol: where it is and how it is written. */
  const flowInfo = new Map<
    SymbolId,
    { cellId: string; range?: SourceRange; text: { field: string; start: string; state?: string } }
  >();

  /**
   * An expression in the axes applied as the function of the point it is
   * (D52 §4): `nodes` with each of the view's axes, `k` from 0, replaced by
   * `coordinate(k)`. A definition that reads the axes is applied with it.
   */
  const atPoint = (
    nodes: readonly Node<object>[],
    ctx: Context,
    coordinate: (k: number, origin: Node<object>['origin']) => Node<object>
  ): Node<object>[] => {
    const axes = ordered.view.axes.map(a => symbols.get(a).name);
    const memo = new Map<Node<object>, Node<object>>();
    const placed = (ref: Node<object>): Node<object> | undefined => {
      if (ref.op !== 'ref') return undefined;
      const s = fresh.get(ref.symbol) ?? symbols.get(ref.symbol);
      if (s.kind === 'axis') {
        const k = axes.indexOf(s.name);
        return k < 0 ? undefined : coordinate(k, ref.origin);
      }
      const def = definitions.get(ref.symbol);
      return def && readsAxes(def) ? replaceNodes(def, placed, ctx, memo) : undefined;
    };
    return nodes.map(n => replaceNodes(n, placed, ctx, memo));
  };

  /**
   * `flow(F, p, t)` (D52 §8, ticket 1347): the state at time `t` of the
   * system whose state moves at rate `F(state)` and is `p` at time 0. A
   * tuple as long as `p` (a number when `p` is), one `flow` node per
   * component, sharing their children. `F` is a function of n numbers
   * returning n of them, or an expression in the view's axes: a function
   * of the point (D52 §4), applied along the way.
   */
  /**
   * `view(u, v)` (D50, ticket 1301): the tuple
   * `(x₀ + u (x₁ − x₀), y₀ + v (y₁ − y₀))` over the window's corners, host
   * values no identifier can name. The type phase checks `u` and `v` are
   * real, as a point argument's coordinates are.
   */
  const viewValue = (ast: CallExpressionNode, ctx: Context): Value => {
    if (ast.args.length !== 2)
      throw typeError(VIEW_MESSAGES.arity(ast.args.length), ast, 'wrong-argument-count');
    const corners = VIEW_HOSTS.map(name => symbolId(`host:${name}`));
    // A program planned without the window (a constant color's) has none.
    if (!hasHosts)
      throw new ElaborationError(VIEW_MESSAGES.unavailable, ast.range, 'resolve', 'internal-error');
    const { plus, neg, times } = ix(ast, ctx);
    const origin = originOf(ctx, ast);
    const ref = (id: SymbolId) => make({ op: 'ref', symbol: id }, origin, ctx.alloc);
    const [x0, x1, y0, y1] = corners;
    const numbers = ast.args.map((arg, k) => {
      const f = asScalar(component(arg, ctx), arg, ctx);
      const text = serialize(bare(arg));
      coordinates.set(f.id, {
        text,
        complex: VIEW_MESSAGES.notReal(`\`${text}\``),
        boolean: VIEW_MESSAGES.notNumber,
      });
      const [lo, hi] = k === 0 ? [x0, x1] : [y0, y1];
      return plus(ref(lo), times(f, plus(ref(hi), neg(ref(lo)))));
    });
    return { kind: 'tuple', numbers };
  };

  /**
   * A host value that is not a number (tickets 1391, 2076): `pointer`, the
   * point over its two slots; `pointerOver` and `pressed`, a slot's 0 or 1
   * read as a boolean; `colorScheme`, the string the plan was made for; the
   * theme's values (D64 M2), a map's name or a color. Undefined
   * for every other name, which reads as a number.
   */
  const hostValue = (symbol: SymbolId, ast: AST, ctx: Context): Value | undefined => {
    const s = symbols.get(symbol);
    if (s.kind !== 'host') return undefined;
    const origin = originOf(ctx, ast);
    const ref = (id: SymbolId) => make({ op: 'ref', symbol: id }, origin, ctx.alloc);
    if (s.name === 'pointer') {
      return { kind: 'tuple', numbers: POINTER_HOSTS.map(name => ref(symbolId(`host:${name}`))) };
    }
    if (s.name === 'colorScheme') {
      const text = s.value ?? 'light';
      return { kind: 'string', parts: [text], holes: [], written: text };
    }
    // D64 M2: the theme's maps are names, its two colors colors.
    if (s.name === 'sequential' || s.name === 'diverging' || s.name === 'cyclic') {
      const text = s.value ?? themeMap(s.name);
      return { kind: 'string', parts: [text], holes: [], written: `'${text}'` };
    }
    if (s.name === 'background' || s.name === 'foreground') {
      const parsed = s.value === undefined ? undefined : parseCssColor(s.value);
      if (!parsed?.ok) {
        if (ctx.dry) return { kind: 'color', tree: { op: 'css', rgba: [0, 0, 0, 1], text: '' } };
        throw typeError(
          `@${s.name} reads the theme's colors, and this plot has none`,
          ast,
          'color-argument'
        );
      }
      return { kind: 'color', tree: { op: 'css', rgba: parsed.rgba, text: s.value! } };
    }
    if ((BOOLEAN_HOSTS as readonly string[]).includes(s.name)) {
      const zero = make({ op: 'literal', value: 0 }, origin, ctx.alloc);
      return {
        kind: 'scalar',
        node: make({ op: 'compare', cmp: '!=', left: ref(symbol), right: zero }, origin, ctx.alloc),
      };
    }
    return undefined;
  };

  const flowValue = (ast: CallExpressionNode, ctx: Context): Value => {
    // One call read twice in one scope, as a clause's name read twice
    // (`s[0]`, `s[1]`), is one flow: integrated once.
    const seen = ctx.pass.flows.get(ast) ?? [];
    const hit = seen.find(e => sameScope(e.ctx, ctx, e.lifts));
    if (hit) return hit.value;
    const before = ctx.lift?.found?.size ?? 0;
    const v = flowCall(ast, ctx);
    const lifts = (ctx.lift?.found?.size ?? 0) > before;
    ctx.pass.flows.set(ast, [...seen, { ctx, value: v, lifts }]);
    return v;
  };

  /**
   * Whether two contexts read every name alike; the collections found to
   * lift only when the first reading found one.
   */
  const sameScope = (a: Context, b: Context, lifts: boolean): boolean => {
    const same = <K, V>(
      x: ReadonlyMap<K, V> | undefined,
      y: ReadonlyMap<K, V> | undefined,
      eq: (p: V, q: V) => boolean = (p, q) => p === q
    ): boolean => {
      if (x === y) return true;
      if ((x?.size ?? 0) !== (y?.size ?? 0)) return false;
      for (const [k, v] of x ?? []) {
        if (!y!.has(k) || !eq(v, y!.get(k)!)) return false;
      }
      return true;
    };
    const tuples = (p: TupleValue, q: TupleValue) =>
      tupleType(p) === tupleType(q) && p.numbers.every((n, i) => n === q.numbers[i]);
    return (
      a.cell === b.cell &&
      a.alloc === b.alloc &&
      a.dry === b.dry &&
      (!lifts || a.lift?.found === b.lift?.found) &&
      !a.lift?.found === !b.lift?.found &&
      same(a.lift?.fixed, b.lift?.fixed) &&
      same(a.subst, b.subst) &&
      same(a.tsubst, b.tsubst, tuples) &&
      same(a.csubst, b.csubst) &&
      same(a.locals, b.locals)
    );
  };

  const flowCall = (ast: CallExpressionNode, ctx: Context): Value => {
    const args = ast.args.map(bare);
    if (args.length !== 3) {
      throw new ElaborationError(
        FLOW_MESSAGES.arity(args.length),
        ast.range,
        'type',
        'wrong-argument-count'
      );
    }
    const [f, p, t] = args;
    const origin = originOf(ctx, ast);
    const sv = single(value(p, ctx), p, ctx);
    if (sv.kind !== 'scalar' && (sv.kind !== 'tuple' || sv.shape)) {
      throw typeError(
        `the start of \`flow\` is a number or a tuple of numbers, and \`${serialize(p)}\` is ${describeValue(sv)}`,
        p,
        'flow-field'
      );
    }
    let start = sv.kind === 'scalar' ? [sv.node] : sv.numbers;
    const n = start.length;
    const tv = single(value(t, ctx), t, ctx);
    if (tv.kind !== 'scalar') {
      throw typeError(
        FLOW_MESSAGES.timeNotReal(serialize(t), describeValue(tv)),
        t,
        'wrong-argument'
      );
    }
    const time = tv.node;
    const fresh_ = (name: string, k: number): SymbolId => {
      const id = symbolId(`${ctx.cell.id}/flow/${fresh.size}`);
      fresh.set(id, {
        kind: 'bound',
        id,
        name,
        cellId: ctx.cell.id,
        continuous: true,
        flow: k,
        ...(ast.range ? { range: ast.range } : {}),
      });
      return id;
    };
    const mismatch = (what: string) =>
      typeError(
        `the start of \`flow\` has ${n} component${n === 1 ? '' : 's'}, and ${what}`,
        ast,
        'flow-field'
      );
    const fnSymbol = isIdentifierNode(f) ? ctx.cell.bindings.get(f) : undefined;
    const fs =
      fnSymbol !== undefined && !ctx.subst.has(fnSymbol) ? symbols.get(fnSymbol) : undefined;
    const given = fnSymbol !== undefined ? passedFunction(fnSymbol, ctx) : undefined;
    let state: SymbolId[];
    let field: readonly Node<object>[];
    let complex = false;
    if (
      !given &&
      fs?.kind === 'function-definition' &&
      !ctx.tsubst?.has(fnSymbol!) &&
      !ctx.csubst?.has(fnSymbol!)
    ) {
      // A named function of the state (D52 §4, §8).
      const fn = functionCell.get(fnSymbol!);
      if (!fn)
        throw new ElaborationError(`${fs.name} has an error`, f.range, 'resolve', 'internal-error');
      const m = fs.params.length;
      if (m !== n) {
        throw mismatch(
          `${fs.name} takes ${m} argument${m === 1 ? '' : 's'}; give it ${n}, one for each component` +
            (n === 2 ? `, \`${fs.name}(u, v) := …\`` : '')
        );
      }
      state = fs.params.map((param, k) => fresh_(symbols.get(param).name, k));
      const refs = state.map(
        (symbol): Value => ({
          kind: 'scalar',
          node: make({ op: 'ref', symbol }, origin, ctx.alloc),
        })
      );
      const r = apply(fnSymbol!, refs, ast, ctx);
      const items =
        r.kind === 'scalar' ? [r.node] : r.kind === 'tuple' && !r.shape ? r.numbers : undefined;
      if (!items || items.length !== n) {
        throw typeError(
          `the field of \`flow\`, ${fs.name}, returns ${describeValue(r)}; it must return a tuple as long as its arguments, ${n}`,
          f,
          'flow-field'
        );
      }
      field = items;
    } else if (given || derivativeFunction(f, ctx)) {
      // `flow(grad(V), p, t)` (ticket 2196), or a parameter bound to a
      // function (ticket 2696).
      const fn = given ?? derivativeFunction(f, ctx)!;
      const names = fn.unknown ? start.map((_, k) => `u${k + 1}`) : fn.params;
      const m = names.length;
      const text = given ? `\`${given.text}\`` : `\`${serialize(f)}\``;
      if (m !== n) throw mismatch(`${text} takes ${m} argument${m === 1 ? '' : 's'}`);
      state = names.map((param, k) => fresh_(param, k));
      const refs = state.map(symbol => scalarValue(make({ op: 'ref', symbol }, origin, ctx.alloc)));
      // Nothing is known of a parameter being checked: the field is the state.
      const r: Value = fn.unknown
        ? n === 1
          ? refs[0]
          : { kind: 'tuple', numbers: refs.map(v => (v as ScalarValue).node) }
        : fn.apply(refs, ast, ctx);
      const items =
        r.kind === 'scalar' ? [r.node] : r.kind === 'tuple' && !r.shape ? r.numbers : undefined;
      if (!items || items.length !== n) {
        throw typeError(
          `the field of \`flow\`, ${text}, returns ${describeValue(r)}; it must return a tuple as long as its arguments, ${n}`,
          f,
          'flow-field'
        );
      }
      field = items;
    } else if (fs?.kind === 'library-function') {
      // A function of one number: a field of one component.
      if (n !== 1) {
        throw typeError(
          `the field of \`flow\`, ${fs.name}, returns one number; F must return a tuple as long as its arguments (or a field of the plane)`,
          f,
          'flow-field'
        );
      }
      state = [fresh_('u', 0)];
      field = [
        make(
          {
            op: 'call',
            fn: fnSymbol!,
            args: [make({ op: 'ref', symbol: state[0] }, origin, ctx.alloc)],
          },
          origin,
          ctx.alloc
        ),
      ];
    } else {
      // A field of the plane: an expression in the view's axes, the
      // function of the point (x, y) it is everywhere (D52 §4).
      const fv = single(value(f, ctx), f, ctx);
      if (fv.kind !== 'tuple' && fv.kind !== 'scalar') {
        throw typeError(
          `the field of \`flow\` is a function of the state or an expression in the axes, and \`${serialize(f)}\` is ${describeValue(fv)}`,
          f,
          'flow-field'
        );
      }
      const axes = ordered.view.axes.map(a => symbols.get(a).name);
      // One number in the axes: a complex field f(z) when it is complex
      // (D46 V9, ticket 1076), and no field of the plane when it is real.
      // Only its type tells which: in a view with a complex plane the
      // field is `(re(f), im(f))` and the flow node is marked `complex`,
      // so `type` (or `drawable`, for a trajectory) checks `f`; elsewhere
      // the node keeps it as one component over the axes' state, an error
      // (ticket 1366, `scalarFieldProblem`).
      const items = fv.kind === 'scalar' ? [fv.node] : fv.numbers;
      if (fv.kind === 'tuple' && fv.shape) {
        throw typeError(
          `the field of \`flow\` \`${serialize(f)}\` is ${describeValue(fv)}; its components are numbers, the rate of each axis`,
          f,
          'flow-field'
        );
      }
      if (fv.kind === 'tuple' && items.length !== axes.length) {
        throw typeError(
          `the field of \`flow\` \`${serialize(f)}\` is a function of the point (${axes.join(', ')}) with ${items.length} components; the rate of the point has ${axes.length}, one per axis; for a state of ${items.length} numbers, name a function of ${items.length} arguments`,
          f,
          'flow-field'
        );
      }
      if (fv.kind === 'tuple' ? n !== axes.length : n > axes.length) {
        throw mismatch(`the field \`${serialize(f)}\` moves a point of ${axes.length}`);
      }
      state = axes.map((name, k) => fresh_(name, k));
      const refs = new Map<SymbolId, Node<object>>();
      field = atPoint(items, ctx, (k, origin) => {
        let r = refs.get(state[k]);
        if (!r) {
          r = make({ op: 'ref', symbol: state[k] }, origin, ctx.alloc);
          refs.set(state[k], r);
        }
        return r;
      });
      const truth = ['compare', 'not', 'and', 'or'].includes(field[0].op);
      if (fv.kind === 'scalar' && complexView && axes.length === 2 && !truth) {
        // ż = f(z): the rate is (re f, im f), and a complex start is the
        // point (re p, im p) (D52 §3). A condition stays as written, for
        // `type`'s message.
        const part = (name: 're' | 'im', arg: Node<object>) =>
          make({ op: 'call', fn: library(name)!, args: [arg] }, originOf(ctx, f), ctx.alloc);
        field = [part('re', field[0]), part('im', field[0])];
        if (n === 1) start = [part('re', start[0]), part('im', start[0])];
        complex = true;
      }
    }
    const written = (n: AST) =>
      n.range ? ctx.cell.source.slice(n.range[0], n.range[1]).trim() : serialize(n);
    flowInfo.set(state[0], {
      cellId: ctx.cell.id,
      ...(ast.range ? { range: ast.range } : {}),
      text: {
        // A field passed in is named as the call names it (ticket 2696).
        field: given && !given.unknown ? given.text : written(f),
        start: written(p),
        ...(complex ? { state: symbols.get(ordered.view.complex!).name } : {}),
      },
    });
    const nodes = start.map((_, index) =>
      make(
        { op: 'flow', index, state, field, start, time, ...(complex ? { complex: true } : {}) },
        origin,
        ctx.alloc
      )
    );
    return nodes.length === 1
      ? { kind: 'scalar', node: nodes[0] }
      : { kind: 'tuple', numbers: nodes };
  };

  // ---- Repeating a step: `iterate`, `orbit`, `fold` (ticket 2160) ---------

  /**
   * The function an argument of `iterate`, `orbit` or `fold` names (D52
   * §4: a function's name is a value), as a function of values: a user
   * function inlined, or a library function called. `arity` is how many
   * values it is applied to: the state, and for a fold's step the member.
   */
  const stepFunction = (
    name: IterateName,
    what: 'step' | 'condition',
    f: AST,
    arity: number,
    ctx: Context
  ): ((args: readonly Value[]) => Value) => {
    const inner = bare(f);
    const symbol = isIdentifierNode(inner) ? ctx.cell.bindings.get(inner) : undefined;
    const passed =
      symbol !== undefined &&
      (ctx.subst.has(symbol) || ctx.tsubst?.has(symbol) || ctx.csubst?.has(symbol));
    // A parameter bound to a function (ticket 2696).
    const given = symbol !== undefined ? passedFunction(symbol, ctx) : undefined;
    if (given?.unknown) {
      // Nothing is known of it: a step leaves the state as it is.
      return args => (what === 'step' ? (args[0] as Value) : given.apply(args, f, ctx));
    }
    if (given) {
      const m = given.params.length;
      if (m !== arity) {
        throw typeError(
          ITERATE_MESSAGES.arguments(name, what, `\`${given.text}\``, m, arity),
          f,
          'iterate-step'
        );
      }
      return args => given.apply(args, f, ctx);
    }
    const s = symbol !== undefined && !passed ? symbols.get(symbol) : undefined;
    if (s?.kind === 'function-definition') {
      const m = s.params.length;
      if (m !== arity)
        throw typeError(
          ITERATE_MESSAGES.arguments(name, what, s.name, m, arity),
          f,
          'iterate-step'
        );
      if (!functionCell.get(symbol!))
        throw new ElaborationError(`${s.name} has an error`, f.range, 'resolve', 'internal-error');
      return args => apply(symbol!, args, f, ctx);
    }
    if (s?.kind === 'library-function') {
      if (!s.arities.includes(arity)) {
        throw typeError(
          ITERATE_MESSAGES.arguments(name, what, s.name, s.arities[0], arity),
          f,
          'iterate-step'
        );
      }
      return args =>
        scalarValue(
          make(
            {
              op: 'call',
              fn: symbol!,
              args: args.map(a => {
                if (a.kind === 'scalar') return a.node;
                throw typeError(
                  `the ${what} of \`${name}\`, ${s.name}, takes numbers, and the state is ${describeValue(a)}`,
                  f,
                  'iterate-step'
                );
              }),
            },
            originOf(ctx, f),
            ctx.alloc
          )
        );
    }
    const derivative = derivativeFunction(inner, ctx);
    if (derivative) {
      const m = derivative.params.length;
      if (m !== arity) {
        throw typeError(
          ITERATE_MESSAGES.arguments(name, what, serialize(inner), m, arity),
          f,
          'iterate-step'
        );
      }
      return args => derivative.apply(args, f, ctx);
    }
    // Not a function's name: an expression in the axes is a function of
    // the point (D52 §4, ticket 2318).
    let v: Value | undefined;
    try {
      v = value(f, ctx);
    } catch (e) {
      notApplicable(e);
      // What is wrong inside `f(1, 2)` says more than that it is no function.
      if (!isIdentifierNode(inner)) throw e;
      v = undefined;
    }
    const text = serialize(inner);
    if (v && (v.kind === 'scalar' || v.kind === 'tuple')) {
      const nodes = v.kind === 'scalar' ? [v.node] : v.numbers;
      if (nodes.some(n => readsAxes(n))) {
        if (arity !== 1) {
          throw typeError(
            ITERATE_MESSAGES.arguments(name, what, `\`${text}\``, 1, arity),
            f,
            'iterate-step'
          );
        }
        const field = v;
        return ([state]) => pointFunction(name, what, text, field, nodes, state, f, ctx);
      }
    }
    throw typeError(
      ITERATE_MESSAGES.notFunction(name, what, text, v ? describeValue(v) : 'not a function'),
      f,
      'iterate-step'
    );
  };

  /**
   * The coordinates of `p` as a point of the view, one per axis: a tuple's
   * numbers, or in a view with a complex plane a complex number's parts.
   * Undefined when `p` is no point of the view.
   */
  const coordinatesOfPoint = (
    p: Value,
    at: AST,
    ctx: Context
  ): readonly Node<object>[] | undefined => {
    const axes = ordered.view.axes;
    const planar = complexView && axes.length === 2;
    const part = (which: 're' | 'im', arg: Node<object>) =>
      make({ op: 'call', fn: library(which)!, args: [arg] }, originOf(ctx, at), ctx.alloc);
    if (p.kind === 'tuple' && !p.shape && p.numbers.length === axes.length) return p.numbers;
    if (p.kind === 'scalar' && (planar || axes.length === 1)) {
      return planar ? [part('re', p.node), part('im', p.node)] : [p.node];
    }
    return undefined;
  };

  /**
   * `g(p)` where the parameter `g` is bound to an expression in the axes:
   * it is the function of the point it is everywhere (D52 §4), at `p`
   * (ticket 2696).
   */
  const callField = (
    ast: CallExpressionNode,
    field: ScalarValue | TupleValue,
    nodes: readonly Node<object>[],
    ctx: Context
  ): Value => {
    const name = ast.callee.name;
    const axes = ordered.view.axes.map(a => symbols.get(a).name).join(', ');
    const is = `\`${name}\` is an expression in the axes here, a function of the point (${axes})`;
    if (ast.args.length !== 1) {
      throw new ElaborationError(
        `${is}, which takes 1 argument, not ${ast.args.length}`,
        ast.range,
        'resolve',
        'wrong-argument-count'
      );
    }
    const [arg] = ast.args;
    const p = single(value(arg, ctx), arg, ctx);
    const point = coordinatesOfPoint(p, arg, ctx);
    if (!point) {
      throw typeError(
        `${is}, and \`${serialize(bare(arg))}\` is ${describeValue(p)}`,
        arg,
        'wrong-argument'
      );
    }
    const out = atPoint(nodes, ctx, k => point[k]);
    return field.kind === 'tuple' ? inShapeOf(field, out) : scalarValue(out[0]);
  };

  /**
   * `field`, an expression in the axes, at the point `state`: a tuple with
   * a number per axis, or in a view with a complex plane a complex number.
   * There one number for a step of a point is a complex number too (D52 §3).
   */
  const pointFunction = (
    name: IterateName,
    what: 'step' | 'condition',
    text: string,
    field: ScalarValue | TupleValue,
    nodes: readonly Node<object>[],
    state: Value,
    f: AST,
    ctx: Context
  ): Value => {
    const axes = ordered.view.axes.map(a => symbols.get(a).name);
    const planar = complexView && axes.length === 2;
    const part = (which: 're' | 'im', arg: Node<object>) =>
      make({ op: 'call', fn: library(which)!, args: [arg] }, originOf(ctx, f), ctx.alloc);
    const point = coordinatesOfPoint(state, f, ctx);
    if (!point) {
      throw typeError(
        ITERATE_MESSAGES.point(name, what, text, axes, describeValue(state)),
        f,
        'iterate-step'
      );
    }
    const out = atPoint(nodes, ctx, k => point[k]);
    if (field.kind === 'tuple') return inShapeOf(field, out);
    return what === 'step' && planar && state.kind === 'tuple'
      ? { kind: 'tuple', numbers: [part('re', out[0]), part('im', out[0])] }
      : scalarValue(out[0]);
  };

  /**
   * The numbers a state of `iterate` holds, and a string that is equal for
   * two states of one shape: a number, a tuple, or a list or a set written
   * out of them. Undefined for another value, and where one is true or
   * false, which the loop does not carry.
   */
  const stateNumbers = (
    v: Value
  ): { nodes: readonly Node<object>[]; shape: string } | undefined => {
    switch (v.kind) {
      case 'scalar':
        return isBooleanNode(v.node) ? undefined : { nodes: [v.node], shape: 'number' };
      case 'tuple':
        return v.numbers.some(n => isBooleanNode(n))
          ? undefined
          : { nodes: v.numbers, shape: tupleType(v) };
      case 'collection': {
        if (!v.items || v.curve) return undefined;
        const parts = v.items.map(stateNumbers);
        if (!parts.every(p => p !== undefined)) return undefined;
        const shape = parts.map(p => p.shape).join(', ');
        return {
          nodes: parts.flatMap(p => p.nodes),
          shape: `${v.ordered ? `[${shape}]` : `{${shape}}`}`,
        };
      }
      default:
        return undefined;
    }
  };

  /** Whether `n` reads one of `names`. */
  const readsAny = (
    n: Node<object>,
    names: ReadonlySet<SymbolId>,
    seen = new Set<Node<object>>()
  ): boolean => {
    if (seen.has(n)) return false;
    seen.add(n);
    return n.op === 'ref' ? names.has(n.symbol) : children(n).some(c => readsAny(c, names, seen));
  };

  /** A state of the shape of `v` that holds `nodes`, the inverse of `stateNumbers`. */
  const stateLike = (v: Value, nodes: readonly Node<object>[], ast: AST, ctx: Context): Value => {
    if (v.kind === 'tuple') return inShapeOf(v, nodes);
    if (v.kind !== 'collection') return scalarValue(nodes[0]);
    let at = 0;
    const items = v.items!.map(item => {
      const n = stateNumbers(item)!.nodes.length;
      return stateLike(item, nodes.slice(at, (at += n)), ast, ctx);
    });
    return {
      kind: 'collection',
      ordered: v.ordered,
      count: literal(items.length, ast, ctx),
      items,
      member: v.member,
    };
  };

  /** A fresh state symbol of an `iterate` call: component `k`, or a fold's counter. */
  const iterateSymbol = (name: string, k: number | 'counter', ctx: Context, ast: AST) => {
    const id = symbolId(`${ctx.cell.id}/iterate/${fresh.size}`);
    fresh.set(id, {
      kind: 'bound',
      id,
      name,
      cellId: ctx.cell.id,
      continuous: false,
      iterate: k,
      ...(ast.range ? { range: ast.range } : {}),
    });
    return id;
  };

  /**
   * `iterate(f, x, n)`, `orbit(f, x, n)`, `fold(f, x, L)`, each with an
   * optional stopping condition last (ticket 2160). One call read twice in
   * one scope (a tuple definition's `s[0]` and `s[1]`) is one loop.
   */
  const iterateValue = (ast: CallExpressionNode, name: IterateName, ctx: Context): Value => {
    const seen = iterateMemo.get(ast) ?? [];
    const hit = seen.find(e => sameScope(e.ctx, ctx, e.lifts));
    if (hit) return hit.value;
    const before = ctx.lift?.found?.size ?? 0;
    const v = iterateCall(ast, name, ctx);
    const lifts = (ctx.lift?.found?.size ?? 0) > before;
    iterateMemo.set(ast, [...seen, { ctx, value: v, lifts }]);
    return v;
  };

  const iterateMemo = new Map<AST, { ctx: Context; value: Value; lifts: boolean }[]>();

  const iterateCall = (ast: CallExpressionNode, name: IterateName, ctx: Context): Value => {
    const args = ast.args.map(bare);
    if (args.length !== 3 && args.length !== 4) {
      throw new ElaborationError(
        ITERATE_MESSAGES.arity(name, args.length),
        ast.range,
        'type',
        'wrong-argument-count'
      );
    }
    const [f, x, third, doneArg] = args;
    const origin = originOf(ctx, ast);
    const xv = value(x, ctx);
    const held = stateNumbers(xv);
    const step = stepFunction(name, 'step', f, name === 'fold' ? 2 : 1, ctx);
    const done = doneArg ? stepFunction(name, 'condition', doneArg, 1, ctx) : undefined;

    // How many steps: `n`, or the length of the list a fold runs along.
    let count: Node<object>;
    let member: ((i: Node<object>) => Value) | undefined;
    if (name === 'fold') {
      const read = closed(third, ctx);
      // A function checked with placeholder arguments: its parameter may
      // be a list where it is called (`fo(L) := fold(f, 0, L)`), as in
      // `asCollection`.
      const lv = ctx.dry && read.kind === 'scalar' ? listed(true, [read], third, ctx) : read;
      if (lv.kind !== 'collection') {
        throw typeError(
          `\`fold\` runs along a list, and \`${serialize(third)}\` is ${describeValue(lv)}`,
          third,
          'wrong-argument'
        );
      }
      if (lv.curve)
        throw typeError(
          ITERATE_MESSAGES.continuous(serialize(third), describeValue(lv)),
          third,
          'step-needed'
        );
      if (!lv.ordered)
        throw typeError(ITERATE_MESSAGES.set(serialize(third)), third, 'no-order', asList(third));
      count = lv.count;
      member = i => memberAt(lv, i, third, ctx);
    } else {
      const nv = single(value(third, ctx), third, ctx);
      if (nv.kind !== 'scalar') {
        throw typeError(
          ITERATE_MESSAGES.count(name, serialize(third), describeValue(nv)),
          third,
          'iterate-step'
        );
      }
      count = nv.node;
    }

    const fnName = serialize(bare(f));
    const mismatched = (r: Value) =>
      r.kind === 'scalar' && xv.kind === 'scalar' && isBooleanNode(r.node)
        ? typeError(ITERATE_MESSAGES.componentBoolean(name), f, 'iterate-step')
        : typeError(
            ITERATE_MESSAGES.shape(name, fnName, describeValue(r), describeValue(xv)),
            f,
            'iterate-step'
          );
    // One type; a list's length may change.
    const sameState = (a: Value, b: Value) =>
      sameBranchType(a, b) && (a.kind === 'collection' || kindOf(a) === kindOf(b));
    const stops = (now: Value): Node<object> | undefined => {
      const d = done?.([now]);
      if (d === undefined || d.kind === 'scalar') return d?.node;
      throw typeError(
        ITERATE_MESSAGES.condition(name, serialize(bare(doneArg)), describeValue(d)),
        doneArg,
        'iterate-step'
      );
    };

    // How many steps there are, where that is known now.
    const n = constant(count);
    const steps = n === undefined ? undefined : stepCount(n);
    if (Number.isNaN(steps)) {
      throw typeError(ITERATE_MESSAGES.countWhole(name, String(n)), third, 'iterate-step');
    }
    /**
     * The steps written out (ticket 2318), for a state the loop does not
     * carry: any value, whose length may change from step to step. With a
     * condition a step is a choice between the state and the next one.
     */
    const writtenOut = (): Value => {
      if (steps === undefined || !(steps <= WRITTEN_STEPS_MAX)) {
        const many =
          steps === undefined
            ? 'the number of steps is known only when it runs'
            : `there are ${steps} steps`;
        throw limitError(
          'iterate-state',
          x.range,
          `\`${serialize(x)}\` is ${describeValue(xv)}, and ${many}`
        );
      }
      const states = [xv];
      for (let i = 0; i < steps; i++) {
        const now = states[i];
        const next = step(member ? [now, member(literal(i, ast, ctx))] : [now]);
        if (!sameState(now, next)) throw mismatched(next);
        const stop = stops(now);
        states.push(stop ? pickValue(stop, [next, now], ast, ctx) : next);
      }
      return name === 'orbit' ? listed(true, states, ast, ctx) : states[steps];
    };
    const collection = xv.kind === 'collection';
    if (
      !held ||
      held.nodes.length > STATE_NUMBERS_MAX ||
      // A short run over a list: each member of each step is then a value
      // of its own, computed once, and not a loop over all of them.
      (collection && steps !== undefined && steps * held.nodes.length <= STATE_NUMBERS_MAX)
    ) {
      return writtenOut();
    }

    // The step, written in the state.
    const start = held.nodes;
    const paths = (v: Value, at: string): string[] =>
      v.kind === 'tuple'
        ? componentsOf(v).flatMap((c, k) => paths(c, `${at}[${k}]`))
        : v.kind === 'collection'
          ? v.items!.flatMap((c, k) => paths(c, `${at}[${k}]`))
          : [at];
    const names = paths(xv, name);
    const state = start.map((_, k) => iterateSymbol(names[k], k, ctx, ast));
    const counter = member ? iterateSymbol('member', 'counter', ctx, ast) : undefined;
    const ref = (symbol: SymbolId) => make({ op: 'ref', symbol }, origin, ctx.alloc);
    const now = stateLike(xv, state.map(ref), ast, ctx);
    const lifted = new Set(ctx.lift?.found?.keys());
    const r = step(member && counter ? [now, member(ref(counter))] : [now]);
    // A list in the step's tuple is a list of tuples, one per member. One
    // that reads the state has no value outside the loop to lift over.
    const bound = new Set(counter ? [...state, counter] : state);
    for (const [key, { c, ast: list }] of ctx.lift?.found ?? []) {
      if (lifted.has(key)) continue;
      const members = c.items ?? (c.sweep ? [c.sweep.element] : []);
      if (![c.count, ...members.flatMap(numbersOf)].some(n => readsAny(n, bound))) continue;
      const returns = `a ${c.ordered ? 'list' : 'set'}, one for each member of \`${serialize(bare(list))}\``;
      throw typeError(
        ITERATE_MESSAGES.shape(name, fnName, returns, describeValue(xv)),
        f,
        'iterate-step'
      );
    }
    const next = stateNumbers(r);
    if (!next || next.shape !== held.shape) {
      // A list that changes length, or a step that gives true or false.
      if (sameState(xv, r)) return writtenOut();
      throw mismatched(r);
    }
    const stop = stops(now);
    const after = (steps: Node<object>): Value =>
      stateLike(
        xv,
        start.map((_, index) =>
          make(
            {
              op: 'iterate',
              index,
              state,
              ...(counter ? { counter } : {}),
              step: next.nodes,
              start,
              count: steps,
              ...(stop ? { done: stop } : {}),
            },
            origin,
            ctx.alloc
          )
        ),
        ast,
        ctx
      );
    if (name !== 'orbit') return after(count);

    // `orbit`: `[x, f(x), …, fⁿ(x)]`, member `k` the state after `k` steps.
    const indices = rangeFrom(literal(0, ast, ctx), count, literal(1, ast, ctx), ast, ctx);
    const k = freshIndex('k', ctx);
    const element = after(ref(k));
    const items_ = indices.items?.map(m => after((m as Extract<Value, { kind: 'scalar' }>).node));
    return {
      kind: 'collection',
      ordered: true,
      count: indices.count,
      ...(items_ ? { items: items_ } : {}),
      at: i => inRange(i, indices.count, after(i), ast, ctx),
      sweep: { symbol: k, element, range: indices.range! },
      member: kindOf(element),
    };
  };

  // ---- Derivatives: `diff` and `grad` (ticket 2196) ----------------------

  /** The function `f` names, or the one a call of `diff` or `grad` returns. */
  const functionValue = (f: AST, ctx: Context): FunctionValue | undefined => {
    const inner = bare(f);
    const derivative = derivativeFunction(inner, ctx);
    if (derivative || !isIdentifierNode(inner)) return derivative;
    const symbol = ctx.cell.bindings.get(inner);
    if (!symbol) return undefined;
    // A parameter bound to a function is that function (ticket 2696).
    const passed = passedFunction(symbol, ctx);
    if (passed) return passed;
    if (
      ctx.subst.has(symbol) ||
      ctx.tsubst?.has(symbol) ||
      ctx.csubst?.has(symbol) ||
      ctx.locals?.has(symbol)
    ) {
      return undefined;
    }
    const s = symbols.get(symbol);
    if (s.kind === 'function-definition') {
      if (!functionCell.get(symbol)) {
        throw new ElaborationError(
          `${s.name} has an error`,
          inner.range,
          'resolve',
          'internal-error'
        );
      }
      const { inlining } = ctx;
      return {
        kind: 'function',
        key: `user:${symbol}`,
        text: s.name,
        params: s.params.map(p => symbols.get(p).name),
        apply: (args, at, site) => apply(symbol, args, at, namedAt(site, inlining)),
      };
    }
    if (s.kind === 'library-function') {
      const n = s.arities[0];
      return {
        kind: 'function',
        key: `library:${symbol}`,
        text: s.name,
        params: Array.from({ length: n }, (_, k) => (n === 1 ? 'x' : `x${k + 1}`)),
        apply: (args, at, site) => {
          // The arguments as a call of the function reads them: a point
          // is a complex number where the view has a complex plane.
          const call = bare(at);
          const written = isCallExpressionNode(call) && call.args.length === args.length;
          const numbers = args.map((a, k) => {
            const where = written ? call.args[k] : at;
            if (a.kind === 'function') {
              throw typeError(
                `\`${s.name}\` takes numbers, and \`${serialize(bare(where))}\` is ${describeArgument(a)}`,
                where,
                'wrong-argument'
              );
            }
            const v = single(a, where, site);
            if (isPair(v) && complexView) return asComplex(v.numbers, where, site);
            return asScalar(v, where, site);
          });
          return scalarValue(
            make({ op: 'call', fn: symbol, args: numbers }, originOf(site, at), site.alloc)
          );
        },
      };
    }
    return undefined;
  };

  // ---- The conditional `if(c, a, b)` (D45, ticket 1061) ------------------

  /** By cell, the values its pass dropped (`Pass.dropped`). */
  const checked = new Map<string, Node<object>[]>();
  const recordChecked = (v: Value, ctx: Context): void => {
    ctx.pass.dropped.push(...numbersOf(v));
  };

  /** Every number a value holds (for `checked`). */
  const numbersOf = (v: Value): Node<object>[] => {
    switch (v.kind) {
      case 'scalar':
        return [v.node];
      case 'tuple':
        return [...v.numbers];
      case 'string':
        return v.holes.map(holeNode);
      case 'color':
        return colorLeaves(v.tree);
      case 'drawing':
        return drawingCalls(v)
          .flatMap(d => d.args)
          .flatMap(a =>
            a.slot === 'real'
              ? [a.node]
              : a.slot === 'position'
                ? [...a.element]
                : a.slot === 'string'
                  ? [...(a.holes ?? [])]
                  : a.elements.flat()
          );
      case 'collection':
        return v.items ? v.items.flatMap(numbersOf) : [];
    }
  };

  /** A value's type for D45 B3: two branches of one type can be chosen between. */
  const branchType = (v: Value): string => {
    switch (v.kind) {
      case 'tuple':
        return tupleType(v);
      case 'collection':
        return `${v.ordered ? 'list' : 'set'} of ${v.member}${v.curve ? ' over an interval' : ''}`;
      default:
        return v.kind;
    }
  };

  /** Whether one can be chosen over the other: one type, or an empty list (set) and any list (set). */
  const sameBranchType = (a: Value, b: Value): boolean =>
    branchType(a) === branchType(b) ||
    (a.kind === 'collection' &&
      b.kind === 'collection' &&
      a.ordered === b.ordered &&
      !a.curve &&
      !b.curve &&
      (constant(a.count) === 0 || constant(b.count) === 0));

  /**
   * "No value" of the shape of `v` (D45 B2): `NaN` for every number, a
   * drawing's included, which leaves it out, and a color that is undefined.
   * A string, a list and a set have none: a `type` error. A polygon of a
   * list with bindings has no fixed vertices to replace: a limit.
   */
  const missingLike = (v: Value, ast: AST, ctx: Context, origin: ConditionalOrigin): Value => {
    const none = (): Node<object> =>
      make(
        { op: 'literal', value: NaN },
        { ...originOf(ctx, ast), conditional: origin, missing: true },
        ctx.alloc
      );
    if (v.kind === 'scalar') return { kind: 'scalar', node: none() };
    if (v.kind === 'tuple')
      return inShapeOf(
        v,
        v.numbers.map(() => none())
      );
    if (v.kind === 'color') {
      const tree: ColorTree<Node<object>> = { op: 'css', rgba: [0, 0, 0, 0], text: 'transparent' };
      return {
        kind: 'color',
        tree: { op: 'withAlpha', color: tree, alpha: none() },
        missing: none(),
      };
    }
    if (v.kind === 'drawing') {
      const [call, ...others] = drawingCalls(v).map(d => {
        const empty = absent(d, none);
        if (!empty) throw limitError('if-missing-value', ast.range, `\`${origin.call}\``);
        return empty;
      });
      return { kind: 'drawing', call, ...(others.length > 0 ? { others } : {}) };
    }
    throw typeError(
      CONDITIONAL_MESSAGES.noMissing(describeValue(v), origin.call),
      ast,
      'choice-values'
    );
  };

  /**
   * `yes` where `c` holds, else `no`, chosen when it runs (D45 B3): the
   * IR's `pick(c, no, yes)` for each number they hold, as an index into a
   * list does (`pickValue`). Branches of two types are a `type` error;
   * what cannot be chosen when it runs yet is the limit `if-value`.
   */
  const choose = (
    c: Node<object>,
    yes: Value,
    no: Value,
    ast: CallExpressionNode,
    ctx: Context,
    origin: ConditionalOrigin
  ): Value => {
    if (!sameBranchType(yes, no)) {
      throw typeError(
        CONDITIONAL_MESSAGES.types(describeValue(yes), describeValue(no)),
        ast,
        'choice-values'
      );
    }
    const o: Origin = { ...originOf(ctx, ast), conditional: origin };
    const pickAll = (nodes: readonly Node<object>[]) =>
      make({ op: 'pick', terms: [c, ...nodes] }, o, ctx.alloc);
    if (yes.kind === 'scalar' && no.kind === 'scalar') {
      return { kind: 'scalar', node: pickAll([no.node, yes.node]) };
    }
    if (yes.kind === 'tuple' && no.kind === 'tuple') {
      return inShapeOf(
        yes,
        yes.numbers.map((y, k) => pickAll([no.numbers[k], y]))
      );
    }
    if (yes.kind === 'string' && no.kind === 'string') {
      return pickString(pickAll, [no, yes], origin.call, o, ctx);
    }
    if (yes.kind === 'drawing' && no.kind === 'drawing') {
      const d = pickDrawings(pickAll, [no, yes], o, ctx);
      if (d) return d;
    }
    if (yes.kind === 'collection' && no.kind === 'collection') {
      const curve = pickCurve([no, yes], ast, ctx, pickAll, c);
      if (curve) return curve;
      if (hasMember(yes) && hasMember(no)) {
        return pickCollection(c, [no, yes], ast, ctx, pickAll);
      }
    }
    if (yes.kind === 'color' && no.kind === 'color') {
      const bit = (n: number) => make({ op: 'literal', value: n }, o, ctx.alloc);
      // With no last value the choice itself is undefined where `c` fails.
      const t = pickAll([no.missing ?? bit(0), bit(1)]);
      return {
        kind: 'color',
        tree: {
          op: 'if',
          no: no.missing ? yes.tree : no.tree,
          yes: yes.tree,
          t,
          text: origin.call,
        },
      };
    }
    throw limitError('if-value', ast.range, `\`${origin.call}\``);
  };

  /**
   * A condition decided while elaborating (D45 B5): true or false when it
   * reads only literals, the registry's constants and definitions that
   * fold; undefined when it is known only when it runs. A number is B3's
   * `type` error.
   */
  const decideCondition = (c: Node<object>, ast: AST, ctx: Context): boolean | undefined => {
    const v = interpreter?.raw(c, definitions);
    if (v === undefined || typeof v === 'boolean') return v;
    throw typeError(
      CONDITIONAL_MESSAGES.conditionNumber(writtenIn(ast, ctx)),
      ast,
      'condition-needed'
    );
  };

  /**
   * `if(c1, a1, c2, a2, …[, b])` (D45 B1–B3, B5; ticket 1061): every
   * argument is elaborated, so an error anywhere shows. Then from the
   * right: a condition decided now keeps its branch and drops the other
   * (still typed, `checked`); any other is a `pick` (`choose`). A missing
   * last value is "no value" of the shape of the value beside it.
   */
  const conditional = (ast: CallExpressionNode, ctx: Context): Value => {
    const args = ast.args;
    if (args.length < 2) throw typeError(CONDITIONAL_MESSAGES.arity, ast, 'wrong-argument-count');
    const pairs = Math.floor(args.length / 2);
    const lastAst = args.length % 2 === 1 ? args[args.length - 1] : undefined;
    const call = writtenIn(ast, ctx);
    const conditions = Array.from({ length: pairs }, (_, k) => writtenIn(args[2 * k], ctx));
    const values = [
      ...Array.from({ length: pairs }, (_, k) => writtenIn(args[2 * k + 1], ctx)),
      ...(lastAst ? [writtenIn(lastAst, ctx)] : []),
    ];
    const conds: Node<object>[] = [];
    const vals: Value[] = [];
    for (let k = 0; k < pairs; k++) {
      conds.push(elab(args[2 * k], ctx));
      vals.push(value(args[2 * k + 1], ctx));
    }
    const last: Value | undefined = lastAst ? value(lastAst, ctx) : undefined;
    // A collection the call also reads once per member is one factor
    // however it is reached (D53 §7): in `if(L > 1, L, 0)` each value `L`
    // is the member its condition reads.
    const branches: [Value, AST][] = vals.map((v, k) => [v, args[2 * k + 1]]);
    if (last) branches.push([last, lastAst!]);
    const isWhole = (v: Value): v is Collection => v.kind === 'collection' && !v.curve;
    const whole = branches.some(([v]) => isWhole(v)) && ctx.lift;
    const found: Found = new Map();
    if (whole) {
      let scratch = 0;
      const counting: Context = { ...ctx, lift: { found }, alloc: () => --scratch as NodeId };
      for (let k = 0; k < pairs; k++) elab(args[2 * k], counting);
      for (const [v, a] of branches) if (!isWhole(v)) value(a, counting);
    }
    const member = (v: Value, a: AST) =>
      isWhole(v) && found.has(v.key ?? a) ? single(v, a, ctx) : v;
    if (found.size > 0) vals.forEach((v, k) => (vals[k] = member(v, args[2 * k + 1])));
    let acc = last && member(last, lastAst!);
    for (let k = pairs - 1; k >= 0; k--) {
      const origin: ConditionalOrigin = { call, conditions, values, pair: k };
      const yes = vals[k];
      const at = args[2 * k + 1];
      // A string, a list or a set has no "no value" (D45 B2), whatever is chosen.
      if (acc === undefined && (yes.kind === 'string' || yes.kind === 'collection')) {
        throw typeError(
          CONDITIONAL_MESSAGES.noMissing(describeValue(yes), call),
          at,
          'choice-values'
        );
      }
      if (acc !== undefined && !sameBranchType(yes, acc)) {
        throw typeError(
          CONDITIONAL_MESSAGES.types(describeValue(yes), describeValue(acc)),
          ast,
          'choice-values'
        );
      }
      const decided = ctx.dry ? undefined : decideCondition(conds[k], args[2 * k], ctx);
      if (decided === true && acc === undefined) {
        acc = yes;
        continue;
      }
      try {
        const no = acc ?? missingLike(yes, ast, ctx, origin);
        const both = choose(conds[k], yes, no, ast, ctx, origin);
        if (decided === undefined) {
          acc = both;
          continue;
        }
        // Decided: the pick is typed (D45 B3's checks) but not planned.
        recordChecked(both, ctx);
        acc = decided ? yes : no;
      } catch (e) {
        if (!(e instanceof ElaborationError) || e.problem.code !== 'not-supported') throw e;
        // A function checked once with placeholder arguments (below) runs
        // at its call sites, where the condition may be decided.
        if (ctx.dry) {
          acc = yes;
          continue;
        }
        if (decided === undefined) throw e;
        if (decided) {
          if (acc) recordChecked(acc, ctx);
          acc = yes;
        } else {
          recordChecked(yes, ctx);
          acc = acc ?? missingLike(yes, ast, ctx, origin);
        }
      }
    }
    return acc as Value;
  };

  const elabScalar = (ast: AST, ctx: Context): Node<object> => {
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const all = (items: readonly AST[]) => items.map(a => elab(a, ctx));

    if (isExpressionStatementNode(ast)) return elab(ast.expression, ctx);
    if (isValueNode(ast)) {
      const v = ast.value;
      let value: Scalar;
      if (isRealValue(v)) value = v.value;
      else if (isComplexValue(v)) value = { re: v.re, im: v.im };
      else if (isBooleanValue(v)) value = v.value;
      else
        throw new ElaborationError(
          `${String(v)} is not a number or a boolean`,
          ast.range,
          'resolve',
          'internal-error'
        );
      return node({ op: 'literal', value });
    }
    if (isIdentifierNode(ast)) {
      const symbol = ctx.cell.bindings.get(ast);
      if (!symbol)
        throw new ElaborationError(
          `${ast.name} was not resolved`,
          ast.range,
          'resolve',
          'internal-error'
        );
      const bound = ctx.subst.get(symbol);
      if (bound) return bound;
      const passed = ctx.fsubst?.get(symbol);
      if (passed) throw functionRead(ast, passed);
      const s = symbols.get(symbol);
      // A definition with no parameters, `f() := 3`, is a function of no
      // arguments, used as `f()` (ticket 0327); say how to write the call.
      if (s.kind === 'function-definition' && s.params.length === 0) {
        throw new ElaborationError(
          `\`${s.name}\` is a function of no arguments; write \`${s.name}()\``,
          ast.range,
          'resolve',
          'function-without-arguments'
        );
      }
      if (s.kind === 'library-function' || s.kind === 'function-definition') {
        throw new ElaborationError(
          `\`${s.name}\` is a function; call it with arguments`,
          ast.range,
          'resolve',
          'function-without-arguments'
        );
      }
      if (s.kind === 'language-function' && isDrawingKind(s.name)) {
        throw new ElaborationError(
          `\`${s.name}\` is a function that returns a drawing; call it with its values, \`${DRAWING_CONSTRUCTORS[s.name].usage}\`, in a cell of its own`,
          ast.range,
          'type',
          'function-without-arguments'
        );
      }
      if (s.kind === 'language-function' && isColorFunctionName(s.name)) {
        throw typeError(
          COLOR_MESSAGES.bareName(COLOR_FUNCTIONS[s.name]),
          ast,
          'function-without-arguments'
        );
      }
      if (s.kind === 'language-function' && s.name === 'if') {
        throw typeError(
          `if is a function; write ${CONDITIONAL_USAGE}`,
          ast,
          'function-without-arguments'
        );
      }
      if (s.kind === 'language-function' && s.name === 'view') {
        throw typeError(VIEW_MESSAGES.bare, ast, 'function-without-arguments');
      }
      if (s.kind === 'language-function' && s.name === 'format') {
        throw typeError(FORMAT_MESSAGES.bare, ast, 'function-without-arguments');
      }
      if (s.kind === 'language-function' && isMeasureName(s.name)) {
        throw typeError(FIT_MESSAGES.measureArgs(s.name), ast, 'measured-range');
      }
      if (s.kind === 'language-function' && isFitFunctionName(s.name)) {
        throw typeError(
          s.name === 'normalize'
            ? 'normalize is a function that returns a number; write `normalize(v)` or `normalize(v, lo, hi)`'
            : 'centered is a function that returns a number; write `centered(v)` or `centered(v, c)`',
          ast,
          'function-without-arguments'
        );
      }
      if (s.kind === 'unresolved' || s.kind === 'parameter') {
        throw new ElaborationError(
          `${s.name} is not defined here`,
          ast.range,
          'resolve',
          'internal-error'
        );
      }
      return node({ op: 'ref', symbol });
    }
    if (isCallExpressionNode(ast)) {
      const symbol = ctx.cell.bindings.get(ast.callee);
      const s = symbol ? symbols.get(symbol) : undefined;
      if (!symbol || !s) {
        throw new ElaborationError(
          `${ast.callee.name} was not resolved`,
          ast.callee.range,
          'resolve',
          'internal-error'
        );
      }
      if (s.kind === 'library-function') {
        const args = ast.args.map(a => {
          const inner = isExpressionStatementNode(a) ? a.expression : a;
          return s.points && isTupleNode(inner) ? pointArgument(inner, ctx) : elab(a, ctx);
        });
        return node({ op: 'call', fn: symbol, args });
      }
      if (s.kind === 'language-function' && s.name === 'flow') {
        return asScalar(flowValue(ast, ctx), ast, ctx);
      }
      if (s.kind === 'language-function' && isIterateName(s.name)) {
        return asScalar(iterateValue(ast, s.name, ctx), ast, ctx);
      }
      if (s.kind === 'language-function' && (isDerivativeName(s.name) || s.name === APPLY_NAME)) {
        return asScalar(derivativeValue(ast, ctx), ast, ctx);
      }
      if (s.kind === 'language-function' && s.name === 'view') {
        return asScalar(viewValue(ast, ctx), ast, ctx);
      }
      if (s.kind === 'language-function' && s.name === 'format') {
        return asScalar(formatCall(ast, ctx), ast, ctx);
      }
      if (s.kind !== 'function-definition') throw notAFunction(ast, ctx);
      const fn = functionCell.get(symbol);
      if (!fn)
        throw new ElaborationError(
          `${s.name} has an error`,
          ast.callee.range,
          'resolve',
          'internal-error'
        );
      if (fn.def.params.length !== ast.args.length) {
        const n = fn.def.params.length;
        throw new ElaborationError(
          `\`${usageOf(s.name, fn.def.params)}\` takes ${n} argument${n === 1 ? '' : 's'}, not ${ast.args.length}`,
          ast.range,
          'resolve',
          'wrong-argument-count'
        );
      }
      if (ctx.inlining.includes(symbol)) {
        throw new ElaborationError(
          `${s.name} is defined in terms of itself`,
          ast.range,
          'resolve',
          'clause-cycle'
        );
      }
      const args = all(ast.args);
      const build = (): Node<object> => {
        const subst = new Map<SymbolId, Node<object>>();
        s.params.forEach((p, i) => subst.set(p, args[i]));
        // The call site is the inlined body's root; its id is known only once
        // the body is built, so the shared record is completed right after.
        const inlinedFrom = inlinedAt(symbol, ast, ctx);
        const root = inBody(symbol, ast, () =>
          elab(fn.def.body, {
            cell: fn.cell,
            subst,
            inlinedFrom,
            inlining: [...ctx.inlining, symbol],
            pass: ctx.pass,
            alloc: ctx.alloc,
            ...(ctx.dry ? { dry: true } : {}),
          })
        );
        inlinedFrom.callSite = root.id;
        return root;
      };
      const numbers = args.map((n): Value => ({ kind: 'scalar', node: n }));
      const made = shared(symbol, numbers, ctx, () => ({ kind: 'scalar', node: build() }));
      return (made as Extract<Value, { kind: 'scalar' }>).node;
    }
    if (isSumNode(ast)) {
      // D34: `text(…) + 1` says why it fails, not "no operation +".
      const kinds = ast.terms.map(t => drawingKindOf(t, ctx));
      if (kinds.some(k => k !== undefined)) {
        const written = ast.terms.map((t, i) => (kinds[i] ? `${kinds[i]}(…)` : serialize(t)));
        throw new ElaborationError(
          `\`${written.join(' + ')}\` adds to a drawing, and a drawing has no arithmetic; change the numbers in its call`,
          ast.range,
          'type',
          'drawing-arithmetic'
        );
      }
      return node({ op: 'sum', terms: all(ast.terms) });
    }
    if (isProductNode(ast)) return node({ op: 'product', terms: all(ast.factors) });
    if (isPowerNode(ast)) return node({ op: 'power', terms: all(ast.terms) });
    if (isLogicalNotNode(ast)) return node({ op: 'not', arg: elab(ast.arg, ctx) });
    if (isLogicalAndNode(ast)) return node({ op: 'and', terms: all(ast.terms) });
    if (isLogicalOrNode(ast)) return node({ op: 'or', terms: all(ast.terms) });
    if (isComparisonNode(ast)) {
      return node({
        op: 'compare',
        cmp: ast.operator as ComparisonOperator,
        left: elab(ast.left, ctx),
        right: elab(ast.right, ctx),
      });
    }
    if (isAssignmentExpressionNode(ast) && ast.operator === '=') {
      return node({
        op: 'compare',
        cmp: '=',
        left: elab(ast.left, ctx),
        right: elab(ast.right, ctx),
      });
    }
    if (isReduceNode(ast)) return reduce(ast, ctx);
    // A tuple or a collection reaches here only through `value` (above).
    if (isPointFormNode(ast) || isArrayExpressionNode(ast) || isRangeNode(ast))
      throw misplaced(ast);
    if (isAssignmentExpressionNode(ast) || isFunctionDefinitionNode(ast)) {
      throw new ElaborationError(
        'a definition is not allowed here',
        ast.range,
        'resolve',
        'internal-error'
      );
    }
    throw new ElaborationError(
      `unsupported expression (${(ast as AST).type})`,
      (ast as AST).range,
      'resolve',
      'internal-error'
    );
  };

  /**
   * `sum(body, k in a..b..h)`, `prod(…)` (D53 §2 and §6, tickets 1010
   * and 1369): a `reduce` node over the range's members `a + i*h`, its
   * bounds `[a, b, h]` (`h` is 1 when none is written). A step that folds
   * to 0 is an error, as in a set-builder (ticket 1370); a constant one is
   * kept as its literal, so the type phase can tell a whole-number index.
   * Whether the ends are constant, uniform or per sample is the rate's
   * question.
   */
  /**
   * The body of a sum over a range that `value` has read to see whether it
   * is a tuple, for `reduce` in the same context (ticket 2742).
   */
  const sumBodies = new WeakMap<ReduceNode, { ctx: Context; body: Value }>();
  const reduce = (ast: ReduceNode, ctx: Context, given?: Node<object>): Node<object> => {
    const { variable, domain } = ast.binding;
    if (!isRangeNode(domain)) return asScalar(value(ast, ctx), ast, ctx);
    const symbol = ctx.cell.bindings.get(variable);
    if (!symbol)
      throw new ElaborationError(
        `${variable.name} was not resolved`,
        variable.range,
        'resolve',
        'internal-error'
      );
    // Its range sees its index (D53 §3), and reading it is a cycle (ticket 1378).
    if (collectFreeIdentifiers(domain).has(variable.name)) {
      independentRanges([ast.binding], [], false, ast, ctx);
    }
    const folded = (n: Node<object>, ast: AST): Node<object> => {
      const v = constant(n);
      return v === undefined || n.op === 'literal' ? n : literal(v, ast, ctx);
    };
    const step = domain.step
      ? folded(elab(domain.step, ctx), domain.step)
      : literal(1, domain, ctx);
    if (constant(step) === 0)
      throw new ElaborationError(
        ZERO_STEP,
        domain.step?.range ?? domain.range,
        'resolve',
        'zero-step'
      );
    const bounds = [
      folded(elab(domain.start, ctx), domain.start),
      folded(elab(domain.end, ctx), domain.end),
      step,
    ];
    const read = given ? undefined : sumBodies.get(ast);
    if (read) sumBodies.delete(ast);
    const body =
      given ?? (read?.ctx === ctx ? asScalar(read.body, ast.body, ctx) : elab(ast.body, ctx));
    return make(
      { op: 'reduce', reducer: ast.operator, symbol, domain: 'range', bounds, body },
      originOf(ctx, ast),
      ctx.alloc
    );
  };

  /** `v` as a drawn point, if it is one. */
  const pointOf = (v: Value): PointElement<object> | undefined =>
    v.kind === 'scalar' ? [v.node] : isPair(v) ? v.numbers : undefined;

  /** A drawn point (D52 §3): a 2-tuple, or one number read as `(re, im)` (D52 §3, checked by `type`). */
  const drawnPoint = (
    v: Value,
    ast: AST,
    what: (described: string) => Error
  ): PointElement<object> => {
    const point = pointOf(v);
    if (!point) throw what(describeValue(v));
    return point;
  };

  /**
   * A point written for a complex argument (ticket 0612, D37 §5): `(a, b)`
   * is `a + b i`. The type phase checks that `a` and `b` are real.
   */
  const pointArgument = (ast: TupleNode, ctx: Context): Node<object> => {
    const items = ast.elements.map(e => asScalar(component(e, ctx), e, ctx));
    if (items.length !== 2) {
      throw typeError(
        `\`${serialize(ast)}\` is a ${items.length}-tuple; a point for a complex argument has 2 components`,
        ast,
        'wrong-argument'
      );
    }
    const [x, y] = items;
    for (const [c, e] of [x, y].map((n, k) => [n, ast.elements[k]] as const)) {
      coordinates.set(c.id, { text: serialize(e) });
    }
    const origin = originOf(ctx, ast);
    const i = make({ op: 'literal', value: { re: 0, im: 1 } }, origin, ctx.alloc);
    const im = make({ op: 'product', terms: [i, y] }, origin, ctx.alloc);
    return make({ op: 'sum', terms: [x, im] }, origin, ctx.alloc);
  };

  /**
   * Ticket 1340: `t in 0..2*pi` used to be the interval and is now the whole
   * steps from 0. Said once, as `info`, where the ends read like an
   * interval's; `k in 1..n` and `k in 0..5` are silent.
   */
  const wholeEnd = (e: AST, ctx: Context): boolean => {
    // `-3` and `-n` parse as `(-1) * 3` and `(-1) * n`.
    const minusOne = (f: AST) => isValueNode(f) && isRealValue(f.value) && f.value.value === -1;
    const inner =
      isProductNode(e) && e.factors.length === 2 && minusOne(e.factors[0]) ? e.factors[1] : e;
    // `n - 2` and `n + m` too: a name moved by whole steps (ticket 2172),
    // and `2 * n - 1`, a whole multiple of one (ticket 2195).
    if (isSumNode(inner)) return inner.terms.every(x => wholeEnd(x, ctx));
    if (isProductNode(inner)) return inner.factors.every(x => wholeEnd(x, ctx));
    // `length(L)` counts members, and `floor(n / 2)` is whole whatever it reads.
    if (isCallExpressionNode(inner)) {
      const callee = ctx.cell.bindings.get(inner.callee);
      const f = callee && symbols.get(callee);
      return (
        f !== undefined &&
        f.kind !== 'function-definition' &&
        ['length', 'floor', 'ceil', 'round'].includes(f.name)
      );
    }
    // A name, other than a constant such as `pi`.
    const named = isIdentifierNode(inner) ? ctx.cell.bindings.get(inner) : undefined;
    return (
      (isIdentifierNode(inner) && (!named || symbols.get(named).kind !== 'library-constant')) ||
      (isValueNode(inner) && isRealValue(inner.value) && Number.isInteger(inner.value.value))
    );
  };
  const hinted = new WeakSet<BindingNode>();
  const intervalHint = (b: BindingNode, ctx: Context): void => {
    const { domain } = b;
    if (!isRangeNode(domain) || domain.step || isContinuousBinding(b) || hinted.has(b)) return;
    if (ctx.dry || (wholeEnd(domain.start, ctx) && wholeEnd(domain.end, ctx))) return;
    hinted.add(b);
    const lo = serialize(domain.start);
    const hi = serialize(domain.end);
    const name = b.variable.name;
    diagnostics.push({
      severity: 'info',
      phase: 'resolve',
      message:
        `\`${name} in ${lo}..${hi}\` steps by 1 from ${lo} to ${hi}; ` +
        `for every value between, write \`${lo} <= ${name} <= ${hi}\``,
      cellId: ctx.cell.id,
      ...(b.range ? { range: b.range } : {}),
    });
  };

  /**
   * Whether a number may be complex, asked before types are known: it
   * reads a complex literal, through definitions. One that turns out real
   * (`abs(i)`) only loses the stepped form.
   */
  const complexReads = new Map<NodeId, boolean>();
  const mayBeComplex = (n: Node<object>): boolean => {
    const known = complexReads.get(n.id);
    if (known !== undefined) return known;
    complexReads.set(n.id, false); // a cycle reads what it reads elsewhere
    const body = n.op === 'ref' ? definitions.get(n.symbol) : undefined;
    if (body) for (const b of longChain(n, bodyOfDefinition)) mayBeComplex(b);
    const out =
      (n.op === 'literal' && typeof n.value === 'object') ||
      (body !== undefined && mayBeComplex(body)) ||
      children(n).some(mayBeComplex);
    complexReads.set(n.id, out);
    return out;
  };

  /** `values` read in turn: the parameters step together, one a component. */
  const listedBindings = (
    symbols: readonly SymbolId[],
    rows: readonly (readonly Node<object>[])[],
    ast: AST,
    ctx: Context
  ): SetBinding<object>[] =>
    symbols.map((symbol, k) => ({
      symbol,
      start: literal(0, ast, ctx),
      end: literal(rows.length - 1, ast, ctx),
      step: literal(1, ast, ctx),
      values: rows.map(r => r[k]),
      ...(k > 0 ? { paired: true as const } : {}),
    }));

  /**
   * The parameters of a clause `v in c`, where `c` is finite: a range's own;
   * the numbers of a written-out list, or its tuples' components, read in
   * turn (tickets 2230, 2231); or the positions of any other (ticket 2233),
   * such as a list of complex numbers or strings. `members` gets what the
   * name stands for, where it is no parameter itself. `NotDrawn` where a
   * member cannot be read by its position.
   */
  const clauseBindings = (
    symbol: SymbolId,
    b: BindingNode,
    c: FiniteCollection,
    ctx: Context,
    members: Map<SymbolId, Value>
  ): SetBinding<object>[] => {
    if (c.range) return [{ symbol, ...c.range }];
    const { domain } = b;
    const { name } = b.variable;
    const rows = c.stepped ? undefined : listedRows(c);
    if (rows) {
      const [first] = c.items!;
      if (first.kind !== 'tuple') return listedBindings([symbol], rows, domain, ctx);
      const parts = rows[0].map((_, k) => freshIndex(`${name}[${k}]`, ctx));
      const { origin } = rows[0][0];
      const refs = parts.map(x => make({ op: 'ref', symbol: x }, origin, ctx.alloc));
      members.set(symbol, { ...inShapeOf(first, refs), param: true });
      return listedBindings(parts, rows, domain, ctx).map((made, k) =>
        k > 0
          ? made
          : { ...made, tuple: name, ...(first.shape ? { shape: shapeText(first.shape) } : {}) }
      );
    }
    if (!hasMember(c)) throw new NotDrawn();
    const index = freshIndex(name, ctx);
    const start = literal(0, domain, ctx);
    const at = make({ op: 'ref', symbol: index }, start.origin, ctx.alloc);
    try {
      members.set(symbol, memberAt(c, at, domain, ctx));
    } catch (e) {
      if (e instanceof ElaborationError && e.problem.code === 'not-supported') throw new NotDrawn();
      throw e;
    }
    const n = constant(c.count);
    const end =
      n !== undefined
        ? literal(n - 1, domain, ctx)
        : make({ op: 'sum', terms: [c.count, literal(-1, domain, ctx)] }, at.origin, ctx.alloc);
    return [
      {
        symbol: index,
        start,
        end,
        step: literal(1, domain, ctx),
        over: `${name} in ${serialize(bare(domain))}`,
      },
    ];
  };

  /** The parameters of a set's clauses; `members` gets what each name stands for. */
  const setBindings = (
    ast: SetBuilderNode,
    ctx: Context,
    members: Map<SymbolId, Value>
  ): SetBinding<object>[] => {
    // An equality over a continuous parameter keeps isolated points, found
    // by a root search (design ticket 1352).
    if (ast.bindings.some(isContinuousBinding)) equalityOnInterval(conditionClauses(ast.clauses));
    // D53 §3: any number of stepped parameters beside one continuous one
    // (one curve per combination, D54 §1); two continuous ones are a filled
    // region (D54 §1, ticket 1356), and a third beside them
    // is the limit `three-parameter-patch`.
    const continuous = ast.bindings.filter(isContinuousBinding).length;
    if (ast.bindings.length > 2 && continuous > 1) {
      throw limitError('three-parameter-patch', ast.range);
    }
    return ast.bindings.flatMap(b => {
      const made = setBinding(b);
      return Array.isArray(made) ? made : [withWritten(made, b)];
    });
    function setBinding(b: BindingNode): SetBinding<object> | SetBinding<object>[] {
      const symbol = ctx.cell.bindings.get(b.variable);
      if (!symbol)
        throw new ElaborationError(
          `${b.variable.name} was not resolved`,
          b.range,
          'resolve',
          'internal-error'
        );
      const domain = b.domain;
      if (!isRangeNode(domain)) {
        // `k in ks` with `ks := 1..n` (D53 §3, ticket 1342): the range's
        // parameter, stepped as today. Any other collection is listed by
        // `points`, which catches this.
        const c = value(domain, ctx);
        checkPattern(b, c, ctx, ast.clauses);
        if (c.kind === 'collection' && !c.curve && !(ast.ordered && !c.ordered)) {
          return clauseBindings(symbol, b, c, ctx, members).map(made => withWritten(made, b));
        }
        throw new NotDrawn();
      }
      const { start, end, step } = domain;
      if (ast.clauses?.some(isPatternClause)) checkPattern(b, value(domain, ctx), ctx, ast.clauses);
      if (isContinuousBinding(b)) {
        return {
          symbol,
          start: elab(start, ctx),
          end: elab(end, ctx),
          continuous: true as const,
          ...(b.interval?.openStart ? { openStart: true as const } : {}),
          ...(b.interval?.openEnd ? { openEnd: true as const } : {}),
        };
      }
      // `t in a..b` is `t in a..b..1` (D53 §2, ticket 1340). A step
      // that folds to 0 (`0`, `1 - 1`) is an error here (ticket 1370);
      // one that is 0 only at run time (a slider) is the evaluator's
      // `emptyDrawings`.
      const [a, z, h] = [start, end, step ?? createRealNode(1)].map(n => elab(n, ctx));
      if (constant(h) === 0) {
        throw new ElaborationError(ZERO_STEP, step?.range ?? domain.range, 'resolve', 'zero-step');
      }
      if (ast.bindings.length === 1) intervalHint(b, ctx);
      return {
        symbol,
        start: a,
        end: z,
        step: h,
        ...(b.interval?.openStart ? { openStart: true as const } : {}),
        ...(b.interval?.openEnd ? { openEnd: true as const } : {}),
      };
    }
  };

  /**
   * A polygon's or a line's vertices from one list (D52 §7, ticket 1343): a list
   * over one range keeps today's stepped lowering; a listed one gives its
   * points in order; a `join` of either gives each part in turn. `used`
   * holds the parameters of the call's lists so far: two lists made by one
   * comprehension have the same one, and each steps its own.
   */
  const vertexArgs = (
    kind: DrawingKind,
    c: Collection,
    a: AST,
    ctx: Context,
    inSet: boolean,
    used = new Set<SymbolId>()
  ): PointsArg[] => {
    const what = kind === 'line' ? 'point' : 'vertex';
    if (c.curve) {
      const { how, fixes } = stepTheInterval(c, a);
      throw typeError(
        `${kind} takes a finite list of points, and \`${serialize(bare(a))}\` is ${describeCurve(c)}; ${how}`,
        a,
        'step-needed',
        fixes
      );
    }
    let k = 0;
    const vertex = (m: Value) =>
      drawnPoint(m, a, n =>
        typeError(
          `${what} ${k + 1} of the ${kind} is a point (2 numbers), and it is ${n}`,
          a,
          'wrong-argument'
        )
      );
    // In a set, a polygon's vertices are stepped only when they are one
    // list: its stage then runs the set's parameters and the vertices'
    // in one loop, one polygon per member (ticket 2500).
    // Others (a range that reads the set's parameter, `m in 0..j`; a
    // `join`) are made one loop by `steppedVertices` (ticket 1931).
    const stepped = (p: Collection) =>
      !inSet ||
      (!c.pieces &&
        p.sweep !== undefined &&
        ![p.sweep.range.start, p.sweep.range.end, p.sweep.range.step].some(readsIndex));
    const piece = (p: Collection): PointsArg => {
      // A sweep with a condition left members out: its kept members are
      // the vertices (ticket 1344).
      if (p.sweep && !p.sweep.omit && stepped(p)) {
        let element = vertex(p.sweep.element);
        let { symbol } = p.sweep;
        k += 1;
        if (used.has(symbol)) {
          const old = symbol;
          symbol = freshIndex('i', ctx);
          const ref = make({ op: 'ref', symbol }, originOf(ctx, a), ctx.alloc);
          const f = (n: Node<object>) => (n.op === 'ref' && n.symbol === old ? ref : undefined);
          element = element.map(n => replaceNodes(n, f, ctx));
        }
        used.add(symbol);
        return {
          slot: 'points',
          shape: 'set-builder',
          elements: [element],
          bindings: [{ symbol, ...p.sweep.range }],
        };
      }
      if (p.items) {
        const elements = p.items.map(m => {
          const e = vertex(m);
          k += 1;
          return e;
        });
        return { slot: 'points', shape: 'finite-set', elements, bindings: [] };
      }
      // One of several lists, chosen when it runs: a vertex for each the
      // longest has, `NaN` past the end of a shorter one, which a polygon
      // leaves out (D10, ticket 2539).
      if (inSet && p.most !== undefined) {
        const elements = Array.from({ length: p.most }, (_, j) => {
          const at = literal(j, a, ctx);
          const there = make(
            { op: 'compare', cmp: '<', left: at, right: p.count },
            originOf(ctx, a),
            ctx.alloc
          );
          const e = vertex(memberAt(p, at, a, ctx)).map(n =>
            pickNode(there, [literal(NaN, a, ctx), n], a, ctx)
          );
          k += 1;
          return e;
        });
        return { slot: 'points', shape: 'finite-set', elements, bindings: [], padded: true };
      }
      // A count known only when it runs (ticket 1372): member `i` over a
      // stepped index, as a sweep's vertices are.
      const symbol = freshIndex('i', ctx);
      const ref = make({ op: 'ref', symbol }, originOf(ctx, a), ctx.alloc);
      const element = vertex(memberAt(p, ref, a, ctx));
      k += 1;
      return {
        slot: 'points',
        shape: 'set-builder',
        elements: [element],
        bindings: [
          {
            symbol,
            start: literal(0, a, ctx),
            end: make(
              { op: 'sum', terms: [p.count, literal(-1, a, ctx)] },
              originOf(ctx, a),
              ctx.alloc
            ),
            step: literal(1, a, ctx),
          },
        ],
      };
    };
    // Padding after one part of a `join` would be a hole in the middle: the
    // whole is then read by its index.
    const holed = inSet && c.pieces?.some(p => !p.items && p.most !== undefined);
    return (
      holed
        ? [{ ...c, pieces: undefined, at: (i: Node<object>) => memberAt(c, i, a, ctx) }]
        : (c.pieces ?? [c])
    ).map(piece);
  };

  /**
   * What `line` joins (D68 L1) and `polygon` goes round (D68 L3): its
   * points, or each list of points a line, or a ring, of its own. Those
   * of one call are one list of vertices with a break between two of
   * them (`breakPoint`), where the evaluator parts them.
   */
  const strokeArgs = (
    kind: StrokeKind,
    ast: CallExpressionNode,
    args: readonly AST[],
    ctx: Context,
    inSet: boolean
  ): PointsArg[] => {
    const written = `\`${serialize(ast)}\``;
    const { min } = DRAWING_CONSTRUCTORS[kind].vertices!;
    const { does, example, vertices, part } = STROKE_WORDS[kind];
    if (args.length === 0) {
      throw typeError(
        `\`${kind}\` ${does}: \`${example}\`, or \`${kind}(L)\` for a list of points \`L\``,
        ast,
        'wrong-argument-count'
      );
    }
    const tooFew = (n: number, ring = false) =>
      typeError(
        `a ${ring ? 'ring' : 'polygon'} needs at least ${min} vertices, points such as \`(1, 0)\`; ${ring ? `one of ${written}` : written} has ${n}`,
        ast,
        'wrong-argument'
      );
    const values = args.map(a => closed(a, ctx));
    const lists = values.filter(v => v.kind === 'collection').length;
    if (lists === 0) {
      const elements = values.map((v, i) =>
        drawnPoint(v, args[i], n =>
          typeError(
            `\`${kind}\` takes points, or lists of points, and \`${serialize(args[i])}\` is ${n}`,
            args[i],
            'wrong-argument'
          )
        )
      );
      if (elements.length < min) {
        if (kind === 'polygon') throw tooFew(elements.length);
        throw typeError(
          `a line joins 2 points or more, and ${written} has 1; for the point itself write \`${serialize(args[0])}\``,
          ast,
          'wrong-argument-count'
        );
      }
      return [{ slot: 'points', shape: 'finite-set', elements, bindings: [] }];
    }
    if (lists < args.length) throw mixedArguments(kind, ast, args, values);
    const order = (c: Collection, a: AST) => {
      if (c.ordered) return;
      throw typeError(
        `${written}: \`${serialize(a)}\` is ${describePoints(c)}, and a set has no order to join its ${vertices} in; write a list \`[…]\``,
        a,
        'no-order',
        asList(a)
      );
    };
    /** Whether a ring written out has enough points to go round. */
    const enough = (c: Collection, ring: boolean) => {
      if (kind === 'line' || !c.items || (c.sweep && !c.sweep.omit)) return;
      if (c.items.length < min) throw tooFew(c.items.length, ring);
    };
    const used = new Set<SymbolId>();
    const lines = args.flatMap((a, k): PointsArg[][] => {
      const c = values[k] as Collection;
      if (c.member !== 'list' && c.member !== 'set') {
        order(c, a);
        enough(c, args.length > 1);
        return [vertexArgs(kind, c, a, ctx, inSet, used)];
      }
      const parts = c.pieces && !c.items && !c.at ? c.pieces : [c];
      return parts.flatMap(p => {
        finiteOnly(p, `\`${kind}\``, a);
        if (!p.items)
          return [vertexArgs(kind, joinedLines(kind, p, a, ctx, order), a, ctx, inSet, used)];
        return p.items.map(m => {
          if (m.kind !== 'collection' || m.member === 'list' || m.member === 'set') {
            throw typeError(
              `${written}: each ${part} is a list of points, and one here is ${describeValue(m)}`,
              a,
              'wrong-argument'
            );
          }
          order(m, a);
          enough(m, true);
          return vertexArgs(kind, m, a, ctx, inSet, used);
        });
      });
    });
    // Listed points side by side are one argument, so that lines of one
    // shape are picked among point by point (`pickDrawing`).
    const out: PointsArg[] = [];
    for (const arg of lines.flatMap((l, k) =>
      k === 0 ? l : [lineBreak(kind, l, ast, ctx), ...l]
    )) {
      const last = out[out.length - 1];
      if (last?.shape === 'finite-set' && arg.shape === 'finite-set') {
        out[out.length - 1] = {
          ...last,
          elements: [...last.elements, ...arg.elements],
          ...(arg.padded ? { padded: true as const } : {}),
        };
      } else out.push(arg);
    }
    return out;
  };

  /** The break before the line or ring `next`, a complex number where its points are. */
  const lineBreak = (
    kind: StrokeKind,
    next: readonly PointsArg[],
    ast: AST,
    ctx: Context
  ): PointsArg => {
    const width = next.find(a => a.elements.length > 0)?.elements[0].length ?? 2;
    const element = Array.from({ length: width }, () => literal(breakPoint(kind), ast, ctx));
    return { slot: 'points', shape: 'finite-set', elements: [element], bindings: [] };
  };

  /** Points beside lists in one `line` or `polygon`: an error that shows what each reading is written as. */
  const mixedArguments = (
    kind: StrokeKind,
    ast: CallExpressionNode,
    args: readonly AST[],
    values: readonly Value[]
  ): Error => {
    const { part } = STROKE_WORDS[kind];
    const one = args.flatMap(a => (isArrayExpressionNode(a) ? a.elements : [a]));
    // Neighboring points are one line, or ring, of several.
    const several: string[] = [];
    let run: string[] = [];
    let short = false;
    const flush = () => {
      if (run.length > 0) several.push(`[${run.join(', ')}]`);
      if (kind === 'polygon' && run.length > 0 && run.length < 3) short = true;
      run = [];
    };
    args.forEach((a, i) => {
      if (values[i].kind !== 'collection') run.push(serialize(a));
      else {
        flush();
        several.push(serialize(a));
      }
    });
    flush();
    const single = args.every((a, i) => values[i].kind !== 'collection' || isArrayExpressionNode(a))
      ? `${kind}(${one.map(a => serialize(a)).join(', ')})`
      : `${kind}(join(${several.join(', ')}))`;
    // Two points beside a list are no ring, so only one shape was meant.
    const each = short
      ? ''
      : `, or \`${kind}(${several.join(', ')})\` for ${several.length} ${part}s`;
    return typeError(
      `\`${kind}\` takes points or lists of points, not both: write \`${single}\` for one ${part}${each}`,
      ast,
      'wrong-argument'
    );
  };

  /**
   * The lines or rings of a list whose lists are known only by a formula,
   * as one list: each as long as the longest and one more, and breaks
   * past its own end.
   */
  const joinedLines = (
    kind: StrokeKind,
    c: FiniteCollection,
    a: AST,
    ctx: Context,
    order: (c: Collection, a: AST) => void
  ): FiniteCollection => {
    const { num, plus, neg, times, over, call } = ix(a, ctx);
    const lineAt = (k: Node<object>): FiniteCollection => {
      const v = memberAt(c, k, a, ctx);
      if (v.kind !== 'collection' || v.member === 'list' || v.member === 'set') {
        throw typeError(
          `each ${STROKE_WORDS[kind].part} of \`${kind}\` is a list of points, and one of \`${serialize(a)}\` is ${describeValue(v)}`,
          a,
          'wrong-argument'
        );
      }
      finiteOnly(v, `\`${kind}\``, a);
      order(v, a);
      return v;
    };
    const node = (body: Body) => make(body, originOf(ctx, a), ctx.alloc);
    const symbol = freshIndex('line', ctx);
    const last = plus(c.count, num(-1));
    const most = greatestOver(
      lineAt(node({ op: 'ref', symbol })).count,
      [{ symbol, start: num(0), end: last, step: num(1) }],
      a,
      ctx
    );
    const width = plus({ ...most, origin: { ...most.origin, standsFor: serialize(a) } }, num(1));
    return {
      kind: 'collection',
      ordered: true,
      count: times(c.count, width),
      member: '2-tuple',
      at: j => {
        // Half a step in, so that rounding never moves a whole quotient down.
        const k = call('floor', over(plus(j, num(0.5)), width));
        const i = plus(j, neg(times(k, width)));
        const line = lineAt(k);
        const v = memberAt(line, i, a, ctx);
        const there = node({ op: 'compare', cmp: '<', left: i, right: line.count });
        const pick = (n: Node<object>) => pickNode(there, [num(breakPoint(kind)), n], a, ctx);
        if (v.kind === 'scalar') return { kind: 'scalar', node: pick(v.node) };
        return v.kind === 'tuple' ? inShapeOf(v, v.numbers.map(pick)) : v;
      },
    };
  };

  /**
   * A call of a drawing constructor (D52 §7): a function of values, its
   * arguments in their slots (D34 §2). `inSet` when it is a set's element.
   */
  const drawingCall = (
    ast: CallExpressionNode,
    kind: DrawingKind,
    ctx: Context,
    inSet: boolean
  ): DrawingCall<object> => {
    const table = DRAWING_CONSTRUCTORS[kind];
    const args = ast.args.map(a => bare(a));
    const range = ast.range ? { range: ast.range } : {};
    if (kind === 'line' || kind === 'polygon') {
      return { kind, args: strokeArgs(kind, ast, args, ctx, inSet), ...range };
    }
    if (args.length !== table.slots.length) {
      const n = table.slots.length;
      throw typeError(
        `\`${table.usage}\` takes ${n} argument${n === 1 ? '' : 's'}, not ${args.length}`,
        ast,
        'wrong-argument-count'
      );
    }
    const out = table.slots.map((slot, i): DrawingArg<object> => {
      const a = args[i];
      const v = single(value(a, ctx), a, ctx);
      if (slot === 'string') {
        if (v.kind === 'scalar' && ctx.dry) return { slot, value: '' };
        if (v.kind !== 'string') {
          throw typeError(
            `\`${table.usage}\` takes a string as its first argument, such as 'hi'; \`${serialize(a)}\` is ${describeValue(v)}`,
            a,
            'wrong-argument'
          );
        }
        return stringArg(v);
      }
      if (slot === 'position') {
        const what =
          kind === 'segment' ? (i === 0 ? "a segment's start" : "a segment's end") : 'a position';
        return {
          slot,
          element: drawnPoint(v, a, n =>
            typeError(
              `${what} is a point (2 numbers), and \`${serialize(a)}\` is ${n}`,
              a,
              'wrong-argument'
            )
          ),
        };
      }
      if (v.kind !== 'scalar') {
        throw typeError(
          `the ${kind === 'circle' ? 'radius of `circle(c, r)`' : 'argument'} is a real number, and \`${serialize(a)}\` is ${describeValue(v)}`,
          a,
          'wrong-argument'
        );
      }
      return { slot, node: v.node };
    });
    return { kind, args: out, ...range };
  };

  /**
   * The axes and the view's complex variable that `nodes` read, by name,
   * themselves or through definitions: what makes a color a picture.
   */
  const axesRead = (nodes: readonly Node<object>[]): string[] => {
    const names: string[] = [];
    walkNodes(nodes, n => {
      if (n.op !== 'ref') return children(n);
      const s = symbols.get(n.symbol);
      if (s.kind === 'axis' || (s.kind === 'definition' && s.origin === 'view')) {
        if (!names.includes(s.name)) names.push(s.name);
        return undefined;
      }
      const def = definitions.get(n.symbol);
      return def && [def];
    });
    return names;
  };

  /**
   * Curves drawn as one sweep, so that a kind is one layer
   * (D68 L7, ticket 2785): an index over them, and the intervals they
   * share, or `u` from 0 to 1 along each one's own. Regions have no such
   * family yet (`three-parameter-patch`).
   */
  const oneSweep = (
    calls: readonly DrawingCall<object>[],
    ast: AST,
    ctx: Context
  ): DrawingCall<object> => {
    if (calls.length === 1) return calls[0];
    const args = calls.map(c => c.args[0] as PointsArg);
    const [{ bindings: own }] = args;
    const alike = args.every(
      a => a.bindings.length === own.length && a.bindings.every(b => b.continuous)
    );
    if (!alike || calls[0].kind === 'region') throw limitError('family-over-list', ast.range);
    const { num, plus, neg, times, call } = ix(ast, ctx);
    const ref = (symbol: SymbolId) => make({ op: 'ref', symbol }, originOf(ctx, ast), ctx.alloc);
    const index = freshIndex('k', ctx);
    const pick = (nodes: readonly Node<object>[]) => pickNode(ref(index), nodes, ast, ctx);
    const along = args.map(() => new Map<SymbolId, Node<object>>());
    const bindings = own.map((first, j): SetBinding<object> => {
      const each = args.map(a => a.bindings[j]);
      const shared = (end: 'start' | 'end') => {
        const known = constant(first[end]);
        return known !== undefined && each.every(b => constant(b[end]) === known);
      };
      const same = shared('start') && shared('end');
      const symbol = same ? first.symbol : freshIndex('u', ctx);
      const u = ref(symbol);
      each.forEach((b, k) =>
        along[k].set(b.symbol, same ? u : plus(b.start, times(u, plus(b.end, neg(b.start)))))
      );
      return {
        symbol,
        start: same ? first.start : num(0),
        end: same ? first.end : num(1),
        continuous: true,
        ...(each.every(b => b.openStart) ? { openStart: true as const } : {}),
        ...(each.every(b => b.openEnd) ? { openEnd: true as const } : {}),
      };
    });
    const elements = args.map((a, k) =>
      a.elements[0].map(n =>
        replaceNodes(n, m => (m.op === 'ref' ? along[k].get(m.symbol) : undefined), ctx)
      )
    );
    const width = Math.max(...elements.map(e => e.length));
    // Complex points beside pairs: each as two numbers.
    const pairs = elements.map(e =>
      e.length < width ? ['re', 'im'].map(part => call(part, e[0])) : e
    );
    const element = Array.from({ length: width }, (_, c) => pick(pairs.map(e => e[c])));
    const steps = { symbol: index, start: num(0), end: num(calls.length - 1), step: num(1) };
    const points: PointsArg = {
      slot: 'points',
      shape: 'set-builder',
      elements: [element],
      bindings: [steps, ...bindings],
    };
    return { kind: calls[0].kind, args: [points], members: calls.length };
  };

  /**
   * A drawing statement as its stages take it (ticket 2785): the curves
   * of a collection one sweep; and drawings that are
   * all points, or all curves, the points they are.
   */
  const sweptTogether = (
    stmt: ElaboratedStatement<object>,
    ast: AST,
    ctx: Context
  ): ElaboratedStatement<object> => {
    if (stmt.form !== 'drawing') return stmt;
    const elements = stmt.elements.flatMap((call, k, all) => {
      if (call.kind !== 'curve' && call.kind !== 'region') return [call];
      const like = all.filter(c => c.kind === call.kind);
      return like[0] === call ? [oneSweep(like, ast, ctx)] : [];
    });
    const kinds = new Set(elements.map(e => e.kind));
    const [{ kind, args, members }] = elements;
    if (kinds.size > 1) {
      // A drawing among them is what the cell is said to draw.
      if (![...kinds].some(isDrawingKind)) throw limitError('family-over-list', ast.range);
      return { ...stmt, elements };
    }
    if (isDrawingKind(kind)) return stmt;
    const { form: _drawing, ...rest } = stmt;
    if (kind === 'point') {
      const points = elements.map(e => (e.args[0] as { element: PointElement<object> }).element);
      return {
        ...rest,
        form: 'points',
        shape: stmt.shape === 'call' ? 'tuple' : stmt.shape,
        elements: points,
      };
    }
    const [points] = args as readonly PointsArg[];
    return {
      ...rest,
      form: 'points',
      shape: 'set-builder',
      elements: points.elements,
      bindings: [...stmt.bindings, ...points.bindings],
      ...(members !== undefined
        ? {
            lifted: {
              ordered: stmt.ordered === true,
              per: `one per member of ${serialize(bare(ast))}`,
            },
          }
        : {}),
    };
  };

  /**
   * The greatest `count`, at least 0, over every member of the set that
   * steps `bindings` (ticket 1931): a loop over each binding it reads, so
   * it follows a slider. A count that is `NaN` at some member is 0 there.
   */
  const greatestOver = (
    count: Node<object>,
    bindings: readonly SetBinding<object>[],
    ast: AST,
    ctx: Context
  ): Node<object> => {
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const num = (v: number) => literal(v, ast, ctx);
    const natural = (n: Node<object>) =>
      pickNode(node({ op: 'compare', cmp: '>=', left: n, right: num(0) }), [num(0), n], ast, ctx);
    // A paired binding steps with the one before it.
    const groups: SetBinding<object>[][] = [];
    for (const b of bindings) {
      if (b.paired) groups[groups.length - 1].push(b);
      else groups.push([b]);
    }
    let most = natural(count);
    for (const group of groups) {
      const read = readsOfNode(most).bound;
      if (!group.some(b => read?.has(b.symbol))) continue;
      const symbol = loopIndex('most', 'max', ctx);
      const at = node({ op: 'ref', symbol });
      const by = new Map(
        group.map(b => [b.symbol, b.values ? pickNode(at, b.values, ast, ctx) : at])
      );
      const [lead] = group;
      most = natural(
        node({
          op: 'reduce',
          reducer: 'max',
          symbol,
          domain: 'range',
          bounds: [lead.start, lead.end, lead.step ?? num(1)],
          body: replaceNodes(most, n => (n.op === 'ref' ? by.get(n.symbol) : undefined), ctx),
        })
      );
    }
    return most;
  };

  /**
   * A list or a set of polygons, or of lines, with stepped vertices, as the one loop its
   * stage runs (ticket 1931): the set's parameters, then one index over the
   * vertices. One whose polygons already share a single range is that loop.
   * Otherwise (a count per polygon, a `join` with a list a slider
   * lengthens, polygons written out one by one) the index runs to the
   * greatest count, and past its own a polygon's vertices are `NaN`, which
   * it leaves out (D10) and a line ends.
   */
  const steppedVertices = (
    stmt: ElaboratedStatement<object>,
    ast: AST,
    ctx: Context
  ): ElaboratedStatement<object> => {
    if (stmt.form !== 'drawing' || stmt.shape === 'call') return stmt;
    const [{ kind }] = stmt.elements;
    if (kind !== 'line' && kind !== 'polygon') return stmt;
    if (stmt.elements.some(e => e.kind !== kind)) return stmt;
    const argsOf = (call: DrawingCall<object>) => call.args as readonly PointsArg[];
    const isStepped = (call: DrawingCall<object>) =>
      argsOf(call).some(arg => arg.shape === 'set-builder');
    if (!stmt.elements.some(isStepped)) return stmt;
    const own = new Set(stmt.bindings.map(b => b.symbol));
    const readsOwn = (n: Node<object>) =>
      [...(readsOfNode(n).bound ?? [])].some(symbol => own.has(symbol));
    if (stmt.elements.length === 1) {
      const args = argsOf(stmt.elements[0]);
      if (stmt.bindings.length === 0) return stmt;
      if (
        args.length === 1 &&
        !args[0].bindings.some(b => [b.start, b.end, b.step!].some(readsOwn))
      ) {
        return stmt;
      }
    }
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const num = (v: number) => literal(v, ast, ctx);
    const below = (i: Node<object>, n: Node<object>) =>
      node({ op: 'compare', cmp: '<', left: i, right: n });
    // Complex vertices beside pairs: each as two numbers.
    const widths = new Set(
      stmt.elements.flatMap(e => argsOf(e).flatMap(arg => arg.elements.map(v => v.length)))
    );
    const coordinatesOf = (v: PointElement<object>): PointElement<object> =>
      widths.size > 1 && v.length === 1
        ? ['re', 'im'].map(part => ix(ast, ctx).call(part, v[0]))
        : v;
    const width = Math.max(...widths);
    const pickVertex = (
      i: Node<object>,
      vertices: readonly PointElement<object>[]
    ): PointElement<object> =>
      Array.from({ length: width }, (_, k) =>
        pickNode(
          i,
          vertices.map(v => v[k]),
          ast,
          ctx
        )
      );
    type Vertices = { count: Node<object>; at: (i: Node<object>) => PointElement<object> };
    const verticesOf = (arg: PointsArg): Vertices => {
      if (arg.shape === 'finite-set') {
        const all = arg.elements.map(coordinatesOf);
        return { count: num(all.length), at: i => pickVertex(i, all) };
      }
      const [b] = arg.bindings;
      const range = rangeFrom(b.start, b.end, b.step!, ast, ctx);
      const element = coordinatesOf(arg.elements[0]);
      return {
        count: range.count,
        at: i => {
          const m = (range.at!(i) as Extract<Value, { kind: 'scalar' }>).node;
          const f = (n: Node<object>) => (n.op === 'ref' && n.symbol === b.symbol ? m : undefined);
          return element.map(n => replaceNodes(n, f, ctx));
        },
      };
    };
    /** One after the other: `a`'s vertices, then `b`'s. */
    const joined = (a: Vertices, b: Vertices): Vertices => ({
      count: node({ op: 'sum', terms: [a.count, b.count] }),
      at: i => {
        const rest = node({
          op: 'sum',
          terms: [i, node({ op: 'product', terms: [num(-1), a.count] })],
        });
        return pickVertex(below(i, a.count), [b.at(rest), a.at(i)]);
      },
    });
    const lists = stmt.elements.map(e => argsOf(e).map(verticesOf).reduce(joined));
    let { bindings } = stmt;
    let [{ count, at }] = lists;
    if (lists.length > 1) {
      // Polygons written out: one per position.
      const symbol = freshIndex('@index', ctx);
      const which = node({ op: 'ref', symbol });
      bindings = [{ symbol, start: num(0), end: num(lists.length - 1), step: num(1) }];
      count = pickNode(
        which,
        lists.map(l => l.count),
        ast,
        ctx
      );
      at = i =>
        pickVertex(
          which,
          lists.map(l => l.at(i))
        );
    }
    const symbol = freshIndex('i', ctx);
    const i = node({ op: 'ref', symbol });
    const there = below(i, count);
    const element = at(i).map(n => pickNode(there, [num(NaN), n], ast, ctx));
    // The padding is the compiler's: `describe` names no loop for it.
    const most = greatestOver(count, bindings, ast, ctx);
    const padded = { ...most, origin: { ...most.origin, standsFor: serialize(ast) } };
    const last = node({ op: 'sum', terms: [padded, num(-1)] });
    return {
      ...stmt,
      shape: 'set-builder',
      elements: [
        {
          ...stmt.elements[0],
          args: [
            {
              slot: 'points',
              shape: 'set-builder',
              elements: [element],
              bindings: [{ symbol, start: num(0), end: last, step: num(1) }],
            },
          ],
        },
      ],
      bindings,
      ...(lists.length > 1 && !stmt.lifted
        ? { lifted: { ordered: stmt.ordered === true, per: 'one per member' } }
        : {}),
    };
  };

  /** An expression cell whose value is a point, a drawing, or a collection of either (D54 §1). */
  const points = (ast: AST, ctx: Context): Drawn => {
    const drawn = pointsOf(ast, ctx);
    return { ...drawn, stmt: sweptTogether(steppedVertices(drawn.stmt, ast, ctx), ast, ctx) };
  };

  const pointsOf = (ast: AST, ctx: Context): Drawn => {
    // A value (D52, D54 §1): a 2-tuple of reals draws as a point; another
    // tuple has no drawing and no diagnostic (ticket 1341).
    const v = closed(ast, ctx);
    if (v.kind === 'scalar') return { stmt: { form: 'expression', body: v.node } };
    if (v.kind === 'collection') return collectionStatement(v, ast, ctx);
    if (v.kind === 'drawing') {
      return { stmt: { form: 'drawing', shape: 'call', elements: drawingCalls(v), bindings: [] } };
    }
    if (v.kind === 'string') return { stmt: { form: 'collection', text: 'a string' } };
    if (v.kind === 'color') {
      // D40 C1: a color draws nothing; one that reads the axes is a
      // picture, which is a limit (ticket 1984).
      const names = axesRead(colorLeaves(v.tree));
      if (names.length > 0) {
        const read = names.map(n => `\`${n}\``).join(' and ');
        throw limitError('color-picture', ast.range, `it reads ${read}`);
      }
      return { stmt: { form: 'collection', text: 'a color' } };
    }
    const whole = v.shape ? undefined : wholeFlow(v.numbers);
    if (whole) {
      return {
        stmt: {
          form: 'points',
          shape: 'tuple',
          elements: [],
          bindings: [],
          flow: flowForm(whole, ctx),
        },
      };
    }
    if (isPair(v)) {
      return { stmt: { form: 'points', shape: 'tuple', elements: [v.numbers], bindings: [] } };
    }
    return { stmt: { form: 'tuple', type: tupleType(v) } };
  };

  type FlowNode = Extract<Node<object>, { op: 'flow' }>;

  /** A tuple that is one flow's whole state of two, in order: drawn as a trajectory (D46). */
  const wholeFlow = (items: readonly Node<object>[]): FlowNode | undefined => {
    const f = items[0];
    if (f?.op !== 'flow' || f.state.length !== 2 || items.length !== 2) return undefined;
    return items.every((x, k) => x.op === 'flow' && x.index === k && x.state === f.state)
      ? f
      : undefined;
  };

  const flowForm = (
    f: FlowNode,
    ctx: Context,
    project?: readonly Node<object>[]
  ): FlowForm<object> => {
    const info = flowInfo.get(f.state[0]);
    return {
      field: f.field,
      state: f.state,
      start: f.start,
      time: f.time,
      ...(f.complex ? { complex: true as const } : {}),
      ...(project ? { project } : {}),
      ...(info?.range && info.cellId === ctx.cell.id ? { range: info.range } : {}),
      text: info?.text ?? { field: 'F', start: 'p' },
    };
  };

  /** Whether `n` integrates a flow, not through a definition. */
  const flowReads = new WeakMap<Node<object>, boolean>();
  const readsFlow = (n: Node<object>): boolean => {
    let r = flowReads.get(n);
    if (r === undefined) flowReads.set(n, (r = n.op === 'flow' || children(n).some(readsFlow)));
    return r;
  };

  /** Whether the numbers of `v`, or of its members at any depth, read a flow. */
  const memberReadsFlow = (v: Value | undefined): boolean => {
    if (v?.kind === 'scalar') return readsFlow(v.node);
    if (v?.kind === 'tuple') return v.numbers.some(readsFlow);
    if (v?.kind !== 'collection' || v.curve) return false;
    return memberReadsFlow(
      v.sweep?.element ?? v.grid?.element ?? (v.items ? v.items[0] : v.family?.().element)
    );
  };

  /**
   * A collection's members, at any depth, as one element over the bindings
   * of every level; a list when every level is one.
   */
  const wholeFamily = (
    c: Collection,
    ctx: Context
  ): (FamilyParts & { ordered: boolean }) | undefined => {
    const parts = c.curve ? undefined : c.family?.();
    if (!parts) return undefined;
    if (parts.element.kind !== 'collection') return { ...parts, ordered: c.ordered };
    const inner = wholeFamily(parts.element, ctx);
    if (!inner) return undefined;
    // Ranges that read a name outside them are counted by `nestedGrid`.
    const depends = inner.bindings.some(({ start, end, step, values = [] }) =>
      parts.bindings.some(b => [start, end, step!, ...values].some(n => readsSymbol(n, b.symbol)))
    );
    if (depends) return undefined;
    const omits = [parts.omit, inner.omit].filter(n => n !== undefined);
    const omit =
      omits.length === 2 ? make({ op: 'or', terms: omits }, omits[0].origin, ctx.alloc) : omits[0];
    return {
      bindings: [...parts.bindings, ...inner.bindings],
      element: inner.element,
      ordered: c.ordered && inner.ordered,
      ...(parts.scope ? { scope: parts.scope } : {}),
      ...(omit ? { omit } : {}),
    };
  };

  /**
   * A comprehension's element that reads a flow over its continuous
   * parameter (D46, ticket 1347): the trajectory, integrated once with
   * vertices where the integrator stepped, and the element a projection
   * of its state. Undefined for any other element: its flows are
   * evaluated where they are read (ticket 1406), from trajectories the
   * kernel keeps (D57).
   */
  const trajectoryOf = (
    element: readonly Node<object>[],
    bindings: readonly SetBinding<object>[],
    ctx: Context
  ): FlowFormOf | undefined => {
    const flows: FlowNode[] = [];
    const seen = new Set<Node<object>>();
    const visit = (n: Node<object>) => {
      if (seen.has(n)) return;
      seen.add(n);
      if (n.op === 'flow') {
        if (!flows.some(f => f.state === n.state)) flows.push(n);
        return;
      }
      children(n).forEach(visit);
    };
    element.forEach(visit);
    if (flows.length === 0) return undefined;
    const continuous = bindings.filter(b => b.continuous).map(b => b.symbol);
    const whole = wholeFlow(element);
    // A continuous start beside the time: the region the trajectories sweep,
    // as any set over two intervals is (D54 §1).
    if (continuous.length > 1) return undefined;
    const symbol = continuous[0];
    // One trajectory a member: its time is the interval's parameter, or
    // with none a stepped one or no parameter, and its start does not move
    // with the time. Not a time written in a parameter (`2*t`), a start
    // along an interval, or two flows over one parameter.
    const swept = (f: FlowNode) => {
      const { time } = f;
      const at =
        time.op === 'ref' ? bindings.find(b => b.symbol === time.symbol)?.symbol : undefined;
      if (symbol !== undefined && at !== symbol) return false;
      if (at === undefined) return !bindings.some(b => readsSymbol(time, b.symbol));
      return !f.start.some(s => readsSymbol(s, at));
    };
    if (whole) {
      if (!swept(whole)) return undefined;
      return flowForm(whole, ctx);
    }
    if (symbol === undefined || element.length !== 2) return undefined;
    const over = flows.filter(f => readsSymbol(f, symbol));
    if (over.length === 0) return undefined;
    const f = over[0];
    if (over.length > 1 || !swept(f)) return undefined;
    // The element in the state: each component of the flow read as its
    // state symbol.
    const memo = new Map<Node<object>, Node<object>>();
    const refs = f.state.map(s => make({ op: 'ref', symbol: s }, f.origin, ctx.alloc));
    const project = element.map(e =>
      replaceNodes(
        e,
        n => (n.op === 'flow' && n.state === f.state ? refs[n.index] : undefined),
        ctx,
        memo
      )
    );
    return flowForm(f, ctx, project);
  };
  type FlowFormOf = FlowForm<object>;

  /** A set's bindings as a family's: the parameters that step together are one binding. */
  const familyBindings = (bindings: readonly SetBinding<object>[]): FamilyBinding<object>[] =>
    bindings.flatMap((b, i): FamilyBinding<object>[] => {
      if (b.paired) return [];
      const { symbol, start, end, step, values } = b;
      if (!values) return [{ kind: 'stepped', symbol, start, end, step: step! }];
      let last = i + 1;
      while (bindings[last]?.paired) last++;
      const group = bindings.slice(i, last);
      return [
        {
          kind: 'listed',
          symbols: group.map(g => g.symbol),
          rows: values.map((_, row) => group.map(g => g.values![row])),
        },
      ];
    });

  /** One value, a point, a drawing or a curve, drawn at every value of `bindings`. */
  interface Over {
    bindings: readonly SetBinding<object>[];
    element: Value;
    omit?: Node<object>;
    ordered: boolean;
    /** For `describe`: what each is one of, where the bindings are not named. */
    lifted?: { ordered: boolean; per: string };
    /** Whether points that read a flow are its trajectory, rather than each integrated. */
    flows?: true;
  }

  /** What draws `p`: its set-builder; undefined when its element is not drawn. */
  const drawnOver = (p: Over, ast: AST, ctx: Context): ElaboratedStatement<object> | undefined => {
    const { bindings, element, omit, ordered, lifted } = p;
    if (element.kind === 'collection') {
      const { curve } = element;
      if (!curve) return undefined;
      if (curve.element.kind === 'drawing') throw limitError('drawings-continuous', ast.range);
      const omits = [omit, curve.omit].filter(n => n !== undefined);
      return drawnOver(
        {
          ...p,
          bindings: [...bindings, ...curve.bindings],
          element: curve.element,
          omit:
            omits.length === 2
              ? make({ op: 'or', terms: omits }, omits[0].origin, alloc)
              : omits[0],
        },
        ast,
        ctx
      );
    }
    const over = {
      shape: 'set-builder' as const,
      bindings,
      ...(ordered ? { ordered: true as const } : {}),
      ...(omit ? { omit } : {}),
      ...(lifted ? { lifted } : {}),
    };
    if (element.kind === 'drawing') {
      // A choice among kinds is drawn only by itself.
      if (element.others) throw limitError('drawing-choice-in-list', ast.range);
      return { form: 'drawing', elements: [element.call], ...over };
    }
    const point = pointOf(element);
    if (!point) return undefined;
    const flow = p.flows && trajectoryOf(point, bindings, ctx);
    return { form: 'points', elements: flow ? [] : [point], ...over, ...(flow ? { flow } : {}) };
  };

  /** What `describe` says each member of a lifted collection is one of. */
  const perMemberOf = (c: FiniteCollection) =>
    c.lifted === undefined ? undefined : { ordered: c.ordered, per: `one per ${c.lifted}` };

  /** A collection along its range's parameter. */
  const alongSweep = (
    { ordered }: FiniteCollection,
    { symbol, range, element, omit, per }: NonNullable<FiniteCollection['sweep']>
  ): Over => ({
    bindings: [{ symbol, ...range }],
    element,
    omit,
    ordered,
    ...(per ? { lifted: { ordered, per } } : {}),
  });

  /**
   * A list or set of drawings as a cell's value (D54 §1, ticket 1343):
   * each member drawn. One kind lowers as a set of that kind does.
   */
  const drawingStatement = (
    c: FiniteCollection,
    ast: AST,
    ctx: Context
  ): ElaboratedStatement<object> | undefined => {
    /** A member's one drawing: a choice among kinds is drawn only by itself. */
    const callOf = (m: Value): DrawingCall<object> => {
      const d = m as DrawingValue;
      if (d.others) throw limitError('drawing-choice-in-list', ast.range);
      return d.call;
    };
    const { ordered } = c;
    const lifted = perMemberOf(c);
    // Lifted (ticket 1345): one stepped index per factor.
    if (c.grid?.element.kind === 'drawing') {
      return drawnOver({ ...c.grid, ordered, lifted }, ast, ctx);
    }
    if (c.sweep?.element.kind === 'drawing') return drawnOver(alongSweep(c, c.sweep), ast, ctx);
    // Its candidates, the ones left out omitted (ticket 1383): with no
    // drawing, `sweep()` says why.
    if (c.filtered) {
      return drawingStatement({ ...c, filtered: undefined, sweep: c.filtered.sweep() }, ast, ctx);
    }
    // `join` of parts whose counts are known only when it runs: by position.
    if (!c.items && !c.sweep && hasMember(c)) {
      const sweep = positions(c.count, i => memberAt(c, i, ast, ctx), ast, ctx);
      return drawingStatement({ ...c, sweep }, ast, ctx);
    }
    if (!c.items) return undefined;
    const calls = c.items.map(callOf);
    if (calls.length === 0) return undefined;
    if (c.unread) writtenOut.set(ctx.cell.id, c.unread);
    return {
      form: 'drawing',
      shape: 'finite-set',
      elements: calls,
      bindings: [],
      ...(c.ordered ? { ordered: true as const } : {}),
      ...(c.mismatch ? { omit: c.mismatch } : {}),
      ...(c.lifted ? { lifted: { ordered: c.ordered, per: `one per ${c.lifted}` } } : {}),
    };
  };

  /**
   * A list or set as a cell's value (D54 §1, ticket 1342): each member
   * drawn, when every member is a point; otherwise a value with no
   * drawing, which `describe` names.
   */
  /** The family drawing `c` over `parts` (ticket 1346), for `describe` and the stages. */
  const familyOf = (c: FiniteCollection, parts: FamilyParts, ast: AST): Family<object> => {
    const bindings = familyBindings(parts.bindings);
    const n = constant(c.count);
    if (n !== undefined && n > FAMILY_MAX) {
      throw limitError('lift-size', ast.range, `it is ${n} curves, more than ${FAMILY_MAX}`);
    }
    const per = c.lifted
      ? `one per ${c.lifted}`
      : `one per value of ${words([
          ...new Set(
            bindings.flatMap(b => {
              if (b.kind === 'stepped') return [symbols.get(b.symbol).name];
              const names = b.symbols.map(x => symbols.get(x).name);
              // The components of one name, `p[0]` and `p[1]`, are `p`.
              return names.length === 1 ? names : names.map(x => x.replace(/\[\d+\]$/, ''));
            })
          ),
        ])}`;
    return {
      bindings,
      ...(parts.omit ? { omit: parts.omit } : {}),
      lifted: { ordered: c.ordered, per },
      ...(parts.omit && c.lengths ? { lengths: c.lengths } : {}),
    };
  };

  /**
   * A collection read by position as a family (ticket 1402): `[x = 1, y =
   * x^2]` and `[x^2, x]` written out, and a `join` whose length follows a
   * slider. One stepped index, and the member it stands at.
   */
  const indexedFamily = (c: FiniteCollection, ast: AST, ctx: Context): FamilyParts | undefined => {
    if (!hasMember(c)) return undefined;
    const { origin } = c.count;
    const symbol = freshIndex('k', ctx);
    const n = constant(c.count);
    const end =
      n !== undefined
        ? literal(n - 1, ast, ctx)
        : make({ op: 'sum', terms: [c.count, literal(-1, ast, ctx)] }, origin, ctx.alloc);
    const start = literal(0, ast, ctx);
    const step = literal(1, ast, ctx);
    return {
      bindings: [{ symbol, start, end, step }],
      element: memberAt(c, make({ op: 'ref', symbol }, origin, ctx.alloc), ast, ctx),
      ...(c.mismatch ? { omit: c.mismatch } : {}),
    };
  };

  /** The sides of an equation, or of a pick among equations: each side picked alike. */
  const equationOf = (
    n: Node<object>,
    ctx: Context
  ): { left: Node<object>; right: Node<object> } | undefined => {
    if (n.op === 'compare') return n.cmp === '=' ? { left: n.left, right: n.right } : undefined;
    if (n.op !== 'pick') return undefined;
    const [i] = n.terms;
    const sides = pickMembers(n).map(m => equationOf(m, ctx));
    if (sides.some(e => e === undefined)) return undefined;
    const side = (of: 'left' | 'right') =>
      make({ op: 'pick', terms: [i, ...sides.map(e => e![of])] }, n.origin, ctx.alloc);
    return { left: side('left'), right: side('right') };
  };

  /**
   * A collection of graphs or relations (ticket 1346): a member that reads
   * the axes, drawn once per member over stepped bindings. `y = a*x` with
   * `a := {1, 2, 3}`, `{ sin(k*x) : k in 1..4 }`. Undefined when the
   * members do not read the axes.
   */
  const familyStatement = (
    c: FiniteCollection,
    ast: AST,
    ctx: Context
  ): ElaboratedStatement<object> | undefined => {
    const reads = (v: Value | undefined) => v?.kind === 'scalar' && readsAxes(v.node);
    const probe = c.stepped
      ? undefined
      : (c.items?.find(reads) ?? c.items?.[0] ?? c.sweep?.element ?? c.grid?.element);
    if (probe && !reads(probe)) return undefined;
    const written = c.family ? undefined : indexedFamily(c, ast, ctx);
    const parts = (c.stepped ? wholeFamily(c, ctx) : c.family?.()) ?? written;
    if (!parts || !reads(parts.element)) return undefined;
    // Its display reads the names as its members do.
    if (parts.scope) memberScopes.set(ctx.cell.id, parts.scope);
    const family = familyOf(written && !c.lifted ? { ...c, lifted: 'member' } : c, parts, ast);
    const body = (parts.element as Extract<Value, { kind: 'scalar' }>).node;
    const sides = equationOf(body, ctx);
    if (sides) return { form: 'relation', ...sides, family };
    return { form: 'expression', body, family };
  };

  /**
   * Every member of every member of `c`, at any depth (D54 §1, ticket
   * 2030): one stepped index per level. A level whose count reads the
   * ones outside it steps to the most it has, and leaves out the indices
   * past each member's own. The element may be a curve.
   */
  const nestedGrid = (c: FiniteCollection, ast: AST, ctx: Context) => {
    const origin = c.count.origin;
    const node = (body: Body) => make(body, origin, ctx.alloc);
    const n = (value: number) => node({ op: 'literal', value });
    /** The count at the level `refs` and the levels below it lead to, or the most of them. */
    const most = (v: FiniteCollection, levels: number): Node<object> => {
      if (levels === 0) return v.count;
      const counts: FiniteCollection = {
        kind: 'collection',
        ordered: true,
        count: v.count,
        at: i => ({
          kind: 'scalar',
          node: most(memberAt(v, i, ast, ctx) as FiniteCollection, levels - 1),
        }),
        member: 'number',
      };
      const greatest = asScalar(extreme(library('max')!, 'max', counts, ast, ctx), ast, ctx);
      // The most of no members is `NaN`: none.
      const some = node({ op: 'compare', cmp: '>=', left: greatest, right: n(0) });
      return standsFor(pickNode(some, [n(0), greatest], ast, ctx), serialize(bare(ast)));
    };
    const bindings: (SetBinding<object> & { step: Node<object> })[] = [];
    const past: Node<object>[] = [];
    let ordered = true;
    let element: Value = c;
    while (element.kind === 'collection' && !element.curve) {
      if (!hasMember(element)) return undefined;
      const count: Node<object> = element.count;
      const symbol = freshIndex('k', ctx);
      const ref = node({ op: 'ref', symbol });
      const varies = bindings.some(b => readsSymbol(count, b.symbol));
      if (varies) past.push(node({ op: 'compare', cmp: '>=', left: ref, right: count }));
      const end = varies ? most(c, bindings.length) : count;
      bindings.push({
        symbol,
        start: n(0),
        end: node({ op: 'sum', terms: [end, n(-1)] }),
        step: n(1),
      });
      ordered &&= element.ordered;
      element = memberAt(element, ref, ast, ctx);
    }
    const omit = past.length > 1 ? node({ op: 'or', terms: past }) : past[0];
    return { bindings, element, ordered, ...(omit ? { omit } : {}) };
  };

  /** The members of a collection of collections as a family (ticket 1402): every one, at any depth. */
  const nestedFamily = (c: FiniteCollection, ast: AST, ctx: Context): FamilyParts | undefined => {
    if (c.member !== 'list' && c.member !== 'set') return undefined;
    const grid = nestedGrid(c, ast, ctx);
    if (!grid) return undefined;
    return {
      bindings: grid.bindings,
      element: grid.element,
      ...(grid.omit ? { omit: grid.omit } : {}),
    };
  };

  const collectionStatement = (c: Collection, ast: AST, ctx: Context, symbol?: SymbolId): Drawn => {
    const drawn = collectionStatementOf(c, ast, ctx, symbol);
    const { stmt } = drawn;
    // Paired lists whose lengths follow sliders (ticket 1382): where they
    // differ, the evaluator says so.
    const lengths = symbol === undefined ? c.lengths : undefined;
    if (!lengths) return drawn;
    // (A family carries them on its own, from `familyOf`.)
    return (stmt.form === 'points' || stmt.form === 'drawing') && stmt.omit
      ? { ...drawn, stmt: { ...stmt, lengths } }
      : drawn;
  };

  const collectionStatementOf = (
    c: Collection,
    ast: AST,
    ctx: Context,
    symbol?: SymbolId
  ): Drawn => {
    // (Said only when asked: the words count the members.)
    const undrawn = (): ElaboratedStatement<object> => ({
      form: 'collection',
      text: describeValue(c),
      ...(symbol !== undefined ? { symbol } : {}),
    });
    if (symbol !== undefined) return { stmt: undrawn() };
    const { ordered } = c;
    // A curve or a path (D53 §4, ticket 1344).
    if (c.curve) {
      if (c.curve.scope) memberScopes.set(ctx.cell.id, c.curve.scope);
      const p: Over = { bindings: [], element: c, ordered, flows: true };
      return { stmt: drawnOver(p, ast, ctx) ?? undrawn() };
    }
    const lifted = perMemberOf(c);
    const perMember: Lifted | undefined = lifted && {
      members: c.grid?.members ?? c.family?.().members,
      ...(c.readsAt ? { written: c.readsAt } : {}),
    };
    const as = (stmt: ElaboratedStatement<object>): Drawn => ({
      stmt,
      ...(perMember ? { lifted: perMember } : {}),
    });
    const graphs = familyStatement(c, ast, ctx);
    if (graphs) return as(graphs);
    // One element over every level's bindings: a comprehension's clauses,
    // members that are not written out (ticket 1379), and points that read a
    // flow, so that the points of a start share its trajectory (ticket 2221).
    const several = () => c.filtered && (c.family?.().bindings.length ?? 0) > 1;
    const unwritten = c.stepped || (!c.items && !c.grid && (!c.sweep || several()));
    const whole = unwritten || memberReadsFlow(c) ? wholeFamily(c, ctx) : undefined;
    // (Drawings in lists of lists are `nestedGrid`'s.)
    if (whole && (whole.element.kind !== 'drawing' || c.member === 'drawing')) {
      const p: Over = { ...whole, flows: true };
      if (lifted) p.lifted = { ...lifted, ordered: whole.ordered };
      const stmt = drawnOver(p, ast, ctx);
      if (stmt) {
        if (whole.scope) memberScopes.set(ctx.cell.id, whole.scope);
        return as(stmt);
      }
    }
    if (!c.stepped && c.filtered && !c.sweep) {
      return collectionStatement({ ...c, sweep: c.filtered.sweep() }, ast, ctx);
    }
    if (c.member === 'drawing') {
      const drawn = drawingStatement(c, ast, ctx);
      if (drawn) return as(drawn);
    }
    const isCurve = (v: Value | undefined) => v?.kind === 'collection' && v.curve !== undefined;
    // A family of curves over a range, then one over a lifted collection's
    // members (ticket 1346), their parameters around the curve's own.
    const parts = c.family?.();
    const curves = isCurve(c.sweep?.element)
      ? alongSweep(c, c.sweep!)
      : parts && isCurve(parts.element)
        ? { ...parts, ordered }
        : undefined;
    if (curves) return as(drawnOver({ ...curves, flows: true }, ast, ctx) ?? undrawn());
    // Curves written out one by one (ticket 2785): each is its drawing.
    if (c.items?.some(isCurve)) {
      const calls = c.items.flatMap(m => asDrawing(m, ast, ctx)?.call ?? []);
      if (calls.length < c.items.length) return as(undrawn());
      return as({
        form: 'drawing',
        shape: 'finite-set',
        elements: calls,
        bindings: [],
        ...(ordered ? { ordered: true as const } : {}),
      });
    }
    // A collection of collections written out, such as a comprehension
    // whose element reads a set once per member (ticket 1345): each
    // member's members drawn.
    const inner = (m: Value) => m.kind === 'collection' && m.items !== undefined && !m.filtered;
    if (c.items && c.items.length > 0 && c.items.every(inner)) {
      const all = c.items.flatMap(m => (m as Collection).items!);
      const flat = besideDrawings(all, ast, ctx);
      if (flat.length > 0 && flat.length <= LIST_MAX) {
        return collectionStatement(
          {
            kind: 'collection',
            ordered: ordered && c.items.every(m => (m as Collection).ordered),
            count: make({ op: 'literal', value: flat.length }, c.count.origin, alloc),
            items: flat,
            member: oneType(flat, ast),
            ...(c.mismatch ? { mismatch: c.mismatch } : {}),
            ...(c.lifted ? { lifted: c.lifted } : {}),
          },
          ast,
          ctx
        );
      }
    }
    if (c.grid) {
      // Lifted (ticket 1345): one stepped index per factor, so a display
      // expression reads the member.
      const stmt = drawnOver({ ...c.grid, ordered, lifted }, ast, ctx);
      if (stmt) return as(stmt);
    } else if (c.items) {
      if (c.items.length === 0) return as(undrawn());
      const elements = c.items.map(pointOf).filter(e => e !== undefined);
      if (elements.length === c.items.length) {
        return as({
          form: 'points',
          shape: 'finite-set',
          elements,
          bindings: [],
          ...(ordered ? { ordered: true as const } : {}),
          ...(c.mismatch ? { omit: c.mismatch } : {}),
          ...(lifted ? { lifted } : {}),
        });
      }
    } else if (c.sweep) {
      const stmt = drawnOver(alongSweep(c, c.sweep), ast, ctx);
      if (stmt) return as(stmt);
    }
    // A set of points known only as a family, such as a function's result
    // over a range that reads a slider (`f(v) := { (m, t) : m in 0..2, t in
    // a..3 }`, then `f(1)`): one stepped parameter per binding, as written.
    const known = parts && drawnOver({ ...parts, ordered, flows: true }, ast, ctx);
    if (known) return as(known);
    // A collection of collections whose length, or a member's, is known
    // only when it runs (ticket 2030): one stepped index per level.
    if (c.member === 'list' || c.member === 'set') {
      const grid = nestedGrid(c, ast, ctx);
      // Curves written out one by one have no member by index.
      if (!grid) throw limitError('family-over-list', ast.range);
      const per = `member of each ${c.member} in ${serialize(bare(ast))}`;
      const { element } = grid;
      // Graphs or relations: a family over the same indices.
      if (element.kind === 'scalar' && readsAxes(element.node)) {
        const { kind, count, member } = c;
        const flat = { kind, ordered, count, member, lifted: per, family: () => grid };
        return as(familyStatement(flat, ast, ctx)!);
      }
      const p: Over = { ...grid, lifted: { ordered: grid.ordered, per: `one per ${per}` } };
      const stmt = drawnOver(isCurve(element) ? { ...p, ordered, flows: true } : p, ast, ctx);
      if (stmt) return as(stmt);
      if (isCurve(element)) return as(undrawn());
    }
    // Points joined from parts whose counts are known only when it runs
    // (ticket 2490): one index over them all, in order.
    if (c.pieces && !c.items && c.at) {
      const per = `one per position of ${serialize(bare(ast))}`;
      const joined = { ...c, sweep: { ...positions(c.count, c.at, ast, ctx), per }, ordered: true };
      const stmt = drawnOver(alongSweep(joined, joined.sweep), ast, ctx);
      if (stmt) return as(stmt);
    }
    return as(undrawn());
  };

  const definitions = new Map<SymbolId, Node<object>>();
  const cells = new Map<string, ElaboratedStatement<object>>();
  /** The cells whose value is lifted (ticket 1345). */
  const liftedCells = new Map<string, Lifted>();

  /**
   * A collection's members when it has a known count and every member is
   * a number (ticket 2272): what a display list plans; else undefined.
   */
  const numberMembers = (c: Collection): Node<object>[] | undefined => {
    if (c.filtered) return undefined;
    let items = c.items;
    if (!items && c.at && c.count.op === 'literal' && typeof c.count.value === 'number') {
      const n = c.count.value;
      if (!(n >= 0 && n <= LIST_MAX)) return undefined;
      items = Array.from({ length: n }, (_, i) =>
        c.at!(make({ op: 'literal', value: i }, c.count.origin, alloc))
      );
    }
    if (!items || !items.every(m => m.kind === 'scalar')) return undefined;
    return items.map(m => (m as { kind: 'scalar'; node: Node<object> }).node);
  };

  /** A display property's color (D40 C1, ticket 1311), with the expression's range. */
  const colorStatement = (
    tree: ColorTree<Node<object>>,
    ast: AST
  ): ElaboratedStatement<object> => ({
    form: 'color',
    tree,
    ...(ast.range ? { range: [ast.range[0], ast.range[1]] as SourceRange } : {}),
  });

  /** A list of numbers as a display's value, such as a dash pattern. */
  const numbersStatement = (c: Collection, b: AST): ElaboratedStatement<object> | undefined => {
    const elements = numberMembers(c);
    return (
      elements && {
        form: 'numbers',
        elements,
        ...(b.range ? { range: [b.range[0], b.range[1]] as SourceRange } : {}),
      }
    );
  };

  /**
   * A display expression (D54 §3): where its cell's value is lifted, it
   * reads the member that value reads (D53 §7, ticket 1345).
   */
  const displayStatement = (
    body: AST,
    ctx: Context,
    ownerId: string
  ): { stmt: ElaboratedStatement<object>; fits: DisplayFits } => {
    const lifted = liftedCells.get(ownerId);
    const b = bare(body);
    /** `ctx` for one reading of the expression, which registers fits of its own. */
    const reading = () => {
      const fits: DisplayFits = {
        owner: ownerId,
        display: ctx.cell.id,
        added: [],
        calls: new Map(),
      };
      return { fits, rctx: { ...ctx, pass: { ...ctx.pass, fits } } };
    };
    const overMembers = (members: ReadonlyMap<unknown, Value>) => {
      const { fits, rctx } = reading();
      const fixed: Context = { ...rctx, lift: { fixed: members } };
      const read = value(b, fixed);
      // A collection the value reads, alone (`W`), is its member; another
      // is the list it is, such as a dash pattern.
      const v =
        read.kind === 'collection' && (members.has(read.key ?? b) || !numberMembers(read))
          ? single(read, b, fixed)
          : read;
      if (v.kind === 'scalar') return { stmt: { form: 'expression' as const, body: v.node }, fits };
      // A color (D40 C1, ticket 1311): its tree, for the property.
      if (v.kind === 'color') return { stmt: colorStatement(v.tree, b), fits };
      // A string is the CSS color it names (ticket 2475).
      if (v.kind === 'string') return { stmt: colorStatement(stringColor(v, b, rctx), b), fits };
      const numbers = v.kind === 'collection' ? numbersStatement(v, b) : undefined;
      return { stmt: numbers ?? points(b, rctx).stmt, fits };
    };
    if (lifted?.members) return overMembers(lifted.members);
    // A display expression that reads a collection its cell does not: a
    // limit (the ticket's choice, for lists and sets alike).
    const found: Found = new Map();
    let probe: Value | undefined;
    const { fits, rctx } = reading();
    try {
      probe = value(b, { ...rctx, lift: { found } });
    } catch (e) {
      if (!(e instanceof ElaborationError)) throw e;
    }
    // A color (D40 C1, ticket 1311) that reads no collection: read as
    // written, its tree is the property's.
    if (probe?.kind === 'color' && found.size === 0)
      return { stmt: colorStatement(probe.tree, b), fits };
    // A string is the CSS color it names (ticket 2475); a number property
    // then says it takes a number and this is a color.
    if (probe?.kind === 'string' && found.size === 0) {
      return { stmt: colorStatement(stringColor(probe, b, rctx), b), fits };
    }
    // A list of numbers (D58 P9, ticket 2272): its members, each a root
    // of its own. Whether the property takes one is `drawable`'s check.
    const alone = probe?.kind === 'collection' && lifted?.written?.keys.has(probe.key ?? b);
    if (probe?.kind === 'collection' && found.size === 0 && !alone) {
      const numbers = numbersStatement(probe, b);
      if (numbers) return { stmt: numbers, fits };
    }
    // Members written out (ticket 1380): drawn over a hidden index, at which
    // the display reads what its value reads.
    if (lifted?.written && (alone || found.size > 0)) {
      const index = writtenIndex(ownerId, ctx);
      if (index) return overMembers(lifted.written.at(index));
    }
    const nested = lifted && probe?.kind === 'collection' && found.size === 0;
    if (nested || found.size > 0) {
      const [first] = nested ? [{ ast: b, c: probe as Collection }] : found.values();
      throw limitError(
        'lifted-display',
        b.range,
        lifted && !first.c.items?.every(m => m.kind !== 'collection')
          ? `\`${serialize(bare(first.ast))}\` is ${describeValue(first.c)}, whose members are read one by one`
          : `\`${serialize(bare(first.ast))}\` is ${describeValue(first.c)}, and the cell's value does not read it`
      );
    }
    const last = reading();
    return { stmt: points(b, last.rctx).stmt, fits: last.fits };
  };

  // The view's complex variable: z := axes[0] + i * axes[1].
  const complex = ordered.view.complex;
  if (complex && ordered.view.axes.length >= 2) {
    const origin: Origin = { cellId: 'view' };
    const ref = (symbol: SymbolId) => make({ op: 'ref', symbol }, origin, alloc);
    const re = ref(ordered.view.axes[0]);
    const i = make({ op: 'literal', value: { re: 0, im: 1 } }, origin, alloc);
    const im = make({ op: 'product', terms: [i, ref(ordered.view.axes[1])] }, origin, alloc);
    definitions.set(complex, make({ op: 'sum', terms: [re, im] }, origin, alloc));
  }

  const symbolIds = new Set(ordered.symbols.all().map(s => s.id));
  /** A cell's screen names (D33 §2), for rule 3's message. */
  const screenNames = (cellId: string): string[] =>
    (cellsById.get(cellId)?.screen ?? ordered.view.axes).map(a => symbols.get(a).name);
  const failed = new Set<string>();
  /**
   * `value` in a display expression (D40 C5, ticket 1313): the identifier
   * that reads it, when the cell is a display cell that does.
   */
  const readsDrawn = (cell: ResolvedCell): IdentifierNode | undefined => {
    const owner = displayOwner(cell.id);
    if (owner === null) return undefined;
    const id = drawnValueId(owner.cellId);
    for (const [node, symbol] of cell.bindings) if (symbol === id) return node;
    return undefined;
  };
  /**
   * The value a cell draws (D40 C5), as `value` reads it: the expression
   * of a field or a curve written as one, the right-hand side of an
   * explicit curve `y = f(x)`. The drawable phase checks it against the
   * drawing it chooses; undefined for a cell that draws no value.
   */
  const drawnBody = (stmt: ElaboratedStatement<object>): Node<object> | undefined => {
    if (stmt.form === 'definition' || stmt.form === 'expression') return stmt.body;
    if (stmt.form !== 'relation') return undefined;
    for (const [side, other] of [
      [stmt.left, stmt.right],
      [stmt.right, stmt.left],
    ]) {
      if (side.op === 'ref' && symbols.get(side.symbol).kind === 'axis') return other;
    }
    return undefined;
  };
  /**
   * `@index` (D63 S4) in a display expression of `ownerId`: the position,
   * from 0, of the element being drawn, in the order the drawing's
   * parameters run (the last fastest, D53 §4). A range's position is
   * `(k - start) / step`; a written-out collection's is one more value
   * stepped with its members (ticket 2539); a continuous parameter draws
   * one curve per position of the others, and does not count. Where a
   * condition keeps the members, the position is how many before this one
   * it keeps. One value has no index: an error.
   */
  const elementIndexOf = (ownerId: string, at: IdentifierNode, ctx: Context): Node<object> => {
    const done = elementIndices.get(ownerId);
    if (done) return done;
    const { num, plus, times, over, call, neg } = ix(at, ctx);
    const ref = (symbol: SymbolId) => make({ op: 'ref', symbol }, originOf(ctx, at), ctx.alloc);
    /** One parameter, or several stepped together: its position, count and values at a position. */
    interface Dimension {
      position: Node<object>;
      count: Node<object>;
      at: (d: Node<object>) => readonly (readonly [SymbolId, Node<object>])[];
    }
    const isLiteral = (n: Node<object>, v: number) => n.op === 'literal' && n.value === v;
    const range = (b: {
      symbol: SymbolId;
      start: Node<object>;
      end: Node<object>;
      step: Node<object>;
    }): Dimension => ({
      // Rounded: a step such as 0.1 is not exact.
      position:
        isLiteral(b.start, 0) && isLiteral(b.step, 1)
          ? ref(b.symbol)
          : call('floor', plus(over(plus(ref(b.symbol), neg(b.start)), b.step), num(0.5))),
      // `steppedCount`'s count, as arithmetic.
      count:
        isLiteral(b.start, 0) && isLiteral(b.step, 1) && b.end.op === 'literal'
          ? num(Math.max(0, Math.floor(Number(b.end.value) + 1e-9) + 1))
          : call(
              'max',
              num(0),
              plus(call('floor', plus(over(plus(b.end, neg(b.start)), b.step), num(1e-9))), num(1))
            ),
      at: d => [[b.symbol, plus(b.start, times(b.step, d))]],
    });
    const rows = (
      position: SymbolId,
      symbols: readonly SymbolId[],
      values: readonly (readonly Node<object>[])[]
    ): Dimension => ({
      position: ref(position),
      count: num(values.length),
      at: d =>
        symbols.map(
          (s, k) =>
            [
              s,
              pickNode(
                d,
                values.map(r => r[k]),
                at,
                ctx
              ),
            ] as const
        ),
    });

    const stmt = cells.get(ownerId);
    const dims: Dimension[] = [];
    let omit: Node<object> | undefined;
    if ((stmt?.form === 'points' || stmt?.form === 'drawing') && stmt.shape === 'set-builder') {
      omit = stmt.omit;
      const bindings: SetBinding<object>[] = [];
      stmt.bindings.forEach((b, k) => {
        bindings.push(b);
        if (b.continuous || b.paired) return;
        if (!b.values) {
          dims.push(range({ ...b, step: b.step! }));
          return;
        }
        const group = [b];
        while (stmt.bindings[k + group.length]?.paired) group.push(stmt.bindings[k + group.length]);
        const position = freshIndex('@index', ctx);
        bindings.push({
          symbol: position,
          start: b.start,
          end: b.end,
          step: b.step,
          values: b.values.map((_, j) => num(j)),
          paired: true,
        });
        dims.push(
          rows(
            position,
            group.map(g => g.symbol),
            b.values.map((_, j) => group.map(g => g.values![j]))
          )
        );
      });
      cells.set(ownerId, { ...stmt, bindings });
    } else if ((stmt?.form === 'expression' || stmt?.form === 'relation') && stmt.family) {
      omit = stmt.family.omit;
      const bindings = stmt.family.bindings.map((b): FamilyBinding<object> => {
        if (b.kind === 'stepped') {
          dims.push(range(b));
          return b;
        }
        const position = freshIndex('@index', ctx);
        dims.push(rows(position, b.symbols, b.rows));
        return {
          kind: 'listed',
          symbols: [...b.symbols, position],
          rows: b.rows.map((r, j) => [...r, num(j)]),
        };
      });
      cells.set(ownerId, { ...stmt, family: { ...stmt.family, bindings } });
    }
    if (dims.length === 0) {
      // Drawings of several kinds are drawn a kind at a time.
      if (stmt?.form === 'drawing' && stmt.shape === 'finite-set') {
        throw limitError('index-over-kinds', at.range);
      }
      throw new ElaborationError(
        '@index is the position of an element of a list or a set, and this cell draws one value',
        at.range,
        'resolve',
        'wrong-argument'
      );
    }
    let index = dims[0].position;
    for (const d of dims.slice(1)) index = plus(times(index, d.count), d.position);
    if (omit) {
      const left = omit;
      const counts = dims.map(d => d.count);
      // Written as a number where it is one, so a set too long to count
      // says so (`long-sum`).
      const known = counts.map(c => (c.op === 'literal' ? Number(c.value) : undefined));
      const last = known.every(c => c !== undefined)
        ? num(known.reduce((m, c) => m * c, 1) - 1)
        : plus(counts.length === 1 ? counts[0] : times(...counts), num(-1));
      const symbol = loopIndex('j', 'sum', ctx);
      const j = ref(symbol);
      const there = new Map(digits(j, counts, at, ctx).flatMap((d, k) => [...dims[k].at(d)]));
      const leftOut = replaceNodes(
        left,
        n => (n.op === 'ref' ? there.get(n.symbol) : undefined),
        ctx
      );
      const before = make(
        { op: 'compare', cmp: '<', left: j, right: index },
        originOf(ctx, at),
        ctx.alloc
      );
      index = make(
        {
          op: 'reduce',
          reducer: 'sum',
          symbol,
          domain: 'range',
          bounds: [num(0), last, num(1)],
          body: times(
            pickNode(before, [num(0), num(1)], at, ctx),
            pickNode(leftOut, [num(1), num(0)], at, ctx)
          ),
        },
        originOf(ctx, at),
        ctx.alloc
      );
    }
    elementIndices.set(ownerId, index);
    return index;
  };
  /** By cell, its `@index`, once one of its styles has read it. */
  const elementIndices = new Map<string, Node<object>>();

  /**
   * A written list or set drawn with `@index` read in its display (D63
   * S4): the same members, drawn over a hidden parameter `j in 0..n-1`
   * whose member `j` is picked, so each member's display reads its `j`.
   * Undefined when the members cannot be picked (points of different
   * lengths, drawings of different shapes): `@index` then says so.
   */
  const indexedWrittenSet = (
    stmt: ElaboratedStatement<object>,
    cellId: string,
    ctx: Context
  ): ElaboratedStatement<object> | undefined => {
    if ((stmt.form !== 'points' && stmt.form !== 'drawing') || stmt.shape !== 'finite-set') {
      return undefined;
    }
    const n = stmt.elements.length;
    if (n === 0) return undefined;
    const origin = originOf(ctx, cellsById.get(cellId)?.ast ?? undefined);
    const symbol = elementIndexParameterId(cellId);
    const j = make({ op: 'ref', symbol }, origin, ctx.alloc);
    const lit = (value: number) => make({ op: 'literal', value }, origin, ctx.alloc);
    const pickAll = (nodes: readonly Node<object>[]) =>
      make({ op: 'pick', terms: [j, ...nodes] }, origin, ctx.alloc);
    const binding = { symbol, start: lit(0), end: lit(n - 1), step: lit(1) };
    if (stmt.form === 'points') {
      const width = stmt.elements[0].length;
      if (!stmt.elements.every(e => e.length === width)) return undefined;
      const element = Array.from({ length: width }, (_, c) =>
        pickAll(stmt.elements.map(e => e[c]))
      );
      return { ...stmt, shape: 'set-builder', elements: [element], bindings: [binding] };
    }
    const call = pickDrawing(pickAll, stmt.elements, origin, ctx);
    if (!call) return undefined;
    return { ...stmt, shape: 'set-builder', elements: [call], bindings: [binding] };
  };

  /** The position of the member drawn, of a cell whose members are written out; it is drawn over it. */
  const writtenIndex = (ownerId: string, ctx: Context): Node<object> | undefined => {
    const stmt = cells.get(ownerId);
    if (!stmt) return undefined;
    const id = elementIndexParameterId(ownerId);
    const counted =
      (stmt.form === 'points' || stmt.form === 'drawing') &&
      stmt.shape === 'set-builder' &&
      stmt.bindings.some(b => b.symbol === id);
    if (!counted) {
      const indexed = indexedWrittenSet(stmt, ownerId, ctx);
      if (!indexed) return undefined;
      if (!symbolIds.has(id)) {
        fresh.set(id, { kind: 'bound', id, name: '@index', cellId: ownerId, continuous: false });
      }
      cells.set(ownerId, indexed);
    }
    return make({ op: 'ref', symbol: id }, originOf(ctx, undefined), ctx.alloc);
  };

  /** The levels under each node measured so far. */
  const depths = new Map<NodeId, number>();
  /** Where a cell's value is written. */
  const formRange = (cell: ResolvedCell): SourceRange | undefined => {
    const form = cell.form;
    return form && 'body' in form ? form.body.range : undefined;
  };
  const elaborateCell = (cellId: string): void => {
    const cell = cellsById.get(cellId);
    if (!cell || !cell.form || ordered.poisoned.has(cellId)) return;
    const reading = readsDrawn(cell);
    const drawnOwner = reading ? displayOwner(cellId)?.cellId : undefined;
    if (drawnOwner !== undefined && (failed.has(drawnOwner) || ordered.poisoned.has(drawnOwner))) {
      // The cell's own error says what is wrong; its display says nothing more.
      failed.add(cellId);
      return;
    }
    const bad = ordered.graph.dependsOn(cellId).find(d => failed.has(d));
    if (bad !== undefined) {
      failed.add(cellId);
      const s = cellsById.get(bad)?.defines;
      diagnostics.push(dependsOnError(s ? symbols.get(s).name : bad, cellId, 'resolve'));
      return;
    }
    // A display expression reads its set's names as the set does, a
    // range's stand-in included (D54 §3, ticket 1378).
    const ownerOf = displayOwner(cellId);
    const scope = ownerOf ? rangeScopes.get(ownerOf.cellId) : undefined;
    const pass = newPass();
    // Where `@index` is written in place (D63 S4).
    const subst = new Map<SymbolId, Node<object>>();
    const own: Context = scope
      ? {
          cell: { ...cell, bindings: new Map([...scope.cell.bindings, ...cell.bindings]) },
          subst,
          inlining: [],
          pass,
          alloc,
          locals: scope.locals,
        }
      : { cell, subst, inlining: [], pass, alloc };
    const drawnCell = ownerOf && !scope ? cellsById.get(ownerOf.cellId) : undefined;
    const drawnSet = drawnCell?.form?.kind === 'expression' ? bare(drawnCell.form.body) : undefined;
    let ctx = own;
    if (drawnCell && drawnSet && isSetBuilderNode(drawnSet) && drawnSet.clauses?.length) {
      // The names its clauses define (ticket 1402).
      const bindings = new Map([...drawnCell.bindings, ...cell.bindings]);
      try {
        ctx = withClauses(drawnSet.clauses, { ...own, cell: { ...cell, bindings } });
      } catch (e) {
        if (!(e instanceof ElaborationError)) throw e;
        // The set's own cell reports what is wrong with its clauses.
        failed.add(cellId);
        return;
      }
    }
    try {
      // D63 S4: `@index` is written in place, from the drawing's parameters.
      if (ownerOf) {
        const indexId = elementIndexId(ownerOf.cellId);
        const unread = writtenOut.get(ownerOf.cellId);
        for (const [node, symbol] of cell.bindings) {
          const drawnStmt = cells.get(ownerOf.cellId);
          const counted = drawnStmt?.form === 'drawing' && drawnStmt.shape === 'set-builder';
          if (unread && (unread.has(symbol) || (symbol === indexId && !counted))) {
            throw limitError('style-over-list', node.range, `\`${node.name}\``);
          }
          if (symbol !== indexId) continue;
          subst.set(indexId, elementIndexOf(ownerOf.cellId, node, ctx));
          break;
        }
        const members = memberScopes.get(ownerOf.cellId);
        if (members) ctx = withMembers(ctx, members);
      }
      const form = cell.form;
      switch (form.kind) {
        case 'definition': {
          const symbol = cell.defines as SymbolId;
          const v = closed(form.body, ctx);
          if (v.kind === 'tuple') {
            // Inlined where it is read (ticket 1341); its statement keeps
            // the symbol and the length for `describe` and hover.
            tupleDefs.set(symbol, { cell, body: form.body });
            cells.set(cellId, { form: 'tuple', symbol, type: tupleType(v) });
            break;
          }
          if (v.kind === 'collection') {
            // Read where it is used (ticket 1342), like a tuple.
            collectionDefs.set(symbol, { cell, body: form.body });
            cells.set(cellId, collectionStatement(v, form.body, ctx, symbol).stmt);
            break;
          }
          if (v.kind === 'drawing' || v.kind === 'string' || v.kind === 'color') {
            // A drawing, a string (ticket 1343) or a color (ticket 1311):
            // read where it is used.
            collectionDefs.set(symbol, { cell, body: form.body });
            cells.set(cellId, { form: 'collection', text: describeValue(v), symbol });
            break;
          }
          definitions.set(symbol, v.node);
          cells.set(cellId, { form: 'definition', symbol, body: v.node });
          break;
        }
        case 'destructure': {
          // D52 §3 (ticket 1341): as many names as the tuple has components.
          const v = closed(form.body, ctx);
          const { pattern } = form;
          const n = pattern.elements.length;
          const right = serialize(bare(form.body));
          const written = `${serialize(pattern)} := ${right}`;
          const miss = mismatch(pattern, v);
          if (miss && miss.path.length > 0) {
            throw levelError(pattern, miss, v, `\`${right}\``);
          }
          if (v.kind === 'collection' && v.ordered) {
            const body = bare(form.body);
            const reads = pattern.elements
              .slice(0, 3)
              .map((_, k) => `\`${isIdentifierNode(body) ? right : 'L'}[${k}]\``);
            const tuple =
              isArrayExpressionNode(body) && body.elements.length === n && n > 1
                ? `(${body.elements.map(e => serialize(e)).join(', ')})`
                : undefined;
            throw typeError(
              tuple
                ? `\`${serialize(pattern)}\` reads a tuple, and \`${right}\` is a list; write a tuple, \`${tuple}\``
                : `\`${serialize(pattern)}\` reads a tuple, and \`${right}\` is a list; read its members one by one, ${joinAnd(reads)}`,
              pattern,
              'names-mismatch',
              tuple && body.range
                ? [
                    {
                      title: `Write \`${tuple}\``,
                      edits: [{ range: [body.range[0], body.range[1]], text: tuple }],
                    },
                  ]
                : undefined
            );
          }
          if (v.kind !== 'tuple') {
            throw typeError(
              `\`${written}\`: \`${right}\` is ${describeValue(v)}, not a tuple`,
              form.body,
              'names-mismatch'
            );
          }
          if (miss) {
            throw typeError(
              `\`${written}\` names ${n} component${n === 1 ? '' : 's'} of a ${tupleType(v)}${v.shape ? `, which has ${componentCount(v)}` : ''}; ${writeNames(pattern, componentCount(v))}`,
              form.body,
              'names-mismatch'
            );
          }
          const names = cell.destructures ?? [];
          patternNames(pattern).forEach(({ path }, k) =>
            componentDefs.set(names[k], { cell, body: form.body, path })
          );
          cells.set(cellId, { form: 'tuple', names, type: tupleType(v) });
          break;
        }
        case 'function-definition': {
          // Checked once with placeholder arguments so an error in the body
          // is reported on the function's own cell, not on each caller.
          const symbol = cell.defines as SymbolId;
          const s = symbols.get(symbol);
          // One counter for every function: the type phase keeps the
          // branches a decided condition dropped (`checked`) by node id,
          // so two functions' checks must not share ids.
          const dryAlloc = () => --dryCounter as NodeId;
          const placeholder = make({ op: 'literal', value: 0 }, { cellId }, dryAlloc);
          placeholders.add(placeholder);
          const subst = new Map<SymbolId, Node<object>>();
          if (s.kind === 'function-definition') for (const p of s.params) subst.set(p, placeholder);
          const fnCtx: Context = {
            cell,
            subst,
            inlining: [symbol],
            pass,
            alloc: dryAlloc,
            dry: true,
          };
          closed(form.body, fnCtx);
          cells.set(cellId, { form: 'function-definition', symbol });
          break;
        }
        case 'relation': {
          // Lifting closes around the whole relation (D53 §7, ticket
          // 1346): `y = a*x + c` is `{ y = p*x + q : p in a, q in c }`.
          const both = (c: Context): Value => ({
            kind: 'tuple',
            numbers: [elab(form.left, c), elab(form.right, c)],
          });
          const v = closed(form.left, ctx, both, true);
          if (v.kind === 'tuple') {
            cells.set(cellId, { form: 'relation', left: v.numbers[0], right: v.numbers[1] });
            break;
          }
          const c = v as FiniteCollection;
          const g = c.family?.() ?? nestedFamily(c, form.left, ctx);
          const sides = g?.element.kind === 'tuple' ? g.element.numbers : undefined;
          if (!g || !sides || !sides.some(n => readsAxes(n))) {
            // Each side one number per member: a collection of booleans,
            // which has no drawing (D54 §1).
            cells.set(cellId, {
              form: 'collection',
              text: `${c.ordered ? 'a list' : 'a set'} of booleans, ${c.lifted ? `one per ${c.lifted}` : 'one per member'}`,
            });
            break;
          }
          const [left, right] = sides;
          cells.set(cellId, { form: 'relation', left, right, family: familyOf(c, g, form.left) });
          // Its display reads the member it is drawn for (ticket 1346).
          if (!displayOwner(cellId)) liftedCells.set(cellId, { members: g.members });
          break;
        }
        case 'expression': {
          const owner = displayOwner(cellId);
          if (owner && reading && !definitions.has(drawnValueId(owner.cellId))) {
            // Rule 3: the owner draws no value.
            throw new ElaborationError(
              noValueMessage(drawnPhrase(cells.get(owner.cellId)), screenNames(owner.cellId)),
              reading.range,
              'resolve',
              'wrong-argument'
            );
          }
          if (owner && cellsById.has(owner.cellId)) {
            // Its fitted calls (D40 C11, ticket 1982), committed to the
            // drawing once the statement is built.
            const { stmt, fits: registered } = displayStatement(form.body, ctx, owner.cellId);
            const calls = fits.commit(registered);
            cells.set(
              cellId,
              calls.length > 0 && (stmt.form === 'color' || stmt.form === 'expression')
                ? { ...stmt, fits: calls }
                : stmt
            );
          } else {
            const { stmt, lifted } = points(bare(form.body), ctx);
            cells.set(cellId, stmt);
            if (!owner && lifted) liftedCells.set(cellId, lifted);
          }
          break;
        }
        case 'shader':
          // `resolve` bound every reference to a value symbol, or poisoned the cell.
          cells.set(cellId, {
            form: 'shader',
            source: cell.source,
            names: form.references.map(r => r.name),
            // A point, `u.pointer` (ticket 1391), is a `vec2f`, as a complex number is.
            refs: form.references.map(r => {
              const v = value(r, ctx);
              if (v.kind === 'collection') {
                throw limitError(
                  'shader-collection',
                  r.range,
                  `\`${r.name}\` is ${describeValue(v)}`
                );
              }
              if (!isPair(v)) return asScalar(v, r, ctx);
              // Its coordinates are checked real, as a point argument's are.
              v.numbers.forEach((item, k) =>
                coordinates.set(item.id, { text: `u.${r.name}[${k}]` })
              );
              return asComplex(v.numbers, r, ctx);
            }),
          });
          break;
      }
      // D63 S4: a written list whose display reads `@index` is drawn
      // over a hidden parameter that counts its members.
      const written = cells.get(cellId);
      if (written && !displayOwner(cellId) && symbolIds.has(elementIndexId(cellId))) {
        const indexed = indexedWrittenSet(written, cellId, ctx);
        if (indexed) cells.set(cellId, indexed);
      }
      // D40 C5: what `value` reads in this cell's display expressions.
      const stmt = cells.get(cellId);
      const body = !displayOwner(cellId) && stmt ? drawnBody(stmt) : undefined;
      if (body && symbolIds.has(drawnValueId(cellId))) definitions.set(drawnValueId(cellId), body);
      const built = cells.get(cellId);
      if (built && statementRoots(built).some(n => depthOf(n, depths) > maxNesting)) {
        cells.delete(cellId);
        if (cell.defines) definitions.delete(cell.defines);
        definitions.delete(drawnValueId(cellId));
        throw new TooDeep(maxNesting);
      }
    } catch (error) {
      // The call stack overflowing here is the same problem, met early.
      const e =
        error instanceof TooDeep
          ? tooDeep(formRange(cell), error.levels)
          : isOverflow(error)
            ? tooDeep(formRange(cell))
            : error;
      if (!(e instanceof ElaborationError)) throw e;
      failed.add(cellId);
      diagnostics.push({
        severity: 'error',
        phase: e.phase,
        message: e.message,
        cellId,
        ...(e.range ? { range: [e.range[0], e.range[1]] as SourceRange } : {}),
        ...e.problem,
        ...(e.fixes ? { fixes: e.fixes } : {}),
      });
    }
    if (pass.dropped.length > 0) checked.set(cellId, pass.dropped);
  };
  /** A value as its shape (ticket 1388), or undefined for one with no text: a drawing, a color, a curve. */
  const shapeOf = (v: Value, cellId: string, most = SHAPE_MEMBERS): ValueShape | undefined => {
    const number = (n: Node<object>): SymbolId => {
      const id = symbolId(`${cellId}/value/${fresh.size}`);
      fresh.set(id, {
        kind: 'definition',
        id,
        name: id,
        origin: { cellId },
      });
      definitions.set(id, n);
      return id;
    };
    const all = (kind: 'tuple' | 'list' | 'set', items: readonly Value[]) => {
      const shown: ValueShape[] = [];
      const whole = cellId === request?.computed;
      for (const item of items.length > most && !whole ? items.slice(0, most) : items) {
        const s = shapeOf(item, cellId, INNER_MEMBERS);
        if (!s) return undefined;
        shown.push(s);
      }
      return { kind, count: items.length, items: shown };
    };
    switch (v.kind) {
      case 'scalar':
        return { kind: 'number', symbol: number(v.node) };
      case 'tuple':
        return all('tuple', componentsOf(v));
      case 'string':
        return {
          kind: 'string',
          parts: v.parts,
          holes: v.holes.map(h => number(holeNode(h))),
          ...holeTexts(v.holes),
        };
      case 'collection': {
        const items = cellId === request?.computed ? membersOf(v) : v.items;
        return items && !v.curve && !v.mismatch
          ? all(v.ordered ? 'list' : 'set', items)
          : undefined;
      }
      default:
        return undefined;
    }
  };

  /** How many members a collection has, when that is known without running. */
  const countOf = (v: FiniteCollection): number | undefined => {
    const n = constant(v.count) ?? interpreter?.raw(v.count, definitions);
    return typeof n === 'number' ? n : undefined;
  };
  /** A collection's members, one by one where it has only their formula. */
  const membersOf = (v: Collection): readonly Value[] | undefined => {
    if (v.items || !v.at || v.filtered || v.curve) return v.items;
    const n = countOf(v);
    if (n === undefined || !(n <= COMPUTED_MEMBERS_MAX)) return undefined;
    const at = (k: number) => make({ op: 'literal', value: k }, v.count.origin, alloc);
    return Array.from({ length: n }, (_, k) => v.at!(at(k)));
  };
  const hasString = (s: ValueShape): boolean =>
    s.kind === 'string' || (s.kind !== 'number' && s.items.some(hasString));

  /** Why `compile` and `evaluate` have no numbers for a value (ticket 2826). */
  const noNumbers = (v: Value, written: string, range?: SourceRange): ElaborationError => {
    const limit = (what: string) => limitError('compile-value', range, what);
    switch (v.kind) {
      case 'drawing':
        return limit(
          isDrawingKind(v.call.kind) ? drawingUsed(v.call.kind) : `\`${written}\` is a drawing`
        );
      case 'collection': {
        if (v.curve) return limit(`\`${written}\` runs over an interval`);
        if (v.filtered) {
          return limit(`how many members \`${written}\` has is known when it runs`);
        }
        const inner = v.items?.find(item => item.kind !== 'scalar');
        if (inner?.kind === 'string') return limit(`\`${written}\` is ${describeValue(v)}`);
        if (inner) return noNumbers(inner, written, range);
        const n = countOf(v);
        return limit(
          n === undefined
            ? `the length of \`${written}\` is known when it runs`
            : `\`${written}\` has ${n} members`
        );
      }
      default:
        return limit(`\`${written}\` is ${describeValue(v)}`);
    }
  };

  // A display expression is elaborated after its cell: where the cell's
  // value is lifted, it reads the same member (D53 §7, ticket 1345).
  const deferred: string[] = [];
  for (const cellId of ordered.order) {
    const owner = displayOwner(cellId);
    if (owner && cellsById.has(owner.cellId) && !cells.has(owner.cellId)) {
      if (!failed.has(owner.cellId) && !ordered.poisoned.has(owner.cellId)) {
        deferred.push(cellId);
        continue;
      }
    }
    elaborateCell(cellId);
  }
  for (const cellId of deferred) elaborateCell(cellId);
  if (deferred.length > 0) {
    const inOrder = ordered.order
      .filter(id => cells.has(id))
      .map(id => [id, cells.get(id)!] as const);
    cells.clear();
    for (const [id, stmt] of inOrder) cells.set(id, stmt);
  }

  if (request) {
    const { shapes, computed } = request;
    for (const cellId of ordered.order) {
      if (computed !== undefined && cellId !== computed) continue;
      const cell = cellsById.get(cellId);
      const form = cell?.form;
      if (!cell || !form || !cells.has(cellId) || displayOwner(cellId)) continue;
      if (form.kind !== 'definition' && form.kind !== 'destructure' && form.kind !== 'expression') {
        continue;
      }
      // A cell that defines one number has it in its definition already;
      // a copy would be computed again (ticket 2756).
      const stmt = cells.get(cellId);
      if (stmt?.form === 'definition') {
        shapes.set(cellId, { kind: 'number', symbol: stmt.symbol });
        continue;
      }
      try {
        // What this pass drops was typed when the cell was elaborated.
        const ctx: Context = { cell, subst: new Map(), inlining: [], pass: newPass(), alloc };
        const value = closed(bare(form.body), ctx);
        const shape = shapeOf(value, cellId);
        if (shape && !(cellId === computed && hasString(shape))) shapes.set(cellId, shape);
        else if (cellId === computed) {
          throw noNumbers(value, serialize(form.body), formRange(cell));
        }
      } catch (e) {
        if (cellId === computed && e instanceof ElaborationError) {
          diagnostics.push({
            severity: 'error',
            phase: e.phase,
            message: e.message,
            cellId,
            ...(e.range ? { range: [e.range[0], e.range[1]] as SourceRange } : {}),
            ...e.problem,
          });
          continue;
        }
        // A value the drawing is not built from may have none of its own.
        notApplicable(e);
      }
    }
  }

  // A comprehension's conditions are where its members are left out
  // (ticket 1344). With a `display.omit` of its own as well, a member is
  // left out where either says so, and that display cell carries both.
  for (const [id, stmt] of cells) {
    const owner = displayOwner(id);
    if (owner === null || owner.property !== 'omit' || stmt.form !== 'expression') continue;
    const drawn = cells.get(owner.cellId);
    if ((drawn?.form === 'relation' || drawn?.form === 'expression') && drawn.family?.omit) {
      // A family's (ticket 1346), the same way.
      const { omit: left, ...family } = drawn.family;
      const body = make({ op: 'or', terms: [left, stmt.body] }, stmt.body.origin, alloc);
      cells.set(id, { ...stmt, body });
      cells.set(owner.cellId, { ...drawn, family });
      continue;
    }
    if ((drawn?.form !== 'points' && drawn?.form !== 'drawing') || !drawn.omit) continue;
    const body = make({ op: 'or', terms: [drawn.omit, stmt.body] }, stmt.body.origin, alloc);
    cells.set(id, { ...stmt, body });
    const { omit: _omit, ...rest } = drawn;
    cells.set(owner.cellId, rest as ElaboratedStatement<object>);
  }

  return {
    value: {
      symbols:
        fresh.size === 0
          ? ordered.symbols
          : createSymbolTable([...ordered.symbols.all(), ...fresh.values()]),
      graph: ordered.graph,
      order: ordered.order,
      cells,
      definitions,
      node: indexNodes(definitions, cells),
      coordinates,
      ...(checked.size > 0 ? { checked } : {}),
      ...(ordered.texts ? { texts } : {}),
    },
    diagnostics,
  };
}
