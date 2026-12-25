/**
 * Every script in `examples/` runs to completion (ticket 0274). The
 * examples are documentation; nothing else runs them, so without this a
 * broken one goes unnoticed. They run at once, each in its own process
 * (ticket 2450: one after another took 2.6 s).
 */
import test from 'tape';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const examples = join(dirname(fileURLToPath(import.meta.url)), '..', 'examples');

const run = (file: string) =>
  new Promise<{ status: number | null; stderr: string }>(done => {
    const child = spawn(process.execPath, ['--import', 'tsx', file], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', d => (stderr += d));
    child.on('close', status => done({ status, stderr }));
  });

const names = readdirSync(examples).filter(f => f.endsWith('.ts'));
const runs = new Map(names.map(name => [name, run(join(examples, name))]));

for (const name of names) {
  test(`examples/${name} runs`, async t => {
    const r = await runs.get(name)!;
    t.equal(r.status, 0, `exits 0${r.status === 0 ? '' : `: ${r.stderr.slice(0, 2000)}`}`);
  });
}
