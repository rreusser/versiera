/**
 * A row on the page: its elements and what it shows now.
 */

import type { SettingsPanel } from './settings.js';
import type { CellsEditor } from './editor.js';
import { folderTitle } from '../folders.js';
import type { SliderMain, Elements } from './elements.js';
import type { SectionsPanel, StylePanel, StyleRow } from '../style.js';
import type { KindIcon } from '../icons.js';
import type { FolderEntry, Place } from '../folders.js';
import type { CellKind } from './document.js';

/**
 * How a row's text shows: its text box, open to type in; a statement's
 * source, closed and read-only; or a statement typeset, a note rendered.
 * A closed or rendered text opens on a click or Enter.
 */
export type TextShown = 'open' | 'closed' | 'rendered';

export interface Row {
  el: HTMLElement;
  type: CellKind;
  shows: TextShown;
  input: HTMLInputElement | HTMLTextAreaElement;
  highlight: HTMLElement | null;
  /**
   * The cell's kind as an icon in the row's gutter (ticket 0420); its
   * tooltip (`kindTip`) gives the inferred meaning and its reason.
   */
  kind: HTMLButtonElement;
  kindTip: HTMLElement;
  /** The `KindIcon` drawn in `kind`, so it is redrawn only on change. */
  icon?: KindIcon;
  sliderBox: HTMLElement;
  /** Ticket 0670: whether a click on the kind icon toggles `visible`. */
  hideable: boolean;
  /** Set by a drag of the kind icon, so the click that ends it toggles nothing. */
  dragged: boolean;
  del: HTMLButtonElement;
  /** Puts the cell in a new folder (ticket 2518). */
  fold: HTMLButtonElement;
  problems: HTMLElement;
  /** The style toggle in the corner slot and its panel (ticket 0416), made on first need. */
  styleSlot: HTMLElement;
  style?: {
    toggle: HTMLButtonElement;
    box: HTMLElement;
    /** The style of a cell that draws; made when it first has properties. */
    panel?: StylePanel;
    /** The settings of a cell that defines a written-out value (ticket 2861). */
    settings?: SettingsPanel;
    /** Rows not yet shown: a closed panel takes them when it opens. */
    pending?: { rows: readonly StyleRow[]; label: string };
  };
  /**
   * A note's rendered markdown (ticket 0376), shown in place of its
   * textarea except while it is being edited; `noteText` is what it was
   * last rendered from.
   */
  noteView?: HTMLElement;
  noteText?: string;
  /** The typeset formula under a statement's input (ticket 0352). */
  formula: HTMLElement;
  /**
   * The formula preview and the problems (ticket 0618): `under` holds
   * their place in the row, `underBox` their contents. While the row is
   * typed in, `under` keeps the height it had when focus arrived and
   * `underBox` floats over the rows below, so nothing reflows.
   */
  under: HTMLElement;
  underBox: HTMLElement;
  /** What the cell works out to (`valueLine`). */
  value: HTMLElement;
  /** `problemsKey` of what `problems` shows now. */
  shownProblems?: string;
  /** What its callouts were drawn from, to leave them as they are when it is the same. */
  drawnProblems?: string;
  /** The focus is on one of its problems' buttons or links (ticket 1431). */
  acting?: boolean;
  /** Problems held back until typing pauses (ticket 0618). */
  pending?: () => void;
  /** Rendered in full once: a frozen row (ticket 0618) still gets its first render. */
  rendered?: boolean;
  /** The source and error state `formula` was last computed for, and its TeX. */
  formulaKey?: string;
  tex?: string | null;
  /** The statement's input and its underline overlay. */
  field: HTMLElement;
  /** Whether `tex` is a slider's plain `k := 2.3` (no preview while editing). */
  texIsLiteral?: boolean;
  /** The text works out to a constant: its value is the preview while editing (ticket 2689). */
  isConstant?: boolean;
  /**
   * Left with Escape while it has no formula (an error, ticket 1392): its
   * source shows `closed` whenever it has none, until it is edited again.
   */
  leftClosed?: boolean;
  /** Range inputs, kept while the row's cell stays a slider. */
  slider?: {
    control: SliderMain;
    range: HTMLInputElement;
    readout: HTMLOutputElement;
  };
}

/** A folder's row (D61 F5), and the line after its cells that adds to it. */
export interface FolderRow {
  el: HTMLElement;
  /** The last press of its icon became a drag: the click that ends it is none. */
  dragged: boolean;
  /** Opens and closes the folder; what the row's focus is on, as a closed cell's text. */
  toggle: HTMLButtonElement;
  handle: HTMLButtonElement;
  title: HTMLInputElement;
  count: HTMLElement;
  /** On a closed folder: how many of its cells have a problem. */
  mark: HTMLButtonElement;
  eye: HTMLButtonElement;
  styleToggle: HTMLButtonElement;
  ungroup: HTMLButtonElement;
  del: HTMLButtonElement;
  problems: HTMLElement;
  /** The style panel over its cells, made when first opened. */
  style?: { box: HTMLElement; panel: SectionsPanel };
  end: HTMLElement;
  addCell: HTMLButtonElement;
  addNote: HTMLButtonElement;
}

/** What the reader calls a folder: `folder “Labels”`. */
export const folderWhat = (f: FolderEntry): string =>
  folderTitle(f).trim() === '' ? 'the untitled folder' : `folder “${folderTitle(f)}”`;

/**
 * The list on the page, as the parts of the editor that act on it see it
 * (dragging, the inserter, deletion, the page's keys, the style panels):
 * each takes the members it needs. All are closures: they can be taken out
 * of it.
 */
export interface ListView {
  readonly doc: Document;
  readonly editor: CellsEditor;
  readonly ui: Elements;
  /** The whole editor, the cells with their adders, and the rows alone. */
  readonly root: HTMLElement;
  readonly cellsView: HTMLElement;
  readonly list: HTMLElement;
  /** The rows by the cell's id, and the folders' by their key. */
  readonly rows: ReadonlyMap<string, Row>;
  readonly folders: ReadonlyMap<string, FolderRow>;
  /** The rows shown, cells and folders, for moving between them. */
  shownKeys(): string[];
  /** The key of the cell's or folder's row that `target` is in. */
  keyAt(target: Element | null): string | null;
  /** The place below a row: first in an open folder, for its row. */
  placeBelow(id: string): Place | null;
  /** Focus a row's text, open; the row, closed; its handle; "+ Add cell". */
  focusRow(id: string): void;
  focusClosed(id: string): void;
  focusHandle(id: string): void;
  focusAdd(): void;
  /** Say something, or where a row now is, to a screen reader. */
  announce(message: string): void;
  announceAt(verb: string, id: string): void;
}
