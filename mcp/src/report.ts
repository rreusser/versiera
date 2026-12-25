/** Diagnostics as text for a model: what is wrong, where, and the text that fixes it. */
import { applyFix, type Diagnostic } from '../../packages/plot/dist/main.js';
import { flattenCells, identifyCells } from '../../packages/plot/dist/internals.js';
import type { Definition } from './plot-input.ts';

type CellLike = { id?: string; value?: string; shader?: string; display?: Record<string, unknown> };

/** The definition's cells by id, numbered as the plot numbers them. */
export function cellsById(definition: Definition): Map<string, CellLike> {
  const cells = Array.isArray(definition.cells) ? definition.cells : [];
  const flat = flattenCells(cells as never[]) as unknown as CellLike[];
  const objects = flat.map(c => (typeof c === 'object' && c !== null ? c : {}));
  return new Map(identifyCells(objects).map(c => [c.id, c as CellLike]));
}

/** The text the diagnostic's range is in. */
function sourceOf(d: Diagnostic, cell: CellLike | undefined): string | undefined {
  if (!cell) return undefined;
  const at = d.path?.indexOf('display') ?? -1;
  const text = at >= 0 ? cell.display?.[String(d.path![at + 1])] : (cell.value ?? cell.shader);
  return typeof text === 'string' ? text : undefined;
}

function line(d: Diagnostic, definition: Definition, cells: Map<string, CellLike>): string {
  const cell = d.cellId === undefined ? undefined : cells.get(d.cellId);
  const source = sourceOf(d, cell);
  const where = [d.cellId, d.path?.join('.')].filter(Boolean).join(' ') || 'definition';
  const out = [`${d.severity} in ${where}: ${d.message}`];
  if (source !== undefined && source.length <= 200) out.push(`  in: ${source}`);
  if (source !== undefined && d.range && d.range[1] > d.range[0])
    out.push(`  at: ${source.slice(...d.range)}`);
  d.fixes?.forEach((fix, i) => {
    const fixed = fix.addCell
      ? `add the cell ${JSON.stringify(fix.addCell)}`
      : sourceOf(d, cellsById(applyFix(definition, d, i)).get(d.cellId ?? ''));
    out.push(`  fix: ${fix.title}${fixed === undefined ? '' : ` → ${fixed}`}`);
  });
  if (d.docs) out.push(`  docs: ${d.docs.page}${d.docs.id ? `#${d.docs.id}` : ''}`);
  return out.join('\n');
}

/** Errors first, then warnings; `info` only says what is drawn, which `drawn` lists. */
export function report(diagnostics: readonly Diagnostic[], definition: Definition): string {
  const cells = cellsById(definition);
  const lines = (['error', 'warning'] as const).flatMap(severity =>
    diagnostics.filter(d => d.severity === severity).map(d => line(d, definition, cells))
  );
  return lines.length === 0 ? 'No errors or warnings.' : lines.join('\n');
}

/** What the person has on screen that the file does not say. */
export function differences(file: Definition, screen: Definition): string[] {
  const before = [...cellsById(file).values()];
  return [...cellsById(screen)].flatMap(([id, cell], i) => {
    const [now, was] = [cell, before[i]].map(c => c?.value ?? c?.shader);
    return now === was || now === undefined
      ? []
      : [`${id}: \`${now}\` on screen${was === undefined ? '' : `, \`${was}\` in the file`}`];
  });
}
