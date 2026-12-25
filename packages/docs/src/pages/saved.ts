/**
 * The saved plots page, `/saved` (tickets 2632, 2666): the documents
 * this browser saved, and the plots it shared, newest first, each with
 * its thumbnail and Delete, a shared plot with Copy link too; and an
 * export and import of both lists, keys and delete tokens included, so
 * a cleared browser or another one keeps them.
 */
import type { Example } from '../examples/load.js';
import { ask } from './dialog.js';
import { thumbnailFrame } from './gallery.js';
import { load, save, storage } from './full-bleed.js';
import { docHref, editorHref, href, privacyHref, sharedHref } from './routes.js';
import {
  DOCS_KEY,
  SAVED_KEY,
  SHARING,
  deleteDoc,
  deletePlot,
  exportSaved,
  mergeDocs,
  mergeSaved,
  parseDocs,
  parseSaved,
  type SavedDoc,
  type SavedPlot,
} from './saved-plots.js';

/** Render the page into `el`; returns a teardown function. */
export function renderSaved(el: HTMLElement): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const store = storage(win);
  const h = <K extends keyof HTMLElementTagNameMap>(name: K, text?: string, cls?: string) => {
    const node = doc.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (text: string, run: () => void) => {
    const b = h('button', text);
    b.type = 'button';
    b.addEventListener('click', run);
    return b;
  };
  const read = (): SavedPlot[] => parseSaved(load(store, SAVED_KEY)) ?? [];
  const write = (list: SavedPlot[]) => save(store, SAVED_KEY, JSON.stringify(list));
  const readDocs = (): SavedDoc[] => parseDocs(load(store, DOCS_KEY)) ?? [];
  const writeDocs = (list: SavedDoc[]) => save(store, DOCS_KEY, JSON.stringify(list));

  const status = h('p', undefined, 'saved-status');
  status.setAttribute('role', 'status');
  const docList = h('ul', undefined, 'gallery saved-list');
  const list = h('ul', undefined, 'gallery saved-list');

  const fileInput = h('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.hidden = true;
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    void file.text().then(text => {
      const incoming = parseSaved(text);
      const docs = parseDocs(text);
      if (!incoming || !docs) {
        status.textContent = `${file.name} is not a list of saved plots.`;
        return;
      }
      write(mergeSaved(read(), incoming));
      writeDocs(mergeDocs(readDocs(), docs));
      const n = incoming.length + docs.length;
      status.textContent = `Imported ${n} plot${n === 1 ? '' : 's'}.`;
      show();
    });
  });

  const exportButton = button('Export', () => {
    const blob = new Blob([exportSaved(read(), readDocs())], { type: 'application/json' });
    const a = h('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'saved-plots.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 0);
  });
  const importButton = button('Import', () => fileInput.click());
  const actions = h('div', undefined, 'saved-actions');
  actions.append(exportButton, importButton, fileInput);

  const intro = h('p');
  intro.append(
    'Your plots are private: only a browser with their keys opens them. A shared plot is public: anyone with its link can open it, and only this list can delete it. Export the lists to keep them if you clear your browser’s data, and import them in another browser. ',
    Object.assign(h('a', 'Privacy'), { href: privacyHref() }),
    ' says what the site keeps.'
  );
  el.replaceChildren(
    h('h1', 'Saved plots'),
    intro,
    actions,
    status,
    h('h2', 'Your plots'),
    docList,
    h('h2', 'Shared plots'),
    list
  );

  const empty = (text: string) => {
    const p = h('p', undefined, 'saved-empty');
    p.append(
      SHARING ? text : 'This site does not save plots. ',
      ...(SHARING ? [Object.assign(h('a', 'editor'), { href: editorHref() }), '.'] : [])
    );
    return p;
  };

  function show(): void {
    const plots = read();
    const docs = readDocs();
    exportButton.disabled = plots.length + docs.length === 0;
    docList.replaceChildren(...docs.map(docItem));
    if (docs.length === 0) docList.replaceChildren(empty('None yet. Save a plot from the '));
    list.replaceChildren(...plots.map(item));
    if (plots.length === 0) list.replaceChildren(empty('None yet. Share a plot from the '));
  }

  /** A card: the thumbnails of `thumb`, the title, linking to `to`. */
  function card(to: string, thumb: string, title: string): HTMLElement {
    const a = h('a', undefined, 'card');
    a.href = to;
    const thumbs = new Map([
      [
        thumb,
        {
          light: href(`/thumbs/${thumb}.light.webp`),
          dark: href(`/thumbs/${thumb}.dark.webp`),
        },
      ],
    ]);
    const asExample = { slug: thumb, meta: { title } } as Example;
    const frame = thumbnailFrame(doc, asExample, thumbs);
    // A thumbnail is drawn a few seconds after a save: until then, an empty frame.
    for (const img of frame.querySelectorAll('img'))
      img.addEventListener('error', () => img.remove(), { once: true });
    a.append(frame, h('span', title, 'title'));
    return a;
  }

  function date(iso: string): HTMLElement {
    const when = h('time', new Date(iso).toLocaleDateString(), 'saved-date');
    when.dateTime = iso;
    return when;
  }

  function docItem(item: SavedDoc): HTMLElement {
    const li = h('li', undefined, 'saved-plot');
    const row = h('div', undefined, 'saved-row');
    row.append(
      date(item.savedAt),
      button('Delete', () => void removeDoc(item))
    );
    li.append(card(docHref(item.id), item.thumb, item.title), row);
    return li;
  }

  function item(plot: SavedPlot): HTMLElement {
    const li = h('li', undefined, 'saved-plot');
    const link = `${win?.location.origin ?? ''}${sharedHref(plot.id)}`;
    const row = h('div', undefined, 'saved-row');
    row.append(
      date(plot.savedAt),
      button('Copy link', () => {
        void win?.navigator.clipboard?.writeText(link).then(
          () => (status.textContent = `Copied the link to “${plot.title}”.`),
          () => (status.textContent = 'Copy failed.')
        );
      }),
      button('Delete', () => void remove(plot))
    );
    // A shared plot's id is the hash of its content, which names its thumbnails.
    li.append(card(sharedHref(plot.id), plot.id, plot.title), row);
    return li;
  }

  async function removeDoc(item: SavedDoc): Promise<void> {
    const sure = await ask(doc, {
      title: 'Delete this plot?',
      text: `“${item.title}” will be deleted from the site, for every browser that holds its key. Plots you shared from it stay until you delete them too.`,
      choices: [
        { label: 'Cancel', value: false },
        { label: 'Delete', value: true, primary: true },
      ],
      cancel: false,
    });
    if (!sure) return;
    status.textContent = 'Deleting…';
    const { error } = await deleteDoc(item);
    if (error) {
      status.textContent = error;
      return;
    }
    writeDocs(readDocs().filter(d => d.id !== item.id));
    status.textContent = `Deleted “${item.title}”.`;
    show();
  }

  async function remove(plot: SavedPlot): Promise<void> {
    const sure = await ask(doc, {
      title: 'Delete this shared plot?',
      text: `“${plot.title}” will be removed from the site: its link will stop working for everyone, unless someone else shared the same plot.`,
      choices: [
        { label: 'Cancel', value: false },
        { label: 'Delete', value: true, primary: true },
      ],
      cancel: false,
    });
    if (!sure) return;
    status.textContent = 'Deleting…';
    const { error } = await deletePlot(plot);
    if (error) {
      status.textContent = error;
      return;
    }
    write(read().filter(p => p.id !== plot.id));
    status.textContent = `Deleted “${plot.title}”.`;
    show();
  }

  show();
  // Another tab saved or deleted one.
  const onStorage = (e: StorageEvent) => {
    if (e.key === SAVED_KEY || e.key === DOCS_KEY) show();
  };
  win?.addEventListener('storage', onStorage);
  return () => win?.removeEventListener('storage', onStorage);
}
