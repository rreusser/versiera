/**
 * The test fixtures (D23 A2 G1, ticket 0832): definitions in
 * `fixtures/` that pin behavior. Same format and loader as the
 * examples, never in the gallery. Only `corpus.ts` imports this module,
 * and only dynamically, so the fixtures are one chunk of their own that
 * a reader of the gallery never downloads.
 */
import { loadExample, type Example } from '../examples/load.js';

const files = import.meta.glob(['../../fixtures/*.md', '!../../fixtures/README.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const fixtures: Example[] = [];
export const fixtureErrors: Error[] = [];

for (const [path, text] of Object.entries(files)) {
  try {
    fixtures.push(loadExample(path.replace(/^(\.\.\/)+/, ''), text));
  } catch (e) {
    fixtureErrors.push(e instanceof Error ? e : new Error(String(e)));
  }
}
