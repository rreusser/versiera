/**
 * The editor page with a plot from its link in it (ticket 2876,
 * `plot-link.ts`). Nothing is saved until the reader presses Save, and the
 * draft that `/editor` keeps is not touched: edits are kept for this tab
 * only, so a reload does not lose them. Start over returns to the link's plot.
 */
import { formatDefinition } from '../dev-save.js';
import { titleOf } from '../examples/load.js';
import { parseStoredState } from './editor-state.js';
import { renderExample } from './example.js';
import { load, save } from './full-bleed.js';
import { readPlotPayload } from './plot-link.js';
import { editorHref } from './routes.js';
import { SHARING } from './saved-plots.js';
import { saveAsDocument, shareDefinition } from './share.js';

/** The `sessionStorage` keys: the link the tab's edits are of, and the edits. */
const LINK_KEY = 'versiera-docs-linked-plot';
const EDITS_KEY = 'versiera-docs-linked-plot-edits';

function tabStorage(win: Window | null): Storage | null {
  try {
    return win?.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Render the plot in `payload` into `el`; returns a teardown function. */
export function renderLinkedPlot(el: HTMLElement, payload: string): () => void {
  const doc = el.ownerDocument;
  let torn = false;
  let teardown: (() => void) | null = null;
  el.replaceChildren();
  void readPlotPayload(payload).then(
    definition => {
      if (!torn) teardown = show(el, payload, definition);
    },
    (e: unknown) => {
      console.warn(e);
      if (torn) return;
      const p = Object.assign(doc.createElement('p'), {
        textContent:
          'This link does not hold a plot that can be read. It may have been cut short, or hold something else, or a plot larger than 256 kB. ',
      });
      p.append(
        Object.assign(doc.createElement('a'), { href: editorHref(), textContent: 'The editor' })
      );
      el.replaceChildren(p);
    }
  );
  return () => {
    torn = true;
    teardown?.();
  };
}

function show(el: HTMLElement, payload: string, definition: Record<string, unknown>): () => void {
  const doc = el.ownerDocument;
  const store = tabStorage(doc.defaultView);
  const title = titleOf(definition) ?? 'Untitled plot';
  doc.title = `${title} · Versiera`;
  const stored =
    load(store, LINK_KEY) === payload ? parseStoredState(load(store, EDITS_KEY)) : null;
  const teardown = renderExample(
    el,
    {
      slug: 'editor',
      meta: { title, tags: [] },
      prose: '',
      definition,
      definitionText: formatDefinition(definition, { keepVersion: true }),
    },
    {
      bare: true,
      ...(stored ? { start: stored } : {}),
      onEdit: read => {
        save(store, EDITS_KEY, JSON.stringify(read()));
        save(store, LINK_KEY, payload);
      },
      ...(SHARING
        ? {
            onShare: (d: unknown) => void shareDefinition(doc, d),
            onSave: (d: unknown) => void saveAsDocument(doc, d),
          }
        : {}),
    }
  );
  const note = Object.assign(doc.createElement('p'), {
    className: 'newcomer',
    textContent: `This plot came from a link and is not saved.${SHARING ? ' Press Save to keep it.' : ''}`,
  });
  el.querySelector('.editor-pane')?.prepend(note);
  return teardown;
}
