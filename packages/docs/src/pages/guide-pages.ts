/**
 * The guide's pages (D23 A2 G1, ticket 0833): `guide/*.md`, each with
 * its figures. Only `corpus.ts` imports this module, and only
 * dynamically, so the guide is one chunk of its own that a reader of
 * the gallery never downloads.
 */
import { loadGuidePage, type GuidePage } from '../examples/guide.js';

const files = import.meta.glob(['../../guide/*.md', '!../../guide/README.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const guidePages: GuidePage[] = [];
export const guideErrors: Error[] = [];

for (const [path, text] of Object.entries(files)) {
  try {
    guidePages.push(loadGuidePage(path.replace(/^(\.\.\/)+/, ''), text));
  } catch (e) {
    guideErrors.push(e instanceof Error ? e : new Error(String(e)));
  }
}
