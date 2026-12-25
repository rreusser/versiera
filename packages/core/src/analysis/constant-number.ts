/**
 * A plot-level value that is one number from constants (ticket 2816): an
 * end of the view's range, its aspect, a grid step, a number of the
 * plot's `display`. The text is a cell of its own, with no axis, no
 * complex variable and no host value, so it has the value it has in a
 * cell. Like `foldConstantColor`, it says why there is no number as data;
 * nothing is read from a message.
 */

import type { IdentifierNode } from '../parser/ast.js';
import { endsEarly } from '../parser/messages.js';
import { isRealSample } from '../values/realness.js';
import { analyzeAndPlan } from './analyze.js';
import { createInterpreter } from './fold.js';
import type { CompileContext, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve, type ResolvedCell } from './resolve.js';
import type { SymbolTable } from './symbols.js';

/** What a plot-level number folds to. */
export type ConstantNumber =
  /** May be infinite, or NaN where the expression has no value. */
  | { ok: true; value: number }
  /**
   * Names the closed scope does not define, or that read a cell's place
   * in the plot (`@cell`), in source order, each once. `library` is set
   * when the first is a function of a library that is not loaded: the
   * message that says so.
   */
  | { ok: false; why: 'free'; names: readonly string[]; library?: string }
  /** It has a value that is no real number: `i`, `[1, 2]`, `true`, `a := 1`. */
  | { ok: false; why: 'not-real' }
  /** Anything else: the first error on the text, its message unchanged. */
  | { ok: false; why: 'error'; message: string };

const OWNER = 'plot';

/** The names a cell reads that nothing in its program defines, in source order, each once. */
export function unresolvedNames(cell: ResolvedCell, symbols: SymbolTable): string[] {
  const free: IdentifierNode[] = [];
  for (const [node, symbol] of cell.bindings) {
    if (symbols.get(symbol)?.kind === 'unresolved') free.push(node);
  }
  return namesInOrder(free);
}

function namesInOrder(nodes: readonly IdentifierNode[]): string[] {
  const sorted = nodes
    .map((n, k) => ({ n, k }))
    .sort((a, b) => (a.n.range?.[0] ?? 0) - (b.n.range?.[0] ?? 0) || a.k - b.k);
  return [...new Set(sorted.map(({ n }) => n.name))];
}

/** The number `source` folds to, or why it does not. Never throws for a user's text (D28). */
export function foldConstantNumber(source: string, ctx: CompileContext): ConstantNumber {
  const input: ProgramInput = {
    cells: [{ id: OWNER, source }],
    axes: [],
    complex: null,
    host: [],
  };
  // An empty cell has no value yet, and no problem. An empty view value has one.
  if (source.trim() === '') {
    return { ok: false, why: 'error', message: endsEarly(undefined, [0, source.length]).message };
  }
  const parsed = parseProgram(input);
  // A cell's unfinished text is drawn as repaired while it is typed. A view is not.
  const unread = parsed.diagnostics.find(d => d.severity !== 'info');
  if (unread) return { ok: false, why: 'error', message: unread.message };

  const resolved = resolve(parsed.value, input, ctx);
  const own = resolved.value.cells.find(c => c.id === OWNER);
  if (own) {
    const names = unresolvedNames(own, resolved.value.symbols);
    if (names.length > 0) {
      const first = resolved.diagnostics.find(d => d.severity === 'error');
      return {
        ok: false,
        why: 'free',
        names,
        ...(first?.code === 'library-not-loaded' ? { library: first.message } : {}),
      };
    }
    if ([...own.bindings.keys()].some(n => n.name === '@cell')) {
      return { ok: false, why: 'free', names: ['@cell'] };
    }
  }

  const { value, diagnostics } = analyzeAndPlan(input, ctx);
  const error = diagnostics.find(d => d.severity === 'error');
  if (error) return { ok: false, why: 'error', message: error.message };
  const { program } = value;
  const stmt = program.cells.get(OWNER);
  if (stmt?.form !== 'expression') return { ok: false, why: 'not-real' };
  const number = createInterpreter(ctx.registry, program.symbols).value(
    stmt.body,
    program.definitions
  );
  if (typeof number === 'number') return { ok: true, value: number };
  // A complex value is a number where it is real (D38 §2), as a cell draws it.
  if (typeof number === 'object' && number !== null && isRealSample(number.re, number.im)) {
    return { ok: true, value: number.re };
  }
  return { ok: false, why: 'not-real' };
}
