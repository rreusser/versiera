/**
 * A saved document, `/d/<id>` (ticket 2666): a plot its author keeps
 * editing, opened with the key this browser holds, in the editor page's
 * layout. Save writes into it; Share publishes a copy as it is now. A
 * browser without the key cannot open it.
 */
import { formatDefinition } from '../dev-save.js';
import { titleOf, type Example } from '../examples/load.js';
import { ask } from './dialog.js';
import { definitionKey } from './edited.js';
import { renderExample, type EditState } from './example.js';
import { load, storage } from './full-bleed.js';
import { setLeaveGuard } from './leave-guard.js';
import { savedHref } from './routes.js';
import { DOCS_KEY, parseDocs, readDoc, updateDoc, type SavedDoc } from './saved-plots.js';
import { keepDoc, shareDefinition } from './share.js';

/** The document `id` in this browser's list, if it holds its key. */
export function findDoc(doc: Document, id: string): SavedDoc | undefined {
  return (parseDocs(load(storage(doc.defaultView), DOCS_KEY)) ?? []).find(d => d.id === id);
}

function message(el: HTMLElement, text: string): void {
  const doc = el.ownerDocument;
  const p = Object.assign(doc.createElement('p'), { textContent: `${text} ` });
  p.append(
    Object.assign(doc.createElement('a'), { href: savedHref(), textContent: 'Saved plots' })
  );
  el.replaceChildren(p);
}

/**
 * Render document `id` into `el`; returns a teardown function. Until it
 * has loaded, and when it cannot be opened, the page says so.
 */
export function renderDoc(el: HTMLElement, id: string): () => void {
  const doc = el.ownerDocument;
  let torn = false;
  let teardown: (() => void) | null = null;
  const item = findDoc(doc, id);
  if (!item) {
    message(
      el,
      'This browser does not hold this plot. A saved plot opens only in a browser that has its key: export your saved plots from the browser that saved it, and import them here.'
    );
    return () => {};
  }
  el.replaceChildren();
  void readDoc(item).then(
    definition => {
      if (torn) return;
      if (definition === null) {
        message(el, 'This plot was deleted, or this browser’s key no longer opens it.');
        return;
      }
      teardown = show(el, item, definition);
    },
    (e: unknown) => {
      console.error(e);
      if (!torn) message(el, 'This plot could not be loaded: the site could not be reached.');
    }
  );
  return () => {
    torn = true;
    teardown?.();
  };
}

function show(el: HTMLElement, item: SavedDoc, definition: unknown): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  let current = item;
  doc.title = `${current.title} · Versiera`;
  const example: Example = {
    slug: `d/${item.id}`,
    meta: { title: titleOf(definition) ?? current.title, tags: [] },
    prose: '',
    definition,
    definitionText: formatDefinition(definition, { keepVersion: true }),
  };

  // Unsaved: the plot differs from the last save, sliders and view
  // included (a slider moved is saved too). Compared as text, not by
  // counting edit events: setting up reports the state it starts from.
  let savedKey = definitionKey(definition);
  let read: (() => EditState) | null = null;
  let dirty = false;
  let saving = false;
  let button: HTMLButtonElement | null = null;
  const paint = () => {
    if (!button) return;
    button.textContent = saving ? 'Saving…' : dirty ? 'Save' : 'Saved';
    button.disabled = saving || !dirty;
  };
  const check = () => {
    if (!read) {
      paint();
      return;
    }
    let key: string;
    try {
      key = definitionKey(JSON.parse(read().text) as unknown);
    } catch {
      key = ''; // JSON being typed: not what was saved
    }
    dirty = key !== savedKey;
    paint();
  };
  const onEdit = (next: () => EditState) => {
    read = next;
    check();
  };
  const onSave = (next: unknown) => {
    if (saving) return;
    saving = true;
    paint();
    void updateDoc(current, next).then(async result => {
      saving = false;
      if ('error' in result) {
        paint();
        await ask(doc, {
          title: 'Not saved',
          text: result.error,
          choices: [{ label: 'OK', value: true, primary: true }],
          cancel: true,
        });
        return;
      }
      current = result.doc;
      keepDoc(doc, current);
      doc.title = `${current.title} · Versiera`;
      savedKey = definitionKey(next);
      check();
    });
  };

  const teardownExample = renderExample(el, example, {
    bare: true,
    onEdit,
    onSave,
    onShare: (d: unknown) => void shareDefinition(doc, d),
  });
  button = doc.querySelector<HTMLButtonElement>('.site-header .save-button');
  check();
  const note = Object.assign(doc.createElement('p'), {
    className: 'newcomer doc-note',
    textContent:
      'Saved privately: only a browser with this plot’s key opens it. Share publishes a copy, as it is now.',
  });
  el.querySelector('.editor-pane')?.prepend(note);

  // Leaving with unsaved changes: the browser's prompt on a closed or
  // reloaded tab, the site's dialog on a link within the site.
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
  };
  win?.addEventListener('beforeunload', onBeforeUnload);
  const offLeave = setLeaveGuard(() =>
    dirty
      ? ask(doc, {
          title: 'Leave without saving?',
          text: 'You changed this plot since you last saved it. Leaving discards the changes.',
          cancel: false,
          choices: [
            { label: 'Leave', value: true },
            { label: 'Stay', value: false, primary: true },
          ],
        })
      : Promise.resolve(true)
  );
  return () => {
    offLeave();
    win?.removeEventListener('beforeunload', onBeforeUnload);
    teardownExample();
  };
}
