/**
 * The editor page, `/editor` (ticket 1375): the example page's
 * full-bleed editor and plot (ticket 1408) with no example around them,
 * and what is written kept in `localStorage` across reloads. The editing
 * and the layout are `renderExample`'s.
 */
import type { Example } from '../examples/load.js';
import { renderExample, type EditState } from './example.js';
import { EDITOR_STATE_KEY, STARTER_TEXT, parseStoredState } from './editor-state.js';
import { load, save, storage } from './full-bleed.js';
import { startHref } from './routes.js';
import { SHARING } from './saved-plots.js';
import { saveAsDocument, shareDefinition } from './share.js';

const starter: Example = {
  slug: 'editor',
  meta: { title: 'Editor', tags: [] },
  prose: '',
  definition: JSON.parse(STARTER_TEXT) as unknown,
  definitionText: STARTER_TEXT,
};

/** How long after the last edit the state is written. */
const SAVE_DELAY_MS = 300;

/**
 * Render the editor page into `el`; returns a teardown function. A
 * reader with nothing stored starts with the starter.
 */
export function renderEditor(el: HTMLElement): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const store = storage(win);
  const stored = parseStoredState(load(store, EDITOR_STATE_KEY));

  // --- Persistence -----------------------------------------------------------
  let read: (() => EditState) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const state = read?.();
    read = null;
    if (!state) return;
    save(store, EDITOR_STATE_KEY, JSON.stringify(state));
  };
  const onEdit = (next: () => EditState) => {
    read = next;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, SAVE_DELAY_MS);
  };

  const teardownExample = renderExample(el, starter, {
    bare: true,
    onEdit,
    ...(stored ? { start: stored } : {}),
    ...(SHARING
      ? {
          onShare: (d: unknown) => void shareDefinition(doc, d),
          onSave: (d: unknown) => void saveAsDocument(doc, d),
        }
      : {}),
  });
  // A reader with nothing stored is new to the editor (ticket 2125): the
  // starter points at the first lesson, quietly, above the cells.
  if (!stored) {
    const newcomer = Object.assign(doc.createElement('p'), { className: 'newcomer' });
    newcomer.append(
      'New here? ',
      Object.assign(doc.createElement('a'), { href: startHref(), textContent: 'Your first plot' })
    );
    el.querySelector('.editor-pane')?.prepend(newcomer);
  }
  // `renderExample` sets up the editor before anything is edited; what
  // it stored then is the state it started from, not worth a write.
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  read = null;
  // A reload or a closed tab within the save delay still keeps the edit.
  win?.addEventListener('pagehide', flush);

  return () => {
    flush();
    win?.removeEventListener('pagehide', flush);
    teardownExample();
  };
}
