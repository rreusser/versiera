/**
 * Between two rows: where the pointer rests at the center of the edge two
 * rows share (or the first one's top), a line with "+ cell" and "+ note"
 * that add there. A mouse only: a finger has no hover, and adds below the
 * row it selected. The line shows at once, to say the pointer is on the
 * edge, and the buttons after a pause (ticket 2805); both only at the center
 * (ticket 2791), so resting elsewhere shows nothing.
 */

import { placeOf } from '../folders.js';
import { keepFocus } from './elements.js';
import type { Place } from '../folders.js';
import { NEW_SHADER } from './document.js';
import type { ListView } from './rows.js';
import type { CellDef } from './document.js';

export interface Inserter {
  readonly element: HTMLElement;
  /** `o` or `O` on a closed row: open it under the row, or above. */
  openByKey(id: string, e: KeyboardEvent, closed: boolean): void;
  destroy(): void;
}

export function createInserter({
  doc,
  editor,
  ui: { make },
  root,
  cellsView,
  list,
  rows,
  folders,
  keyAt,
  placeBelow,
  focusRow,
  dragging,
}: Pick<
  ListView,
  | 'doc'
  | 'editor'
  | 'ui'
  | 'root'
  | 'cellsView'
  | 'list'
  | 'rows'
  | 'folders'
  | 'keyAt'
  | 'placeBelow'
  | 'focusRow'
> & {
  /** Whether a row is being dragged: nothing opens then. */
  dragging(): boolean;
}): Inserter {
  const element = make('div', 'cell-inserter');
  element.hidden = true;

  const buttonBox = make('div', 'cell-inserter-buttons');
  let place: Place | null = null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let edge = '';

  /** Opened by `o` or `O`: the next key chooses, and the pointer does not close it. */
  let byKey = false;

  const hide = () => {
    clearTimeout(timer);
    edge = '';
    element.hidden = true;
    if (byKey) doc.removeEventListener('keydown', onKey, true);
    byKey = false;
    element.classList.remove('by-key');
  };

  /** Show its line on a row's top or bottom edge, and its buttons at the center unless they are to wait. */
  const show = (key: string, above: boolean, buttons = true): boolean => {
    const el = (rows.get(key) ?? folders.get(key))?.el;
    const at = above ? placeOf(editor.entries(), key) : placeBelow(key);
    const now = el?.getBoundingClientRect();
    if (!at || !now || !el?.isConnected) return false;
    const view = root.getBoundingClientRect();
    place = at;
    element.style.top = `${(above ? now.top : now.bottom) - view.top}px`;
    buttonBox.style.left = `${view.width / 2}px`;
    buttonBox.hidden = !buttons;
    element.hidden = false;
    return true;
  };

  /** After `o`: `c` adds a cell, `n` a note and `s` a shader; any other key closes it, and Escape does only that. */
  const onKey = (e: KeyboardEvent) => {
    const key = e.ctrlKey || e.metaKey || e.altKey ? '' : e.key.toLowerCase();
    if (key === 'c' || key === 'n' || key === 's' || key === 'escape') {
      e.preventDefault();
      e.stopPropagation();
    }
    if (key === 'c') insertHere();
    else if (key === 'n') insertHere({ text: '' });
    else if (key === 's') insertHere({ shader: NEW_SHADER });
    else hide();
  };

  /**
   * `o` on a closed row opens the inserter under it, and `O` above it, as
   * in vi; the next key chooses what to add (`onKey`).
   */
  const openByKey = (id: string, e: KeyboardEvent, closed: boolean) => {
    if (!closed || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing)
      return;
    if (e.key !== 'o' && e.key !== 'O') return;
    e.preventDefault();
    hide();
    if (!show(id, e.key === 'O')) return;
    byKey = true;
    element.classList.add('by-key');
    doc.addEventListener('keydown', onKey, true);
  };

  const insertHere = (cell?: Partial<CellDef>) => {
    const at = place;
    hide();
    if (!at) return;
    editor.flush();
    focusRow(editor.add(at, cell));
  };

  /** How near a row's edge the pointer is on it, in px. */
  const REACH = 6;

  /** How near the edge's center, along it, in px: well within the buttons it opens. */
  const CENTER = 40;

  /** How long the pointer rests on the line before its buttons show, in ms. */
  const PAUSE = 350;

  const onInsertHover = (e: Event) => {
    const ev = e as PointerEvent;
    const t = ev.target as Element | null;
    if (element.contains(t) || byKey) return;
    const key = ev.pointerType === 'mouse' && !dragging() && ev.buttons === 0 ? keyAt(t) : null;
    // Not over a row's own handle or actions, which sit on its top edge.
    const el =
      key === null || t?.closest('.cell-gutter, .cell-actions')
        ? null
        : (rows.get(key) ?? folders.get(key))?.el;
    const box = el?.getBoundingClientRect();
    const above = box !== undefined && ev.clientY - box.top <= REACH;
    const below = box !== undefined && box.bottom - ev.clientY <= REACH;
    const view = root.getBoundingClientRect();
    const central = Math.abs(ev.clientX - (view.left + view.width / 2)) <= CENTER;
    if (!box || key === null || !central || (!above && !below)) return hide();
    const now = `${key}:${above}`;
    if (now === edge) return;
    hide();
    edge = now;
    show(key, above, false);
    timer = setTimeout(() => show(key, above), PAUSE);
  };

  for (const [label, title, cell] of [
    ['+ cell', 'Add a cell here', undefined],
    ['+ note', 'Add a note here', { text: '' }],
    ['+ shader', 'Add a WGSL shader here', { shader: NEW_SHADER }],
  ] as const) {
    const b = make('button', undefined, label);
    b.type = 'button';
    b.title = title;
    // Its key after `o`, shown while that is how it was opened.
    b.dataset.key = label[2];
    // Reached with a mouse; the keyboard has Alt+Enter and Alt+Shift+Enter.
    b.tabIndex = -1;
    b.addEventListener('click', () => insertHere(cell));
    buttonBox.append(b);
  }
  element.append(buttonBox);
  buttonBox.addEventListener('mousedown', keepFocus);
  list.addEventListener('pointermove', onInsertHover);
  cellsView.addEventListener('pointerleave', hide);
  list.addEventListener('pointerdown', hide);
  const offDefinition = editor.onDefinition(hide);
  return {
    element,
    openByKey,
    destroy() {
      hide();
      offDefinition();
    },
  };
}
