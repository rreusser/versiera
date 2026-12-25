/**
 * Markdown for the docs site (ticket 0311): `marked` with `$…$` and
 * `$$…$$` math.
 *
 * Math renders in two steps so KaTeX loads only on pages that use it.
 * The markdown pass turns each formula into an empty placeholder
 * carrying its TeX (`<span class="math" data-tex="…">`); `typeset(el)`
 * then imports KaTeX and its stylesheet, once, and only when `el` has a
 * placeholder. Until then a placeholder shows its TeX source.
 *
 * Inline math follows pandoc's rule, so prices and shell variables are
 * left alone: the opening `$` is not followed by a space, the closing
 * one is not preceded by a space or followed by a digit. `\$` is a
 * literal dollar. Code spans and code blocks are never math. A formula
 * may cross a single line break, as prose hard-wrapped at 80 columns
 * breaks one (ticket 1913), but never a blank line: math stays inside
 * its paragraph. The break reads as a space in the TeX.
 */
import { Marked, type Token, type Tokens, type TokenizerAndRendererExtension } from 'marked';
import { codeBlockHtml, enableCodeCopy } from './code-block.js';
import { docIcon } from '@versiera/editor';
import { columnKind, isSamples } from './tables.js';
import { href as siteHref } from './pages/routes.js';

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function placeholder(tex: string, display: boolean): string {
  const tag = display ? 'div' : 'span';
  const cls = display ? 'math math-display' : 'math math-inline';
  return `<${tag} class="${cls}" data-tex="${escapeHtml(tex)}">${escapeHtml(tex)}</${tag}>`;
}

// A character of a formula: an escape, anything but `\` and `$`, or a
// line break that does not start a blank line.
const INLINE = /^\$(?!\s)((?:\\.|[^\\$\n]|\n(?![^\S\n]*\n))+?)(?<!\s)\$(?!\d)/;
/** A soft line break inside a formula, with the indentation around it. */
const SOFT_BREAK = /[^\S\n]*\n[^\S\n]*/g;
const BLOCK = /^\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/;

const inlineMath: TokenizerAndRendererExtension = {
  name: 'inlineMath',
  level: 'inline',
  start(src) {
    const i = src.search(/(?<!\\)\$/);
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    // `$$…$$` inside a paragraph is display math too.
    const display = /^\$\$([^$]+?)\$\$/.exec(src);
    if (display) {
      return { type: 'inlineMath', raw: display[0], text: display[1].trim(), display: true };
    }
    const m = INLINE.exec(src);
    if (m) {
      return { type: 'inlineMath', raw: m[0], text: m[1].replace(SOFT_BREAK, ' '), display: false };
    }
    return undefined;
  },
  renderer(token) {
    return placeholder(token.text as string, token.display as boolean);
  },
};

const blockMath: TokenizerAndRendererExtension = {
  name: 'blockMath',
  level: 'block',
  start(src) {
    const i = src.search(/^\$\$/m);
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    const m = BLOCK.exec(src);
    if (m) return { type: 'blockMath', raw: m[0], text: m[1].trim() };
    return undefined;
  },
  renderer(token) {
    return placeholder(token.text as string, true) + '\n';
  },
};

/**
 * `:icon-style:`: an editor button's icon in the site's own prose, from
 * the SVG the editor draws (`DOC_ICONS`). An unknown name stays as text,
 * which the guide lint reports. Notes do not read it: a note is part of a
 * definition, which other pages draw without this site's icons.
 */
const editorIcon: TokenizerAndRendererExtension = {
  name: 'editorIcon',
  level: 'inline',
  start(src) {
    const i = src.indexOf(':icon-');
    return i < 0 ? undefined : i;
  },
  tokenizer(src) {
    const m = /^:icon-([a-z-]+):/.exec(src);
    if (m && docIcon(m[1]) !== null) return { type: 'editorIcon', raw: m[0], text: m[1] };
    return undefined;
  },
  renderer(token) {
    return docIcon(token.text as string) ?? '';
  },
};

/**
 * The callouts (ticket 2113): a block quote that opens with one of these
 * bold labels renders as a callout of that kind. Any other quote stays a
 * quote.
 */
export const CALLOUTS: Record<string, { kind: string; icon: string }> = {
  Note: {
    kind: 'note',
    icon: '<circle cx="8" cy="8" r="6.25"/><path d="M8 7.2v4M8 4.6v.4"/>',
  },
  Tip: {
    kind: 'tip',
    icon: '<path d="M5.6 10.4a4 4 0 1 1 4.8 0c-.5.4-.8.9-.8 1.5v.3H6.4v-.3c0-.6-.3-1.1-.8-1.5zM6.6 14.2h2.8"/>',
  },
  Limit: {
    kind: 'limit',
    icon: '<path d="M8 2.2 14.3 13.4H1.7z"/><path d="M8 6.6v3.2M8 11.6v.3"/>',
  },
  'Try it': {
    kind: 'try',
    icon: '<path d="M5.2 2.6v9.2l2.4-2.3 1.7 3.9 1.7-.7-1.7-3.9 3.3-.1z"/>',
  },
};

/** The callout a block quote opens with, and its tokens without the label; or null. */
function calloutOf(tokens: Token[]): { label: string; tokens: Token[] } | null {
  const first = tokens[0];
  if (first?.type !== 'paragraph') return null;
  const inline = (first as Tokens.Paragraph).tokens;
  const strong = inline[0];
  if (strong?.type !== 'strong') return null;
  const label = (strong as Tokens.Strong).text.replace(/[:.]$/, '').trim();
  if (!(label in CALLOUTS)) return null;
  const rest = inline.slice(1);
  // The separator after the label: `**Note**: …`, `**Note.** …`, a line break.
  const head = rest[0];
  if (head?.type === 'text') {
    const text = (head as Tokens.Text).text.replace(/^[:.]?\s*/, '');
    if (text === '') rest.shift();
    else rest[0] = { ...(head as Tokens.Text), text, raw: text, tokens: undefined } as Tokens.Text;
  } else if (head?.type === 'br') rest.shift();
  const body =
    rest.length > 0 ? [{ ...first, tokens: rest } as Token, ...tokens.slice(1)] : tokens.slice(1);
  return { label, tokens: body };
}

const plainText = (cell: Tokens.TableCell): string => cell.text.replace(/`/g, '');

/**
 * Join a line to the one before it when a code span is still open there
 * and the line would otherwise start a block: prose hard-wrapped at 80
 * columns can break `a * sin(k` / `* x)` so that the second line reads
 * as a list item and the code span is cut in two. Inside a code span a
 * line break is a space, so joining changes nothing else. Fenced blocks
 * are left alone.
 */
export function joinOpenCodeSpans(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let fence: string | null = null;
  let open = 0; // the length of the backtick run that opened a code span, or 0
  for (const line of lines) {
    const fenceMark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence !== null) {
      if (fenceMark && fenceMark[0] === fence[0] && fenceMark.length >= fence.length) fence = null;
      out.push(line);
      continue;
    }
    if (fenceMark && open === 0) {
      fence = fenceMark;
      out.push(line);
      continue;
    }
    if (line.trim() === '') open = 0; // a blank line ends the paragraph, and any span
    const startsBlock = /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:\s|$)|^ {0,3}(?:#{1,6}\s|>)/.test(line);
    if (open > 0 && startsBlock && out.length > 0) out[out.length - 1] += ' ' + line.trimStart();
    else out.push(line);
    for (const m of line.matchAll(/\\`|`+/g)) {
      if (m[0] === '\\`') continue;
      if (open === 0) open = m[0].length;
      else if (m[0].length === open) open = 0;
    }
  }
  return out.join('\n');
}

/**
 * A link to one of the site's pages, written as a path (`/examples/x`)
 * or an old hash route (`/examples/x`), with the site's base path in
 * front (ticket 2513). Any other URL is left as written.
 */
export function siteLink(url: string): string {
  return /^(\/(?!\/)|#\/)/.test(url) ? siteHref(url) : url;
}

function walkLinks(token: Token): void {
  if (token.type === 'link') token.href = siteLink(token.href);
}

const md = new Marked({
  walkTokens: walkLinks,
  hooks: { preprocess: joinOpenCodeSpans },
  extensions: [blockMath, inlineMath, editorIcon],
  renderer: {
    // A name (no space) never breaks across lines, not even at a hyphen.
    codespan({ text }: Tokens.Codespan) {
      return /\s/.test(text) || text.length > 30
        ? false
        : `<code class="nobreak">${escapeHtml(text)}</code>`;
    },
    code({ text, lang }: Tokens.Code) {
      return codeBlockHtml(text, lang);
    },
    blockquote({ tokens }: Tokens.Blockquote) {
      const callout = calloutOf(tokens);
      if (!callout) return false;
      const { kind, icon } = CALLOUTS[callout.label];
      return (
        `<aside class="callout callout-${kind}">` +
        `<p class="callout-label"><svg viewBox="0 0 16 16" aria-hidden="true">${icon}</svg>` +
        `${escapeHtml(callout.label)}</p>${this.parser.parse(callout.tokens)}</aside>\n`
      );
    },
    table(token: Tokens.Table) {
      const kinds = token.header.map((_, i) =>
        columnKind(
          token.rows.map(row => {
            const text = row[i]?.text ?? '';
            return {
              text: text.replace(/`/g, ''),
              code: /^`[^`]*`$/.test(text.trim()),
              samples: isSamples(text),
            };
          })
        )
      );
      const labels = token.header.map(c => escapeHtml(plainText(c)));
      const align = (a: Tokens.TableCell['align']) =>
        a && a !== 'left' ? ` style="text-align:${a}"` : '';
      const head = token.header
        .map((c, i) => `<th class="col-${kinds[i]}">${this.parser.parseInline(c.tokens)}</th>`)
        .join('');
      const rows = token.rows
        .map(
          row =>
            '<tr>' +
            row
              .map(
                (c, i) =>
                  `<td class="col-${kinds[i] ?? 'text'}" data-label="${labels[i] ?? ''}"${align(c.align)}>` +
                  `${this.parser.parseInline(c.tokens)}</td>`
              )
              .join('') +
            '</tr>'
        )
        .join('\n');
      return (
        `<div class="table-scroll"><table class="data-table">` +
        `<thead><tr>${head}</tr></thead><tbody>\n${rows}\n</tbody></table></div>\n`
      );
    },
  },
});

/**
 * Whether a link or image URL may stay live in a note (ticket 0381):
 * relative URLs, fragments, and `http`, `https` and `mailto`. Anything
 * else with a scheme (`javascript:`, `data:`, `vbscript:`, …) is not.
 * Entities are decoded and whitespace and control characters dropped
 * first, as a browser would before reading the scheme, so
 * `JaVaScRiPt:`, ` javascript:` and `&#106;avascript:` are all caught.
 */
export function isSafeUrl(href: string): boolean {
  // An out-of-range code point is U+FFFD, as a browser decodes it, rather
  // than a throw that would blank the note.
  const char = (n: number) => (n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd');
  const decoded = href
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => char(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => char(Number(d)))
    .replace(/&colon;/gi, ':')
    .replace(/&(tab|newline);/gi, '');
  // eslint-disable-next-line no-control-regex
  const url = decoded.replace(/[\u0000-\u0020\u007f-\u009f]/g, '').toLowerCase();
  const head = /^[^/?#]*/.exec(url)?.[0] ?? '';
  if (head.includes('&')) return false; // an entity we did not decode
  const colon = head.indexOf(':');
  if (colon < 0) return true; // relative
  return ['http', 'https', 'mailto'].includes(head.slice(0, colon));
}

/**
 * The markdown of a note (ticket 0381). A note is user data, unlike the
 * site's own prose: raw HTML shows as text, and a link or image whose
 * URL is not `isSafeUrl` shows its text only.
 */
const noteMd = new Marked({
  walkTokens: walkLinks,
  hooks: { preprocess: joinOpenCodeSpans },
  extensions: [blockMath, inlineMath],
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link(token: Tokens.Link) {
      if (isSafeUrl(token.href)) return false;
      return this.parser.parseInline(token.tokens);
    },
    image(token: Tokens.Image) {
      if (isSafeUrl(token.href)) return false;
      return escapeHtml(token.text);
    },
  },
});

/** A note's markdown to HTML: no raw HTML, no script URLs, math as placeholders. */
export function renderNoteMarkdown(text: string): string {
  return noteMd.parse(text, { async: false }) as string;
}

/**
 * One line of markdown from text that is data, not the site's prose (a
 * diagnostic's message): code spans and emphasis render, raw HTML shows
 * as text (ticket 2113).
 */
export function renderInlineText(text: string): string {
  return noteMd.parseInline(text, { async: false }) as string;
}

/** Markdown to HTML, with math as placeholders for `typeset`. */
export function renderMarkdown(text: string): string {
  return md.parse(text, { async: false }) as string;
}

/** One line of markdown (no wrapping `<p>`), with math placeholders. */
export function renderInline(text: string): string {
  return md.parseInline(text, { async: false }) as string;
}

/** Every TeX formula in `text` as the markdown pass finds it. For tests. */
export function mathIn(text: string): { tex: string; display: boolean }[] {
  const out: { tex: string; display: boolean }[] = [];
  md.parse(text, {
    async: false,
    walkTokens: token => {
      if (token.type === 'inlineMath' || token.type === 'blockMath') {
        out.push({
          tex: token.text as string,
          display: token.type === 'blockMath' || !!token.display,
        });
      }
    },
  });
  return out;
}

/**
 * The text runs of `text` that hold a `$` the markdown pass left as text:
 * outside math, code and `\$` escapes. For tests (ticket 1913): such a
 * `$` is usually half of a formula that did not pair, which renders as
 * its TeX source and so escapes the KaTeX check.
 */
export function strayDollarsIn(text: string): string[] {
  const out: string[] = [];
  md.parse(text, {
    async: false,
    walkTokens: token => {
      // A leaf text run; a block-level `text` token holds inline tokens.
      if (token.type === 'text' && !('tokens' in token && token.tokens?.length)) {
        if (token.text.includes('$')) out.push(token.text);
      }
    },
  });
  return out;
}

type Katex = typeof import('katex').default;
let katexPromise: Promise<Katex> | null = null;

/** KaTeX and its stylesheet, imported on first use. */
function loadKatex(): Promise<Katex> {
  katexPromise ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([k]) => k.default
  );
  return katexPromise;
}

/**
 * Render the math placeholders under `el` with KaTeX. Loads KaTeX the
 * first time a page has math; resolves at once when `el` has none. A
 * formula KaTeX cannot parse shows its error in place.
 */
export async function typeset(el: ParentNode): Promise<void> {
  if (typeof document === 'undefined') return;
  const nodes = [...el.querySelectorAll<HTMLElement>('.math[data-tex]')];
  if (nodes.length === 0) return;
  const katex = await loadKatex();
  for (const node of nodes) {
    const tex = node.dataset.tex ?? '';
    katex.render(tex, node, {
      displayMode: node.classList.contains('math-display'),
      throwOnError: false,
    });
    node.removeAttribute('data-tex');
  }
}

/**
 * Typeset a cell's statement (ticket 0352) into `el`, showing the TeX
 * source until KaTeX has loaded; a later call on the same element wins
 * over an earlier one still loading. Display-sized but typeset inline
 * (ticket 0543), so a long statement wraps at its relations and
 * operators instead of scrolling sideways (KaTeX's display mode never
 * breaks a line).
 */
export function typesetStatement(el: HTMLElement, tex: string): void {
  el.dataset.tex = tex;
  el.textContent = tex;
  if (typeof document === 'undefined') return;
  void loadKatex().then(katex => {
    if (el.dataset.tex !== tex) return;
    katex.render(`\\displaystyle ${tex}`, el, { displayMode: false, throwOnError: false });
  });
}

/** Set `el`'s content to a note's rendered markdown (ticket 0381) and typeset its math. */
export function setNoteMarkdown(el: HTMLElement, text: string): void {
  el.innerHTML = renderNoteMarkdown(text);
  void typeset(el);
}

/** Set `el`'s content to rendered markdown and typeset its math. */
export function setMarkdown(el: HTMLElement, text: string): void {
  el.innerHTML = renderMarkdown(text);
  enableCodeCopy(el.ownerDocument);
  void typeset(el);
}
