/**
 * Code blocks on the docs site (ticket 2113): a highlighted `<pre>` with
 * a copy button when it has three lines or more, and the helpers the
 * reference pages use to highlight the code they build in the DOM.
 */
import { escapeHtml, highlight, languageOf } from './highlight.js';

/** A block of this many lines or more gets a copy button. */
export const COPY_MIN_LINES = 3;

/** The HTML of a code block: `code` highlighted as `lang`, with a copy button when long enough. */
export function codeBlockHtml(code: string, lang: string | undefined): string {
  const text = code.replace(/\n$/, '');
  const name = languageOf(lang);
  const langAttr = name ? ` data-lang="${escapeHtml(name)}"` : '';
  const pre = `<pre class="code"${langAttr}><code>${highlight(text, name)}</code></pre>`;
  const lines = text.split('\n').length;
  const copy =
    lines >= COPY_MIN_LINES
      ? '<button type="button" class="copy-code" aria-label="Copy code">Copy</button>'
      : '';
  return `<div class="code-block">${pre}${copy}</div>\n`;
}

/** A code block as an element (see `codeBlockHtml`). */
export function codeBlock(doc: Document, code: string, lang: string | undefined): HTMLElement {
  const host = doc.createElement('div');
  host.innerHTML = codeBlockHtml(code, lang);
  return host.firstElementChild as HTMLElement;
}

/**
 * Replace the text of each element under `root` that matches `selector`
 * with its highlighted HTML. An element is highlighted once; its text
 * does not change.
 */
export function highlightCodeIn(root: ParentNode, selector: string, lang: string): void {
  for (const el of root.querySelectorAll<HTMLElement>(selector)) {
    if (el.dataset.highlighted !== undefined || el.children.length > 0) continue;
    el.innerHTML = highlight(el.textContent ?? '', lang);
    el.dataset.highlighted = '';
  }
}

const installed = new WeakSet<Document>();

/**
 * Make every `.copy-code` button in `doc` copy its block's text: one
 * delegated listener, installed once.
 */
export function enableCodeCopy(doc: Document): void {
  if (installed.has(doc)) return;
  installed.add(doc);
  doc.addEventListener('click', e => {
    const button = (e.target as Element | null)?.closest?.('.copy-code');
    if (!(button instanceof HTMLElement)) return;
    const code = button.parentElement?.querySelector('pre')?.textContent ?? '';
    const done = (label: string) => {
      button.textContent = label;
      setTimeout(() => (button.textContent = 'Copy'), 1500);
    };
    const clipboard = doc.defaultView?.navigator.clipboard;
    if (!clipboard) return done('Select to copy');
    clipboard.writeText(code).then(
      () => done('Copied'),
      () => done('Copy failed')
    );
  });
}
