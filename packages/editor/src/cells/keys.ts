/**
 * What a key or the pointer does to a row, apart from the rows themselves
 * (guide/editor-keys.md lists the keys).
 */
/** What happened to the kind icon, for `tipAfter`. */
export type TipEvent =
  | { type: 'enter' | 'leave'; pointer: string }
  | { type: 'press'; pointer: string }
  | { type: 'focus'; focusVisible: boolean }
  | { type: 'blur' | 'escape' };

/**
 * Whether the kind icon's tooltip is open after `event` (ticket 0543).
 * A mouse opens it by hovering and closes it by leaving or clicking, so
 * a click never leaves it stuck open. Keyboard focus opens it; focus that
 * comes with a click does not. A touch has no hover: a tap toggles it.
 * Escape and blur close it (WCAG 1.4.13).
 */
export function tipAfter(open: boolean, event: TipEvent): boolean {
  switch (event.type) {
    case 'enter':
      return event.pointer === 'mouse' ? true : open;
    case 'leave':
      return event.pointer === 'mouse' ? false : open;
    case 'press':
      return event.pointer === 'mouse' ? false : !open;
    case 'focus':
      return event.focusVisible || open;
    case 'blur':
    case 'escape':
      return false;
  }
}

/** The keys and modifiers of a `keydown`, for `rowArrowKey`. */
export type RowKey = Pick<
  KeyboardEvent,
  'key' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'isComposing'
>;

/**
 * Where a row's focus is, for `rowArrowKey`: `'closed'` is a typeset
 * statement, a closed source, a rendered note, or a shader or an empty
 * note that is selected and not open; a caret is the text of the last two.
 */
export type RowFocus = 'closed' | { atStart: boolean; atEnd: boolean };

/** What ↑ / ↓ do on a row: focus a neighbor, move the row, or copy it. */
export type RowArrowAction = { action: 'focus' | 'move' | 'copy'; delta: -1 | 1 } | null;

/**
 * ↑ / ↓ with no text box open (ticket 1394). On a closed row they focus
 * the row above or below; Alt+↑ / ↓ move it and Alt+Shift+↑ / ↓ copy it,
 * as on the kind icon (tickets 0421, 1395). In a shader's or an empty
 * note's text, ↑ at the caret's start and ↓ at its end leave for the
 * neighbor; anywhere else the caret moves (`null`). `k` and `j` are ↑ and
 * ↓ on a closed row, unmodified; in text they are letters (ticket 2523).
 */
export function rowArrowKey(k: RowKey, focus: RowFocus): RowArrowAction {
  if (k.ctrlKey || k.metaKey || k.isComposing) return null;
  if (k.key === 'j' || k.key === 'k') {
    if (focus !== 'closed' || k.altKey || k.shiftKey) return null;
    return { action: 'focus', delta: k.key === 'k' ? -1 : 1 };
  }
  if (k.key !== 'ArrowUp' && k.key !== 'ArrowDown') return null;
  const delta = k.key === 'ArrowUp' ? -1 : 1;
  if (focus === 'closed') {
    if (k.altKey) return { action: k.shiftKey ? 'copy' : 'move', delta };
    return k.shiftKey ? null : { action: 'focus', delta };
  }
  if (k.altKey || k.shiftKey) return null;
  return (delta < 0 ? focus.atStart : focus.atEnd) ? { action: 'focus', delta } : null;
}

/** The id `delta` rows from `id`, or `null` past the first or last row. */
export function neighborRow(ids: readonly string[], id: string, delta: number): string | null {
  const at = ids.indexOf(id);
  if (at < 0) return null;
  return ids[at + delta] ?? null;
}

/**
 * Backspace / Delete on a row (ticket 1961): on a closed row or its icon
 * (`'closed'`), or in an empty text box (`'empty'`), they ask to remove the row
 * (ticket 2692) and then send the focus up (Backspace) or down (Delete). Anywhere else, or
 * with a modifier, they do nothing new (`null`).
 */
export function rowDeleteKey(
  k: RowKey,
  focus: 'closed' | 'empty' | null
): { toward: -1 | 1 } | null {
  if (k.key !== 'Backspace' && k.key !== 'Delete') return null;
  if (!focus || k.altKey || k.shiftKey || k.ctrlKey || k.metaKey || k.isComposing) return null;
  return { toward: k.key === 'Backspace' ? -1 : 1 };
}

/** Where Backspace and Delete are the element's own, not the selected cell's (ticket 2687). */
export const DELETE_EDITS =
  'input, textarea, select, [contenteditable], dialog, [role="dialog"], [role="menu"], [role="listbox"], .cell-style';
