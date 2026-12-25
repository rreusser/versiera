/** Deleting a row: the popup that asks, where the focus goes, and Undo. */

import { keepFocus } from './elements.js';
import { folderWhat } from './rows.js';
import { folderCount, folderOf, placeOf } from '../folders.js';
import { cellLabel } from './document.js';
import type { PageKeys } from './page-keys.js';
import type { ListView } from './rows.js';

/**
 * Where the focus goes after a deletion: to the neighbor `toward` which the
 * key points, open or closed; or it stays where it is.
 */
export type AfterDelete = { toward: -1 | 1; open: boolean } | 'stay';

export interface Deletion {
  /** "Deleted k." and its Undo. */
  readonly undoBar: HTMLElement;
  /** Ask before deleting a row, or take the question back. */
  ask(id: string, after?: AfterDelete): void;
  /** Delete a row left with nothing written in it; whether it went. */
  dropIfBlank(id: string, area: HTMLTextAreaElement): boolean;
  destroy(): void;
}

export function createDeletion({
  doc,
  editor,
  ui: { make, button },
  rows,
  folders,
  shownKeys,
  focusRow,
  focusClosed,
  focusHandle,
  focusAdd,
  announce,
  keys,
}: Pick<
  ListView,
  | 'doc'
  | 'editor'
  | 'ui'
  | 'rows'
  | 'folders'
  | 'shownKeys'
  | 'focusRow'
  | 'focusClosed'
  | 'focusHandle'
  | 'focusAdd'
  | 'announce'
> & { keys: Pick<PageKeys, 'lastRow' | 'leaveGap'> }): Deletion {
  // Undo for a deletion (ticket 0420): a deletion is one click on a
  // small chip, so it can be taken back. The line is a live region, so
  // a screen reader hears "Deleted k."; it stays until the next edit
  // (no timeout to race).
  const undoBar = make('div', 'cell-undo');
  undoBar.setAttribute('role', 'status');

  const undoText = make('span', 'cell-undo-text');

  const undoButton = button('Undo', 'Put back what was deleted', () => undoAction?.());
  undoButton.classList.add('cell-undo-button');
  undoButton.hidden = true;
  undoBar.append(undoText, undoButton);

  let undoAction: (() => void) | null = null;

  const showUndo = (message: string, action: (() => void) | null) => {
    undoText.textContent = message;
    undoButton.hidden = action === null;
    undoAction = action
      ? () => {
          showUndo('', null);
          action();
        }
      : null;
  };

  // Any later edit makes the deletion final; `deleteRow` shows the bar after its own edit.
  const offUndo = editor.onDefinition(() => showUndo('', null));

  /**
   * A row whose text box is left holding only whitespace goes (ticket
   * 2544): a statement, a note or a shader with nothing written. Only
   * when focus has left it: a window losing focus keeps it. One with a
   * slider or a style of its own offers Undo, as deleting it would.
   */
  const dropIfBlank = (id: string, area: HTMLTextAreaElement): boolean => {
    if (area.value.trim() !== '' || doc.activeElement === area) return false;
    const cell = editor.cells().find(c => c.id === id);
    if (!cell) return false;
    const place = placeOf(editor.entries(), id);
    const kept = cell.slider !== undefined || cell.display !== undefined;
    const at = shownKeys().indexOf(id);
    const out = editor.remove(id);
    if (!out) return false;
    // Unless the focus is in another row already.
    if (keys.lastRow() === id) keys.leaveGap(at, place?.folder ?? null);
    if (kept && place) {
      showUndo('Deleted an empty cell.', () => {
        editor.add(place, out.cell);
        focusHandle(id);
      });
    }
    return true;
  };

  /** What deleting a row deletes, in words: `cell 3`, or a folder and its cells. */
  const whatGoes = (id: string): string => {
    const folder = folderOf(editor.entries(), id);
    if (!folder) {
      const cells = editor.cells();
      return cellLabel(
        cells,
        cells.findIndex(c => c.id === id)
      );
    }
    const n = folder.cells.length;
    return `${folderWhat(folder)}${n > 0 ? ` and its ${folderCount(n)}` : ''}`;
  };

  /** The popup that asks before a row is deleted, while it is open. */
  let asking: { id: string; close(): void } | null = null;
  /** Ends every listener on the document at `destroy`. */
  const life = new AbortController();
  const { signal } = life;

  /**
   * Ask before deleting a row (ticket 2692): a popup at its ×, where Enter
   * or a click deletes. The focus stays where it is, since a blank cell
   * goes when its text box loses it, so the popup takes the keys first:
   * Escape closes it, more Backspaces do nothing, and any other key closes
   * it and is typed. `after` says where the focus goes. Asked again, it closes.
   */
  const askDelete = (id: string, after?: AfterDelete) => {
    const again = asking?.id === id;
    asking?.close();
    if (again) return;
    // A row in a closed folder is not shown: the folder's shows the popup.
    const inside = rows.get(id)?.el.hidden ? placeOf(editor.entries(), id)?.folder : undefined;
    const row = inside != null ? folders.get(inside)?.el : (rows.get(id) ?? folders.get(id))?.el;
    if (!row) return;
    const what = whatGoes(id);
    const popup = make('div', 'delete-popup');
    const confirm = button('', `Delete ${what} (Enter)`, () => {
      close();
      deleteRow(id, after);
    });
    confirm.append(`Delete ${what}`, make('kbd', undefined, '↵'));
    confirm.tabIndex = -1;
    popup.append(confirm);
    popup.addEventListener('mousedown', keepFocus);
    const onKey = (e: KeyboardEvent) => {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      const enter = e.key === 'Enter';
      if (!enter && e.key !== 'Escape' && e.key !== 'Backspace' && e.key !== 'Delete') {
        close();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') close();
      if (!enter || e.repeat) return;
      confirm.click();
      // Enter still held would act on the row the focus went to.
      const held = (k: KeyboardEvent) => {
        if (k.key === 'Enter' && k.repeat) {
          k.preventDefault();
          k.stopPropagation();
        } else doc.removeEventListener('keydown', held, true);
      };
      doc.addEventListener('keydown', held, { capture: true, signal });
    };
    const onPress = (e: Event) => {
      const t = e.target as Element | null;
      // The row's own × closes it by its click.
      if (!t || popup.contains(t) || (row.contains(t) && t.closest('.cell-delete'))) return;
      close();
    };
    const close = () => {
      asking = null;
      popup.remove();
      row.classList.remove('is-deleting');
      doc.removeEventListener('keydown', onKey, true);
      doc.removeEventListener('pointerdown', onPress, true);
    };
    asking = { id, close };
    row.classList.add('is-deleting');
    row.append(popup);
    doc.addEventListener('keydown', onKey, { capture: true, signal });
    doc.addEventListener('pointerdown', onPress, { capture: true, signal });
    popup.scrollIntoView({ block: 'nearest' });
    announce(`Delete ${what}? Enter deletes, Escape keeps.`);
  };

  /**
   * Delete a row, offer Undo, and put focus where the row
   * was: on the next row's icon, else the previous one's, else on
   * "+ Add cell", so a keyboard user is never dropped to the page. With
   * `'stay'` the focus is left where it is, and no other row is selected.
   * A folder goes with its cells.
   */
  const deleteRow = (id: string, after?: AfterDelete) => {
    const entries = editor.entries();
    const folder = folderOf(entries, id);
    const place = placeOf(entries, id);
    if (!place) return;
    const at = shownKeys().indexOf(id);
    const what = whatGoes(id);
    let undo: () => void;
    if (folder) {
      const out = editor.removeFolder(id);
      if (!out) return;
      undo = () => editor.restoreFolder(out.folder, out.index);
    } else {
      const out = editor.remove(id);
      if (!out) return;
      undo = () => editor.add(place, out.cell);
    }
    const left = shownKeys();
    keys.leaveGap(at, place.folder);
    if (after === 'stay') {
      // Ticket 2687: selected in the plot, where the focus still is.
    } else if (after) {
      // Ticket 1961: the neighbor the key points to, else the other one,
      // in the state the key left: open with the caret at the near end, or closed.
      const [above, below] = [left[at - 1], left[at]];
      const next = after.toward < 0 ? (above ?? below) : (below ?? above);
      if (next === undefined) focusAdd();
      else if (after.open && rows.has(next)) {
        focusRow(next);
        const input = rows.get(next)?.input;
        const end = after.toward < 0 ? (input?.value.length ?? 0) : 0;
        input?.setSelectionRange(end, end);
      } else focusClosed(next);
    } else if (left.length === 0) focusAdd();
    else focusHandle(left[Math.min(at, left.length - 1)]);
    showUndo(`Deleted ${what}.`, () => {
      undo();
      focusHandle(id);
    });
  };

  return {
    undoBar,
    ask: askDelete,
    dropIfBlank,
    destroy() {
      asking?.close();
      life.abort();
      offUndo();
    },
  };
}
