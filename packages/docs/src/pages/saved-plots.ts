/**
 * Saved plots (tickets 2632, 2666), through the site's API, and the
 * reader's lists of them in `localStorage`. Free of the DOM so it can be
 * tested; `share.ts`, `doc.ts` and `saved.ts` are the dialogs and pages.
 *
 * - A **document** is a plot its author keeps editing: Save creates
 *   one, and saves into it from then on. It is private: only a browser
 *   that holds its key (this one, or one the list was imported into)
 *   can open it.
 * - A **shared plot** is a public snapshot: Share publishes the plot as
 *   it is, and its link always shows that. This list keeps its delete
 *   tokens.
 */
import { titleOf } from '../examples/load.js';
import { href } from './routes.js';

/**
 * Whether this build of the site can save plots: the AWS deploy sets
 * `VITE_DOCS_SHARING=1`; GitHub Pages and the dev server have no API.
 */
export const SHARING: boolean =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_DOCS_SHARING === '1';

/** The shared plots' list. */
export const SAVED_KEY = 'versiera-docs-saved-plots';
/** The documents' list (ticket 2666). */
export const DOCS_KEY = 'versiera-docs-documents';

/** A plot the reader shared. */
export interface SavedPlot {
  id: string;
  /**
   * The delete tokens of each save of it: saving the same plot twice
   * makes the reader its owner twice, and a delete sends them all.
   */
  tokens: string[];
  title: string;
  /** ISO 8601. */
  savedAt: string;
}

const ID = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function isSaved(value: unknown): value is SavedPlot {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    ID.test(v.id) &&
    Array.isArray(v.tokens) &&
    v.tokens.length > 0 &&
    v.tokens.every(t => typeof t === 'string' && TOKEN.test(t)) &&
    typeof v.title === 'string' &&
    typeof v.savedAt === 'string'
  );
}

/**
 * The saved plots in `text` (what is stored, or an exported file),
 * newest first; what is not a saved plot is dropped. `null` when the
 * text is not a list at all.
 */
export function parseSaved(text: string | null): SavedPlot[] | null {
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value === 'object' && value !== null && 'plots' in value)
    value = (value as { plots: unknown }).plots;
  if (!Array.isArray(value)) return null;
  return value.filter(isSaved).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/**
 * `list` with `plot` added: a plot already there gains its tokens and
 * moves to the top with the newer time and title.
 */
export function addSaved(list: readonly SavedPlot[], plot: SavedPlot): SavedPlot[] {
  const old = list.find(p => p.id === plot.id);
  const merged: SavedPlot = old
    ? {
        ...plot,
        tokens: [...new Set([...old.tokens, ...plot.tokens])],
        savedAt: plot.savedAt > old.savedAt ? plot.savedAt : old.savedAt,
      }
    : plot;
  return [merged, ...list.filter(p => p.id !== plot.id)].sort((a, b) =>
    b.savedAt.localeCompare(a.savedAt)
  );
}

/** Every plot of `incoming` added to `list` (an import). */
export function mergeSaved(
  list: readonly SavedPlot[],
  incoming: readonly SavedPlot[]
): SavedPlot[] {
  return incoming.reduce<SavedPlot[]>((acc, p) => addSaved(acc, p), [...list]);
}

/** A document the reader saved (ticket 2666). */
export interface SavedDoc {
  id: string;
  /** What opens it: whoever holds this can read, change and delete it. */
  key: string;
  title: string;
  /** ISO 8601, of the last save. */
  savedAt: string;
  /** The name of its thumbnails, the hash of what it holds. */
  thumb: string;
}

function isDoc(value: unknown): value is SavedDoc {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    ID.test(v.id) &&
    typeof v.key === 'string' &&
    TOKEN.test(v.key) &&
    typeof v.title === 'string' &&
    typeof v.savedAt === 'string' &&
    typeof v.thumb === 'string' &&
    ID.test(v.thumb)
  );
}

/**
 * The documents in `text` (what is stored, or an exported file), last
 * saved first; what is not a document is dropped. `null` when the text
 * is not a list at all.
 */
export function parseDocs(text: string | null): SavedDoc[] | null {
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value))
    value = 'docs' in value ? (value as { docs: unknown }).docs : [];
  if (!Array.isArray(value)) return null;
  return value.filter(isDoc).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

/** `list` with `item` in place of the document with its id, at the top when it is the newest. */
export function putDoc(list: readonly SavedDoc[], item: SavedDoc): SavedDoc[] {
  const old = list.find(d => d.id === item.id);
  const newer = !old || item.savedAt >= old.savedAt ? item : old;
  return [newer, ...list.filter(d => d.id !== item.id)].sort((a, b) =>
    b.savedAt.localeCompare(a.savedAt)
  );
}

/** Every document of `incoming` put in `list` (an import); the later save of each wins. */
export function mergeDocs(list: readonly SavedDoc[], incoming: readonly SavedDoc[]): SavedDoc[] {
  return incoming.reduce<SavedDoc[]>((acc, d) => putDoc(acc, d), [...list]);
}

/** The text of an export: both lists, with a note of what it is. */
export function exportSaved(list: readonly SavedPlot[], docs: readonly SavedDoc[] = []): string {
  return `${JSON.stringify({ saved: 'versiera plots', plots: list, docs }, null, 2)}\n`;
}

/**
 * A name for a plot in the list: its title (its first note's heading),
 * else its first expression that is not a slider's.
 */
export function plotTitle(definition: unknown): string {
  const title = titleOf(definition);
  if (title) return title;
  const cells = (definition as { cells?: unknown } | null)?.cells;
  const values = Array.isArray(cells)
    ? cells.filter(
        (c): c is { value: string; slider?: unknown } =>
          typeof c === 'object' &&
          c !== null &&
          typeof (c as { value?: unknown }).value === 'string'
      )
    : [];
  const value = (values.find(c => c.slider === undefined) ?? values[0])?.value;
  if (!value) return 'Untitled plot';
  return value.length > 60 ? `${value.slice(0, 59)}…` : value;
}

/** Where the API is. */
export const apiUrl = (path: string): string => href(`/api/${path}`);

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function errorOf(response: Response, not = 'Not saved'): Promise<string> {
  if (response.status === 429) return 'Too many requests from here: try again in a few minutes.';
  if (response.status === 413) return 'This plot is too large to save.';
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === 'string') return `${not}: ${body.error}.`;
  } catch {
    // Not the API's JSON.
  }
  return `${not}: the server answered ${response.status}.`;
}

/** Send `definition` as a request's body, with the SHA-256 CloudFront signs the request with. */
async function withBody(definition: unknown, init: RequestInit): Promise<RequestInit> {
  const body = JSON.stringify(definition);
  return {
    ...init,
    headers: {
      ...(init.headers as Record<string, string>),
      'content-type': 'application/json',
      'x-amz-content-sha256': await sha256Hex(body),
    },
    body,
  };
}

/**
 * Save `definition`; the saved plot to keep, or why it was not saved.
 * The body's SHA-256 goes with it: CloudFront signs the request to the
 * API with it.
 */
export async function savePlot(
  definition: unknown,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date()
): Promise<{ plot: SavedPlot } | { error: string }> {
  let response: Response;
  try {
    response = await fetchFn(apiUrl('plots'), await withBody(definition, { method: 'POST' }));
  } catch {
    return { error: 'Not saved: the site could not be reached.' };
  }
  if (!response.ok) return { error: await errorOf(response) };
  const { id, deleteToken } = (await response.json()) as { id: string; deleteToken: string };
  return {
    plot: {
      id,
      tokens: [deleteToken],
      title: plotTitle(definition),
      savedAt: now().toISOString(),
    },
  };
}

/**
 * Delete a saved plot with each of its tokens. Done when every token
 * was accepted or refused as no longer an owner (a plot already gone);
 * otherwise why not.
 */
export async function deletePlot(
  plot: SavedPlot,
  fetchFn: typeof fetch = fetch
): Promise<{ error?: string }> {
  for (const token of plot.tokens) {
    let response: Response;
    try {
      response = await fetchFn(apiUrl(`plots/${plot.id}`), {
        method: 'DELETE',
        headers: { 'x-delete-token': token },
      });
    } catch {
      return { error: 'Not deleted: the site could not be reached.' };
    }
    if (response.status === 429) return { error: 'Too many requests: try again in a few minutes.' };
    if (!response.ok && response.status !== 401)
      return { error: `Not deleted: the server answered ${response.status}.` };
  }
  return {};
}

/**
 * Save `definition` as a new document (ticket 2666); the document to
 * keep, or why it was not saved.
 */
export async function createDoc(
  definition: unknown,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date()
): Promise<{ doc: SavedDoc } | { error: string }> {
  let response: Response;
  try {
    response = await fetchFn(apiUrl('docs'), await withBody(definition, { method: 'POST' }));
  } catch {
    return { error: 'Not saved: the site could not be reached.' };
  }
  if (!response.ok) return { error: await errorOf(response) };
  const { id, key, thumb } = (await response.json()) as { id: string; key: string; thumb: string };
  return {
    doc: { id, key, thumb, title: plotTitle(definition), savedAt: now().toISOString() },
  };
}

/** Save `definition` into document `doc`; the document as it now is, or why not. */
export async function updateDoc(
  doc: SavedDoc,
  definition: unknown,
  fetchFn: typeof fetch = fetch,
  now: () => Date = () => new Date()
): Promise<{ doc: SavedDoc } | { error: string }> {
  let response: Response;
  try {
    response = await fetchFn(
      apiUrl(`docs/${doc.id}`),
      await withBody(definition, { method: 'PUT', headers: { 'x-doc-key': doc.key } })
    );
  } catch {
    return { error: 'Not saved: the site could not be reached.' };
  }
  if (response.status === 401)
    return { error: 'Not saved: this plot was deleted, or this browser’s key no longer opens it.' };
  if (!response.ok) return { error: await errorOf(response) };
  const { thumb } = (await response.json()) as { thumb: string };
  return {
    doc: { ...doc, thumb, title: plotTitle(definition), savedAt: now().toISOString() },
  };
}

/**
 * Document `doc`'s definition; `null` when it is gone or its key no
 * longer opens it. Another failure (the network) throws.
 */
export async function readDoc(doc: SavedDoc, fetchFn: typeof fetch = fetch): Promise<unknown> {
  const response = await fetchFn(apiUrl(`docs/${doc.id}`), { headers: { 'x-doc-key': doc.key } });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`${apiUrl(`docs/${doc.id}`)}: ${response.status}`);
  return (await response.json()) as unknown;
}

/** Delete document `doc`. Done when it went or was gone already; otherwise why not. */
export async function deleteDoc(
  doc: SavedDoc,
  fetchFn: typeof fetch = fetch
): Promise<{ error?: string }> {
  let response: Response;
  try {
    response = await fetchFn(apiUrl(`docs/${doc.id}`), {
      method: 'DELETE',
      headers: { 'x-doc-key': doc.key },
    });
  } catch {
    return { error: 'Not deleted: the site could not be reached.' };
  }
  if (!response.ok && response.status !== 401)
    return { error: await errorOf(response, 'Not deleted') };
  return {};
}
