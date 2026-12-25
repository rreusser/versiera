/** The built server, driven over stdio by a real MCP client. Needs `npm run build`. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createChecker } from '../src/checker.ts';
import { editorLink } from '../src/open.ts';
import { launch, openPage } from '../src/render.ts';

const client = new Client({ name: 'test', version: '0' });
before(() =>
  client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('../dist/main.mjs', import.meta.url))],
    })
  )
);
after(() => client.close());

type Part = { type: string; text?: string; data?: string };
async function call(name: string, args: Record<string, unknown> = {}) {
  const r = await client.callTool({ name, arguments: args });
  const parts = r.content as Part[];
  return {
    error: r.isError === true,
    text: parts.map(p => p.text ?? '').join(''),
    image: parts.find(p => p.type === 'image')?.data,
  };
}
const cells = (...values: string[]) => ({ cells: values.map(value => ({ value })) });

test('lists its tools', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), [
    'check',
    'docs',
    'look',
    'open_in_editor',
    'open_live',
    'render',
  ]);
});

test('check: a sound plot, the primer’s own example included', async () => {
  assert.equal((await call('check', { plot: cells('y = sin(x)') })).text, 'No errors or warnings.');
  const { text } = await call('docs');
  const example = /Example:\n(\{[\s\S]*?\n\})/.exec(text)![1];
  assert.equal((await call('check', { plot: example })).text, 'No errors or warnings.');
});

test('check: errors with their fixes, under the ids the plot gives', async () => {
  const { text } = await call('check', { plot: cells('y = 2x', 'y = k * x') });
  assert.match(text, /error in cell-1: .*\n {2}in: y = 2x[\s\S]*→ y = 2 \* x/);
  assert.match(text, /error in cell-2: `k` is not defined[\s\S]*add the cell \{"value":"k := 1"/);
});

test('check: a bad cell does not hide the next one’s mistake, or renumber it', async () => {
  const { text } = await call('check', {
    plot: { cells: [{ nope: 1 }, { value: 'y = q' }], zz: 1 },
  });
  assert.match(text, /zz/);
  assert.match(text, /cells\.0/);
  assert.match(text, /in cell-2: `q`/);
});

test('check: display problems, of a cell and of the plot', async () => {
  const { text } = await call('check', {
    plot: {
      display: { 'line-colour': 'red' },
      cells: [{ value: 'y = x', display: { 'line-width': 'nope +' } }],
    },
  });
  assert.match(text, /line-colour/);
  assert.match(text, /line-width/);
});

test('a plot from a file, and one that is not there', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'plot-')), 'p.json');
  await writeFile(file, JSON.stringify(cells('y = x')));
  assert.equal((await call('check', { plot: file })).text, 'No errors or warnings.');
  assert.ok((await call('check', { plot: '/nowhere/p.json' })).error);
  assert.ok((await call('check', { plot: '/etc/hosts' })).error, 'only .json files are read');
});

test('docs: a topic, a function, a link from a diagnostic, a search', async () => {
  assert.match((await call('docs', { topic: 'language/sets' })).text, /set/i);
  assert.match((await call('docs', { topic: 'besselj' })).text, /Bessel/);
  assert.match((await call('docs', { topic: 'functions#fn-sin' })).text, /sine/i);
  assert.doesNotMatch((await call('docs', { topic: 'language#operators' })).text, /^No topic/);
  assert.match((await call('docs', { topic: 'language/limits' })).text, /Instead/);
  assert.match((await call('docs', { topic: 'display/line' })).text, /line-width/);
  assert.match((await call('docs', { search: 'parametric curve' })).text, /^- /);
  assert.match((await call('docs', { topic: 'examples' })).text, /examples\/beats/);
});

test('render: a picture, its view and its cells', async () => {
  const plot = {
    cells: [{ value: 'k := 1', slider: { min: 0, max: 5 } }, { value: 'y = sin(k * x)' }],
  };
  const one = await call('render', { plot });
  assert.equal(one.error, false, one.text);
  assert.equal(Buffer.from(one.image!, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.match(one.text, /drawn as line/);
  const moved = await call('render', { plot, sliders: { k: 3, nope: 1 } });
  assert.notEqual(moved.image, one.image, 'a slider changes the picture');
  assert.match(moved.text, /ignored: nope/);
  const closer = await call('render', { plot, view: { 'x-range': [0, 0.5] } });
  assert.match(closer.text, /"x-range":\[0,0\.5\]/);
});

test('render: time, and a plot with a mistake is drawn with it reported', async () => {
  const plot = cells('y = sin(x + @time)', 'y = nope(x)');
  const a = await call('render', { plot, time: 0 });
  const b = await call('render', { plot, time: 1 });
  assert.notEqual(a.image, b.image);
  assert.match(a.text, /error in cell-2/);
});

test('an editor link holds the plot after the #', () => {
  const plot = cells('y = sin(x)');
  const url = new URL(editorLink(plot, 'https://example.org/'));
  assert.equal(url.pathname + url.search, '/editor');
  const payload = url.hash.replace('#plot=', '');
  assert.deepEqual(JSON.parse(inflateRawSync(Buffer.from(payload, 'base64url')).toString()), plot);
});

test('a compile that does not end is stopped, and the next one runs', async () => {
  const script = `import { parentPort } from 'node:worker_threads';
    parentPort.on('message', m => { while (m === 'hang'); parentPort.postMessage({ diagnostics: [] }); });`;
  const check = createChecker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), 1000);
  await assert.rejects(check('hang'), /did not compile in 1 s/);
  assert.deepEqual(await check('fine'), []);
  assert.deepEqual(await check('again'), []);
});

test('the page that draws cannot reach anything but its own files', async () => {
  let asked = 0;
  const other = createServer((_, res) => {
    asked++;
    res.writeHead(200, { 'access-control-allow-origin': '*' }).end('reached');
  });
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve));
  const browser = await launch();
  try {
    const page = await openPage(browser, fileURLToPath(new URL('../dist/page', import.meta.url)));
    const url = `http://127.0.0.1:${(other.address() as AddressInfo).port}/`;
    assert.equal(
      await page.evaluate(
        u =>
          fetch(u).then(
            r => r.text(),
            () => 'refused'
          ),
        url
      ),
      'refused'
    );
    assert.equal(asked, 0);
  } finally {
    await browser.close();
    other.close();
  }
});
