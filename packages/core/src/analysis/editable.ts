/**
 * Editable values (D60 E1; tickets 2375, 2390): a definition the caller
 * marks editable (`CellInput.editable`) whose value is a literal stays
 * live.
 *
 * The parse phase reads the literal and writes its numbers into hidden
 * definitions, each one a slider with no range (a boolean's is 0 or 1,
 * as a checkbox's is, ticket 2261), and the cell's value into an
 * expression of them:
 *
 *   P := (1, 2)            P[0] := 1, P[1] := 2, P := (P[0], P[1])
 *   w := 2 + 3i            re(w) := 2, im(w) := 3, w := re(w) + im(w) * i
 *   on := true             number(on) := 1, on := number(on) != 0
 *   L := [(0, 0), (1, 2)]  L[0][0] := 0, …, L := [(L[0][0], L[0][1]), …]
 *   S := {1, 2}            S[0] := 1, S[1] := 2, S := {S[0], S[1]}
 *   q := (1, 2i)           q[0] := 1, re(q[1]) := 0, im(q[1]) := 2, …
 *   s := 'peak'            text(s) := 0, s := text(s)
 *   a := -1.5              a is itself a slider with no range
 *
 * A string's number is the index of its text in the program's table of
 * texts (`ParsedProgram.texts`, ticket 2391), which the evaluator adds a
 * new text to. The elaborator reads the hidden name as the text it
 * indexes (`SymbolDef.text`), so no shader holds text.
 *
 * The rule is recursive: a tuple names its components `[k]`, a list or a
 * set its members `[m]` in the order written, a complex number `re(…)`
 * and `im(…)`, a boolean `number(…)`, a string `text(…)`. So every later phase sees what it
 * sees for sliders today: the numbers are uniform-rate wherever they are
 * read (the CPU evaluator, WGSL), and setting one rebuilds no shader. The
 * hidden names cannot be written in a cell (`P[0]` is an index, `re(w)` a
 * call), so they never meet a user's definition; they read as what they
 * hold in messages and plan text.
 *
 * A literal is a value worked out from numbers alone (tickets 2375,
 * 2792): numbers, `i`,
 * `true` and `false`, strings, arithmetic, `!`, `&&`, `||` and
 * comparisons of those, tuples, lists, sets and ranges of numbers
 * (`1..3` is `[1, 2, 3]`, D53 §2), the library's constants and functions
 * of real numbers, and a comprehension over any of those, `[(k, 0) : k in
 * 1..5]`, which reads as its members written out. Every literal is editable (owner,
 * 2026-12-17, ticket 2390) except a tuple holding a list or a set: its
 * value is a list of tuples (D52 §3), whose numbers are not the ones
 * written, so there is nothing to write back. That is an error, and the
 * cell is read as written (as a constant).
 */

import {
  ArrayExpressionNode,
  AssignmentExpressionNode,
  ComparisonNode,
  FiniteSetNode,
  IdentifierNode,
  ProductNode,
  SumNode,
  TupleNode,
  patternNames,
  type SetBuilderNode,
  createComplexNode,
  createRealNode,
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isCallExpressionNode,
  isContinuousBinding,
  isDefinitionClause,
  isComparisonNode,
  isFiniteSetNode,
  isIdentifierNode,
  isIndexNode,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isRangeNode,
  isSetBuilderNode,
  isProductNode,
  isSumNode,
  isTemplateNode,
  isTupleNode,
  isValueNode,
  setRange,
  type AST,
} from '../parser/ast.js';
import { isBooleanValue, isComplexValue, isRealValue, isStringValue } from '../values/main.js';
import type { LimitId } from './limits.js';
import type { OperationRegistry } from '@versiera/mathlib';
import type { CellInput, Diagnostic, SourceRange } from './input.js';
import { quoteString } from '../parser/string-literal.js';
import { steppedCount } from './stepped.js';
import { exactText } from './string-equality.js';

/**
 * The type of an editable value (D60 E1; tickets 2375, 2390): a real, a
 * boolean, a complex number, a string (ticket 2391), a tuple of its
 * components, or a list or set of its members. A collection keeps its length under a control, and so
 * does each collection inside it: `members` holds every member's type, in
 * the order written, and they all have one type apart from the lengths
 * of the collections in them (D53 §1).
 */
export type EditableType =
  | { kind: 'real' }
  | { kind: 'boolean' }
  | { kind: 'complex' }
  | { kind: 'string' }
  | { kind: 'tuple'; components: readonly EditableType[] }
  | { kind: 'list'; members: readonly EditableType[] }
  | { kind: 'set'; members: readonly EditableType[] };

/** A slider with no range: an editable real that has no `slider` (D60 E2). */
export const UNBOUNDED: NonNullable<CellInput['slider']> = { min: -Infinity, max: Infinity };

/** A boolean's number: 0 or 1, as a checkbox's (ticket 2261). */
export const BOOLEAN_NUMBER: NonNullable<CellInput['slider']> = { min: 0, max: 1, step: 1 };

/** A string's number: the index of its text (ticket 2391). */
const TEXT_NUMBER: NonNullable<CellInput['slider']> = { min: 0, max: Infinity, step: 1 };

/** How many numbers an editable value holds: a complex number two, a tuple or collection its parts'. */
export function editableWidth(type: EditableType): number {
  switch (type.kind) {
    case 'real':
    case 'boolean':
    case 'string':
      return 1;
    case 'complex':
      return 2;
    case 'tuple':
      return type.components.reduce((n, c) => n + editableWidth(c), 0);
    case 'list':
    case 'set':
      return type.members.reduce((n, m) => n + editableWidth(m), 0);
  }
}

/** A literal read from the cell's text, before its type is checked. */
type Literal =
  | { kind: 'number'; re: number; im: number; complex: boolean; range?: SourceRange }
  | { kind: 'boolean'; value: boolean; range?: SourceRange }
  | { kind: 'string'; text: string; range?: SourceRange }
  | { kind: 'tuple' | 'list' | 'set'; elements: readonly Literal[]; range?: SourceRange }
  /** A literal that is not a value of any editable type (a range of complex numbers). */
  | { kind: 'other' }
  /** A literal with no meaning (a range whose step is 0): the type phase reports it. */
  | { kind: 'invalid' };

type Num = { re: number; im: number };

function add(a: Num, b: Num): Num {
  return { re: a.re + b.re, im: a.im + b.im };
}

function multiply(a: Num, b: Num): Num {
  return { re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re };
}

/** The principal power over ℂ, real when both are real and it is (as `fold` computes it). */
function power(a: Num, b: Num): Num {
  if (a.im === 0 && b.im === 0 && (a.re >= 0 || Number.isInteger(b.re))) {
    return { re: Math.pow(a.re, b.re), im: 0 };
  }
  if (a.re === 0 && a.im === 0) return { re: 0, im: 0 };
  const r = Math.log(Math.hypot(a.re, a.im));
  const t = Math.atan2(a.im, a.re);
  // exp(b · log a)
  const re = b.re * r - b.im * t;
  const im = b.re * t + b.im * r;
  const m = Math.exp(re);
  return { re: m * Math.cos(im), im: m * Math.sin(im) };
}

/** The text `${…}` gives a literal, as `==` reads it; undefined where it has none. */
function placeholderText(lit: Literal): string | undefined {
  switch (lit.kind) {
    case 'number':
      return exactText(lit.re, lit.im);
    case 'string':
      return lit.text;
    case 'tuple': {
      const shown = lit.elements.map(placeholderText);
      return shown.some(s => s === undefined) ? undefined : `(${shown.join(', ')})`;
    }
    default:
      return undefined;
  }
}

/** The most members a list, a set or a range of an editable value has (ticket 2792). */
export const EDITABLE_MEMBERS_MAX = 10_000;

/**
 * What an editable value's functions and constants are read from (ticket
 * 2792): the library's, but for a name a cell of the program defines.
 */
export interface LiteralNames {
  registry?: OperationRegistry;
  defined?: ReadonlySet<string>;
}

/** The values of the names a comprehension binds. */
type Bound = ReadonlyMap<string, Literal>;

/** Reads one editable value; `tooLong` is set when it has more members than it may. */
interface Reader extends LiteralNames {
  members: number;
  tooLong?: true;
}

/** Count `n` more members read; false when that is too many. */
function countMembers(reader: Reader, n: number): boolean {
  reader.members += n;
  if (reader.members > EDITABLE_MEMBERS_MAX) reader.tooLong = true;
  return !reader.tooLong;
}

/**
 * `lit` with each number rounded to 15 digits: a member of a series is
 * written out once it is dragged, and `0.3*1 - 1.65` is `-1.35`, not
 * `-1.3499999999999999`.
 */
function rounded(lit: Literal): Literal {
  switch (lit.kind) {
    case 'number':
      return { ...lit, re: Number(lit.re.toPrecision(15)), im: Number(lit.im.toPrecision(15)) };
    case 'tuple':
    case 'list':
    case 'set':
      return { ...lit, elements: lit.elements.map(rounded) };
    default:
      return lit;
  }
}

/** The part of `lit` at `path`, or null where it has none. */
function partAt(lit: Literal, path: readonly number[]): Literal | null {
  let at: Literal | undefined = lit;
  for (const k of path) {
    if (at?.kind !== 'tuple' && at?.kind !== 'list') return null;
    at = at.elements[k];
  }
  return at ?? null;
}

/**
 * The members of a comprehension worked out (ticket 2792), `[(k, k^2) : k
 * in 1..5]`: its bindings' product, the last varying fastest (D53 §4),
 * then its definitions and conditions in the order written. `null` when
 * it reads a name it does not bind, or a continuous parameter.
 */
function readSeries(ast: SetBuilderNode, bound: Bound, reader: Reader): Literal | null {
  if (ast.bindings.some(isContinuousBinding)) return null;
  const elements: Literal[] = [];
  /** Add the members for the values bound so far; false when one cannot be read. */
  const member = (names: Bound): boolean => {
    const local = new Map(names);
    for (const clause of ast.clauses ?? []) {
      if (isDefinitionClause(clause)) {
        const value = readLiteral(clause.right, local, reader);
        if (value === null) return false;
        const parts = isAssignmentExpressionNode(clause)
          ? [{ name: clause.left, path: [] }]
          : patternNames(clause.pattern);
        for (const { name, path } of parts) {
          const part = partAt(value, path);
          if (part === null || !isIdentifierNode(name)) return false;
          local.set(name.name, part);
        }
      } else {
        const keep = readLiteral(clause, local, reader);
        if (keep?.kind !== 'boolean') return false;
        if (!keep.value) return true;
      }
    }
    const element = readLiteral(ast.element, local, reader);
    if (element === null) return false;
    elements.push(rounded(element));
    return true;
  };
  const bind = (k: number, names: Bound): boolean => {
    if (k === ast.bindings.length) return countMembers(reader, 1) && member(names);
    const { variable, domain } = ast.bindings[k];
    const values = readLiteral(domain, names, reader);
    if (values?.kind !== 'list' && values?.kind !== 'set') return false;
    return values.elements.every(v => bind(k + 1, new Map(names).set(variable.name, v)));
  };
  if (!bind(0, bound)) return reader.tooLong ? { kind: 'other' } : null;
  return {
    kind: ast.ordered ? 'list' : 'set',
    elements,
    ...(ast.range ? { range: ast.range } : {}),
  };
}

/** A library function of real numbers, worked out; `null` when it is not one. */
function readCall(name: string, args: readonly Literal[], reader: Reader): Literal | null {
  if (reader.defined?.has(name)) return null;
  const nums = args.flatMap(a => (a.kind === 'number' && !a.complex ? [a.re] : []));
  if (nums.length !== args.length) return null;
  const op = reader.registry?.findOperation(
    name,
    nums.map(() => 'real' as const)
  );
  if (!op || op.returnType !== 'real') return null;
  const value = op.evaluate(...nums);
  return typeof value === 'number' && !Number.isNaN(value)
    ? { kind: 'number', re: value, im: 0, complex: false }
    : { kind: 'other' };
}

/**
 * The literal `ast` is, or `null` when it is not one: it reads a name
 * that is neither in `bound` nor a constant of the library, or calls a
 * function that is not the library's.
 */
function readLiteral(ast: AST, bound: Bound, reader: Reader): Literal | null {
  const read = (a: AST): Literal | null => readLiteral(a, bound, reader);
  const range = ast.range;
  const at = range ? { range } : {};
  if (isValueNode(ast)) {
    const v = ast.value;
    if (isRealValue(v)) return { kind: 'number', re: v.value, im: 0, complex: false, ...at };
    if (isComplexValue(v)) return { kind: 'number', re: v.re, im: v.im, complex: true, ...at };
    if (isBooleanValue(v)) return { kind: 'boolean', value: v.value, ...at };
    if (isStringValue(v)) return { kind: 'string', text: v.value, ...at };
    return null;
  }
  if (isIdentifierNode(ast)) {
    const value = bound.get(ast.name);
    if (value !== undefined) return { ...value, ...at };
    if (reader.defined?.has(ast.name)) return null;
    const constant = reader.registry?.getConstant(ast.name)?.value;
    return typeof constant === 'number'
      ? { kind: 'number', re: constant, im: 0, complex: false, ...at }
      : null;
  }
  if (isCallExpressionNode(ast)) {
    const args = ast.args.map(read);
    if (args.some(a => a === null)) return null;
    const value = readCall(ast.callee.name, args as Literal[], reader);
    return value && { ...value, ...at };
  }
  if (isSetBuilderNode(ast)) return readSeries(ast, bound, reader);
  if (isIndexNode(ast)) {
    const object = read(ast.object);
    const index = read(ast.index);
    if (object === null || index === null) return null;
    const part = index.kind === 'number' && !index.complex ? partAt(object, [index.re]) : null;
    return part ? { ...part, ...at } : { kind: 'other' };
  }
  if (isTemplateNode(ast)) {
    let text: string | undefined = ast.parts[0];
    for (const [k, h] of ast.holes.entries()) {
      const lit = read(h);
      if (lit === null) return null;
      const shown = placeholderText(lit);
      text =
        text === undefined || shown === undefined ? undefined : text + shown + ast.parts[k + 1];
    }
    return text === undefined ? { kind: 'other' } : { kind: 'string', text, ...at };
  }
  if (isTupleNode(ast) || isArrayExpressionNode(ast) || isFiniteSetNode(ast)) {
    const elements = ast.elements.map(read);
    if (elements.some(e => e === null)) return null;
    const kind = isTupleNode(ast) ? 'tuple' : isFiniteSetNode(ast) ? 'set' : 'list';
    return { kind, elements: elements as Literal[], ...at };
  }
  if (isRangeNode(ast)) {
    // `a..b..h` is the list a, a+h, … (D53 §2): member k is a + k·h.
    const ends = [ast.start, ast.end, ...(ast.step ? [ast.step] : [])].map(read);
    if (ends.some(e => e === null)) return null;
    if (!ends.every(e => e!.kind === 'number' && !e!.complex)) return { kind: 'other' };
    const [a, b, h] = ends.map(e => (e as { re: number }).re);
    const step = h ?? 1;
    if (!Number.isFinite(step) || step === 0) return { kind: 'invalid' };
    const count = steppedCount(a, b, step);
    if (!countMembers(reader, count)) return { kind: 'other' };
    const elements = Array.from(
      { length: count },
      (_, k): Literal => ({ kind: 'number', re: a + k * step, im: 0, complex: false, ...at })
    );
    return { kind: 'list', elements, ...at };
  }
  if (isSumNode(ast) || isProductNode(ast) || isPowerNode(ast)) {
    const parts = (isProductNode(ast) ? ast.factors : ast.terms).map(read);
    if (parts.some(p => p === null)) return null;
    const nums = parts.filter(
      (p): p is Extract<Literal, { kind: 'number' }> => p!.kind === 'number'
    );
    if (nums.length !== parts.length) {
      // `'a' + 'b'` joins two strings (D52 §6).
      const joined = isSumNode(ast) && parts.every(p => p!.kind === 'string');
      if (!joined) return { kind: 'other' };
      return { kind: 'string', text: parts.map(p => (p as { text: string }).text).join(''), ...at };
    }
    let value: Num;
    if (isPowerNode(ast)) {
      // Right-associative: a^b^c is a^(b^c).
      value = nums[nums.length - 1];
      for (let k = nums.length - 2; k >= 0; k--) value = power(nums[k], value);
    } else {
      value = nums
        .slice(1)
        .reduce<Num>((v, n) => (isSumNode(ast) ? add(v, n) : multiply(v, n)), nums[0]);
    }
    const complex = nums.some(n => n.complex) || value.im !== 0;
    return { kind: 'number', re: value.re, im: complex ? value.im : 0, complex, ...at };
  }
  if (isLogicalNotNode(ast)) {
    const arg = read(ast.arg);
    if (arg === null) return null;
    return arg.kind === 'boolean'
      ? { kind: 'boolean', value: !arg.value, ...at }
      : { kind: 'other' };
  }
  if (isLogicalAndNode(ast) || isLogicalOrNode(ast)) {
    const terms = ast.terms.map(read);
    if (terms.some(p => p === null)) return null;
    if (!terms.every(p => p!.kind === 'boolean')) return { kind: 'other' };
    const values = terms.map(p => (p as { value: boolean }).value);
    const value = isLogicalAndNode(ast) ? values.every(v => v) : values.some(v => v);
    return { kind: 'boolean', value, ...at };
  }
  if (isComparisonNode(ast) && ast.operator !== '=') {
    const l = read(ast.left);
    const r = read(ast.right);
    if (l === null || r === null) return null;
    const op = ast.operator;
    if (l.kind === 'boolean' && r.kind === 'boolean' && (op === '==' || op === '!=')) {
      return { kind: 'boolean', value: (l.value === r.value) === (op === '=='), ...at };
    }
    if (l.kind !== 'number' || r.kind !== 'number') return { kind: 'other' };
    if (op === '==' || op === '!=') {
      return { kind: 'boolean', value: (l.re === r.re && l.im === r.im) === (op === '=='), ...at };
    }
    if (l.complex || r.complex) return { kind: 'other' };
    const value =
      op === '<'
        ? l.re < r.re
        : op === '<='
          ? l.re <= r.re
          : op === '>'
            ? l.re > r.re
            : l.re >= r.re;
    return { kind: 'boolean', value, ...at };
  }
  return null;
}

/**
 * A literal's type with the lengths of its collections left out: what
 * the members of one collection share (D53 §1). `member` is `null` for a
 * collection with no members, whose member type is any.
 */
type Shape =
  | { kind: 'real' }
  | { kind: 'complex' }
  | { kind: 'boolean' }
  | { kind: 'string' }
  | { kind: 'tuple'; components: readonly Shape[] }
  | { kind: 'list' | 'set'; member: Shape | null };

/**
 * Why a literal is not live:
 * - `mixed`: its type has no meaning (a list whose members differ, a
 *   range whose step is 0); the type phase reports it, so nothing is added.
 * - `other`: a literal of no editable type (a tuple holding a boolean,
 *   which has a type error of its own, or a range of complex numbers).
 * - `lifted`: a tuple holding a list or set (D52 §3), whose value is a
 *   collection of tuples that the written numbers do not map onto.
 */
type NotLive = 'mixed' | 'other' | 'lifted';

/** The one type two members share: a real and a complex number are complex. */
function unify(a: Shape | null, b: Shape | null): Shape | null | 'mixed' {
  if (a === null) return b;
  if (b === null) return a;
  const numeric = (s: Shape) => s.kind === 'real' || s.kind === 'complex';
  if (numeric(a) && numeric(b)) {
    return a.kind === 'complex' || b.kind === 'complex' ? { kind: 'complex' } : { kind: 'real' };
  }
  if (a.kind !== b.kind) return 'mixed';
  if (a.kind === 'tuple' && b.kind === 'tuple') {
    if (a.components.length !== b.components.length) return 'mixed';
    const components: Shape[] = [];
    for (let k = 0; k < a.components.length; k++) {
      const c = unify(a.components[k], b.components[k]);
      if (c === null || c === 'mixed') return 'mixed';
      components.push(c);
    }
    return { kind: 'tuple', components };
  }
  if ((a.kind === 'list' || a.kind === 'set') && (b.kind === 'list' || b.kind === 'set')) {
    const member = unify(a.member, b.member);
    return member === 'mixed' ? 'mixed' : { kind: a.kind, member };
  }
  return a;
}

/** A literal's shape, or why it is not live. */
function shapeOf(lit: Literal): Shape | NotLive {
  switch (lit.kind) {
    case 'invalid':
      return 'mixed';
    case 'other':
      return 'other';
    case 'number':
      return { kind: lit.complex ? 'complex' : 'real' };
    case 'boolean':
    case 'string':
      return { kind: lit.kind };
    case 'tuple': {
      // D52 §3: a component is a number or a tuple; a list or set in one lifts.
      const components: Shape[] = [];
      let problem: NotLive | undefined;
      for (const e of lit.elements) {
        const c = shapeOf(e);
        if (typeof c === 'string') problem ??= c;
        else if (c.kind === 'list' || c.kind === 'set') problem ??= 'lifted';
        else if (c.kind === 'boolean' || c.kind === 'string') problem ??= 'other';
        else components.push(c);
      }
      // A type error inside wins: the type phase reports it.
      return problem ?? { kind: 'tuple', components };
    }
    case 'list':
    case 'set': {
      let member: Shape | null = null;
      let problem: NotLive | undefined;
      for (const e of lit.elements) {
        const m = shapeOf(e);
        if (typeof m === 'string') {
          problem ??= m;
          continue;
        }
        const u = unify(member, m);
        if (u === 'mixed') return 'mixed';
        member = u;
      }
      return problem ?? { kind: lit.kind, member };
    }
  }
}

/** An editable string's literal, in single quotes, which a definition's JSON leaves as they are. */
export function stringLiteral(text: string): string {
  return quoteString(text, "'");
}

/** The index of `text` in the table `texts`, added where it is new (ticket 2391). */
export function textIndex(texts: string[], text: string): number {
  const at = texts.indexOf(text);
  return at >= 0 ? at : texts.push(text) - 1;
}

/** One hidden number: its definition's name, its value and where it was written. */
export interface EditableNumber {
  name: string;
  value: number;
  slider: NonNullable<CellInput['slider']>;
  range?: SourceRange;
  /** It is a text's index in the table (ticket 2391). */
  text?: true;
}

/** What `expandEditable` makes of a literal: the cell's new value and its numbers. */
export interface EditableExpansion {
  type: EditableType;
  /** The cell's value, an expression of the hidden numbers' names. */
  body: AST;
  /** The hidden numbers, in the value's order. Empty for a real: the cell is itself the slider. */
  numbers: readonly EditableNumber[];
}

/** Why an editable cell is not live, as a diagnostic's parts. */
export type EditableProblem =
  /** There is nothing to write back (D60 E1). */
  | { error: string }
  /** It is more than the implementation holds live (D55 §2). */
  | { limit: LimitId };

function ident(name: string, range: SourceRange | undefined): IdentifierNode {
  const node = new IdentifierNode(name);
  return range ? setRange(node, range) : node;
}

const LITERAL_EXAMPLES =
  'such as `2`, `true`, `2 + 3i`, `(1, 2)`, `[(0, 0), (1, 2)]` or `[(k, 0) : k in 1..5]`';

/**
 * Read an editable definition's value `body` (D60 E1). A problem when it
 * is not a literal, or not of a type that is live today; `null` when its
 * type has no meaning (the type phase reports that); otherwise the cell's
 * value as an expression of its hidden numbers, named from `name`.
 * `texts` is the program's table of texts, which a string's is added to.
 */
export function expandEditable(
  name: string,
  body: AST,
  texts: string[],
  names: LiteralNames = {}
): EditableExpansion | EditableProblem | null {
  const reader: Reader = { ...names, members: 0 };
  const lit = readLiteral(body, new Map(), reader);
  if (reader.tooLong) return { limit: 'editable-long-list' };
  if (lit === null) {
    return {
      error: `\`${name}\` is editable, so its value is worked out from numbers alone and reads no other cell, ${LITERAL_EXAMPLES}`,
    };
  }
  const shape = shapeOf(lit);
  if (shape === 'mixed') return null;
  if (shape === 'lifted') {
    return {
      error:
        `\`${name}\` is editable, and a list inside a tuple repeats some of its numbers; ` +
        'write each tuple out, such as `[(1, 3), (2, 3)]` for `([1, 2], 3)`',
    };
  }
  if (shape === 'other') {
    return {
      error:
        `\`${name}\` is editable, so its value is a number, \`true\` or \`false\`, ` +
        'a string, a tuple of numbers, or a list or set of those; write one of them',
    };
  }
  const numbers: EditableNumber[] = [];
  const hide = (
    n: string,
    value: number,
    slider: EditableNumber['slider'],
    range?: SourceRange,
    text?: true
  ) => {
    numbers.push({
      name: n,
      value: value + 0,
      slider,
      ...(range ? { range } : {}),
      ...(text ? { text } : {}),
    });
    return ident(n, range);
  };
  /** The literal `lit` read as `shape`: its type and its expression, its numbers named from `base`. */
  const build = (lit: Literal, shape: Shape, base: string): { type: EditableType; ast: AST } => {
    const range = 'range' in lit ? lit.range : undefined;
    switch (shape.kind) {
      case 'real':
        return {
          type: { kind: 'real' },
          ast: hide(base, (lit as { re: number }).re, UNBOUNDED, range),
        };
      case 'boolean': {
        const n = hide(
          `number(${base})`,
          (lit as { value: boolean }).value ? 1 : 0,
          BOOLEAN_NUMBER,
          range
        );
        return { type: { kind: 'boolean' }, ast: new ComparisonNode('!=', n, createRealNode(0)) };
      }
      case 'complex': {
        // A real member of a list of complex numbers is complex (D53 §1).
        const { re, im } = lit as { re: number; im: number };
        const r = hide(`re(${base})`, re, UNBOUNDED, range);
        const i = hide(`im(${base})`, im, UNBOUNDED, range);
        return {
          type: { kind: 'complex' },
          ast: new SumNode([r, new ProductNode([i, createComplexNode(0, 1)])]),
        };
      }
      case 'tuple': {
        const elements = (lit as { elements: readonly Literal[] }).elements;
        const parts = elements.map((e, k) => build(e, shape.components[k], `${base}[${k}]`));
        return {
          type: { kind: 'tuple', components: parts.map(p => p.type) },
          ast: new TupleNode(parts.map(p => p.ast)),
        };
      }
      case 'list':
      case 'set': {
        // A set's members are named in the order written, as a list's are.
        const elements = (lit as { elements: readonly Literal[] }).elements;
        const parts = elements.map((e, m) => build(e, shape.member!, `${base}[${m}]`));
        const asts = parts.map(p => p.ast);
        return {
          type: { kind: shape.kind, members: parts.map(p => p.type) },
          ast: shape.kind === 'list' ? new ArrayExpressionNode(asts) : new FiniteSetNode(asts),
        };
      }
      case 'string': {
        const at = textIndex(texts, (lit as { text: string }).text);
        return { type: shape, ast: hide(`text(${base})`, at, TEXT_NUMBER, range, true) };
      }
    }
  };
  if (shape.kind === 'real') {
    // The cell is the slider, with its value as a number.
    return { type: shape, body: createRealNode((lit as { re: number }).re + 0), numbers };
  }
  const { type, ast } = build(lit, shape, name);
  return { type, body: ast, numbers };
}

/** `name := body` as a cell's AST. */
export function definitionAst(name: string, body: AST, nameRange?: SourceRange): AST {
  return new AssignmentExpressionNode(ident(name, nameRange), body, ':=');
}

/** An `error` at the cell for a definition marked editable that cannot be (`resolve`, like `slider`'s). */
export function editableError(cellId: string, message: string, range?: SourceRange): Diagnostic {
  return {
    severity: 'error',
    phase: 'resolve',
    cellId,
    message,
    code: 'editable-value',
    ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
  };
}
