/**
 * The cell-list editor (ticket 0046, D24, D25, D28): one row per cell,
 * each with an expression input, the cell's diagnostics shown beneath
 * it (with the offending source range underlined), and a slider for a
 * cell declared as one.
 *
 * Like the JSON editor it imports nothing from the viewer or
 * `@versiera/*`. It has two outputs:
 *
 * - `onDefinition` — a whole new definition, for structural edits
 *   (typing, adding, deleting, reordering, upgrading a constant to a
 *   slider or back, changing a slider's range). A page sends it to
 *   `set` (D28: `set` is full replacement).
 * - `onValue` — a slider moved, or its number was typed. A page sends
 *   it to `setValue`; the definition is not resent. The slider cell's
 *   text follows the value (`k := 2.3`, ticket 0375), so the statement
 *   never disagrees with the plot, and the editor's document is what the
 *   viewer's `snapshot()` (D28 §4) would give.
 *
 * Inputs come back through `setDiagnostics`, `setDescriptions`,
 * `setSliderValue` and `follow`, using structural types only.
 *
 * `createCellsEditor` (`cells/editor.ts`) is the headless editor (state,
 * actions, events); `mountCellsEditor`, here, renders it into an element.
 * It makes the rows of the cells and draws them, and hands what acts on the
 * list to parts of their own in `cells/`, each with a narrow view of it
 * (`ListView`) and, when it listens to the document, a `destroy`: dragging, the
 * inserter, deletion, the page's keys, the style panels and folders' rows.
 */

import { createSliderRow } from './cells/slider-row.js';
import { createRowStyles, isStyleField } from './cells/styles.js';
import { createRowDrag } from './cells/drag.js';
import { createPageKeys } from './cells/page-keys.js';
import { createInserter } from './cells/inserter.js';
import { createFolderRows } from './cells/folder-rows.js';
import { createDeletion } from './cells/deletion.js';
import { createCompletions } from './cells/completions.js';
import type { MountCellsOptions } from './cells/options.js';
import { folderWhat } from './cells/rows.js';
import {
  fitShader,
  fitText,
  scrollInPane,
  scrollersOf,
  showMark,
  sizesItself,
  whyLink,
  createElements,
  keepFocus,
  label,
} from './cells/elements.js';
import {
  TYPING_PAUSE_MS,
  caretAfter,
  diagnosticClass,
  diagnosticPlace,
  displayKeyOf,
  excerptLines,
  isStatementError,
  markRange,
  problemsKey,
  severityPrefix,
  typingProblems,
  withoutLeadQuote,
} from './cells/problems.js';
import type { RowArrowAction, RowFocus, TipEvent } from './cells/keys.js';
import {
  NEW_SHADER,
  cellKind,
  cellLabel,
  isHidden,
  isRecord,
  literalDefinition,
} from './cells/document.js';
import type { KindInfo } from './cells/describe.js';
import type { FolderRow, Row, ListView } from './cells/rows.js';
import {
  DRAWING_ICON_SET,
  canHide,
  definedNames,
  formulaFor,
  kindInfo,
  valueLine,
} from './cells/describe.js';
import { neighborRow, rowArrowKey, rowDeleteKey, tipAfter } from './cells/keys.js';
import type { CellsEditor } from './cells/editor.js';
import type { CellDef, DiagnosticLike } from './cells/document.js';
import { actionSvg, iconSvg } from './icons.js';
import { offsetAtPoint } from './note.js';
import {
  folderOf,
  folderTitle,
  isCollapsed,
  isFolderHidden,
  placeOf,
  visibleKeys,
  type FolderEntry,
  type Place,
} from './folders.js';
import { createPlotSettings } from './plot-settings.js';
import { appendCodeSpans, newLineAt } from './code.js';
import { attachCompletion, fieldTarget } from './complete.js';

export {
  valueLine,
  controlsOff,
  formulaFor,
  kindInfo,
  canHide,
  type KindInfo,
} from './cells/describe.js';
export {
  literalDefinition,
  booleanDefinition,
  isCheckboxCell,
  withBoolean,
  withLiteral,
  formatNumber,
  formatReadout,
  sliderStatementValue,
  sliderRange,
  sliderSpan,
  sliderShare,
  sliderValueAtShare,
  withLogScale,
  sliderScaleFor,
  isLogTransform,
  SLIDER_TRANSFORMS,
  type SliderSpan,
  type SliderScaleLike,
  type SliderScaleOf,
  freshId,
  definedName,
  cellLabel,
  toDocument,
  writtenDocument,
  NEW_SHADER,
  cellKind,
  isHidden,
  withProperty,
  type SliderDecl,
  type CellDef,
  type CellsDocument,
  type WrittenCell,
  type WrittenDocument,
  type DiagnosticLike,
  type DocsLike,
  type FixLike,
  type DescriptionLike,
  type Typing,
  type CellKind,
} from './cells/document.js';
export { type CompletionPlace, type MountCellsOptions } from './cells/options.js';
export { createCellsEditor, type CellsEditorOptions, type CellsEditor } from './cells/editor.js';
export { createSliderMain, whyLink, type SliderMain } from './cells/elements.js';
export {
  tipAfter,
  rowArrowKey,
  neighborRow,
  rowDeleteKey,
  type TipEvent,
  type RowKey,
  type RowFocus,
  type RowArrowAction,
} from './cells/keys.js';
export {
  diagnosticPlace,
  caretAfter,
  diagnosticClass,
  severityPrefix,
  displayKeyOf,
  isStatementError,
  diagnosticsByCell,
  markRange,
  withoutLeadQuote,
  excerptLines,
  TYPING_PAUSE_MS,
  problemsKey,
  typingProblems,
} from './cells/problems.js';

export interface MountedCellsEditor {
  readonly editor: CellsEditor;
  readonly element: HTMLElement;
  /** Plot settings (ticket 2524 §3), when the page passed `style.plotStyle`; else null. */
  readonly settings: PlotSettingsHandle | null;
  destroy(): void;
}

/** The page's hold on Plot settings: its toolbar button opens and closes it. */
export interface PlotSettingsHandle {
  readonly element: HTMLElement;
  /** Where the panel's first section puts what leads it (the theme picker). */
  readonly lead: HTMLElement;
  isOpen(): boolean;
  /** Open it in place of the cell list, or close it, back to the list where it was. */
  show(open: boolean): void;
  /**
   * Called on each open and close, with whether focus was in the panel
   * (to put it back on the button that opened it); returns its unsubscribe.
   */
  onToggle(cb: (open: boolean, hadFocus: boolean) => void): () => void;
}

/** Render `editor` into `el` and keep it in sync. */
export function mountCellsEditor(
  el: HTMLElement,
  editor: CellsEditor,
  options: MountCellsOptions = {}
): MountedCellsEditor {
  const doc = el.ownerDocument;
  const typeset =
    options.typeset ??
    ((node: HTMLElement, tex: string) => {
      node.textContent = tex;
    });
  const renderNote =
    options.renderNote ??
    ((node: HTMLElement, text: string) => {
      node.textContent = text;
    });
  const ui = createElements(doc);
  const { make, button } = ui;
  const completions = createCompletions(editor, options);

  const root = make('div', 'cells-editor');
  const list = make('ol', 'cells');
  const other = make('div', 'diagnostics');
  other.setAttribute('role', 'status');
  /**
   * The adders put a cell below the row the reader is on (ticket 2688):
   * the focused one, else the selected one, else at the end. An empty row
   * goes when it is left, so the new one takes its place.
   */
  const addHere = (cell?: Partial<CellDef>) => {
    editor.flush();
    const active = doc.activeElement;
    const key = (list.contains(active) ? keyAt(active) : null) ?? editor.marked();
    const input = key === null ? undefined : rows.get(key)?.input;
    const blank = input !== undefined && input === active && input.value.trim() === '';
    const place = key === null ? null : blank ? placeOf(editor.entries(), key) : placeBelow(key);
    focusRow(editor.add(place ?? undefined, cell));
  };
  const addButton = button('+ Add cell', 'Add a cell below the selected one, or at the end', () => {
    addHere();
  });
  addButton.classList.add('add-cell');
  // A note (`{ id, text }`, D27): prose among the cells; the viewer ignores it.
  const addNote = button('+ Add note', 'Add a note below the selected cell, or at the end', () => {
    addHere({ text: '' });
  });
  addNote.classList.add('add-cell');
  // A shader (`{ id, shader }`, D31): one that draws, for the reader to change.
  const addShader = button(
    '+ Add shader',
    'Add a WGSL shader below the selected cell, or at the end',
    () => {
      addHere({ shader: NEW_SHADER });
    }
  );
  addShader.classList.add('add-cell');
  const addFolder = button('+ Add folder', 'Add a folder at the end', () => {
    folders.get(editor.addFolder())?.title.focus();
  });
  addFolder.classList.add('add-cell');
  const adders = make('div', 'cell-adders');
  adders.append(addButton, addNote, addShader, addFolder);
  adders.addEventListener('mousedown', keepFocus);
  /** Gives each row's tooltip a page-unique id for `aria-describedby`. */
  let tipSerial = 0;
  // What a screen reader hears after a move.
  const live = make('div', 'visually-hidden');
  live.setAttribute('aria-live', 'polite');

  const support = options.style;
  // Plot settings (ticket 2524 §3): the view, the style and the
  // plot-level `display` in one panel that takes the cell list's place.
  // Opening it is not an edit; the page's toolbar has its button.
  const plotSupport = support?.plotStyle;
  const cellsView = make('div', 'cells-view');
  let settingsOpen = false;
  /** Where the list was scrolled when the panel opened, by scroller. */
  let scrolled: [Element, number][] = [];
  const settingsListeners = new Set<(open: boolean, hadFocus: boolean) => void>();
  const settings =
    support && plotSupport
      ? createPlotSettings(doc, {
          support: { ...support, plotStyle: plotSupport },
          setView: (patch, typing) => editor.setView(patch, typing),
          setStyle: (path, value, typing) => editor.setStyle(path, value, typing),
          replaceStyle: style => editor.replaceStyle(style),
          setPlotDisplay: (name, value, typing) => editor.setPlotDisplay(name, value, typing),
          flush: () => editor.flush(),
          currentView: options.currentView,
          names: () => completions(),
          close: () => showSettings(false),
          popover: options.settingsHost !== undefined,
        })
      : null;
  if (settings) {
    settings.element.hidden = true;
    // Escape closes it when focus is inside it, unless a field or a menu took the key.
    settings.element.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      showSettings(false);
    });
  }
  const showSettings = (open: boolean) => {
    if (!settings || open === settingsOpen) return;
    pageKeys.take();
    const hadFocus = settings.element.contains(doc.activeElement);
    const popover = options.settingsHost !== undefined;
    if (open) {
      if (!popover) scrolled = scrollersOf(root).map(s => [s, s.scrollTop]);
      editor.flush();
    }
    settingsOpen = open;
    settings.element.hidden = !open;
    // A popover leaves the cells in place.
    if (!popover) cellsView.hidden = open;
    root.classList.toggle('settings-open', open);
    if (open) {
      renderSettings();
      settings.back.focus({ preventScroll: true });
      // Its head in view: the list may have been scrolled far down.
      if (!popover && root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' });
    } else {
      // The list where it was (ticket 2524 §3).
      for (const [s, top] of scrolled) s.scrollTop = top;
      scrolled = [];
    }
    for (const cb of settingsListeners) cb(open, hadFocus);
  };

  if (settings && options.settingsHost) options.settingsHost.append(settings.element);
  root.append(
    ...(settings && !options.settingsHost ? [settings.element] : []),
    cellsView,
    other,
    live
  );
  el.appendChild(root);

  const rows = new Map<string, Row>();
  const folders = new Map<string, FolderRow>();
  /** The rows shown, cells and folders, for moving between them. */
  const shownKeys = () => visibleKeys(editor.entries());

  /**
   * The row being typed in (ticket 0618), from its input's focus to its
   * blur. Meanwhile nothing changes height but that row's text: its
   * preview and problems float over the rows below (`beginTyping`), a new
   * problem shows once typing pauses (a shader's; a statement's at once,
   * since it is sent only on Shift+Enter or blur), and every other row, its style panel
   * and the plot style keep their layout (`render`), while their error
   * marks and kind icons stay live. Blur renders everything, and so does
   * Shift+Enter, which sends the statement: until the next keystroke the
   * other rows show what it changed, their problems and values (`thawed`,
   * ticket 2731).
   */
  let typing: { readonly id: string; thawed: boolean } | null = null;
  let pauseTimer: ReturnType<typeof setTimeout> | undefined;
  const restartPause = (row: Row) => {
    clearTimeout(pauseTimer);
    pauseTimer = setTimeout(() => row.pending?.(), TYPING_PAUSE_MS);
  };
  const beginTyping = (id: string) => {
    if (typing?.id === id) return;
    endTyping();
    const row = rows.get(id);
    if (!row) return;
    // Its height now, margins included (`display: flow-root`).
    row.under.style.height = `${row.under.offsetHeight}px`;
    row.under.classList.add('floating');
    typing = { id, thawed: false };
  };
  const endTyping = () => {
    if (typing === null) return;
    const row = rows.get(typing.id);
    typing = null;
    clearTimeout(pauseTimer);
    if (row) {
      row.pending = undefined;
      row.under.style.height = '';
      row.under.classList.remove('floating');
    }
    render();
  };

  /**
   * Show a note rendered (`editing` false) or as its textarea. An empty
   * note is always a textarea: there is nothing to render or click.
   */
  const showNote = (id: string, editing: boolean) => {
    const row = rows.get(id);
    if (!row?.noteView) return;
    const text = row.input.value;
    const raw = editing || text.trim() === '';
    if (!raw && row.noteText !== text) {
      row.noteText = text;
      renderNote(row.noteView, text);
    }
    row.shows = raw ? 'open' : 'rendered';
    row.noteView.hidden = raw;
    row.input.hidden = !raw;
    row.el.classList.toggle('note-editing', raw);
    if (raw) fitText(row.input as HTMLTextAreaElement);
  };
  /** Open a note's text, with the caret at `caret` when a click chose a place. */
  const editNote = (id: string, caret: number | null = null) => {
    showNote(id, true);
    const area = rows.get(id)?.input;
    // The text opens where the note was: what was clicked is already in view.
    area?.focus({ preventScroll: caret !== null });
    if (caret !== null) area?.setSelectionRange(caret, caret);
  };
  /**
   * Show a statement typeset (ticket 0393) or as its source with the
   * typeset preview under it. A statement shows its source whenever it
   * has no formula: empty, an error, text that doesn't parse, a plain
   * constant. While rendered, the formula is the focusable thing to
   * click or press Enter on.
   */
  const showStatement = (row: Row, editing: boolean) => {
    if (row.type !== 'value') return;
    if (editing) row.leftClosed = false;
    const rendered = !editing && row.tex != null;
    // The closed source keeps the text box's place, so nothing moves.
    const closed = !editing && !rendered && row.leftClosed === true;
    row.shows = rendered ? 'rendered' : closed ? 'closed' : 'open';
    const hadFocus = doc.activeElement === row.field;
    row.field.classList.toggle('closed', closed);
    row.field.tabIndex = closed ? 0 : -1;
    row.field.title = closed ? 'Click or press Enter to edit' : '';
    if (closed) row.field.setAttribute('role', 'button');
    else row.field.removeAttribute('role');
    row.input.readOnly = closed;
    row.input.tabIndex = closed ? -1 : 0;
    row.field.hidden = rendered;
    row.formula.hidden =
      row.tex == null || (!rendered && (row.texIsLiteral === true || row.isConstant === true));
    row.formula.classList.toggle('rendered', rendered);
    row.formula.tabIndex = rendered ? 0 : -1;
    row.formula.title = rendered ? 'Click or press Enter to edit' : '';
    if (!rendered) fitText(row.input as HTMLTextAreaElement);
    markEmpty(row);
    // The closed source got a formula (another cell fixed it): focus follows.
    if (hadFocus && rendered) row.formula.focus();
  };
  const editStatement = (id: string) => {
    const row = rows.get(id);
    if (!row) return;
    showStatement(row, true);
    row.input.focus();
  };
  /** Focus a row's text, switching a rendered note or statement to its source first. */
  const focusRow = (id: string) => {
    const row = rows.get(id);
    if (row?.noteView) editNote(id);
    else if (row?.type === 'value') editStatement(id);
    else row?.input.focus();
  };
  /**
   * Focus a row without opening it (ticket 1394): its typeset statement,
   * its source closed, its rendered note, or the field around the text box
   * of a shader or an empty note (ticket 2523), so a key pressed there is
   * the row's and not typed. Scrolls it into view.
   */
  const focusClosed = (id: string) => {
    const folder = folders.get(id);
    if (folder) {
      folder.toggle.focus({ preventScroll: true });
      folder.el.scrollIntoView({ block: 'nearest' });
      return;
    }
    const row = rows.get(id);
    if (!row) return;
    let target: HTMLElement = row.field;
    if (row.type === 'value') {
      if (row.tex == null) row.leftClosed = true;
      showStatement(row, false);
      target = row.field.hidden ? row.formula : row.field;
    } else if (row.noteView && row.shows === 'rendered') {
      target = row.noteView;
    }
    target.focus({ preventScroll: true });
    row.el.scrollIntoView({ block: 'nearest' });
  };
  /** Whether `t` is what `focusClosed` focuses in a row: the row is selected, not open. */
  const isClosedTarget = (row: Row, t: EventTarget | null): boolean =>
    (t === row.formula && row.shows === 'rendered') ||
    (t === row.field && (row.type !== 'value' || row.shows === 'closed')) ||
    (row.noteView !== undefined && t === row.noteView);
  const stepKey = (id: string, e: KeyboardEvent) => {
    const row = rows.get(id);
    if (!row || e.defaultPrevented || e.isComposing) return;
    if (e.key === 'Enter' && e.target === row.field && row.type !== 'value') {
      e.preventDefault();
      focusRow(id);
      return;
    }
    if (e.key !== 'Escape') return;
    const out = e.target === row.kind || isClosedTarget(row, e.target);
    if (styles.isOpen(id) && isStyleField(e.target)) {
      e.preventDefault();
      e.target.blur();
      return;
    }
    // Its style panel first, from the panel or from the row (ticket 2671).
    if (
      styles.isOpen(id) &&
      (out || row.styleSlot.contains(e.target as Node) || row.style?.box.contains(e.target as Node))
    ) {
      e.preventDefault();
      editor.flush();
      styles.close();
      if (!out) focusClosed(id);
      return;
    }
    if (out) {
      (e.target as HTMLElement).blur();
      return;
    }
    e.preventDefault();
    // The pending edit is sent first, so an error is known before choosing
    // between the formula and the closed source (ticket 1392).
    editor.flush();
    showNote(id, false);
    focusClosed(id);
  };
  /** ↑ / ↓, `k` / `j` on a row with no text box open (ticket 1394; `rowArrowKey`). */
  const arrowKey = (id: string, e: KeyboardEvent) => {
    const row = rows.get(id);
    if (!row || e.defaultPrevented) return;
    const t = e.target;
    let focus: RowFocus | null = null;
    if (isClosedTarget(row, t)) {
      focus = 'closed';
    } else if (
      t === row.input &&
      (row.type === 'shader' || (row.noteView !== undefined && row.input.value.trim() === ''))
    ) {
      const { selectionStart: s, selectionEnd: end, value } = row.input;
      focus = { atStart: s === 0 && end === 0, atEnd: s === value.length && end === value.length };
    }
    const act = focus && rowArrowKey(e, focus);
    if (!act) return;
    e.preventDefault();
    arrowAct(id, act, focusClosed);
  };
  /** What an arrow key does to a row, a cell's or a folder's. */
  const arrowAct = (id: string, act: RowArrowAction, focusMoved: (id: string) => void) => {
    if (!act) return;
    if (act.action === 'focus') {
      const next = neighborRow(shownKeys(), id, act.delta);
      if (next !== null) focusClosed(next);
    } else if (act.action === 'copy') {
      copyBy(id, act.delta);
    } else {
      moveBy(id, act.delta, focusMoved);
    }
  };
  /** Backspace / Delete on a closed or empty row ask to remove it (ticket 1961; `rowDeleteKey`). */
  const deleteKey = (id: string, e: KeyboardEvent) => {
    const row = rows.get(id);
    if (!row || e.defaultPrevented) return;
    const t = e.target;
    const focus =
      t === row.kind || isClosedTarget(row, t)
        ? 'closed'
        : t === row.input && row.input.value === ''
          ? 'empty'
          : null;
    const act = rowDeleteKey(e, focus);
    if (!act) return;
    e.preventDefault();
    // A key held down to clear the text stops there (ticket 2692).
    if (!e.repeat) deletion.ask(id, { toward: act.toward, open: focus === 'empty' });
  };
  /** The place below a row: first in an open folder, for its row. */
  const placeBelow = (id: string): Place | null => {
    const entries = editor.entries();
    const at = placeOf(entries, id);
    if (!at) return null;
    const folder = folderOf(entries, id);
    return folder && !isCollapsed(folder)
      ? { folder: id, index: 0 }
      : { folder: at.folder, index: at.index + 1 };
  };
  /**
   * Add an empty statement, or the `cell` given, below a row and open its
   * text box (Alt+Enter on any row, ticket 1393;
   * Alt+Shift+Enter for a note, ticket 2688).
   */
  const addBelow = (id: string, cell?: Partial<CellDef>) => {
    editor.flush();
    const below = placeBelow(id);
    if (below) focusRow(editor.add(below, cell));
  };

  /** The kind icon, its accessible name and its tooltip (ticket 0420). */
  const renderKind = (row: Row, info: KindInfo, what: string, hidden: boolean) => {
    if (row.icon !== info.icon) {
      row.icon = info.icon;
      // Static markup from `ICON_PATHS`, never from the definition.
      row.kind.innerHTML = iconSvg(info.icon);
    }
    row.kind.dataset.icon = info.icon;
    row.kind.classList.toggle('not-drawn', !info.ok);
    row.kind.setAttribute('aria-label', `${what}: ${info.label}${hidden ? ', hidden' : ''}`);
    // Ticket 0670: on a row that draws the icon is a toggle; pressed is shown.
    row.kind.classList.toggle('hideable', row.hideable);
    if (row.hideable) row.kind.setAttribute('aria-pressed', String(!hidden));
    else row.kind.removeAttribute('aria-pressed');
    const heading = make('strong', undefined, info.label);
    row.kindTip.replaceChildren(heading);
    if (info.reason) {
      const span = make('span');
      appendCodeSpans(span, info.reason);
      row.kindTip.append(span);
    }
    // D39: the first cell is drawn on top, so a higher row is in front.
    const hint = DRAWING_ICON_SET.has(info.icon)
      ? 'Drag to move, or Alt+↑ / Alt+↓; Alt-drag or Alt+Shift+↑ / ↓ to copy. A higher row draws in front.'
      : 'Drag to move, or Alt+↑ / Alt+↓; Alt-drag or Alt+Shift+↑ / ↓ to copy';
    if (row.hideable) {
      const verb = hidden ? 'Click to show' : 'Click to hide';
      row.kindTip.append(make('span', 'cell-kind-hint', `${verb}.`));
    }
    row.kindTip.append(make('span', 'cell-kind-hint', hint));
  };

  /** Say a reorder to a screen reader (ticket 0421). */
  const announce = (message: string) => {
    // Cleared first, so the same words twice in a row are spoken twice.
    live.textContent = '';
    live.textContent = message;
  };
  /** Say where a row is: its place in the list, or in its folder (D61 F5). */
  const announceAt = (verb: string, id: string) => {
    const entries = editor.entries();
    const at = placeOf(entries, id);
    if (!at) return;
    const own = folderOf(entries, id);
    const cells = editor.cells();
    const what = own
      ? folderWhat(own)
      : cellLabel(
          cells,
          cells.findIndex(c => c.id === id)
        );
    const into = at.folder === null ? undefined : folderOf(entries, at.folder);
    announce(
      into
        ? `${verb} ${what} into ${folderTitle(into).trim() || 'the untitled folder'}, ${at.index + 1} of ${into.cells.length}.`
        : `${verb} ${what} to position ${at.index + 1} of ${entries.length}.`
    );
  };
  /**
   * Focus a row's handle after a move, without its tooltip: the row has
   * just moved under the pointer or the keys, and a tip would cover the
   * row below. Hovering or Tab shows it again. A cell that went into a
   * closed folder has no row to focus: its folder's handle takes it.
   */
  const focusHandle = (id: string) => {
    const row = rows.get(id);
    if (row?.el.hidden) {
      const at = placeOf(editor.entries(), id);
      if (at?.folder != null) folders.get(at.folder)?.handle.focus();
      return;
    }
    (row?.kind ?? folders.get(id)?.handle)?.focus();
    row?.el.classList.remove('tip-open');
  };
  /** The keyboard reorder: the row keeps focus as it moves. */
  const moveBy = (id: string, delta: number, focus: (id: string) => void = focusHandle) => {
    if (!editor.move(id, delta)) return;
    focus(id);
    announceAt('Moved', id);
  };
  /**
   * Put a copy of a row at `at` (ticket 1395), focus its handle and say
   * so. The Option-drag's drop and Alt+Shift+↑ / ↓.
   */
  const duplicateTo = (id: string, at: Place) => {
    const copy = editor.duplicate(id, at);
    if (copy === null) return;
    focusHandle(copy);
    announceAt('Copied', copy);
  };
  /** A copy just above or below its row. */
  const copyBy = (id: string, delta: -1 | 1) => {
    const at = placeOf(editor.entries(), id);
    if (at) duplicateTo(id, { folder: at.folder, index: at.index + (delta < 0 ? 0 : 1) });
  };

  /**
   * Split a note or a statement at the caret: the text before it stays
   * in the row, and the text after it (a selection is dropped) goes to a
   * new row of the same kind below, where the caret then is. False, and
   * nothing done, unless the caret is in the row's text with something
   * on both sides of it.
   */
  const splitAtCaret = (id: string, target: EventTarget | null): boolean => {
    const row = rows.get(id);
    if (!row || target !== row.input || row.type === 'shader') return false;
    const input = row.input as HTMLTextAreaElement;
    const before = input.value.slice(0, input.selectionStart ?? input.value.length).trimEnd();
    const after = input.value.slice(input.selectionEnd ?? input.value.length).trimStart();
    const below = placeBelow(id);
    if (before === '' || after === '' || !below) return false;
    input.value = before;
    if (row.type === 'note') editor.editText(id, before);
    else editor.editValue(id, before);
    editor.flush();
    const next = editor.add(below, row.type === 'note' ? { text: after } : { value: after });
    focusRow(next);
    rows.get(next)?.input.setSelectionRange(0, 0);
    return true;
  };
  /** Enter in a statement: a new line, indented (`newLineAt`), as typing it, so undo takes it back. */
  const insertLine = (area: HTMLTextAreaElement) => {
    const at = newLineAt(area.value, area.selectionStart, area.selectionEnd);
    area.setSelectionRange(at.start, at.end);
    if (!doc.execCommand?.('insertText', false, at.insert)) {
      area.setRangeText(at.insert, at.start, at.end, 'end');
      area.dispatchEvent(new (doc.defaultView ?? window).Event('input', { bubbles: true }));
    }
    area.setSelectionRange(at.start + at.caret, at.start + at.caret);
  };
  /**
   * Alt+Enter (Option-Enter) in a row's text splits the row at the caret
   * (`splitAtCaret`); anywhere else in a row, or with nothing on one side
   * of the caret, it adds a statement below (ticket 1393). With Shift, a note.
   */
  const addBelowKey = (id: string) => (e: Event) => {
    const k = e as KeyboardEvent;
    if (k.key !== 'Enter' || !k.altKey || k.ctrlKey || k.metaKey || k.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    if (!k.shiftKey && splitAtCaret(id, e.target)) return;
    addBelow(id, k.shiftKey ? { text: '' } : undefined);
  };

  /** The key of the cell's or folder's row that `target` is in. */
  const keyAt = (target: Element | null): string | null => {
    for (const all of [rows, folders])
      for (const [key, row] of all) if (row.el.contains(target)) return key;
    return null;
  };

  const view: ListView = {
    doc,
    editor,
    ui,
    root,
    cellsView,
    list,
    rows,
    folders,
    shownKeys,
    keyAt,
    placeBelow,
    focusRow,
    focusClosed,
    focusHandle,
    focusAdd: () => addButton.focus(),
    announce,
    announceAt,
  };
  const drag = createRowDrag({ ...view, duplicateTo });
  const styles = createRowStyles({
    ...view,
    support,
    completions,
    measuredRanges: options.measuredRanges,
    sliderScale: options.sliderScale,
    editorReadout: options.editorReadout,
    refreshProblems: id => refreshProblems(id),
  });
  const pageKeys = createPageKeys({
    ...view,
    viewer: options.viewer,
    ownsPageKeys: options.ownsPageKeys,
    styles,
    settings: {
      isOpen: () => settingsOpen,
      popover: options.settingsHost !== undefined,
      contains: target => settings?.element.contains(target) ?? false,
    },
    askDelete: (id, after) => deletion.ask(id, after),
  });
  const deletion = createDeletion({ ...view, keys: pageKeys });
  const inserter = createInserter({ ...view, dragging: drag.active });
  const folderRows = createFolderRows({
    ...view,
    drag,
    styles,
    deletion,
    inserter,
    addBelowKey,
    arrowAct,
    appendActions: (p, d) => appendActions(p, d),
    isTyping: () => typing !== null,
  });
  const sliderRow = createSliderRow({
    ...view,
    sliderScale: options.sliderScale,
  });
  cellsView.append(list, drag.indicator, adders, deletion.undoBar, inserter.element);

  const makeRow = (cell: CellDef): Row => {
    const id = cell.id;
    let noteView: HTMLElement | undefined;
    const li = make('li', 'cell');
    li.dataset.cellId = id;
    // Ticket 1393: Alt+Enter (Option-Enter) anywhere in the row adds a
    // statement below. Caught before the row's own Enter handlers, so
    // it never opens a note or inserts a line break.
    li.addEventListener('keydown', addBelowKey(id), true);
    // Ticket 1394: ↑ / ↓ on a closed row step to the row above or below.
    li.addEventListener('keydown', e => arrowKey(id, e as KeyboardEvent));
    li.addEventListener('keydown', e => {
      const r = rows.get(id);
      if (!r) return;
      const k = e as KeyboardEvent;
      // The row's letter keys work from the row and from any button of it,
      // where a click leaves the focus: its icon, its style button, its actions.
      const closed =
        isClosedTarget(r, k.target) ||
        (k.target instanceof (doc.defaultView?.HTMLButtonElement ?? HTMLButtonElement) &&
          !r.style?.box.contains(k.target));
      inserter.openByKey(id, k, closed);
      if (!closed || k.defaultPrevented) return;
      if (k.ctrlKey || k.metaKey || k.altKey || k.isComposing) return;
      // `s` on a closed row that has a style opens or closes its panel, as its style button does.
      if (k.key === 's' && r.style && !r.styleSlot.hidden) {
        k.preventDefault();
        r.style.toggle.click();
        return;
      }
      // `f` on a closed row puts it in a new folder, as its folder button does.
      if (k.key !== 'f' || r.fold.hidden) return;
      k.preventDefault();
      const folder = editor.foldCell(id);
      if (folder !== null) folders.get(folder)?.title.focus();
    });
    li.addEventListener('keydown', e => deleteKey(id, e as KeyboardEvent));
    li.addEventListener('keydown', e => stepKey(id, e as KeyboardEvent));
    const field = make('div', 'cell-field');
    let input: HTMLInputElement | HTMLTextAreaElement;
    let highlight: HTMLElement | null = null;
    const type = cellKind(cell);
    if (type === 'shader') {
      // WGSL over several lines, with the same underline overlay as a
      // statement. The textarea grows with its text (see `fitShader`), so
      // the overlay only has to follow horizontal scrolling.
      const area = make('textarea', 'cell-shader');
      input = area;
      area.wrap = 'off';
      area.setAttribute('aria-keyshortcuts', 'Alt+Enter');
      highlight = make('div', 'cell-highlight cell-shader-highlight');
      highlight.setAttribute('aria-hidden', 'true');
      const sync = () => {
        if (!highlight) return;
        highlight.scrollLeft = area.scrollLeft;
        highlight.scrollTop = area.scrollTop;
      };
      area.addEventListener('input', () => {
        const r = rows.get(id);
        if (r?.pending) restartPause(r);
        editor.editShader(id, area.value);
        fitShader(area);
        sync();
      });
      area.addEventListener('scroll', sync);
      area.addEventListener('focus', () => beginTyping(id));
      area.addEventListener('blur', () => {
        endTyping();
        deletion.dropIfBlank(id, area);
      });
      field.classList.add('shader');
      field.append(highlight, area);
    } else if (type === 'note') {
      // Rendered markdown until clicked or Enter is pressed on it, then the
      // raw text; blur or Escape renders it again (ticket 0376). Focusing
      // alone does not switch, so Tab passes through the list.
      const area = make('textarea', 'cell-note');
      input = area;
      area.rows = 1;
      area.placeholder = 'A note, in markdown';
      const view = make('div', 'cell-note-view prose');
      view.tabIndex = 0;
      view.title = 'Click or press Enter to edit';
      view.setAttribute('aria-keyshortcuts', 'Enter Alt+Enter');
      area.setAttribute('aria-keyshortcuts', 'Shift+Enter Alt+Enter');
      area.addEventListener('input', () => {
        editor.editText(id, area.value);
        fitText(area);
      });
      // Shift+Enter ends the edit, as in a statement: the note is sent
      // and rendered (Enter is a line break in markdown).
      area.addEventListener('keydown', e => {
        const k = e as KeyboardEvent;
        if (k.key !== 'Enter' || !k.shiftKey || k.altKey || k.isComposing) return;
        e.preventDefault();
        editor.flush();
        if (deletion.dropIfBlank(id, area)) return;
        showNote(id, false);
        focusClosed(id);
      });
      area.addEventListener('blur', () => {
        if (!deletion.dropIfBlank(id, area)) showNote(id, false);
      });
      view.addEventListener('click', e => {
        // A link in a note is followed, not edited.
        if ((e.target as Element | null)?.closest('a')) return;
        const { clientX, clientY } = e as MouseEvent;
        editNote(id, offsetAtPoint(view, area.value, clientX, clientY));
      });
      view.addEventListener('keydown', e => {
        if ((e as KeyboardEvent).key !== 'Enter' || e.target !== view) return;
        e.preventDefault();
        editNote(id);
      });
      field.append(view, area);
      noteView = view;
      li.classList.add('is-note');
    } else {
      // A statement that wraps (ticket 0543), over as many lines as it is
      // written on (ticket 2869): a textarea that grows with its text.
      const area = make('textarea', 'cell-input');
      input = area;
      area.rows = 1;
      highlight = make('div', 'cell-highlight');
      highlight.setAttribute('aria-hidden', 'true');
      const sync = () => {
        if (highlight) highlight.scrollTop = area.scrollTop;
      };
      area.addEventListener('input', () => {
        const r = rows.get(id);
        if (r?.pending) restartPause(r);
        if (typing) typing.thawed = false;
        editor.editValue(id, area.value);
        fitText(area);
        sync();
      });
      area.addEventListener('scroll', sync);
      area.addEventListener('focus', () => {
        fitText(area);
        beginTyping(id);
      });
      const names = completions(id);
      if (names) attachCompletion(fieldTarget(area), names);
      input.setAttribute('aria-keyshortcuts', 'Enter Shift+Enter Alt+Enter');
      field.setAttribute('aria-keyshortcuts', 'Enter Alt+Enter');
      input.addEventListener('keydown', e => {
        const k = e as KeyboardEvent;
        if (k.key !== 'Enter' || k.isComposing) return;
        e.preventDefault();
        // Shift+Enter sends the statement to the plot and stays (ticket
        // 2544); the other rows then show what it changed (ticket 2731).
        if (k.shiftKey) {
          if (typing) typing.thawed = true;
          editor.flush();
          render();
        } else insertLine(area);
      });
      // Leaving the source shows the formula again (ticket 0393). The
      // pending edit is sent first, so an error is known before choosing;
      // a statement left blank goes (ticket 2544).
      input.addEventListener('blur', e => {
        // On the way to a fix by Tab, its warning stays (ticket 1431).
        const left = rows.get(id);
        if (left)
          left.acting = left.problems.contains((e as FocusEvent).relatedTarget as Node | null);
        endTyping();
        if (deletion.dropIfBlank(id, area)) return;
        // Empty lines left at the end go (ticket 2869).
        const kept = area.value.replace(/\s*\n\s*$/, '');
        if (kept !== area.value) {
          area.value = kept;
          editor.editValue(id, kept);
          fitText(area);
        }
        editor.flush();
        const row = rows.get(id);
        if (row && doc.activeElement !== row.input) showStatement(row, false);
        // Its warnings show only while it is edited.
        refreshProblems(id);
      });
      area.addEventListener('focus', () => refreshProblems(id));
      // The closed source opens again on a click or Enter.
      const reopen = () => {
        editStatement(id);
        area.setSelectionRange(area.value.length, area.value.length);
      };
      field.addEventListener('click', () => {
        if (rows.get(id)?.shows === 'closed') reopen();
      });
      field.addEventListener('keydown', e => {
        if (e.target !== field || rows.get(id)?.shows !== 'closed') return;
        if ((e as KeyboardEvent).key !== 'Enter') return;
        e.preventDefault();
        reopen();
      });
      field.append(highlight, input);
    }
    if (type !== 'value') {
      // What is focused when the row is selected and not open (`focusClosed`).
      field.tabIndex = -1;
      field.setAttribute('role', 'group');
      field.setAttribute('aria-keyshortcuts', 'Enter Alt+Enter');
    }
    input.spellcheck = false;
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('autocomplete', 'off');

    // The gutter: the cell's kind as an icon (ticket 0420). Hovering or
    // focusing it shows what the cell draws and why (`describe()`); the
    // same text is the button's name and description for a screen reader.
    // Escape hides the tip and leaving the icon or tip does too, so it
    // never covers the row by surprise (WCAG 1.4.13).
    const gutter = make('div', 'cell-gutter');
    const kindWrap = make('div', 'cell-kind-wrap');
    const kind = make('button', 'cell-kind');
    kind.type = 'button';
    const kindTip = make('div', 'cell-kind-tip');
    kindTip.setAttribute('role', 'tooltip');
    kindTip.id = `cell-kind-tip-${++tipSerial}`;
    kind.setAttribute('aria-describedby', kindTip.id);
    // Ticket 0543: a click closes it (it used to stay open while the icon
    // kept focus); `tipAfter` has the rules.
    const tip = (event: TipEvent) =>
      li.classList.toggle('tip-open', tipAfter(li.classList.contains('tip-open'), event));
    kindWrap.addEventListener('pointerenter', e =>
      tip({ type: 'enter', pointer: (e as PointerEvent).pointerType })
    );
    kindWrap.addEventListener('pointerleave', e =>
      tip({ type: 'leave', pointer: (e as PointerEvent).pointerType })
    );
    kind.addEventListener('focus', () =>
      tip({ type: 'focus', focusVisible: kind.matches(':focus-visible') })
    );
    kind.addEventListener('blur', () => tip({ type: 'blur' }));
    // The icon is also the row's handle (ticket 0421): drag it to move
    // the row, or press Alt+↑ / Alt+↓ while it has focus.
    // Alt+Shift+↑ / ↓ copies it above or below, as in code editors (ticket 1395).
    kind.setAttribute(
      'aria-keyshortcuts',
      'Alt+ArrowUp Alt+ArrowDown Alt+Shift+ArrowUp Alt+Shift+ArrowDown Alt+Enter Backspace Delete'
    );
    kind.addEventListener('keydown', e => {
      const key = (e as KeyboardEvent).key;
      if (key === 'Escape' && li.classList.contains('tip-open')) {
        // The tip first; the next Escape is the row's.
        e.preventDefault();
        tip({ type: 'escape' });
      }
      const vertical = key === 'ArrowUp' || key === 'ArrowDown';
      if (vertical && (e as KeyboardEvent).altKey && (e as KeyboardEvent).shiftKey) {
        e.preventDefault();
        copyBy(id, key === 'ArrowUp' ? -1 : 1);
      } else if (vertical && (e as KeyboardEvent).altKey) {
        e.preventDefault();
        moveBy(id, key === 'ArrowUp' ? -1 : 1);
      }
    });
    kind.addEventListener('pointerdown', e => {
      tip({ type: 'press', pointer: (e as PointerEvent).pointerType });
      const r = rows.get(id);
      if (r) r.dragged = false;
      drag.start(id, e as PointerEvent);
    });
    // Ticket 0670: a click (or Enter / Space) on the icon of a row that
    // draws hides or shows it, as in Desmos; the click that ends a drag
    // does not.
    kind.addEventListener('click', () => {
      const r = rows.get(id);
      if (!r) return;
      if (r.dragged) {
        r.dragged = false;
        return;
      }
      if (!r.hideable) return;
      const c = editor.cells().find(x => x.id === id);
      editor.setHidden(id, !(c !== undefined && isHidden(c, editor.plotDisplay())));
    });
    kindWrap.append(kind, kindTip);
    gutter.append(kindWrap);

    // The row's actions (ticket 0543): one group of icon buttons in a
    // column of their own, so they never cover the statement. The first
    // place is the toggle of the row's panel: the style of a row that
    // draws (ticket 0416), the settings of one that defines a value
    // (ticket 2861: its slider or checkbox, and `editable`); then
    // delete. (A row that draws is hidden by clicking its kind icon,
    // ticket 0670.) After the cell's contents in focus order. Each has
    // an accessible name and a title.
    const style = make('div', 'cell-style-slot');
    style.hidden = true;
    const del = button('', '', () => deletion.ask(id));
    del.classList.add('cell-action', 'cell-delete');
    del.innerHTML = actionSvg('delete');
    const actions = make('div', 'cell-actions');
    actions.setAttribute('role', 'group');
    const fold = button('', '', () => {
      const key = editor.foldCell(id);
      if (key !== null) folders.get(key)?.title.focus();
    });
    fold.classList.add('cell-action', 'cell-fold');
    fold.innerHTML = actionSvg('add-folder');
    actions.append(style, fold, del);

    const sliderBox = make('div', 'cell-slider');
    const problems = make('div', 'cell-problems');
    problems.addEventListener('focusout', e => {
      const row = rows.get(id);
      if (!row?.acting || problems.contains(e.relatedTarget as Node | null)) return;
      row.acting = false;
      // The text box draws them itself as it takes the focus.
      if (e.relatedTarget !== row.input) refreshProblems(id);
    });
    const formula = make('div', 'cell-formula');
    formula.hidden = true;
    if (type === 'value') {
      formula.setAttribute('aria-keyshortcuts', 'Enter Alt+Enter');
      formula.addEventListener('click', () => {
        if (rows.get(id)?.shows === 'rendered') editStatement(id);
      });
      formula.addEventListener('keydown', e => {
        if ((e as KeyboardEvent).key !== 'Enter' || rows.get(id)?.shows !== 'rendered') return;
        e.preventDefault();
        editStatement(id);
      });
      // Copying the typeset statement gives its source, never KaTeX markup.
      formula.addEventListener('copy', e => {
        const data = (e as ClipboardEvent).clipboardData;
        if (!data) return;
        data.setData('text/plain', editor.cells().find(c => c.id === id)?.value ?? '');
        e.preventDefault();
      });
    }
    const under = make('div', 'cell-under');
    const underBox = make('div', 'cell-under-box');
    const value = make('div', 'cell-value');
    value.hidden = true;
    // Where the line is cut short, its tooltip is the whole of it.
    value.addEventListener('pointerenter', () => {
      if (!value.title && value.scrollWidth > value.clientWidth)
        value.title = value.textContent ?? '';
    });
    underBox.append(formula, value, problems);
    under.append(underBox);
    const body = make('div', 'cell-body');
    body.append(field, under, sliderBox);
    li.append(gutter, body, actions);
    return {
      el: li,
      type,
      input,
      highlight,
      kind,
      kindTip,
      sliderBox,
      shows: 'open',
      hideable: false,
      dragged: false,
      del,
      fold,
      problems,
      styleSlot: style,
      formula,
      under,
      underBox,
      value,
      field,
      noteView,
    };
  };

  /** Plot settings' rows, while it is open: it reads the whole definition and every description. */
  const renderSettings = () => {
    if (!settings || !settingsOpen) return;
    settings.update({
      view: editor.view(),
      style: editor.style(),
      plotDisplay: editor.plotDisplay(),
      descriptions: editor.cells().map(c => editor.description(c.id)),
      diagnostics: editor.allDiagnostics(),
    });
  };

  const renderHighlight = (row: Row, text: string, problems: readonly DiagnosticLike[]) => {
    if (!row.highlight) return;
    // Only a range into the statement: a display property's range is into its own text.
    const ranged = problems.find(d => d.range !== undefined && displayKeyOf(d) === null);
    if (!ranged?.range) {
      row.highlight.replaceChildren(doc.createTextNode(text));
      return;
    }
    const { before, marked, after } = markRange(text, ranged.range);
    const mark = make('mark', ranged.severity === 'warning' ? 'range warning' : 'range', marked);
    row.highlight.replaceChildren(doc.createTextNode(before), mark, doc.createTextNode(after));
    row.highlight.scrollLeft = row.input.scrollLeft;
  };

  // Recomputed only when the text or its error state changes: a slider
  // drag re-renders every row.
  const renderFormula = (row: Row, cell: CellDef, text: string, hasError: boolean) => {
    const key = `${hasError ? '!' : ''}${text}`;
    if (row.formulaKey === key) return;
    row.formulaKey = key;
    const tex = formulaFor(cell, options.latex, hasError);
    row.texIsLiteral = literalDefinition(text) !== null;
    if (tex === row.tex) return;
    row.tex = tex;
    if (tex === null) row.formula.replaceChildren();
    else typeset(row.formula, tex);
  };

  /**
   * What a person can act on, after the message (ticket 1431): "Why?" and,
   * for a cell's problem, a button for each fix. A callout with neither
   * is the message alone.
   */
  const appendActions = (p: HTMLElement, d: DiagnosticLike, id?: string) => {
    const href = d.docs && options.docsHref?.(d.docs);
    if (href) p.append(doc.createTextNode(' '), whyLink(doc, href));
    const fixes = id !== undefined && options.applyFix ? (d.fixes ?? []) : [];
    if (id === undefined || fixes.length === 0) return;
    const actions = make('span', 'diagnostic-fixes');
    fixes.forEach((fix, k) => {
      const b = make('button', 'diagnostic-fix');
      b.type = 'button';
      appendCodeSpans(b, fix.title);
      // A press keeps the focus where it is: a statement that loses it is
      // sent and its problems drawn again, this button among them.
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => makeFix(id, d, k));
      actions.append(b);
    });
    p.append(actions);
  };
  const makeFix = (id: string, d: DiagnosticLike, index: number) => {
    const apply = options.applyFix;
    const fix = d.fixes?.[index];
    if (!apply || !fix) return;
    const known = new Set(editor.cells().map(c => c.id));
    if (!editor.fix(id, cells => apply({ cells }, { ...d, cellId: id }, index).cells)) return;
    const row = rows.get(id);
    if (fix.edits && row) {
      if (row.type === 'value') editStatement(id);
      else row.input.focus();
      if (displayKeyOf(d) === null) {
        const caret = caretAfter(fix.edits);
        row.input.setSelectionRange(caret, caret);
      }
    }
    const added = editor.cells().find(c => !known.has(c.id));
    if (!added) return;
    const addedRow = rows.get(added.id);
    if (addedRow) scrollInPane(addedRow.el);
    // The button went with its problem: the keyboard goes on from the cell.
    if (!doc.activeElement || doc.activeElement === doc.body) editStatement(id);
  };

  /**
   * The row's problems, one callout each, colored by severity (ticket
   * 0418). A problem in a display property names it (`display.lineWidth`)
   * and quotes that property's text, which its range points into; the
   * row itself needs no other place.
   */
  const renderProblems = (
    row: Row,
    cell: CellDef,
    text: string,
    problems: readonly DiagnosticLike[]
  ) => {
    row.shownProblems = problemsKey(text, problems);
    // The same callouts stay, so a focused fix keeps the focus (ticket 1431).
    const drawn = JSON.stringify([text, problems, problems.length > 0 ? cell.display : null]);
    if (row.drawnProblems === drawn) return;
    row.drawnProblems = drawn;
    row.problems.replaceChildren(
      ...problems.map(d => {
        const p = make('p', diagnosticClass(d));
        const key = displayKeyOf(d);
        const display = isRecord(cell.display) ? cell.display : {};
        const source = key === null ? text : typeof display[key] === 'string' ? display[key] : null;
        // The property, once: a message that starts by naming it says it
        // itself, and "`key`: " before the rest is dropped (ticket 2548).
        const lead = key === null ? '' : `\`${key}\``;
        let message =
          lead && d.message.startsWith(`${lead}: `) ? d.message.slice(lead.length + 2) : d.message;
        if (key !== null && !message.startsWith(lead))
          p.append(make('span', 'diagnostic-place', `${key}: `));
        if (d.range && source !== null) {
          // A cell quotes only the lines the range is on.
          const quoted =
            key === null ? excerptLines(source, d.range) : { text: source, range: d.range };
          const { before, marked, after } = markRange(quoted.text, quoted.range);
          // The quote is shown once: a message that opens by quoting the
          // marked text again ("`y = …` pairs lists …") starts after it.
          message = withoutLeadQuote(message, [marked, quoted.text]);
          const quote = make('code', 'excerpt');
          quote.append(
            doc.createTextNode(before),
            make('mark', 'range', marked),
            doc.createTextNode(after)
          );
          p.append(quote, doc.createTextNode(' '));
        }
        appendCodeSpans(p, `${severityPrefix(d)}${message}`);
        appendActions(p, d, cell.id);
        return p;
      })
    );
  };

  /**
   * The problems a row lists. With its style panel open, or its folder's, a display
   * setting's problem is shown on its own row there: listed above the
   * panel too, it would push the panel down while that setting is typed
   * (it is sent as typed). A warning (a shadowed name) shows only while
   * the cell's text is edited; an error shows always.
   */
  const listedProblems = (row: Row, cell: CellDef, problems: readonly DiagnosticLike[]) => {
    const folder = editor
      .entries()
      .find(e => e.kind === 'folder' && styles.isOpen(e.key) && e.cells.includes(cell));
    const onItsRow = (d: DiagnosticLike) => {
      const key = displayKeyOf(d);
      if (key === null) return false;
      if (styles.isOpen(cell.id))
        return !!row.style?.box.querySelector(`.style-row[data-name="${key}"]`);
      // A folder's says what is wrong only where its cells agree (ticket 2680).
      return (
        folder?.kind === 'folder' &&
        styles
          .sectionsOf(folder)
          .some(s =>
            s.rows.some(
              r => r.name === key && r.invalid === d.message && r.parts?.some(p => p.id === cell.id)
            )
          )
      );
    };
    const edited = doc.activeElement === row.input || row.acting === true;
    return problems.filter(d => !onItsRow(d) && (edited || d.severity !== 'warning'));
  };
  /** A row's problems again, as its text gains or loses focus. */
  const refreshProblems = (id: string) => {
    const row = rows.get(id);
    const cell = editor.cells().find(c => c.id === id);
    if (!row || !cell) return;
    const text = (row.type === 'shader' ? cell.shader : cell.value) ?? '';
    const problems = editor.isHeld(id) ? [] : (editor.diagnostics().byCell.get(id) ?? []);
    renderProblems(row, cell, text, listedProblems(row, cell, problems));
    markEmpty(row);
  };

  /** Whether the floating preview and problems have anything to show. */
  const markEmpty = (row: Row) => {
    row.under.classList.toggle(
      'empty',
      row.formula.hidden && row.value.hidden && row.problems.childElementCount === 0
    );
  };
  /**
   * The problems of the row being typed in (ticket 0618): a statement's
   * at once, since it is sent only on Shift+Enter or blur; a shader's
   * cleared at once when none are left, otherwise shown once typing
   * pauses.
   */
  const renderTypedProblems = (
    row: Row,
    cell: CellDef,
    text: string,
    problems: readonly DiagnosticLike[]
  ) => {
    const action = typingProblems(row.shownProblems ?? '', problemsKey(text, problems));
    if (action === 'keep') {
      if (row.pending) {
        row.pending = undefined;
        clearTimeout(pauseTimer);
      }
      return;
    }
    const show = () => {
      row.pending = undefined;
      renderProblems(row, cell, text, problems);
      markEmpty(row);
    };
    // A statement reaches the plot only on Shift+Enter or blur (ticket
    // 2544), so its problems answer a send: shown at once. A shader is
    // still sent as it is typed, and waits for a pause.
    if (action === 'show' || row.type === 'value') {
      row.pending = undefined;
      clearTimeout(pauseTimer);
      show();
      return;
    }
    if (row.shownProblems !== '') renderProblems(row, cell, text, []);
    row.pending = show;
    restartPause(row);
  };

  // `only`: the rows whose text or control changed (`onUpdate`); the
  // others, and the panels below the list, are as they were.
  const render = (only?: ReadonlySet<string>) => {
    const cells = editor.cells();
    const diagnostics = editor.diagnostics();
    const { byCell, other: rest } = diagnostics;
    const seen = new Set<string>();
    let prev: Element | null = null;
    // Move into place only when out of place, so a focused input keeps focus.
    const put = (node: HTMLElement) => {
      const expected: Element | null = prev ? prev.nextElementSibling : list.firstElementChild;
      if (expected !== node) list.insertBefore(node, expected);
      prev = node;
    };
    const renderCell = (cell: CellDef, i: number, folder?: FolderEntry) => {
      seen.add(cell.id);
      let row = rows.get(cell.id);
      if (only && !only.has(cell.id) && row) {
        prev = row.el;
        return;
      }
      const type = cellKind(cell);
      const isNote = type === 'note';
      if (row && row.type !== type) {
        row.el.remove();
        row = undefined;
      }
      if (!row) {
        row = makeRow(cell);
        rows.set(cell.id, row);
      }
      put(row.el);
      row.el.classList.toggle('in-folder', folder !== undefined);
      row.el.hidden = folder !== undefined && isCollapsed(folder);
      showMark(row.el, cell.id === editor.marked());

      const text =
        (type === 'note' ? cell.text : type === 'shader' ? cell.shader : cell.value) ?? '';
      if (row.input.value !== text) row.input.value = text;
      if (type === 'value') fitText(row.input as HTMLTextAreaElement);
      if (type === 'shader') fitShader(row.input as HTMLTextAreaElement);
      if (type === 'note') showNote(cell.id, doc.activeElement === row.input);
      // Typed text not yet sent (ticket 2544): what the viewer said was
      // about the old text, so none of it shows until the text is sent.
      const problems = editor.isHeld(cell.id) ? [] : (byCell.get(cell.id) ?? []);
      const hasError = problems.some(d => d.severity === 'error');
      const badStatement = problems.some(isStatementError);
      row.el.classList.toggle('has-error', hasError);
      // A warning marks its row too, edited or not (ticket 2861): its text shows only while edited.
      row.el.classList.toggle(
        'has-warning',
        !hasError && problems.some(d => d.severity === 'warning')
      );
      row.el.classList.toggle('has-statement-error', badStatement);

      const description = editor.description(cell.id);
      // What the row is called, for its controls' labels (ticket 0374).
      const what = cellLabel(cells, i);
      const name = isNote
        ? `Note ${i + 1}`
        : type === 'shader'
          ? `Shader ${i + 1}`
          : `Cell ${i + 1}`;
      row.input.setAttribute('aria-label', name);
      if (type !== 'value') row.field.setAttribute('aria-label', name);
      const info = kindInfo(cell, description, hasError);
      const plotDisplay = editor.plotDisplay();
      row.hideable = canHide(cell, info, plotDisplay);
      renderKind(row, info, what, isHidden(cell, plotDisplay));
      // Ticket 0670: the kind icon hides or shows a row that draws. A
      // hidden row is dimmed.
      const hidden = isHidden(cell, plotDisplay);
      row.el.classList.toggle('is-hidden', hidden);
      // Its folder hides it: dimmed too, its icon still saying its own state.
      const inFolder = editor.entries().find(e => e.kind === 'folder' && e.cells.includes(cell));
      row.el.classList.toggle(
        'folder-hidden',
        inFolder?.kind === 'folder' && isFolderHidden(inFolder)
      );
      label(row.del, `Delete ${what}`);
      row.fold.hidden = isNote;
      label(row.fold, `Put ${what} in a new folder`);

      // Ticket 0618: while another row is typed in, this one keeps its
      // layout (formula, problems, style panel); its marks stay live.
      const typed = typing?.id === cell.id;
      const frozen = typing !== null && !typing.thawed && !typed && row.rendered === true;
      renderHighlight(row, text, problems);
      if (!frozen) {
        // Text not sent yet is worked out apart: what the viewer said is about the old text.
        const value =
          type !== 'value' || text.trim() === ''
            ? undefined
            : editor.isHeld(cell.id)
              ? options.draftValue?.(cell.id, text)
              : description?.value;
        const line = valueLine(cell, value, hasError, definedNames(cells));
        row.isConstant = value !== undefined && !hasError;
        row.value.hidden = line === null;
        row.value.textContent = line?.text ?? '';
        row.value.title = line?.title ?? '';
        renderFormula(row, cell, text, badStatement);
        showStatement(row, doc.activeElement === row.input);
      }
      sliderRow.render(row, cell);
      const listed = listedProblems(row, cell, problems);
      if (typed) renderTypedProblems(row, cell, text, listed);
      else if (!frozen) renderProblems(row, cell, text, listed);
      // A typed row keeps its style panel as it is; its settings follow its text.
      if (!frozen) styles.renderRow(row, cell, i, what, typed);
      markEmpty(row);
      row.rendered = true;
    };
    let i = 0;
    for (const entry of editor.entries()) {
      if (entry.kind === 'cell') {
        renderCell(entry.cell, i++);
        continue;
      }
      seen.add(entry.key);
      let view = folders.get(entry.key);
      if (!view) {
        view = folderRows.make(entry.key);
        folders.set(entry.key, view);
      }
      put(view.el);
      if (!only) folderRows.render(view, entry, diagnostics);
      for (const cell of entry.cells) renderCell(cell, i++, entry);
      put(view.end);
    }
    if (only) return;
    if (typing === null) renderSettings();
    for (const [id, row] of rows) {
      if (!seen.has(id)) {
        if (id === typing?.id) {
          typing = null;
          clearTimeout(pauseTimer);
        }
        row.el.remove();
        rows.delete(id);
      }
    }
    for (const [key, view] of folders) {
      if (seen.has(key)) continue;
      view.el.remove();
      view.end.remove();
      folders.delete(key);
    }
    // Problems with no row of their own (the view, the plot's display),
    // one callout each, placed without ids (ticket 0418).
    other.replaceChildren(
      ...rest.map(d => {
        const p = make('p', diagnosticClass(d));
        p.append(make('span', 'diagnostic-place', `${diagnosticPlace(d, cells)}: `));
        appendCodeSpans(p, `${severityPrefix(d)}${d.message}`);
        appendActions(p, d);
        return p;
      })
    );
  };

  const unsubscribe = editor.onUpdate(render);
  render();

  /** A button is down in the list, or its click not yet done. */
  let pressed = false;
  // Ticket 2316: the row of the selected drawing is marked, and scrolled to
  // in the list. A closed folder stays closed (opening it edits the
  // definition): its row is scrolled to.
  const showMarked = (id: string | null) => {
    for (const [key, row] of rows) showMark(row.el, key === id);
    // The selection has moved, or is cleared: so has the style panel, unless
    // the reader is still in that row, or in a folder's, which is never marked.
    // While a button is down in the list, `onUp` does it.
    if (!pressed) styles.follow(id ?? keyAt(doc.activeElement));
    const row = id === null ? undefined : rows.get(id);
    if (!row || row.el.contains(doc.activeElement)) return;
    const folder = row.el.hidden
      ? editor.entries().find(e => e.kind === 'folder' && e.cells.some(c => c.id === id))
      : undefined;
    const at = folder?.kind === 'folder' ? folders.get(folder.key)?.el : row.el;
    if (at) scrollInPane(at);
  };
  const offMark = editor.onMark(id => {
    // A click on a drawing is a use of its editor.
    if (id !== null) pageKeys.take();
    showMarked(id);
  });
  // A button going down moves the focus. The style panel follows
  // once the button is up and its click is done: the rows would otherwise
  // move between the two, and the click be lost (ticket 2671).
  /** The row action or closed statement a mouse button went down on, and where. */
  let pressedOn: { el: HTMLElement; x: number; y: number } | null = null;
  const onDown = (e: MouseEvent) => {
    pressed = true;
    const b = (e.target as Element).closest<HTMLElement>(
      '.cell-actions button, .cell-formula.rendered'
    );
    pressedOn = b && e.button === 0 ? { el: b, x: e.clientX, y: e.clientY } : null;
  };
  const onUp = (e: MouseEvent) => {
    // The press took the focus from a text above, whose row closed up and
    // moved this one from under a still pointer: the browser sends what
    // was pressed no click, so it gets one here (ticket 2796).
    const h = pressedOn;
    pressedOn = null;
    if (h && !h.el.contains(e.target as Node | null)) {
      const still = Math.hypot(e.clientX - h.x, e.clientY - h.y) < 4;
      if (still && h.el.isConnected) setTimeout(() => h.el.click());
    }
    if (!pressed) return;
    setTimeout(() => {
      pressed = false;
      // Safari gives a pressed button no focus: the marked row then.
      const key = keyAt(doc.activeElement) ?? editor.marked();
      if (key !== null) styles.follow(key);
    });
  };
  list.addEventListener('mousedown', onDown, true);
  doc.addEventListener('mouseup', onUp, true);
  list.addEventListener('focusin', e => {
    const target = e.target as Element;
    const key = keyAt(target);
    if (key !== null) pageKeys.entered(key);
    for (const [id, row] of rows) if (row.el.contains(target)) editor.select(id);
    if (target.closest('.folder-row')) {
      const folder = editor.entries().find(x => x.kind === 'folder' && x.key === key);
      editor.select(null, folder?.kind === 'folder' ? folder.cells.map(c => c.id) : []);
    }
    if (key !== null && !pressed) styles.follow(key);
  });

  // Ticket 0543, where the browser does not size the textarea itself: a
  // statement wraps at the list's width in the list's font, so the list
  // resizing (window, pane, text size) refits them. In
  // the next frame, outside the observer's callback, so fitting never
  // re-enters it; a fit that changes nothing resizes nothing, so it settles.
  const win = doc.defaultView;
  let refit = false;
  const resizes =
    !sizesItself && win && typeof win.ResizeObserver === 'function'
      ? new win.ResizeObserver(() => {
          if (refit) return;
          refit = true;
          win.requestAnimationFrame(() => {
            refit = false;
            for (const row of rows.values()) {
              if (row.type === 'value') fitText(row.input as HTMLTextAreaElement);
            }
          });
        })
      : null;
  resizes?.observe(list);

  return {
    editor,
    element: root,
    settings: settings
      ? {
          element: settings.element,
          lead: settings.lead,
          isOpen: () => settingsOpen,
          show: showSettings,
          onToggle(cb) {
            settingsListeners.add(cb);
            return () => settingsListeners.delete(cb);
          },
        }
      : null,
    destroy() {
      settingsListeners.clear();
      // Removing a focused input may blur it: nothing to render then.
      typing = null;
      clearTimeout(pauseTimer);
      for (const part of [drag, inserter, deletion, pageKeys]) part.destroy();
      resizes?.disconnect();
      unsubscribe();
      offMark();
      doc.removeEventListener('mouseup', onUp, true);
      settings?.element.remove();
      root.remove();
      rows.clear();
      folders.clear();
    },
  };
}
