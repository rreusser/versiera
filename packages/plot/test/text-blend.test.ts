/**
 * Ticket 0342: tick labels composite premultiplied. The text pipeline
 * blends `one, one-minus-src-alpha` and `msdfComposite` returns
 * premultiplied color, so a glyph's edge never overwrites the
 * framebuffer's alpha (on a `premultiplied` canvas that showed the page
 * behind it: a dark fringe on the dark theme).
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import { createTextContext, TEXT_BLEND } from '../src/render/webgpu/text-renderer.js';
import type { FontAtlas } from '../src/vendor/webgpu-text/main.js';

const g = globalThis as Record<string, unknown>;
g.GPUBufferUsage ??= new Proxy({}, { get: () => 0 });

interface Seen {
  shaders: string[];
  pipelines: GPURenderPipelineDescriptor[];
}

function recordingDevice(seen: Seen): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : proxy),
    apply: () => proxy,
  });
  const device: Record<string, unknown> = {
    createShaderModule: (desc: { code: string }) => {
      seen.shaders.push(desc.code);
      return proxy;
    },
    createRenderPipeline: (desc: GPURenderPipelineDescriptor) => {
      seen.pipelines.push(desc);
      return proxy;
    },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

const atlas = {
  width: 256,
  height: 256,
  lineHeight: 40,
  'text-size': 32,
  fieldRange: 4,
  glyphs: new Map(),
} as unknown as FontAtlas;

/** The body of a WGSL function, from its `fn name(` to the closing brace at column 0. */
function wgslFunction(code: string, name: string): string {
  const start = code.indexOf(`fn ${name}(`);
  const end = code.indexOf('\n}', start);
  return code.slice(start, end + 2);
}

test('text pipeline: premultiplied-over blend on its color target', t => {
  const seen: Seen = { shaders: [], pipelines: [] };
  createTextContext(recordingDevice(seen), 'bgra8unorm', atlas);
  t.equal(seen.pipelines.length, 1, 'one pipeline');
  const target = [...(seen.pipelines[0].fragment?.targets ?? [])][0];
  t.equal(target?.format, 'bgra8unorm');
  t.deepEqual(target?.blend, TEXT_BLEND);
  t.deepEqual(TEXT_BLEND.color, {
    srcFactor: 'one',
    dstFactor: 'one-minus-src-alpha',
    operation: 'add',
  });
  t.deepEqual(TEXT_BLEND.alpha, {
    srcFactor: 'one',
    dstFactor: 'one-minus-src-alpha',
    operation: 'add',
  });
  t.end();
});

test('the fill and the stroke of a glyph are premultiplied', t => {
  const seen: Seen = { shaders: [], pipelines: [] };
  createTextContext(recordingDevice(seen), 'bgra8unorm', atlas);
  const fragment = seen.shaders.find(s => s.includes('fn fragmentMain'));
  t.ok(fragment, 'a fragment module');
  const body = wgslFunction(fragment ?? '', 'msdfComposite');
  t.ok(body.includes('return vec4f(color.rgb * fillA, fillA);'), 'no stroke: rgb times alpha');
  t.notOk(/\/\s*finalAlpha/.test(body), 'no division back to straight alpha');
  const stroke = wgslFunction(fragment ?? '', 'strokePaint');
  t.ok(stroke.includes('return vec4f(input.strokeColor.rgb * a, a);'), 'the stroke too');
  t.ok(
    wgslFunction(fragment ?? '', 'strokeCover').includes('char.strokeWidth * pxPerCss,'),
    'the halo width is CSS pixels, uncapped (ticket 0343)'
  );
  t.ok(
    wgslFunction(fragment ?? '', 'msdfStrokeCover').includes('var d = within - outside;'),
    'past the glyph rect the distance carries on, so a wide halo never fills the quad'
  );
  t.end();
});

test('a stroked glyph quad is padded; its UVs are clamped to the glyph (ticket 0343)', t => {
  const seen: Seen = { shaders: [], pipelines: [] };
  createTextContext(recordingDevice(seen), 'bgra8unorm', atlas);
  const vertex = seen.shaders.find(s => s.includes('fn vertexMain')) ?? '';
  const fragment = seen.shaders.find(s => s.includes('fn fragmentMain')) ?? '';
  const vs = wgslFunction(vertex, 'vertexMain');
  t.ok(
    vs.includes('let pad = select(0.0, char.strokeWidth + 1.0, stroked && strokePass);'),
    'padded by the stroke width (and 1 px of antialiasing) only in the stroke pass of a stroked glyph'
  );
  t.ok(
    vs.includes('let stroked = char.strokeWidth > 0.0 && char.strokeColor.a > 0.0;'),
    'a plain or transparent-stroked glyph keeps its quad'
  );
  const cover = wgslFunction(fragment, 'msdfStrokeCover');
  t.ok(
    cover.includes('let inside = clamp(uv, lo, hi);') &&
      cover.includes('textureSampleLevel(fontAtlas, fontSampler, inside, 0.0)'),
    'the atlas is sampled inside the glyph rect, never in a neighbor'
  );
  t.ok(
    vs.includes('let strokePass = instanceIndex < strokeCount;'),
    'halos are a leading pass over every character, so no halo covers a neighbor'
  );
  t.end();
});

test('a halo past the MSDF range reads the atlas alpha, so it never fills the box (ticket 2015)', t => {
  const seen: Seen = { shaders: [], pipelines: [] };
  createTextContext(recordingDevice(seen), 'bgra8unorm', atlas);
  const fragment = seen.shaders.find(s => s.includes('fn fragmentMain')) ?? '';
  const composite = wgslFunction(fragment, 'msdfStrokeCover');
  t.ok(
    composite.includes('let saturated = sd < 1.0 / uniforms.fieldRange;'),
    'the stroke leaves the MSDF where it is within a texel of saturating'
  );
  t.ok(
    composite.includes('(1.0 - msdf.a) * uniforms.outsideRange * pxPerTexel'),
    'there it reads the outside distance from alpha'
  );
  t.ok(
    composite.includes('if (uniforms.outsideRange > 0.0) {'),
    'only for an atlas that holds one'
  );
  const far = wgslFunction(fragment, 'msdfFarDistance');
  t.ok(far.includes('for (var k = -8; k <= 8; k++)'), 'past the rect, points along both axes');
  t.ok(
    wgslFunction(fragment, 'msdfAlphaDistance').includes('textureSampleLevel('),
    'sampled at level 0, legal in the stroke branch'
  );
  t.end();
});

test('each pixel of a text’s halo is drawn by one glyph (ticket 2652)', t => {
  const seen: Seen = { shaders: [], pipelines: [] };
  createTextContext(recordingDevice(seen), 'bgra8unorm', atlas);
  const fragment = seen.shaders.find(s => s.includes('fn fragmentMain')) ?? '';
  const paint = wgslFunction(fragment, 'strokePaint');
  t.ok(
    paint.includes('if (strokeCover(k - n, css, input.origin) >= cover) {'),
    'an earlier glyph that covers it as much draws it'
  );
  t.ok(
    paint.includes('if (strokeCover(k + n, css, input.origin) > cover) {'),
    'a later one only if it covers it more'
  );
  t.ok(
    paint.includes('input.position.xy * uniforms.resolution / uniforms.canvasSize'),
    'all from the pixel’s own position, so that the glyphs agree'
  );
  t.end();
});

test('the vendored atlas carries the outside distance in alpha (ticket 2015)', t => {
  const dir = new URL('../src/vendor/webgpu-text/', import.meta.url);
  const meta = JSON.parse(readFileSync(new URL('roboto-regular.json', dir), 'utf8')) as {
    fieldRange: number;
    outsideRange?: number;
  };
  t.equal(meta.outsideRange, 64, 'outsideRange in the metadata');
  t.ok((meta.outsideRange ?? 0) > meta.fieldRange, 'wider than the MSDF range');
  const png = readFileSync(new URL('roboto-regular.png', dir));
  t.equal(png[25], 6, 'the PNG is RGBA (color type 6)');
  t.end();
});
