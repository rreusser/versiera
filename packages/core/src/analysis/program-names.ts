/**
 * The names a program adds to the language's (ticket 1433): its screen
 * axes, its complex variable and what its cells define, read from the
 * analyzed program. The catalog (`catalog/catalog.ts`) lists them.
 */

import type { DrawnProgram } from './drawable.js';
import type { ProgramInput } from './input.js';
import type { ElaboratedStatement, Node } from './ir.js';
import type { Capable } from './capability.js';
import type { SymbolId, SymbolTable } from './symbols.js';

export interface DefinedName {
  name: string;
  /** The cell that defines it. */
  cellId: string;
  /** A function's parameters, in order. */
  params?: readonly string[];
  /** What its value is, in `describe`'s words. Absent where the cell has an error. */
  type?: string;
}

export interface ProgramNames {
  /** The view's axes. */
  axes: readonly string[];
  /** The view's complex variable, unless there is none or a cell defines its name. */
  complex: string | null;
  /** In cell order. */
  definitions: readonly DefinedName[];
}

/** The names `program`, compiled from `input`, adds to the language's. */
export function programNames(program: DrawnProgram, input: ProgramInput): ProgramNames {
  const { symbols } = program;
  const order = new Map(input.cells.map((c, i) => [c.id, i]));
  const definitions: DefinedName[] = [];
  let complex: string | null = null;
  for (const s of symbols.all()) {
    if (s.kind === 'definition' && s.origin === 'view') complex = s.name;
    else if (s.kind === 'function-definition' && order.has(s.cellId)) {
      const params = s.params.map(p => symbols.get(p).name);
      definitions.push({ name: s.name, cellId: s.cellId, params, type: 'a function' });
    } else if (s.kind === 'definition' && !s.drawn && s.origin !== 'view') {
      // The cells behind a checkbox or an editable value are not in `input`.
      const { cellId } = s.origin;
      const cell = input.cells[order.get(cellId) ?? -1];
      if (!cell) continue;
      const type = s.slider
        ? 'a slider'
        : cell.checkbox
          ? 'a checkbox'
          : valueWords(program.cells.get(cellId), s.id, symbols);
      definitions.push({ name: s.name, cellId, ...(type ? { type } : {}) });
    }
  }
  definitions.sort((a, b) => order.get(a.cellId)! - order.get(b.cellId)!);
  return { axes: input.axes, complex, definitions };
}

/** What the value `stmt` gives `symbol` is. */
function valueWords(
  stmt: ElaboratedStatement<Capable> | undefined,
  symbol: SymbolId,
  symbols: SymbolTable
): string | undefined {
  switch (stmt?.form) {
    case 'definition':
      return numberWords(stmt.body, symbols);
    case 'collection':
      return stmt.text;
    case 'tuple':
      return stmt.symbol === symbol ? `a ${stmt.type}` : `part of a ${stmt.type}`;
    default:
      return undefined;
  }
}

function numberWords(body: Node<Capable>, symbols: SymbolTable): string | undefined {
  const { type, rate } = body.ann;
  if (type === 'boolean') return rate.kind === 'sample' ? 'a condition' : 'a boolean';
  if (type !== 'real' && type !== 'complex') return undefined;
  if (rate.kind !== 'sample') return `a ${type} number`;
  if (rate.axes.length === 1) return `a ${type} number in ${symbols.get(rate.axes[0]).name}`;
  return `a ${type} field`;
}
