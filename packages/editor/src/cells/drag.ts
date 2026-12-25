/** Dragging a row by its handle to another place, or a copy of it. */

import { scrollersOf } from './elements.js';
import { dropItems, dropTarget, folderOf } from '../folders.js';
import type { ListView, Row } from './rows.js';
import type { DropTarget, Place } from '../folders.js';

/** Pixels a second to scroll `el` with a dragging pointer at `y`: 0 unless near its visible edge. */
function edgeSpeed(el: Element, y: number): number {
  const height = el.ownerDocument.defaultView?.innerHeight ?? 0;
  const page = el === el.ownerDocument.scrollingElement;
  const box = page ? { top: 0, bottom: height } : el.getBoundingClientRect();
  const top = Math.max(0, box.top);
  const bottom = Math.min(height, box.bottom);
  const margin = Math.min(48, (bottom - top) / 4);
  const past = y < top + margin ? y - top - margin : Math.max(0, y - bottom + margin);
  return 900 * Math.max(-1, Math.min(1, past / margin));
}

export interface RowDrag {
  /** The line that shows where the row will land. */
  readonly indicator: HTMLElement;
  /** A pointer went down on the handle of the row `id`. */
  start(id: string, down: PointerEvent): void;
  /** Whether a pointer that went down on a handle is still down. */
  active(): boolean;
  destroy(): void;
}

export function createRowDrag({
  doc,
  editor,
  ui: { make },
  root,
  rows,
  folders,
  focusHandle,
  announceAt,
  duplicateTo,
}: Pick<
  ListView,
  'doc' | 'editor' | 'ui' | 'root' | 'rows' | 'folders' | 'focusHandle' | 'announceAt'
> & {
  /** Put a copy of a row at a place. */
  duplicateTo(id: string, at: Place): void;
}): RowDrag {
  const indicator = make('div', 'cell-drop-indicator');
  indicator.setAttribute('aria-hidden', 'true');
  indicator.hidden = true;
  /** Ends the drag under way with nothing moved. */
  let cancel: (() => void) | null = null;

  /**
   * Drag a row by its handle (ticket 0421), with pointer events, so a
   * mouse, a pen and a finger all work. Nothing happens until the
   * pointer has moved a few pixels, so a click or tap still focuses the
   * icon and opens its tooltip. While dragging, the row follows the
   * pointer and a line shows where it will land; Escape cancels. The
   * drop is one `moveTo`, so the definition changes exactly as for the
   * keyboard. The handle has `touch-action: none`, so a finger on it
   * drags the row instead of scrolling the page.
   *
   * With Alt (Option) held when the pointer goes down, the drag copies
   * (ticket 1395): the row stays put, the line marks where the copy
   * goes, and the drop is one `duplicate`. The modifier at the start
   * decides; releasing it mid-drag does not switch.
   *
   * Places are measured from the list's own top (ticket 2519), so they
   * hold whatever scrolls: the page, the text column beside the plot or
   * a figure's editor. Held near an edge of it, the pointer scrolls it.
   *
   * A folder's row drags the folder with its cells, and a closed folder
   * that would take the dragged cell is lit instead of a line (D61 F5;
   * `dropItems`, `dropTarget`).
   */
  const start = (id: string, down: PointerEvent) => {
    if (!down.isPrimary || down.button !== 0 || cancel) return;
    const row = rows.get(id);
    const own = folders.get(id);
    const handle = row?.kind ?? own?.handle;
    if (!handle) return;
    const startY = down.clientY;
    const view = doc.defaultView;
    const listTop = () => root.getBoundingClientRect().top;
    const startAt = startY - listTop();
    /** The pointer's last height in the window. */
    let pointerY = startY;
    let frame = 0;
    let lastFrame = 0;
    /** How far the moving elements can go and stay in the list. */
    let reach = { up: 0, down: 0 };
    const scrollers = scrollersOf(root);
    const copying = down.altKey;
    let active = false;
    // Every element that moves: the row, or a folder's rows.
    let parts: HTMLElement[] = [];
    // What it can land on, from the list's top, captured when the drag starts.
    let items: ReturnType<typeof dropItems> = [];
    let target: DropTarget | null = null;
    const light = (key: string | undefined) => {
      for (const [k, f] of folders) f.el.classList.toggle('drop-into', k === key);
    };
    const finish = (drop: boolean) => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onCancel);
      doc.removeEventListener('keydown', onKey, true);
      doc.removeEventListener('scroll', follow, true);
      if (frame) view?.cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(down.pointerId)) handle.releasePointerCapture(down.pointerId);
      cancel = null;
      if (!active) return;
      for (const part of parts) {
        part.classList.remove('dragging');
        part.style.transform = '';
        part.style.clipPath = '';
      }
      root.classList.remove('is-dragging', 'is-copying');
      indicator.hidden = true;
      light(undefined);
      if (drop && target && copying) return duplicateTo(id, target.place);
      if (drop && target && editor.moveTo(id, target.place)) announceAt('Moved', id);
      focusHandle(id);
    };
    const begin = () => {
      active = true;
      if (row) row.dragged = true;
      if (own) own.dragged = true;
      const top = listTop();
      const entries = editor.entries();
      const folder = folderOf(entries, id);
      // A copy lands among all the rows, the original included.
      items = dropItems(entries, copying ? null : id, folder !== undefined, (key, part) => {
        const f = folders.get(key);
        const node = part === 'end' ? f?.end : (f?.el ?? rows.get(key)?.el);
        const box = (node as HTMLElement).getBoundingClientRect();
        return { top: box.top - top, bottom: box.bottom - top };
      });
      parts = row ? [row.el] : own ? [own.el, own.end] : [];
      for (const c of folder?.cells ?? []) parts.push((rows.get(c.id) as Row).el);
      const boxes = parts.map(p => p.getBoundingClientRect()).filter(b => b.height > 0);
      const list = root.getBoundingClientRect();
      // A row taller than a few lines (a long note) would cover the list
      // it is dragged over, and stop as soon as its far end met the
      // list's: only a strip of it, where it was taken, shows and moves.
      const STRIP = 72;
      const tall = parts.length === 1 && boxes.length === 1 && boxes[0].height > 2 * STRIP;
      const from = tall
        ? Math.min(boxes[0].height - STRIP, Math.max(0, startY - boxes[0].top - STRIP / 2))
        : 0;
      if (tall && !copying)
        parts[0].style.clipPath = `inset(${from}px 0 ${boxes[0].height - from - STRIP}px 0)`;
      const first = tall ? boxes[0].top + from : Math.min(...boxes.map(b => b.top));
      const last = tall ? first + STRIP : Math.max(...boxes.map(b => b.bottom));
      reach = { up: Math.min(0, list.top - first), down: Math.max(0, list.bottom - last) };
      for (const part of parts) part.classList.add('dragging');
      row?.el.classList.remove('tip-open');
      root.classList.add('is-dragging');
      if (copying) root.classList.add('is-copying');
    };
    /** Put the row, the line and the target where the pointer is: it moved, or the list did. */
    const follow = () => {
      if (!active) return;
      const at = pointerY - listTop();
      if (!copying) {
        const by = Math.min(reach.down, Math.max(reach.up, at - startAt));
        for (const part of parts) part.style.transform = `translateY(${by}px)`;
      }
      target = dropTarget(items, at);
      // The line goes in the gap the row will take: above the row it
      // would land before, or under the last one.
      const line = target?.line;
      indicator.hidden = line === undefined;
      if (line !== undefined) indicator.style.top = `${line - 1}px`;
      indicator.classList.toggle('in-folder', target?.place.folder != null);
      light(target?.into);
    };
    // Near an edge of what scrolls, scroll it, so a long list can be
    // crossed: on frames, so a pointer held still keeps it going.
    const edgeScroll = (now: number) => {
      const seconds = Math.min(0.05, (now - lastFrame) / 1000);
      lastFrame = now;
      frame = 0;
      for (const el of scrollers) {
        const speed = edgeSpeed(el, pointerY);
        if (speed === 0) continue;
        const was = el.scrollTop;
        // At least a pixel: a smaller step can round to none.
        el.scrollTop += Math.sign(speed) * Math.max(1, Math.abs(speed) * seconds);
        if (el.scrollTop === was) continue;
        follow();
        frame = view?.requestAnimationFrame(edgeScroll) ?? 0;
        return;
      }
    };
    const onMove = (e: Event) => {
      const ev = e as PointerEvent;
      pointerY = ev.clientY;
      if (!active) {
        if (Math.abs(pointerY - startY) < 4) return;
        begin();
      }
      ev.preventDefault();
      follow();
      if (!frame && view) {
        lastFrame = view.performance.now();
        frame = view.requestAnimationFrame(edgeScroll);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !active) return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };
    try {
      handle.setPointerCapture(down.pointerId);
    } catch {
      // A pointer the browser no longer tracks: the drag still works while over the handle.
    }
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onCancel);
    doc.addEventListener('keydown', onKey, true);
    // Captured, as a scroll in a column does not bubble.
    doc.addEventListener('scroll', follow, true);
    cancel = () => finish(false);
  };
  return { indicator, start, active: () => cancel !== null, destroy: () => cancel?.() };
}
