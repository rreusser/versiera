/**
 * What one member of a collection is drawn with when a hidden value
 * (`selected`, `draggable`) holds for it alone. Pure.
 */

import {
  EDITABLE_CONDITION,
  type DisplayValuePlan,
  type Plan,
  type SymbolId,
} from '@versiera/core/analysis';
import type { Rgba } from '@versiera/core/color';
import type { Evaluator } from '@versiera/core/evaluator';
import type { MemberState } from '../plot-types/selection.js';
import { POINT_DRAGGABLE, READOUT } from './display.js';

/**
 * What a hidden value (`selected`, `draggable`; `symbol` its slider)
 * changes in a cell's display (tickets 2314, 2430, 2437): the display
 * read with the sliders at `on` and at `off` (`displayAt`, `colorAt`),
 * each number and each color that differs as a pair, and `on` itself
 * when a value computed per sample reads it, for the layer to read
 * its samples at (`attributesAt`).
 */
export function memberState(
  ev: Evaluator,
  plan: Plan | undefined,
  takes: ReadonlySet<string> | undefined,
  cellId: string,
  symbol: SymbolId,
  on: ReadonlyMap<SymbolId, number>,
  off: ReadonlyMap<SymbolId, number>
): MemberState {
  const a = ev.displayAt(cellId, on);
  const b = ev.displayAt(cellId, off);
  const values: Record<string, [number, number]> = {};
  for (const k of Object.keys(a)) {
    if (
      k === EDITABLE_CONDITION ||
      k === READOUT ||
      k === POINT_DRAGGABLE ||
      (takes && !takes.has(k))
    )
      continue;
    if (!Object.is(a[k], b[k])) values[k] = [b[k], a[k]];
  }
  const colors: Record<string, [Rgba | null, Rgba | null]> = {};
  let perSample = false;
  for (const [property, entry] of Object.entries(plan?.display[cellId] ?? {})) {
    if (takes && !takes.has(property)) continue;
    if (entry.kind === 'color' && entry.rate === 'uniform') {
      const x = ev.colorAt(cellId, property, off) ?? null;
      const y = ev.colorAt(cellId, property, on) ?? null;
      if (!sameColor(x, y)) colors[property] = [x, y];
    }
    const varies = entry.kind === 'sample' || (entry.kind === 'color' && entry.rate === 'sample');
    if (varies && plan && displayReads(plan, entry, symbol)) perSample = true;
  }
  return {
    values,
    ...(Object.keys(colors).length > 0 ? { colors } : {}),
    ...(perSample ? { at: on } : {}),
  };
}

/**
 * Whether a planned display value reads `symbol` (ticket 2314): a slot
 * that is it or is computed from it, or a value per sample of a stage it
 * triggers.
 */
export function displayReads(plan: Plan, entry: DisplayValuePlan, symbol: SymbolId): boolean {
  const slotReads = (id: string): boolean => {
    const slot = plan.slots.find(x => x.id === id);
    if (!slot) return false;
    if (slot.source.kind === 'slider') return slot.source.symbol === symbol;
    return slot.source.kind === 'derived' && slot.source.reads.includes(symbol);
  };
  const stageReads = (id: string | undefined): boolean =>
    plan.stages.some(
      s => s.id === id && s.triggers.some(t => t.kind === 'uniform' && t.symbols.includes(symbol))
    );
  switch (entry.kind) {
    case 'constant':
      return false;
    case 'slot':
      return entry.reads?.includes(symbol) === true || slotReads(entry.slot);
    case 'sample':
      return stageReads(entry.stage);
    default: {
      // A list's or a color's leaves: every slot they name.
      const slots: string[] = [];
      JSON.stringify(entry, (key, value: unknown) => {
        if (key === 'slot' && typeof value === 'string') slots.push(value);
        return value;
      });
      return slots.some(slotReads) || ('stage' in entry && stageReads(entry.stage));
    }
  }
}

/** Whether two colors are the same, `NaN` channels included. */
export function sameColor(a: Rgba | null | undefined, b: Rgba | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.every((v, k) => Object.is(v, b[k]));
}
