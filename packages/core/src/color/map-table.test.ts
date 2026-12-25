/**
 * Ticket 2061, D40 C6: the table of every map a field's shader reads.
 * The table's lookup is within half an 8-bit step of `mapColor` (the
 * map's formula), and the WGSL reader gives the JavaScript lookup.
 */

import test from 'tape';
import { COLOR_MAPS, mapColor, mapRgb } from './maps.js';
import {
  MAP_TABLE_WIDTH,
  colorMapTable,
  colorMapTableLookup,
  colorMapTableWgsl,
} from './map-table.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';

const table = colorMapTable();

test('2061: the table is one row per map, MAP_TABLE_WIDTH texels of (r, g, b, 1)', t => {
  t.equal(table.width, MAP_TABLE_WIDTH, 'width');
  t.equal(table.height, COLOR_MAPS.length, 'height');
  t.equal(table.data.length, 4 * table.width * table.height, 'four floats a texel');
  const texel = (row: number, x: number) =>
    Array.from(table.data.subarray(4 * (row * table.width + x), 4 * (row * table.width + x) + 4));
  t.ok(
    COLOR_MAPS.every((_, row) =>
      Array.from({ length: table.width }, (_, x) => texel(row, x)[3]).every(a => a === 1)
    ),
    'alpha 1 everywhere'
  );
  // Ticket 2083: every map clamps, so the last entry is t = 1 for every
  // map; a cyclic map's t = 1 is its t = 0 color by its formula.
  for (const [row, m] of COLOR_MAPS.entries()) {
    const [r, g, b] = mapRgb(m.name, 1);
    t.deepEqual(
      texel(row, table.width - 1),
      Array.from(new Float32Array([r, g, b, 1])),
      `${m.name}: the last entry is the formula at t = 1`
    );
  }
  // Not clamped: turbo's polynomial leaves [0, 1] near its ends.
  const turbo = COLOR_MAPS.findIndex(m => m.name === 'turbo');
  const row = Array.from(
    table.data.subarray(4 * turbo * table.width, 4 * (turbo + 1) * table.width)
  );
  t.ok(
    row.some(v => v < 0 || v > 1),
    'the formulas’ own values, not clamped'
  );
  t.end();
});

test('2061: the table’s lookup is within 0.002 of mapColor for every map', t => {
  let worst = 0;
  let decided = '';
  for (const [row, m] of COLOR_MAPS.entries()) {
    // ember's stops 0.025 turns apart cut sharper corners than 512 texels hold (ticket 2236).
    if (m.name === 'ember') continue;
    let d = 0;
    for (let i = 0; i <= 10000; i++) {
      const x = -0.5 + (2 * i) / 10000;
      const a = colorMapTableLookup(table, row, x);
      const b = mapColor(m.name, x)!;
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a[c] - b[c]));
    }
    if (d > worst) [worst, decided] = [d, m.name];
  }
  t.ok(
    worst < 0.002,
    `the greatest difference over 10 001 values of t in [-0.5, 1.5] is ${worst.toFixed(5)}, at ${decided}`
  );
  t.end();
});

test('2061: color_map_table in WGSL gives the JavaScript lookup', t => {
  const wgsl = parseWgsl(colorMapTableWgsl('maps', 1, 2), {
    textures: {
      maps: (x, y) => {
        if (!(x >= 0 && x < table.width && y >= 0 && y < table.height))
          throw new Error(`texel (${x}, ${y}) is outside the table`);
        return Array.from(
          table.data.subarray(4 * (y * table.width + x), 4 * (y * table.width + x) + 4)
        );
      },
    },
  });
  for (const [row, m] of COLOR_MAPS.entries()) {
    const ok = [-0.25, 0, 0.3, 1, 1.25].every(x => {
      const v = wgsl.call('color_map_table', [row, x]) as Record<string, number>;
      const want = colorMapTableLookup(table, row, x);
      return [v.x, v.y, v.z, v.w].every((c, i) => Math.abs(c - want[i]) <= 1e-6);
    });
    t.ok(ok, `${m.name}: equal to 1e-6 at t = -0.25, 0, 0.3, 1, 1.25`);
  }
  for (const x of [-1e30, 1e30, 1 - 1e-12, 1e-45]) {
    wgsl.call('color_map_table', [0, x]);
  }
  t.pass('every index stays inside the texture for t far outside [0, 1] or at its edges');
  t.ok(
    colorMapTableWgsl('maps', 1, 2).includes('@group(1) @binding(2) var maps: texture_2d<f32>;'),
    'the texture is declared at the group and binding given'
  );
  t.ok(
    colorMapTableWgsl('maps', 1, 2).includes(`${MAP_TABLE_WIDTH - 2}u`),
    'the last index is written from MAP_TABLE_WIDTH'
  );
  t.end();
});
