/** `/blog`, the list of posts, and `/blog/<date>-<slug>`, one post (ticket 2804). */
import { longDate, type BlogPost } from '../examples/blog.js';
import { renderParts, type RenderGuidePageOptions } from './guide.js';
import { blogHref } from './routes.js';

function make<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  name: K,
  text?: string,
  cls?: string
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function dateOf(doc: Document, post: BlogPost): HTMLTimeElement {
  const time = make(doc, 'time', longDate(post.date), 'blog-date');
  time.setAttribute('datetime', post.date);
  return time;
}

export function renderBlogIndex(el: HTMLElement, posts: readonly BlogPost[]): void {
  const doc = el.ownerDocument;
  const page = make(doc, 'div', undefined, 'blog');
  page.append(make(doc, 'h1', 'Blog'));
  if (posts.length === 0) page.append(make(doc, 'p', 'No posts yet.', 'lede'));
  else {
    const list = make(doc, 'ul', undefined, 'guide-index');
    for (const post of posts) {
      const title = make(doc, 'a', post.title, 'guide-index-title');
      title.href = blogHref(post.slug);
      const item = make(doc, 'li');
      item.append(dateOf(doc, post), title, make(doc, 'span', post.summary, 'guide-index-summary'));
      list.append(item);
    }
    page.append(list);
  }
  el.replaceChildren(page);
}

/**
 * One post: its prose, and a live plot with the editor under it for each
 * `plot` block (ticket 2865). Returns a teardown function.
 */
export function renderBlogPost(
  el: HTMLElement,
  post: BlogPost,
  options: Pick<RenderGuidePageOptions, 'mountFigure'> = {}
): () => void {
  const doc = el.ownerDocument;
  const article = make(doc, 'article', undefined, 'blog');
  const rendered = renderParts(doc, post.parts, options.mountFigure);
  const body = rendered.body;
  const back = make(doc, 'a', 'All posts');
  back.href = blogHref();
  const foot = make(doc, 'p', undefined, 'blog-foot');
  foot.append(back);
  article.append(make(doc, 'h1', post.title), dateOf(doc, post), body, foot);
  el.replaceChildren(article);
  rendered.watch();
  return () => rendered.destroy();
}
