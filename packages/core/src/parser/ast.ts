/* ============================================================================
 * AST - Abstract Syntax Tree node definitions
 * ============================================================================ */

import type { NumericType, Constraint } from '@versiera/mathlib';
import type { Value } from '../values/main.js';
import type { Hash } from './hash.js';
import type { SourceRange } from './error.js';
import { computeHash } from './hash.js';
import { AST_NODE_TYPES } from './types.js';

/* ============================================================================
 * Base AST Node Class
 * ============================================================================
 *
 * Base class for all AST nodes.
 * Structural properties (type, name, terms, etc.) define the node's identity.
 * Metadata properties (hash, numericType, constraint) are computed during analysis.
 */

/**
 * Abstract base class for all AST nodes.
 *
 * Each node has:
 * - Structural properties: Define the node's identity (type, name, children, etc.)
 * - Metadata properties: Computed during analysis passes (hash, type, constraints)
 *
 * The hash is computed eagerly during construction and stored immutably.
 * Type and constraint metadata are computed during CAS simplification.
 */
abstract class ASTNodeBase {
  abstract readonly type: AST_NODE_TYPES;

  /**
   * Structural hash of this node (computed eagerly during construction, immutable).
   * Two nodes with the same hash are structurally equivalent.
   * Stored as non-enumerable property to exclude from JSON serialization.
   */
  readonly hash!: Hash;

  /**
   * Inferred numeric type (real, imaginary, complex, unknown).
   * Computed via type inference during simplification.
   */
  numericType?: NumericType;

  /**
   * Inferred value constraints (bounds on real and imaginary components).
   * Computed via constraint inference during simplification.
   */
  constraint?: Constraint;

  /**
   * Half-open source range `[start, end)` this node was parsed from.
   *
   * Set once by the parser via `setRange` and never changed. Like `hash` it
   * is non-enumerable, so it does not take part in JSON serialization,
   * structural comparison (`deepEqual`), or hashing: two `x + 1` nodes at
   * different offsets are the same node structurally. Nodes synthesized
   * outside the parser (CAS, compiler) have no range. Spreading a node
   * (`{...node}`) drops it, as it drops `hash`.
   *
   * `declare` so no own field is emitted (which would be enumerable).
   */
  declare readonly range?: SourceRange;

  constructor() {
    // Compute hash eagerly - will be set by subclass constructor after all properties are initialized
    // Make hash non-enumerable so it doesn't appear in JSON.stringify or Object.entries
    Object.defineProperty(this, 'hash', {
      enumerable: false,
      writable: true, // Initially writable so constructor can set it, but treated as readonly
      configurable: false,
    });
  }

  /**
   * Called by subclass constructors to compute and store the hash
   * Must be called after all structural properties are initialized
   */
  protected _computeHash(): void {
    (this as { hash: Hash }).hash = computeHash(this as unknown as AST);
  }
}

/* ============================================================================
 * AST Node Classes
 * ============================================================================ */

/* Identifier Node */
export class IdentifierNode extends ASTNodeBase {
  readonly type = 'Identifier' as const;
  readonly name: string;

  constructor(name: string) {
    super();
    this.name = name;
    this._computeHash();
  }
}

/* Value Node - unified literal value representation
 * Represents any literal value using runtime value classes
 *
 * This node type enables the extensible runtime type system.
 * The value field contains an instance of a value class (RealValue,
 * ComplexValue, StringValue, etc.), allowing runtime type discrimination
 * and user-defined value types.
 */
export class ValueNode<T extends Value = Value> extends ASTNodeBase {
  readonly type = 'Value' as const;
  readonly value: T;

  constructor(value: T) {
    super();
    this.value = value;
    this._computeHash();
  }
}

/* Sum Node - represents addition of multiple terms */
export class SumNode extends ASTNodeBase {
  readonly type = 'Sum' as const;
  readonly terms: AST[];

  constructor(terms: AST[]) {
    super();
    this.terms = terms;
    this._computeHash();
  }
}

/* Product Node - represents multiplication of multiple factors */
export class ProductNode extends ASTNodeBase {
  readonly type = 'Product' as const;
  readonly factors: AST[];

  constructor(factors: AST[]) {
    super();
    this.factors = factors;
    this._computeHash();
  }
}

/* Power Node - represents exponentiation (right-associative)
 * Power([a, b, c]) represents a^(b^c), evaluated right-to-left
 */
export class PowerNode extends ASTNodeBase {
  readonly type = 'Power' as const;
  readonly terms: AST[];

  constructor(terms: AST[]) {
    super();
    this.terms = terms;
    this._computeHash();
  }
}

/* Call Expression Node */
export class CallExpressionNode extends ASTNodeBase {
  readonly type = 'CallExpression' as const;
  readonly callee: IdentifierNode;
  readonly args: AST[];
  /**
   * Metadata, like `numericType`: the argument types of the signature the
   * analysis chose (`Typed.impl`, ticket 0211). Codegen dispatches to that
   * signature instead of matching the arguments' own types, so a real
   * argument can take a complex signature (`sqrt(x)` computed over ℂ).
   * Not part of the hash.
   */
  declare dispatch?: readonly NumericType[];

  constructor(callee: IdentifierNode, args: AST[]) {
    super();
    this.callee = callee;
    this.args = args;
    this._computeHash();
  }
}

/* Expression Statement Node */
export class ExpressionStatementNode extends ASTNodeBase {
  readonly type = 'ExpressionStatement' as const;
  readonly expression: AST;

  constructor(expression: AST) {
    super();
    this.expression = expression;
    this._computeHash();
  }
}

/* Assignment Expression Node */
export class AssignmentExpressionNode extends ASTNodeBase {
  readonly type = 'AssignmentExpression' as const;
  readonly left: IdentifierNode;
  readonly right: AST;
  readonly operator: '=' | ':=';

  constructor(left: IdentifierNode, right: AST, operator: '=' | ':=') {
    super();
    this.left = left;
    this.right = right;
    this.operator = operator;
    this._computeHash();
  }
}

/* Array Expression Node */
export class ArrayExpressionNode extends ASTNodeBase {
  readonly type = 'ArrayExpression' as const;
  readonly elements: AST[];

  constructor(elements: AST[]) {
    super();
    this.elements = elements;
    this._computeHash();
  }
}

/* Logical NOT Node */
export class LogicalNotNode extends ASTNodeBase {
  readonly type = 'LogicalNot' as const;
  readonly arg: AST;

  constructor(arg: AST) {
    super();
    this.arg = arg;
    this._computeHash();
  }
}

/* Comparison Node - represents comparison operators */
export class ComparisonNode extends ASTNodeBase {
  readonly type = 'Comparison' as const;
  readonly operator: '=' | '>' | '<' | '>=' | '<=' | '==' | '!=';
  readonly left: AST;
  readonly right: AST;

  constructor(operator: '=' | '>' | '<' | '>=' | '<=' | '==' | '!=', left: AST, right: AST) {
    super();
    this.operator = operator;
    this.left = left;
    this.right = right;
    this._computeHash();
  }
}

/* Logical AND Node */
export class LogicalAndNode extends ASTNodeBase {
  readonly type = 'LogicalAnd' as const;
  readonly terms: AST[];
  /**
   * Written as a chained comparison, `a < b <= c` (D53 §3, ticket 1338):
   * the terms are comparisons, each one's right operand the next one's
   * left (one shared node). Only the parser sets it; a chain whose
   * middle is a bare name binds that name in a set-builder clause.
   */
  declare readonly chain?: true;

  constructor(terms: AST[], chain = false) {
    super();
    this.terms = terms;
    if (chain) this.chain = true;
    this._computeHash();
  }
}

/* Logical OR Node */
export class LogicalOrNode extends ASTNodeBase {
  readonly type = 'LogicalOr' as const;
  readonly terms: AST[];

  constructor(terms: AST[]) {
    super();
    this.terms = terms;
    this._computeHash();
  }
}

/* Range Node - represents an inclusive numeric range, e.g. `1..10` or `1..10..2` */
export class RangeNode extends ASTNodeBase {
  readonly type = 'Range' as const;
  readonly start: AST;
  readonly end: AST;
  // `declare` and a conditional assignment, so a range without a step has
  // no `step` key at all and matches its JSON fixture (ticket 0295).
  declare readonly step?: AST;

  constructor(start: AST, end: AST, step?: AST) {
    super();
    this.start = start;
    this.end = end;
    if (step !== undefined) (this as { step?: AST }).step = step;
    this._computeHash();
  }
}

/**
 * A function definition as written when a parameter is a pattern (D52 §3,
 * ticket 2477): `F((c, n)) := c^2 + n` is `params` `[(c, n)]`, a
 * `TupleNode` of names (nested for a nested pattern), and its `body`
 * reads `c` and `n`.
 */
export interface WrittenDefinition {
  readonly params: readonly AST[];
  readonly body: AST;
}

/* Function Definition Node - represents f(x, y) := expr. A parameter
 * written as a pattern, `F((c, n)) := body`, is one name in `params`,
 * and `body` reads each pattern name as its component (`c` as `s[0]`);
 * `written` keeps the definition as written, for printing. */
export class FunctionDefinitionNode extends ASTNodeBase {
  readonly type = 'FunctionDefinition' as const;
  readonly name: IdentifierNode;
  readonly params: IdentifierNode[];
  readonly body: AST;
  declare readonly written?: WrittenDefinition;

  constructor(
    name: IdentifierNode,
    params: IdentifierNode[],
    body: AST,
    written?: WrittenDefinition
  ) {
    super();
    this.name = name;
    this.params = params;
    this.body = body;
    if (written) (this as { written?: WrittenDefinition }).written = written;
    this._computeHash();
  }
}

/* Tuple Node - `(e1, e2, …)` (D52 §3): an ordered list of numbers and tuples that
 * does not lift. A value like any other: named, passed, returned, added
 * componentwise and indexed (ticket 1341). */
export class TupleNode extends ASTNodeBase {
  readonly type = 'Tuple' as const;
  readonly elements: AST[];

  constructor(elements: AST[]) {
    super();
    this.elements = elements;
    this._computeHash();
  }
}

/* Index Node - `p[k]`, a component of a tuple counting from 0 (D52 §3,
 * D53 §5, ticket 1341). */
export class IndexNode extends ASTNodeBase {
  readonly type = 'Index' as const;
  readonly object: AST;
  readonly index: AST;

  constructor(object: AST, index: AST) {
    super();
    this.object = object;
    this.index = index;
    this._computeHash();
  }
}

/* Destructure Node - `(u, v) := p` defines one name per component of
 * a tuple (D52 §3, ticket 1341). `pattern` is a tuple of names and of
 * patterns (ticket 1911): `patternNames` lists its names, `serialize`
 * prints it. */
export class DestructureNode extends ASTNodeBase {
  readonly type = 'Destructure' as const;
  readonly pattern: TupleNode;
  readonly right: AST;

  constructor(pattern: TupleNode, right: AST) {
    super();
    this.pattern = pattern;
    this.right = right;
    this._computeHash();
  }
}

/* Template Node - a string literal with `${expr}` placeholders (D34 §4,
 * ticket 0469): `'a = ${a}'` is parts `['a = ', '']` and holes `[a]`.
 * `parts` has one more entry than `holes`, the literal text around them
 * (escapes read). A string with no placeholder stays a `ValueNode`. */
export class TemplateNode extends ASTNodeBase {
  readonly type = 'Template' as const;
  readonly parts: readonly string[];
  readonly holes: readonly AST[];

  constructor(parts: readonly string[], holes: readonly AST[]) {
    super();
    if (parts.length !== holes.length + 1) {
      throw new Error('TemplateNode: parts must have one more entry than holes');
    }
    this.parts = parts;
    this.holes = holes;
    this._computeHash();
  }
}

/**
 * How an interval clause `lo < t <= hi` was written (D53 §3, ticket
 * 1338): which ends `<` leaves out.
 */
export interface IntervalEnds {
  readonly openStart: boolean;
  readonly openEnd: boolean;
  /** Written from its upper end, `hi >= t >= lo` (D68 L5): it prints so, and is the same interval. */
  readonly descending?: true;
}

/* Binding Node - `name in a..b` (or `name ∈ a..b`), one binding clause of
 * a comprehension or of a `sum` (D53 §3, §6). An interval clause
 * `lo <= name <= hi` (D53 §3, ticket 1338) is a binding too: its domain
 * is the range `lo..hi` with no step, and `interval` says which ends are
 * open. `hi >= name >= lo` is the same binding (D68 L5). */
export class BindingNode extends ASTNodeBase {
  readonly type = 'Binding' as const;
  readonly variable: IdentifierNode;
  /**
   * What the name ranges over: a `RangeNode` for `k in a..b[..h]` and for
   * an interval clause; any finite collection otherwise, `k in L`
   * (D53 §3, ticket 1342).
   */
  readonly domain: AST;
  declare readonly interval?: IntervalEnds;

  constructor(variable: IdentifierNode, domain: AST, interval?: IntervalEnds) {
    super();
    this.variable = variable;
    this.domain = domain;
    if (interval) this.interval = interval;
    this._computeHash();
  }
}

/**
 * A binding is continuous only when it is an interval clause `lo <= t <= hi`
 * (D53 §3). `t in a..b` is a list stepped by 1 (D53 §2, ticket 1340).
 */
export function isContinuousBinding(b: BindingNode): boolean {
  return b.interval !== undefined;
}

/* SetBuilder Node - `{ element : t in a..b, … }`, a comprehension (D53 §3).
 * Bindings keep their written order, which is the product's order (last
 * varies fastest, D53 §4). */
export class SetBuilderNode extends ASTNodeBase {
  readonly type = 'SetBuilder' as const;
  readonly element: AST;
  readonly bindings: BindingNode[];
  /** `[ e : … ]`, a list comprehension (D53 §3, ticket 1342); absent for `{ e : … }`. */
  declare readonly ordered?: true;
  /**
   * The clauses that do not bind (D53 §3, ticket 1344), in the order
   * written: definitions (`a := …`, an `AssignmentExpression`; `(u, v) :=
   * …`, a `Destructure`) and conditions (any other expression). Absent
   * when there are none.
   */
  declare readonly clauses?: readonly AST[];
  /**
   * The list or set literal this comprehension reads, when a range written
   * in it was spread (D53 §2, ticket 2732), or the comprehension with its
   * clauses joined by `&&` (D68 L5): it prints as written. Not
   * enumerable, so it is not part of the node's structure or hash.
   */
  declare readonly written?: AST;

  constructor(element: AST, bindings: BindingNode[], ordered?: boolean, clauses?: readonly AST[]) {
    super();
    this.element = element;
    this.bindings = bindings;
    if (ordered) (this as { ordered?: true }).ordered = true;
    if (clauses && clauses.length > 0) (this as { clauses?: readonly AST[] }).clauses = clauses;
    this._computeHash();
  }
}

/** A name of a pattern, and the indexes that read it: `b` of `((a, b), n)` is at `[0, 1]`. */
export interface PatternName {
  readonly name: IdentifierNode;
  readonly path: readonly number[];
}

/** The names of a pattern (D52 §3), a name or a tuple of patterns, in the order written. */
export function patternNames(pattern: AST, path: readonly number[] = []): PatternName[] {
  return pattern.type === 'Tuple'
    ? pattern.elements.flatMap((e, k) => patternNames(e, [...path, k]))
    : [{ name: pattern as IdentifierNode, path }];
}

/**
 * A pattern before `in` (D53 §3, ticket 1910): `(u, v) in P` is parsed as
 * what it means, `e in P, (u, v) := e`, where `e` is the pattern's own
 * text, a name no program can write. So every phase sees the long form,
 * and the two printers leave its definition out.
 */
export function isPatternClause(
  clause: AST
): clause is DestructureNode & { right: IdentifierNode } {
  return (
    clause.type === 'Destructure' &&
    clause.right.type === 'Identifier' &&
    clause.right.name.startsWith('(')
  );
}

/** A comprehension clause that defines a local name (D53 §3, ticket 1344). */
export function isDefinitionClause(
  clause: AST
): clause is AssignmentExpressionNode | DestructureNode {
  return (
    (clause.type === 'AssignmentExpression' && clause.operator === ':=') ||
    clause.type === 'Destructure'
  );
}

/* Reduce Node - `sum(body, k in a..b)` or `prod(body, k in a..b)` (D53 §6,
 * ticket 1010): the body summed or multiplied over the members of the
 * binding's domain. The binding is a `Binding`, so its right side may be a
 * range, a named collection or a literal one without a new node; further
 * clauses are `clauses`. */
export type ReduceOperator = 'sum' | 'prod';

export class ReduceNode extends ASTNodeBase {
  readonly type = 'Reduce' as const;
  readonly operator: ReduceOperator;
  readonly body: AST;
  readonly binding: BindingNode;
  /**
   * The clauses after the first binding (D53 §6, ticket 1344): more
   * bindings, definitions and conditions, as in a comprehension. Absent
   * when there are none.
   */
  declare readonly clauses?: readonly AST[];

  constructor(operator: ReduceOperator, body: AST, binding: BindingNode, clauses?: readonly AST[]) {
    super();
    this.operator = operator;
    this.body = body;
    this.binding = binding;
    if (clauses && clauses.length > 0) (this as { clauses?: readonly AST[] }).clauses = clauses;
    this._computeHash();
  }
}

/* FiniteSet Node - `{ e1, e2, … }` or `{ e, }` (D53 §1), in written order. */
export class FiniteSetNode extends ASTNodeBase {
  readonly type = 'FiniteSet' as const;
  readonly elements: AST[];

  constructor(elements: AST[]) {
    super();
    this.elements = elements;
    this._computeHash();
  }
}

/**
 * Attach a source range to a freshly constructed node. Ranges are
 * positional metadata, not structure (see `ASTNodeBase.range`), so this
 * defines a non-enumerable, read-only property and leaves the hash alone.
 * A node's range is set at most once; a second call throws.
 */
export function setRange<T extends AST>(node: T, range: SourceRange): T {
  Object.defineProperty(node, 'range', {
    value: range,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return node;
}

export type AST =
  | SumNode
  | ProductNode
  | PowerNode
  | LogicalNotNode
  | LogicalAndNode
  | LogicalOrNode
  | ComparisonNode
  | RangeNode
  | ArrayExpressionNode
  | IdentifierNode
  | ValueNode // Unified value node for all literal types
  | CallExpressionNode
  | ExpressionStatementNode
  | AssignmentExpressionNode
  | FunctionDefinitionNode
  | TupleNode
  | IndexNode
  | DestructureNode
  | SetBuilderNode
  | BindingNode
  | FiniteSetNode
  | ReduceNode
  | TemplateNode;

/* ============================================================================
 * Helper functions for creating AST nodes
 * ============================================================================ */

import {
  RealValue,
  ComplexValue,
  StringValue,
  BooleanValue,
  isRealValue,
  isComplexValue,
} from '../values/main.js';

/**
 * Create a ValueNode containing a real number
 */
export function createRealNode(value: number): ValueNode<RealValue> {
  return new ValueNode(new RealValue(value));
}

/**
 * Create a ValueNode containing a complex number
 */
export function createComplexNode(re: number, im: number): ValueNode<ComplexValue> {
  return new ValueNode(new ComplexValue(re, im));
}

/**
 * Create a ValueNode containing a string
 */
export function createStringNode(value: string): ValueNode<StringValue> {
  return new ValueNode(new StringValue(value));
}

/**
 * Create a ValueNode containing a boolean
 */
export function createBooleanNode(value: boolean): ValueNode<BooleanValue> {
  return new ValueNode(new BooleanValue(value));
}

/**
 * Create a ValueNode from real and imaginary components
 * - If imaginary is 0, creates RealValue
 * - If real is 0 and imaginary is not, creates ComplexValue with just imaginary part
 * - Otherwise creates ComplexValue
 */
export function createNumericNode(real: number, imag: number = 0): ValueNode {
  if (imag === 0) {
    return createRealNode(real);
  }
  return createComplexNode(real, imag);
}

/**
 * Extract real component from a ValueNode
 * Returns 0 if not a numeric value
 */
export function getRealComponent(node: AST): number {
  if (!isValueNode(node)) return 0;

  if (isRealValue(node.value)) {
    return node.value.value;
  }

  if (isComplexValue(node.value)) {
    return node.value.re;
  }

  return 0;
}

/**
 * Extract imaginary component from a ValueNode
 * Returns 0 if not a complex value
 */
export function getImagComponent(node: AST): number {
  if (!isValueNode(node)) return 0;

  if (isComplexValue(node.value)) {
    return node.value.im;
  }

  return 0;
}

/**
 * Check if a ValueNode represents a numeric value (Real or Complex)
 */
export function isNumericValue(node: AST): boolean {
  return isValueNode(node) && (isRealValue(node.value) || isComplexValue(node.value));
}

/* ============================================================================
 * Type guard functions
 * ============================================================================
 * These guards work with both class instances and plain objects (from JSON)
 */

export function isIdentifierNode(node: AST | any): node is IdentifierNode {
  return node instanceof IdentifierNode || (node && node.type === 'Identifier');
}

export function isValueNode(node: AST | any): node is ValueNode {
  return node instanceof ValueNode || (node && node.type === 'Value');
}

export function isSumNode(node: AST | any): node is SumNode {
  return node instanceof SumNode || (node && node.type === 'Sum');
}

export function isProductNode(node: AST | any): node is ProductNode {
  return node instanceof ProductNode || (node && node.type === 'Product');
}

export function isPowerNode(node: AST | any): node is PowerNode {
  return node instanceof PowerNode || (node && node.type === 'Power');
}

export function isLogicalNotNode(node: AST | any): node is LogicalNotNode {
  return node instanceof LogicalNotNode || (node && node.type === 'LogicalNot');
}

export function isLogicalAndNode(node: AST | any): node is LogicalAndNode {
  return node instanceof LogicalAndNode || (node && node.type === 'LogicalAnd');
}

export function isLogicalOrNode(node: AST | any): node is LogicalOrNode {
  return node instanceof LogicalOrNode || (node && node.type === 'LogicalOr');
}

export function isComparisonNode(node: AST | any): node is ComparisonNode {
  return node instanceof ComparisonNode || (node && node.type === 'Comparison');
}

export function isCallExpressionNode(node: AST | any): node is CallExpressionNode {
  return node instanceof CallExpressionNode || (node && node.type === 'CallExpression');
}

export function isArrayExpressionNode(node: AST | any): node is ArrayExpressionNode {
  return node instanceof ArrayExpressionNode || (node && node.type === 'ArrayExpression');
}

export function isExpressionStatementNode(node: AST | any): node is ExpressionStatementNode {
  return node instanceof ExpressionStatementNode || (node && node.type === 'ExpressionStatement');
}

export function isAssignmentExpressionNode(node: AST | any): node is AssignmentExpressionNode {
  return node instanceof AssignmentExpressionNode || (node && node.type === 'AssignmentExpression');
}

export function isFunctionDefinitionNode(node: AST | any): node is FunctionDefinitionNode {
  return node instanceof FunctionDefinitionNode || (node && node.type === 'FunctionDefinition');
}

export function isRangeNode(node: AST | any): node is RangeNode {
  return node instanceof RangeNode || (node && node.type === 'Range');
}

export function isDestructureNode(node: AST | any): node is DestructureNode {
  return node instanceof DestructureNode || (node && node.type === 'Destructure');
}

export function isIndexNode(node: AST | any): node is IndexNode {
  return node instanceof IndexNode || (node && node.type === 'Index');
}

export function isTupleNode(node: AST | any): node is TupleNode {
  return node instanceof TupleNode || (node && node.type === 'Tuple');
}

export function isSetBuilderNode(node: AST | any): node is SetBuilderNode {
  return node instanceof SetBuilderNode || (node && node.type === 'SetBuilder');
}

export function isBindingNode(node: AST | any): node is BindingNode {
  return node instanceof BindingNode || (node && node.type === 'Binding');
}

export function isFiniteSetNode(node: AST | any): node is FiniteSetNode {
  return node instanceof FiniteSetNode || (node && node.type === 'FiniteSet');
}

export function isReduceNode(node: AST | any): node is ReduceNode {
  return node instanceof ReduceNode || (node && node.type === 'Reduce');
}

export function isTemplateNode(node: AST | any): node is TemplateNode {
  return node instanceof TemplateNode || (node && node.type === 'Template');
}

/** True for a tuple, a set literal or a comprehension (D52 §3, D53). */
export function isPointFormNode(
  node: AST | any
): node is TupleNode | SetBuilderNode | FiniteSetNode {
  return isTupleNode(node) || isSetBuilderNode(node) || isFiniteSetNode(node);
}

/* ============================================================================
 * Constraint helper functions
 * ============================================================================ */

/**
 * Attach a constraint to a node
 * Returns a new node with the constraint field set
 */
export function withConstraint<T extends AST>(node: T, constraint: Constraint): T {
  return { ...node, constraint };
}
