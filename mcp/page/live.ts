/**
 * The live page (ticket 2877): a file's plot and its editor. `src/live.ts`
 * serves it, sends the file and each change to it, takes edits back, and
 * hears what is on screen.
 */
import { Plot } from '@versiera/plot';
import { editorSupport } from '@versiera/plot/editor-support';
import { attachEditor } from '@versiera/editor';
import '@versiera/editor/style.css';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { createTexTypesetter } from '@versiera/tex';
import { formatDefinition } from '../../packages/docs/src/dev-save.ts';
import { setNoteMarkdown, typesetStatement } from '../../packages/docs/src/markdown.ts';
import { editKey } from '../../packages/docs/src/pages/edited.ts';
import type { LiveState } from '../src/live-state.ts';
import { keepMoved, toSave, withoutEmpty } from './live-merge.ts';

type Json = Record<string, unknown>;
interface FileNow {
  version: string;
  text: string;
}

const SAVE_MS = 600;
const REPORT_MS = 150;
const byId = (id: string) => document.getElementById(id)!;
const status = byId('status');
const notice = byId('notice');
const viewer = byId('plot');
const api = `api/${encodeURIComponent(new URLSearchParams(location.search).get('plot') ?? '')}`;
let site = '';

const libraries = [createExtendedLibrary()];
const plot = await Plot.create(viewer, {
  libraries,
  tex: createTexTypesetter(),
  colorScheme: 'auto',
  editorLink: false,
});
const editor = attachEditor(byId('editor'), plot, {
  support: editorSupport(plot, { libraries }),
  timeBar: byId('time'),
  viewer,
  typeset: typesetStatement,
  renderNote: setNoteMarkdown,
  docsHref: ({ page, id }) => `${site}/${page}?s=${encodeURIComponent(id)}`,
  onChange: () => changed(),
});

/** The file as last read or saved; what the page saves is a change to this. */
let file: { version: string; definition: Json } | null = null;
/** The cells as the editor read `file`, to tell an edit from a value moved. */
let base: Json = {};
/** The file as it is now, while the person has edits of their own to choose about. */
let theirs: FileNow | null = null;
let saving = false;
let loading = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * What the plot shows, as a definition with the view as written. The cells
 * are the plot's, not the editor's: a statement being typed is the editor's
 * alone until Shift+Enter or a click elsewhere.
 */
const onScreen = (): Json => ({
  ...(editor.cells.definition() as unknown as Json),
  cells: plot.snapshot().cells ?? [],
});
/** The same without the cells nothing is written in yet, which are no edit. */
const written = () => withoutEmpty(onScreen());
const edited = () => file !== null && editKey(written()) !== editKey(base);

function say(text: string, choices: Record<string, () => void> = {}): void {
  notice.replaceChildren(text);
  notice.hidden = text === '';
  for (const [label, act] of Object.entries(choices)) {
    const button = Object.assign(document.createElement('button'), { textContent: label });
    button.addEventListener('click', act);
    notice.append(button);
  }
}

/** Put the file in the editor and the plot, which keep the view and the values moved. */
function show(now: FileNow, keep = true): void {
  let definition: Json;
  try {
    const value: unknown = JSON.parse(now.text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error();
    definition = value as Json;
  } catch {
    say('The file is not a plot’s JSON right now. This is the last version that was.');
    return;
  }
  const moved = keep && file ? keepMoved(base, written(), definition) : definition;
  loading = true;
  const why = editor.load(definition);
  if (why === null) base = structuredClone(written());
  if (why === null && moved !== definition) editor.load(moved);
  loading = false;
  if (why !== null) {
    say(`The editor can’t show the file: ${why}.`);
    return;
  }
  file = { version: now.version, definition };
  theirs = null;
  say('');
  status.textContent = 'In step with the file';
  report();
}

/** The file is `now`: show it, unless that would lose an edit. */
function arrived(now: FileNow): void {
  if (now.version === file?.version) {
    // What this page has: its own save, or a change that was taken back.
    theirs = null;
    say('');
    if (edited()) saveTimer = setTimeout(() => void save(), SAVE_MS);
    return;
  }
  // What is being typed counts as an edit.
  if (file) editor.cells.flush();
  if (!edited()) {
    show(now);
    return;
  }
  theirs = now;
  clearTimeout(saveTimer);
  status.textContent = 'Your edits are not saved';
  say('The file changed while you were editing.', {
    'Use the file': () => show(theirs ?? now, false),
    'Keep mine': () => {
      if (!file) return;
      // Saved over the version the person was told about, not a later one.
      file = { ...file, version: (theirs ?? now).version };
      theirs = null;
      say('');
      void save();
    },
  });
  report();
}

async function save(): Promise<void> {
  clearTimeout(saveTimer);
  if (saving || theirs || !file || !edited()) return;
  saving = true;
  status.textContent = 'Saving…';
  const cells = structuredClone(written());
  const definition = toSave(file.definition, cells);
  const text = `${formatDefinition(definition, { keepVersion: true })}\n`;
  try {
    const res = await fetch(api, {
      method: 'PUT',
      body: JSON.stringify({ base: file.version, text }),
    });
    // 409: the file changed first, and its new version is on its way here.
    if (res.ok) {
      file = { version: ((await res.json()) as { version: string }).version, definition };
      base = cells;
      status.textContent = 'Saved to the file';
    } else if (res.status !== 409) status.textContent = 'Not saved: the file could not be written';
  } catch {
    status.textContent = 'Not saved';
  }
  saving = false;
  // Edited again meanwhile.
  if (edited()) saveTimer = setTimeout(() => void save(), SAVE_MS);
}

function changed(): void {
  if (loading) return;
  report();
  clearTimeout(saveTimer);
  if (!theirs && edited()) {
    status.textContent = 'Editing…';
    saveTimer = setTimeout(() => void save(), SAVE_MS);
  }
}

// --- What is on screen, for `look` -------------------------------------------
let reportTimer: ReturnType<typeof setTimeout> | undefined;
let hit: { cellId: string; member: number; point?: unknown; value?: unknown } | null = null;

function state(): LiveState {
  const selection = plot.selection();
  const index = selection ? plot.cellIds().indexOf(selection.cellId) : -1;
  const at = hit?.cellId === selection?.cellId && hit?.member === selection?.member ? hit : null;
  const { width, height } = viewer.getBoundingClientRect();
  return {
    definition: { ...onScreen(), view: plot.getView() },
    selected:
      selection && index >= 0
        ? {
            index,
            member: selection.member,
            ...(at?.point === undefined ? {} : { point: at.point }),
            ...(at?.value === undefined ? {} : { value: at.value }),
          }
        : null,
    width,
    height,
    colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    time: plot.currentTime,
    conflict: theirs !== null,
  };
}

/** Say what is on screen, at most every `REPORT_MS`; the last change is always said. */
function report(): void {
  reportTimer ??= setTimeout(() => {
    reportTimer = undefined;
    if (file) void fetch(api, { method: 'POST', body: JSON.stringify(state()) }).catch(() => {});
  }, REPORT_MS);
}
plot.on('view', report);
plot.on('value', report);
plot.on('time', report);
plot.on('select', selection => {
  hit = selection;
  report();
});

// --- The file ------------------------------------------------------------------
const events = new EventSource(api);
events.addEventListener('about', e => {
  const about = JSON.parse((e as MessageEvent<string>).data) as {
    name: string;
    path: string;
    site: string;
  };
  site = about.site;
  document.title = about.name;
  byId('name').textContent = about.name;
  byId('name').title = about.path;
});
events.addEventListener('message', e => {
  const now = JSON.parse((e as MessageEvent<string>).data) as FileNow;
  // While a save is on its way, this may be that save: look once it is done.
  const take = () => (saving ? setTimeout(take, 20) : arrived(now));
  take();
});
events.addEventListener('error', () => {
  status.textContent = 'Not connected: the session has ended, and edits here are not saved';
});
// Closing the tab within the save delay.
window.addEventListener('beforeunload', e => {
  editor.cells.flush();
  if (edited()) e.preventDefault();
});
