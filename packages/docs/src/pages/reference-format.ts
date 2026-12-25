/**
 * The reading format a reference page applies once it is built (ticket
 * 2113): a table cell's markdown rendered, its code highlighted, its
 * tables in the site's one table shape, and its code blocks' copy
 * buttons live.
 */
import { enableCodeCopy, highlightCodeIn } from '../code-block.js';
import { renderInlineText } from '../markdown.js';
import { shapeTables } from '../tables.js';

/** A code span in text: a pair of backticks around something. */
const CODE_SPAN = /`[^`\n]+`/;

/**
 * Render as inline markdown each reference table cell under `el` that
 * holds plain text with code spans in it, so its backticks show as
 * code, not as characters.
 */
export function renderTableMarkdown(el: ParentNode): void {
  for (const td of el.querySelectorAll<HTMLTableCellElement>('table.lang-table td')) {
    if (td.children.length > 0) continue;
    const text = td.textContent ?? '';
    if (CODE_SPAN.test(text)) td.innerHTML = renderInlineText(text);
  }
}

/**
 * Format the page in `el`. Each `[selector, language]` of `code` picks
 * the code elements to highlight in that language (`versiera` for an
 * expression of the language).
 */
export function formatReference(el: HTMLElement, code: readonly [string, string][] = []): void {
  renderTableMarkdown(el);
  for (const [selector, lang] of code) highlightCodeIn(el, selector, lang);
  shapeTables(el);
  enableCodeCopy(el.ownerDocument);
}
