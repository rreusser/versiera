/**
 * Format 1 → 2 (D68 L2, ticket 2782). In format 1 a list of points was
 * joined by its display, `"type": "line"`; now `line(…)` joins them, and
 * the type is an error on points. A value that is a list of points is
 * wrapped and the type removed. The old line ran through nested lists
 * without a break, so those are flattened: `line([ p : L in V, p in L ])`.
 *
 * The step reads text, not types: what it cannot tell from the value and
 * the definitions it names, it leaves and says so in a `warning`.
 */

import {
  parse,
  tokenize,
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isCallExpressionNode,
  isContinuousBinding,
  isExpressionStatementNode,
  isFiniteSetNode,
  isFunctionDefinitionNode,
  isComparisonNode,
  isIdentifierNode,
  isSetBuilderNode,
  type AST,
} from '@versiera/core';
import { flattenEntries } from './folders.js';
import type { Migration, MigrationNote } from './version.js';

/** What a value is, as far as its text says. */
type Shape = 'points' | 'lists' | 'other' | 'unknown';

const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const valueOf = (cell: unknown): string | undefined => {
  const v = record(cell) ? cell.value : cell;
  return typeof v === 'string' ? v : undefined;
};

function parsed(source: string): AST | undefined {
  try {
    const ast = parse(tokenize(source));
    return isExpressionStatementNode(ast) ? ast.expression : ast;
  } catch {
    // The text's own diagnostic says what is wrong with it.
    return undefined;
  }
}

/** The names of `source`, whole words. */
const words = (source: string): string[] => source.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? [];

/** The bodies of the definitions `name := …`. */
function definitionsOf(cells: readonly unknown[]): Map<string, AST> {
  const out = new Map<string, AST>();
  for (const cell of cells) {
    const source = valueOf(cell);
    const ast = source?.includes(':=') ? parsed(source) : undefined;
    if (ast && isAssignmentExpressionNode(ast) && isIdentifierNode(ast.left)) {
      out.set(ast.left.name, ast.right);
    }
  }
  return out;
}

function shapeOf(
  ast: AST,
  definitions: ReadonlyMap<string, AST>,
  axes: ReadonlySet<string>,
  seen: ReadonlySet<string> = new Set()
): Shape {
  const inner = (e: AST) => shapeOf(e, definitions, axes, seen);
  if (isArrayExpressionNode(ast)) {
    const [first] = ast.elements;
    return first && inner(first) !== 'other' && inner(first) !== 'unknown' ? 'lists' : 'points';
  }
  if (isSetBuilderNode(ast)) {
    // A path over an interval is a curve, and a set has no order: `line` was right, or had no effect.
    if (!ast.ordered || ast.bindings.some(isContinuousBinding)) return 'other';
    const member = inner(ast.element);
    return member === 'points' || member === 'lists' ? 'lists' : 'points';
  }
  if (isIdentifierNode(ast)) {
    const body = definitions.get(ast.name);
    if (axes.has(ast.name) || seen.has(ast.name)) return 'other';
    if (!body) return 'unknown';
    return shapeOf(body, definitions, axes, new Set([...seen, ast.name]));
  }
  if (isCallExpressionNode(ast) && ast.callee.name === 'segment') return 'other';
  if (isCallExpressionNode(ast) && ast.callee.name === 'join') {
    return ast.args.every(a => inner(a) === 'points') ? 'points' : 'unknown';
  }
  if (isComparisonNode(ast) || isFiniteSetNode(ast) || isAssignmentExpressionNode(ast)) {
    return 'other';
  }
  if (isFunctionDefinitionNode(ast)) return 'other';
  return 'unknown';
}

/** One list of the points of `source`, a list of lists, by names it does not use. */
function flattened(source: string): string {
  const used = new Set(words(source));
  const fresh = (name: string): string => (used.has(name) ? fresh(`${name}_`) : name);
  const [p, L] = [fresh('p'), fresh('L')];
  return `[ ${p} : ${L} in ${source}, ${p} in ${L} ]`;
}

/** The names a comprehension steps, which its display could read once a point. */
const steppedNames = (ast: AST): string[] =>
  isSetBuilderNode(ast) ? ast.bindings.map(b => b.variable.name) : [];

export const joinPointsWithLine: Migration = definition => {
  const notes: MigrationNote[] = [];
  const { cells, view } = definition;
  if (!Array.isArray(cells)) return { definition, notes };
  const written = record(view) && Array.isArray(view.axes) ? view.axes : ['x', 'y'];
  const axes = new Set(written.filter(a => typeof a === 'string'));
  const flat = flattenEntries(cells).entries.map(e => e.cell);
  const definitions = definitionsOf(flat);

  const migrated = (cell: unknown, path: (string | number)[]): unknown => {
    const source = valueOf(cell);
    if (!record(cell) || source === undefined) return cell;
    const { display } = cell;
    if (!record(display) || display.type !== 'line') return cell;
    const ast = parsed(source);
    if (!ast) return cell;
    const shape = shapeOf(ast, definitions, axes);
    if (shape === 'other') return cell;
    if (shape === 'unknown') {
      // A value that reads an axis is a graph, never points.
      if (words(source).some(w => axes.has(w))) return cell;
      notes.push({
        path: [...path, 'display', 'type'],
        severity: 'warning',
        message:
          '`"type": "line"` no longer joins a list of points; if this value is one, write `line(…)` around it and remove the type',
      });
      return cell;
    }
    const { type: _type, ...rest } = display;
    const value = `line(${shape === 'lists' ? flattened(source) : source})`;
    notes.push({
      path: [...path, 'value'],
      message: `points are joined by \`line\`, not by \`"type": "line"\`, so \`line(…)\` is written around the value`,
    });
    const names = new Set(['index', ...steppedNames(ast)]);
    for (const [property, v] of Object.entries(rest)) {
      if (typeof v !== 'string' || !words(v).some(w => names.has(w))) continue;
      notes.push({
        path: [...path, 'display', property],
        severity: 'warning',
        message: `\`${property}\` varied from point to point, and a line has one; to vary it, draw a curve over an interval, \`{ (f(t), g(t)) : a <= t <= b }\``,
      });
    }
    const { display: _display, ...others } = cell;
    return { ...others, value, ...(Object.keys(rest).length > 0 ? { display: rest } : {}) };
  };

  return {
    definition: {
      ...definition,
      cells: cells.map((entry, i) =>
        record(entry) && Array.isArray(entry.cells)
          ? {
              ...entry,
              cells: entry.cells.map((c: unknown, j) => migrated(c, ['cells', i, 'cells', j])),
            }
          : migrated(entry, ['cells', i])
      ),
    },
    notes,
  };
};
