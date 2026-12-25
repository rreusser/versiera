# A local MCP server for plots (prototype)

Lets an LLM write a plot, check it, look at it, and hand it to you in the
editor (ticket 2876). It runs on your computer and draws in the Chrome,
Edge or Chromium you already have, on your GPU. It downloads no browser,
and sends nothing to the site. What an LLM reads through it, the pictures
included, goes to whoever runs that LLM.

It is not published, and its name is internal until the project's own is
settled. This folder is its own package, not an npm workspace, like
`infra/`.

## Build

```bash
npm run build:libs      # in the repository's root
cd mcp
npm install             # once
npm run build
```

Build again after a change to the packages or the docs.

## Connect

Claude Code, from the repository's root:

```bash
claude mcp add versiera -- node "$PWD/mcp/dist/main.mjs"
```

Another client: a stdio server, whose command is `node` and whose argument
is the whole path of `mcp/dist/main.mjs`.

| Variable          | Meaning                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `VERSIERA_SITE`    | The site whose editor opens; default `https://versiera.xyz`. For the dev server, `http://localhost:5176`. |
| `VERSIERA_BROWSER` | `none` to be given links rather than have a browser opened.                                            |

## Tools

| Tool             | What it does                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------- |
| `docs`           | An introduction and the topics; one topic, function or display property; or a search                      |
| `check`          | Every error and warning, with the text that fixes it. No browser                                          |
| `render`         | The picture, its errors, the view and what each cell drew; takes a view, slider values, a time and a size |
| `open_live`      | A `.json` file in a live page in your browser, to work on it together                                     |
| `look`           | What you have on screen there: the picture, what you moved, what you selected, whether you edited it      |
| `open_in_editor` | Opens the plot in the site's editor in your browser, filled in and not saved. You save or share it there  |

`plot` is a definition, or the path of a `.json` file that holds one. Your
files are the storage: keep them where you like, in git if you want history.

`open_in_editor` puts the plot in the address after `#`, which a browser
does not send, so the site's server never sees it. The site must be built
from a version that reads such a link; an older one opens the editor on
your last draft. Your edits do not come back to the LLM: use the editor's
"Copy definition", or save over the file.

## Working on a plot together

Ask for the plot to be opened live, and keep the page beside the chat.

- **What the LLM changes in the file shows in the page.** Your view and the
  sliders you moved stay as they are, unless the change was to them.
- **What you edit in the page is written to the file**: cells, styles, plot
  settings. A formula counts once you press Shift+Enter or click elsewhere.
- **Moving a slider, dragging a point, panning and zooming are looking.** On
  their own they are not written to the file, but the LLM sees them with `look`. So you
  can move `k` until it is right and say "use this value", or click a curve and say "this
  one should be dashed". The next edit you make in the page writes the
  values you moved along with it.
- **If you both change it at once**, the page asks which to keep.

The page works while the session does. After that it says it is not
connected, and edits are no longer saved.

It is served from this computer only (127.0.0.1), under a secret address
that is new for each session, and can write only the files that were opened.

## How it is built

- `src/check.ts` runs the schema and the whole compiler in a worker
  thread (`checker.ts`), stopped after 15 seconds.
- `src/render.ts` keeps one headless browser with one page (`page/`) and
  draws plots one at a time. It closes after five idle minutes. The page can load only
  its own files.
- `src/live.ts` serves the live page, sends it the file and each change, and
  takes a save only against the version the page read. `page/live.ts` is the page, over
  `attachEditor`; `page/live-merge.ts` tells what was moved from what was edited.
- `src/docs.ts` serves the site's markdown, copied by `build.mjs`, and what
  the code knows itself: functions, display properties and limits.

## Test

```bash
npm test                # types, then the built server through an MCP client
```
