// Extend the MSDF font atlas beyond ASCII (ticket 0577).
//
// The atlas (`src/vendor/webgpu-text/roboto-regular.{png,json}`) began as
// the 94 printable ASCII glyphs of Roboto Regular in a 512 × 512 image,
// made with msdf-atlas-gen (64 px em, 8 px distance range). This script
// keeps that block exactly as it is, texel for texel, so axis labels and
// every image baseline draw as before, and generates the rest of the
// charset (`EXTRA` below: Latin-1, Greek, common math symbols and U+FFFD,
// the glyph a missing character draws as) into a second 512 × 512 block
// below it. The atlas becomes 512 × 1024: both dimensions stay powers of
// two, so an ASCII glyph's texture coordinates are the same texels.
//
// The new glyphs come from msdf-bmfont-xml (which runs msdfgen) with the
// same em size and distance range. It is not a dependency of the repo;
// run the script through npx, with a Roboto Regular font file:
//
//   npm pack roboto-fontface@0.10.0 --pack-destination /tmp/roboto
//   tar -xzf /tmp/roboto/roboto-fontface-0.10.0.tgz -C /tmp/roboto
//   npx -y -p msdf-bmfont-xml@2.8.0 node packages/plot/scripts/font-atlas.mjs \
//     /tmp/roboto/package/fonts/roboto/Roboto-Regular.woff
//
// A second font, optional, fills in characters of `EXTRA` the first has
// no glyph for (ticket 2232). Roboto's math subset from Fontsource has the
// superscript and subscript digits and signs (`⁵ ₂ ⁻`) that
// roboto-fontface's Roboto lacks, with the same units per em, ascent,
// descent and advances:
//
//   npm pack @fontsource/roboto@5.3.1 --pack-destination /tmp/fontsource
//   tar -xzf /tmp/fontsource/fontsource-roboto-5.3.1.tgz -C /tmp/fontsource
//   npx -y -p msdf-bmfont-xml@2.8.0 node packages/plot/scripts/font-atlas.mjs \
//     /tmp/roboto/package/fonts/roboto/Roboto-Regular.woff \
//     /tmp/fontsource/package/files/roboto-math-400-normal.woff
//
// Re-running it regenerates the blocks after the first from scratch (the
// ASCII block and its metrics are read from the current files and kept).
// A character of `EXTRA` neither font has a glyph for is left out and
// listed; the renderer draws it as U+FFFD.
//
// It writes an RGB atlas. Then run atlas-outside-distance.mjs, which
// bakes each glyph's distance outside its outline into alpha for wide
// label halos (ticket 2015).
/* global process, console, Buffer */
import { createRequire } from 'node:module';
import {
  readFileSync,
  writeFileSync,
  realpathSync,
  existsSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const atlasDir = join(here, '..', 'src', 'vendor', 'webgpu-text');
const PNG_PATH = join(atlasDir, 'roboto-regular.png');
const JSON_PATH = join(atlasDir, 'roboto-regular.json');

/** The original ASCII block: its size and its em size and range (msdf-atlas-gen). */
const BLOCK = 512;
const FONT_SIZE = 64;
const DISTANCE_RANGE = 8;

const range = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, k) => String.fromCodePoint(from + k));

/**
 * Everything past ASCII. U+00A0 (no-break space) and U+00AD (soft hyphen)
 * draw nothing and are left out: the renderer spaces a no-break space as
 * a space.
 */
const EXTRA = [
  // Latin-1 Supplement.
  ...range(0xa1, 0xac),
  ...range(0xae, 0xff),
  // Greek capitals and small letters, and the variant forms in use.
  ...range(0x391, 0x3a1),
  ...range(0x3a3, 0x3a9),
  ...range(0x3b1, 0x3c9),
  'ϑ',
  'ϕ',
  'ϖ',
  'ϵ',
  // Punctuation.
  ...'–—‘’“”•…′″‰€',
  // Superscript and subscript digits and signs.
  ...'⁰ⁱ⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎',
  // Math.
  ...'−∓×÷±∞√∛∑∏∫∬∮∂∆∇∈∉∋∅∀∃∝∠∧∨∩∪∴∵∼≃≅≈≠≡≤≥≪≫⊂⊃⊆⊇⊕⊗⊥⋅∘∙⌈⌉⌊⌋⟨⟩ℏℓℕℚℝℤℂ←↑→↓↔⇒⇔⅓⅔⅛⅜⅝⅞',
  // What a character with no glyph draws as.
  '�',
];

function fail(message) {
  console.error(`font-atlas: ${message}`);
  process.exit(1);
}

/** `require` from msdf-bmfont-xml's own directory (put on PATH by `npx -p`). */
function bmfontRequire() {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const bin = join(dir, 'msdf-bmfont');
    if (existsSync(bin)) return createRequire(realpathSync(bin));
  }
  return fail(
    'msdf-bmfont-xml is not on PATH; run this script through `npx -y -p msdf-bmfont-xml@2.8.0 node …`'
  );
}

/** An 8-bit RGB PNG, each row filtered with whichever filter compresses it best. */
function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  const row = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const cur = rgb.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? rgb.subarray((y - 1) * stride, y * stride) : new Uint8Array(stride);
    let best = null;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= 3 ? cur[i - 3] : 0;
        const b = prev[i];
        const c = i >= 3 ? prev[i - 3] : 0;
        let p = 0;
        if (f === 1) p = a;
        else if (f === 2) p = b;
        else if (f === 3) p = (a + b) >> 1;
        else if (f === 4) {
          const q = a + b - c;
          const pa = Math.abs(q - a);
          const pb = Math.abs(q - b);
          const pc = Math.abs(q - c);
          p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        row[i] = (cur[i] - p) & 0xff;
        score += row[i] < 128 ? row[i] : 256 - row[i];
      }
      if (score < bestScore) {
        bestScore = score;
        best = [f, Uint8Array.from(row)];
      }
    }
    raw[y * (stride + 1)] = best[0];
    raw.set(best[1], y * (stride + 1) + 1);
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Copy a Jimp image's RGB into `rgb` (width `width`) at `(x0, y0)`. */
function blit(rgb, width, image, x0, y0) {
  const { data, width: w, height: h } = image.bitmap;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4;
      const d = ((y0 + y) * width + x0 + x) * 3;
      rgb[d] = data[s];
      rgb[d + 1] = data[s + 1];
      rgb[d + 2] = data[s + 2];
    }
  }
}

async function main() {
  const [fontPath, supplementPath] = process.argv.slice(2);
  if (!fontPath || !existsSync(fontPath) || (supplementPath && !existsSync(supplementPath))) {
    fail(
      'usage: npx -y -p msdf-bmfont-xml@2.8.0 node packages/plot/scripts/font-atlas.mjs <Roboto-Regular.woff|ttf> [<supplement.woff>]'
    );
  }
  const require = bmfontRequire();
  const generateBMFont = require('msdf-bmfont-xml');
  const opentype = require('opentype.js');
  const { Jimp } = require('jimp');

  // The ASCII block, as it is.
  const meta = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
  const ascii = meta.glyphs.filter(g => g.unicode < 128);
  if (ascii.some(g => g.y + g.height > BLOCK || g.x + g.width > BLOCK))
    fail('an ASCII glyph lies outside the first block');
  const base = await Jimp.read(PNG_PATH);
  base.crop({ x: 0, y: 0, w: BLOCK, h: BLOCK });

  const has = path => {
    const buf = readFileSync(path);
    const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    return c => font.charToGlyph(c).index !== 0;
  };
  const inMain = has(fontPath);
  const charset = EXTRA.filter(inMain);
  const inSupplement = supplementPath ? has(supplementPath) : () => false;
  const supplement = EXTRA.filter(c => !inMain(c) && inSupplement(c));
  const missing = EXTRA.filter(c => !inMain(c) && !inSupplement(c));
  if (supplement.length > 0) console.log(`from the supplement: ${supplement.join(' ')}`);
  if (missing.length > 0) console.log(`in neither font, left out: ${missing.join(' ')}`);

  /** One font's glyphs for `chars`, packed into BLOCK × BLOCK pages. */
  const generate = async (path, chars) => {
    const work = mkdtempSync(join(tmpdir(), 'font-atlas-'));
    const [textures, fontFile] = await new Promise((resolve, reject) =>
      generateBMFont(
        path,
        {
          outputType: 'json',
          filename: join(work, 'extra'),
          charset: chars,
          fontSize: FONT_SIZE,
          distanceRange: DISTANCE_RANGE,
          textureSize: [BLOCK, BLOCK],
          texturePadding: 2,
          fieldType: 'msdf',
          roundDecimal: 5,
        },
        (err, t, f) => (err ? reject(err) : resolve([t, f])),
        { log() {}, warn: m => console.warn(m), error: m => console.error(m) }
      )
    );
    rmSync(work, { recursive: true, force: true });
    return { textures, bm: JSON.parse(fontFile.data) };
  };
  const sources = [await generate(fontPath, charset)];
  if (supplement.length > 0) sources.push(await generate(supplementPath, supplement));
  const pages = sources.reduce((n, s) => n + s.textures.length, 0);
  let height = BLOCK * (1 + pages);
  while ((height & (height - 1)) !== 0) height += BLOCK; // a power of two
  const width = BLOCK;

  const rgb = new Uint8Array(width * height * 3);
  blit(rgb, width, base, 0, 0);
  const extra = [];
  let first = 1; // the first block is ASCII
  for (const { textures, bm } of sources) {
    for (const [page, tex] of textures.entries()) {
      blit(rgb, width, await Jimp.read(tex.texture), 0, BLOCK * (first + page));
    }
    for (const c of bm.chars) {
      extra.push({
        char: c.char,
        unicode: c.char.codePointAt(0),
        x: c.x,
        y: c.y + BLOCK * (first + c.page),
        width: c.width,
        height: c.height,
        xOffset: c.xoffset,
        yOffset: +(c.yoffset - bm.common.base).toFixed(5),
        xAdvance: c.xadvance,
      });
    }
    first += textures.length;
  }
  const glyphs = [...ascii, ...extra].sort((a, b) => a.unicode - b.unicode);
  // The RGB written here has no alpha: drop the outside-distance range
  // until atlas-outside-distance.mjs bakes it again (ticket 2015).
  const out = { ...meta, width, height, glyphs };
  delete out.outsideRange;
  writeFileSync(JSON_PATH, JSON.stringify(out, null, 2) + '\n');
  writeFileSync(PNG_PATH, encodePng(width, height, rgb));
  console.log(
    `wrote ${glyphs.length} glyphs (${ascii.length} ASCII kept, ${extra.length} generated) ` +
      `in a ${width} × ${height} atlas`
  );
}

main().catch(e => fail(e instanceof Error ? e.stack : String(e)));
