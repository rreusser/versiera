/**
 * The language reference's samples as a list (ticket 2113). Each sample
 * is one item: the cell as written, highlighted, with a badge for what
 * it does beside it; "reads as" under it only when the parser's form
 * differs from what was written; then the note, at the prose measure;
 * and a diagnostic as the editor shows one, a callout in the body font
 * whose message is inline markdown.
 */
import { highlightExpression } from '../highlight.js';
import { renderInline, renderInlineText } from '../markdown.js';
import type { LanguageSample, SampleStatus } from './language.js';

const STATUS_LABEL: Record<SampleStatus, string> = {
  draws: 'draws',
  defines: 'defines',
  'not-drawn': 'not drawn',
  error: 'error',
};

/** Whether the parser's form says something the source does not: more than spacing. */
export function readsDifferently(source: string, readsAs: string): boolean {
  const squeeze = (s: string) => s.replace(/\s+/g, '');
  return squeeze(source) !== squeeze(readsAs);
}

/**
 * The samples as a `<ul class="samples">`. `errorOf` gives the message
 * an `error` sample shows (the pipeline's own, `planSample`).
 */
export function sampleList(
  doc: Document,
  samples: readonly LanguageSample[],
  errorOf: (sample: LanguageSample) => string | undefined
): HTMLUListElement {
  const h = <K extends keyof HTMLElementTagNameMap>(name: K, cls?: string) => {
    const node = doc.createElement(name);
    if (cls) node.className = cls;
    return node;
  };
  const expression = (source: string, cls: string) => {
    const code = h('code', cls);
    code.innerHTML = highlightExpression(source);
    return code;
  };
  const list = h('ul', 'samples');
  for (const s of samples) {
    const item = h('li', `sample status-${s.status}`);
    const head = h('div', 'sample-head');
    const badge = h('span', `badge status-${s.status}`);
    badge.textContent = STATUS_LABEL[s.status];
    head.append(expression(s.source, 'sample-cell'), badge);
    item.append(head);
    if (s.with) {
      const line = h('div', 'sample-aside');
      line.append('with ');
      s.with.forEach((w, i) => {
        if (i > 0) line.append(', ');
        line.append(expression(w, 'sample-with'));
      });
      item.append(line);
    }
    if (s.readsAs !== undefined && readsDifferently(s.source, s.readsAs)) {
      const line = h('div', 'sample-aside');
      line.append('reads as ', expression(s.readsAs, 'sample-reads'));
      item.append(line);
    } else if (s.readsAs === undefined) {
      const line = h('div', 'sample-aside');
      line.textContent = 'does not parse';
      item.append(line);
    }
    if (s.note) {
      const note = h('div', 'sample-note');
      note.innerHTML = renderInline(s.note);
      item.append(note);
    }
    if (s.status === 'error') {
      const message = errorOf(s);
      if (message) {
        const limit = /not supported/i.test(message);
        const box = h('div', `sample-diagnostic${limit ? ' not-supported' : ''}`);
        box.setAttribute('role', 'note');
        box.innerHTML = renderInlineText(message);
        item.append(box);
      }
    }
    list.append(item);
  }
  return list;
}
