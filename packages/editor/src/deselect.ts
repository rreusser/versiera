/**
 * Clearing an example's selection from the page around its plot (ticket
 * 2656). The plot clears it on a click on empty space (D59 P3), but a
 * field fills the view and leaves none: so Escape clears it, wherever
 * the focus is, and so does a click on the page that is not on a control.
 */

/** What a click acts on, so that it does not clear: anywhere, and within the example. */
const CONTROLS =
  'a, button, input, select, label, summary, dialog, [role="menu"], [role="listbox"], [role="dialog"]';
const EDITOR_PARTS = `${CONTROLS}, textarea, [tabindex], [contenteditable], .cell, .folder-row, .plot-settings`;

/** The part of an element `clickClears` reads. */
interface Clicked {
  closest(selectors: string): unknown;
}

/** Whether a click on `target` clears: `inside` the example, or on the page around it. */
export function clickClears(target: Clicked, inside: boolean): boolean {
  return target.closest(inside ? EDITOR_PARTS : CONTROLS) === null;
}

/**
 * Calls `clear` on Escape that nothing else took (a list of names, a
 * menu, a text box that it closes) and on a click that `clickClears`.
 * Clicks on `viewer` are the plot's own. Returns what undoes it.
 */
export function mountDeselect(
  example: HTMLElement,
  viewer: HTMLElement,
  clear: () => void
): () => void {
  const doc = example.ownerDocument;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) clear();
  };
  const onClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target?.closest || viewer.contains(target)) return;
    if (clickClears(target, example.contains(target))) clear();
  };
  doc.addEventListener('keydown', onKey);
  doc.addEventListener('click', onClick);
  return () => {
    doc.removeEventListener('keydown', onKey);
    doc.removeEventListener('click', onClick);
  };
}
