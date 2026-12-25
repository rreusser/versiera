/**
 * The keys pressed outside every row: with the focus on nothing, as after a
 * click in the plot, or on what is not the list. A row's own keys come first.
 */

import type { RowStyles } from './styles.js';
import type { MountCellsOptions } from './options.js';
import type { ListView } from './rows.js';
import { DELETE_EDITS, neighborRow, rowDeleteKey } from './keys.js';
import type { CellsEditor } from './editor.js';
import type { AfterDelete } from './deletion.js';

/**
 * The editor of each page that takes the keys pressed outside every
 * editor (`j`, `k`, `s`, Escape, Delete): the one last used, so that of
 * two on a page only one answers, and none before a reader has used one.
 */
const holders = new WeakMap<Document, CellsEditor>();

export interface PageKeys {
  /** This editor is the one in use: it answers from now on. */
  take(): void;
  /** The row the focus was last in, while it is there. */
  lastRow(): string | null;
  /** The focus went to a row. */
  entered(key: string): void;
  /** The row that was `at` in the list is gone, or was in the closed `folder` (`at` is -1). */
  leaveGap(at: number, folder: string | null): void;
  destroy(): void;
}

export function createPageKeys({
  doc,
  editor,
  root,
  list,
  rows,
  shownKeys,
  focusClosed,
  viewer,
  ownsPageKeys,
  styles,
  settings,
  askDelete,
}: Pick<ListView, 'doc' | 'editor' | 'root' | 'list' | 'rows' | 'shownKeys' | 'focusClosed'> &
  Pick<MountCellsOptions, 'viewer' | 'ownsPageKeys'> & {
    styles: Pick<RowStyles, 'isOpen' | 'close'>;
    /** Plot settings, which hides the cells unless it is a popover beside them. */
    settings: { isOpen(): boolean; popover: boolean; contains(target: Element | null): boolean };
    askDelete(id: string, after: AfterDelete): void;
  }): PageKeys {
  /** Ends every listener outside the list at `destroy`. */
  const life = new AbortController();
  const { signal } = life;
  const take = () => holders.set(doc, editor);
  const has = () => holders.get(doc) === editor;
  if (ownsPageKeys) take();
  for (const at of viewer ? [root, viewer] : [root])
    at.addEventListener('pointerdown', take, { capture: true, signal });
  root.addEventListener('focusin', take, { signal });
  // With the focus outside the list, as after a click in the plot, Escape
  // closes the panel too, and the next one clears the selection.
  const onEscape = (e: KeyboardEvent) => {
    if (!has() || e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    if (!styles.isOpen() || (settings.isOpen() && !settings.popover)) return;
    e.preventDefault();
    styles.close();
  };

  // Backspace / Delete ask to remove the selected cell wherever the focus is, as
  // after a click on its drawing (ticket 2687). A row's own keys come first.
  const onDelete = (e: KeyboardEvent) => {
    if (!has()) return;
    const id = editor.marked();
    const t = e.target as Element | null;
    // Plot settings in the list's place hides the cells; as a popover, only its own keys are its.
    const covered = settings.isOpen() && (!settings.popover || settings.contains(t));
    if (e.defaultPrevented || e.repeat || covered || id === null || !t?.closest) return;
    if (t.closest(DELETE_EDITS) || list.getClientRects().length === 0) return;
    const act = rowDeleteKey(e, 'closed');
    if (!act) return;
    e.preventDefault();
    askDelete(id, list.contains(t) ? { toward: act.toward, open: false } : 'stay');
  };

  // The row the focus was last in. With the focus on nothing, as after
  // Escape on a row, `j` and `k` go on from it: to the row below or above
  // it, and to the row itself if it has no such neighbor. Once a row is
  // deleted they go on from where it was (ticket 2805): `j` to the row that
  // took its place, `k` to the one above. With neither, to the first row.
  let lastRow: string | null = null;
  let gap: { above?: string; below?: string } | null = null;

  /** The row that was `at` in the list is gone, or was in the closed `folder` (`at` is -1). */
  const leaveGap = (at: number, folder: string | null) => {
    const keys = shownKeys();
    lastRow = at < 0 ? folder : null;
    gap = at < 0 ? null : { above: keys[at - 1], below: keys[at] };
  };

  const onResume = (e: KeyboardEvent) => {
    if (!has() || (e.key !== 'j' && e.key !== 'k' && e.key !== 's')) return;
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const body = doc.body;
    if (doc.activeElement !== body && doc.activeElement !== null) return;
    if (settings.isOpen() || list.getClientRects().length === 0) return;
    // `s` with the focus on nothing, as after a click in the plot or (in
    // Safari, which focuses no pressed button) on the style button: the
    // style panel of the cell whose drawing is selected.
    if (e.key === 's') {
      const marked = editor.marked();
      const row = marked === null ? undefined : rows.get(marked);
      if (!row?.style || row.styleSlot.hidden) return;
      e.preventDefault();
      row.style.toggle.click();
      return;
    }
    const keys = shownKeys();
    if (keys.length === 0) return;
    const from = lastRow !== null && keys.includes(lastRow) ? lastRow : null;
    const beside = gap && (e.key === 'j' ? [gap.below, gap.above] : [gap.above, gap.below]);
    const next =
      from !== null
        ? (neighborRow(keys, from, e.key === 'j' ? 1 : -1) ?? from)
        : (beside?.find(k => k !== undefined && keys.includes(k)) ?? keys[0]);
    e.preventDefault();
    focusClosed(next);
  };

  for (const answer of [onEscape, onDelete, onResume])
    doc.addEventListener('keydown', answer, { signal });
  return {
    take,
    lastRow: () => lastRow,
    entered(key) {
      lastRow = key;
    },
    leaveGap,
    destroy() {
      life.abort();
      if (has()) holders.delete(doc);
    },
  };
}
