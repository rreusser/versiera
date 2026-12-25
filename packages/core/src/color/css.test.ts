/**
 * Ticket 1980: the CSS color parser. Every notation, the reference
 * values, what Chromium draws for the same strings, and every message.
 * Imports only `color/`.
 */

import test from 'tape';
import {
  CSS_COLOR_NAMES,
  clampColor,
  parseCssColor,
  parseCssColorTemplate,
  type Rgba,
} from './main.js';

function rgba(t: test.Test, text: string): Rgba {
  const r = parseCssColor(text);
  if (!r.ok) {
    t.fail(`${text}: ${r.message}`);
    return [NaN, NaN, NaN, NaN];
  }
  return r.rgba;
}

/** Each channel of `text` within `tol` of `expected` (alpha 1 when not given). */
function near(t: test.Test, text: string, expected: readonly number[], tol = 2e-3): void {
  const got = rgba(t, text);
  const want = expected.length === 3 ? [...expected, 1] : expected;
  const err = Math.max(...got.map((x, i) => Math.abs(x - want[i])));
  t.ok(
    err <= tol,
    `${text} is (${want.join(', ')}); got (${got.map(x => x.toFixed(4)).join(', ')})`
  );
}

function message(text: string): string {
  const r = parseCssColor(text);
  return r.ok ? '(read)' : r.message;
}

test('css color: hex, 3, 4, 6 and 8 digits, any case', t => {
  near(t, '#f80', [1, 0x88 / 255, 0], 1e-12);
  near(t, '#f808', [1, 0x88 / 255, 0, 0x88 / 255], 1e-12);
  near(t, '#ff8800', [1, 0x88 / 255, 0], 1e-12);
  near(t, '#FF880080', [1, 0x88 / 255, 0, 0x80 / 255], 1e-12);
  near(t, '  #1f77b4 ', [0x1f / 255, 0x77 / 255, 0xb4 / 255], 1e-12);
  t.end();
});

test('css color: the 148 names and transparent, any case', t => {
  t.equal(CSS_COLOR_NAMES.length, 149, '148 names and transparent');
  near(t, 'tomato', [1, 99 / 255, 71 / 255], 1e-12);
  near(t, 'RebeccaPurple', [0x66 / 255, 0x33 / 255, 0x99 / 255], 1e-12);
  near(t, 'transparent', [0, 0, 0, 0], 0);
  for (const name of CSS_COLOR_NAMES) t.ok(parseCssColor(name.toUpperCase()).ok, `${name} is read`);
  t.end();
});

test('css color: rgb() and rgba()', t => {
  near(t, 'rgb(255, 136, 0)', [1, 136 / 255, 0]);
  near(t, 'rgb(255 136 0)', [1, 136 / 255, 0]);
  near(t, 'rgb(100% 53% 0%)', [1, 0.53, 0]);
  near(t, 'rgba(255, 136, 0, 0.5)', [1, 136 / 255, 0, 0.5]);
  near(t, 'rgb(255 136 0 / 50%)', [1, 136 / 255, 0, 0.5]);
  near(t, 'RGBA( 255 136 0 / .25 )', [1, 136 / 255, 0, 0.25]);
  near(t, 'rgb(300 -20 128)', [1, 0, 128 / 255], 1e-12);
  near(t, 'rgb(none 128 64)', [0, 128 / 255, 64 / 255]);
  near(t, 'rgb(0 0 0 / 1.5)', [0, 0, 0, 1], 0);
  near(t, 'rgb(0 0 0 / -20%)', [0, 0, 0, 0], 0);
  near(t, 'rgb(0 0 0 / none)', [0, 0, 0, 0], 0);
  near(t, 'rgb(1e2 0 0)', [100 / 255, 0, 0]);
  t.end();
});

test('css color: hsl() and hsla(), each hue unit', t => {
  near(t, 'hsl(120, 100%, 50%)', [0, 1, 0]);
  near(t, 'hsl(240 100% 25%)', [0, 0, 0.5]);
  t.deepEqual(rgba(t, 'hsl(-120 100% 50%)'), rgba(t, 'hsl(240 100% 50%)'), 'a negative hue wraps');
  near(t, 'hsl(480 100% 50%)', [0, 1, 0]);
  near(t, 'hsl(120deg 100% 50%)', [0, 1, 0]);
  near(t, 'hsl(133.3333grad 100% 50%)', [0, 1, 0]);
  near(t, 'hsl(2.0943951rad 100% 50%)', [0, 1, 0]);
  near(t, 'hsl(0.5turn 100% 50% / 0.3)', [0, 1, 1, 0.3]);
  near(t, 'hsla(120, 100%, 50%, 50%)', [0, 1, 0, 0.5]);
  near(t, 'HSL(none 0% 50%)', [0.5, 0.5, 0.5]);
  near(t, 'hsl(120 -50% 50%)', [0.5, 0.5, 0.5], 1e-12);
  near(t, 'hsl(120 100 50)', [0, 1, 0]);
  t.end();
});

test('css color: hwb()', t => {
  near(t, 'hwb(0 0% 0%)', [1, 0, 0]);
  near(t, 'hwb(120 0% 50%)', [0, 0.5, 0]);
  near(t, 'hwb(0 50% 50%)', [0.5, 0.5, 0.5]);
  near(t, 'hwb(10 70% 60%)', [7 / 13, 7 / 13, 7 / 13], 1e-12);
  near(t, 'hwb(0.25turn 10% 10% / 0.5)', [0.5, 0.9, 0.1, 0.5]);
  t.end();
});

test('css color: lab(), lch(), oklab(), oklch() are not clamped to sRGB', t => {
  near(t, 'lab(100 0 0)', [1, 1, 1]);
  near(t, 'lab(0 0 0)', [0, 0, 0]);
  near(t, 'lab(54.29 80.81 69.89)', [1, 0, 0]);
  near(t, 'lch(54.29 106.84 40.85)', [1, 0, 0]);
  near(t, 'oklab(0.62796 0.22486 0.12585)', [1, 0, 0]);
  near(t, 'oklch(0.62796 0.25768 29.234)', [1, 0, 0]);
  t.deepEqual(
    rgba(t, 'lab(50% 40 -20 / 0.8)'),
    rgba(t, 'lab(50 32% -16% / 80%)'),
    'lab percentages: L 100, a and b 125'
  );
  t.deepEqual(rgba(t, 'lch(50 75 30)'), rgba(t, 'lch(50% 50% 30deg)'), 'lch: C 100% = 150');
  t.deepEqual(
    rgba(t, 'oklab(0.5 0.1 -0.1)'),
    rgba(t, 'oklab(50% 25% -25%)'),
    'oklab: L 100% = 1, a and b 100% = 0.4'
  );
  t.deepEqual(
    rgba(t, 'oklch(0.7 0.2 250)'),
    rgba(t, 'oklch(70% 50% 250deg)'),
    'oklch: C 100% = 0.4'
  );
  t.deepEqual(rgba(t, 'lab(120 0 0)'), rgba(t, 'lab(100 0 0)'), 'lab lightness clamps');
  t.deepEqual(rgba(t, 'oklab(-1 0 0)'), rgba(t, 'oklab(0 0 0)'), 'oklab lightness clamps');
  t.deepEqual(
    rgba(t, 'oklch(0.5 -0.1 30)'),
    rgba(t, 'oklch(0.5 0 30)'),
    'a negative chroma clamps'
  );
  t.deepEqual(rgba(t, 'OKLCH(0.5 0.1 NONE)'), rgba(t, 'oklch(0.5 0.1 0)'), 'none, upper case');
  const out = rgba(t, 'oklch(0.7 0.3 150)');
  t.ok(
    out.slice(0, 3).some(x => x < 0 || x > 1),
    'a color outside sRGB is returned as it is'
  );
  t.end();
});

test('css color: color() in srgb, srgb-linear and display-p3', t => {
  near(t, 'color(srgb 1 0.5 0)', [1, 0.5, 0]);
  near(t, 'color(srgb 100% 50% 0% / 50%)', [1, 0.5, 0, 0.5]);
  near(t, 'color(srgb-linear 0.5 0.5 0.5)', [0.7354, 0.7354, 0.7354]);
  near(t, 'color(display-p3 1 0 0)', [1.0931, -0.2267, -0.1501]);
  near(t, 'COLOR(Display-P3 1 0 0 / 0.5)', [1.0931, -0.2267, -0.1501, 0.5]);
  const p3 = rgba(t, 'color(display-p3 1 0 0)');
  t.deepEqual(clampColor(p3), [1, 0, 0, 1], 'clampColor brings it into sRGB');
  t.end();
});

/**
 * What headless Chromium drew for each string (fillStyle, one pixel,
 * getImageData; 8-bit sRGB), recorded by the ticket's browser check.
 */
const CHROMIUM: [string, [number, number, number]][] = [
  ['#f80', [255, 136, 0]],
  ['#ff8800', [255, 136, 0]],
  ['#1f77b4', [31, 119, 180]],
  ['tomato', [255, 99, 71]],
  ['RebeccaPurple', [102, 51, 153]],
  ['steelblue', [70, 130, 180]],
  ['darkolivegreen', [85, 107, 47]],
  ['rgb(255, 136, 0)', [255, 136, 0]],
  ['rgb(255 136 0)', [255, 136, 0]],
  ['rgb(100% 53% 0%)', [255, 135, 0]],
  ['rgb(12 200 99)', [12, 200, 99]],
  ['rgb(300 -20 128)', [255, 0, 128]],
  ['rgb(none 128 64)', [0, 128, 64]],
  ['hsl(120, 100%, 50%)', [0, 255, 0]],
  ['hsl(120deg 100% 50%)', [0, 255, 0]],
  ['hsl(200grad 60% 40%)', [41, 163, 163]],
  ['hsl(3.14159rad 70% 30%)', [23, 130, 130]],
  ['hsl(-120 100% 50%)', [0, 0, 255]],
  ['hsl(400 50% 50%)', [191, 149, 64]],
  ['hwb(120 0% 50%)', [0, 128, 0]],
  ['hwb(200 20% 30%)', [51, 136, 179]],
  ['hwb(10 70% 60%)', [137, 137, 137]],
  ['hwb(0.25turn 10% 10%)', [128, 230, 26]],
  ['lab(54.29 80.81 69.89)', [255, 0, 0]],
  ['lab(70 -30 40)', [133, 185, 94]],
  ['lab(30 20 -40)', [72, 61, 134]],
  ['lab(none 0 0)', [0, 0, 0]],
  ['lch(54.29 106.84 40.85)', [255, 0, 0]],
  ['lch(60 40 200)', [0, 163, 167]],
  ['lch(45 30 300deg)', [114, 99, 150]],
  ['lch(80% 20% 90)', [214, 197, 142]],
  ['oklab(0.628 0.225 0.126)', [255, 0, 0]],
  ['oklab(0.7 -0.1 0.05)', [99, 179, 125]],
  ['oklab(50% 10% -20%)', [104, 88, 144]],
  ['oklab(0.4 0.02 -0.1)', [63, 63, 125]],
  ['oklch(0.7 0.15 250)', [75, 163, 247]],
  ['oklch(70% 0.15 250deg)', [75, 163, 247]],
  ['oklch(0.6 0.1 30)', [180, 104, 92]],
  ['oklch(0.8 0.05 0.3turn)', [192, 193, 156]],
  ['oklch(0.5 25% 140)', [66, 113, 56]],
  ['color(srgb 1 0.5 0)', [255, 128, 0]],
  ['color(srgb-linear 0.5 0.5 0.5)', [188, 188, 188]],
  ['color(display-p3 0.5 0.6 0.4)', [121, 154, 96]],
  ['color(display-p3 0.9 0.3 0.2)', [249, 59, 33]],
  ['color(srgb 20% 40% 60%)', [51, 102, 153]],
  ['color(srgb-linear 0.2 0.05 0.7)', [124, 63, 218]],
];

test('css color: agrees with what Chromium draws, within 1/255', t => {
  for (const [text, want] of CHROMIUM) {
    const got = clampColor(rgba(t, text));
    const err = Math.max(...want.map((w, i) => Math.abs(got[i] * 255 - w)));
    t.ok(err <= 1, `${text}: ${err.toFixed(2)} / 255`);
  }
  t.end();
});

test('css color: the messages', t => {
  const cases: [string, string | RegExp][] = [
    ['tomatoe', '`tomatoe` is not a CSS color name; did you mean `tomato`?'],
    ['Tomatoe', '`Tomatoe` is not a CSS color name; did you mean `tomato`?'],
    ['grean', '`grean` is not a CSS color name; did you mean `green`?'],
    ['gary', '`gary` is not a CSS color name; did you mean `gray`?'],
    ['blurple', '`blurple` is not a CSS color name; did you mean `purple`?'],
    ['bananas', '`bananas` is not a color'],
    ['', 'an empty string is not a color'],
    ['#12345', '`#12345` has 5 hex digits; a hex color has 3, 4, 6 or 8'],
    ['#', '`#` has 0 hex digits; a hex color has 3, 4, 6 or 8'],
    ['#ggg', '`#ggg` is not a hex color: `g` is not a hex digit'],
    ['rgb(255, 0)', '`rgb(255, 0)` has 2 channels; `rgb()` takes 3, and an optional alpha'],
    ['rgb(1 2 3 4)', '`rgb(1 2 3 4)` has 4 channels; `rgb()` takes 3, and an optional alpha'],
    [
      'hsl(120, 1, 0.5)',
      '`hsl(120, 1, 0.5)` gives saturation and lightness as numbers; they are percentages: `hsl(120, 100%, 50%)`',
    ],
    ['oklch(0.7 0.15', '`oklch(0.7 0.15` has no closing `)`'],
    ['rgb(1 2 3) red', '`rgb(1 2 3) red` has text after its closing `)`'],
    [
      'color(rec2020 1 0 0)',
      '`color()` reads `srgb`, `srgb-linear` and `display-p3`; `rec2020` is not read',
    ],
    ['color(a98-rgb 1 0 0)', /`a98-rgb` is not read/],
    ['color(prophoto-rgb 1 0 0)', /`prophoto-rgb` is not read/],
    ['color(xyz 1 0 0)', /`xyz` is not read/],
    ['color(xyz-d50 1 0 0)', /`xyz-d50` is not read/],
    ['color()', /names no color space/],
    [
      'color-mix(in oklab, red, blue)',
      /^`color-mix\(\)` is not read; two colors are mixed by a color function/,
    ],
    ['currentcolor', /^`currentcolor` is not read/],
    ['Canvas', /^`Canvas` is a CSS system color/],
    ['ButtonText', /^`ButtonText` is a CSS system color/],
    ['rgb(from red r g b)', /^`rgb\(from red r g b\)` is a relative color, which is not read/],
    ['light-dark(red, blue)', /^`light-dark\(\)` is not read/],
    ['device-cmyk(0 0 0 1)', /^`device-cmyk\(\)` is not read/],
    ['rbg(1 2 3)', '`rbg()` is not a CSS color function; did you mean `rgb()`?'],
    ['foo(1 2 3)', /^`foo\(\)` is not a CSS color function; the color functions read are/],
    ['hwb(1, 2%, 3%)', '`hwb()` separates its channels with spaces, not commas: `hwb(1 2% 3%)`'],
    ['rgb(1, 2 3)', /mixes commas with spaces/],
    ['rgb(1 2 3 / 4 / 5)', /has more than one `\/`/],
    ['rgb(1 2 3 /)', /has no alpha after `\/`/],
    ['rgb(red 0 0)', '`red` in `rgb(red 0 0)` is not a number, a percentage or `none`'],
    ['rgb(10deg 0 0)', /is an angle where a number or a percentage goes/],
    ['hsl(50% 50% 50%)', /`50%` in `hsl\(50% 50% 50%\)` is a hue, which is an angle/],
    ['rgb(0 0 0 / 1deg)', /is not an alpha; an alpha is a number from 0 to 1 or a percentage/],
  ];
  for (const [text, want] of cases) {
    const got = message(text);
    if (typeof want === 'string') t.equal(got, want, text);
    else t.match(got, want, text);
    t.doesNotMatch(got, /D\d\d|ticket|\.ts/, `${text}: cites nothing internal`);
  }
  t.end();
});

test('css color: the fix a message writes is read', t => {
  const fixed = /: `(hsl\([^`]*\))`$/.exec(message('hsl(120, 1, 0.5)'))?.[1] ?? '';
  near(t, fixed, [0, 1, 0]);
  t.end();
});

test('1985: parseCssColorTemplate translates a whole channel to the channel function', t => {
  t.deepEqual(parseCssColorTemplate(['hsl(', ' 50% 50%)']), {
    ok: true,
    fn: 'hsl',
    channels: [{ hole: 0, scale: 1 }, { value: 0.5 }, { value: 0.5 }],
  });
  t.deepEqual(parseCssColorTemplate(['rgb(', ' 255 ', '% / ', '%)']), {
    ok: true,
    fn: 'rgb',
    channels: [
      { hole: 0, scale: 1 / 255, clamp: [0, 1] },
      { value: 1 },
      { hole: 1, scale: (255 / 100) * (1 / 255), clamp: [0, 1] },
    ],
    alpha: { hole: 2, scale: 1 / 100 },
  });
  const turn = parseCssColorTemplate(['OKLCH(', '% ', ' ', 'turn)']);
  t.deepEqual(
    turn,
    {
      ok: true,
      fn: 'oklch',
      channels: [
        { hole: 0, scale: 1 / 100, clamp: [0, 1] },
        { hole: 1, scale: 1, clamp: [0, Infinity] },
        { hole: 2, scale: 360 },
      ],
    },
    'case does not matter; a hue takes its unit'
  );
  t.deepEqual(parseCssColorTemplate(['color(srgb ', ' 0 0)']), {
    ok: true,
    fn: 'rgb',
    channels: [{ hole: 0, scale: 1 }, { value: 0 }, { value: 0 }],
  });
  t.deepEqual(parseCssColorTemplate(['hwb(', ' 0% 0%)']), {
    ok: false,
    limit: 'a placeholder in `hwb()`',
  });
  t.deepEqual(parseCssColorTemplate(['hsl(', ' 50% 50%) x']), {
    ok: false,
    message: '`hsl(${…} 50% 50%) x` has text after its closing `)`',
  });
  t.end();
});
