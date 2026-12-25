/**
 * Elements the rows are made of, and their measures: the slider, a text
 * box sized to its text, scrolling a row into its pane.
 */

import {
  formatNumber,
  formatReadout,
  isScaledSpan,
  sliderShare,
  sliderValueAtShare,
  type SliderSpan,
} from './document.js';

/**
 * The filled share of a range's track, as `--fill` for the stylesheet:
 * native range inputs only style the filled part in Firefox.
 */
function paintFill(range: HTMLInputElement): void {
  const lo = Number(range.min);
  const hi = Number(range.max);
  const share = hi > lo ? (Number(range.value) - lo) / (hi - lo) : 0;
  range.style.setProperty('--fill', `${(Math.min(1, Math.max(0, share)) * 100).toFixed(2)}%`);
}

/**
 * A slider's range input and its readout (`.slider-main`): the control
 * the cell editor shows under a slider cell, and the guide's figures
 * under their plots (ticket 0930). `onInput` gets each drag position;
 * `show` sets the range and the value without emitting, and leaves the
 * thumb alone while the reader holds it.
 */
export interface SliderMain {
  element: HTMLElement;
  range: HTMLInputElement;
  readout: HTMLOutputElement;
  /**
   * Set the range and position; `value` `undefined` shows a dash. On a
   * scale (a `transform`) the input holds the share of its travel, 0 to
   * 1, and `aria-valuetext` says the value.
   */
  show(span: SliderSpan, value: number | undefined): void;
}

export function createSliderMain(
  doc: Document,
  onInput: (value: number) => void,
  options: { readout?: boolean } = {}
): SliderMain {
  const range = doc.createElement('input');
  range.className = 'slider-range';
  range.type = 'range';
  let span: SliderSpan = { lo: 0, hi: 1 };
  /** The value under the thumb. */
  const current = (): number =>
    isScaledSpan(span) ? sliderValueAtShare(Number(range.value), span) : Number(range.value);
  const speak = (value: number | undefined) => {
    if (value !== undefined && isScaledSpan(span))
      range.setAttribute('aria-valuetext', formatReadout(value, span));
    else range.removeAttribute('aria-valuetext');
  };
  const moved = () => {
    paintFill(range);
    speak(current());
    onInput(current());
  };
  range.addEventListener('input', moved);
  // An arrow key moves a hundredth of the travel, which near the start of
  // a scale such as the log can be less than one step: then it moves one step.
  range.addEventListener('keydown', e => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    const { step } = span;
    if (by === undefined || step === undefined || !(step > 0) || !isScaledSpan(span)) return;
    e.preventDefault();
    const share = Number(range.value) + by / 100;
    const from = current();
    const far = sliderValueAtShare(share, span);
    const to = (far - from) * by >= step / 2 ? far : from + by * step;
    if (to < span.lo || to > span.hi) return;
    range.value = String(sliderShare(to, span));
    moved();
  });
  const readout = doc.createElement('output');
  readout.className = 'slider-readout';
  const element = doc.createElement('div');
  element.className = 'slider-main';
  // The cell editor leaves the readout out: the statement above the
  // slider already shows the value (ticket 2235).
  if (options.readout === false) element.classList.add('no-readout');
  else element.append(readout);
  element.prepend(range);
  return {
    element,
    range,
    readout,
    show(next, value) {
      const { lo, hi, step } = next;
      const log = isScaledSpan(next);
      // The held thumb is left alone, unless what it measures has changed.
      const held = doc.activeElement === range && log === isScaledSpan(span);
      span = next;
      range.min = log ? '0' : String(lo);
      range.max = log ? '1' : String(hi);
      range.step = step !== undefined && !log ? String(step) : 'any';
      if (value !== undefined && !held)
        range.value = String(log ? sliderShare(value, span) : value);
      paintFill(range);
      speak(value);
      readout.textContent = value === undefined ? '—' : formatReadout(value, span);
      readout.title = value === undefined ? '' : formatNumber(value);
    },
  };
}

/** "Why?": a link to the reference section behind a message, in a new tab. */
export function whyLink(doc: Document, href: string): HTMLAnchorElement {
  const a = doc.createElement('a');
  a.className = 'diagnostic-why';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener';
  a.title = 'Read the rule in the reference (opens a new tab)';
  a.textContent = 'Why?';
  return a;
}

/** Size a shader textarea to its line count, so the whole shader shows. */
export function fitShader(area: HTMLTextAreaElement): void {
  area.rows = Math.max(3, area.value.split('\n').length);
}

/**
 * Whether the browser sizes a textarea to its content itself
 * (`field-sizing: content`, set in style.css); then `fitText` does
 * nothing, and no width, text size or font load can leave a stale height.
 */
export const sizesItself = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content');

/**
 * Size a statement's or a note's textarea to its wrapped text (tickets
 * 0543, 2522): it grows as lines wrap and shrinks back. A hidden one (display: none) measures
 * nothing and is left alone; it is fitted when shown.
 */
export function fitText(area: HTMLTextAreaElement): void {
  if (sizesItself || area.offsetParent === null) return;
  const border = area.offsetHeight - area.clientHeight;
  area.style.height = '0px';
  area.style.height = `${area.scrollHeight + border}px`;
}

/** Mark a row as the selected drawing's, or not (ticket 2316). */
export function showMark(el: HTMLElement, on: boolean): void {
  el.classList.toggle('is-selected', on);
  if (on) el.setAttribute('aria-current', 'true');
  else el.removeAttribute('aria-current');
}

/**
 * Bring `el` into view in the pane it scrolls in, and move nothing else:
 * a click in a guide figure, whose list has no pane, must not scroll the page.
 * The row's `scroll-margin-top` is what the pane's sticky bar covers (ticket 2670).
 */
export function scrollInPane(el: HTMLElement): void {
  const body = el.ownerDocument.body;
  for (let p = el.parentElement; p && p !== body; p = p.parentElement) {
    if (p.scrollHeight <= p.clientHeight || !/auto|scroll/.test(getComputedStyle(p).overflowY))
      continue;
    const [row, pane] = [el.getBoundingClientRect(), p.getBoundingClientRect()];
    const top = pane.top + (parseFloat(getComputedStyle(el).scrollMarginTop) || 0);
    const bottom = pane.top + p.clientHeight;
    if (row.top < top || row.height > bottom - top) p.scrollTop += row.top - top;
    else if (row.bottom > bottom) p.scrollTop += row.bottom - bottom;
    return;
  }
}

/** What scrolls `el` up and down, innermost first, the page last. */
export function scrollersOf(el: HTMLElement): Element[] {
  const doc = el.ownerDocument;
  const out: Element[] = [];
  for (let p = el.parentElement; p && p !== doc.body; p = p.parentElement) {
    if (/auto|scroll/.test(doc.defaultView?.getComputedStyle(p).overflowY ?? '')) out.push(p);
  }
  if (doc.scrollingElement) out.push(doc.scrollingElement);
  return out;
}

/** How the editor makes its elements, in one document. */
export interface Elements {
  make<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string
  ): HTMLElementTagNameMap[K];
  /** A button with a title that is also its accessible name. */
  button(label: string, title: string, onClick: () => void): HTMLButtonElement;
  /**
   * Draw a button's icon, only when it changes: a press blurs the text
   * being edited, which renders the rows, and a browser sends no click
   * when the element pressed is gone at the release (ticket 2796).
   */
  setIcon(el: HTMLElement, svg: string): void;
}

export function createElements(doc: Document): Elements {
  const make: Elements['make'] = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const icons = new WeakMap<HTMLElement, string>();
  return {
    make,
    button(label, title, onClick) {
      const b = make('button', 'cell-button', label);
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', onClick);
      return b;
    },
    setIcon(el, svg) {
      if (icons.get(el) === svg) return;
      icons.set(el, svg);
      el.innerHTML = svg;
    },
  };
}

/** A title that is also the accessible name. */
export function label(el: HTMLElement, title: string): void {
  el.title = title;
  el.setAttribute('aria-label', title);
}

/**
 * On `mousedown`: a press on a button leaves the focus where it is. An open
 * row that closed would move the button from under the pointer and lose the
 * click.
 */
export const keepFocus = (e: Event): void => e.preventDefault();

/** A page-unique id for a style panel's `aria-controls`. */
export const panelId = (): string => `cell-style-${++panelSerial}`;
let panelSerial = 0;
