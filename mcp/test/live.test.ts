/** The live page (ticket 2877), between a real MCP client and a real browser. Needs `npm run build`. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Browser, Page } from 'playwright-core';
import { keepMoved, toSave } from '../page/live-merge.ts';
import { launch } from '../src/render.ts';

const client = new Client({ name: 'test', version: '0' });
let browser: Browser;
let page: Page;
let file: string;
let url: string;
const problems: string[] = [];

const START = {
  cells: [
    { text: '# Wave $k$' },
    { value: 'k := 2', slider: { min: 0, max: 5 } },
    { value: 'y = sin(k * x)' },
  ],
};
const read = async () =>
  JSON.parse(await readFile(file, 'utf8')) as { cells: { value?: string }[] };
const values = async () => (await read()).cells.map(c => c.value);
const write = (cells: unknown[], more = {}) =>
  writeFile(file, JSON.stringify({ ...more, cells }, null, 2));

async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const parts = r.content as { type: string; text?: string; data?: string }[];
  return {
    error: r.isError === true,
    text: parts.map(p => p.text ?? '').join('\n'),
    image: parts.find(p => p.type === 'image')?.data,
  };
}
/** Waits until `check` stops throwing. */
async function until(check: () => Promise<void>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (e) {
      if (Date.now() > end) throw e;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }
}
const shows = (text: string) =>
  page.locator('#editor', { hasText: text }).waitFor({ timeout: 5000 });
const slide = (value: string) =>
  page
    .locator('#editor input[type=range]')
    .first()
    .evaluate((el, v) => {
      (el as HTMLInputElement).value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
const slider = () => page.locator('#editor input[type=range]').first().inputValue();
/** Add a cell to the end, as a person does. */
async function addCell(text: string): Promise<void> {
  await page.locator('#name').click(); // away from the row being written, whose preview covers the button
  await page.getByText('+ Add cell').click();
  await page.keyboard.type(text);
}

before(async () => {
  file = join(await mkdtemp(join(tmpdir(), 'live-')), 'wave.json');
  await writeFile(file, JSON.stringify(START));
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../dist/main.mjs', import.meta.url))],
      env: { ...(process.env as Record<string, string>), VERSIERA_BROWSER: 'none' },
    })
  );
  assert.ok((await call('look')).error, 'nothing to look at yet');
  url = /http:\S+/.exec((await call('open_live', { path: file })).text)![0];
  browser = await launch();
  page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => m.type() === 'error' && problems.push(m.text()));
  await page.goto(url);
  await page.locator('#status', { hasText: 'In step' }).waitFor();
});
after(async () => {
  await browser?.close();
  await client.close();
});

test('the page draws: no cell reports an error', async () => {
  await shows('sin');
  assert.doesNotMatch(await page.locator('#editor').innerText(), /bug|error|did not compile/i);
});

test('a click on a drawing is what `look` calls selected, with where', async () => {
  const box = (await page.locator('#plot').boundingBox())!;
  // Down a line across the curve, until something is hit.
  for (let y = box.y + 60; y < box.y + box.height - 60; y += 7) {
    await page.mouse.click(box.x + box.width * 0.6, y);
    await page.waitForTimeout(25);
    if (await page.locator('.cells > li.is-selected').count()) break;
  }
  await until(async () =>
    assert.match(
      (await call('look')).text,
      /Selected: cell-3, `y = sin\(k \* x\)`, member 0, clicked at \[/
    )
  );
  await page.keyboard.press('Escape');
});

test('opening and looking around writes nothing to the file', async () => {
  await slide('3');
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(900);
  assert.deepEqual(await read(), START);
  assert.match((await call('open_live', { path: file })).text, /open already/);
});

test('look: the value moved, the view, the selection and a picture', async () => {
  await until(async () => {
    const { text, image } = await call('look');
    assert.match(text, /`k := 3` on screen, `k := 2` in the file/);
    assert.match(text, /"x-range"/);
    assert.match(text, /Nothing is selected/);
    assert.ok(image);
  });
  await page.locator('.cells > li').nth(2).locator('.cell-formula').click();
  await until(async () =>
    assert.match((await call('look')).text, /Selected: \S+, `y = sin\(k \* x\)`/)
  );
  await page.keyboard.press('Escape');
});

test('a change to the file shows, and the view and the moved slider stay', async () => {
  const view = async () => /View: (.*)/.exec((await call('look')).text)![1];
  const before = await view();
  await write([...START.cells, { value: 'y = cos(x)' }]);
  await shows('cos');
  assert.equal(await slider(), '3');
  await until(async () => assert.match((await call('look')).text, /cos\(x\)|cell-4/));
  const [a, b] = [before, await view()].map(
    v => (JSON.parse(v) as { 'x-range': number[] })['x-range']
  );
  assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, `${a} and ${b}`);
  assert.equal((await values())[1], 'k := 2', 'and is not written');
});

test('a file that is not JSON for a moment is said, and the plot stays', async () => {
  await writeFile(file, '{ "cells": [');
  await page.locator('#notice', { hasText: 'not a plot' }).waitFor({ timeout: 5000 });
  await shows('cos');
  await write([...START.cells, { value: 'y = cos(x)' }]);
  await page.locator('#notice').waitFor({ state: 'hidden', timeout: 5000 });
});

test('an edit in the page is written to the file, and look says so once', async () => {
  const before = await values();
  await addCell('y = x / 4');
  await page.waitForTimeout(1000);
  assert.deepEqual(await values(), before, 'a statement being typed is not in the file yet');
  assert.doesNotMatch((await call('look')).text, /x \/ 4/);
  await page.keyboard.press('Shift+Enter');
  await until(async () => assert.equal((await values()).at(-1), 'y = x / 4'));
  assert.equal('view' in (await read()), false, 'the view they panned to is not an edit');
  assert.match((await call('look')).text, /edited the file/);
  assert.doesNotMatch((await call('look')).text, /edited the file/);
});

test('both changed: the page asks, and keeps what the person picks', async () => {
  const clash = async (mine: string, theirs: string) => {
    await addCell(mine);
    await write([{ value: theirs }]);
    await page
      .locator('#notice', { hasText: 'changed while you were editing' })
      .waitFor({ timeout: 5000 });
    assert.deepEqual(await values(), [theirs], 'nothing is written meanwhile');
  };
  await clash('y = 1 / x', 'y = tanh(x)');
  await until(async () => assert.match((await call('look')).text, /do not edit the file/));
  await page.getByRole('button', { name: 'Keep mine' }).click();
  await until(async () => assert.equal((await values()).at(-1), 'y = 1 / x'));
  await page.keyboard.press('Escape');
  await clash('y = x^3', 'y = atan(x)');
  await page.getByRole('button', { name: 'Use the file' }).click();
  await shows('atan');
  await page.waitForTimeout(900);
  assert.deepEqual(await values(), ['y = atan(x)']);
});

test('the page ran without an error, under its content security policy', () => {
  assert.deepEqual(problems, []);
});

test('nothing answers without the secret, to another site, or outside its files', async () => {
  const at = new URL(url);
  const [, secret] = at.pathname.split('/');
  const api = `${at.origin}/${secret}/api/${at.searchParams.get('plot')}`;
  const status = async (u: string, init: RequestInit = {}) => (await fetch(u, init)).status;
  assert.equal(await status(`${at.origin}/live.html`), 404);
  assert.equal(await status(`${at.origin}/${'x'.repeat(32)}/live.html`), 404);
  assert.equal(await status(`${at.origin}/${secret}/live.html`), 200);
  assert.equal(await status(`${at.origin}/${secret}/..%2f..%2fpackage.json`), 404);
  assert.equal(
    await status(`${at.origin}/${secret}/api/nope`, { method: 'POST', body: '{}' }),
    404
  );
  const other = { origin: 'https://example.org' };
  assert.equal(await status(api, { method: 'POST', body: '{}', headers: other }), 403);
  assert.equal(
    await status(api, { method: 'PUT', body: JSON.stringify({ base: 'old', text: '{}' }) }),
    409
  );
  assert.equal(
    await status(api, { method: 'PUT', body: JSON.stringify({ base: 'old', text: '[]' }) }),
    400
  );
});

test('what was moved stays where the file left the cell alone', () => {
  const base = { cells: [{ value: 'k := 2' }, { cells: [{ value: '(1, 2)' }] }] };
  const screen = { cells: [{ value: 'k := 3' }, { cells: [{ value: '(5, 6)' }] }] };
  const added = { cells: [{ value: 'y = x' }, ...base.cells] };
  assert.deepEqual(keepMoved(base, screen, added), {
    cells: [{ value: 'y = x' }, ...screen.cells],
  });
  const set = { cells: [{ value: 'k := 4' }, base.cells[1]] };
  assert.deepEqual(keepMoved(base, screen, set).cells, [{ value: 'k := 4' }, screen.cells[1]]);
  assert.deepEqual(
    Object.keys(toSave({ version: 3, cells: [], view: {} }, { cells: [], style: {} })),
    ['version', 'cells', 'style']
  );
});
