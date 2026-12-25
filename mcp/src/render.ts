/**
 * Draws a definition in a browser the person already has, headless, on
 * their GPU (ticket 2876). Nothing is downloaded, and the page can load
 * only its own files: every other request is refused.
 *
 * The browser starts with the first picture and stops after a few idle
 * minutes.
 */
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import type { RenderRequest, RenderResult } from '../page/main.ts';
import { TYPES } from './files.ts';
import { serial } from './queue.ts';

export type { RenderRequest, RenderResult };

/** Installed browsers to try, in order. */
const CHANNELS = ['chrome', 'msedge', 'chromium'];
const ARGS = [
  '--enable-unsafe-webgpu',
  '--ignore-gpu-blocklist',
  ...(process.platform === 'linux' ? ['--enable-features=Vulkan'] : []),
];
const IDLE_MS = 5 * 60_000;

export async function launch(): Promise<Browser> {
  const why: string[] = [];
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ channel, args: ARGS });
    } catch (e) {
      why.push(`${channel}: ${String(e instanceof Error ? e.message : e).split('\n')[0]}`);
    }
  }
  throw new Error(
    `no browser to draw with: install Chrome, Edge or Chromium. \`check\` works without one.\n${why.join('\n')}`
  );
}

export async function openPage(browser: Browser, pageDir: string): Promise<Page> {
  const context = await browser.newContext({ deviceScaleFactor: 1 });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const path = normalize(url.pathname).replace(/^[/\\]+/, '') || 'index.html';
    if (url.origin !== 'http://localhost' || path.startsWith('..')) return route.abort();
    try {
      await route.fulfill({
        body: await readFile(join(pageDir, path)),
        contentType: TYPES[extname(path)] ?? 'application/octet-stream',
      });
    } catch {
      await route.fulfill({ status: 404 });
    }
  });
  const page = await context.newPage();
  await page.goto('http://localhost/index.html');
  await page.waitForFunction(() => typeof window.renderPlot === 'function');
  const adapter = await page.evaluate(async () => {
    const { gpu } = navigator as { gpu?: { requestAdapter(): Promise<unknown> } };
    return !!(await gpu?.requestAdapter());
  });
  if (!adapter)
    throw new Error('the browser has no WebGPU adapter, so it cannot draw. `check` still works.');
  return page;
}

export interface Renderer {
  render(request: RenderRequest): Promise<RenderResult>;
  close(): Promise<void>;
}

export function createRenderer(pageDir: string, timeoutMs = 45_000): Renderer {
  const queue = serial();
  let browser: Browser | undefined;
  let page: Page | undefined;
  let idle: NodeJS.Timeout | undefined;
  const close = async () => {
    const b = browser;
    browser = page = undefined;
    clearTimeout(idle);
    await b?.close().catch(() => {});
  };
  const draw = async (request: RenderRequest) => {
    if (!browser?.isConnected()) {
      page = undefined;
      browser = await launch();
    }
    page ??= await openPage(browser, pageDir);
    await page.setViewportSize({ width: request.width, height: request.height });
    return page.evaluate((r: RenderRequest) => window.renderPlot(r), request);
  };
  return {
    close,
    render: request =>
      queue(async () => {
        clearTimeout(idle);
        let timer: NodeJS.Timeout | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`no picture in ${timeoutMs / 1000} s: make the plot smaller`)),
            timeoutMs
          );
        });
        try {
          const result = await Promise.race([draw(request), late]);
          idle = setTimeout(() => void close(), IDLE_MS).unref();
          return result;
        } catch (e) {
          // A page that threw or hangs is not drawn on again.
          await close();
          throw e;
        } finally {
          clearTimeout(timer);
        }
      }),
  };
}
