/**
 * The blog's posts (ticket 2804): `blog/*.md`, newest first. `corpus.ts`
 * imports this module dynamically, so the posts are a chunk of their own.
 */
import { loadBlogPost, sortPosts, type BlogPost } from '../examples/blog.js';

const files = import.meta.glob(['../../blog/*.md', '!../../blog/README.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const posts: BlogPost[] = [];
export const blogErrors: Error[] = [];

for (const [path, text] of Object.entries(files)) {
  try {
    posts.push(loadBlogPost(path.replace(/^(\.\.\/)+/, ''), text));
  } catch (e) {
    blogErrors.push(e instanceof Error ? e : new Error(String(e)));
  }
}

export const blogPosts: readonly BlogPost[] = sortPosts(posts);
