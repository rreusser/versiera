/**
 * One table style for the docs site (ticket 2113). A table is
 * `.data-table` inside a `.table-scroll` box; each column is `short`
 * (names or short code: it does not wrap and takes its content's width),
 * `code` (samples side by side: it wraps between them, never inside one)
 * or `text` (sentences: it takes the rest and never falls under 24ch).
 * Each body cell carries its column's heading in `data-label`, which a
 * narrow box shows when it stacks the rows (`style.css`).
 */

export type ColumnKind = 'short' | 'code' | 'text';

/** A cell of this many characters or fewer is short. */
const SHORT = 24;
/** A cell that is one code span stays short up to this many characters. */
const SHORT_CODE = 40;

/** A column's cells: their text, and whether each is a single code span. */
export interface ColumnCell {
  text: string;
  code: boolean;
  /** It is code spans with commas between them, each short enough to stay whole. */
  samples?: boolean;
}

/** Whether `source`, a cell's markdown, is code spans with commas between them. */
export function isSamples(source: string): boolean {
  const spans = source.split(/`([^`]*)`/);
  return (
    spans.length > 1 && spans.every((s, i) => (i % 2 ? s.length <= SHORT_CODE : /^[\s,]*$/.test(s)))
  );
}

/** A column's kind, from its `cells`. An empty column is short. */
export function columnKind(cells: readonly ColumnCell[]): ColumnKind {
  const short = cells.every(c => {
    const n = c.text.trim().length;
    return n <= SHORT || (c.code && n <= SHORT_CODE);
  });
  if (short) return 'short';
  return cells.every(c => c.samples || !c.text.trim()) ? 'code' : 'text';
}

/**
 * Give every `table.lang-table` under `root` the site's table shape:
 * the `data-table` class, a column class on every cell, `data-label` on
 * the body cells, and a `.table-scroll` box around it. A table is
 * shaped once.
 */
export function shapeTables(root: ParentNode, selector = 'table.lang-table'): void {
  for (const table of root.querySelectorAll<HTMLTableElement>(selector)) {
    if (table.classList.contains('data-table')) continue;
    table.classList.add('data-table', 'reference-table');
    const rows = [...table.rows];
    const head = rows[0] && [...rows[0].cells].every(c => c.tagName === 'TH') ? rows[0] : null;
    const body = head ? rows.slice(1) : rows;
    const labels = head ? [...head.cells].map(c => c.textContent ?? '') : [];
    const width = Math.max(0, ...rows.map(r => r.cells.length));
    for (let i = 0; i < width; i++) {
      const cells = body.map(r => r.cells[i]).filter((c): c is HTMLTableCellElement => !!c);
      const kind = columnKind(
        cells.map(c => ({
          text: c.textContent ?? '',
          code: c.childNodes.length === 1 && c.firstElementChild?.tagName === 'CODE',
        }))
      );
      for (const r of rows) r.cells[i]?.classList.add(`col-${kind}`);
      for (const c of cells) if (labels[i]) c.dataset.label = labels[i];
    }
    if (head) {
      const thead = table.ownerDocument.createElement('thead');
      thead.append(head);
      const tbody = table.ownerDocument.createElement('tbody');
      tbody.append(...body);
      table.replaceChildren(thead, tbody);
    }
    if (!table.parentElement?.classList.contains('table-scroll')) {
      const box = table.ownerDocument.createElement('div');
      box.className = 'table-scroll';
      table.replaceWith(box);
      box.append(table);
    }
  }
}
