/** The live cells of a plan: sliders and editable values (D60 E1, ticket 2375). */

import type { DrawnProgram } from './drawable.js';
import type { EditablePlan } from './plan.js';
import type { SymbolId } from './symbols.js';

/** A slider's default: its folded literal body (`resolve` checked it is a real literal). */
export function sliderDefault(symbol: SymbolId, program: DrawnProgram): number {
  const body = program.definitions.get(symbol);
  if (body?.op === 'literal' && typeof body.value === 'number') return body.value;
  return Number.NaN;
}

/**
 * A slider's `min` and `max`, each absent where the range has none (an
 * editable number with no `slider`, ticket 2375), so the plan stays
 * plain JSON.
 */
export function sliderRange(
  symbol: SymbolId,
  program: DrawnProgram
): { min?: number; max?: number } {
  const s = program.symbols.get(symbol);
  const range = s?.kind === 'definition' ? s.slider : undefined;
  return {
    ...(range && Number.isFinite(range.min) ? { min: range.min } : {}),
    ...(range && Number.isFinite(range.max) ? { max: range.max } : {}),
  };
}

/** A live real: a slider holds its one number. */
const REAL_LIVE = (id: SymbolId) => ({ type: { kind: 'real' } as const, numbers: [id] });

/**
 * The live cells (D60 E1, ticket 2375), by cell: each definition with
 * `editable`, and each slider that does not hold a number of one (a real,
 * whether written with `slider` or `editable`), whose value and numbers
 * all typed. An editable destructure's entry is its cell's, for the
 * hidden tuple it reads (ticket 2390).
 */
export function editablePlans(program: DrawnProgram): Record<string, EditablePlan> {
  const out: Record<string, EditablePlan> = {};
  const all = program.symbols.all();
  const parts = new Set(
    all.flatMap(s => (s.kind === 'definition' && s.editable ? s.editable.numbers : []))
  );
  for (const s of all) {
    if (s.kind !== 'definition' || s.origin === 'view') continue;
    const live = s.editable ?? (s.slider && !parts.has(s.id) ? REAL_LIVE(s.id) : undefined);
    if (!live) continue;
    // An editable destructure's value is the hidden tuple it reads (ticket 2390).
    const cellId = ('owner' in live ? live.owner : undefined) ?? s.origin.cellId;
    if (!program.cells.has(cellId)) continue;
    if (!live.numbers.every(n => program.definitions.has(n))) continue;
    out[cellId] = {
      name: s.name,
      symbol: s.id,
      type: live.type,
      numbers: live.numbers.map(n => {
        const number = program.symbols.get(n);
        const step = number.kind === 'definition' ? number.slider?.step : undefined;
        return {
          symbol: n,
          default: sliderDefault(n, program),
          ...sliderRange(n, program),
          ...(step !== undefined ? { step } : {}),
        };
      }),
    };
  }
  return out;
}
