/**
 * What a video recording is asked for (ticket 2702): the times, the frame
 * rate, the quality and the size, and what follows from them. Pure, and
 * tested headless; the buttons and the stage are `controls.ts`.
 */

/** A size of video, in pixels. Both sides are even, as H.264 needs. */
export interface VideoSize {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const VIDEO_SIZES: readonly VideoSize[] = [
  { id: '720p', label: '1280 × 720 (720p)', width: 1280, height: 720 },
  { id: '1080p', label: '1920 × 1080 (1080p)', width: 1920, height: 1080 },
  { id: '4k', label: '3840 × 2160 (4K)', width: 3840, height: 2160 },
  { id: 'square', label: '1080 × 1080 (square)', width: 1080, height: 1080 },
  { id: 'vertical', label: '1080 × 1920 (vertical)', width: 1080, height: 1920 },
];

/** The id of the size whose sides are the settings' own `width` and `height`. */
export const CUSTOM_SIZE = 'custom';

/** The sides a custom size may have, in pixels. */
export const MIN_SIDE = 64;
export const MAX_SIDE = 4096;

/** A quality: the encoder's quantization parameter, 10 (best) to 51. */
export interface VideoQuality {
  id: string;
  label: string;
  qp: number;
}

export const VIDEO_QUALITIES: readonly VideoQuality[] = [
  { id: 'high', label: 'High', qp: 18 },
  { id: 'medium', label: 'Medium', qp: 24 },
  { id: 'low', label: 'Low (small file)', qp: 32 },
];

export const FRAME_RATES: readonly number[] = [24, 30, 60];

export interface VideoSettings {
  /** `@time` of the first frame, in seconds. */
  start: number;
  /** `@time` the video ends at. */
  end: number;
  /**
   * Whether the frame at `end` is recorded too, one frame more. Without
   * it (the default) the last frame is one frame before `end`: the video
   * is `end - start` long, and when `end` shows the same picture as
   * `start` it loops with no frame shown twice.
   */
  lastFrame: boolean;
  fps: number;
  /** An id of `VIDEO_QUALITIES`. */
  quality: string;
  /** An id of `VIDEO_SIZES`, or `CUSTOM_SIZE`. */
  size: string;
  /** The sides of a custom size, in pixels. */
  width: number;
  height: number;
}

export const DEFAULT_SETTINGS: VideoSettings = {
  start: 0,
  end: 5,
  lastFrame: false,
  fps: 30,
  quality: 'medium',
  size: '1080p',
  width: 1080,
  height: 1080,
};

/** The most frames a recording has: the file is built in memory. */
export const MAX_FRAMES = 7200;

export const sizeOf = (s: VideoSettings): VideoSize =>
  s.size === CUSTOM_SIZE
    ? { id: CUSTOM_SIZE, label: 'Custom', width: s.width, height: s.height }
    : (VIDEO_SIZES.find(v => v.id === s.size) ?? VIDEO_SIZES[1]);

export const qualityOf = (s: VideoSettings): VideoQuality =>
  VIDEO_QUALITIES.find(q => q.id === s.quality) ?? VIDEO_QUALITIES[1];

/**
 * How many frames the settings make: one per `1 / fps` from `start`, to
 * `end` with `lastFrame` and one frame short of it without.
 */
export function frameCount(s: VideoSettings): number {
  const steps = Math.max(1, Math.round((s.end - s.start) * s.fps));
  return s.lastFrame ? steps + 1 : steps;
}

/** `@time` of frame `i`. */
export const frameTime = (s: VideoSettings, i: number): number => s.start + i / s.fps;

/** Why the settings cannot be recorded, or `undefined` when they can. */
export function settingsProblem(s: VideoSettings): string | undefined {
  if (!Number.isFinite(s.start)) return 'The start time is a number.';
  if (!Number.isFinite(s.end) || !(s.end > s.start)) return 'The end time is after the start.';
  if (!Number.isFinite(s.fps) || !(s.fps > 0)) return 'The frame rate is more than 0.';
  if (s.size === CUSTOM_SIZE) {
    for (const [name, side] of [
      ['width', s.width],
      ['height', s.height],
    ] as const) {
      if (!Number.isInteger(side) || side % 2 !== 0 || side < MIN_SIDE || side > MAX_SIDE) {
        return `The ${name} is an even number of pixels, from ${MIN_SIDE} to ${MAX_SIDE}.`;
      }
    }
  }
  const frames = frameCount(s);
  if (frames > MAX_FRAMES) {
    return `That is ${frames} frames; a recording has at most ${MAX_FRAMES}. Shorten it or lower the frame rate.`;
  }
  return undefined;
}

/**
 * The shorter side of every video, in CSS pixels. Line widths and text
 * are sized in CSS pixels, so laying every size out on the same short
 * side gives the same picture at each resolution: 720p is drawn at one
 * device pixel per CSS pixel, 1080p at 1.5 and 4K at 3.
 */
export const LAYOUT_SHORT_SIDE = 720;

/** The size the plot is laid out at for a video, as `Plot.setFixedSize` takes it. */
export function layoutSize(size: VideoSize): { width: number; height: number; pixelRatio: number } {
  const pixelRatio = Math.min(size.width, size.height) / LAYOUT_SHORT_SIDE;
  return { width: size.width / pixelRatio, height: size.height / pixelRatio, pixelRatio };
}

/**
 * The size on screen of a stage of `width` by `height` that fits in
 * `available`, keeping its shape: scaled down to fit, never up.
 */
export function fitStage(
  layout: { width: number; height: number },
  available: { width: number; height: number }
): { width: number; height: number } {
  const scale = Math.min(
    1,
    Math.max(0, available.width) / layout.width,
    Math.max(0, available.height) / layout.height
  );
  return { width: layout.width * scale, height: layout.height * scale };
}

/** `name-20261220-153045.ext`: a download's file name, at `now`. */
export function captureFilename(name: string, extension: string, now: Date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}` +
    `-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const base = name.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'plot';
  return `${base}-${stamp}.${extension}`;
}

/** `m:ss`, for the time a recording has left. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '--:--';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
