/**
 * The privacy page, `/privacy` (ticket 2637): what the site keeps, in
 * the browser and on its server, who can see a saved plot, and how to
 * delete one. Every claim about the server is pinned by the infra stack
 * test ("what the privacy page says"); change both together.
 */
import { setMarkdown } from '../markdown.js';
import { href } from './routes.js';

/** When the text last changed in substance. */
export const PRIVACY_UPDATED = '2026-12-25';

/** The owner's public issue tracker, the contact unless a build names another. */
export const DEFAULT_CONTACT = 'https://github.com/rreusser/rreusser.github.io/issues';

/**
 * Who to write to: an email address or a URL. `VITE_DOCS_PRIVACY_CONTACT`
 * at build time replaces the default.
 */
export const PRIVACY_CONTACT: string =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_DOCS_PRIVACY_CONTACT || DEFAULT_CONTACT;

/** The contact as a markdown link, or `null`. */
export function contactLink(contact: string | null): string | null {
  if (!contact) return null;
  if (/^[^\s@<>()[\]]+@[^\s@<>()[\]]+$/.test(contact)) return `[${contact}](mailto:${contact})`;
  if (/^https?:\/\/\S+$/.test(contact)) return `[${contact}](${contact})`;
  return null;
}

/** The page's text. */
export function privacyText(contact: string | null): string {
  const link = contactLink(contact);
  const write = !link
    ? 'write to the person who runs this copy of the site'
    : /^https?:/.test(contact ?? '')
      ? `open an issue at ${link}`
      : `write to ${link}`;
  return `**The short version.** There are no accounts, cookies, analytics or ads, and the site
loads nothing from other websites. Your settings and work in the editor stay in your browser.
A plot you save is private to your browser.
**A plot you share is public to anyone who has its link**, so do not share anything you would
not post publicly.

## In your browser

The site keeps these in your browser's local storage, and sends none of them anywhere:

- your color scheme, text size, sidebar and editor width;
- what you write in the [editor](${href('/editor')});
- the list of [plots you saved and shared](${href('/saved')}), with each one's key. Opening,
  saving or deleting a plot sends its key to the site, and nothing else is sent.

A link can carry a whole plot after its \`#\`, a part your browser does not send to the site. Such
a plot opens in the editor and is not saved. Your changes to it are kept until you close the tab.

Clearing this site's data in your browser removes them all. Export your saved plots first if you
want to open or delete them later.

## When you save or share a plot

**What is sent:** the plot itself, which is its cells (expressions and notes), its view and
where its sliders are. Not your name, an email address or anything else about you.

**What is kept:** the plot; pictures of it, drawn from it, for your list and for previews; and a
fingerprint of its key, from which the key cannot be recovered. A saved plot is kept as you last
saved it, and each save replaces the one before. A shared plot is kept under an id made from its
content, so two people who share the same plot get the same link, and it never changes.

**Who can see it:** a saved plot, only a browser that has its key: yours, and any you import
your list into. A shared plot, anyone with its link. The site lists no one's plots and asks
search engines not to index them, but a link can be passed on, and chat and social apps fetch a
link you paste to show its picture and title. A plot's pictures are named after its content
and can be fetched by anyone who has that name.

**How long:** a saved plot until you delete it. A shared plot until everyone who shared it has
deleted it, or until the site's owner removes it because it breaks the law or someone's rights,
or because you asked. A picture goes with the last plot that shows it. Amazon's network may keep serving
a copy it already holds for a while after.

## On the server

The site runs on Amazon Web Services (CloudFront, S3 and Lambda), in the United
States.

- No log of visits or of IP addresses is kept.
- When the site rate-limits saving, its firewall counts requests to save, share or delete from
  each IP address over five minutes, to stop floods. The counts are not stored, and no copies of
  requests are kept.
- The programs that save, share, delete and draw plots log what they did to a plot (its id, and
  any error) for 30 days.
- Amazon handles each request, your IP address included, in order to deliver it, under
  [its own privacy notice](https://aws.amazon.com/privacy/).

A copy of the site served elsewhere, without saving, keeps nothing either, but its host may log
visits.

## Delete a plot, or ask

Delete a plot you saved or shared from [Saved plots](${href('/saved')}). If you lost the list,
or want a shared plot that is not yours removed, ${write} with its link.

*Last changed ${PRIVACY_UPDATED}.*
`;
}

/** Render the page into `el`. */
export function renderPrivacy(el: HTMLElement): void {
  const doc = el.ownerDocument;
  const body = doc.createElement('div');
  body.className = 'prose privacy';
  setMarkdown(body, privacyText(PRIVACY_CONTACT));
  el.replaceChildren(Object.assign(doc.createElement('h1'), { textContent: 'Privacy' }), body);
}
