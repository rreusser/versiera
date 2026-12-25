/**
 * One table of every built-in map (D40 C6, ticket 2061): what a field's
 * shader reads to color a pixel through a map, so that the map is a
 * uniform (its row) and changing it builds no shader.
 *
 * The table holds each map's formula (`mapRgb`), not clamped: a channel
 * the formula takes outside [0, 1] has a corner where `mapColor` clamps
 * it, and a table of clamped values would round that corner off. The
 * shader interpolates the smooth values and clamps afterwards, as
 * `mapCallWgsl` clamps after the formula.
 *
 * It is read with two `textureLoad`s and a `mix` by hand, as a field's
 * lookup tables are (ticket 0059): no sampler, so the texture can be
 * `rgba32float`, which every device can load from but not every device
 * can filter.
 */

import { COLOR_MAPS, mapRgb } from './maps.js';

/**
 * Texels across one row: t = 0 at the first, t = 1 at the last. 512,
 * not 256: `rainbow` has a corner at t = ½ (its lightness falls off as
 * |t − ½|), as `spectral`, `rdbu` and `coolwarm` have between their
 * stops, and a corner between two entries is cut. With 256 entries
 * `rainbow` is off by 0.0038 there, more than half an 8-bit step
 * (0.002); with 512, by 0.0019 (`map-table.test.ts`).
 */
export const MAP_TABLE_WIDTH = 512;

/** The largest index `color_map_table` reads first: the row's last texel but one. */
const LAST = MAP_TABLE_WIDTH - 2;

/**
 * Every built-in map as numbers: one row per entry of COLOR_MAPS, in
 * that order, MAP_TABLE_WIDTH texels across, four floats a texel
 * (r, g, b, 1). Row-major, so texel (x, row) starts at
 * 4 * (row * MAP_TABLE_WIDTH + x). The colors are the formulas'
 * own values, NOT clamped to [0, 1].
 */
export function colorMapTable(): { width: number; height: number; data: Float32Array } {
  const width = MAP_TABLE_WIDTH;
  const height = COLOR_MAPS.length;
  const data = new Float32Array(4 * width * height);
  COLOR_MAPS.forEach((m, row) => {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = mapRgb(m.name, x / (width - 1));
      data.set([r, g, b, 1], 4 * (row * width + x));
    }
  });
  return { width, height, data };
}

/**
 * The table's lookup in JavaScript, by `color_map_table`'s rule: the map
 * in row `row` at `t`, t clamped to [0, 1] for every map (D40 C3,
 * ticket 2083). Clamped, alpha 1. For tests, and to say what the WGSL
 * means.
 */
export function colorMapTableLookup(
  table: { width: number; data: Float32Array },
  row: number,
  t: number
): [number, number, number, number] {
  const n = table.width - 1;
  const u = Math.min(Math.max(t, 0), 1) * n;
  const i = Math.min(Math.trunc(u), n - 1);
  const y = Math.trunc(row + 0.5);
  const f = u - i;
  const at = (x: number, ch: number) => table.data[4 * (y * table.width + x) + ch];
  const c = (ch: number) => {
    const a = at(i, ch);
    return Math.min(Math.max(a + (at(i + 1, ch) - a) * f, 0), 1);
  };
  return [c(0), c(1), c(2), 1];
}

/** A WGSL float literal: always with a decimal point. */
const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

/**
 * `fn color_map_table(row: f32, t: f32) -> vec4f` and the texture it reads, declared at `@group(group) @binding(index)` under
 * the name `binding`. `row` is the map's place in `COLOR_MAPS`; t is
 * clamped to [0, 1] for every map (D40 C3, ticket 2083), and the result
 * is clamped, alpha 1. Every index stays inside the texture whatever `t`
 * is: a `t` that is not finite has no meaning here (the color function
 * marks such a pixel undefined), but it still reads a texel.
 */
export function colorMapTableWgsl(binding: string, group: number, index: number): string {
  return (
    `@group(${group}) @binding(${index}) var ${binding}: texture_2d<f32>;\n` +
    `fn color_map_table(row: f32, t: f32) -> vec4f {\n` +
    `  let u = clamp(t, 0.0, 1.0) * ${f(MAP_TABLE_WIDTH - 1)};\n` +
    `  let i = min(u32(u), ${LAST}u);\n` +
    `  let y = u32(row + 0.5);\n` +
    `  let a = textureLoad(${binding}, vec2<u32>(i, y), 0).rgb;\n` +
    `  let b = textureLoad(${binding}, vec2<u32>(i + 1u, y), 0).rgb;\n` +
    `  return vec4f(clamp(mix(a, b, u - f32(i)), vec3f(0.0), vec3f(1.0)), 1.0);\n` +
    `}\n`
  );
}
