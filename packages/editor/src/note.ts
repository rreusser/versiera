/**
 * Where a click in a rendered note is in its markdown (ticket 2522).
 * Like the other `editor-*.ts` files it imports nothing from
 * `@versiera/*`.
 */

const WORD = /[\p{L}\p{N}]+/gu;

/**
 * The offset in `source`, markdown, of the end of `before`, the rendered
 * text up to a place. The words are matched in order, each as a whole
 * word after the one before, so markup, a link's address and a formula
 * are passed over; a word the source does not have is skipped. `cut` is
 * how much of the last word is before the place, when it is inside one.
 */
export function sourceOffset(source: string, before: string, cut = 0): number {
  const words = [...source.matchAll(WORD)];
  let next = 0;
  let at = 0;
  const wanted = [...before.matchAll(WORD)];
  wanted.forEach((w, i) => {
    const found = words.findIndex((s, k) => k >= next && s[0] === w[0]);
    if (found < 0) return;
    next = found + 1;
    const last = i === wanted.length - 1;
    at = words[found].index + (last && cut > 0 ? cut : w[0].length);
  });
  if (cut > 0) return at;
  // The punctuation and spaces after the last word, as far as the source has them.
  const end = wanted.at(-1);
  for (const c of before.slice(end ? end.index + end[0].length : 0)) {
    if (source[at] !== c) break;
    at++;
  }
  return at;
}

/** The offset in `source` of the point (x, y) of `view`, its rendering; null when the point is on no text. */
export function offsetAtPoint(
  view: HTMLElement,
  source: string,
  x: number,
  y: number
): number | null {
  const doc = view.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const position = doc.caretPositionFromPoint?.(x, y);
  const range = position ? null : doc.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode ?? range?.startContainer;
  const offset = position?.offset ?? range?.startOffset ?? 0;
  if (!node || !view.contains(node) || node.nodeType !== 3) return null;
  // A formula is one thing: the place is before it.
  const formula = (n: Node) => n.parentElement?.closest('.katex') ?? null;
  const stop = formula(node);
  let before = '';
  const walker = doc.createTreeWalker(view, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node && !stop) {
      const text = (n as Text).data;
      const head = text.slice(0, offset);
      const start = /[\p{L}\p{N}]*$/u.exec(head)?.[0] ?? '';
      const rest = /^[\p{L}\p{N}]*/u.exec(text.slice(offset))?.[0] ?? '';
      const inside = start !== '' && rest !== '';
      return sourceOffset(source, before + head + (inside ? rest : ''), inside ? start.length : 0);
    }
    if (stop && formula(n) === stop) break;
    // Two nodes are never one word: markup or a paragraph's end is between them.
    if (!formula(n)) before += `${before === '' ? '' : ' '}${(n as Text).data}`;
  }
  return sourceOffset(source, before);
}
