/**
 * Ticket 0577: the MSDF atlas has Latin-1, Greek and the common math
 * symbols past ASCII, and a character it has no glyph for draws as U+FFFD
 * instead of vanishing.
 */

import './renderers.js';
import test from 'tape';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stubPlot } from './set-drawing.test.js';
import { createDataTextContext } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';

const here = dirname(fileURLToPath(import.meta.url));
const meta = JSON.parse(
  readFileSync(join(here, '..', 'src', 'vendor', 'webgpu-text', 'roboto-regular.json'), 'utf8')
) as {
  width: number;
  height: number;
  glyphs: { char: string; unicode: number; x: number; y: number; width: number; height: number }[];
};

test('0577: the atlas covers Greek, Latin-1 and math symbols, and U+FFFD', t => {
  const chars = new Set(meta.glyphs.map(g => g.char));
  const want = 'ω=2πθαβΣΩ°±×÷²³µéüÅñ−≤≥≠≈∞√∑∫∂…�';
  const missing = [...want].filter(c => !chars.has(c));
  t.deepEqual(missing, [], `every one of ${want}`);
  for (let c = 0x21; c <= 0x7e; c++) {
    if (!chars.has(String.fromCharCode(c))) t.fail(`ASCII ${String.fromCharCode(c)}`);
  }
  t.ok(
    meta.glyphs.every(g => g.unicode === g.char.codePointAt(0)),
    'each glyph’s unicode is its character'
  );
  t.end();
});

test('2232: the atlas has the superscript and subscript digits and signs', t => {
  const chars = new Set(meta.glyphs.map(g => g.char));
  const want = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎';
  t.deepEqual(
    [...want].filter(c => !chars.has(c)),
    [],
    `every one of ${want}`
  );
  t.end();
});

test('0577: the ASCII block is where it was, in a power-of-two atlas', t => {
  // A power of two in both dimensions keeps an ASCII glyph's texture
  // coordinates on the same texels as in the original 512 × 512 atlas.
  const pow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
  t.ok(pow2(meta.width) && pow2(meta.height), `${meta.width} × ${meta.height}`);
  const ascii = meta.glyphs.filter(g => g.unicode < 128);
  t.equal(ascii.length, 94, 'the 94 printable ASCII glyphs');
  t.ok(
    ascii.every(g => g.x + g.width <= 512 && g.y + g.height <= 512),
    'all inside the first 512 × 512 block'
  );
  t.ok(
    meta.glyphs.every(g => g.x + g.width <= meta.width && g.y + g.height <= meta.height),
    'every glyph inside the atlas'
  );
  t.end();
});

test('0577: a character with no glyph draws as U+FFFD, and a no-break space spaces', t => {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  const device = (plot as unknown as { services: { device: GPUDevice } }).services.device;
  const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
  const atlas = {
    width: 256,
    height: 256,
    lineHeight: 40,
    'text-size': 32,
    fieldRange: 4,
    glyphs: new Map(['a', 'b', '�'].map(c => [c, { ...glyph, char: c }])),
  } as unknown as FontAtlas;
  const text = createDataTextContext(device, 'bgra8unorm', atlas);
  const span = text.createSpan({ text: 'a→b', position: [0, 0] });
  t.equal(span.getCharacterCount(), 3, '`→` is drawn (as U+FFFD), not dropped');
  span.setText('a b');
  t.equal(span.getCharacterCount(), 2, 'a no-break space draws no quad');
  text.destroy();
  t.end();
});

/** A text context on a device that keeps what its character buffer holds. */
function countedText() {
  const plot = stubPlot({ shaders: 0, pipelines: 0 });
  const device = (plot as unknown as { services: { device: GPUDevice } }).services.device;
  const glyph = { x: 0, y: 0, width: 10, height: 12, xOffset: 0, yOffset: -10, xAdvance: 10 };
  const atlas = {
    width: 256,
    height: 256,
    fontSize: 32,
    fieldRange: 4,
    glyphs: new Map(['a', 'b', '\ufffd'].map(c => [c, { ...glyph, char: c }])),
  } as unknown as FontAtlas;
  const held = new Map<object, Float32Array>();
  const seen = { writes: 0, buffers: 0, characters: new Float32Array(0) };
  const counted = new Proxy(device, {
    get: (d, key) => {
      if (key === 'createBuffer') {
        return (desc: { label?: string; size: number }) => {
          const buffer = { destroy: () => {} };
          if (desc.label === 'gpu-text-characters') {
            seen.buffers++;
            seen.characters = new Float32Array(desc.size / 4);
            held.set(buffer, seen.characters);
          }
          return buffer;
        };
      }
      if (key === 'queue') {
        return {
          writeBuffer: (b: object, at: number, data: Float32Array, from = 0, n = data.length) => {
            const into = held.get(b);
            if (!into) return;
            seen.writes++;
            into.set(data.subarray(from, from + n), at / 4);
          },
        };
      }
      return d[key as keyof GPUDevice];
    },
  });
  const text = createDataTextContext(counted, 'bgra8unorm', atlas);
  const pass = new Proxy({}, { get: () => () => {} }) as unknown as GPURenderPassEncoder;
  /** One draw: its writes, and the anchor of every character the GPU then has. */
  const draw = () => {
    seen.writes = 0;
    text.draw(pass, { resolution: [100, 100], canvasSize: [100, 100] });
    const anchors = Array.from(
      { length: text.getTotalCharacterCount() },
      (_, k) => seen.characters[24 * k + 8]
    );
    return { writes: seen.writes, anchors };
  };
  return { text, draw, seen };
}

test('2610: however many labels change, a frame writes them once', t => {
  const { text, draw, seen } = countedText();
  const spans = Array.from({ length: 100 }, (_, k) =>
    text.createSpan({ text: 'ab', position: [k, 0] })
  );
  const at = (f: (k: number) => number[]) => spans.flatMap((_, k) => f(k));
  t.deepEqual(draw(), { writes: 1, anchors: at(k => [k, k]) }, 'the first frame');
  t.equal(draw().writes, 0, 'nothing changed: no write');
  spans.forEach((s, k) => s.setPosition([k + 1000, 0]));
  t.deepEqual(draw(), { writes: 1, anchors: at(k => [k + 1000, k + 1000]) }, 'all moved');
  spans[3].setPosition([7, 0]);
  t.equal(draw().writes, 1, 'one moved');
  spans[3].setPosition([1003, 0]);

  const made = seen.buffers;
  spans.forEach((s, k) => s.setText(k % 2 ? 'a' : 'aba'));
  const want = at(k => (k % 2 ? [k + 1000] : [k + 1000, k + 1000, k + 1000]));
  t.deepEqual(draw(), { writes: 1, anchors: want }, 'every length changed: in the same order');
  t.equal(seen.buffers, made, 'in the same buffer');

  spans[0].destroy();
  spans[1].setText('abab');
  spans.push(text.createSpan({ text: 'b', position: [5, 0] }));
  t.deepEqual(
    draw(),
    { writes: 1, anchors: [1001, 1001, 1001, 1001, ...want.slice(4), 5] },
    'one gone, one longer and one new in one frame'
  );
  spans.slice(2).forEach(s => s.setText('abababab'));
  const grown = draw();
  t.equal(grown.writes, 1, 'past the capacity: one write into the new buffer');
  t.equal(grown.anchors.length, 4 + 99 * 8, 'with every character');
  t.ok(
    grown.anchors.every(v => v === 5 || v > 1000),
    'each where its span is'
  );
  t.end();
});
