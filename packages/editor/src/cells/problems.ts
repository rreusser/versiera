/**
 * Problems as the rows show them: whose they are, where in the text, and
 * when a row being typed in shows them.
 */

import { writtenList } from '../folders.js';
import { OWN_FIELDS, cellLabel, isRecord } from './document.js';
import type { CellsDocument, DiagnosticLike, FixLike } from './document.js';

/**
 * Where a diagnostic points, for the reader (ticket 0418): the cell by
 * `cellLabel`, then the part of the cell when it is not the statement
 * itself (`display.lineWidth`, `slider.min`), then the offset. A path
 * outside the cells (`view.x-range`, `display.colormap`) is shown as is;
 * no place at all is `definition`. The cell's id is never shown: it is
 * the definition's business, and the JSON tab has it. `written` is the
 * definition's `cells`, whose folders (D61) the path may go into: a cell
 * is numbered in the flat list, and a folder's own problem names it.
 */
export function diagnosticPlace(d: DiagnosticLike, written: readonly unknown[]): string {
  const path = d.path ?? [];
  const at = d.range ? ` at ${d.range[0]}` : '';
  const { cells, place } = writtenList(written);
  const found = place(path);
  if (found?.kind === 'folder') {
    const title = (written[found.entry] as Record<string, unknown>).folder;
    const name =
      typeof title === 'string' && title.trim() !== '' ? `folder “${title}”` : 'a folder';
    return [name, ...(found.rest.length > 0 ? [found.rest.join('.')] : [])].join(' ') + at;
  }
  let index = found?.index ?? -1;
  if (!found && d.cellId !== undefined && path[0] !== 'cells')
    index = cells.findIndex(c => isRecord(c) && c.id === d.cellId);
  if (index >= 0) {
    const rest = found?.rest ?? [];
    const part =
      rest.length === 0 || (rest.length === 1 && OWN_FIELDS.has(String(rest[0])))
        ? ''
        : ` ${rest.join('.')}`;
    return `${cellLabel(cells, index)}${part}${at}`;
  }
  if (d.cellId !== undefined) return `a cell${at}`;
  return path.length > 0 ? `${path.join('.')}${at}` : 'definition';
}

/**
 * A callout's classes: `diagnostic` and the severity, plus `not-supported`
 * for a limit of the implementation (D55 §2, ticket 1336), which the
 * stylesheet draws apart from a mistake.
 */
/** Where the last of a fix's replacements ends in the text they made. */
export function caretAfter(edits: NonNullable<FixLike['edits']>): number {
  const end = Math.max(...edits.map(e => e.range[1]));
  return edits.reduce((at, { range, text }) => at + text.length - (range[1] - range[0]), end);
}

export function diagnosticClass(d: DiagnosticLike): string {
  return `diagnostic ${d.severity}${d.code === 'not-supported' ? ' not-supported' : ''}`;
}

/** `warning: ` before a warning's message; nothing before an error's. */
export function severityPrefix(d: DiagnosticLike): string {
  return d.severity === 'error' ? '' : `${d.severity}: `;
}

/**
 * The display property a cell diagnostic is about (`lineWidth` for a
 * path `cells.2.display.lineWidth`), whose text its range points into
 * (ticket 0063), or `null` for a diagnostic about the statement.
 */
export function displayKeyOf(d: DiagnosticLike): string | null {
  const path = d.path ?? [];
  return path[0] === 'cells' && path[2] === 'display' && path.length > 3
    ? path.slice(3).join('.')
    : null;
}

/**
 * Whether a cell diagnostic is an error in the statement itself, and not
 * in the cell's `display`, `slider` or `numbers` (ticket 2676).
 */
export function isStatementError(d: DiagnosticLike): boolean {
  const path = d.path ?? [];
  const field = path[0] === 'cells' ? path[2] : undefined;
  return d.severity === 'error' && (field === undefined || field === 'value');
}

/**
 * Diagnostics grouped by the cell they belong to. A diagnostic with no
 * `cellId` but a path into `cells` goes to that cell; the rest go to
 * `other`. `info` entries are dropped (they show through `describe`).
 */
export function diagnosticsByCell(
  diagnostics: readonly DiagnosticLike[],
  document: CellsDocument
): { byCell: Map<string, DiagnosticLike[]>; other: DiagnosticLike[] } {
  const byCell = new Map<string, DiagnosticLike[]>();
  const other: DiagnosticLike[] = [];
  const ids = new Set(document.cells.map(c => c.id));
  for (const d of diagnostics) {
    if (d.severity === 'info') continue;
    let id = d.cellId;
    if (id === undefined && d.path?.[0] === 'cells' && typeof d.path[1] === 'number') {
      id = document.cells[d.path[1]]?.id;
    }
    if (id !== undefined && ids.has(id)) {
      const list = byCell.get(id) ?? [];
      list.push(d);
      byCell.set(id, list);
    } else {
      other.push(d);
    }
  }
  return { byCell, other };
}

/**
 * Split `text` around `range` for underlining. An empty range marks the
 * character it points at, or a space past the end, so there is always
 * something to see.
 */
export function markRange(
  text: string,
  range: readonly [number, number]
): { before: string; marked: string; after: string } {
  let start = Math.max(0, Math.min(range[0], text.length));
  let end = Math.max(start, Math.min(range[1], text.length));
  if (end === start) {
    if (start < text.length) end = start + 1;
    else return { before: text, marked: ' ', after: '' };
  }
  return { before: text.slice(0, start), marked: text.slice(start, end), after: text.slice(end) };
}

/**
 * A message without its opening quote of what is `shown` (the marked
 * text, or the whole excerpt): the editor shows it just before the message, so "`y = f(x)` pairs lists …"
 * after the quote `y = f(x)` reads "pairs lists …". Spacing is ignored
 * (the message prints the expression as the pipeline writes it); a quote
 * of anything else is kept.
 */
export function withoutLeadQuote(message: string, shown: readonly string[]): string {
  const m = /^`([^`]+)`:? /.exec(message);
  const bare = (s: string) => s.replace(/\s+/g, '');
  return m && shown.some(q => bare(q) !== '' && bare(q) === bare(m[1]))
    ? message.slice(m[0].length)
    : message;
}

/**
 * The part of `text` a diagnostic excerpt quotes: for one-line text, all
 * of it; for multi-line text, only the lines the range touches, without the
 * first one's indent, with the range shifted to match and the first line's number.
 */
export function excerptLines(
  text: string,
  range: readonly [number, number]
): { text: string; range: [number, number]; line: number } {
  const start = Math.max(0, Math.min(range[0], text.length));
  const end = Math.max(start, Math.min(range[1], text.length));
  // `lastIndexOf` reads a negative start as 0.
  let from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const stop = text.indexOf('\n', Math.max(end - 1, start));
  const to = stop < 0 ? text.length : stop;
  const line = text.slice(0, from).split('\n').length;
  while (from < start && text[from] === ' ') from++;
  return { text: text.slice(from, to), range: [start - from, end - from], line };
}

/**
 * How long typing must pause before a new problem in the cell being typed
 * in is shown (ticket 0618). A half-typed statement is an error most of
 * the time (`y = si`); its underline and the red gutter show at once.
 */
export const TYPING_PAUSE_MS = 700;

/** What a row's problems block shows, as a comparable key. */
export function problemsKey(text: string, problems: readonly DiagnosticLike[]): string {
  if (problems.length === 0) return '';
  return JSON.stringify([text, problems.map(d => [d.severity, d.message, d.range, d.path])]);
}

/**
 * What the row being typed in does with a new set of problems (ticket
 * 0618): `keep` what it shows; `show` at once (none left, so a fixed
 * error clears immediately); or `hold` until typing pauses, clearing
 * what it shows now, which no longer describes the text.
 */
export function typingProblems(shown: string, next: string): 'keep' | 'show' | 'hold' {
  if (next === shown) return 'keep';
  return next === '' ? 'show' : 'hold';
}
