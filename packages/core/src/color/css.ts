/**
 * The one CSS color parser (D40 C2, C10): every CSS Color 4 notation
 * that names a color on its own, as encoded sRGB that may lie outside
 * [0, 1] (D40 C4: a color is clamped once, when it is drawn).
 *
 * A string that is not read is data, not a throw (D28): `{ ok: false,
 * message }`, worded by `docs/messages.md`.
 */

import {
  hslToSrgb,
  hwbToSrgb,
  labToLinearSrgb,
  lchToLab,
  linearP3ToLinearSrgb,
  linearRgbToSrgb,
  oklabToSrgb,
  srgbToLinearRgb,
  type Vec3,
} from './spaces.js';
import { closestNames } from '../values/closest-name.js';

/** Encoded sRGB, not premultiplied. r, g, b may lie outside [0, 1]. Alpha is in [0, 1]. */
export type Rgba = readonly [number, number, number, number];

/** What a CSS color string means, or why it is not read. */
export type CssColor = { ok: true; rgba: Rgba } | { ok: false; message: string };

/** Each channel to [0, 1]. */
export function clampColor(c: Rgba): Rgba {
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [clamp(c[0]), clamp(c[1]), clamp(c[2]), clamp(c[3])];
}

/** CSS Color 4's named colors, plus `transparent`, as hex digits. */
const NAMED = new Map<string, string>(
  (
    'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff ' +
    'beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff ' +
    'blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 ' +
    'chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c ' +
    'cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 ' +
    'darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b ' +
    'darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 ' +
    'darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f ' +
    'darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 ' +
    'deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 ' +
    'floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ' +
    'ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 ' +
    'greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c ' +
    'indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 ' +
    'lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 ' +
    'lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 ' +
    'lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa ' +
    'lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 ' +
    'lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 ' +
    'magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd ' +
    'mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 ' +
    'mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc ' +
    'mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 ' +
    'moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 ' +
    'olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 ' +
    'palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 ' +
    'papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd ' +
    'powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f ' +
    'royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 ' +
    'seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb ' +
    'slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f ' +
    'steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 ' +
    'turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 ' +
    'yellow ffff00 yellowgreen 9acd32 transparent 00000000'
  )
    .split(' ')
    .reduce<[string, string][]>((pairs, word, i, words) => {
      if (i % 2 === 0) pairs.push([word, words[i + 1]]);
      return pairs;
    }, [])
);

/** The 148 CSS color names, plus `transparent`, in lower case. */
export const CSS_COLOR_NAMES: readonly string[] = [...NAMED.keys()];

/** CSS system colors: they depend on the page, so a plot does not read them. */
const SYSTEM_COLORS = new Set(
  (
    'accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas ' +
    'canvastext field fieldtext graytext highlight highlighttext linktext mark marktext ' +
    'selecteditem selecteditemtext visitedtext activeborder activecaption appworkspace ' +
    'background buttonhighlight buttonshadow captiontext inactiveborder inactivecaption ' +
    'inactivecaptiontext infobackground infotext menu menutext scrollbar threeddarkshadow ' +
    'threedface threedhighlight threedlightshadow threedshadow window windowframe windowtext'
  ).split(' ')
);

/** `color()` spaces CSS defines that are not read here. */
const OTHER_SPACES = new Set(['a98-rgb', 'prophoto-rgb', 'rec2020', 'xyz', 'xyz-d50', 'xyz-d65']);

const WRITE = 'write a CSS color, such as `#3b82f6`, `steelblue` or `oklch(0.7 0.15 250)`';

const fail = (message: string) => ({ ok: false as const, message });

/**
 * Read a color in any CSS Color 4 notation: hex, a name, `rgb()`,
 * `rgba()`, `hsl()`, `hsla()`, `hwb()`, `lab()`, `lch()`, `oklab()`,
 * `oklch()` and `color()` in `srgb`, `srgb-linear` or `display-p3`.
 * Case and spaces do not matter. The result is not clamped to sRGB:
 * `clampColor` does that.
 */
export function parseCssColor(text: string): CssColor {
  const written = text.trim();
  const s = written.toLowerCase();
  if (s === '') return fail('an empty string is not a color');
  if (s.startsWith('#')) return parseHex(written);
  const open = s.indexOf('(');
  if (open < 0) return parseName(written, s);
  return parseFunction(written, s, open);
}

// ---- hex and names ----

function parseHex(written: string): CssColor {
  const digits = written.slice(1);
  const bad = [...digits].find(c => !/[0-9a-f]/i.test(c));
  if (bad !== undefined) {
    return fail(
      /\s/.test(bad)
        ? `\`${written}\` is not a hex color: it has a space in it`
        : `\`${written}\` is not a hex color: \`${bad}\` is not a hex digit`
    );
  }
  const n = digits.length;
  if (n !== 3 && n !== 4 && n !== 6 && n !== 8) {
    return fail(
      `\`${written}\` has ${n} hex digit${n === 1 ? '' : 's'}; a hex color has 3, 4, 6 or 8`
    );
  }
  return { ok: true, rgba: hexRgba(digits.toLowerCase()) };
}

function hexRgba(hex: string): Rgba {
  const digits = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex;
  const byte = (i: number) => parseInt(digits.slice(i * 2, i * 2 + 2), 16) / 255;
  return [byte(0), byte(1), byte(2), digits.length === 8 ? byte(3) : 1];
}

function parseName(written: string, s: string): CssColor {
  const hex = NAMED.get(s);
  if (hex !== undefined) return { ok: true, rgba: hexRgba(hex) };
  if (s === 'currentcolor') {
    return fail(`\`${written}\` is not read: a plot has no current CSS color`);
  }
  if (SYSTEM_COLORS.has(s)) {
    return fail(`\`${written}\` is a CSS system color, which depends on the page and is not read`);
  }
  if (/^[a-z]+$/.test(s)) {
    const near = closestNames(s, CSS_COLOR_NAMES);
    if (near.length > 0) {
      return fail(
        `\`${written}\` is not a CSS color name; did you mean ${near.map(n => `\`${n}\``).join(' or ')}?`
      );
    }
  }
  return fail(`\`${written}\` is not a color`);
}

// ---- functions ----

/** How one channel is read: a hue, or a number whose 100% is `percent`. */
type Channel =
  | { hue: true }
  | {
      hue?: false;
      percent: number;
      /** Legacy (comma) syntax takes only a percentage here. */
      legacyPercentOnly?: true;
      clamp?: readonly [number, number];
    };

interface ColorFunction {
  /** It takes the legacy comma-separated form, with alpha as a fourth argument. */
  legacy: boolean;
  channels: readonly [Channel, Channel, Channel];
  /** The channels as read (percentages scaled, clamps applied) → encoded sRGB. */
  toSrgb(c: Vec3): Vec3;
}

const HUE: Channel = { hue: true };
const RGB: ColorFunction = {
  legacy: true,
  channels: [
    { percent: 255, clamp: [0, 255] },
    { percent: 255, clamp: [0, 255] },
    { percent: 255, clamp: [0, 255] },
  ],
  toSrgb: c => [c[0] / 255, c[1] / 255, c[2] / 255],
};
const HSL: ColorFunction = {
  legacy: true,
  channels: [
    HUE,
    { percent: 100, legacyPercentOnly: true, clamp: [0, Infinity] },
    { percent: 100, legacyPercentOnly: true },
  ],
  toSrgb: c => hslToSrgb([c[0], c[1] / 100, c[2] / 100]),
};

const FUNCTIONS: Record<string, ColorFunction> = {
  rgb: RGB,
  rgba: RGB,
  hsl: HSL,
  hsla: HSL,
  hwb: {
    legacy: false,
    channels: [HUE, { percent: 100 }, { percent: 100 }],
    toSrgb: c => hwbToSrgb([c[0], c[1] / 100, c[2] / 100]),
  },
  lab: {
    legacy: false,
    channels: [{ percent: 100, clamp: [0, 100] }, { percent: 125 }, { percent: 125 }],
    toSrgb: c => linearRgbToSrgb(labToLinearSrgb(c)),
  },
  lch: {
    legacy: false,
    channels: [{ percent: 100, clamp: [0, 100] }, { percent: 150, clamp: [0, Infinity] }, HUE],
    toSrgb: c => linearRgbToSrgb(labToLinearSrgb(lchToLab(c))),
  },
  oklab: {
    legacy: false,
    channels: [{ percent: 1, clamp: [0, 1] }, { percent: 0.4 }, { percent: 0.4 }],
    toSrgb: c => oklabToSrgb(c),
  },
  oklch: {
    legacy: false,
    channels: [{ percent: 1, clamp: [0, 1] }, { percent: 0.4, clamp: [0, Infinity] }, HUE],
    toSrgb: c => oklabToSrgb(lchToLab(c)),
  },
};

/** `color()`'s spaces: channels 0–1 (100% = 1) → encoded sRGB. */
const SPACES: Record<string, (c: Vec3) => Vec3> = {
  srgb: c => c,
  'srgb-linear': c => linearRgbToSrgb(c),
  'display-p3': c => linearRgbToSrgb(linearP3ToLinearSrgb(srgbToLinearRgb(c))),
};
const RGB_CHANNEL: Channel = { percent: 1 };

const NOT_READ: Record<string, string> = {
  'color-mix':
    'two colors are mixed by a color function in an expression, which the language reference describes',
  'light-dark': 'write one color, such as `steelblue`',
  'device-cmyk': WRITE,
};

const READ_FUNCTIONS =
  'the color functions read are `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()`';

function parseFunction(written: string, s: string, open: number): CssColor {
  const name = s.slice(0, open).trim();
  const close = s.lastIndexOf(')');
  if (close < 0) return fail(`\`${written}\` has no closing \`)\``);
  if (close !== s.length - 1) return fail(`\`${written}\` has text after its closing \`)\``);
  if (name in NOT_READ) return fail(`\`${name}()\` is not read; ${NOT_READ[name]}`);
  const fn = FUNCTIONS[name];
  if (fn === undefined && name !== 'color') {
    const near = /^[a-z-]+$/.test(name)
      ? closestNames(name, [...Object.keys(FUNCTIONS), 'color'])
      : [];
    return fail(
      near.length > 0
        ? `\`${name}()\` is not a CSS color function; did you mean ${near.map(n => `\`${n}()\``).join(' or ')}?`
        : `\`${name}()\` is not a CSS color function; ${READ_FUNCTIONS}`
    );
  }

  const args = splitArguments(written, s.slice(open + 1, close), name, fn?.legacy ?? false);
  if (!args.ok) return args;
  let { channels } = args;
  if (channels[0] === 'from') {
    return fail(
      `\`${written}\` is a relative color, which is not read; write the color itself, such as \`steelblue\``
    );
  }

  let channelSpecs: readonly Channel[];
  let toSrgb: (c: Vec3) => Vec3;
  if (fn !== undefined) {
    channelSpecs = fn.channels;
    toSrgb = fn.toSrgb;
  } else {
    const space = channels[0];
    if (space === undefined) {
      return fail(
        `\`${written}\` names no color space; write one first, such as \`color(srgb 1 0.5 0)\``
      );
    }
    const convert = SPACES[space];
    if (convert === undefined) {
      const what = OTHER_SPACES.has(space) || /^[a-z0-9-]+$/.test(space) ? `\`${space}\`` : 'that';
      return fail(
        `\`color()\` reads \`srgb\`, \`srgb-linear\` and \`display-p3\`; ${what} is not read`
      );
    }
    channels = channels.slice(1);
    channelSpecs = [RGB_CHANNEL, RGB_CHANNEL, RGB_CHANNEL];
    toSrgb = convert;
  }

  if (channels.length !== 3) {
    const n = channels.length;
    return fail(
      `\`${written}\` has ${n} channel${n === 1 ? '' : 's'}; \`${name}()\` takes 3${
        name === 'color' ? ' after the space' : ''
      }, and an optional alpha`
    );
  }

  const values: number[] = [];
  for (let i = 0; i < 3; i++) {
    const value = readChannel(written, channels[i], channelSpecs[i]);
    if (typeof value === 'string') return fail(value);
    values.push(value);
  }
  if (args.legacy && fn === HSL) {
    const numbers = [1, 2].filter(i => !channels[i].endsWith('%') && channels[i] !== 'none');
    if (numbers.length > 0) return fail(hslPercentMessage(written, name, channels, args.alpha));
  }

  let alpha = 1;
  if (args.alpha !== undefined) {
    const a = readAlpha(written, args.alpha);
    if (typeof a === 'string') return fail(a);
    alpha = a;
  }
  const rgb = toSrgb(values as unknown as Vec3);
  return { ok: true, rgba: [rgb[0], rgb[1], rgb[2], alpha] };
}

type Arguments =
  | { ok: true; channels: string[]; alpha?: string; legacy: boolean }
  | { ok: false; message: string };

function splitArguments(written: string, body: string, name: string, legacy: boolean): Arguments {
  if (body.includes(',')) {
    if (!legacy) {
      return fail(
        `\`${name}()\` separates its channels with spaces, not commas: \`${name}(${spaced(body)})\``
      );
    }
    const parts = body.split(',').map(p => p.trim());
    if (parts.some(p => p === ''))
      return fail(`\`${written}\` has an empty channel between commas`);
    if (parts.some(p => /[\s/]/.test(p))) {
      return fail(
        `\`${written}\` mixes commas with spaces; separate the channels with commas, or with spaces and \`/\` before the alpha`
      );
    }
    if (parts.length === 4)
      return { ok: true, channels: parts.slice(0, 3), alpha: parts[3], legacy: true };
    return { ok: true, channels: parts, legacy: true };
  }
  const pieces = body.split('/');
  if (pieces.length > 2)
    return fail(`\`${written}\` has more than one \`/\`; one comes before the alpha`);
  const channels = pieces[0]
    .trim()
    .split(/\s+/)
    .filter(t => t !== '');
  if (pieces.length === 1) return { ok: true, channels, legacy: false };
  const alpha = pieces[1].trim();
  if (alpha === '') return fail(`\`${written}\` has no alpha after \`/\``);
  if (/\s/.test(alpha))
    return fail(`\`${written}\` has more than one value after \`/\`; the alpha is one`);
  return { ok: true, channels, alpha, legacy: false };
}

/** `a, b, c` → `a b c`, or `a b c / d` with a fourth. */
function spaced(body: string): string {
  const parts = body.split(',').map(p => p.trim());
  return parts.length === 4 ? `${parts.slice(0, 3).join(' ')} / ${parts[3]}` : parts.join(' ');
}

const NUMBER = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/;
const TURN: Record<string, number> = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

/** A channel's value as read, or a message. */
function readChannel(written: string, token: string, spec: Channel): number | string {
  if (token === 'none') return 0;
  const m = NUMBER.exec(token);
  if (m === null) return `\`${token}\` in \`${written}\` is not a number, a percentage or \`none\``;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return `\`${token}\` in \`${written}\` is too large`;
  const unit = m[2] ?? '';
  if (spec.hue) {
    if (unit === '%') {
      return `\`${token}\` in \`${written}\` is a hue, which is an angle; write degrees, such as \`120\` or \`120deg\``;
    }
    return n * (unit === '' ? 1 : TURN[unit]);
  }
  if (unit !== '' && unit !== '%') {
    return `\`${token}\` in \`${written}\` is an angle where a number or a percentage goes`;
  }
  const value = unit === '%' ? (n / 100) * spec.percent : n;
  return spec.clamp ? Math.min(spec.clamp[1], Math.max(spec.clamp[0], value)) : value;
}

function readAlpha(written: string, token: string): number | string {
  if (token === 'none') return 0;
  const m = NUMBER.exec(token);
  const unit = m?.[2] ?? '';
  if (m === null || (unit !== '' && unit !== '%')) {
    return `\`${token}\` in \`${written}\` is not an alpha; an alpha is a number from 0 to 1 or a percentage`;
  }
  const n = Number(m[1]) / (unit === '%' ? 100 : 1);
  if (Number.isNaN(n)) return `\`${token}\` in \`${written}\` is not an alpha`;
  return Math.min(1, Math.max(0, n));
}

function hslPercentMessage(
  written: string,
  name: string,
  channels: string[],
  alpha: string | undefined
): string {
  const asPercent = (t: string) => {
    if (t.endsWith('%') || t === 'none') return t;
    const n = Number(t);
    return Number.isFinite(n) && Math.abs(n) <= 1 ? `${+(n * 100).toFixed(6)}%` : `${t}%`;
  };
  const fixed = [
    channels[0],
    asPercent(channels[1]),
    asPercent(channels[2]),
    ...(alpha === undefined ? [] : [alpha]),
  ];
  return `\`${written}\` gives saturation and lightness as numbers; they are percentages: \`${name}(${fixed.join(', ')})\``;
}

// ---- placeholders (ticket 1985) ----

/**
 * One channel of a color string with placeholders, in the units of the
 * channel function it is translated to: a number, or placeholder `hole`
 * (its index among the string's placeholders) times `scale`, clamped to
 * `clamp` where CSS clamps it and the function does not.
 */
export type CssTemplateChannel =
  | { value: number }
  | { hole: number; scale: number; clamp?: readonly [number, number] };

/**
 * What a color string with placeholders means (D52 §6): the channel
 * function its text spells at every value of the placeholders; or no
 * meaning at any value (`message`, as `parseCssColor` words it); or a
 * meaning not translated yet (`limit`, what in it is not).
 */
export type CssColorTemplate =
  | {
      ok: true;
      fn: 'rgb' | 'hsl' | 'oklch';
      channels: readonly [CssTemplateChannel, CssTemplateChannel, CssTemplateChannel];
      alpha?: CssTemplateChannel;
    }
  | { ok: false; message: string }
  | { ok: false; limit: string };

/**
 * The CSS notations a placeholder is translated in, each to its channel
 * function (D40 C2): `toFn` takes a channel from CSS's units (after
 * percentages, as `readChannel` reads them) to the function's. The
 * function `hsl` clamps a saturation below 0 and nothing else, as CSS's
 * `hsl()` does, so nothing is clamped for it.
 */
const TRANSLATED: Record<string, { fn: 'rgb' | 'hsl' | 'oklch'; toFn: Vec3; clamps: boolean }> = {
  rgb: { fn: 'rgb', toFn: [1 / 255, 1 / 255, 1 / 255], clamps: true },
  rgba: { fn: 'rgb', toFn: [1 / 255, 1 / 255, 1 / 255], clamps: true },
  hsl: { fn: 'hsl', toFn: [1, 1 / 100, 1 / 100], clamps: false },
  hsla: { fn: 'hsl', toFn: [1, 1 / 100, 1 / 100], clamps: false },
  oklch: { fn: 'oklch', toFn: [1, 1, 1], clamps: true },
  'color srgb': { fn: 'rgb', toFn: [1, 1, 1], clamps: true },
};

/** A placeholder in the text: `\uE000<k>\uE000`, a private-use character no CSS token holds. */
const HOLE = /\uE000(\d+)\uE000/;
const WHOLE_HOLE = /^\uE000(\d+)\uE000(%|deg|grad|rad|turn)?$/;

/**
 * Read a color string whose `parts` surround placeholders (`'hsl(${h}
 * 50% 50%)'` is `['hsl(', ' 50% 50%)']`). Translated when every
 * placeholder is a whole channel or the alpha of `rgb()`, `rgba()`,
 * `hsl()`, `hsla()`, `oklch()` or `color(srgb …)`, optionally followed
 * by a unit (`${h}deg`, `${s}%`): a placeholder's text is a number
 * (D52 §6), so it is read where CSS reads one.
 */
export function parseCssColorTemplate(parts: readonly string[]): CssColorTemplate {
  const text = parts.map((p, k) => (k === 0 ? p : `\uE000${k - 1}\uE000${p}`)).join('');
  const written = parts.join('${…}').trim();
  const s = text.trim().toLowerCase();
  const limit = (what: string) => ({ ok: false as const, limit: what });
  const shown = (token: string) => token.replace(new RegExp(HOLE.source, 'g'), '${…}');
  if (s.startsWith('#')) return limit('a placeholder in a hex color');
  const open = s.indexOf('(');
  if (open < 0) return limit('a placeholder in a color name');
  const name = s.slice(0, open).trim();
  if (HOLE.test(name)) return limit("a placeholder in a color function's name");
  const close = s.lastIndexOf(')');
  if (close < 0) return fail(`\`${written}\` has no closing \`)\``);
  if (close !== s.length - 1) {
    return HOLE.test(s.slice(close + 1))
      ? limit('a placeholder after the closing `)`')
      : fail(`\`${written}\` has text after its closing \`)\``);
  }
  if (name in NOT_READ) return fail(`\`${name}()\` is not read; ${NOT_READ[name]}`);
  const fn = FUNCTIONS[name];
  if (fn === undefined && name !== 'color') {
    const near = /^[a-z-]+$/.test(name)
      ? closestNames(name, [...Object.keys(FUNCTIONS), 'color'])
      : [];
    return fail(
      near.length > 0
        ? `\`${name}()\` is not a CSS color function; did you mean ${near.map(n => `\`${n}()\``).join(' or ')}?`
        : `\`${name}()\` is not a CSS color function; ${READ_FUNCTIONS}`
    );
  }
  const args = splitArguments(written, s.slice(open + 1, close), name, fn?.legacy ?? false);
  if (!args.ok) return args;
  let { channels } = args;
  if (channels[0] === 'from') {
    return limit('a placeholder in a relative color');
  }
  let specs: readonly Channel[];
  let key = name;
  if (fn !== undefined) {
    specs = fn.channels;
  } else {
    const space = channels[0];
    if (space !== undefined && HOLE.test(space)) return limit('a placeholder for the color space');
    // Anything else about `color()`'s space reads as it does without placeholders.
    if (space === undefined || SPACES[space] === undefined) {
      const plain = parseCssColor(s.replace(new RegExp(HOLE.source, 'g'), '0'));
      if (!plain.ok) return plain;
    }
    channels = channels.slice(1);
    specs = [RGB_CHANNEL, RGB_CHANNEL, RGB_CHANNEL];
    key = `color ${space}`;
  }
  if (channels.length !== 3) {
    const n = channels.length;
    return fail(
      `\`${written}\` has ${n} channel${n === 1 ? '' : 's'}; \`${name}()\` takes 3${
        name === 'color' ? ' after the space' : ''
      }, and an optional alpha`
    );
  }

  const target = TRANSLATED[key];
  const read: CssTemplateChannel[] = [];
  for (let i = 0; i < 3; i++) {
    const token = channels[i];
    const spec = specs[i];
    const toFn = target?.toFn[i] ?? 1;
    if (!HOLE.test(token)) {
      const value = readChannel(written, token, spec);
      if (typeof value === 'string') return fail(value);
      read.push({ value: value * toFn });
      continue;
    }
    const m = WHOLE_HOLE.exec(token);
    if (m === null) return limit('a placeholder that is part of a channel, such as `${a}0`');
    const unit = m[2] ?? '';
    if (spec.hue) {
      if (unit === '%') {
        return fail(
          `\`${shown(token)}\` in \`${written}\` is a hue, which is an angle; write degrees, such as \`120\` or \`120deg\``
        );
      }
      read.push({ hole: Number(m[1]), scale: unit === '' ? 1 : TURN[unit] });
      continue;
    }
    if (unit !== '' && unit !== '%') {
      return fail(
        `\`${shown(token)}\` in \`${written}\` is an angle where a number or a percentage goes`
      );
    }
    const scale = (unit === '%' ? spec.percent / 100 : 1) * toFn;
    const clamp =
      target?.clamps && spec.clamp
        ? ([spec.clamp[0] * toFn, spec.clamp[1] * toFn] as const)
        : undefined;
    read.push({ hole: Number(m[1]), scale, ...(clamp ? { clamp } : {}) });
  }
  if (args.legacy && fn === HSL) {
    const numbers = [1, 2].filter(i => !channels[i].endsWith('%') && channels[i] !== 'none');
    if (numbers.length > 0) {
      return fail(
        hslPercentMessage(written, name, channels.map(shown), args.alpha && shown(args.alpha))
      );
    }
  }
  let alpha: CssTemplateChannel | undefined;
  if (args.alpha !== undefined) {
    if (!HOLE.test(args.alpha)) {
      const a = readAlpha(written, args.alpha);
      if (typeof a === 'string') return fail(a);
      alpha = { value: a };
    } else {
      const m = WHOLE_HOLE.exec(args.alpha);
      if (m === null) return limit('a placeholder that is part of the alpha');
      const unit = m[2] ?? '';
      if (unit !== '' && unit !== '%') {
        return fail(
          `\`${shown(args.alpha)}\` in \`${written}\` is not an alpha; an alpha is a number from 0 to 1 or a percentage`
        );
      }
      // Every channel function clamps the alpha it is given.
      alpha = { hole: Number(m[1]), scale: unit === '%' ? 1 / 100 : 1 };
    }
  }
  if (target === undefined) {
    return limit(
      `a placeholder in \`${fn !== undefined ? `${name}()` : `${key.replace(' ', '(')} …)`}\``
    );
  }
  const [c0, c1, c2] = read;
  return { ok: true, fn: target.fn, channels: [c0, c1, c2], ...(alpha ? { alpha } : {}) };
}
