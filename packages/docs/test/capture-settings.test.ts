/** The settings of a video recording (ticket 2702). */
import test from 'tape';
import {
  CUSTOM_SIZE,
  DEFAULT_SETTINGS,
  LAYOUT_SHORT_SIDE,
  MAX_FRAMES,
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
} from '../src/capture/settings.js';
import { labelColors, labelSps, rgbaToYuv709 } from '../src/capture/color.js';

test('2702: every video size is even, and is laid out on the same short side', t => {
  for (const size of VIDEO_SIZES) {
    t.ok(size.width % 2 === 0 && size.height % 2 === 0, `${size.id} is even`);
    const layout = layoutSize(size);
    t.equal(Math.min(layout.width, layout.height), LAYOUT_SHORT_SIDE, `${size.id}: short side`);
    t.deepEqual(
      [layout.width * layout.pixelRatio, layout.height * layout.pixelRatio],
      [size.width, size.height],
      `${size.id}: the canvas has the video's pixels`
    );
  }
  t.deepEqual(layoutSize(VIDEO_SIZES.find(v => v.id === '4k')!), {
    width: 1280,
    height: 720,
    pixelRatio: 3,
  });
  t.end();
});

test('2702: the defaults name a size and a quality, and unknown ids fall back', t => {
  t.equal(sizeOf(DEFAULT_SETTINGS).id, '1080p');
  t.equal(qualityOf(DEFAULT_SETTINGS).id, 'medium');
  t.equal(sizeOf({ ...DEFAULT_SETTINGS, size: 'nope' }).id, '1080p');
  t.equal(qualityOf({ ...DEFAULT_SETTINGS, quality: 'nope' }).id, 'medium');
  for (const q of VIDEO_QUALITIES) t.ok(q.qp >= 10 && q.qp <= 51, `${q.id}: a quantizer in range`);
  t.end();
});

test('2702: frames run from the start time, one per 1 / fps, short of the end', t => {
  const s = { ...DEFAULT_SETTINGS, start: 2, end: 4, fps: 30, lastFrame: false };
  t.equal(frameCount(s), 60);
  t.equal(frameTime(s, 0), 2);
  t.equal(frameTime(s, 59), 2 + 59 / 30);
  t.equal(frameCount({ ...s, end: 2.001 }), 1, 'never none');
  // Ticket 2705: with the last frame, the frame at the end time is one more.
  const whole = { ...s, lastFrame: true };
  t.equal(frameCount(whole), 61);
  t.equal(frameTime(whole, 60), 4, 'the last frame is at the end time');
  t.equal(DEFAULT_SETTINGS.lastFrame, false, 'left out unless asked for: 3 s is 90 frames');
  t.end();
});

test('2702: settings that cannot be recorded say why', t => {
  const s = { ...DEFAULT_SETTINGS, lastFrame: false };
  t.equal(settingsProblem(s), undefined);
  t.equal(settingsProblem({ ...s, start: -1 }), undefined, 'a start below 0 records (ticket 2775)');
  t.match(settingsProblem({ ...s, start: NaN }) ?? '', /start/);
  t.match(settingsProblem({ ...s, end: 0 }) ?? '', /end/);
  t.match(settingsProblem({ ...s, end: NaN }) ?? '', /end/);
  t.match(settingsProblem({ ...s, fps: 0 }) ?? '', /frame rate/);
  t.match(settingsProblem({ ...s, end: MAX_FRAMES / s.fps + 1 }) ?? '', /at most/);
  t.equal(settingsProblem({ ...s, end: MAX_FRAMES / s.fps }), undefined, 'the most is allowed');
  t.end();
});

test('2850: a custom size is its own width and height', t => {
  const s = { ...DEFAULT_SETTINGS, size: CUSTOM_SIZE, width: 1500, height: 1500 };
  t.equal(settingsProblem(s), undefined);
  t.deepEqual([sizeOf(s).width, sizeOf(s).height], [1500, 1500]);
  t.equal(layoutSize(sizeOf(s)).width, LAYOUT_SHORT_SIDE, 'laid out like every other size');
  for (const bad of [NaN, 0, 1081, 700.5, MIN_SIDE - 2, MAX_SIDE + 2]) {
    t.match(settingsProblem({ ...s, width: bad }) ?? '', /width is an even number/, `${bad} wide`);
    t.match(settingsProblem({ ...s, height: bad }) ?? '', /height is an even/, `${bad} high`);
  }
  t.equal(settingsProblem({ ...s, size: '720p', width: NaN }), undefined, 'unread for a preset');
  t.end();
});

test('2702: the stage fits the window, keeps its shape and never grows', t => {
  const layout = { width: 1280, height: 720 };
  t.deepEqual(fitStage(layout, { width: 2000, height: 2000 }), layout, 'not scaled up');
  t.deepEqual(fitStage(layout, { width: 640, height: 2000 }), { width: 640, height: 360 });
  t.deepEqual(fitStage(layout, { width: 2000, height: 360 }), { width: 640, height: 360 });
  t.deepEqual(fitStage(layout, { width: -5, height: 100 }), { width: 0, height: 0 });
  t.end();
});

test('2702: file names and durations', t => {
  const at = new Date(2026, 11, 20, 15, 4, 5);
  t.equal(captureFilename('kepler-orbit', 'mp4', at), 'kepler-orbit-20261220-150405.mp4');
  t.equal(captureFilename('a b/c', 'png', at), 'a-b-c-20261220-150405.png');
  t.equal(captureFilename('', 'png', at), 'plot-20261220-150405.png');
  t.equal(formatDuration(65_000), '1:05');
  t.equal(formatDuration(NaN), '--:--');
  t.end();
});

test('2850: a frame is stored in the colors of HD video', t => {
  const flat = (r: number, g: number, b: number) =>
    [...rgbaToYuv709(new Uint8Array([0, 1, 2, 3].flatMap(() => [r, g, b, 255])), 2, 2)].slice(3);
  t.deepEqual(flat(255, 255, 255), [235, 128, 128]);
  t.deepEqual(flat(0, 0, 0), [16, 128, 128]);
  t.deepEqual(flat(255, 0, 0), [63, 102, 240]);
  t.deepEqual(flat(0, 255, 0), [173, 42, 26]);
  t.deepEqual(flat(0, 0, 255), [32, 240, 118]);
  t.end();
});

test('2850: the file says which colors it holds, and its frames stay where they were', t => {
  const box = (name: string, ...children: number[][]) => {
    const body = children.flat();
    return [0, 0, 0, body.length + 8, ...[...name].map(c => c.charCodeAt(0)), ...body];
  };
  const zeros = (n: number) => new Array<number>(n).fill(0);
  const sps = [103, 66, 0, 30, 0b10100100];
  const vui = [...labelSps(new Uint8Array(sps))];
  const avc1 = box(
    'avc1',
    zeros(78),
    box('avcC', [1, 66, 0, 30, 255, 225, 0, sps.length, ...sps, 1, 0, 1, 104])
  );
  const stbl = box('stbl', box('stsd', zeros(8), avc1), box('stco', [9]));
  const moov = box('moov', box('trak', box('mdia', box('minf', stbl))));
  const frames = box('mdat', [7, 7, 7]);
  const file = new Uint8Array([...frames, ...moov]);
  const labeled = labelColors(file);
  const grown = 19 + vui.length - sps.length;
  t.equal(labeled.length, file.length + grown);
  t.deepEqual([...labeled.subarray(0, frames.length)], frames);
  t.equal(labeled[frames.length + 3], moov.length + grown, 'the boxes round it have grown');
  const text = String.fromCharCode(...labeled);
  t.ok(text.includes('colrnclx'));
  t.ok(text.includes(String.fromCharCode(0, vui.length, ...vui, 1, 0, 1, 104)), 'both labels');
  const early = new Uint8Array([...moov, ...frames]);
  t.equal(labelColors(early), early, 'left alone when the frames would move');
  t.equal(labelColors(new Uint8Array(4)).length, 4, 'and when it is no video');
  t.end();
});
