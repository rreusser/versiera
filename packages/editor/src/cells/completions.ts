/**
 * What the completion list of a field holds (D63 S5, ticket 2537): the
 * plot's names in scope there with what each is now, then the library's,
 * or the `@` names of the place.
 */

import { booleanDefinition, isCheckboxCell, literalDefinition } from './document.js';
import { NAME_GROUPS, atItems, nameItems, shownNumber } from '../complete.js';
import type { MountCellsOptions } from './options.js';
import type { CellsEditor } from './editor.js';
import type { AtPlace, CompletionItems, ScopeNameLike } from '../complete.js';

type Names = Pick<MountCellsOptions, 'systemValues' | 'systemNames' | 'scope' | 'libraryNames'>;

/** The list for a field of a cell: its formula, or the expression of a display property. */
export type Completions = (cellId?: string, property?: string) => CompletionItems | undefined;

export function createCompletions(editor: CellsEditor, options: Names): Completions {
  const systemValues = () => options.systemValues?.() ?? {};

  /** Where a cell's field is, for the `@` list (D63 S4): whether it draws, and draws a collection. */
  const atPlace = (id: string, display: boolean): AtPlace => {
    const d = editor.description(id);
    return {
      display,
      draws: Boolean(d?.drawnAs),
      collection: d?.collection !== undefined,
    };
  };

  /** What the list says of a name a cell defines: what it is, and its value now. */
  const aboutName = ({ name, cellId }: ScopeNameLike): { description: string; value: string } => {
    const cell = editor.cells().find(c => c.id === cellId);
    const text = cell?.value ?? '';
    const flag = booleanDefinition(text);
    if (flag) {
      const description = cell && isCheckboxCell(cell) ? 'a checkbox' : 'a constant';
      return { description, value: String(editor.checkboxValue(name) ?? flag.value) };
    }
    const literal = literalDefinition(text);
    if (literal) {
      const description = cell?.slider ? 'a slider' : 'a constant';
      return { description, value: shownNumber(editor.sliderValue(name) ?? literal.value) };
    }
    const right = /^[^=]*:=\s*(.*)$/s.exec(text)?.[1] ?? '';
    // One name of `(a, b) := …` is a part of what is written there.
    const part = /^\s*\(/.test(text);
    return {
      description: part ? 'a part of a value' : (editor.description(cellId ?? '')?.type ?? ''),
      value: !part && right.length <= 24 ? right : '',
    };
  };

  /** The list for a field of `cellId`: its formula, or the expression of `property` (D63 S5, ticket 2537). */
  const completions = (cellId?: string, property?: string): CompletionItems | undefined => {
    const { systemNames, scope, libraryNames } = options;
    if (!systemNames) return undefined;
    return (query, text) => {
      // The plot's own `display` applies to drawings of every kind.
      const place: AtPlace =
        cellId === undefined
          ? { display: true, draws: true, collection: true }
          : atPlace(cellId, property !== undefined);
      if (query.system) return atItems(systemNames, place, systemValues());
      const names = scope?.({ cellId, property, text, offset: query.from });
      if (!names) return [];
      const items = nameItems(names, libraryNames?.() ?? [], aboutName);
      if (cellId === undefined || property === undefined || !place.draws) return items;
      // Two names only a drawing's display expressions read.
      const states = [
        { name: 'selected', description: 'whether this drawing is selected' },
        ...(/^points?\b/.test(editor.description(cellId)?.drawnAs ?? '')
          ? [{ name: 'draggable', description: 'whether this point can be dragged' }]
          : []),
      ].filter(n => !names.some(m => m.name === n.name));
      return [...states.map(n => ({ ...n, group: NAME_GROUPS.own, value: '' })), ...items];
    };
  };
  return completions;
}
