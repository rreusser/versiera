/**
 * The time bar (ticket 2763): a row under the plot of an example page or
 * the editor page that plays, pauses and seeks the plot's clock, which
 * `@time` reads, and holds the page's Record button, if it has one.
 *
 * `@time` has no end, so the track shows a stretch of it, from the
 * number at its left to the one at its right; the start may be below 0
 * (ticket 2775). While the clock runs on past the stretch, its length
 * doubles, so every time so far stays in reach. With
 * Loop pressed the clock starts again from the stretch's start at its
 * end instead. The stretch and the loop are the definition's
 * (`view.time-range`, `view.time-loop`), so they are saved with the plot
 * and the plot's own clock does the looping; the bar reads them and
 * writes them. A length the time doubled is not written.
 *
 * There is a bar only while something reads `@time`: any other plot has
 * no time to show. A tab on its edge collapses it, as the editor pane's
 * does.
 *
 * Like the rest of the editor it imports nothing from `@versiera/*`:
 * `TimePlot` is the slice of `Plot` it drives.
 */
import { LOOP_SVG, PAUSE_SVG, PLAY_SVG, REWIND_SVG } from './icons.js';

/** The slice of `Plot` the bar drives. */
export interface TimePlot {
  readonly animated: boolean;
  readonly paused: boolean;
  currentTime: number;
  pause(): void;
  play(): void;
  on(event: 'time', handler: (time: number) => void): () => void;
}

export interface TimeBarHost {
  /** Whether the definition mentions `@time`: the bar is there before the plot is. */
  expected: boolean;
  /** The page's Record button with its panel, at the bar's right. */
  record?: HTMLElement;
  /** Whether a recording holds the clock: the bar leaves it alone. */
  recording?(): boolean;
  /** The definition's `view`, as written: its `time-range` and `time-loop` are read. */
  view(): unknown;
  /** Write keys of the definition's `view`; `undefined` removes one. */
  setView(patch: Record<string, unknown>): void;
}

export interface TimeBar {
  element: HTMLElement;
  /** Follow `plot`'s clock; until then the controls are disabled. */
  connect(plot: TimePlot): void;
  /** The stretch `[start, end]` the time loops over, or `null` when it does not loop. */
  loop(): readonly [number, number] | null;
  /** The definition changed: read its `time-range` and `time-loop` again. */
  sync(): void;
  destroy(): void;
}

/** The stretch the track shows at first, in seconds. */
export const DEFAULT_SPAN = 10;

/** The most characters `formatTime` prints; the bar keeps room for them (`.time-now`). */
export const TIME_CHARS = 8;

/**
 * `seconds` in at most `TIME_CHARS` characters: with two decimals, with
 * fewer where they do not fit, and with an exponent past that.
 */
export function formatTime(seconds: number): string {
  for (const digits of [2, 1, 0]) {
    const text = seconds.toFixed(digits);
    if (text.length <= TIME_CHARS) return text;
  }
  return seconds.toExponential(1);
}

/**
 * A `view`'s `time-range` and `time-loop` as the bar holds them: where the
 * track starts and ends, and whether it loops. Anything that is not
 * `[min, max]` of finite numbers with `min < max` is the default stretch
 * from 0.
 */
export function timeView(view: unknown): { start: number; end: number; loop: boolean } {
  const v = (view ?? {}) as Record<string, unknown>;
  const range = v['time-range'];
  const ok =
    Array.isArray(range) &&
    range.length === 2 &&
    range.every(n => typeof n === 'number' && Number.isFinite(n)) &&
    range[0] < range[1];
  const [start, end] = ok ? (range as [number, number]) : [0, DEFAULT_SPAN];
  return { start, end, loop: v['time-loop'] === true };
}

/**
 * The end of a track from `start` to `end`, its length doubled until
 * `time` is on it. The length, not the end: an end at or below 0 never
 * reaches a later time by doubling.
 */
export function growEnd(start: number, end: number, time: number): number {
  let length = end - start;
  while (start + length < time) length *= 2;
  return start + length;
}

/**
 * How long nothing has read `@time` before the bar goes: a cell that is
 * an error for a moment, as it is typed, must not resize the plot.
 */
const HIDE_AFTER_MS = 1000;

const CHEVRON = (d: string) =>
  `<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

export function mountTimeBar(doc: Document, host: TimeBarHost): TimeBar {
  const button = (cls: string) =>
    Object.assign(doc.createElement('button'), { type: 'button', className: cls });
  const name = (el: HTMLElement, text: string) => {
    el.title = text;
    el.setAttribute('aria-label', text);
  };

  const element = Object.assign(doc.createElement('div'), { className: 'time-bar' });
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', 'Time');
  const row = Object.assign(doc.createElement('div'), { className: 'time-row' });

  const playButton = button('time-play');
  // Ticket 2864: back to the start of the track, playing or paused.
  const rewindButton = button('time-rewind');
  rewindButton.innerHTML = REWIND_SVG;
  name(rewindButton, 'Rewind: back to the start of the track');
  const now = Object.assign(doc.createElement('span'), { className: 'time-now' });
  now.title = '@time, in seconds';
  const track = doc.createElement('input');
  track.type = 'range';
  track.className = 'time-track';
  track.min = '0';
  track.step = 'any';
  track.setAttribute('aria-label', 'Time in seconds');
  const number = (cls: string, title: string) => {
    const input = doc.createElement('input');
    input.type = 'number';
    input.className = cls;
    input.step = 'any';
    name(input, title);
    return input;
  };
  const startField = number('time-start', 'Where the track starts, in seconds; below 0 too');
  const length = number('time-length', 'Where the track ends, in seconds');
  const loopButton = button('time-loop');
  loopButton.innerHTML = LOOP_SVG;
  name(loopButton, 'Loop: start again from the start of the track at its end');
  row.append(
    rewindButton,
    playButton,
    now,
    startField,
    track,
    length,
    loopButton,
    ...(host.record ? [host.record] : [])
  );
  const fields = [rewindButton, playButton, startField, track, length, loopButton];

  const tab = button('time-collapse');
  element.append(tab, row);

  let plot: TimePlot | null = null;
  let off: (() => void) | null = null;
  /** Where the track starts; its end as chosen, and as shown, which the time may have doubled. */
  let start = 0;
  let chosen = DEFAULT_SPAN;
  let span = DEFAULT_SPAN;
  let looping = false;
  /** Set while the mark is dragged from a running clock, which is held for it. */
  let held = false;
  let playShown: boolean | null = null;
  const showPlay = (running: boolean) => {
    if (running === playShown) return;
    playShown = running;
    playButton.innerHTML = running ? PAUSE_SVG : PLAY_SVG;
    name(playButton, running ? 'Pause' : 'Play');
  };

  // --- Collapsing ------------------------------------------------------------
  let open = true;
  const setOpen = (next: boolean) => {
    open = next;
    element.classList.toggle('collapsed', !open);
    row.hidden = !open;
    tab.innerHTML = CHEVRON(open ? 'M4 6l4 4 4-4' : 'M4 10l4-4 4 4');
    name(tab, open ? 'Hide the time bar' : 'Show the time bar');
    tab.setAttribute('aria-expanded', String(open));
  };
  tab.addEventListener('click', () => setOpen(!open));

  // --- Whether there is a bar -----------------------------------------------
  let hiding: ReturnType<typeof setTimeout> | undefined;
  const setThere = (there: boolean) => {
    if (there) {
      clearTimeout(hiding);
      hiding = undefined;
      element.hidden = false;
    } else if (!element.hidden) {
      hiding ??= setTimeout(() => {
        hiding = undefined;
        element.hidden = true;
      }, HIDE_AFTER_MS);
    }
  };

  // --- The clock ---------------------------------------------------------------
  const setSpan = (next: number) => {
    span = next;
    track.min = String(start);
    track.max = String(span);
    if (doc.activeElement !== startField) startField.value = String(start);
    // Not under the reader's typing: a clock that runs on doubles it.
    if (doc.activeElement !== length) length.value = String(span);
  };
  const show = (time: number) => {
    now.textContent = formatTime(time);
    track.value = String(time);
  };
  const update = () => {
    if (!plot || host.recording?.()) return;
    const { animated } = plot;
    for (const el of fields) el.disabled = !animated;
    setThere(animated);
    showPlay(animated && (held || !plot.paused));
    let time = plot.currentTime;
    // Looping, the plot's clock comes round by itself (`view.time-loop`).
    if (!held && time > span && !looping) setSpan(growEnd(start, span, time));
    show(time);
  };
  /** Into the stretch, where it was just made shorter than the time: a held clock wraps nothing. */
  const wrap = () => {
    if (plot && plot.currentTime > span)
      plot.currentTime = start + ((plot.currentTime - start) % (span - start));
    update();
  };
  /** Take the stretch and the loop from the definition. */
  const sync = () => {
    const next = timeView(host.view());
    const moved = next.start !== start || next.end !== chosen || next.loop !== looping;
    if (!moved) return;
    ({ start, end: chosen, loop: looping } = next);
    loopButton.setAttribute('aria-pressed', String(looping));
    setSpan(chosen);
    update();
  };

  rewindButton.addEventListener('click', () => {
    if (!plot) return;
    plot.currentTime = start;
    show(start);
  });
  playButton.addEventListener('click', () => {
    if (!plot) return;
    if (plot.paused) plot.play();
    else plot.pause();
  });
  track.addEventListener('input', () => {
    if (!plot) return;
    const time = Number(track.value);
    plot.currentTime = time;
    show(time);
  });
  const release = () => {
    doc.removeEventListener('pointerup', release, true);
    doc.removeEventListener('pointercancel', release, true);
    if (!held) return;
    held = false;
    plot?.play();
  };
  track.addEventListener('pointerdown', e => {
    if (!plot || plot.paused || e.button !== 0) return;
    held = true;
    plot.pause();
    doc.addEventListener('pointerup', release, true);
    doc.addEventListener('pointercancel', release, true);
  });
  // A new start is written to the definition, and the plot's clock moves
  // to it (`view.time-range`'s start is where the clock starts).
  startField.addEventListener('change', () => {
    const value = Number(startField.value);
    if (startField.value.trim() !== '' && Number.isFinite(value) && value !== start) {
      // An end at or before the new start keeps the track's length.
      if (chosen <= value) chosen = value + (chosen - start);
      start = value;
      setSpan(chosen);
      host.setView({ 'time-range': [start, chosen] });
      update();
    } else startField.value = String(start);
  });
  startField.addEventListener('blur', () => (startField.value = String(start)));
  length.addEventListener('change', () => {
    const value = Number(length.value);
    if (length.value.trim() !== '' && Number.isFinite(value) && value > start) chosen = value;
    setSpan(chosen);
    host.setView({ 'time-range': [start, chosen] });
    wrap();
  });
  length.addEventListener('blur', () => (length.value = String(span)));
  loopButton.addEventListener('click', () => {
    looping = !looping;
    loopButton.setAttribute('aria-pressed', String(looping));
    // The stretch that repeats is the one the reader chose, not one the time doubled.
    if (looping && span !== chosen) setSpan(chosen);
    // Written with its stretch, so the definition says what repeats.
    host.setView(
      looping ? { 'time-range': [start, chosen], 'time-loop': true } : { 'time-loop': undefined }
    );
    wrap();
  });

  element.hidden = !host.expected;
  setOpen(open);
  ({ start, end: chosen, loop: looping } = timeView(host.view()));
  setSpan(chosen);
  show(start);
  loopButton.setAttribute('aria-pressed', String(looping));
  showPlay(host.expected);
  for (const el of fields) el.disabled = true;

  return {
    element,
    connect(p) {
      off?.();
      plot = p;
      off = p.on('time', update);
      update();
    },
    loop: () => (looping ? [start, span] : null),
    sync,
    destroy() {
      release();
      clearTimeout(hiding);
      off?.();
      off = null;
      plot = null;
    },
  };
}
