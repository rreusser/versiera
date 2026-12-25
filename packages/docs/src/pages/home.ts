/**
 * The front page's words (ticket 2743): `pages/home.md`. Its `# heading`
 * is the site's name, the paragraph under it the tagline, and everything
 * from the first `##` on is the text under the hero. Pure, so the docs
 * test reads the file the way the site does.
 */
export interface HomePage {
  name: string;
  tagline: string;
  /** Markdown: the text under the hero. */
  body: string;
}

export function parseHome(text: string): HomePage {
  const m = /^#\s+(.+)\n+([\s\S]+?)\n\s*\n(?=##\s)([\s\S]*)$/.exec(
    text.replace(/\r\n/g, '\n').trim()
  );
  if (!m) throw new Error('pages/home.md: expected "# name", a tagline paragraph, then "## …"');
  return { name: m[1].trim(), tagline: m[2].replace(/\s+/g, ' ').trim(), body: m[3].trim() };
}
