// Types for third-party-notices.mjs (ticket 1231), for the TypeScript
// configs that import it (packages/docs/vite.config.ts).

export interface NoticesPluginOptions {
  /** What the notices are for: a package name or "the … site". */
  name: string;
  /** The file's opening paragraph, one string per line. */
  intro?: string[];
  /** A one-line `/*!` comment naming THIRD_PARTY_NOTICES.txt. */
  banner?: string;
  /** The package being built (its own notices file is not included). */
  self?: string;
  /** Put the banner and Versiera's `/*!` notices at the top of each chunk, before minifying. */
  inline?: boolean;
  /** Write THIRD_PARTY_NOTICES.txt (default); `false` only banners the chunks, for a worker's build. */
  file?: boolean;
}

/** A Rollup/Vite plugin that writes THIRD_PARTY_NOTICES.txt for the bundle. */
export function noticesPlugin(options: NoticesPluginOptions): {
  name: string;
  enforce: 'post';
  [hook: string]: unknown;
};

export const NOTICES_FILE: 'THIRD_PARTY_NOTICES.txt';
