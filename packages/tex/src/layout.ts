/*! KaTeX 0.19.1 (katex.css's sizes, font rules, paddings, margins and
 * borders, as Versiera's TeX layout tables): https://katex.org (license
 * text from the katex package's LICENSE)
 *
 * SPDX-License-Identifier: MIT
 *
 * The MIT License (MIT)
 *
 * Copyright (c) 2013-2020 Khan Academy and other contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/**
 * KaTeX's HTML tree → `Outline`, with no DOM (D35 amendment A1, ticket
 * 0622; the walker ticket 0616 prototyped).
 *
 * `katex.__renderToHTMLTree` builds a `domTree` of Span, SymbolNode and
 * SvgNode objects carrying em values. This module lays that tree out by
 * modeling the katex.css rules it relies on:
 *
 * - inline flow: children side by side, glyph advances from the font,
 *   margins, padding and explicit widths from each node's `style`, plus
 *   the `margin-right: italic` that `SymbolNode.toMarkup` writes;
 * - `vlist` tables: each row's baseline is at −(top + pstrut height) em
 *   (`buildCommon.makeVList`), rows aligned by the inherited text-align
 *   (`.mfrac > span > span`, `.op-limits > .vlist-t`, `col-align-*` …);
 * - font sizes: `katex-sizing reset-sizeA sizeB` scale by size[B] / size[A];
 * - fonts: katex.css's class → family, weight and style rules;
 * - rules (`frac-line`, `overline-line`, `katex-rule`, array separators)
 *   as rectangles;
 * - SVG paths (radicals, stretchy delimiters, arrows, braces, wide
 *   accents), placed by their viewBox and `preserveAspectRatio` and
 *   clipped to their box (`overflow: hidden`);
 * - borders (`\boxed`, `\fbox`, `\fcolorbox`, `\angl`, `\sout`, array
 *   separators) as rectangles, dashed ones (`\hdashline`, `:` columns) as
 *   Chromium's dash pattern; SVG `<line>`s (`\cancel`) as stroked quads;
 *   `text-shadow` (`\pmb`) as a second copy; the tag column (`\tag`,
 *   numbered environments) after a quad; `\newline` as stacked lines
 *   (ticket 0623).
 *
 * Backgrounds (`\colorbox`) are not drawn: an outline has one color, the
 * way `\color` is drawn in it (`typeset.ts` lists both in the outline's
 * `warnings`, ticket 0731). Anything else in the tree (an unknown style
 * key or class, an image) throws, so it becomes a TeX error, never a
 * silent drop.
 * None of this is KaTeX's public API, which is why `katex` is pinned
 * exactly.
 *
 * The tables below (sizes, font rules, paddings, margins, borders) are
 * katex.css's values: KaTeX, https://katex.org, MIT; its notice is the
 * `/*!` block at the top of this file (ticket 1231).
 */

import { clipPolygon, pathToPolygons, type Outline, type OutlinePart } from './outline.js';

/** A glyph in em, y up: its advance and its closed polygons. */
export interface Glyph {
  advance: number;
  polys: number[][];
}

/** The `domTree` fields the walker reads (KaTeX internals). */
export interface KatexNode {
  classes?: string[];
  style?: Record<string, string | undefined>;
  children?: KatexNode[];
  /** SymbolNode. */
  text?: string;
  italic?: number;
  /** SvgNode. */
  attributes?: Record<string, string>;
  /** PathNode. */
  pathName?: string;
  toMarkup?: () => string;
  /** Img. */
  src?: string;
}

export interface LayoutOptions {
  /** A glyph of a KaTeX font (`Main-Regular`, …), or undefined if it has none. */
  glyph(font: string, codePoint: number): Glyph | undefined;
  /** Chords per curve for SVG paths. */
  steps: number;
  /**
   * Called after measuring, before drawing; `false` skips drawing and
   * makes `layout` return null (the caller still has fonts to load).
   */
  ready?(): boolean;
}

/** Thrown for a construct the walker does not model. */
export class UnsupportedError extends Error {}

const unsupported = (what: string) =>
  new UnsupportedError(`the canvas typesetter does not support ${what}`);

const SIZES = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488];

interface Font {
  family: string;
  weight: string;
  style: string;
}

/** katex.css's font rules, in source order: class → [family, weight, style]. */
const FONT_RULES: [string, string | null, string | null, string | null][] = [
  ['textbf', null, 'bold', null],
  ['textit', null, null, 'italic'],
  ['textrm', 'Main', null, null],
  ['textsf', 'SansSerif', null, null],
  ['texttt', 'Typewriter', null, null],
  ['mathnormal', 'Math', null, 'italic'],
  ['mathit', 'Main', null, 'italic'],
  ['mathrm', null, null, 'normal'],
  ['mathbf', 'Main', 'bold', null],
  ['boldsymbol', 'Math', 'bold', 'italic'],
  ['amsrm', 'AMS', null, null],
  ['mathbb', 'AMS', null, null],
  ['textbb', 'AMS', null, null],
  ['mathcal', 'Caligraphic', null, null],
  ['mathfrak', 'Fraktur', null, null],
  ['textfrak', 'Fraktur', null, null],
  ['mathboldfrak', 'Fraktur', 'bold', null],
  ['textboldfrak', 'Fraktur', 'bold', null],
  ['mathtt', 'Typewriter', null, null],
  ['mathscr', 'Script', null, null],
  ['textscr', 'Script', null, null],
  ['mathsf', 'SansSerif', null, null],
  ['mathboldsf', 'SansSerif', 'bold', null],
  ['textboldsf', 'SansSerif', 'bold', null],
  ['mathsfit', 'SansSerif', null, 'italic'],
  ['mathitsf', 'SansSerif', null, 'italic'],
  ['textitsf', 'SansSerif', null, 'italic'],
  ['mainrm', 'Main', null, 'normal'],
];

/** The font file a computed font uses (KaTeX ships only these faces). */
export function fontName({ family, weight, style }: Font): string {
  const b = weight === 'bold';
  const i = style === 'italic';
  switch (family) {
    case 'Main':
      return `Main-${b && i ? 'BoldItalic' : b ? 'Bold' : i ? 'Italic' : 'Regular'}`;
    case 'Math':
      return b ? 'Math-BoldItalic' : 'Math-Italic';
    case 'SansSerif':
      return `SansSerif-${b ? 'Bold' : i ? 'Italic' : 'Regular'}`;
    case 'Caligraphic':
    case 'Fraktur':
      return `${family}-${b ? 'Bold' : 'Regular'}`;
    default:
      return `${family}-Regular`; // AMS, Script, Size1–4, Typewriter
  }
}

function em(v: string | undefined): number {
  if (v === undefined || v === '') return 0;
  const s = String(v).trim();
  const m = /^(-?[\d.]+)em$/.exec(s);
  if (m) return Number(m[1]);
  if (/^-?[\d.]+$/.test(s)) return Number(s);
  if (s === '0px') return 0;
  throw unsupported(`the length ${v}`);
}

const isSymbol = (n: KatexNode) => typeof n.text === 'string' && 'italic' in n;
const isSvg = (n: KatexNode) =>
  n.attributes !== undefined && Array.isArray(n.children) && !('classes' in n);

/** Style keys the layout reads; any other key is an unsupported construct. */
const HANDLED_STYLE = new Set([
  'height',
  'verticalAlign',
  'top',
  'left',
  'bottom',
  'marginLeft',
  'marginRight',
  'paddingLeft',
  'width',
  'minWidth',
  'borderBottomWidth',
  'borderRightWidth',
  'borderTopWidth',
  'borderRightStyle',
  'borderStyle',
  'borderWidth',
  'borderColor',
  'backgroundColor',
  'margin',
  'textShadow',
  'position',
  'color',
]);

/** Classes whose CSS width is 100% of the containing block. */
const FULL_WIDTH = new Set([
  'frac-line',
  'overline-line',
  'underline-line',
  'katex-hline',
  'katex-hdashline',
  'hide-tail',
  'katex-stretchy',
]);
const LINES = new Set([
  'frac-line',
  'overline-line',
  'underline-line',
  'katex-hline',
  'katex-hdashline',
]);
/** Stretchy pieces: [left offset, width fraction, anchored side]. */
const PIECES: Record<string, [number, number, 'left' | 'right']> = {
  'halfarrow-left': [0, 0.502, 'left'],
  'halfarrow-right': [0, 0.502, 'right'],
  'brace-left': [0, 0.251, 'left'],
  'brace-center': [0.25, 0.5, 'left'],
  'brace-right': [0, 0.251, 'right'],
};
/** katex.css paddings by class: [left, right] in the element's em. */
const CLASS_PADDING: Record<string, [number, number]> = {
  'x-arrow-pad': [0.5, 0.5],
  'cd-arrow-pad': [0.27778, 0.55556],
  boxpad: [0.3, 0.3],
  'cancel-pad': [0.2, 0.2],
  anglpad: [0.03889, 0.03889],
};
/** katex.css margins by class: [left, right]. */
const CLASS_MARGIN: Record<string, [number, number]> = {
  'cancel-lap': [-0.2, -0.2],
  angl: [0, 0.03889],
};
/** katex.css borders by class: [top, right, bottom, left] in em, and box-sizing: border-box. */
const CLASS_BORDER: Record<string, [[number, number, number, number], boolean]> = {
  fbox: [[0.04, 0.04, 0.04, 0.04], true],
  fcolorbox: [[0.04, 0.04, 0.04, 0.04], true],
  angl: [[0.049, 0.049, 0, 0], true],
  'katex-sout': [[0, 0, 0.08, 0], false],
};
/** `\newline` only at the top level (`layout`'s line breaking). */
const UNSUPPORTED_CLASSES = new Set(['katex-newline']);

/**
 * The top-level line box (katex.css's `line-height: 1.2` in KaTeX_Main):
 * each line reaches at least this far above and below its baseline.
 * Measured in Chromium, which rounds font metrics to whole pixels, so they
 * depend a little on the size (0.915 and 0.351 em at 1000 px/em); these
 * are at 40 px/em, where the overlay battery checks them (ticket 0624).
 */
const LINE_ASCENT = 0.9;
const LINE_DESCENT = 0.35;
/** The size Chromium's dash pattern is taken at (`dashes`). */
const DASH_PX_PER_EM = 40;
/** The space between a formula and its tag column (`\quad`). */
const TAG_GAP = 1;

/**
 * Chromium's dash pattern for a dashed border of width `t` em along a side
 * `length` em long, as it draws it at 40 px/em: the width snapped to whole
 * pixels (at least 1), dashes 3 and gaps near 2 widths (2 and 1 from 3 px),
 * the gaps stretched so that the side starts and ends with a dash (Blink's
 * `StrokeData`). Chromium's pattern is in pixels, so its dashes are a
 * different number of em at every size; the outline is scale-free and
 * takes them at the size the overlay battery checks (ticket 0624).
 * Returns [start, length] of each dash; one solid dash when there is no
 * room.
 */
export function dashes(length: number, t: number): [number, number][] {
  const px = Math.max(1, Math.floor(t * DASH_PX_PER_EM + 1e-6));
  const dash = ((px >= 3 ? 2 : 3) * px) / DASH_PX_PER_EM;
  const gap = ((px >= 3 ? 1 : 2) * px) / DASH_PX_PER_EM;
  if (length <= 2 * dash) return [[0, length]];
  const fewer = Math.floor((length + gap) / (dash + gap));
  const more = fewer + 1;
  const gapOf = (n: number) => (length - n * dash) / (n - 1);
  const minGap = gapOf(fewer);
  const maxGap = gapOf(more);
  const [n, g] =
    maxGap <= 0 || Math.abs(minGap - gap) < Math.abs(maxGap - gap)
      ? [fewer, minGap]
      : [more, maxGap];
  return Array.from({ length: n }, (_, k): [number, number] => [k * (dash + g), dash]);
}

/** A CSS `margin` shorthand's [left, right] (em strings). */
function marginLR(v: string | undefined): [string | undefined, string | undefined] {
  if (v === undefined) return [undefined, undefined];
  const p = v.trim().split(/\s+/);
  const right = p[1] ?? p[0];
  return [p[3] ?? right, right];
}

const has = (classes: string[], set: Set<string>) => classes.find(c => set.has(c));

function computeFont(parent: Font, classes: string[], parentClasses: string[]): Font {
  let { family, weight, style } = parent;
  for (const [cls, f, w, s] of FONT_RULES) {
    if (!classes.includes(cls)) continue;
    if (f) family = f;
    if (w) weight = w;
    if (s) style = s;
  }
  if (classes.includes('delimsizing')) {
    for (const k of [1, 2, 3, 4]) if (classes.includes(`size${k}`)) family = `Size${k}`;
  }
  if (parentClasses.includes('delim-size1')) family = 'Size1';
  if (parentClasses.includes('delim-size4')) family = 'Size4';
  if (classes.includes('op-symbol')) {
    if (classes.includes('small-op')) family = 'Size1';
    if (classes.includes('large-op')) family = 'Size2';
  }
  return { family, weight, style };
}

function computeAlign(
  parentAlign: number,
  classes: string[],
  parentClasses: string[],
  grandClasses: string[]
): number {
  let a = parentAlign;
  if (grandClasses.includes('mfrac')) a = 0.5;
  if (classes.includes('vlist-t')) {
    if (parentClasses.includes('op-limits') || parentClasses.includes('katex-accent')) a = 0.5;
    if (parentClasses.includes('col-align-c')) a = 0.5;
    if (parentClasses.includes('col-align-l')) a = 0;
    if (parentClasses.includes('col-align-r')) a = 1;
  }
  if (classes.includes('msupsub') || classes.includes('svg-align')) a = 0;
  if (['x-arrow', 'mover', 'munder'].some(c => classes.includes(c))) a = 0.5;
  return a;
}

function sizeScale(classes: string[]): number {
  if (!classes.includes('katex-sizing') && !classes.includes('fontsize-ensurer')) return 1;
  let from = 6;
  let to = 6;
  for (const c of classes) {
    let m = /^reset-size(\d+)$/.exec(c);
    if (m) from = Number(m[1]);
    m = /^size(\d+)$/.exec(c);
    if (m) to = Number(m[1]);
  }
  return SIZES[to - 1] / SIZES[from - 1];
}

interface Ctx {
  scale: number;
  font: Font;
  align: number;
  classes: string[];
  parentClasses: string[];
  hidden?: boolean;
}

/** A laid-out box: `w` its advance in em; `draw` emits its parts, baseline-left at (x, y). */
interface Box {
  w: number;
  draw(x: number, y: number, out: OutlinePart[]): void;
}

const emptyBox = (w = 0): Box => ({ w, draw() {} });

function emit(out: OutlinePart[], polys: number[][], x: number, y: number, s: number) {
  const seg: number[] = [];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) {
    const n = p.length / 2;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n;
      const ax = x + s * p[2 * k];
      const ay = y + s * p[2 * k + 1];
      const bx = x + s * p[2 * j];
      const by = y + s * p[2 * j + 1];
      if (ax === bx && ay === by) continue;
      seg.push(ax, ay, bx, by);
      x0 = Math.min(x0, ax);
      y0 = Math.min(y0, ay);
      x1 = Math.max(x1, ax);
      y1 = Math.max(y1, ay);
    }
  }
  if (seg.length) out.push({ segments: new Float32Array(seg), bbox: [x0, y0, x1, y1] });
}

function rect(out: OutlinePart[], x: number, y: number, w: number, h: number) {
  if (w > 0 && h > 0) emit(out, [[0, 0, w, 0, w, h, 0, h]], x, y, 1);
}

/** A horizontal (`along` x) or vertical (`along` y) rule, dashed or solid. */
function rule(
  out: OutlinePart[],
  x: number,
  y: number,
  w: number,
  h: number,
  dashed: boolean,
  along: 'x' | 'y'
) {
  if (!dashed) return rect(out, x, y, w, h);
  if (along === 'x') for (const [a, l] of dashes(w, h)) rect(out, x + a, y, l, h);
  // A vertical side runs top to bottom; its pattern is symmetric.
  else for (const [a, l] of dashes(h, w)) rect(out, x, y + h - a - l, w, l);
}

/** A stroked SVG `<line>` (butt caps) as a quad, y up. */
function strokeQuad(x1: number, y1: number, x2: number, y2: number, width: number): number[] {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!(len > 0)) return [];
  const nx = (-(y2 - y1) / len) * (width / 2);
  const ny = ((x2 - x1) / len) * (width / 2);
  const q = [x1 - nx, y1 - ny, x2 - nx, y2 - ny, x2 + nx, y2 + ny, x1 + nx, y1 + ny];
  // Counter-clockwise, like the rectangles.
  const area = (q[2] - q[0]) * (q[5] - q[1]) - (q[4] - q[0]) * (q[3] - q[1]);
  return area >= 0 ? q : [q[6], q[7], q[4], q[5], q[2], q[3], q[0], q[1]];
}

function checkStyle(st: Record<string, unknown>, where: string) {
  for (const k of Object.keys(st)) if (!HANDLED_STYLE.has(k)) throw unsupported(`${k} ${where}`);
}

/** Lay out KaTeX's tree (`__renderToHTMLTree`'s result) as an outline. */
export function layout(tree: KatexNode, options: LayoutOptions): Outline | null {
  const { steps } = options;
  /** Each `eqn-num`'s equation number. */
  const numbers = new WeakMap<KatexNode, number>();

  function glyph(font: string, cp: number): Glyph {
    const g = options.glyph(font, cp);
    if (!g) {
      const hex = cp.toString(16).toUpperCase().padStart(4, '0');
      throw new UnsupportedError(
        `KaTeX_${font} has no glyph for '${String.fromCodePoint(cp)}' (U+${hex})`
      );
    }
    return g;
  }

  /** Text in the context's font, as CSS generated content draws it. */
  function textBox(text: string, ctx: Ctx): Box {
    const font = fontName(ctx.font);
    const s = ctx.scale;
    const chars = [...text].map(ch => glyph(font, ch.codePointAt(0)!));
    return {
      w: chars.reduce((a, g) => a + g.advance, 0) * s,
      draw(x, y, out) {
        if (ctx.hidden) return;
        let cx = x;
        for (const g of chars) {
          if (g.polys.length) emit(out, g.polys, cx, y, s);
          cx += g.advance * s;
        }
      },
    };
  }

  function symbolBox(node: KatexNode, ctx: Ctx): Box {
    const classes = node.classes ?? [];
    const font = fontName(computeFont(ctx.font, classes, ctx.classes));
    const s = ctx.scale * sizeScale(classes);
    const st = node.style ?? {};
    checkStyle(st, `on '${node.text}'`);
    const ml = em(st.marginLeft) * s;
    // SymbolNode.toMarkup writes `margin-right: italic` before its style.
    const mr = (st.marginRight !== undefined ? em(st.marginRight) : Math.max(0, node.italic!)) * s;
    const dy = -em(st.top) * s;
    const hidden = ctx.hidden || st.color === 'transparent';
    const chars = [...node.text!].map(ch => glyph(font, ch.codePointAt(0)!));
    const adv = chars.reduce((a, g) => a + g.advance, 0) * s;
    return {
      w: ml + adv + mr,
      draw(x, y, out) {
        let cx = x + ml;
        for (const g of chars) {
          if (g.polys.length && !hidden) emit(out, g.polys, cx, y + dy, s);
          cx += g.advance * s;
        }
      },
    };
  }

  /** An `<svg>` in a box `W` × `H` em, bottom on the baseline: its polygons. */
  function svgPolys(node: KatexNode, W: number, H: number, scale: number): number[][] {
    const a = node.attributes!;
    let vw = W;
    const vh = H;
    const sw = /width:\s*([-\d.]+em)/.exec(a.style ?? '');
    if (sw) vw = em(sw[1]);
    const kids = node.children!;
    if (a.viewBox === undefined && kids.length && kids.every(c => c.attributes?.x1 !== undefined)) {
      // `\cancel`'s lines: user units are the viewport's, percentages of it.
      const len = (v: string, of: number) => (v.endsWith('%') ? (of * parseFloat(v)) / 100 : em(v));
      const polys: number[][] = [];
      for (const c of kids) {
        const l = c.attributes!;
        const q = strokeQuad(
          len(l.x1, vw),
          vh - len(l.y1, vh),
          len(l.x2, vw),
          vh - len(l.y2, vh),
          em(l['stroke-width'] ?? '1') * scale
        );
        const clipped = clipPolygon(q, 0, 0, Math.min(vw, W), vh);
        if (clipped.length >= 6) polys.push(clipped);
      }
      return polys;
    }
    const [, , bw, bh] = (a.viewBox ?? '').split(/\s+/).map(Number);
    if (!(bw > 0 && bh > 0)) throw unsupported('an svg without a viewBox');
    const [align, mode = 'meet'] = (a.preserveAspectRatio ?? 'xMidYMid meet').split(/\s+/);
    let sx: number;
    let sy: number;
    let tx = 0;
    let ty = 0;
    if (align === 'none') {
      sx = vw / bw;
      sy = vh / bh;
    } else {
      sx = sy = mode === 'slice' ? Math.max(vw / bw, vh / bh) : Math.min(vw / bw, vh / bh);
      const ax = align.slice(0, 4);
      const ay = align.slice(4);
      tx = (ax === 'xMin' ? 0 : ax === 'xMid' ? 0.5 : 1) * (vw - bw * sx);
      ty = (ay === 'YMin' ? 0 : ay === 'YMid' ? 0.5 : 1) * (vh - bh * sy);
    }
    const polys: number[][] = [];
    for (const c of kids) {
      if (c.pathName === undefined || !c.toMarkup) throw unsupported('an svg element but a path');
      const d = /\sd="([^"]*)"/.exec(c.toMarkup())?.[1] ?? '';
      for (const p of pathToPolygons(d, steps)) {
        // viewBox units, y down → em in the box, y up from its bottom.
        const q: number[] = [];
        for (let k = 0; k < p.length; k += 2) q.push(tx + p[k] * sx, vh - (ty + p[k + 1] * sy));
        const clipped = clipPolygon(q, 0, 0, Math.min(vw, W), vh);
        if (clipped.length >= 6) polys.push(clipped);
      }
    }
    return polys;
  }

  /** Lay out `node` in a containing block `cw` em wide (undefined while measuring). */
  function box(node: KatexNode, ctx: Ctx, cw: number | undefined): Box {
    if (isSymbol(node)) return symbolBox(node, ctx);
    if (isSvg(node)) throw unsupported('an svg outside a box');
    if (node.src !== undefined) throw unsupported('images');
    const classes = node.classes ?? [];
    const bad = has(classes, UNSUPPORTED_CLASSES);
    if (bad) throw unsupported(`this construct (${bad})`);
    const st = node.style ?? {};
    checkStyle(st, `(${classes.join(' ')})`);
    if (['katex-strut', 'pstrut', 'vlist-s'].some(c => classes.includes(c))) return emptyBox();
    const scale = ctx.scale * sizeScale(classes);
    if (classes.includes('nulldelimiter')) return emptyBox(0.12 * scale);
    const inner: Ctx = {
      scale,
      font: computeFont(ctx.font, classes, ctx.classes),
      align: computeAlign(ctx.align, classes, ctx.classes, ctx.parentClasses),
      classes,
      parentClasses: ctx.classes,
      hidden: ctx.hidden || st.color === 'transparent',
    };
    const e = (v: string | undefined) => em(v) * scale;
    const [marginL, marginR] = marginLR(st.margin);
    const cm = CLASS_MARGIN[classes.find(c => c in CLASS_MARGIN) ?? ''] ?? [0, 0];
    let ml = e(st.marginLeft ?? marginL) + cm[0] * scale;
    let mr = e(st.marginRight ?? marginR) + cm[1] * scale;
    if (classes.includes('katex-root') && ctx.classes.includes('sqrt')) {
      ml = 0.2777777778 * scale;
      mr = -0.5555555556 * scale;
    }
    const pad = CLASS_PADDING[classes.find(c => c in CLASS_PADDING) ?? ''];
    const pl = e(st.paddingLeft) + (pad ? pad[0] * scale : 0);
    const pr = pad ? pad[1] * scale : 0;
    const dx = e(st.left);
    const dy = -e(st.top) + e(st.bottom) + e(st.verticalAlign);
    const height = e(st.height);
    const piece = Object.keys(PIECES).find(c => classes.includes(c));
    const full = has(classes, FULL_WIDTH) !== undefined;
    const kids = node.children ?? [];

    let content: Box;
    if (classes.includes('vlist-t')) {
      content = vlistBox(node, inner);
    } else if (classes.includes('eqn-num')) {
      // A numbered environment's tag: katex.css's `::before` counter.
      content = textBox(`(${numbers.get(node) ?? 0})`, inner);
    } else if (kids.length && kids.every(isSvg)) {
      // An SVG container: hide-tail, a stretchy piece, an overlay, a
      // delimiter's inner part, an accent. The svg is `position: absolute;
      // width: 100%; height: inherit`: its width is the container's when
      // the container is positioned or sized (hide-tail, the pieces, an
      // explicit width), otherwise the vlist row's (`cw`), and the
      // container itself then takes no width. Bottom on the baseline.
      const W = piece
        ? (cw ?? 0) * PIECES[piece][1]
        : st.width !== undefined
          ? e(st.width)
          : full
            ? Math.max(cw ?? 0, e(st.minWidth))
            : e(st.minWidth);
      const viewport = piece || full || st.width !== undefined ? W : Math.max(W, cw ?? 0);
      content = {
        w: W,
        draw(x, y, out) {
          for (const s of kids) emit(out, svgPolys(s, viewport, height, scale), x, y, 1);
        },
      };
    } else if (kids.some(k => !isSymbol(k) && (k.classes ?? []).some(c => c in PIECES))) {
      // katex-stretchy: absolutely positioned pieces over the full width.
      const W = cw ?? 0;
      const ps = kids.map(k => ({
        b: box(k, inner, W),
        p: PIECES[(k.classes ?? []).find(c => c in PIECES) ?? ''],
      }));
      content = {
        w: W,
        draw(x, y, out) {
          for (const { b, p } of ps) {
            if (p) b.draw(p[2] === 'left' ? x + p[0] * W : x + W - b.w, y, out);
          }
        },
      };
    } else {
      const bs = kids.map(k => box(k, inner, undefined));
      content = {
        w: bs.reduce((a, b) => a + b.w, 0),
        draw(x, y, out) {
          let cx = x;
          for (const b of bs) {
            b.draw(cx, y, out);
            cx += b.w;
          }
        },
      };
    }

    let width: number;
    if (st.width !== undefined) width = e(st.width);
    else if (full) width = cw ?? 0;
    else width = pl + content.w + pr;
    if (st.minWidth !== undefined) width = Math.max(width, e(st.minWidth));
    if (
      classes.includes('accent-body') &&
      !classes.includes('katex-accent') &&
      !classes.includes('accent-full')
    ) {
      width = 0;
    }
    const lap = ['llap', 'rlap', 'clap'].find(c => classes.includes(c));
    if (lap || classes.includes('katex-thinbox')) width = 0;

    const line = has(classes, LINES) !== undefined;
    const bb = e(st.borderBottomWidth);
    const br = e(st.borderRightWidth);
    const bt = e(st.borderTopWidth);
    const isRule = classes.includes('katex-rule');
    const isSep = classes.includes('vertical-separator');
    if (isRule || isSep) width = br;
    const dashedLine = classes.includes('katex-hdashline');
    const dashedSep = st.borderRightStyle === 'dashed';

    // A bordered box (`\fbox`, `\angl`, `\sout`): its bottom on the
    // baseline, the borders inside its height when border-box.
    const cb = CLASS_BORDER[classes.find(c => c in CLASS_BORDER) ?? ''];
    let frame: { t: number; r: number; b: number; l: number; h: number } | undefined;
    if (cb) {
      const all = st.borderWidth !== undefined ? e(st.borderWidth) : undefined;
      const [t, r, b, l] = cb[0].map(v => all ?? v * scale);
      const f = {
        t: st.borderTopWidth !== undefined ? bt : t,
        r: st.borderRightWidth !== undefined ? br : r,
        b: st.borderBottomWidth !== undefined ? bb : b,
        l,
        h: height,
      };
      if (!cb[1]) f.h += f.t + f.b;
      frame = f;
    }
    // `\pmb`: `text-shadow: x y blur`, the content drawn again offset.
    const shadow = st.textShadow
      ?.trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(v => e(v));

    return {
      w: ml + width + mr,
      draw(x, y, out) {
        if (inner.hidden) out = [];
        const bx = x + ml + dx;
        const by = y + dy;
        if (line) return rule(out, bx, by, width, bb, dashedLine, 'x');
        if (isRule) return rect(out, bx, by, br, bt);
        if (isSep) return rule(out, bx, by, br, height, dashedSep, 'y');
        if (frame) {
          const { t, r, b, l, h } = frame;
          rect(out, bx, by + h - t, width, t);
          rect(out, bx, by, width, b);
          rect(out, bx, by + b, l, h - t - b);
          rect(out, bx + width - r, by + b, r, h - t - b);
        }
        if (shadow) content.draw(bx + pl + shadow[0], by - shadow[1], out);
        if (classes.includes('reflectbox')) {
          const tmp: OutlinePart[] = [];
          content.draw(bx + pl, by, tmp);
          const c2 = 2 * bx + width;
          for (const p of tmp) {
            const sg = p.segments;
            for (let k = 0; k < sg.length; k += 2) sg[k] = c2 - sg[k];
            p.bbox = [c2 - p.bbox[2], p.bbox[1], c2 - p.bbox[0], p.bbox[3]];
            out.push(p);
          }
          return;
        }
        if (lap === 'llap') return content.draw(bx - content.w, by, out);
        if (lap === 'clap') return content.draw(bx - content.w / 2, by, out);
        content.draw(bx + pl, by, out);
      },
    };
  }

  /** `vlist-t`: rows of [pstrut, elem] at explicit baselines. */
  function vlistBox(node: KatexNode, ctx: Ctx): Box {
    const s = ctx.scale;
    const rows: {
      ctx: Ctx;
      elems: KatexNode[];
      ml: number;
      mr: number;
      base: number;
      w: number;
    }[] = [];
    for (const r of node.children ?? []) {
      const rClasses = r.classes ?? [];
      const rCtx: Ctx = {
        ...ctx,
        classes: rClasses,
        parentClasses: ctx.classes,
        align: computeAlign(ctx.align, rClasses, ctx.classes, ctx.parentClasses),
      };
      for (const cell of r.children ?? []) {
        if (!(cell.classes ?? []).includes('vlist')) continue;
        const cCtx: Ctx = { ...rCtx, classes: cell.classes!, parentClasses: rCtx.classes };
        for (const row of cell.children ?? []) {
          const kids = row.children ?? [];
          if (!kids.length) continue;
          const rc = row.classes ?? [];
          const st = row.style ?? {};
          checkStyle(st, 'on a vlist row');
          const pstrut = kids.find(k => (k.classes ?? []).includes('pstrut'));
          const P = em(pstrut?.style?.height) * s;
          const ctxRow: Ctx = {
            ...cCtx,
            classes: rc,
            parentClasses: cCtx.classes,
            align: computeAlign(cCtx.align, rc, cCtx.classes, cCtx.parentClasses),
            font: computeFont(cCtx.font, rc, cCtx.classes),
          };
          const elems = kids.filter(k => k !== pstrut);
          rows.push({
            ctx: ctxRow,
            elems,
            ml: em(st.marginLeft) * s,
            mr: em(st.marginRight) * s,
            base: -(em(st.top) * s + P),
            w: elems.reduce((a, k) => a + box(k, ctxRow, undefined).w, 0),
          });
        }
      }
    }
    const W = Math.max(0, ...rows.map(r => r.ml + r.w + r.mr));
    return {
      w: W,
      draw(x, y, out) {
        for (const r of rows) {
          const avail = W - r.ml - r.mr;
          const bs = r.elems.map(k => box(k, r.ctx, avail));
          const cw = bs.reduce((a, b) => a + b.w, 0);
          let cx = x + r.ml + r.ctx.align * (avail - cw);
          for (const b of bs) {
            b.draw(cx, y + r.base, out);
            cx += b.w;
          }
        }
      },
    };
  }

  // .katex-display? > .katex > .katex-html > (.katex-base | .katex-newline)* .katex-tag?
  const display = (tree.classes ?? []).includes('katex-display');
  let html: KatexNode | undefined = tree;
  while (html && !(html.classes ?? []).includes('katex-html')) html = html.children?.[0];
  if (!html) throw new Error('versiera/tex: no katex-html in KaTeX’s tree');
  const root: Ctx = {
    scale: 1,
    font: { family: 'Main', weight: 'normal', style: 'normal' },
    // `.katex-display > .katex { text-align: center }`, which a vlist
    // row that sets no alignment of its own inherits (ticket 0730).
    align: display ? 0.5 : 0,
    classes: ['katex-html'],
    parentClasses: ['katex'],
  };
  // Numbered environments count their rows from (1) in each formula
  // (in a page, KaTeX's counter runs on across the page).
  let n = 0;
  const visit = (k: KatexNode): void => {
    if ((k.classes ?? []).includes('eqn-num')) numbers.set(k, ++n);
    for (const c of k.children ?? []) visit(c);
  };
  visit(html);

  /** A line: its boxes, width, and extent above and below its baseline. */
  interface Line {
    boxes: Box[];
    w: number;
    ascent: number;
    descent: number;
  }
  const newLine = (): Line => ({ boxes: [], w: 0, ascent: 0, descent: 0 });
  const lines: Line[] = [newLine()];
  let tag: Box | undefined;
  for (const base of html.children ?? []) {
    const bc = base.classes ?? [];
    if (bc.includes('katex-newline')) {
      lines.push(newLine());
      continue;
    }
    const isTag = bc.includes('katex-tag');
    if (!isTag && !bc.includes('katex-base')) {
      throw unsupported(`the top-level ${bc.join(' ')}`);
    }
    const line = lines[lines.length - 1];
    const strut = (base.children ?? []).find(k => (k.classes ?? []).includes('katex-strut'));
    if (strut) {
      const H = em(strut.style?.height);
      const D = -em(strut.style?.verticalAlign);
      line.ascent = Math.max(line.ascent, H - D);
      line.descent = Math.max(line.descent, D);
    }
    const b = box(base, root, undefined);
    if (isTag) tag = b;
    else {
      line.boxes.push(b);
      line.w += b.w;
    }
  }
  if (options.ready && !options.ready()) return null;
  // Lines stack as CSS line boxes, the first baseline at the origin;
  // display math centers them, inline math starts them on the left.
  const body = Math.max(...lines.map(l => l.w));
  const parts: OutlinePart[] = [];
  let y = 0;
  lines.forEach((line, i) => {
    if (i > 0) {
      y -= Math.max(LINE_DESCENT, lines[i - 1].descent) + Math.max(LINE_ASCENT, line.ascent);
    }
    let x = display ? (body - line.w) / 2 : 0;
    for (const b of line.boxes) {
      b.draw(x, y, parts);
      x += b.w;
    }
  });
  const last = lines[lines.length - 1];
  // The tag column: a quad after the widest line, on the last line's
  // baseline (KaTeX puts it at the right edge of the page).
  if (tag) tag.draw(body + TAG_GAP, y, parts);
  return {
    parts,
    width: tag ? body + TAG_GAP + tag.w : body,
    ascent: lines[0].ascent,
    descent: last.descent - y,
  };
}
