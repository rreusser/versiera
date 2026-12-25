# The site's pages

Pages of the docs site that are neither a guide page (`../guide/`) nor a gallery
example (`../examples/`), written in markdown (ticket 2743).

- `home.md`: the front page, `/`. Its `# heading` is the site's name and the
  paragraph under it the tagline, both shown in the hero; the rest is the text
  below the hero. Links to the site are written as paths (`/guide/first-plot`).
- `preview.jpg`: the image a link to the site shows. `npm run site-card
--workspace=packages/docs` draws it; its words are in `test/site-card.ts`.

The build renders every page to static HTML in its route's `index.html`
(`src/prerender.ts`), so a reader sees the words before the script runs.
