/**
 * Where a reader's own page loads the library from (tickets 2116, 2873):
 * the version `release/versiera` builds, from npm through unpkg.
 * A guide page writes the tokens, and `loadGuidePage` puts the values
 * in. `npm run release` writes the version to `bundle.json`, a copy of what
 * the bundle's manifest says, since `release/` is not in the public mirror.
 */
import manifest from './bundle.json';

export const LIBRARY_VERSION: string = manifest.version;

/** The folder of that version: its modules are in `esm/`. */
export const LIBRARY_URL = `https://unpkg.com/${manifest.name}@${LIBRARY_VERSION}`;

/** A page's text with `%LIBRARY_URL%` and `%LIBRARY_VERSION%` filled in. */
export function withLibraryUrl(text: string): string {
  return text
    .replaceAll('%LIBRARY_URL%', LIBRARY_URL)
    .replaceAll('%LIBRARY_VERSION%', LIBRARY_VERSION);
}
