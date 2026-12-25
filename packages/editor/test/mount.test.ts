/**
 * The cells editor on a page, in a stand-in for the browser's DOM: what it
 * leaves behind when it is destroyed. How it looks and what its keys do is
 * checked in a browser (`test:editor-layout`).
 */
import test from 'tape';
import { Window } from 'happy-dom';
import { createCellsEditor, mountCellsEditor } from '../src/main.js';

/** The listeners on `target` now, by type, as they are added, removed and aborted. */
function countListeners(target: EventTarget): () => string[] {
  const live = new Set<{ type: string; fn: unknown; capture: boolean }>();
  const captures = (o: unknown) =>
    typeof o === 'object' && o !== null ? Boolean((o as { capture?: boolean }).capture) : !!o;
  const { addEventListener, removeEventListener } = target;
  target.addEventListener = function (type: string, fn: never, o?: AddEventListenerOptions) {
    const entry = { type, fn, capture: captures(o) };
    live.add(entry);
    o?.signal?.addEventListener('abort', () => live.delete(entry));
    addEventListener.call(target, type, fn, o);
  } as typeof target.addEventListener;
  target.removeEventListener = function (type: string, fn: never, o?: EventListenerOptions) {
    for (const e of live)
      if (e.type === type && e.fn === fn && e.capture === captures(o)) live.delete(e);
    removeEventListener.call(target, type, fn, o);
  } as typeof target.removeEventListener;
  return () => [...live].map(e => e.type).sort();
}

function page() {
  const window = new Window();
  const document = window.document as unknown as Document;
  const listeners = countListeners(document);
  const host = document.createElement('div');
  const viewer = document.createElement('div');
  document.body.append(viewer, host);
  const onViewer = countListeners(viewer);
  const editor = createCellsEditor({
    definition: {
      cells: [
        { id: 'k', value: 'k := 3', slider: { min: 0, max: 5 } },
        { id: 'n', text: 'A note' },
        { folder: 'F', cells: [{ id: 'w', value: 'y = k * x' }] },
      ],
    },
    debounce: 0,
  });
  const mounted = mountCellsEditor(host, editor, { viewer, ownsPageKeys: true });
  const row = (id: string) => host.querySelector(`[data-cell-id="${id}"]`) as HTMLElement;
  const send = (el: Element, type: 'KeyboardEvent' | 'PointerEvent', name: string, init: object) =>
    el.dispatchEvent(
      new window[type](name, { bubbles: true, cancelable: true, ...init }) as unknown as Event
    );
  return { document, host, viewer, listeners, onViewer, editor, mounted, row, send };
}

test('mounted editor: destroyed, it leaves no listener and no element', t => {
  const p = page();
  const idle = p.listeners();
  t.ok(idle.includes('keydown') && idle.includes('mouseup'), 'it listens to the document');
  t.equal(p.onViewer().length, 1, 'and to the plot');
  p.mounted.destroy();
  t.deepEqual(p.listeners(), []);
  t.deepEqual(p.onViewer(), []);
  t.equal(p.host.childElementCount, 0);
  t.end();
});

/** What is under way, and how it begins. */
const underWay: [string, (p: ReturnType<typeof page>) => void][] = [
  [
    'the question before a deletion',
    p => (p.row('k').querySelector('.cell-delete') as HTMLElement).click(),
  ],
  [
    'Enter held down after it',
    p => {
      (p.row('k').querySelector('.cell-delete') as HTMLElement).click();
      p.send(p.row('k'), 'KeyboardEvent', 'keydown', { key: 'Enter' });
    },
  ],
  [
    'the inserter opened by a key',
    p => p.send(p.row('k').querySelector('.cell-kind')!, 'KeyboardEvent', 'keydown', { key: 'o' }),
  ],
  [
    'a drag',
    p =>
      p.send(p.row('k').querySelector('.cell-kind')!, 'PointerEvent', 'pointerdown', {
        button: 0,
        isPrimary: true,
        pointerId: 1,
      }),
  ],
];
for (const [what, begin] of underWay)
  test(`mounted editor: destroyed during ${what}, it leaves no listener`, t => {
    const p = page();
    const idle = p.listeners().length;
    begin(p);
    t.ok(p.listeners().length > idle, 'it listens for more meanwhile');
    p.mounted.destroy();
    t.deepEqual(p.listeners(), []);
    t.end();
  });
