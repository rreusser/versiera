/**
 * The full-bleed workspace (tickets 1375, 1408): the editor pane and the
 * plot fill the window below the header, with a divider between them
 * that sets the editor's width. The example pages and the editor page
 * share it, and share the width the reader picks.
 *
 * The editor pane collapses, to give the plot the window: by the button
 * on the divider, or by dragging the divider past half the pane's least
 * width; dragging it back out, or the button again, opens it at the
 * width it had. Collapsed is the page's state only: it is not stored, and
 * the definition knows nothing of it.
 */
import { EDITOR_WIDTH_KEY, MIN_EDITOR_WIDTH, MIN_PLOT_WIDTH, clampWidth } from './editor-state.js';

/** Dragged nearer the window's edge than this, the editor collapses. */
export const COLLAPSE_AT = MIN_EDITOR_WIDTH / 2;

/** The editor's share of the window before the divider is moved. */
const DEFAULT_WIDTH_FRACTION = 0.38;

/** `localStorage`, or `null` where reading it throws (private mode, blocked storage). */
export function storage(win: Window | null): Storage | null {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

export function load(store: Storage | null, key: string): string | null {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function save(store: Storage | null, key: string, value: string): void {
  try {
    store?.setItem(key, value);
  } catch {
    // Quota or blocked storage: the page works, it just won't remember.
  }
}

/**
 * Lay `el` out full-bleed and put a divider between `workspace`'s editor
 * pane and `viewerColumn`. Returns a teardown function.
 */
export function mountFullBleed(
  el: HTMLElement,
  workspace: HTMLElement,
  viewerColumn: HTMLElement
): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const store = storage(win);
  doc.body.classList.add('full-bleed');
  el.classList.add('editor-page');

  const divider = doc.createElement('div');
  divider.className = 'editor-divider';
  divider.tabIndex = 0;
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-label', 'Editor width');
  workspace.insertBefore(divider, viewerColumn);
  const collapse = doc.createElement('button');
  collapse.type = 'button';
  collapse.className = 'editor-collapse';
  divider.append(collapse);

  const storedWidth = Number(load(store, EDITOR_WIDTH_KEY));
  let width = storedWidth > 0 ? storedWidth : NaN;
  const apply = (next: number, persist: boolean) => {
    const total = workspace.clientWidth;
    width = total > 0 ? clampWidth(next, total) : next;
    workspace.style.setProperty('--editor-width', `${width}px`);
    divider.setAttribute('aria-valuenow', String(width));
    divider.setAttribute('aria-valuemin', String(MIN_EDITOR_WIDTH));
    divider.setAttribute(
      'aria-valuemax',
      String(Math.max(MIN_EDITOR_WIDTH, total - MIN_PLOT_WIDTH))
    );
    if (persist) save(store, EDITOR_WIDTH_KEY, String(width));
  };
  apply(Number.isNaN(width) ? workspace.clientWidth * DEFAULT_WIDTH_FRACTION : width, false);

  let collapsed = false;
  const setCollapsed = (next: boolean) => {
    collapsed = next;
    workspace.classList.toggle('editor-collapsed', next);
    const label = next ? 'Show the editor' : 'Hide the editor';
    collapse.textContent = next ? '›' : '‹';
    collapse.title = label;
    collapse.setAttribute('aria-label', label);
    collapse.setAttribute('aria-expanded', String(!next));
    divider.setAttribute('aria-valuenow', String(next ? 0 : width));
  };
  setCollapsed(false);
  collapse.addEventListener('pointerdown', e => e.stopPropagation());
  collapse.addEventListener('click', () => setCollapsed(!collapsed));

  let drag: { pointerId: number; offset: number } | null = null;
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    divider.setPointerCapture(e.pointerId);
    drag = { pointerId: e.pointerId, offset: e.clientX - divider.getBoundingClientRect().left };
    workspace.classList.add('resizing');
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const x = e.clientX - drag.offset - workspace.getBoundingClientRect().left;
    // Past half the least width it collapses; back out, it opens at the pointer.
    if (x < COLLAPSE_AT) {
      if (!collapsed) setCollapsed(true);
      return;
    }
    if (collapsed) setCollapsed(false);
    apply(x, false);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag = null;
    workspace.classList.remove('resizing');
    // A collapse keeps the width it had, for when it opens again.
    if (!collapsed) apply(width, true);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 64 : 16;
    // At its least width, one more step left collapses it; right opens it.
    if (collapsed && (e.key === 'ArrowRight' || e.key === 'End')) setCollapsed(false);
    else if (e.key === 'ArrowLeft' && width <= MIN_EDITOR_WIDTH) setCollapsed(true);
    else if (e.key === 'ArrowLeft') apply(width - step, true);
    else if (e.key === 'ArrowRight') apply(width + step, true);
    else if (e.key === 'Home') apply(MIN_EDITOR_WIDTH, true);
    else if (e.key === 'End') apply(Infinity, true);
    else return;
    e.preventDefault();
  };
  // Keep the width inside the window as it is resized.
  const onResize = () => apply(width, false);
  divider.addEventListener('pointerdown', onPointerDown);
  divider.addEventListener('pointermove', onPointerMove);
  divider.addEventListener('pointerup', onPointerUp);
  divider.addEventListener('pointercancel', onPointerUp);
  divider.addEventListener('keydown', onKeyDown);
  win?.addEventListener('resize', onResize);

  return () => {
    win?.removeEventListener('resize', onResize);
    divider.remove();
    workspace.classList.remove('editor-collapsed');
    el.classList.remove('editor-page');
    doc.body.classList.remove('full-bleed');
  };
}
