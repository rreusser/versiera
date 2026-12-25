/**
 * Share and Save (tickets 2632, 2666): the dialogs around `savePlot` and
 * `createDoc`. Share asks first, publishes a snapshot, keeps it in the
 * reader's list and shows its link. Save creates a private document and
 * opens it, where Save writes in place from then on.
 */
import { ask } from './dialog.js';
import { load, save, storage } from './full-bleed.js';
import { docHref, navigate, privacyHref, savedHref, sharedHref } from './routes.js';
import {
  DOCS_KEY,
  SAVED_KEY,
  addSaved,
  createDoc,
  parseDocs,
  parseSaved,
  putDoc,
  savePlot,
  type SavedDoc,
} from './saved-plots.js';

function sorry(doc: Document, title: string, text: string): Promise<unknown> {
  return ask(doc, {
    title,
    text,
    choices: [{ label: 'OK', value: true, primary: true }],
    cancel: true,
  });
}

/** Keep `item` in this browser's list of documents. */
export function keepDoc(doc: Document, item: SavedDoc): void {
  const store = storage(doc.defaultView);
  save(store, DOCS_KEY, JSON.stringify(putDoc(parseDocs(load(store, DOCS_KEY)) ?? [], item)));
}

/**
 * Save `definition` as a new document of the reader's own and open it:
 * from the editor, or a copy of someone's shared plot.
 */
export async function saveAsDocument(doc: Document, definition: unknown): Promise<void> {
  const created = await createDoc(definition);
  if ('error' in created) {
    await sorry(doc, 'Not saved', created.error);
    return;
  }
  keepDoc(doc, created.doc);
  if (doc.defaultView) navigate(docHref(created.doc.id), doc.defaultView);
}

/** Publish `definition` as a snapshot and show its link, asking first. */
export async function shareDefinition(doc: Document, definition: unknown): Promise<void> {
  const go = await ask(doc, {
    title: 'Share',
    text: 'Sharing publishes this plot as it is now: anyone with its link can open it, so leave out anything you would not post publicly. The link always shows this version, whatever you change later. Nothing else about you is sent. This browser keeps the link in your saved plots, from which you can delete it.',
    link: { href: privacyHref(), text: 'Privacy: what is kept, and for how long' },
    choices: [
      { label: 'Cancel', value: false },
      { label: 'Share', value: true, primary: true },
    ],
    cancel: false,
  });
  if (!go) return;
  const saved = await savePlot(definition);
  if ('error' in saved) {
    await sorry(doc, 'Not shared', saved.error.replace(/^Not saved/, 'Not shared'));
    return;
  }
  const store = storage(doc.defaultView);
  save(
    store,
    SAVED_KEY,
    JSON.stringify(addSaved(parseSaved(load(store, SAVED_KEY)) ?? [], saved.plot))
  );
  const link = `${doc.defaultView?.location.origin ?? ''}${sharedHref(saved.plot.id)}`;
  const next = await ask<'done' | 'list'>(doc, {
    title: 'Shared',
    text: link,
    choices: [
      { label: 'Saved plots', value: 'list', start: true },
      {
        label: 'Copy link',
        run: () =>
          doc.defaultView?.navigator.clipboard?.writeText(link).then(
            () => 'Copied',
            () => 'Copy failed'
          ) ?? 'Clipboard unavailable',
      },
      { label: 'Done', value: 'done', primary: true },
    ],
    cancel: 'done',
  });
  if (next === 'list' && doc.defaultView) navigate(savedHref(), doc.defaultView);
}
