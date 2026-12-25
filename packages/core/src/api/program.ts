/**
 * The program `createMath` plans for one expression (ticket 2826, ADR
 * D29): the expression as a definition, the definitions it reads, and its
 * inputs, which the caller sets on each call, as definitions with an
 * unbounded range. The pipeline then computes it as it computes a plot's
 * values, and `Plan.value` says where its numbers are.
 *
 * SECURITY: `@versiera/core/safe` may import this module; it returns text
 * and data, and must reach nothing that makes a function from a string.
 */

import type { Constraint, Range } from '@versiera/mathlib';
import type { CellInput, ProgramInput } from '../analysis/input.js';
import { isImaginaryConstrained, isRealConstrained } from '../compiler/constraint-helpers.js';
import { symbolId } from '../analysis/symbols.js';
import {
  DestructureNode,
  IdentifierNode,
  TupleNode,
  isAssignmentExpressionNode,
  isDestructureNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  isTupleNode,
  patternNames,
  type AST,
} from '../parser/ast.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import { serialize } from '../parser/serialize.js';

/** What an expression is planned with. */
export interface Request {
  ast: AST;
  /** The definition statement that gives each defined name its value. */
  definitions: ReadonlyMap<string, AST>;
  /** Names that hold one number for this program. */
  constants?: Readonly<Record<string, number>>;
  /** Whether a free name of the expression is an input; any other is an error. */
  isInput: (name: string) => boolean;
  /** Run the CAS. */
  simplify: boolean;
  /**
   * Plan the inputs as axes, for code that reads them by name (ticket
   * 2828), each in the range its constraint gives it. One whose constraint
   * is not real is a complex number over two axes, as a plot's `z` is.
   */
  axes?: ReadonlyMap<string, Constraint>;
}

export interface Planned {
  input: ProgramInput;
  /** The cell that holds the expression. */
  cell: string;
  /** The inputs it reads, by name, and the symbol that holds each. */
  inputs: readonly { name: string; symbol: string; complex: boolean }[];
  /** The names that have a value without the caller's: it reads their definitions. */
  defined: readonly string[];
}

/** Text that reads as `v`: an infinity and `NaN` have no literal. */
const literal = (v: number): string =>
  Number.isFinite(v) ? String(v) : Number.isNaN(v) ? '0/0' : v > 0 ? '1/0' : '-1/0';

const statement = (ast: AST): AST => (isExpressionStatementNode(ast) ? ast.expression : ast);

/** A definition as a cell's text, the names of its pattern in `hidden` given up. */
function definitionText(ast: AST, hidden: ReadonlySet<string>, fresh: () => string): string {
  const inner = statement(ast);
  if (!isDestructureNode(inner)) return serialize(inner);
  const kept = (pattern: AST): AST =>
    isTupleNode(pattern)
      ? new TupleNode(pattern.elements.map(kept))
      : hidden.has((pattern as IdentifierNode).name)
        ? new IdentifierNode(fresh())
        : pattern;
  return serialize(new DestructureNode(kept(inner.pattern) as TupleNode, inner.right));
}

export function programOf(request: Request): Planned {
  const { constants = {}, isInput } = request;
  // `(a, b) := p` has the value of its pattern, read from itself.
  const written = statement(request.ast);
  // `a := 3 * x` has the value of its right side.
  const pattern = isDestructureNode(written) ? written.pattern : undefined;
  const definitions = new Map(request.definitions);
  if (pattern) for (const { name } of patternNames(pattern)) definitions.set(name.name, written);
  const expression = pattern ?? (isAssignmentExpressionNode(written) ? written.right : written);
  const given = new Set(Object.keys(constants));
  // What the expression reads, through the definitions it reads.
  const read = new Set<string>();
  const called = new Set<string>();
  const statements = new Set<AST>();
  const enter = (ast: AST): void => {
    for (const name of namesIn(ast, collectFreeIdentifiers)) read.add(name);
    for (const name of namesIn(ast, calleesOf)) called.add(name);
    for (const name of [...read, ...called]) {
      const definition = given.has(name) ? undefined : definitions.get(name);
      if (!definition || statements.has(definition)) continue;
      statements.add(definition);
      enter(definition);
    }
  };
  enter(expression);
  const taken = new Set([...read, ...called, ...given, ...definitions.keys()]);
  const fresh = (base = 'unread_'): string => {
    let name = base;
    while (taken.has(name)) name += '_';
    taken.add(name);
    return name;
  };
  const cells: CellInput[] = [];
  const cell = fresh('value_');
  const inputs: Planned['inputs'][number][] = [];
  const axes: string[] = [];
  const inputAxes: Record<string, { range?: Range }> = {};
  const axis = (name: string, range?: Range): string => {
    axes.push(name);
    inputAxes[name] = range ? { range } : {};
    return name;
  };
  for (const name of read) {
    if (given.has(name)) {
      cells.push({ id: `given ${name}`, source: `${name} := ${literal(constants[name])}` });
    } else if (!definitions.has(name) && isInput(name)) {
      const constraint = request.axes?.get(name);
      if (!request.axes) {
        cells.push({ id: `input ${name}`, source: `${name} := 0`, editable: true });
        inputs.push({ name, symbol: symbolId(`def:${name}`), complex: false });
      } else if (constraint && !isRealConstrained(constraint)) {
        const { real, imag } = constraint;
        const re = isImaginaryConstrained(constraint) ? '0' : axis(fresh('re_'), real);
        cells.push({
          id: `input ${name}`,
          source: `${name} := ${re} + ${axis(fresh('im_'), imag)} * 1i`,
        });
        inputs.push({ name, symbol: symbolId(`def:${name}`), complex: true });
      } else {
        axis(name, constraint?.real);
        inputs.push({ name, symbol: symbolId(`axis:${name}`), complex: false });
      }
    }
  }
  for (const definition of statements) {
    cells.push({
      id: `definition ${cells.length}`,
      source: definitionText(definition, given, fresh),
    });
  }
  cells.push({ id: cell, source: `${cell} := ${serialize(expression)}` });
  return {
    cell,
    inputs,
    defined: [...read].filter(name => definitions.has(name) && !given.has(name)),
    input: {
      cells,
      // Names no one wrote: the expression has no plane, and a point is
      // read as a complex number as it is where there is one (D52 §3).
      axes: [...axes, ...(axes.length < 2 ? [fresh('across_'), fresh('up_')] : [])],
      complex: fresh('plane_'),
      host: [],
      options: {
        value: cell,
        simplify: request.simplify,
        ...(request.axes ? { inputs: inputAxes } : {}),
      },
    },
  };
}

/** The names `collect` finds in a statement, but for a function's own parameters. */
function namesIn(ast: AST, collect: (ast: AST) => Set<string>): Set<string> {
  const inner = statement(ast);
  if (!isFunctionDefinitionNode(inner)) return collect(inner);
  const names = collect(inner.body);
  for (const param of inner.written?.params ?? inner.params) {
    for (const { name } of patternNames(param)) names.delete(name.name);
  }
  return names;
}

const calleesOf = (ast: AST): Set<string> => {
  const names = new Set<string>();
  collectCallees(ast, names);
  return names;
};

/** Generic structural walk collecting every CallExpression callee name. */
export function collectCallees(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Record<string, unknown>;
  if (n.type === 'CallExpression') {
    const callee = n.callee as { name?: unknown } | undefined;
    if (callee && typeof callee.name === 'string') out.add(callee.name);
  }
  for (const v of Object.values(n)) collectCallees(v, out);
}
