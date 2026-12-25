/**
 * Fixes that work (ticket 1452; `docs/messages.md` R3): the parser gives
 * an error the edit that undoes it, and this applies the edit and reads
 * the result. Where a text has the mistake more than once (`2x + 3y`),
 * the fix mends each. One that leaves a text that does not parse is
 * dropped.
 */

import { ParserError, TokenizerError, type Fix, type TextEdit } from './error.js';

/** `text` with `edits` made, from the last range to the first so offsets stay right. */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  return edits
    .map((e, k) => ({ ...e, k }))
    .sort((a, b) => b.range[0] - a.range[0] || b.k - a.k)
    .reduce((s, { range, text: to }) => s.slice(0, range[0]) + to + s.slice(range[1]), text);
}

/** How many mistakes one fix mends. */
const STEPS_MAX = 16;
/** A text longer than this is not written out in a title. */
const TITLE_MAX = 60;

/** The one edit that makes `from` into `to`. */
function difference(from: string, to: string): TextEdit {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  while (
    end < Math.min(from.length, to.length) - start &&
    from[from.length - 1 - end] === to[to.length - 1 - end]
  ) {
    end++;
  }
  return { range: [start, from.length - end], text: to.slice(start, to.length - end) };
}

/**
 * The fixes of a problem in `source` that leave a text `read` takes, at
 * most two. `read` throws for a text that does not parse.
 */
export function repair(
  source: string,
  fixes: readonly Fix[],
  read: (text: string) => unknown
): Fix[] {
  const out: Fix[] = [];
  for (const fix of fixes) {
    if (!fix.edits) continue;
    let text = applyEdits(source, fix.edits);
    let steps = 1;
    let reads = false;
    while (steps <= STEPS_MAX) {
      try {
        read(text);
        reads = true;
        break;
      } catch (e) {
        const next =
          e instanceof ParserError || e instanceof TokenizerError ? e.fixes?.[0]?.edits : undefined;
        if (!next) break;
        text = applyEdits(text, next);
        steps++;
      }
    }
    if (!reads || text === source) continue;
    const title =
      steps === 1
        ? fix.title
        : text.length <= TITLE_MAX && !text.includes('`')
          ? `Write \`${text}\``
          : `${fix.title}, and the same further on`;
    out.push({ title, edits: steps === 1 ? fix.edits : [difference(source, text)] });
  }
  return out.slice(0, 2);
}
