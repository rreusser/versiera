/**
 * A plot carried in a link (ticket 2876): `/editor#plot=<payload>`, the
 * definition's JSON, deflated, in base64url. A browser does not send the
 * part of an address after `#`, so the site's server never sees the plot.
 * `mcp/src/open.ts` writes such links.
 */

import { MAX_DEFINITION_BYTES, definitionShapeError } from '@versiera/plot/internals';

const PREFIX = '#plot=';

/** The payload of an address's hash, or `null` when it carries no plot. */
export function plotPayload(hash: string): string | null {
  return hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : null;
}

/** The definition in `payload`; rejects when it is not one. */
export async function readPlotPayload(payload: string): Promise<Record<string, unknown>> {
  const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  const reader = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // Stopped as it inflates: a short link can hold a very long text.
    if (size > MAX_DEFINITION_BYTES) {
      await reader.cancel();
      throw new Error('the plot in the link is too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  const definition = JSON.parse(text + decoder.decode()) as unknown;
  // The same check as a save (`infra/api/plots.ts`): a plot with mistakes still opens.
  const wrong = definitionShapeError(definition);
  if (wrong !== null) throw new Error(`the link does not hold a definition: ${wrong}`);
  return definition as Record<string, unknown>;
}
