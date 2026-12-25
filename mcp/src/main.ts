#!/usr/bin/env node
/**
 * A local MCP server for plots, over stdio (ticket 2876, a prototype):
 * `docs`, `check`, `render` and `open_in_editor`. Everything runs on this
 * machine. stdout is the protocol's: write logs to stderr only.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createChecker } from './checker.ts';
import { createDocs } from './docs.ts';
import { createLive } from './live.ts';
import { editorLink, openUrl } from './open.ts';
import { plotPath, readPlot, type Definition } from './plot-input.ts';
import { createRenderer, type RenderRequest } from './render.ts';
import { cellsById, differences, report } from './report.ts';

/** The name is internal until the project's own is settled. */
const NAME = 'versiera';
/** The site whose editor `open_in_editor` opens. */
const SITE = process.env.VERSIERA_SITE || 'https://versiera.xyz';

const docs = createDocs(new URL('./docs.json', import.meta.url));
const check = createChecker(new URL('./check-worker.mjs', import.meta.url));
const pageDir = fileURLToPath(new URL('./page', import.meta.url));
const renderer = createRenderer(pageDir);
const live = createLive(pageDir, SITE);

const server = new McpServer(
  { name: NAME, version: '0.0.0' },
  {
    instructions:
      'Makes interactive math plots from a JSON definition in its own expression language. ' +
      'Call `docs` with no arguments before writing a first plot. Then write the definition to a .json file, ' +
      '`check` it, fix what it reports, and `render` it to see it: a plot with no errors can still show ' +
      'the wrong thing. To work on it together, `open_live` shows the file to the person beside this chat; it ' +
      'follows your edits, and their edits are written to the file. When they say "this", "here" or ' +
      '"now", or speak of what they see, `look` first. `open_in_editor` hands over a finished plot.',
  }
);

const plot = z
  .union([z.string(), z.record(z.string(), z.unknown())])
  .describe('The definition, as an object, or the path of a .json file that holds one');

const text = (value: string) => ({ type: 'text' as const, text: value });
type Content = ReturnType<typeof text> | { type: 'image'; data: string; mimeType: string };

/** A tool's answer; what it throws is an answer too, marked as an error. */
async function answer(run: () => Promise<Content[]> | Content[]) {
  try {
    return { content: await run() };
  } catch (e) {
    return { isError: true, content: [text(e instanceof Error ? e.message : String(e))] };
  }
}

/** The picture of a plot, and what there is to say of it. */
async function draw(request: RenderRequest & { definition: Definition }): Promise<Content[]> {
  const drawn = await renderer.render(request);
  const notes = [report(drawn.diagnostics, request.definition)];
  if (drawn.unknownSliders.length > 0)
    notes.push(`Not sliders of this plot, so ignored: ${drawn.unknownSliders.join(', ')}.`);
  notes.push(`View: ${JSON.stringify(drawn.view)}`);
  const cells = drawn.cells.map(
    c => `- ${c.id}: ${c.drawnAs ? `${c.type ?? c.drawnAs}, drawn as ${c.drawnAs}` : c.reason}`
  );
  if (cells.length > 0) notes.push(`Cells, the first on top:\n${cells.join('\n')}`);
  return [
    { type: 'image', data: drawn.image.replace(/^data:.*?,/, ''), mimeType: 'image/png' },
    text(notes.join('\n')),
  ];
}

server.registerTool(
  'docs',
  {
    title: 'Look up the plot language',
    description:
      'How to write a plot. With no arguments: a short introduction and the list of topics. ' +
      '`topic` gives one page (such as `language/sets`, `display/line`, `functions/besselj`, `examples/beats`); `search` finds pages by words.',
    inputSchema: { topic: z.string().optional(), search: z.string().optional() },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ask => answer(() => [text(docs(ask))])
);

server.registerTool(
  'check',
  {
    title: 'Check a plot',
    description:
      'Compile a plot without drawing it: every error and warning, where it is, and the fix when there is one. Fast; use it after each edit. It does not see what the picture looks like.',
    inputSchema: { plot },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  args =>
    answer(async () => {
      const definition = await readPlot(args.plot);
      return [text(report(await check(definition), definition))];
    })
);

server.registerTool(
  'render',
  {
    title: 'Draw a plot',
    description:
      "Draw a plot and return the picture, with its errors, the view shown and what each cell drew. Overrides try a state without changing the definition. Uses this computer's own browser and GPU.",
    inputSchema: {
      plot,
      view: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('Merged over the definition\'s view, such as {"x-range": [0, 1]} to look closer'),
      sliders: z
        .record(z.string(), z.number())
        .optional()
        .describe('Values of sliders by name, such as {"k": 2}'),
      time: z.number().optional().describe('Seconds of @time, for an animated plot; default 0'),
      width: z.number().int().min(100).max(1600).optional().describe('Default 640'),
      height: z.number().int().min(100).max(1600).optional().describe('Default 480'),
      dark: z.boolean().optional().describe('Draw in the dark color scheme'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  args =>
    answer(async () => {
      const written = await readPlot(args.plot);
      const definition = args.view
        ? { ...written, view: { ...(written.view as object | undefined), ...args.view } }
        : written;
      return draw({
        definition,
        width: args.width ?? 640,
        height: args.height ?? 480,
        colorScheme: args.dark ? 'dark' : 'light',
        sliders: args.sliders ?? {},
        time: args.time ?? 0,
      });
    })
);

server.registerTool(
  'open_live',
  {
    title: 'Open a plot beside the chat',
    description:
      "Open a plot's .json file in a live page in the person's browser, to work on it together. It follows the file: edit the file and the page shows it, no need to open it again. The person's edits there are written to the file, so read the file again before you edit it.",
    inputSchema: { path: z.string().describe('The path of the .json file; write it first') },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  args =>
    answer(async () => {
      const path = plotPath(args.path);
      await readPlot(path);
      const { url, shown } = await live.open(path);
      if (shown) return [text('It is open already, and follows the file.')];
      try {
        await openUrl(url);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return [
          text(
            `Could not open a browser (${why}). Give the person this link, which works on this computer:\n${url}`
          ),
        ];
      }
      return [text(`Opened ${path} in the person's browser. It follows the file.`)];
    })
);

server.registerTool(
  'look',
  {
    title: 'See what the person sees',
    description:
      'What the person has on screen in the live page (`open_live`): the picture in their view, the sliders and points they moved, the drawing they selected, and whether they edited the file.',
    inputSchema: {
      path: z
        .string()
        .optional()
        .describe('Which file, when several are open; default the last used'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  args =>
    answer(async () => {
      const file = live.shown(args.path === undefined ? undefined : plotPath(args.path));
      if (!file) throw new Error('No live page is open for it. `open_live` opens one.');
      const { state } = file;
      if (!state) throw new Error('The page is still loading. Look again in a moment.');
      const notes = [`On screen: ${file.path}`];
      if (state.conflict)
        notes.push(
          'The person has edits that are not in the file, which changed at the same time. The page is asking them which to keep: do not edit the file until they choose.'
        );
      else if (file.edited)
        notes.push(
          'The person edited the file in the page since you last looked: read it again before you edit it.'
        );
      const written = await readPlot(file.path).catch(() => null);
      const moved = written ? differences(written, state.definition) : [];
      if (moved.length > 0)
        notes.push(`Moved on screen, and not in the file:\n${moved.map(m => `- ${m}`).join('\n')}`);
      const cell = state.selected && [...cellsById(state.definition)][state.selected.index];
      if (state.selected && cell) {
        const { member, point, value } = state.selected;
        notes.push(
          `Selected: ${cell[0]}, \`${cell[1].value ?? cell[1].shader}\`, member ${member}` +
            (point === undefined ? '' : `, clicked at ${JSON.stringify(point)}`) +
            (value === undefined ? '' : `, where its value is ${JSON.stringify(value)}`)
        );
      } else notes.push('Nothing is selected.');
      // Their plot's shape, no larger than a picture need be.
      const scale = Math.min(1, 1000 / Math.max(state.width, state.height, 1));
      const size = (px: number) => Math.max(100, Math.round(px * scale));
      const [picture, about] = await draw({
        definition: state.definition,
        width: size(state.width),
        height: size(state.height),
        colorScheme: state.colorScheme,
        sliders: {},
        time: state.time,
      });
      file.edited = false;
      return [picture, text(notes.join('\n')), about];
    })
);

server.registerTool(
  'open_in_editor',
  {
    title: 'Open a plot in the editor',
    description:
      "Open a plot in the web editor in the person's own browser, filled in and interactive. Nothing is saved: they save or share it there if they want to. Use it when a plot is finished or the person asks to try it, not to look at it yourself.",
    inputSchema: { plot },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  args =>
    answer(async () => {
      const url = editorLink(await readPlot(args.plot), SITE);
      try {
        await openUrl(url);
      } catch (e) {
        // No browser here (a remote shell, say): the link works anywhere.
        const why = e instanceof Error ? e.message : String(e);
        if (url.length > 8000) throw new Error(`could not open a browser (${why})`);
        return [text(`Could not open a browser here (${why}). Give the person this link:\n${url}`)];
      }
      return [
        text(
          `Opened in the browser at ${SITE}/editor. It is not saved: the person can save or share it there. Their changes do not come back here; ask for the definition if you need it.`
        ),
      ];
    })
);

const quit = () => {
  live.close();
  void renderer.close().finally(() => process.exit(0));
};
process.stdin.on('end', quit);
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
await server.connect(new StdioServerTransport());
