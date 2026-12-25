/**
 * "Did you mean" (ticket 1430; `docs/messages.md` R7): the one edit
 * distance of the library, and the rule for which names are close enough
 * to suggest. It imports nothing, so every layer may use it.
 */

/** Optimal string alignment distance: insert, delete, substitute, swap neighbors. */
export function editDistance(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, before[j - 2] + 1);
      }
      row.push(d);
    }
    before = last;
    last = row;
  }
  return last[b.length];
}

/**
 * How far `candidate` is from `word`, without regard to case, or
 * undefined when it is too far to suggest: 0 when only the case differs,
 * 1 for a word of 3 or more characters, 2 for one of 6 or more.
 */
export function nameDistance(word: string, candidate: string): number | undefined {
  const limit = word.length >= 6 ? 2 : word.length >= 3 ? 1 : 0;
  if (Math.abs(candidate.length - word.length) > limit) return undefined;
  const d = editDistance(word.toLowerCase(), candidate.toLowerCase());
  return d <= limit ? d : undefined;
}

/** The candidates clearly closest to `word`: one, or two that tie, never three. */
export function closestNames(word: string, candidates: Iterable<string>): string[] {
  let best = Infinity;
  let found = new Set<string>();
  for (const c of candidates) {
    const d = nameDistance(word, c);
    if (d === undefined || d > best) continue;
    if (d < best) found = new Set();
    best = d;
    found.add(c);
  }
  return found.size <= 2 ? [...found] : [];
}
