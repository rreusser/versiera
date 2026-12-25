/**
 * An example's page as the build writes it (ticket 2771,
 * `src/prerender.ts`): its notes and the text of its cells, in the
 * boxes the editor will put them in, and an empty box where the plot
 * goes. Nothing here is live: the script draws the page over it
 * (`renderExample`), which needs a browser for the editor and a GPU for
 * the plot.
 */
import { setMarkdown } from '../markdown.js';
import type { Example } from '../examples/load.js';

/** What a cell says, as text: a note's markdown apart, the source of its value or shader. */
function sourceOf(cell: Record<string, unknown>): string | null {
  for (const key of ['value', 'shader']) {
    const v = cell[key];
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  }
  return null;
}

/** Draws `example`'s cells into `el`, laid out as the example page is. */
export function renderExampleStatic(el: HTMLElement, example: Example): void {
  const doc = el.ownerDocument;
  const div = (cls: string, ...children: Node[]) => {
    const node = Object.assign(doc.createElement('div'), { className: cls });
    node.append(...children);
    return node;
  };
  const list = Object.assign(doc.createElement('ol'), { className: 'cells' });
  const add = (cells: readonly unknown[]): void => {
    for (const cell of cells) {
      if (typeof cell !== 'object' || cell === null) continue;
      const c = cell as Record<string, unknown>;
      const row = doc.createElement('li');
      if (Array.isArray(c.cells)) {
        // A folder: its title, then its cells.
        row.className = 'folder-row';
        row.append(div('folder-title', doc.createTextNode(String(c.folder ?? ''))));
        list.append(row);
        add(c.cells);
        continue;
      }
      if (typeof c.text === 'string') {
        row.className = 'cell is-note';
        const view = div('cell-note-view prose');
        setMarkdown(view, c.text);
        row.append(div('cell-body', div('cell-field', view)));
        list.append(row);
        continue;
      }
      const source = sourceOf(c);
      if (source === null) continue;
      row.className = 'cell';
      // The gutter holds the row's icon once the editor draws it: the row's grid counts on it.
      row.append(
        div('cell-gutter'),
        div('cell-body', div('cell-source', doc.createTextNode(source)))
      );
      list.append(row);
    }
  };
  const cells = (example.definition as { cells?: unknown }).cells;
  if (Array.isArray(cells)) add(cells);
  const title = Object.assign(doc.createElement('h1'), {
    className: 'visually-hidden',
    textContent: example.meta.title,
  });
  const pane = div(
    'editor-pane',
    title,
    div('cells-host', div('cells-editor', div('cells-view', list)))
  );
  const workspace = div('workspace', pane, div('viewer-column', div('viewer')));
  // As `mountFullBleed` lays the page out, so that nothing moves when the script takes over.
  doc.body.classList.add('full-bleed');
  el.classList.add('editor-page');
  el.replaceChildren(workspace);
}
