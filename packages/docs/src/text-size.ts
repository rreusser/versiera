/**
 * The site's text size (ticket 0451). The reader picks a step with the
 * header's A− / A+ buttons; the pick is kept in `localStorage`, as the
 * theme is (`site-theme.ts`). It is `--text-scale` on `<html>`, which
 * the stylesheet multiplies into the root font size, so every rem in the
 * type scale (UI, typeset statements, notes) grows with it, on top of
 * the browser's own default font size and zoom.
 *
 * Plots follow it through the plot style's `text-scale` (wired in
 * `viewer.ts`): the plot's scale is the root font size over 16 px, so a
 * reader who set a larger default font in the browser gets larger plot
 * labels too.
 *
 * `index.html` sets `--text-scale` with an inline script before first
 * paint, from the same key, so the page does not reflow on load.
 */

/** The steps, as multiples of the browser's default font size. */
export const TEXT_SIZES = [0.875, 1, 1.125, 1.25, 1.5] as const;
export const STORAGE_KEY = 'versiera-docs-text-size';
const DEFAULT = 1;

const listeners = new Set<(plotScale: number) => void>();
let size: number = DEFAULT;
let started = false;

function storedSize(): number {
  try {
    const v = Number(localStorage.getItem(STORAGE_KEY));
    return (TEXT_SIZES as readonly number[]).includes(v) ? v : DEFAULT;
  } catch {
    return DEFAULT;
  }
}

/** The step in effect. */
export function textSize(): number {
  return size;
}

/**
 * The plot's `text-scale`: the root font size in CSS pixels over 16, so
 * it has both the reader's step and the browser's default font size.
 */
export function plotTextScale(): number {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return size;
  const px = parseFloat(getComputedStyle(document.documentElement).fontSize);
  return Number.isFinite(px) && px > 0 ? Math.round((px / 16) * 1000) / 1000 : size;
}

/** Subscribe to text-size changes (with the plot's scale); returns an unsubscribe. */
export function onTextSize(listener: (plotScale: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(): void {
  document.documentElement.style.setProperty('--text-scale', String(size));
  const scale = plotTextScale();
  for (const l of listeners) l(scale);
}

/** Set and keep the reader's step; the default forgets it. */
export function setTextSize(next: number): void {
  if (!(TEXT_SIZES as readonly number[]).includes(next)) return;
  size = next;
  try {
    if (next === DEFAULT) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Storage can be unavailable (private mode); the pick lasts the visit.
  }
  apply();
}

/** Read the stored step. Browser only. */
export function initTextSize(): void {
  if (typeof document === 'undefined' || started) return;
  started = true;
  size = storedSize();
  window.addEventListener('storage', e => {
    if (e.key !== STORAGE_KEY) return;
    size = storedSize();
    apply();
  });
  apply();
}

const percent = (s: number): string => `${Math.round(s * 100)}%`;

/** The header's A− and A+ buttons: one step down or up, disabled at the ends. */
export function mountTextSizeControl(smaller: HTMLButtonElement, larger: HTMLButtonElement): void {
  const step = (by: number): void => {
    const i = (TEXT_SIZES as readonly number[]).indexOf(size);
    const next = TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, i + by))];
    if (next !== undefined) setTextSize(next);
  };
  const show = (): void => {
    const i = (TEXT_SIZES as readonly number[]).indexOf(size);
    smaller.disabled = i <= 0;
    larger.disabled = i >= TEXT_SIZES.length - 1;
    smaller.title = `Smaller text (now ${percent(size)})`;
    larger.title = `Larger text (now ${percent(size)})`;
    smaller.setAttribute('aria-label', smaller.title);
    larger.setAttribute('aria-label', larger.title);
  };
  smaller.addEventListener('click', () => step(-1));
  larger.addEventListener('click', () => step(1));
  onTextSize(show);
  show();
}
