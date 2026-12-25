/**
 * The style panels of the rows (ticket 0416), a cell's own and the one a
 * folder has over its cells. At most one is open: that of the row the
 * reader is on (tickets 2671, 2679).
 */

import { panelId, scrollInPane, scrollersOf } from './elements.js';
import { isStatementError } from './problems.js';
import { folderWhat } from './rows.js';
import { folderOf } from '../folders.js';
import {
  cellStyleRows,
  createSectionsPanel,
  createStylePanel,
  notApplyingCount,
  styleSections,
} from '../style.js';
import { cellKind } from './document.js';
import { createSettingsPanel, hasSettings } from './settings.js';
import { actionSvg } from '../icons.js';
import type { MountCellsOptions } from './options.js';
import type { FolderRow, ListView, Row } from './rows.js';
import type { FolderEntry } from '../folders.js';
import type { Completions } from './completions.js';
import type { CellStyleInput, StyleSection, StyleSupport } from '../style.js';
import type { CellDef, DescriptionLike } from './document.js';

/**
 * Whether `t` is a field of a style panel that is typed in. Escape there
 * leaves the field first, with the panel still open; the next one, with
 * the focus on nothing, closes the panel (`createPageKeys`).
 */
export const isStyleField = (t: EventTarget | null): t is HTMLElement => {
  const el = t as Element | null;
  return (
    !!el?.closest?.('.cell-style, .cell-style-slot') &&
    el.matches(
      '[contenteditable]:not([contenteditable="false"]), textarea, select, ' +
        'input:not([type="checkbox"]):not([type="range"]):not([type="button"])'
    )
  );
};

export interface RowStyles {
  /** Whether the panel of a cell or a folder is open; with no key, any. */
  isOpen(key?: string): boolean;
  /** The folder's own button: open its panel, or close it. */
  toggleFolder(key: string): void;
  /** The reader closed the style editor: no row opens its panel until they open one. */
  close(): void;
  /** The reader is on the row of `key`, or on none. */
  follow(key: string | null): void;
  /** What the panel of a folder shows. */
  sectionsOf(folder: FolderEntry): StyleSection[];
  /** `typed`: the row's text is being edited, so only its settings are drawn again. */
  renderRow(row: Row, cell: CellDef, index: number, what: string, typed?: boolean): void;
  renderFolder(view: FolderRow, folder: FolderEntry): void;
}

export function createRowStyles({
  doc,
  editor,
  ui: { make },
  root,
  rows,
  folders,
  support,
  completions,
  measuredRanges,
  sliderScale,
  editorReadout,
  refreshProblems,
}: Pick<ListView, 'doc' | 'editor' | 'ui' | 'root' | 'rows' | 'folders'> &
  Pick<MountCellsOptions, 'measuredRanges' | 'sliderScale' | 'editorReadout'> & {
    /** The plot's display declarations; without them no row has a panel. */
    support: StyleSupport | undefined;
    completions: Completions;
    /** Draw a row's problems again: its panel no longer shows those of its settings. */
    refreshProblems(id: string): void;
  }): RowStyles {
  /** The cell or folder whose style panel is open, at most one; kept across a row being rebuilt. */
  const openStyles = new Set<string>();

  /** Whether the reader has the style editor open: it is, for each drawing they go to (ticket 2679). */
  let styling = false;

  /**
   * The plot's display as a cell inherits it: what the definition writes,
   * and under it the readout the editor gives every drawing (ticket 2868),
   * so that a cell's Readout row shows it and can turn it off.
   */
  const inheritedDisplay = (): unknown => {
    const written = editor.plotDisplay();
    const readout = editorReadout?.();
    if (readout === undefined) return written;
    if (written !== undefined && (typeof written !== 'object' || written === null)) return written;
    return { readout, ...(written as Record<string, unknown> | undefined) };
  };

  /** Each cell's description when it last drew, for `styleInput`. */
  const lastDrawn = new Map<string, DescriptionLike>();

  /**
   * What a cell's style rows are made from; `index` is its place in the flat
   * list. A cell in error draws nothing for now: its rows stay those of what
   * it last drew (ticket 2731).
   */
  const styleInput = (cell: CellDef, index: number, own: StyleSupport): CellStyleInput => {
    const now = editor.description(cell.id);
    if (now?.properties) lastDrawn.set(cell.id, now);
    const problems = editor.diagnostics().byCell.get(cell.id) ?? [];
    const lost = !now?.properties && problems.some(isStatementError);
    const before = lost ? lastDrawn.get(cell.id) : undefined;
    return {
      display: cell.display,
      plotDisplay: inheritedDisplay(),
      description: before ?? now,
      ...(lost && !before ? { undrawn: true } : {}),
      diagnostics: editor.allDiagnostics(),
      index,
      support: own,
      numbers: cell.numbers,
    };
  };

  /**
   * Escape steps out (ticket 2523): from a text box, a field or a button of
   * the row to the row, then from the row to nothing: that key goes on to
   * the page, which clears the plot's selection (`mountDeselect`). Enter on a selected
   * shader or empty note opens its text; the other kinds have their own.
   */
  const flushStyle = (row: Row) => {
    const pending = row.style?.pending;
    if (!row.style || !pending) return;
    row.style.pending = undefined;
    row.style.panel?.update(pending.rows, pending.label);
  };

  const applyStyleOpen = (row: Row, id: string) => {
    if (!row.style) return;
    const open = openStyles.has(id) && !row.styleSlot.hidden;
    if (open) flushStyle(row);
    row.style.box.hidden = !open;
    row.style.toggle.setAttribute('aria-expanded', String(open));
    row.el.classList.toggle('style-open', open);
  };

  /**
   * Close every style panel but the one of `keep`, a cell or a folder: the
   * panel is of the row the reader is on (ticket 2671). That row stays
   * where it is on the screen when a panel above it goes.
   */
  const closeStyles = (keep: string | null) => {
    const going = [...openStyles].filter(id => id !== keep);
    if (going.length === 0) return;
    const held = keep === null ? undefined : (rows.get(keep) ?? folders.get(keep))?.el;
    const before = held?.getBoundingClientRect().top ?? 0;
    for (const id of going) {
      openStyles.delete(id);
      const row = rows.get(id);
      if (row) applyStyleOpen(row, id);
      const folder = folders.get(id);
      const f = editor.entries().find(e => e.kind === 'folder' && e.key === id);
      if (folder && f?.kind === 'folder') renderFolderStyle(folder, f);
      // What the panel said of a setting still wrong is the rows' to say now.
      for (const c of f?.kind === 'folder' ? f.cells : row ? [{ id }] : []) refreshProblems(c.id);
    }
    if (!held) return;
    for (const s of scrollersOf(root)) {
      const moved = held.getBoundingClientRect().top - before;
      if (Math.abs(moved) < 1) break;
      s.scrollTop += moved;
    }
  };

  /**
   * The reader is on the row of `key`, or on none: its panel opens if the
   * style editor is open, and every other closes (ticket 2679). A folder's
   * opens from its own icon only.
   */
  const moveStyles = (key: string | null) => {
    closeStyles(key);
    const row = key === null ? undefined : rows.get(key);
    if (!styling || key === null || !row?.style || row.styleSlot.hidden) return;
    if (openStyles.has(key)) return;
    openStyles.add(key);
    applyStyleOpen(row, key);
    scrollInPane(row.el);
  };

  /**
   * The row's style panel (ticket 0416): a toggle in the corner slot
   * 0420 left, and the panel under the row's contents, collapsed by
   * default. Shown for a cell with any property to show. A row that
   * defines a written-out value has its settings there instead (ticket
   * 2861): its slider or checkbox, and whether it is editable.
   */
  const renderStyle = (row: Row, cell: CellDef, index: number, what: string, typed = false) => {
    const wasSettings = row.style?.settings !== undefined && !row.style.settings.element.hidden;
    // A row being typed in keeps its style panel as it was (ticket 0618).
    if (typed && !wasSettings && row.style) return;
    const styleRows =
      !support || row.type === 'note' ? [] : cellStyleRows(styleInput(cell, index, support));
    const settings =
      styleRows.length === 0 &&
      row.type === 'value' &&
      hasSettings(cell, editor.description(cell.id));
    if (typed && !settings && !wasSettings) return;
    row.styleSlot.hidden = styleRows.length === 0 && !settings;
    if (row.styleSlot.hidden && !row.style) return;
    const id = cell.id;
    if (!row.style) {
      const toggle = make('button', 'cell-button cell-action cell-style-toggle');
      toggle.type = 'button';
      // One icon for both panels: three sliders.
      toggle.innerHTML = actionSvg('style');
      const box = make('div', 'cell-style');
      box.id = panelId();
      toggle.setAttribute('aria-controls', box.id);
      toggle.addEventListener('click', () => {
        styling = !openStyles.has(id);
        if (styling) moveStyles(id);
        else closeStyles(null);
        // Safari gives a pressed button no focus, so the row is not yet the one selected.
        editor.select(id);
      });
      row.styleSlot.append(toggle);
      // After the corner actions, so Tab reaches the toggle before the
      // panel's fields; the CSS puts it in the content column.
      row.el.append(box);
      row.style = { toggle, box };
    }
    const { toggle, box } = row.style;
    if (styleRows.length > 0 && !row.style.panel && support) {
      row.style.panel = createStylePanel(doc, {
        label: `Style of ${what}`,
        support,
        set: (name, value, typing) =>
          name === 'numbers'
            ? editor.setNumbers(id, value)
            : editor.setDisplay(id, name, value, typing),
        flush: () => editor.flush(),
        names: property => completions(id, property),
        measured: () => measuredRanges?.(id) ?? Promise.resolve([]),
      });
      box.append(row.style.panel.element);
    }
    if (settings && !row.style.settings) {
      row.style.settings = createSettingsPanel(doc, editor, id, sliderScale);
      box.append(row.style.settings.element);
    }
    if (row.style.panel) row.style.panel.element.hidden = settings;
    if (row.style.settings) row.style.settings.element.hidden = !settings;
    if (settings) {
      const label = `Settings of ${what}`;
      row.style.pending = undefined;
      row.style.settings!.update(cell, label);
      toggle.classList.remove('has-notes');
      toggle.title = label;
      toggle.setAttribute('aria-label', label);
      applyStyleOpen(row, cell.id);
      return;
    }
    // A closed panel's fields wait until it opens (ticket 2725).
    row.style.pending = { rows: styleRows, label: `Style of ${what}` };
    if (openStyles.has(cell.id)) flushStyle(row);
    const ignored = notApplyingCount(styleRows);
    toggle.classList.toggle('has-notes', ignored > 0);
    const label =
      `Style of ${what}` +
      (ignored > 0 ? `: ${ignored} setting${ignored === 1 ? '' : 's'} not applied` : '');
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    applyStyleOpen(row, cell.id);
  };

  /**
   * The cells a folder's style panel is over: those that draw something
   * (D61 F6), or would but for a setting, which may be the one being
   * typed in that panel (ticket 2680).
   */
  const drawnCells = (f: FolderEntry): CellDef[] => {
    const { byCell } = editor.diagnostics();
    return f.cells.filter(
      c =>
        cellKind(c) !== 'note' &&
        (editor.description(c.id)?.drawnAs ?? null) !== null &&
        !(byCell.get(c.id) ?? []).some(isStatementError)
    );
  };

  /** What the style panel of a folder shows. */
  const folderSections = (f: FolderEntry): StyleSection[] => {
    if (!support) return [];
    const all = editor.cells();
    return styleSections(
      drawnCells(f).map(c => ({ id: c.id, input: styleInput(c, all.indexOf(c), support) }))
    );
  };

  const renderFolderStyle = (view: FolderRow, f: FolderEntry) => {
    view.styleToggle.hidden = !support;
    if (!support) return;
    const cells = drawnCells(f);
    view.styleToggle.disabled = cells.length === 0;
    const open = openStyles.has(f.key) && cells.length > 0;
    view.styleToggle.setAttribute('aria-expanded', String(open));
    view.el.classList.toggle('style-open', open);
    if (view.style) view.style.box.hidden = !open;
    if (!open) return;
    if (!view.style) {
      const box = make('div', 'cell-style');
      box.id = panelId();
      view.styleToggle.setAttribute('aria-controls', box.id);
      const panel = createSectionsPanel(doc, {
        label: '',
        support,
        write: (writes, typing) => editor.setDisplays(writes, typing),
        flush: () => editor.flush(),
      });
      box.append(panel.element);
      view.el.append(box);
      view.style = { box, panel };
    }
    view.style.panel.update(folderSections(f), `Style of the cells in ${folderWhat(f)}`);
  };

  return {
    isOpen: key => (key === undefined ? openStyles.size > 0 : openStyles.has(key)),
    toggleFolder(key) {
      styling = !openStyles.has(key);
      if (styling) openStyles.add(key);
      closeStyles(styling ? key : null);
      const view = folders.get(key);
      const folder = folderOf(editor.entries(), key);
      if (folder && view) renderFolderStyle(view, folder);
      if (styling && view) scrollInPane(view.el);
    },
    close() {
      styling = false;
      closeStyles(null);
    },
    follow: moveStyles,
    sectionsOf: folderSections,
    renderRow: renderStyle,
    renderFolder: renderFolderStyle,
  };
}
