/** The rows of a folder (D61 F5): its own, and the line after its cells that adds to it. */

import { rowArrowKey, rowDeleteKey } from './keys.js';
import { keepFocus, label } from './elements.js';
import { isStyleField } from './styles.js';
import { folderWhat } from './rows.js';
import { folderCount, folderOf, folderTitle, isCollapsed, isFolderHidden } from '../folders.js';
import { diagnosticClass, severityPrefix } from './problems.js';
import { appendCodeSpans } from '../code.js';
import { actionSvg } from '../icons.js';
import type { RowStyles } from './styles.js';
import type { RowDrag } from './drag.js';
import type { RowArrowAction } from './keys.js';
import type { Inserter } from './inserter.js';
import type { FolderRow, ListView } from './rows.js';
import type { FolderEntry } from '../folders.js';
import type { Deletion } from './deletion.js';
import type { CellsEditor } from './editor.js';
import type { CellDef, DiagnosticLike } from './document.js';

export interface FolderRows {
  /** The rows of the folder `key`, to be put in the list and rendered. */
  make(key: string): FolderRow;
  render(
    view: FolderRow,
    folder: FolderEntry,
    diagnostics: ReturnType<CellsEditor['diagnostics']>
  ): void;
}

export function createFolderRows({
  editor,
  ui,
  folders,
  shownKeys,
  focusRow,
  focusClosed,
  focusHandle,
  focusAdd,
  drag,
  styles,
  deletion,
  inserter,
  addBelowKey,
  arrowAct,
  appendActions,
  isTyping,
}: Pick<
  ListView,
  | 'editor'
  | 'ui'
  | 'folders'
  | 'shownKeys'
  | 'focusRow'
  | 'focusClosed'
  | 'focusHandle'
  | 'focusAdd'
> & {
  drag: RowDrag;
  styles: RowStyles;
  deletion: Deletion;
  inserter: Inserter;
  /** Alt+Enter in the row: add a cell below it. */
  addBelowKey(key: string): (e: Event) => void;
  /** What an arrow key does to a row, with where the focus goes if it moved. */
  arrowAct(key: string, act: RowArrowAction, focusMoved: (key: string) => void): void;
  /** Put a problem's "Why?" after its message. */
  appendActions(p: HTMLElement, d: DiagnosticLike): void;
  /** Whether a cell's text is being typed in: no row changes height then (ticket 0618). */
  isTyping(): boolean;
}): FolderRows {
  /** The rows of a folder (D61 F5): its own, and the line that adds to it. */
  const make = (key: string): FolderRow => {
    const current = () => folderOf(editor.entries(), key);
    const el = ui.make('li', 'folder-row');
    el.dataset.folderKey = key;
    el.addEventListener('keydown', addBelowKey(key), true);

    const toggle = ui.make('button', 'folder-toggle');
    toggle.type = 'button';
    toggle.innerHTML = actionSvg('disclosure');
    toggle.addEventListener('click', () => {
      const f = current();
      if (f) editor.setCollapsed(key, !isCollapsed(f));
    });
    const handle = ui.make('button', 'cell-kind folder-handle');
    handle.type = 'button';
    handle.innerHTML = actionSvg('folder');
    const toggleShown = () => {
      const f = current();
      if (f) editor.setFolderHidden(key, !isFolderHidden(f));
    };
    handle.addEventListener('pointerdown', e => {
      const view = folders.get(key);
      if (view) view.dragged = false;
      drag.start(key, e);
    });
    // A click hides the folder or shows it, as on a cell's icon (ticket
    // 2681); the click that ends a drag does not.
    handle.addEventListener('click', () => {
      const view = folders.get(key);
      if (view?.dragged) view.dragged = false;
      else toggleShown();
    });
    for (const b of [toggle, handle])
      b.setAttribute(
        'aria-keyshortcuts',
        'Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowUp Alt+Shift+ArrowDown Alt+Enter Backspace Delete'
      );

    const title = ui.make('input', 'folder-title');
    title.type = 'text';
    title.placeholder = 'Folder';
    title.autocomplete = 'off';
    title.setAttribute('aria-label', 'Folder title');
    title.addEventListener('input', () => editor.renameFolder(key, title.value));
    title.addEventListener('blur', () => editor.flush());

    el.addEventListener('keydown', e => {
      if (e.defaultPrevented) return;
      const t = e.target;
      const closed = t === toggle || t === handle;
      // Escape steps out: to the folder's row, then to nothing (ticket 2523).
      if (e.key === 'Escape' && !e.isComposing && t !== title) {
        if (styles.isOpen(key) && isStyleField(t)) {
          e.preventDefault();
          t.blur();
          return;
        }
        if (styles.isOpen(key)) {
          // Its style panel first (ticket 2671).
          e.preventDefault();
          editor.flush();
          styles.close();
          if (!closed) toggle.focus({ preventScroll: true });
          return;
        }
        if (closed) {
          (t as HTMLElement).blur();
          return;
        }
        e.preventDefault();
        toggle.focus();
        return;
      }
      if (!closed && t !== title) return;
      if (t === title && (e.key === 'Enter' || e.key === 'Escape') && !e.isComposing) {
        e.preventDefault();
        toggle.focus();
        return;
      }
      inserter.openByKey(key, e, closed);
      // A one-line title has no line above or below, so ↑ and ↓ leave it.
      const arrow = rowArrowKey(e, closed ? 'closed' : { atStart: true, atEnd: true });
      // With its title empty a folder goes by key only when it holds nothing.
      const empty = t === title && title.value === '' && current()?.cells.length === 0;
      const del = rowDeleteKey(e, closed ? 'closed' : empty ? 'empty' : null);
      if (!arrow && !del) return;
      e.preventDefault();
      if (arrow) arrowAct(key, arrow, t === handle ? focusHandle : focusClosed);
      else if (del && !e.repeat) deletion.ask(key, { toward: del.toward, open: !closed });
    });

    const count = ui.make('span', 'folder-count');
    const mark = ui.make('button', 'folder-mark');
    mark.type = 'button';
    mark.addEventListener('click', () => {
      const { byCell } = editor.diagnostics();
      const first = current()?.cells.find(c => byCell.has(c.id));
      editor.setCollapsed(key, false);
      if (first) focusClosed(first.id);
    });

    const eye = ui.button('', '', toggleShown);
    const styleToggle = ui.button('', '', () => styles.toggleFolder(key));
    styleToggle.classList.add('cell-style-toggle');
    styleToggle.innerHTML = actionSvg('style');
    const ungroup = ui.button('', '', () => {
      const at = shownKeys().indexOf(key);
      editor.ungroup(key);
      const keys = shownKeys();
      if (keys.length === 0) focusAdd();
      else focusHandle(keys[Math.min(at, keys.length - 1)]);
    });
    ungroup.innerHTML = actionSvg('ungroup');
    const del = ui.button('', '', () => deletion.ask(key));
    del.classList.add('cell-delete');
    del.innerHTML = actionSvg('delete');
    const actions = ui.make('div', 'cell-actions folder-actions');
    actions.setAttribute('role', 'group');
    actions.append(eye, styleToggle, ungroup, del);
    for (const b of [eye, styleToggle, ungroup, del]) b.classList.add('cell-action');

    const problems = ui.make('div', 'cell-problems folder-problems');
    const head = ui.make('div', 'folder-head');
    head.append(toggle, handle, title, count, mark, actions);
    el.append(head, problems);

    const end = ui.make('li', 'folder-end');
    const adder = (text: string, cell: Partial<CellDef>) => {
      const b = ui.button(text, text, () =>
        focusRow(editor.add({ folder: key, index: current()?.cells.length ?? 0 }, cell))
      );
      b.classList.add('add-cell');
      return b;
    };
    const addCell = adder('+ Add cell', {});
    const addNote = adder('+ Add note', { text: '' });
    end.append(addCell, addNote);
    end.addEventListener('mousedown', keepFocus);
    return {
      el,
      dragged: false,
      toggle,
      handle,
      title,
      count,
      mark,
      eye,
      styleToggle,
      ungroup,
      del,
      problems,
      end,
      addCell,
      addNote,
    };
  };

  const render = (
    view: FolderRow,
    f: FolderEntry,
    { byCell, byFolder }: ReturnType<CellsEditor['diagnostics']>
  ) => {
    const open = !isCollapsed(f);
    const what = folderWhat(f);
    const count = folderCount(f.cells.length);
    view.toggle.setAttribute('aria-expanded', String(open));
    label(view.toggle, `${open ? 'Close' : 'Open'} ${what}`);
    const title = folderTitle(f);
    if (view.title.value !== title) view.title.value = title;
    view.count.textContent = count;

    // A closed folder never hides a problem.
    const bad = f.cells.filter(c => byCell.has(c.id));
    const error = bad.some(c => byCell.get(c.id)?.some(d => d.severity === 'error'));
    // Its row is marked as a cell's is, open or closed (ticket 2861).
    const warning = bad.some(c => byCell.get(c.id)?.some(d => d.severity === 'warning'));
    view.el.classList.toggle('has-error', error);
    view.el.classList.toggle('has-warning', !error && warning);
    view.mark.hidden = open || bad.length === 0;
    view.mark.className = `folder-mark ${error ? 'error' : 'warning'}`;
    view.mark.textContent = String(bad.length);
    label(
      view.mark,
      `${folderCount(bad.length)} in ${what} with ${error ? 'an error' : 'a warning'}: go to the first`
    );

    const hidden = isFolderHidden(f);
    const state = hidden ? 'hidden' : 'shown';
    ui.setIcon(view.eye, actionSvg(state));
    view.eye.dataset.state = state;
    view.eye.setAttribute('aria-pressed', String(!hidden));
    label(view.eye, `${hidden ? 'Show' : 'Hide'} ${what}`);
    view.el.classList.toggle('is-hidden', hidden);
    view.handle.setAttribute('aria-label', `${what}, ${count}${hidden ? ', hidden' : ''}`);
    view.handle.setAttribute('aria-pressed', String(!hidden));
    view.handle.title =
      `Click to ${hidden ? 'show' : 'hide'} the folder; its cells keep their own setting. ` +
      'Drag to move the folder with its cells, or Alt+↑ / Alt+↓; Alt-drag or Alt+Shift+↑ / ↓ to copy';
    label(view.styleToggle, `Style of the cells in ${what}`);
    label(view.ungroup, `Ungroup ${what}: keep its cells`);
    label(view.del, `Delete ${what}${f.cells.length > 0 ? ' and its cells' : ''}`);
    label(view.addCell, `Add a cell at the end of ${what}`);
    label(view.addNote, `Add a note at the end of ${what}`);
    view.end.hidden = !open;

    // Ticket 0618: nothing here changes height while a cell is typed in.
    if (isTyping()) return;
    view.problems.replaceChildren(
      ...(byFolder.get(f.key) ?? []).map(d => {
        const p = ui.make('p', diagnosticClass(d));
        appendCodeSpans(p, `${severityPrefix(d)}${d.message}`);
        appendActions(p, d);
        return p;
      })
    );
    styles.renderFolder(view, f);
  };
  return { make, render };
}
