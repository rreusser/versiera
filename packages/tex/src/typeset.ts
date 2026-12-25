/**
 * The KaTeX half of `@versiera/tex` (D35 amendment A1, ticket 0622): TeX →
 * KaTeX's HTML tree → outlines.
 *
 * This module is only ever reached through the dynamic `import()` in
 * `main.ts`, so a bundler puts it and KaTeX in a chunk of their own that
 * loads the first time a formula is typeset. The glyph outlines are one
 * more module per font (`glyphs/`), each `import()`ed the first time a
 * formula uses that font.
 *
 * Errors are thrown here and become `{ error }` values in `main.ts`:
 * KaTeX's `ParseError` unchanged, and a command the canvas cannot draw
 * named (found in `katex.__parse`'s tree).
 */
import katex from 'katex';
import { FONTS, KATEX_VERSION } from './glyphs/fonts.js';
import { layout, type Glyph, type KatexNode } from './layout.js';
import { pathToPolygons, type GlyphTable, type Outline, type OutlineWarning } from './outline.js';

/** A parse node of `katex.__parse` (KaTeX internals): the fields read here. */
interface ParseNode {
  type: string;
  text?: unknown;
  [key: string]: unknown;
}

interface KatexInternals {
  __renderToHTMLTree(src: string, options: katex.KatexOptions): KatexNode;
  __parse(src: string, options: katex.KatexOptions): ParseNode[];
}

const internals = katex as unknown as KatexInternals;

/**
 * The walker reads KaTeX internals and its glyph tables come from one
 * KaTeX's fonts, so any other katex is refused rather than drawn wrong
 * (ticket 0624). `npm run glyphs` and the upgrade checks move the pin.
 */
export function checkVersion(version: string = katex.version): void {
  if (version !== KATEX_VERSION) {
    throw new Error(
      `versiera/tex was made for KaTeX ${KATEX_VERSION} but KaTeX ${version} is installed: ` +
        'regenerate its glyph tables (`npm run glyphs`) and run the KaTeX upgrade checks'
    );
  }
}

const settings = (displayMode: boolean): katex.KatexOptions => ({
  displayMode,
  throwOnError: true,
  // No console warnings for, e.g., unicode text in math mode.
  strict: 'ignore',
});

/** A font module that did not load (offline, say): the result is not cached. */
export class LoadError extends Error {}

const tables = new Map<string, GlyphTable>();
const loading = new Map<string, Promise<void>>();

function loadFont(font: string): Promise<void> {
  let p = loading.get(font);
  if (!p) {
    p = FONTS[font]().then(
      m => void tables.set(font, m.default),
      e => {
        loading.delete(font);
        throw new LoadError(`versiera/tex could not load the font ${font}: ${String(e)}`);
      }
    );
    loading.set(font, p);
  }
  return p;
}

/** Flattened glyphs, by `steps:font:codePoint`; null for a glyph the font lacks. */
const glyphs = new Map<string, Glyph | null>();

function glyphOf(table: GlyphTable, font: string, cp: number, steps: number): Glyph | undefined {
  const key = `${steps}:${font}:${cp}`;
  let g = glyphs.get(key);
  if (g === undefined) {
    const e = table[cp];
    g = e
      ? { advance: e[0] / 1000, polys: pathToPolygons(e[1], steps).map(p => p.map(v => v / 1000)) }
      : null;
    glyphs.set(key, g);
  }
  return g ?? undefined;
}

/** A glyph of a font still loading: the first pass only collects the fonts. */
const PENDING: Glyph = { advance: 0, polys: [] };

/**
 * Commands KaTeX accepts but the canvas cannot draw: KaTeX's fonts have no
 * glyph for them (KaTeX itself falls back to a system font).
 */
const NO_GLYPH = new Set(['\\imageof', '\\origof']);

/** The command a parse node stands for, if the walker cannot draw it. */
function rejected(node: ParseNode): string | undefined {
  return typeof node.text === 'string' && NO_GLYPH.has(node.text) ? node.text : undefined;
}

/** A color KaTeX honors that the outline does not need to warn about. */
const drawn = (color: unknown) => typeof color !== 'string' || color === 'transparent';

/**
 * Which of `\color` and `\textcolor` set `color`: KaTeX parses both to a
 * `color` node that does not say, so the source does.
 */
function colorCommand(src: string, color: string): string {
  const arg = color.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`\\\\(textcolor|color)\\s*\\{\\s*${arg}\\s*\\}`).exec(src);
  return m ? `\\${m[1]}` : '\\color';
}

/** The colors `node` sets that the outline does not draw (ticket 0731). */
function colorWarnings(node: ParseNode, src: string): OutlineWarning[] {
  if (node.type === 'color' && !drawn(node.color)) {
    const command = colorCommand(src, node.color as string);
    return [
      {
        command,
        message:
          `\`${command}{${String(node.color)}}\` is drawn in the label's color: ` +
          'a TeX label has one color (set it with `color`)',
      },
    ];
  }
  if (node.type !== 'enclose') return [];
  const bg = node.backgroundColor;
  const border = node.borderColor;
  if (node.label === '\\fcolorbox' && !(drawn(bg) && drawn(border))) {
    const frame = drawn(border) ? '' : "its frame is drawn in the label's color";
    const back = drawn(bg) ? '' : 'its background is not drawn';
    return [
      {
        command: '\\fcolorbox',
        message:
          `\`\\fcolorbox{${String(border)}}{${String(bg)}}\`: ` +
          [frame, back].filter(Boolean).join(' and ') +
          ': a TeX label has one color',
      },
    ];
  }
  if (node.label === '\\colorbox' && !drawn(bg)) {
    return [
      {
        command: '\\colorbox',
        message:
          `\`\\colorbox{${String(bg)}}\`'s background is not drawn: ` +
          'a TeX label has one color, so a filled background would hide its content',
      },
    ];
  }
  return [];
}

/**
 * Throws naming the first construct in `src` that the walker does not
 * draw; returns the colors it draws in the label's color or drops, each
 * once, in source order (ticket 0731).
 */
function check(src: string, display: boolean): OutlineWarning[] {
  const seen = new Set<object>();
  const warnings = new Map<string, OutlineWarning>();
  const visit = (v: unknown): void => {
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) return v.forEach(visit);
    const node = v as ParseNode;
    if (typeof node.type === 'string') {
      const name = rejected(node);
      if (name) {
        throw new Error(
          `\`${name}\` is not supported by the canvas typesetter (KaTeX's fonts have no glyph for it)`
        );
      }
      for (const w of colorWarnings(node, src)) {
        if (!warnings.has(w.message)) warnings.set(w.message, w);
      }
    }
    for (const [k, c] of Object.entries(node)) if (k !== 'loc') visit(c);
  };
  visit(internals.__parse(src, settings(display)));
  return [...warnings.values()];
}

/**
 * Typeset `src` to an outline. Throws KaTeX's `ParseError`, an
 * unsupported-construct error, or `LoadError`.
 */
export async function texToOutline(src: string, display: boolean, steps: number): Promise<Outline> {
  checkVersion();
  const warnings = check(src, display);
  const tree = internals.__renderToHTMLTree(src, settings(display));
  for (;;) {
    const missing = new Set<string>();
    const outline = layout(tree, {
      steps,
      glyph(font, cp) {
        const table = tables.get(font);
        if (table) return glyphOf(table, font, cp, steps);
        if (!(font in FONTS)) return undefined;
        missing.add(font);
        return PENDING;
      },
      ready: () => missing.size === 0,
    });
    if (outline) return warnings.length ? { ...outline, warnings } : outline;
    await Promise.all([...missing].map(loadFont));
  }
}

/** Viewbox units (1000 per em), one decimal. */
const unit = (v: number) => String(Math.round(v * 10000) / 10);

/**
 * An outline as a standalone `<svg>`: 1000 viewBox units per em, y down,
 * one `<path>` per part, sized in em with its baseline on the text's.
 */
export function outlineToSvg(o: Outline): string {
  const paths = o.parts.map(p => {
    const s = p.segments;
    let d = '';
    for (let k = 0; k < s.length; k += 4) {
      if (k === 0 || s[k] !== s[k - 2] || s[k + 1] !== s[k - 1]) {
        d += `M${unit(s[k])} ${unit(-s[k + 1])}`;
      }
      d += `L${unit(s[k + 2])} ${unit(-s[k + 3])}`;
    }
    return `<path d="${d}"/>`;
  });
  const h = o.ascent + o.descent;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}em" height="${h}em" ` +
    `viewBox="0 ${unit(-o.ascent)} ${unit(o.width)} ${unit(h)}" ` +
    `style="vertical-align: ${-o.descent}em">${paths.join('')}</svg>`
  );
}

/** Typeset `src` to a standalone `<svg>` (`outlineToSvg`). */
export async function texToSvg(src: string, display: boolean, steps: number): Promise<string> {
  return outlineToSvg(await texToOutline(src, display, steps));
}

/** The fonts loaded so far (for tests: a formula loads only the fonts it uses). */
export const loadedFonts = (): string[] => [...tables.keys()];
