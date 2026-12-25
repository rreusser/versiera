/**
 * Ticket 1312: the color maps as functions of t (D40 C3). Every map
 * clamps t (ticket 2083); a map is found by index or by name; the table
 * names each map once.
 */

import test from 'tape';
import { COLOR_MAPS, REMOVED_MAP_FUNCTIONS, colorMapEntry, mapColor } from './maps.js';
import { COLOR_WGSL } from './wgsl.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';

const far = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((x, i) => Math.abs(x - b[i])));

test('2083: every map clamps t, a cyclic one too (D40 C3)', t => {
  for (const m of COLOR_MAPS) {
    for (const [x, end] of [
      [-0.2, 0],
      [-3, 0],
      [1.2, 1],
      [1.25, 1],
      [7, 1],
    ]) {
      t.deepEqual(mapColor(m.name, x), mapColor(m.name, end), `${m.name}: ${x} is ${end}`);
    }
  }
  t.end();
});

test('2083: mapColor(sinebow, 1.25) is mapColor(sinebow, 1), on JS and WGSL', t => {
  const want = mapColor('sinebow', 1)!;
  t.deepEqual(mapColor('sinebow', 1.25), want, 'JavaScript');
  const wgsl = parseWgsl(COLOR_WGSL);
  const row = COLOR_MAPS.findIndex(m => m.name === 'sinebow');
  const v = wgsl.call('color_map', [row, 1.25]) as Record<string, number>;
  t.ok(
    far([v.x, v.y, v.z, v.w], want) <= 1e-12,
    `WGSL color_map: ${[v.x, v.y, v.z, v.w].map(c => c.toFixed(4))}`
  );
  t.end();
});

test('2083: a cyclic map’s two ends are the same color, so fract repeats it', t => {
  for (const m of COLOR_MAPS.filter(m => m.kind === 'cyclic')) {
    const d = far(mapColor(m.name, 0)!, mapColor(m.name, 1)!);
    t.ok(d <= 1e-12, `${m.name}: t = 0 and t = 1 agree to ${d.toExponential(1)}`);
  }
  t.end();
});

test('1312: a map is the same by index and by name; alpha 1, channels in [0, 1]', t => {
  for (const [i, m] of COLOR_MAPS.entries()) {
    let same = true;
    let inside = true;
    for (let j = 0; j <= 20; j++) {
      const x = -0.5 + j / 10;
      const a = mapColor(i, x)!;
      same &&= far(a, mapColor(m.name, x)!) === 0;
      inside &&= a[3] === 1 && a.every(c => c >= 0 && c <= 1);
    }
    t.ok(same, `${m.name}: index ${i} and name agree`);
    t.ok(inside, `${m.name}: alpha 1, every channel in [0, 1]`);
  }
  t.equal(mapColor('viridiss', 0.5), null, 'an unknown name is null');
  t.equal(mapColor(COLOR_MAPS.length, 0.5), null, 'an index past the table is null');
  t.equal(mapColor(1.5, 0.5), null, 'a fractional index is null');
  t.equal(colorMapEntry('wheel')?.kind, 'cyclic', 'colorMapEntry finds an entry');
  t.end();
});

test('1312: the table: each map named once; each removed function interpolate + a name', t => {
  t.equal(COLOR_MAPS.length, 24);
  t.equal(new Set(COLOR_MAPS.map(m => m.name)).size, 24, 'short names are distinct');
  t.equal(REMOVED_MAP_FUNCTIONS.length, 23, 'a removed function for each map before D64');
  t.equal(new Set(REMOVED_MAP_FUNCTIONS.map(m => m.fn)).size, 23, 'function names are distinct');
  t.ok(
    REMOVED_MAP_FUNCTIONS.every(m => /^interpolate[A-Z][A-Za-z]*$/.test(m.fn)),
    'every function name is interpolate + a capitalized name'
  );
  t.equal(
    REMOVED_MAP_FUNCTIONS.find(m => m.name === 'cubehelix')?.fn,
    'interpolateCubehelixDefault',
    "cubehelix is d3's name"
  );
  t.equal(REMOVED_MAP_FUNCTIONS.find(m => m.name === 'rdbu')?.fn, 'interpolateRdBu');
  t.deepEqual(
    COLOR_MAPS.filter(m => m.kind === 'cyclic').map(m => m.name),
    ['wheel', 'sinebow', 'rainbow', 'ember'],
    'the cyclic maps (D40 C3)'
  );
  t.deepEqual(
    COLOR_MAPS.filter(m => m.kind === 'diverging').map(m => m.name),
    [
      'coolwarm',
      'spectral',
      'rdbu',
      'frostfire',
      'redshift',
      'lantern',
      'iris',
      'frostfireLight',
      'redshiftLight',
      'lanternLight',
      'irisLight',
    ],
    'the diverging maps (D40 C3)'
  );
  t.end();
});

test('1312: the wheel at its landmarks (D40 C12)', t => {
  // colormap(0, 'wheel') is the salmon red of the positive reals, ¼ an
  // olive yellow, ½ the teal of ±π, ¾ a purple-blue.
  const [r0, g0, b0] = mapColor('wheel', 0)!;
  t.ok(r0 > g0 && r0 > b0, `0: red leads (${[r0, g0, b0].map(x => x.toFixed(2))})`);
  const [r1, g1, b1] = mapColor('wheel', 0.25)!;
  t.ok(r1 > b1 && g1 > b1, `¼: yellowish (${[r1, g1, b1].map(x => x.toFixed(2))})`);
  const [r2, g2, b2] = mapColor('wheel', 0.5)!;
  t.ok(g2 > r2 && b2 > r2, `½: teal (${[r2, g2, b2].map(x => x.toFixed(2))})`);
  const [r3, g3, b3] = mapColor('wheel', 0.75)!;
  t.ok(b3 > g3, `¾: blue over green (${[r3, g3, b3].map(x => x.toFixed(2))})`);
  t.end();
});

/**
 * Reference colors (ticket 0569): matplotlib's tables at the ends and
 * the middle (cubehelix, gray: their formulas' ends; spectral, rdbu:
 * ColorBrewer's end and middle stops), with how far each source's fit
 * may stray, in /255. cividis is d3's polynomial, ~13/255 off at yellow;
 * turbo is checked against d3's own output.
 */
const REFERENCE: Record<string, { at: [number, string][]; tolerance: number }> = {
  viridis: {
    at: [
      [0, '#440154'],
      [0.5, '#21918c'],
      [1, '#fde725'],
    ],
    tolerance: 4,
  },
  magma: {
    at: [
      [0, '#000004'],
      [0.5, '#b73779'],
      [1, '#fcfdbf'],
    ],
    tolerance: 5,
  },
  inferno: {
    at: [
      [0, '#000004'],
      [0.5, '#bc3754'],
      [1, '#fcffa4'],
    ],
    tolerance: 5,
  },
  plasma: {
    at: [
      [0, '#0d0887'],
      [0.5, '#cc4778'],
      [1, '#f0f921'],
    ],
    tolerance: 6,
  },
  cividis: {
    at: [
      [0, '#00224e'],
      [0.5, '#7c7b78'],
      [1, '#fee838'],
    ],
    tolerance: 14,
  },
  // d3's interpolateTurbo itself (its polynomial, not Google's table).
  turbo: {
    at: [
      [0, '#23171b'],
      [0.5, '#95fb51'],
      [1, '#900c00'],
    ],
    tolerance: 1,
  },
  cubehelix: {
    at: [
      [0, '#000000'],
      [1, '#ffffff'],
    ],
    tolerance: 1,
  },
  gray: {
    at: [
      [0, '#000000'],
      [0.5, '#808080'],
      [1, '#ffffff'],
    ],
    tolerance: 1,
  },
  sinebow: {
    at: [
      [0, '#ff4040'],
      [1, '#ff4040'],
    ],
    tolerance: 1,
  },
  // d3's interpolateRainbow at 0, ¼, ½, ¾, 1.
  rainbow: {
    at: [
      [0, '#6e40aa'],
      [0.25, '#ff5e63'],
      [0.5, '#aff05b'],
      [0.75, '#1ac7c2'],
      [1, '#6e40aa'],
    ],
    tolerance: 1,
  },
  // The complex field's phase wheel (ticket 1972): salmon red at 0,
  // olive yellow at ¼, teal at ½, purple-blue at ¾, and back.
  wheel: {
    at: [
      [0, '#e47b60'],
      [0.25, '#b9b643'],
      [0.5, '#13a484'],
      [0.75, '#666cb6'],
      [1, '#e47b60'],
    ],
    tolerance: 1,
  },
  // Arb's blue/orange phase table (ticket 2236): white at 0, orange at
  // ¼, black at ½, blue at ¾.
  ember: {
    at: [
      [0, '#ffffff'],
      [0.25, '#e68000'],
      [0.5, '#000000'],
      [0.75, '#0080ff'],
      [1, '#ffffff'],
    ],
    tolerance: 1,
  },
  coolwarm: {
    at: [
      [0, '#3b4cc0'],
      [0.5, '#dddddd'],
      [1, '#b40426'],
    ],
    tolerance: 1,
  },
  spectral: {
    at: [
      [0, '#9e0142'],
      [0.5, '#ffffbf'],
      [1, '#5e4fa2'],
    ],
    tolerance: 1,
  },
  rdbu: {
    at: [
      [0, '#67001f'],
      [0.5, '#f7f7f7'],
      [1, '#053061'],
    ],
    tolerance: 1,
  },
  // The project's own dark-centered maps: their end and middle stops.
  frostfire: {
    at: [
      [0, '#8ff0fb'],
      [0.5, '#161616'],
      [1, '#f5de87'],
    ],
    tolerance: 1,
  },
  redshift: {
    at: [
      [0, '#c2e2ff'],
      [0.5, '#161616'],
      [1, '#ffd2c7'],
    ],
    tolerance: 1,
  },
  lantern: {
    at: [
      [0, '#a3efe5'],
      [0.5, '#161616'],
      [1, '#fbda95'],
    ],
    tolerance: 1,
  },
  iris: {
    at: [
      [0, '#e3d6ff'],
      [0.5, '#161616'],
      [1, '#f0de9b'],
    ],
    tolerance: 1,
  },
  // Their light-centered twins.
  frostfireLight: {
    at: [
      [0, '#002f6d'],
      [0.5, '#f1f4f1'],
      [1, '#601200'],
    ],
    tolerance: 1,
  },
  redshiftLight: {
    at: [
      [0, '#003363'],
      [0.5, '#f4f2f3'],
      [1, '#660007'],
    ],
    tolerance: 1,
  },
  lanternLight: {
    at: [
      [0, '#003a43'],
      [0.5, '#f2f4f0'],
      [1, '#502600'],
    ],
    tolerance: 1,
  },
  irisLight: {
    at: [
      [0, '#350e82'],
      [0.5, '#f4f2f2'],
      [1, '#4d2800'],
    ],
    tolerance: 1,
  },
  glacier: {
    at: [
      [0, '#f9f6e0'],
      [0.5, '#249a98'],
      [1, '#1d2158'],
    ],
    tolerance: 1,
  },
};

test('1312: each map is near its reference colors (ticket 0569; moved from plot, ticket 2072)', t => {
  t.deepEqual(
    Object.keys(REFERENCE).sort(),
    COLOR_MAPS.map(m => m.name).sort(),
    'every map has a row'
  );
  for (const { name } of COLOR_MAPS) {
    const { at, tolerance } = REFERENCE[name];
    for (const [k, hex] of at) {
      const want = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      const got = (mapColor(name, k) ?? []).slice(0, 3).map(c => Math.round(c * 255));
      const off = Math.max(...want.map((w, i) => Math.abs(w - (got[i] ?? NaN))));
      t.ok(off <= tolerance, `${name}(${k}) = ${got.join(',')}, want ${hex} (off ${off})`);
    }
  }
  t.end();
});

test('the dark-centered diverging maps: dark in the middle, lighter along both arms', t => {
  for (const name of ['frostfire', 'redshift', 'lantern', 'iris'] as const) {
    // Lightness as Oklab's L, from linear sRGB.
    const lightness = (k: number) => {
      const [r, g, b] = mapColor(name, k)!.map(c =>
        c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      );
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    };
    const L = Array.from({ length: 41 }, (_, i) => lightness(i / 40));
    t.ok(Math.abs(L[20] - 0.2) < 0.01, `${name}: the middle is dark (L = ${L[20].toFixed(3)})`);
    t.ok(L[0] > 0.88 && L[40] > 0.88, `${name}: both ends are light`);
    const rising = L.slice(20).every((v, i, a) => i === 0 || v > a[i - 1]);
    const falling = L.slice(0, 21).every((v, i, a) => i === 0 || v < a[i - 1]);
    t.ok(rising && falling, `${name}: lightness rises from the middle along both arms`);
    const skew = Math.max(...L.slice(0, 20).map((v, i) => Math.abs(v - L[40 - i])));
    t.ok(
      skew < 0.02,
      `${name}: the arms are equally light at equal distances (${skew.toFixed(3)})`
    );
  }
  t.end();
});

test('glacier: light at the low end, lightness falling evenly to the high end (2533)', t => {
  const lightness = (k: number) => {
    const [r, g, b] = mapColor('glacier', k)!.map(c =>
      c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    );
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  };
  const L = Array.from({ length: 33 }, (_, i) => lightness(i / 32));
  t.ok(Math.abs(L[0] - 0.97) < 0.01, `the low end is light (L = ${L[0].toFixed(3)})`);
  t.ok(Math.abs(L[32] - 0.28) < 0.01, `the high end is dark (L = ${L[32].toFixed(3)})`);
  const steps = L.slice(1).map((v, i) => L[i] - v);
  t.ok(
    // The stops are bytes: at the dark end one byte moves L by up to 0.002.
    Math.max(...steps.map(d => Math.abs(d - (0.97 - 0.28) / 32))) < 0.003,
    'each step darkens by the same amount in Oklab L, to a byte'
  );
  t.equal(colorMapEntry('glacier')?.kind, 'sequential');
  t.end();
});

test('the light-centered twins: light in the middle, darker along both arms (2506)', t => {
  for (const name of ['frostfireLight', 'redshiftLight', 'lanternLight', 'irisLight'] as const) {
    // Lightness as Oklab's L, from linear sRGB.
    const lightness = (k: number) => {
      const [r, g, b] = mapColor(name, k)!.map(c =>
        c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      );
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    };
    const L = Array.from({ length: 41 }, (_, i) => lightness(i / 40));
    t.ok(Math.abs(L[20] - 0.964) < 0.01, `${name}: the middle is light (L = ${L[20].toFixed(3)})`);
    t.ok(L[0] < 0.34 && L[40] < 0.34, `${name}: both ends are dark`);
    const rising = L.slice(20).every((v, i, a) => i === 0 || v < a[i - 1]);
    const falling = L.slice(0, 21).every((v, i, a) => i === 0 || v > a[i - 1]);
    t.ok(rising && falling, `${name}: lightness falls from the middle along both arms`);
    const skew = Math.max(...L.slice(0, 20).map((v, i) => Math.abs(v - L[40 - i])));
    t.ok(
      skew < 0.02,
      `${name}: the arms are equally light at equal distances (${skew.toFixed(3)})`
    );
  }
  t.end();
});
