/**
 * Ticket 2819: a region's fill and lists of labels stay in place at deep
 * zoom. GPU-free: what is uploaded goes through the matrix in `f32`, as
 * the vertex shader takes it, and must land where `f64` math puts it.
 */

import './renderers.js';
import test from 'tape';
import type { TexLayer } from '../src/plot-types/tex.js';
import type { TextLayer } from '../src/plot-types/text.js';
import { MeshFillRenderer } from '../src/render/webgpu/mesh-fill.js';
import { OutlineRenderer } from '../src/render/webgpu/outline-renderer.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';
import { dataToCanvas, type PlotRect, type Viewport } from '../src/render/viewport.js';
import type { View } from '../src/render/view.js';
import { newLog, settle, stubDevice, stubPlot } from './gpu-stub.js';

const f = Math.fround;
const W = 860;
const H = 640;
const RECT: PlotRect = { x: 40, y: 20, width: 800, height: 600 };

const around = ([x, y]: readonly number[], w: number): Viewport => ({
  xRange: [x - w / 2, x + w / 2],
  yRange: [y - (w * 3) / 8, y + (w * 3) / 8],
});

/** CSS pixels of an uploaded position, by the shader's arithmetic. */
function pixel(m: ArrayLike<number>, x: number, y: number): [number, number] {
  const cx = f(f(f(m[0] * x) + f(m[4] * y)) + m[12]);
  const cy = f(f(f(m[1] * x) + f(m[5] * y)) + m[13]);
  return [((cx + 1) / 2) * W, ((1 - cy) / 2) * H];
}

/** A fill that records what it last uploaded. */
function recorded() {
  const sent = {
    points: new Float32Array(0),
    matrix: new Float32Array(16),
    triangles: new Uint32Array(0),
  };
  let uploads = 0;
  const inner = stubDevice(newLog(), () => []);
  const uniforms = new Set<unknown>();
  const createBuffer = (d: { label?: string; size: number }) => {
    const buffer = { size: d.size, destroy: () => {} };
    if (d.label === 'mesh-fill-uniforms') uniforms.add(buffer);
    return buffer;
  };
  const queue = {
    writeBuffer: (buffer: unknown, _o: number, data: Float32Array | Uint32Array) => {
      if (data instanceof Uint32Array) sent.triangles = data.slice();
      else if (uniforms.has(buffer)) sent.matrix = data.slice(0, 16);
      else {
        sent.points = data.slice();
        uploads++;
      }
    },
  };
  const device = new Proxy(inner, {
    get: (t, key) =>
      key === 'queue' ? queue : key === 'createBuffer' ? createBuffer : (t as never)[key],
  });
  const fill = new MeshFillRenderer({ device, format: 'bgra8unorm' });
  /** How many of the uploaded triangles hold the pixel. */
  const cover = (px: number, py: number): number => {
    let n = 0;
    const rows = sent.triangles;
    for (let k = 0; 4 * k + 4 < rows.length; k++) {
      const [a, b, c] = [0, 1, 2].map(i => {
        const v = rows[4 * k + i];
        return pixel(sent.matrix, sent.points[2 * v], sent.points[2 * v + 1]);
      });
      const side = (p: number[], q: number[]) =>
        (q[0] - p[0]) * (py - p[1]) - (q[1] - p[1]) * (px - p[0]);
      const s = [side(a, b), side(b, c), side(c, a)];
      if (s.every(v => v > 0) || s.every(v => v < 0)) n++;
    }
    return n;
  };
  return { fill, cover, uploads: () => uploads, sent };
}

/** A quadrilateral of two triangles, none of its sides level. */
const XS = [0.1, 1.2, 0.9, -0.2];
const YS = [0.05, 0.3, 1.1, 0.8];
const TRIANGLES = Uint32Array.from([0, 1, 2, 0, 2, 3]);
const at = (a: number, b: number, s: number) => [
  XS[a] + s * (XS[b] - XS[a]),
  YS[a] + s * (YS[b] - YS[a]),
];

for (const alpha of [1, 0.5]) {
  test(`2819: a region's edge is within 0.1 px at every zoom, opacity ${alpha}`, t => {
    const { fill, cover } = recorded();
    fill.setColor([1, 0, 0, 1], alpha);
    fill.setData(XS, YS, TRIANGLES);
    for (let e = 0; e <= 10; e++) {
      const w = 10 ** -e;
      let wrong = 0;
      for (let k = 0; k < 4; k++) {
        const j = (k + 1) % 4;
        const p = at(k, j, 0.37);
        const v = around(p, w);
        fill.setViewport(v, RECT, W, H);
        const [x, y] = dataToCanvas(p[0], p[1], v, RECT);
        const [ax, ay] = dataToCanvas(XS[k], YS[k], around(p, 1), RECT);
        const [bx, by] = dataToCanvas(XS[j], YS[j], around(p, 1), RECT);
        const l = Math.hypot(bx - ax, by - ay);
        // Across the side: a tenth of a pixel in, and out. Pixels run down.
        const [nx, ny] = [(by - ay) / l, -(bx - ax) / l];
        if (cover(x - 0.1 * nx, y - 0.1 * ny) + cover(x + 0.1 * nx, y + 0.1 * ny) !== 1) wrong++;
        if (cover(x + 0.1 * nx, y + 0.1 * ny) !== 0 && cover(x - 0.1 * nx, y - 0.1 * ny) !== 0) {
          wrong++;
        }
      }
      t.equal(wrong, 0, `a view ${w} wide: each side is where it should be`);
      // On the diagonal the two triangles share: no gap round it, no overlap.
      const p = at(0, 2, 0.41);
      const v = around(p, w);
      fill.setViewport(v, RECT, W, H);
      const counts = new Set<number>();
      for (let i = -20; i <= 20; i++) {
        counts.add(
          cover(...(dataToCanvas(p[0], p[1], v, RECT).map(c => c + 0.13 * i) as [number, number]))
        );
      }
      counts.delete(0); // exactly on a side
      t.deepEqual([...counts], [1], `and one triangle for each pixel at their shared side`);
    }
    t.end();
  });
}

test('2819: an ordinary view uploads the mesh as given, and a pan or a zoom uploads nothing', t => {
  const { fill, uploads, sent } = recorded();
  fill.setColor([1, 0, 0, 1], 0.5);
  fill.setData(XS, YS, TRIANGLES);
  const start = uploads();
  for (const w of [100, 4, 1, 0.1, 0.01]) fill.setViewport(around([0.5, 0.5], w), RECT, W, H);
  t.equal(uploads(), start, 'from 100 wide to 0.01');
  t.equal(sent.points.length, 8, 'the four vertices');
  const w = 1e-6;
  fill.setViewport(around([0.5, 0.5], w), RECT, W, H);
  t.equal(uploads(), start + 1, 'a deep zoom cuts it');
  for (let k = 1; k <= 60; k++) fill.setViewport(around([0.5 + (k * w) / 4, 0.5], w), RECT, W, H);
  t.equal(uploads(), start + 1, 'and not again over fifteen canvases of pan');
  fill.setViewport(around([0.5, 0.5], 1), RECT, W, H);
  t.equal(sent.points.length, 8, 'zoomed out, as given again');
  fill.setViewport(around([5, 5], w), RECT, W, H);
  t.notOk(fill.visible(), 'nothing to draw far from it');
  fill.setViewport(around([0.5, 0.5], w), RECT, W, H);
  t.ok(fill.visible(), 'and it is back');
  t.end();
});

const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  'text-size': 32,
  fieldRange: 4,
  glyphs: new Map([['a', glyph]]),
} as unknown as FontAtlas;
const outline = { width: 1, ascent: 1, descent: 0, parts: [] };

let sentItems: readonly { at: [number, number] }[] = [];
const { setItems } = OutlineRenderer.prototype;

/** What a text or a TeX layer uploads: `at`, an anchor as uploaded. */
const LABELS: [string, (layer: unknown, k: number) => [number, number]][] = [
  [
    'text',
    (layer, k) => {
      const l = layer as {
        lastDrawings: unknown;
        positionOf(o: unknown, k: number): [number, number];
      };
      return l.positionOf(l.lastDrawings, k);
    },
  ],
  ['tex', (layer, k) => sentItems[k].at],
];

for (const [kind, uploaded] of LABELS) {
  test(`2819: a list of labels stays in place at every zoom: ${kind}`, async t => {
    OutlineRenderer.prototype.setItems = function (items) {
      sentItems = items as typeof sentItems;
      setItems.call(this, items);
    };
    const plot = stubPlot(newLog());
    const internal = plot as unknown as { services: Record<string, unknown>; view: View };
    const { services } = internal;
    services.text = {
      createDataText: () =>
        createDataTextContext(services.device as GPUDevice, 'bgra8unorm', atlas),
    };
    services.tex = { typeset: async () => outline };
    plot.set({
      cells: [{ id: 'l', value: `{ ${kind}('a', (n + 1/3, sin(n))) : n in 0..100 }` }],
    });
    await settle();
    await settle();
    const layer = plot.dataLayers.get('l') as TextLayer | TexLayer;
    const out = layer.lastDrawings!;
    t.equal(out?.count, 101, 'a hundred and one labels');
    const points = [0, 50, 100].map(k => [
      out.values[out.starts[k]],
      out.values[out.starts[k] + 1],
    ]);
    for (const w of [300, 1, 1e-3, 1e-6, 1e-8, 1e-10]) {
      let worst = 0;
      points.forEach((p, i) => {
        const viewport = around([p[0] + w / 5, p[1] - w / 7], w);
        layer.setView({
          viewport,
          plotRect: RECT,
          cssWidth: W,
          cssHeight: H,
          dpr: 1,
        } as unknown as View);
        const [x, y] = pixel(layer.matrix, ...(uploaded(layer, 50 * i).map(f) as [number, number]));
        const [ex, ey] = dataToCanvas(p[0], p[1], viewport, RECT);
        worst = Math.max(worst, Math.abs(x - ex), Math.abs(y - ey));
      });
      t.ok(worst < 0.1, `a view ${w} wide: ${worst.toFixed(4)} px`);
    }
    OutlineRenderer.prototype.setItems = setItems;
    t.end();
  });
}
