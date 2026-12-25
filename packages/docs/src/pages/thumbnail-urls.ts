/**
 * The gallery thumbnails' URLs (ticket 0571), from the files in
 * `packages/docs/thumbnails/` (`npm run thumbnails` writes them). Vite
 * copies each to the build's assets with a content hash; `?no-inline`
 * keeps it a file, so the images stay out of the core bundle and load
 * lazily. Only this module touches `import.meta.glob`, so the gallery
 * stays testable in Node. A build leaves the drafts' files out at the
 * `drafts` mark (ticket 2808, `examples/drafts.ts`).
 */
import { indexThumbnails, type ThumbnailUrls } from '../examples/thumbnails.js';

const files = import.meta.glob(['../../thumbnails/*.webp' /* drafts */], {
  query: '?no-inline',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export const thumbnails: ThumbnailUrls = indexThumbnails(files);
