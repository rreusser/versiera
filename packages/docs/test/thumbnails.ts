/**
 * Which gallery thumbnails are current (ticket 0571). Node only: it
 * reads the examples and the thumbnails directory.
 * The docs test (`thumbnails.test.ts`) fails on anything missing or
 * stale; `npm run thumbnails` (`image-test.ts --thumbnails`) renders
 * exactly the `missing` list and deletes the `stale` files.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExample, slugFromFile } from '../src/examples/load.js';
import { SITE_NAME } from '../src/examples/page-meta.js';
import {
  PREVIEW,
  THUMBNAIL,
  THUMBNAIL_THEMES,
  previewFile,
  thumbnailFile,
  type ThumbnailTheme,
} from '../src/examples/thumbnails.js';

const here = dirname(fileURLToPath(import.meta.url));
export const DOCS_DIR = join(here, '..');
export const EXAMPLES_DIR = join(DOCS_DIR, 'examples');
export const THUMBNAILS_DIR = join(DOCS_DIR, 'thumbnails');
export const PREVIEWS_DIR = join(DOCS_DIR, 'previews');

/**
 * 8 hex digits of SHA-256 over what a thumbnail shows: the example's
 * parsed definition, and its script when it has one, so a change to the
 * plot makes the thumbnail stale. How the file is laid out and its
 * frontmatter do not (ticket 2847): neither changes the picture. A
 * change to how the library draws it does not either (D23 A4: the gallery
 * has no baselines); `npm run thumbnails -- --all` redraws every one and
 * keeps the files whose picture did not move. The size and quality are in
 * it too, so changing them regenerates every file.
 */
export function thumbnailKey(source: string): string {
  return sourceKey(`${THUMBNAIL.width}x${THUMBNAIL.height}q${THUMBNAIL.quality}`, source);
}

/** A link-preview card's key (ticket 2700): what it shows, the site's name on it, and the card's size and layout. */
export function previewKey(source: string): string {
  const p = PREVIEW;
  return sourceKey(
    `card${SITE_NAME}${p.width}x${p.height}p${p.plotWidth}d${p.dpr}q${p.quality}`,
    source
  );
}

function sourceKey(format: string, source: string): string {
  const { definition, script } = loadExample('example.md', source, { prose: false });
  const h = createHash('sha256');
  h.update(`${format}\0${JSON.stringify(definition)}\0${script?.text ?? ''}`);
  return h.digest('hex').slice(0, 8);
}

export interface WantedThumbnail {
  slug: string;
  theme: ThumbnailTheme;
  key: string;
  file: string;
  /** A link-preview card (ticket 2700), in `previews/`, not a thumbnail. */
  preview?: true;
}

export interface ThumbnailStatus {
  /** Every thumbnail the examples call for. */
  wanted: WantedThumbnail[];
  /** Wanted, but no file of that name. */
  missing: WantedThumbnail[];
  /** Files in the directory that nothing wants: an old key, or a removed example. */
  stale: string[];
}

export function thumbnailStatus(
  examplesDir = EXAMPLES_DIR,
  thumbnailsDir = THUMBNAILS_DIR
): ThumbnailStatus {
  const wanted: WantedThumbnail[] = [];
  for (const file of readdirSync(examplesDir).sort()) {
    if (!file.endsWith('.md') || file === 'README.md') continue;
    const slug = slugFromFile(file);
    const key = thumbnailKey(readFileSync(join(examplesDir, file), 'utf8'));
    for (const theme of THUMBNAIL_THEMES) {
      wanted.push({ slug, theme, key, file: thumbnailFile(slug, key, theme) });
    }
  }
  const present = existsSync(thumbnailsDir) ? readdirSync(thumbnailsDir) : [];
  const names = new Set(wanted.map(w => w.file));
  return {
    wanted,
    missing: wanted.filter(w => !present.includes(w.file)),
    stale: present.filter(f => !names.has(f)),
  };
}

/** The link-preview cards (ticket 2700): one per example, light theme. */
export function previewStatus(
  examplesDir = EXAMPLES_DIR,
  previewsDir = PREVIEWS_DIR
): ThumbnailStatus {
  const wanted: WantedThumbnail[] = [];
  for (const file of readdirSync(examplesDir).sort()) {
    if (!file.endsWith('.md') || file === 'README.md') continue;
    const slug = slugFromFile(file);
    const key = previewKey(readFileSync(join(examplesDir, file), 'utf8'));
    wanted.push({ slug, theme: 'light', key, file: previewFile(slug, key), preview: true });
  }
  const present = existsSync(previewsDir) ? readdirSync(previewsDir) : [];
  const names = new Set(wanted.map(w => w.file));
  return {
    wanted,
    missing: wanted.filter(w => !present.includes(w.file)),
    stale: present.filter(f => !names.has(f)),
  };
}
