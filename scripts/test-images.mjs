/**
 * `npm run test:images`: the pixel suite (D23 A4, ticket 2429), one command.
 *
 * The pixel suite is the plot's test sheets (`packages/plot/test/sheets/`,
 * `npm run test:sheets`) and the docs' integration cases
 * (`packages/docs/test/images/cases.json`, `npm run test:integration`).
 * This runs both at once with the same arguments and prints each one's
 * report when it finishes:
 *
 *   npm run test:images                     everything, about a minute
 *   npm run test:images -- --changed        what a change against main can move: the sheets
 *                                           that cover a changed file, and the integration cases
 *                                           when source they draw changed
 *   npm run test:images -- lines julia      sheets and cases whose name contains a word
 *   npm run test:images -- --update lines   rewrite the baselines that moved
 *   npm run test:images -- --phases         where the time went
 *
 * The smoke run (`npm run test:smoke`, every gallery example and guide
 * figure, no picture) is for merge and CI, not for this loop.
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

if (args.includes('--smoke') || args.includes('--thumbnails')) {
  console.error(
    'test:images is the pixel suite; use `npm run test:smoke` or `npm run thumbnails`.'
  );
  process.exit(1);
}

const parts = [
  { name: 'test sheets', cwd: join(root, 'packages', 'plot'), script: 'test/sheets/run.ts' },
  { name: 'integration cases', cwd: join(root, 'packages', 'docs'), script: 'test/image-test.ts' },
];

/** Runs one part, its output kept until it ends (or passed through with `--serve`). */
function run(part, live) {
  return new Promise(resolve => {
    const child = spawn('npx', ['tsx', part.script, ...args], {
      cwd: part.cwd,
      stdio: live ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    let out = '';
    child.stdout?.on('data', d => (out += d));
    child.stderr?.on('data', d => (out += d));
    child.on('close', code => resolve({ ...part, code: code ?? 1, out }));
  });
}

const t0 = Date.now();
if (args.includes('--serve')) {
  // Only the sheets serve a page for a person.
  process.exit((await run(parts[0], true)).code);
}
const results = await Promise.all(
  parts.map(p =>
    run(p, false).then(r => {
      console.log(`── ${r.name} ${'─'.repeat(60 - r.name.length)}`);
      process.stdout.write(r.out.endsWith('\n') ? r.out : `${r.out}\n`);
      return r;
    })
  )
);
const failed = results.filter(r => r.code !== 0);
console.log(
  `\ntest:images: ${failed.length ? `FAILED (${failed.map(r => r.name).join(', ')})` : 'passed'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`
);
process.exit(failed.length ? 1 : 0);
