/**
 * The headless cell editor: its state, its actions and its events.
 * `mountCellsEditor` draws it.
 */

import { withStylePath, withView } from '../plot-settings.js';
import {
  flatCells,
  folderOf,
  folderTitle,
  inserted,
  isCollapsed,
  isFolderHidden,
  placeAt,
  placeOf,
  removed,
  stepPlace,
  withFolderKey,
  writtenEntries,
  writtenList,
} from '../folders.js';
import { diagnosticsByCell } from './problems.js';
import {
  booleanDefinition,
  definedName,
  freshFolderKey,
  freshId,
  isCheckboxCell,
  isHidden,
  isRecord,
  literalDefinition,
  serialOf,
  sliderRange,
  sliderSpan,
  sliderStatementValue,
  isLogTransform,
  withLogScale,
  toDocument,
  withBoolean,
  withLiteral,
  withProperty,
  writtenDocument,
} from './document.js';
import type { FolderEntry, ListEntry, Place } from '../folders.js';
import type { DisplayValueLike, StyleWrite } from '../style.js';
import type {
  CellDef,
  CellsDocument,
  DescriptionLike,
  DiagnosticLike,
  SliderDecl,
  Typing,
  WrittenDocument,
} from './document.js';

export interface CellsEditorOptions {
  /** Initial definition. Must be representable (see `toDocument`). */
  definition?: unknown;
  /** Delay before a typed edit is emitted, in ms. Default 150; 0 emits synchronously. */
  debounce?: number;
}

export interface CellsEditor {
  /** The current document as written: no made-up row keys (a copy). */
  definition(): WrittenDocument;
  /** Replace the document without emitting. Returns the reason on failure. */
  load(definition: unknown): string | null;

  onDefinition(cb: (definition: WrittenDocument) => void): () => void;
  /** A slider's number, or a checkbox's boolean (ticket 2261). */
  onValue(cb: (name: string, value: number | boolean) => void): () => void;
  /**
   * Fires after any change the view should show. `rows`, when given, are
   * the only cells that changed, and only in their text or their control's
   * value (a value the viewer moved, `follow`); without it, anything may have.
   */
  onUpdate(cb: (rows?: ReadonlySet<string>) => void): () => void;

  /**
   * The reader moved to a cell's row (ticket 2316), whose drawing is to be
   * selected, or to a folder's (`null`).
   */
  onSelect(cb: (id: string | null, group: readonly string[]) => void): () => void;
  /** `group`: the cells of the folder whose row it is. */
  select(id: string | null, group?: readonly string[]): void;
  /** The viewer's selection: the cell whose drawing is selected is marked in the list. */
  mark(id: string | null): void;
  marked(): string | null;
  onMark(cb: (id: string | null) => void): () => void;

  setDiagnostics(all: readonly DiagnosticLike[]): void;
  setDescriptions(byId: ReadonlyMap<string, DescriptionLike | undefined>): void;
  /** What the cells work out to after a live value changed (ticket 2689): only the rows it changes are drawn again. */
  followValues(byId: ReadonlyMap<string, DescriptionLike['value']>): void;
  /** The viewer's value for a slider; `undefined` disables its control. */
  setSliderValue(name: string, value: number | undefined): void;
  /** Ticket 2261: the viewer's value for a checkbox; `undefined` disables its control. */
  setCheckboxValue(name: string, value: boolean | undefined): void;

  // Read state for a view.
  /** The flat list: every cell in order, those in folders among them (D61 F2). */
  cells(): readonly CellDef[];
  /** The list as written: cells, and folders of them (D61). */
  entries(): readonly ListEntry[];
  /** `byFolder` has a folder's own problems, by its key. */
  diagnostics(): {
    byCell: Map<string, DiagnosticLike[]>;
    byFolder: Map<string, DiagnosticLike[]>;
    other: DiagnosticLike[];
  };
  /** Every diagnostic as given, `info` included (the style panel reads their codes). */
  allDiagnostics(): readonly DiagnosticLike[];
  description(id: string): DescriptionLike | undefined;
  /** The definition's top-level `display`, as written (a copy is not made). */
  plotDisplay(): unknown;
  /** The definition's `view`, as written. */
  view(): unknown;
  /** The definition's `style`, as written (ticket 1411). */
  style(): unknown;
  sliderValue(name: string): number | undefined;
  checkboxValue(name: string): boolean | undefined;

  // User actions. Each structural one emits a new definition.
  // A place is an index in the flat list, beside the cell there, or a `Place`
  // (D61); a row is a cell's id or a folder's key.
  /** Add a cell; without a place, at the end, after any folder. */
  add(at?: number | Place, cell?: Partial<CellDef>): string;
  /** Delete a cell; returns it and where it was, so it can be put back with `add`. */
  remove(id: string): { cell: CellDef; index: number } | null;
  /** Move a row by steps, into and out of open folders (`stepPlace`); false when it stays. */
  move(id: string, delta: number): boolean;
  /** Move a row to a place in the list without it (a drop, ticket 0421), clamped; false when it stays. */
  moveTo(id: string, at: number | Place): boolean;
  /**
   * Insert a copy of a row at a place (ticket 1395): the cell as written,
   * or the folder with its cells, without written ids, so the viewer
   * assigns them. One definition. Returns the copy's row key, or `null`
   * for an unknown id.
   */
  duplicate(id: string, at: number | Place): string | null;
  /** Add an empty, open folder at the end (D61 F5); returns its key. */
  addFolder(): string;
  /** Put a top-level cell in a new, open folder in its place (ticket 2518); returns its key. */
  foldCell(id: string): string | null;
  renameFolder(key: string, title: string): void;
  /** Open or close a folder: writes `collapsed`, or removes it. */
  setCollapsed(key: string, collapsed: boolean): void;
  /**
   * Hide a folder, or stop hiding it: writes its `visible: false`, or
   * removes it. Its cells keep their own (ticket 2681).
   */
  setFolderHidden(key: string, hidden: boolean): void;
  /** Remove a folder and leave its cells in its place. */
  ungroup(key: string): void;
  /** Delete a folder and its cells; `restoreFolder` puts it back. */
  removeFolder(key: string): { folder: FolderEntry; index: number } | null;
  restoreFolder(folder: FolderEntry, index: number): void;
  /**
   * Type a statement's text (ticket 2544): the text and its typeset
   * formula follow at once, but nothing is sent to the viewer until
   * `flush` (the text box's blur, or Shift+Enter).
   */
  editValue(id: string, text: string): void;
  /** Whether the statement has typed text the viewer has not been sent. */
  isHeld(id: string): boolean;
  editText(id: string, text: string): void;
  /** Edit a shader cell's WGSL; the cell stays `{ id, shader }`. */
  editShader(id: string, text: string): void;
  /**
   * Make a diagnostic's fix (ticket 1431), as one definition. `change`
   * gives the cells with it made, by `applyFix`: cell `id` with another
   * text, and at most one new cell, which goes directly after it. False
   * when it changes nothing.
   */
  fix(id: string, change: (cells: readonly CellDef[]) => readonly Partial<CellDef>[]): boolean;
  toSlider(id: string): void;
  /** Ticket 2261: make `name := true|false` a checkbox. */
  toCheckbox(id: string): void;
  toConstant(id: string): void;
  /**
   * Ticket 2861: take the cell's slider or checkbox away and leave an
   * `editable` it wrote (`true`, a condition), where `toConstant` makes
   * a constant of it.
   */
  dropControl(id: string): void;
  /**
   * Ticket 2861: whether the plot may change the cell's value (D60 E2).
   * Writes `editable` only where it differs from what the cell is
   * without it: a slider or a checkbox is editable, another cell is not.
   * A string is a condition, such as `"!@playing"`, written as it is.
   */
  setEditable(id: string, on: boolean | string): void;
  setRange(id: string, patch: Omit<SliderDecl, 'transform'>): void;
  /**
   * Set the function a slider's travel is even in, or none for a linear
   * one. `"log"` also gives it a range that can be logarithmic.
   */
  setTransform(id: string, transform: string | undefined): void;
  /**
   * Set a cell's display property (ticket 0416); `undefined` removes it,
   * and an emptied `display` is removed. `typing` debounces the emit
   * like a typed statement; otherwise it is sent at once.
   */
  setDisplay(id: string, name: string, value: DisplayValueLike | undefined, typing?: Typing): void;
  /** The same for several cells at once, as one definition (D61 F6). */
  setDisplays(writes: readonly StyleWrite[], typing?: Typing): void;
  /**
   * Set a cell's `numbers` key (ADR D30 §5, ticket 0212): `'real'` adds
   * it; anything else removes it (ℂ is the default). The text is
   * untouched.
   */
  setNumbers(id: string, value: DisplayValueLike | undefined): void;
  /**
   * Tickets 0543, 2102: hide or show a cell's drawing. Writes
   * `"visible": false` into the cell's `display`, or removes the key
   * (writing `true` where the plot-level `visible` is `false`); nothing
   * else changes. A `visible` that is a condition is left alone.
   */
  setHidden(id: string, hidden: boolean): void;
  /** The same for several cells at once, as one definition (D61 F6). */
  setAllHidden(ids: readonly string[], hidden: boolean): void;
  /** The same for the definition's top-level `display` (ticket 0361). */
  setPlotDisplay(name: string, value: DisplayValueLike | undefined, typing?: Typing): void;
  /**
   * Ticket 1411: set keys of the definition's `view` (undefined removes
   * one). An emptied view stays as `{}`, so the plot returns to its default.
   */
  setView(patch: Record<string, unknown>, typing?: Typing): void;
  /** Ticket 1411: set one key of the top-level `style` (undefined removes it). */
  setStyle(path: string, value: unknown, typing?: Typing): void;
  /** Replace the top-level `style` whole, as one edit (the theme picker, D62 T6). */
  replaceStyle(style: Record<string, unknown>): void;
  /**
   * A slider drag: rounds `value` for the statement, rewrites the slider
   * cell's text to it (`k := 2.3`, ticket 0375) and emits `onValue` with
   * the rounded value, never `onDefinition`.
   */
  slide(name: string, value: number): void;
  /**
   * Ticket 2261: a checkbox was ticked or cleared: rewrites its cell's
   * text (`on := true`) and emits `onValue`, never `onDefinition`.
   */
  check(name: string, value: boolean): void;
  /**
   * The viewer moved a slider (its `value` event): like `setSliderValue`,
   * and the slider cell's text follows, except while the value comes from
   * the user typing in that cell.
   */
  follow(name: string, value: number | boolean): void;
  /**
   * Ticket 2378 (D60 E1): the viewer rewrote an editable literal (a
   * drag of a point, a list member, a destructure's part): the cell's
   * text becomes `value`, the statement as the viewer now reads it,
   * without emitting. A cell being typed in keeps its text.
   */
  followText(id: string, value: string): void;
  /** Send any typed edit not yet sent now. */
  flush(): void;
  destroy(): void;
}

export function createCellsEditor(options: CellsEditorOptions = {}): CellsEditor {
  const debounce = options.debounce ?? 150;
  let doc: CellsDocument = { cells: [] };
  /** The list as written (D61); `doc.cells` is its cells, the same objects. */
  let entries: readonly ListEntry[] = [];
  let folderProblems = new Map<string, DiagnosticLike[]>();
  let diagnostics: readonly DiagnosticLike[] = [];
  /**
   * A setting just changed: its problems were about the text it held, so
   * they go now, not when it is sent (typed text is held until then, and
   * an old message read against new text). Sending it reports any again.
   */
  const forget = (at: readonly (string | number)[]) => {
    const under = (d: DiagnosticLike) =>
      d.path !== undefined && at.every((part, i) => d.path![i] === part);
    if (diagnostics.some(under)) diagnostics = diagnostics.filter(d => !under(d));
  };
  let descriptions: ReadonlyMap<string, DescriptionLike | undefined> = new Map();
  const values = new Map<string, number>();
  /** Ticket 2261: the viewer's value of each checkbox. */
  const flags = new Map<string, boolean>();
  /** The largest `cell-<n>` this editor has handed out, so none is reused. */
  let serial = 0;
  /** Row keys the editor made up; never written out (ticket 0419). */
  let keys = new Set<string>();
  const loaded = (result: Exclude<ReturnType<typeof toDocument>, { reason: string }>) => {
    doc = result.document;
    keys = result.keys;
    entries = result.entries;
    folderProblems = new Map();
    for (const key of keys) serial = Math.max(serial, serialOf(key));
  };

  const definitionListeners = new Set<(d: WrittenDocument) => void>();
  const valueListeners = new Set<(name: string, value: number | boolean) => void>();
  const updateListeners = new Set<(rows?: ReadonlySet<string>) => void>();
  const selectListeners = new Set<(id: string | null, group: readonly string[]) => void>();
  const markListeners = new Set<(id: string | null) => void>();
  let marked: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  /**
   * Statements typed and not yet sent (ticket 2544), with the text the
   * viewer last had: sent by `flush`, or with the next emit.
   */
  const held = new Map<string, string | undefined>();

  const updated = (rows?: ReadonlySet<string>) => {
    for (const cb of [...updateListeners]) cb(rows);
  };
  /** Whether an edit waits to be sent, for a pause or the next frame. */
  const waiting = () => timer !== undefined || frame !== undefined;
  const cancelWaiting = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
  const emitNow = () => {
    cancelWaiting();
    held.clear();
    const copy = writtenDocument(doc, keys, entries);
    for (const cb of [...definitionListeners]) cb(copy);
  };
  const emitLater = () => {
    if (debounce <= 0) return emitNow();
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(emitNow, debounce);
  };
  const emitNextFrame = () => {
    if (typeof requestAnimationFrame === 'undefined') return emitNow();
    frame ??= requestAnimationFrame(emitNow);
  };
  const send = (how: Typing) => (how === 'drag' ? emitNextFrame() : how ? emitLater() : emitNow());
  /** Set while a typed literal goes to `onValue`: its echo must not rewrite the text being typed. */
  let typing = false;
  const indexOf = (id: string) => doc.cells.findIndex(c => c.id === id);
  /** The slider cell that defines `name`, with its literal. */
  const sliderCell = (name: string) => {
    for (const cell of doc.cells) {
      if (cell.slider === undefined || cell.value === undefined) continue;
      const literal = literalDefinition(cell.value);
      if (literal?.name === name) return { cell, literal, slider: cell.slider };
    }
    return null;
  };
  /**
   * Write `value` into the slider cell's text, without emitting: the
   * viewer already has the value through `setValue` (ticket 0375). A
   * range that was left to D28's defaults is written out first, since
   * the defaults follow the literal: the next `set` would otherwise move
   * the range under the slider.
   */
  const rewrite = (name: string, value: number) => {
    const found = sliderCell(name);
    if (!found || found.literal.value === value) return;
    const { cell, literal, slider } = found;
    // Typed text not yet sent keeps its place (ticket 2544).
    if (held.has(cell.id)) return;
    if (slider.min === undefined || slider.max === undefined) {
      const [min, max] = sliderRange(slider, literal.value);
      cell.slider = { ...slider, min, max };
    }
    cell.value = withLiteral(cell.value as string, value);
  };
  /** Ticket 2261: write `value` into the checkbox cell's text, without emitting. The cells written. */
  const rewriteFlag = (name: string, value: boolean): Set<string> => {
    const written = new Set<string>();
    for (const cell of doc.cells) {
      if (!isCheckboxCell(cell) || cell.value === undefined) continue;
      if (booleanDefinition(cell.value)?.name === name) {
        cell.value = withBoolean(cell.value, value);
        written.add(cell.id);
      }
    }
    return written;
  };
  const cellOf = (id: string): CellDef => {
    const cell = doc.cells.find(c => c.id === id);
    if (!cell) throw new Error(`no cell with id ${JSON.stringify(id)}`);
    return cell;
  };
  const structural = () => {
    emitNow();
    updated();
  };
  /** Make `next` the list, without emitting. */
  const relist = (next: readonly ListEntry[]) => {
    entries = next;
    doc.cells = flatCells(next);
  };
  const placed = (at: number | Place, list = entries): Place =>
    typeof at === 'number' ? placeAt(list, at) : at;
  /** Give a cell a row key where it has no id, and the text field every cell has. */
  const newCell = (cell: Partial<CellDef>): CellDef => {
    const id =
      cell.id ??
      freshId(
        doc.cells.map(c => c.id),
        serial
      );
    if (indexOf(id) >= 0) throw new Error(`a cell with id ${JSON.stringify(id)} exists`);
    // A new cell has no written id: its key stays in the editor (I6).
    if (cell.id === undefined) keys.add(id);
    serial = Math.max(serial, serialOf(id));
    const next: CellDef = { ...cell, id };
    if (next.value === undefined && next.text === undefined && next.shader === undefined)
      next.value = '';
    return next;
  };
  const newFolderKey = () =>
    freshFolderKey([
      ...doc.cells.map(c => c.id),
      ...entries.flatMap(e => (e.kind === 'folder' ? [e.key] : [])),
    ]);
  /** A folder's keys replaced, its cells kept. */
  const withProps = (key: string, change: (f: FolderEntry) => Record<string, unknown>) =>
    relist(
      entries.map(e => (e.kind === 'folder' && e.key === key ? { ...e, props: change(e) } : e))
    );
  /** Write one display property; false when nothing changes. */
  const display = (cell: CellDef, name: string, value: DisplayValueLike | undefined): boolean => {
    const next = withProperty(cell.display, name, value);
    if (next === null) return false;
    if (next === undefined) delete cell.display;
    else cell.display = next;
    return true;
  };
  const hide = (cell: CellDef, hidden: boolean): boolean => {
    if (isRecord(cell.display) && typeof cell.display.visible === 'string') return false;
    if (isHidden(cell, doc.display) === hidden) return false;
    const fallback = !(isRecord(doc.display) && doc.display.visible === false);
    return display(cell, 'visible', fallback === !hidden ? undefined : !hidden);
  };

  if (options.definition !== undefined) {
    const result = toDocument(options.definition);
    if ('reason' in result) throw new Error(`cell editor: ${result.reason}`);
    loaded(result);
  }

  const editor: CellsEditor = {
    definition: () => writtenDocument(doc, keys, entries),
    load(definition) {
      const result = toDocument(definition);
      if ('reason' in result) return result.reason;
      cancelWaiting();
      loaded(result);
      updated();
      return null;
    },

    onDefinition(cb) {
      definitionListeners.add(cb);
      return () => definitionListeners.delete(cb);
    },
    onValue(cb) {
      valueListeners.add(cb);
      return () => valueListeners.delete(cb);
    },
    onUpdate(cb) {
      updateListeners.add(cb);
      return () => updateListeners.delete(cb);
    },
    onSelect(cb) {
      selectListeners.add(cb);
      return () => selectListeners.delete(cb);
    },
    select(id, group = []) {
      for (const cb of [...selectListeners]) cb(id, group);
    },
    mark(id) {
      if (id === marked) return;
      marked = id;
      for (const cb of [...markListeners]) cb(id);
    },
    marked: () => marked,
    onMark(cb) {
      markListeners.add(cb);
      return () => markListeners.delete(cb);
    },

    // A path is one into the definition as written. Rows are found in the
    // flat list, so a path into a folder is turned into the flat one here
    // (D61 F3), and a folder's own problem is kept for its row.
    setDiagnostics(all) {
      folderProblems = new Map();
      diagnostics = all;
      if (entries.some(e => e.kind === 'folder')) {
        const { place } = writtenList(writtenEntries(entries, c => c));
        diagnostics = all.flatMap(d => {
          const at = place(d.path ?? []);
          if (!at) return [d];
          if (at.kind === 'cell') return [{ ...d, path: ['cells', at.index, ...at.rest] }];
          const { key } = entries[at.entry] as FolderEntry;
          if (d.severity !== 'info')
            folderProblems.set(key, [...(folderProblems.get(key) ?? []), d]);
          return [];
        });
      }
      updated();
    },
    setDescriptions(byId) {
      descriptions = byId;
      updated();
    },
    followValues(byId) {
      const moved = new Set<string>();
      const next = new Map(descriptions);
      for (const [id, value] of byId) {
        const was = next.get(id);
        if (!was || (was.value?.text === value?.text && was.value?.full === value?.full)) continue;
        next.set(id, { ...was, value });
        moved.add(id);
      }
      if (moved.size === 0) return;
      descriptions = next;
      updated(moved);
    },
    setSliderValue(name, value) {
      if (value === undefined) values.delete(name);
      else values.set(name, value);
      updated();
    },
    setCheckboxValue(name, value) {
      if (value === undefined) flags.delete(name);
      else flags.set(name, value);
      updated();
    },

    cells: () => doc.cells,
    entries: () => entries,
    diagnostics: () => ({ ...diagnosticsByCell(diagnostics, doc), byFolder: folderProblems }),
    allDiagnostics: () => diagnostics,
    plotDisplay: () => doc.display,
    view: () => doc.view,
    style: () => doc.style,
    description: id => descriptions.get(id),
    sliderValue: name => values.get(name),
    checkboxValue: name => flags.get(name),

    add(at = { folder: null, index: entries.length }, cell = {}) {
      const next = newCell(cell);
      relist(inserted(entries, { kind: 'cell', cell: next }, placed(at)));
      structural();
      return next.id;
    },
    remove(id) {
      const index = indexOf(id);
      const out = index < 0 ? null : removed(entries, id);
      if (out?.entry.kind !== 'cell') return null;
      relist(out.entries);
      structural();
      return { cell: structuredClone(out.entry.cell), index };
    },
    move(id, delta) {
      let next = entries;
      for (let i = 0; i < Math.abs(delta); i++) {
        const at = stepPlace(next, id, delta < 0 ? -1 : 1);
        const out = removed(next, id);
        if (!at || !out) return false;
        next = inserted(out.entries, out.entry, at);
      }
      if (next === entries) return false;
      relist(next);
      structural();
      return true;
    },
    moveTo(id, at) {
      const out = removed(entries, id);
      if (!out) return false;
      const next = inserted(out.entries, out.entry, placed(at, out.entries));
      const now = placeOf(next, id);
      if (now?.folder === out.place.folder && now.index === out.place.index) return false;
      relist(next);
      structural();
      return true;
    },
    duplicate(id, at) {
      const place = placed(at);
      const folder = folderOf(entries, id);
      if (!folder) {
        const cell = doc.cells.find(c => c.id === id);
        if (!cell) return null;
        const { id: _id, ...copy } = structuredClone(cell);
        return editor.add(place, copy);
      }
      const { props, cells } = structuredClone(folder);
      delete props.id;
      const key = newFolderKey();
      const copy: FolderEntry = { kind: 'folder', key, props, cells: [] };
      // `freshId` counts from `serial`, so each copy gets its own key.
      copy.cells = cells.map(({ id: _id, ...cell }) => newCell(cell));
      relist(inserted(entries, copy, place));
      structural();
      return key;
    },
    addFolder() {
      const key = newFolderKey();
      const folder: FolderEntry = {
        kind: 'folder',
        key,
        props: { folder: '', cells: null },
        cells: [],
      };
      relist([...entries, folder]);
      structural();
      return key;
    },
    foldCell(id) {
      const out = removed(entries, id);
      if (out?.entry.kind !== 'cell' || out.place.folder !== null) return null;
      const key = newFolderKey();
      const folder: FolderEntry = {
        kind: 'folder',
        key,
        props: { folder: '', cells: null },
        cells: [out.entry.cell],
      };
      relist(inserted(out.entries, folder, out.place));
      structural();
      return key;
    },
    renameFolder(key, title) {
      const folder = folderOf(entries, key);
      if (!folder || folderTitle(folder) === title) return;
      withProps(key, f => ({ ...f.props, folder: title }));
      emitLater();
      updated();
    },
    setCollapsed(key, collapsed) {
      const folder = folderOf(entries, key);
      if (!folder || isCollapsed(folder) === collapsed) return;
      withProps(key, f => withFolderKey(f, 'collapsed', collapsed ? true : undefined));
      structural();
    },
    setFolderHidden(key, hidden) {
      const folder = folderOf(entries, key);
      if (!folder || isFolderHidden(folder) === hidden) return;
      withProps(key, f => withFolderKey(f, 'visible', hidden ? false : undefined));
      structural();
    },
    ungroup(key) {
      const folder = folderOf(entries, key);
      if (!folder) return;
      relist(
        entries.flatMap(e =>
          e === folder ? folder.cells.map((cell): ListEntry => ({ kind: 'cell', cell })) : [e]
        )
      );
      structural();
    },
    removeFolder(key) {
      const folder = folderOf(entries, key);
      if (!folder) return null;
      const index = entries.indexOf(folder);
      relist(entries.filter(e => e !== folder));
      structural();
      return { folder: structuredClone(folder), index };
    },
    restoreFolder(folder, index) {
      relist(inserted(entries, structuredClone(folder), { folder: null, index }));
      structural();
    },
    editValue(id, text) {
      const cell = cellOf(id);
      if (cell.value === text) return;
      // Held until `flush` (ticket 2544): what the viewer last had is kept,
      // to tell a slider typed to a new number from a new definition.
      if (!held.has(id)) held.set(id, cell.value);
      cell.value = text;
      updated();
    },
    isHeld(id) {
      return held.has(id);
    },
    editText(id, text) {
      const cell = cellOf(id);
      if (cell.text === text) return;
      cell.text = text;
      emitLater();
      updated();
    },
    editShader(id, text) {
      const cell = cellOf(id);
      if (cell.shader === text) return;
      cell.shader = text;
      emitLater();
      updated();
    },
    fix(id, change) {
      const cell = cellOf(id);
      const next = change(doc.cells);
      if (next === doc.cells) return false;
      const text = next.find(c => c.id === id);
      if (text && text !== cell) Object.assign(cell, structuredClone(text));
      const added = next.find(c => c.id === undefined);
      const at = placeOf(entries, id);
      if (added && at) {
        const entry: ListEntry = { kind: 'cell', cell: newCell(structuredClone(added)) };
        relist(inserted(entries, entry, { ...at, index: at.index + 1 }));
      }
      structural();
      return true;
    },
    toSlider(id) {
      const cell = cellOf(id);
      const literal = cell.value === undefined ? null : literalDefinition(cell.value);
      if (!literal || cell.slider !== undefined) return;
      const [min, max] = sliderRange({}, literal.value);
      cell.slider = { min, max };
      structural();
    },
    toCheckbox(id) {
      const cell = cellOf(id);
      if (isCheckboxCell(cell) || !booleanDefinition(cell.value ?? '')) return;
      delete cell.slider;
      cell.checkbox = true;
      structural();
    },
    toConstant(id) {
      const cell = cellOf(id);
      if (cell.slider === undefined && !isCheckboxCell(cell)) return;
      delete cell.slider;
      delete cell.checkbox;
      // A constant has no `editable` either (D60 E2, ticket 2378).
      delete cell.editable;
      structural();
    },
    dropControl(id) {
      const cell = cellOf(id);
      if (cell.slider === undefined && !isCheckboxCell(cell)) return;
      const flag = booleanDefinition(cell.value ?? '') !== null;
      delete cell.slider;
      delete cell.checkbox;
      // `true` or `false` with `editable` is a checkbox still; and
      // `"editable": false` says nothing of a constant.
      if (flag || cell.editable === false) delete cell.editable;
      structural();
    },
    setEditable(id, on) {
      const cell = cellOf(id);
      if (typeof on === 'string') {
        const condition = on.trim();
        if (condition === '' || condition === cell.editable) return;
        cell.editable = condition;
        structural();
        return;
      }
      const control = cell.slider !== undefined || cell.checkbox === true;
      const now = cell.editable ?? control;
      if (typeof now !== 'string' && on === now) return;
      // A slider or a checkbox is editable unless it says not; another cell only when it says so.
      if (on === control) delete cell.editable;
      else cell.editable = on;
      structural();
    },
    setRange(id, patch) {
      const cell = cellOf(id);
      if (cell.slider === undefined) return;
      const next: SliderDecl = { ...cell.slider };
      for (const key of ['min', 'max', 'step'] as const) {
        if (!(key in patch)) continue;
        const v = patch[key];
        if (v === undefined || !Number.isFinite(v)) delete next[key];
        else next[key] = v;
      }
      cell.slider = next;
      structural();
    },
    setTransform(id, transform) {
      const cell = cellOf(id);
      const text = transform?.trim() || undefined;
      if (cell.slider === undefined || text === cell.slider.transform) return;
      if (isLogTransform(text)) {
        cell.slider = withLogScale(cell.slider, literalDefinition(cell.value ?? '')?.value ?? 0);
      } else {
        const { transform: _transform, ...rest } = cell.slider;
        cell.slider = text === undefined ? rest : { ...rest, transform: text };
      }
      structural();
    },
    setDisplay(id, name, value, typing = false) {
      editor.setDisplays([{ id, name, value }], typing);
    },
    setDisplays(writes, typing = false) {
      // Every write is made: `some` would stop at the first.
      const changed = writes.filter(w => display(cellOf(w.id), w.name, w.value));
      if (changed.length === 0) return;
      for (const w of changed) forget(['cells', indexOf(w.id), 'display', w.name]);
      send(typing);
      updated();
    },
    setNumbers(id, value) {
      const cell = cellOf(id);
      const next = value === 'real' ? 'real' : undefined;
      if (cell.numbers === next) return;
      if (next === undefined) delete cell.numbers;
      else cell.numbers = next;
      emitNow();
      updated();
    },
    setHidden(id, hidden) {
      editor.setAllHidden([id], hidden);
    },
    setAllHidden(ids, hidden) {
      if (ids.filter(id => hide(cellOf(id), hidden)).length > 0) structural();
    },
    setPlotDisplay(name, value, typing = false) {
      const next = withProperty(doc.display, name, value);
      if (next === null) return;
      if (next === undefined) delete doc.display;
      else doc.display = next;
      forget(['display', name]);
      send(typing);
      updated();
    },
    setView(patch, typing = false) {
      const next = withView(doc.view, patch);
      if (next === null) return;
      doc.view = next;
      send(typing);
      updated();
    },
    setStyle(path, value, typing = false) {
      const next = withStylePath(doc.style, path, value);
      if (next === null) return;
      doc.style = next;
      send(typing);
      updated();
    },
    replaceStyle(style) {
      if (JSON.stringify(style) === JSON.stringify(doc.style ?? {})) return;
      doc.style = { ...style };
      emitNow();
      updated();
    },
    slide(name, value) {
      const found = sliderCell(name);
      let v = value;
      if (found) {
        v = sliderStatementValue(value, sliderSpan(found.slider, found.literal.value));
      }
      rewrite(name, v);
      values.set(name, v);
      for (const cb of [...valueListeners]) cb(name, v);
      // Only its own row: what the others work out to follows through
      // `followValues`, and drawing every row (and every style panel) on
      // each input event made a drag lag (ticket 2725).
      updated(new Set(found ? [found.cell.id] : []));
    },
    check(name, value) {
      const moved = rewriteFlag(name, value);
      flags.set(name, value);
      for (const cb of [...valueListeners]) cb(name, value);
      updated(moved);
    },
    // A value the viewer moved (a drag) changes its own row only, so only
    // that row is drawn again: on every pointer move, the whole list was.
    follow(name, value) {
      if (typeof value === 'boolean') {
        flags.set(name, value);
        updated(rewriteFlag(name, value));
        return;
      }
      values.set(name, value);
      const found = sliderCell(name);
      if (found && !typing) {
        rewrite(name, sliderStatementValue(value, sliderSpan(found.slider, found.literal.value)));
      }
      updated(new Set(found ? [found.cell.id] : []));
    },
    followText(id, value) {
      const cell = doc.cells.find(c => c.id === id);
      if (!cell || cell.value === undefined || cell.value === value || typing) return;
      if (waiting() || held.has(id)) return;
      cell.value = value;
      updated(new Set([id]));
    },
    flush() {
      if (held.size > 0) {
        // A live slider typed to a new number is the same slider at a new
        // value: `onValue`, not a new definition (ticket 0375). Anything
        // else goes through `set`.
        let define = false;
        const moves: { name: string; value: number }[] = [];
        for (const [id, sent] of held) {
          const cell = doc.cells.find(c => c.id === id);
          if (!cell) continue;
          // A slider or checkbox retyped as something that defines no name
          // (`k := 2` → `y = sin(x)`) is no longer one (ticket 2701): the
          // control goes, as `toConstant` takes it, rather than leaving an
          // error that only the row's kind button clears. Only on commit,
          // so a half-typed statement never loses its range.
          if (
            (cell.slider !== undefined || isCheckboxCell(cell)) &&
            definedName(cell.value ?? '') === null
          ) {
            delete cell.slider;
            delete cell.checkbox;
            delete cell.editable;
            define = true;
            continue;
          }
          const before = sent === undefined ? null : literalDefinition(sent);
          const after = cell.value === undefined ? null : literalDefinition(cell.value);
          if (
            cell.slider !== undefined &&
            before !== null &&
            after !== null &&
            after.name === before.name &&
            values.has(after.name)
          ) {
            // The plot plans a definition, not a value: a problem it found
            // in the old number goes only with a new definition (ticket 2867).
            if (diagnosticsByCell(diagnostics, doc).byCell.has(id)) define = true;
            else if (after.value !== before.value) moves.push(after);
          } else if (sent !== cell.value) define = true;
        }
        held.clear();
        if (define || waiting()) emitNow();
        else if (moves.length > 0) {
          typing = true;
          try {
            for (const { name, value } of moves) {
              values.set(name, value);
              for (const cb of [...valueListeners]) cb(name, value);
            }
          } finally {
            typing = false;
          }
        }
        updated();
        return;
      }
      if (waiting()) emitNow();
    },
    destroy() {
      cancelWaiting();
      definitionListeners.clear();
      valueListeners.clear();
      updateListeners.clear();
    },
  };
  return editor;
}
