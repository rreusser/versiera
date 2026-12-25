# Blog posts

One markdown file is one post. Its name is its date and its slug, and its
address is the same without the `.md`:

```
blog/2026-12-23-drawing-a-field.md   →   /blog/2026-12-23-drawing-a-field
```

The file is a `# title`, then the post. There is no frontmatter:

```md
# Drawing a field

The first paragraph is also the summary on `/blog` and in a link preview.

## A section

Any markdown: code, tables, math in `$…$`, and links to the site as paths,
such as [an example](/examples/wave-interference).
```

## A live plot

A fenced block whose language is `plot` is a plot the reader can edit, with
the site's editor under it. Its contents are the plot's
[definition](/definition), as JSON:

````md
```plot size=large
{
  "view": { "x-range": [-4, 4] },
  "cells": [{ "value": "a := 2", "slider": { "min": 0, "max": 4 } }, { "value": "y = a * sin(x)" }]
}
```
````

After the language, `size=` (`small`, `medium`, `large`, `tall`) and `show=`
(`cells`, `json`) are those of a [guide figure](../guide/README.md), and
`id=<slug>` names the figure; without it the figures are numbered. Every other
block is code as written, a `json` block included.

`/blog` lists the posts, newest first. The docs test fails on a file whose name
is not a date and a slug, or that has no title or no first paragraph, and on a
figure with an error.
