/**
 * A shared plot, `/p/<id>` (ticket 2631): a plot someone saved, read
 * from `/plots/<id>.json` and shown as an example is, with its editor.
 * Edits stay on the page; Open in editor takes them to the editor page.
 * The server gives the page link-preview tags; this is what a reader's
 * browser shows.
 */
import { titleOf, type Example } from '../examples/load.js';
import { formatDefinition } from '../dev-save.js';
import { href } from './routes.js';

/** A saved plot's id: 22 base64url characters. */
const ID = /^[A-Za-z0-9_-]{22}$/;

/** Where a saved plot's definition is served. */
export function sharedPlotUrl(id: string): string {
  return href(`/plots/${id}.json`);
}

/**
 * The saved plot `id` as an example, or `null` when there is none:
 * a malformed id, a 404 or a body that is not a definition. Another
 * failure (the network) throws.
 */
export async function loadSharedPlot(
  id: string,
  fetchFn: typeof fetch = fetch
): Promise<Example | null> {
  if (!ID.test(id)) return null;
  const response = await fetchFn(sharedPlotUrl(id));
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) throw new Error(`${sharedPlotUrl(id)}: ${response.status}`);
  let definition: unknown;
  try {
    definition = await response.json();
  } catch {
    return null;
  }
  if (typeof definition !== 'object' || definition === null || Array.isArray(definition))
    return null;
  return {
    slug: `p/${id}`,
    meta: { title: titleOf(definition) ?? 'A shared plot', tags: [] },
    prose: '',
    definition,
    definitionText: formatDefinition(definition, { keepVersion: true }),
  };
}
