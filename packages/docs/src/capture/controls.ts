/**
 * Screenshot, a button of the plot toolbar, and Record, one of the time
 * bar under the plot (tickets 2702, 2763).
 *
 * Screenshot downloads the plot as it is drawn now, as a PNG.
 *
 * Record opens a panel (start and end time, frame rate, quality, size).
 * A recording takes the plot's element out of the page onto a stage
 * that covers the window, has the plot draw at the video's size
 * (`Plot.setFixedSize`) while the stage shows it scaled to fit, holds
 * the clock and draws each frame at its own `@time` (`Plot.capture`),
 * encodes the frames (`encoder.ts`, loaded on the first recording),
 * downloads the file, and puts everything back: the element, the size,
 * the time and whether the clock ran. The loop is the owner's
 * notebooks' `recordMp4`.
 *
 * Like the rest of the editor it imports nothing from `@versiera/*`:
 * `CapturePlot` is the slice of `Plot` it drives.
 */
import { RECORD_SVG } from '@versiera/editor';
import type { Mp4Stream } from './encoder.js';
import {
  CUSTOM_SIZE,
  DEFAULT_SETTINGS,
  FRAME_RATES,
  MAX_SIDE,
  MIN_SIDE,
  VIDEO_QUALITIES,
  VIDEO_SIZES,
  captureFilename,
  fitStage,
  formatDuration,
  frameCount,
  frameTime,
  layoutSize,
  qualityOf,
  settingsProblem,
  sizeOf,
  type VideoSettings,
} from './settings.js';

/** The slice of `Plot` a capture drives. */
export interface CapturePlot {
  capture(options?: { time?: number }): Promise<ImageBitmap>;
  setFixedSize(size: { width: number; height: number; pixelRatio?: number } | null): void;
  select(cellId: string | null): void;
  pause(): void;
  play(): void;
  readonly paused: boolean;
  currentTime: number;
}

export interface CaptureHost {
  /** The page's plot, or `null` before it exists. */
  plot(): CapturePlot | null;
  /** The plot's element, which a recording moves onto the stage and back. */
  viewer: HTMLElement;
  /** What a download is named after (the example's slug). */
  name: string;
  /** The stretch `[start, end]` the plot's time loops over, or `null`: what Record starts out with. */
  loop(): readonly [number, number] | null;
  /** Say something in the toolbar's status (`Saved …`). */
  status(text: string): void;
}

export interface CaptureControls {
  screenshot: HTMLButtonElement;
  /** The Record button with its panel. */
  record: HTMLElement;
  /** Whether a recording runs. */
  recording(): boolean;
  /** Stop a recording and remove the listeners. */
  destroy(): void;
}

const CAMERA_SVG =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M1.75 5.25h2.5l1.1-1.75h5.3l1.1 1.75h2.5v7.5H1.75z"/><circle cx="8" cy="8.75" r="2.4"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg>';

/** How long a button shows its checkmark after a download. */
const DONE_MS = 2500;

/** Room the stage leaves round the plot, and under it for the progress bar. */
const STAGE_MARGIN = 24;
const STAGE_BAR = 64;

/** The settings as last recorded with, kept while the site is open. */
let remembered: VideoSettings = { ...DEFAULT_SETTINGS };

function download(doc: Document, blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = doc.createElement('a');
  a.href = url;
  a.download = filename;
  a.hidden = true;
  doc.body.append(a);
  a.click();
  a.remove();
  // Revoked at once, the download can lose its bytes in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function mountCapture(doc: Document, host: CaptureHost): CaptureControls {
  const win = doc.defaultView;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '') =>
    Object.assign(doc.createElement(tag), cls ? { className: cls } : {});
  const iconButton = (svg: string, label: string, cls: string) => {
    const b = make('button', `capture-button ${cls}`);
    b.type = 'button';
    b.innerHTML = svg;
    b.title = label;
    b.setAttribute('aria-label', label);
    return b;
  };

  /**
   * A download is said by the button itself: a green checkmark for a
   * moment, then its icon again. Words in the toolbar would wrap it.
   */
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const showDone = (button: HTMLButtonElement, svg: string, label: string, done: string) => {
    button.innerHTML = CHECK_SVG;
    button.classList.add('done');
    button.title = done;
    button.setAttribute('aria-label', done);
    const timer = setTimeout(() => {
      timers.delete(timer);
      button.innerHTML = svg;
      button.classList.remove('done');
      button.title = label;
      button.setAttribute('aria-label', label);
    }, DONE_MS);
    timers.add(timer);
  };
  const SCREENSHOT_LABEL = 'Download a picture of the plot (PNG)';
  const RECORD_LABEL = 'Record a video of the plot (MP4)';

  // --- Screenshot ------------------------------------------------------------
  const screenshot = iconButton(CAMERA_SVG, SCREENSHOT_LABEL, 'screenshot');
  let busy = false;
  screenshot.addEventListener('click', () => {
    const plot = host.plot();
    if (!plot || busy) return;
    busy = true;
    // The halo of a selected drawing is the editor's, not the picture's.
    plot.select(null);
    plot
      .capture()
      .then(async bitmap => {
        const canvas = make('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('bitmaprenderer')!.transferFromImageBitmap(bitmap);
        const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/png'));
        if (!blob) throw new Error('the picture could not be encoded');
        const filename = captureFilename(host.name, 'png');
        download(doc, blob, filename);
        host.status('');
        showDone(screenshot, CAMERA_SVG, SCREENSHOT_LABEL, 'Picture saved');
      })
      .catch(e => host.status(`Screenshot failed: ${message(e)}`))
      .finally(() => (busy = false));
  });

  // --- The Record panel --------------------------------------------------------
  const wrap = make('div', 'capture-menu');
  const recordButton = iconButton(RECORD_SVG, RECORD_LABEL, 'record');
  recordButton.setAttribute('aria-haspopup', 'dialog');
  recordButton.setAttribute('aria-expanded', 'false');
  const panel = make('form', 'capture-panel');
  panel.hidden = true;
  panel.noValidate = true;
  panel.setAttribute('aria-label', 'Record a video');

  const field = (label: string, control: HTMLElement) => {
    const row = make('label', 'capture-field');
    row.append(Object.assign(make('span'), { textContent: label }), control);
    panel.append(row);
  };
  const seconds = (value: number) => {
    const input = make('input');
    input.type = 'number';
    input.min = '0';
    input.step = 'any';
    input.value = String(value);
    return input;
  };
  const choice = <T>(items: readonly T[], value: (t: T) => string, label: (t: T) => string) => {
    const select = make('select');
    for (const item of items) select.append(new Option(label(item), value(item)));
    return select;
  };
  const start = seconds(remembered.start);
  const end = seconds(remembered.end);
  const fps = choice(FRAME_RATES, String, r => `${r} fps`);
  const quality = choice(
    VIDEO_QUALITIES,
    q => q.id,
    q => q.label
  );
  const size = choice(
    VIDEO_SIZES,
    v => v.id,
    v => v.label
  );
  fps.value = String(remembered.fps);
  quality.value = remembered.quality;
  size.append(new Option('Custom…', CUSTOM_SIZE));
  size.value = remembered.size;
  field('Start time (s)', start);
  field('End time (s)', end);
  field('Frame rate', fps);
  field('Quality', quality);
  field('Size', size);
  // A custom size's sides, shown while it is chosen.
  const side = (label: string, value: number) => {
    const input = make('input');
    input.type = 'number';
    input.min = String(MIN_SIDE);
    input.max = String(MAX_SIDE);
    input.step = '2';
    input.value = String(value);
    input.setAttribute('aria-label', label);
    return input;
  };
  const width = side('Width in pixels', remembered.width);
  const height = side('Height in pixels', remembered.height);
  const sides = make('div', 'capture-field capture-sides');
  const pair = make('div');
  pair.append(width, '×', height);
  sides.append(Object.assign(make('span'), { textContent: 'Width × height' }), pair);
  sides.hidden = size.value !== CUSTOM_SIZE;
  size.addEventListener('change', () => {
    sides.hidden = size.value !== CUSTOM_SIZE;
  });
  panel.append(sides);
  // Off, the video is as long as its times say, and loops; on adds the frame at the end time.
  const lastFrame = make('input');
  lastFrame.type = 'checkbox';
  lastFrame.checked = remembered.lastFrame;
  const lastRow = make('label', 'capture-check');
  lastRow.title =
    'One more frame, at the end time. Leave it off for a loop: that frame repeats the first one';
  lastRow.append(
    lastFrame,
    Object.assign(make('span'), { textContent: 'Include the frame at the end time' })
  );
  panel.append(lastRow);
  const note = make('p', 'capture-note');
  note.setAttribute('role', 'status');
  const go = make('button', 'capture-go');
  go.type = 'submit';
  go.textContent = 'Record';
  panel.append(note, go);
  wrap.append(recordButton, panel);

  const read = (): VideoSettings => ({
    start: start.value.trim() === '' ? NaN : Number(start.value),
    end: end.value.trim() === '' ? NaN : Number(end.value),
    fps: Number(fps.value),
    lastFrame: lastFrame.checked,
    quality: quality.value,
    size: size.value,
    width: width.value.trim() === '' ? NaN : Number(width.value),
    height: height.value.trim() === '' ? NaN : Number(height.value),
  });
  const refresh = () => {
    const settings = read();
    const problem = settingsProblem(settings);
    note.classList.toggle('problem', problem !== undefined);
    go.disabled = problem !== undefined;
    if (problem !== undefined) {
      note.textContent = problem;
      return;
    }
    const frames = frameCount(settings);
    const last = +frameTime(settings, frames - 1).toFixed(3);
    note.textContent = `${frames} frames, the last at ${last} s. The video is ${+(frames / settings.fps).toFixed(2)} s long.`;
  };
  panel.addEventListener('input', refresh);

  const onOutside = (e: Event) => {
    if (!wrap.contains(e.target as Node)) close(false);
  };
  /** The loop the times were last filled in from: once each, so typed times stay. */
  let filled: string | null = null;
  const open = () => {
    const loop = host.loop();
    const key = JSON.stringify(loop);
    if (loop !== null && key !== filled) {
      start.value = String(loop[0]);
      end.value = String(loop[1]);
    }
    filled = key;
    panel.hidden = false;
    recordButton.setAttribute('aria-expanded', 'true');
    refresh();
    doc.addEventListener('pointerdown', onOutside, true);
    start.focus();
    start.select();
  };
  const close = (refocus: boolean) => {
    if (panel.hidden) return;
    panel.hidden = true;
    recordButton.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', onOutside, true);
    if (refocus) recordButton.focus();
  };
  recordButton.addEventListener('click', () => {
    if (stop) return;
    if (panel.hidden) open();
    else close(true);
  });
  panel.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close(true);
  });
  panel.addEventListener('submit', e => {
    e.preventDefault();
    const settings = read();
    if (settingsProblem(settings) !== undefined || !host.plot()) return;
    remembered = settings;
    close(false);
    void record(settings);
  });

  // --- A recording -------------------------------------------------------------
  /** Stops the recording that runs; `null` when none does. */
  let stop: (() => void) | null = null;

  const record = async (settings: VideoSettings): Promise<void> => {
    const plot = host.plot();
    if (!plot || stop || !win) return;
    const { width, height } = sizeOf(settings);
    const layout = layoutSize(sizeOf(settings));
    const frames = frameCount(settings);
    const { viewer } = host;

    // The stage: the plot scaled to fit the window, and the progress under it.
    const stage = make('div', 'capture-stage');
    stage.setAttribute('role', 'dialog');
    stage.setAttribute('aria-modal', 'true');
    stage.setAttribute('aria-label', 'Recording a video');
    const frame = make('div', 'capture-frame');
    const bar = make('div', 'capture-bar');
    const label = make('span', 'capture-progress-label');
    label.setAttribute('role', 'status');
    label.textContent = 'Starting…';
    const progress = make('progress');
    progress.max = frames;
    progress.value = 0;
    const cancel = make('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    bar.append(label, progress, cancel);
    stage.append(frame, bar);
    const fit = () => {
      const fitted = fitStage(layout, {
        width: win.innerWidth - 2 * STAGE_MARGIN,
        height: win.innerHeight - 2 * STAGE_MARGIN - STAGE_BAR,
      });
      frame.style.width = `${fitted.width}px`;
      frame.style.height = `${fitted.height}px`;
    };
    fit();

    let cancelled = false;
    stop = () => (cancelled = true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancelled = true;
    };
    cancel.addEventListener('click', () => (cancelled = true));
    doc.addEventListener('keydown', onKey, true);
    win.addEventListener('resize', fit);

    const was = { paused: plot.paused, time: plot.currentTime };
    // Behind an opaque plot nothing shows; a translucent one is seen on this.
    const background = win.getComputedStyle(viewer).backgroundColor;
    const placeholder = doc.createComment('the plot, while it is recorded');
    viewer.replaceWith(placeholder);
    frame.append(viewer);
    doc.body.append(stage);
    cancel.focus();

    let stream: Mp4Stream | null = null;
    let saved = false;
    try {
      plot.select(null);
      plot.pause();
      plot.setFixedSize(layout);
      const { createMp4Stream } = await import('./encoder.js');
      stream = await createMp4Stream(doc, {
        width,
        height,
        fps: settings.fps,
        qp: qualityOf(settings).qp,
      });
      const pixels = new OffscreenCanvas(width, height).getContext('2d', {
        willReadFrequently: true,
      })!;
      const began = performance.now();
      for (let i = 0; i < frames && !cancelled; i++) {
        const bitmap = await plot.capture({ time: frameTime(settings, i) });
        if (cancelled) {
          bitmap.close();
          break;
        }
        pixels.fillStyle = background;
        pixels.fillRect(0, 0, width, height);
        pixels.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        stream.addFrame(pixels.getImageData(0, 0, width, height).data);
        const done = i + 1;
        progress.value = done;
        const left = ((performance.now() - began) / done) * (frames - done);
        label.textContent = `Frame ${done} of ${frames} · ${formatDuration(left)} left`;
      }
      if (!cancelled) {
        label.textContent = 'Writing the file…';
        const bytes = stream.finish();
        const filename = captureFilename(host.name, 'mp4');
        download(doc, new Blob([bytes as BlobPart], { type: 'video/mp4' }), filename);
        host.status('');
        saved = true;
      }
    } catch (e) {
      host.status(`Recording failed: ${message(e)}`);
    } finally {
      stream?.close();
      doc.removeEventListener('keydown', onKey, true);
      win.removeEventListener('resize', fit);
      // Back as it was: its place, its size, its time, and whether the clock ran.
      placeholder.replaceWith(viewer);
      stage.remove();
      plot.setFixedSize(null);
      plot.currentTime = was.time;
      if (!was.paused) plot.play();
      stop = null;
      if (recordButton.isConnected) recordButton.focus({ preventScroll: true });
      if (saved) showDone(recordButton, RECORD_SVG, RECORD_LABEL, 'Video saved');
    }
  };

  return {
    screenshot,
    record: wrap,
    recording: () => stop !== null,
    destroy() {
      stop?.();
      close(false);
      for (const timer of timers) clearTimeout(timer);
    },
  };
}
