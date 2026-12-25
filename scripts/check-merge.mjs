#!/usr/bin/env node
/* global process, console */
/**
 * `npm run check:merge`: every check a merge needs, in one command
 * (ticket 2813). It stands in for CI while GitHub Actions is off, and runs
 * what `.github/workflows/ci.yml` runs, and `infra/`'s own tests besides.
 *
 *   npm run check:merge                   every check
 *   npm run check:merge -- images infra   the checks whose name contains a word
 *   npm run check:merge -- --list         print the checks and stop
 *
 * It goes on past a failure and ends with one line per check. Each one's
 * whole output is in `node_modules/.cache/check-merge/<name>.log`; a failed
 * one's failing lines and its end are printed.
 *
 * The exit code is 0 when every check chosen ran and passed, 1 when one
 * failed, and 2 when none failed but one could not run (no browser,
 * `infra/` not installed): a check that did not run never counts as passed.
 *
 * The light checks run beside `npm test`. The pixel suite and the smoke
 * run each keep every core busy, so each runs by itself; the other browser
 * suites drive one page each, and run together.
 */
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const logs = join(root, 'node_modules', '.cache', 'check-merge');
/** How many of a failed check's failing lines, and of its last lines, to print. */
const FAILING = 20;
const TAIL = 15;
/** A line that says what failed, in the runners' formats: tap-spec, TAP, the browser suites, tsc. */
const FAILING_LINE = /^\s*(✖(?! \d+ problems? \(0 errors)|✗|not ok|FAIL|fail )|error TS\d+/;

/** Why the browser suites cannot run here, or null. */
async function noBrowser() {
  try {
    const { chromium } = createRequire(join(root, 'packages', 'docs', 'package.json'))(
      'playwright'
    );
    await (await chromium.launch()).close();
    return null;
  } catch (e) {
    const why = String(e.message).split('\n')[0];
    return `Chromium does not start (${why}); run \`npx playwright install chromium\``;
  }
}

const noInfra = () =>
  existsSync(join(root, 'infra', 'node_modules'))
    ? null
    : '`infra/` is not installed: run `npm ci` in it';

/**
 * The checks, in order. The groups run one after another; within a
 * group, all at once.
 */
const browser = (...names) =>
  names.map(name => ({ name, args: ['run', `test:${name}`], missing: 'browser' }));
const GROUPS = [
  [
    { name: 'test', args: ['test'] },
    { name: 'size', args: ['run', 'size'] },
    // The public mirror has no infra/.
    ...(existsSync(join(root, 'infra'))
      ? [{ name: 'infra', args: ['test'], cwd: join(root, 'infra'), missing: 'infra' }]
      : []),
  ],
  browser('images'),
  browser('smoke'),
  browser('editor-layout', 'pick', 'embed', 'device-loss', 'katex'),
];

const seconds = t0 => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
const logOf = name => join(logs, `${name}.log`);

/** Runs `npm <args>`, its output kept in the check's log. */
function run({ name, args, cwd = root }) {
  const t0 = Date.now();
  return new Promise(resolve => {
    const log = createWriteStream(logOf(name));
    const child = spawn('npm', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    const end = (ok, line = '') =>
      log.end(line, () => resolve({ name, state: ok ? 'passed' : 'FAILED', took: seconds(t0) }));
    child.on('error', e => end(false, `${e.message}\n`));
    child.on('close', code => end(code === 0));
  });
}

function report(result) {
  const { name, state, took, why } = result;
  console.log(`${state.padEnd(8)} ${name}${took ? ` (${took})` : ''}${why ? `: ${why}` : ''}`);
  if (state !== 'FAILED') return;
  const lines = readFileSync(logOf(name), 'utf8').trimEnd().split('\n');
  const failing = lines.slice(0, -TAIL).filter(l => FAILING_LINE.test(l));
  const shown = [...failing.slice(0, FAILING), '…', ...lines.slice(-TAIL)];
  console.log(shown.join('\n').replace(/^/gm, '    '));
  console.log(`    … all of it: ${relative(process.cwd(), logOf(name))}`);
}

const words = process.argv.slice(2);
const groups = GROUPS.map(g =>
  g.filter(c => words.length === 0 || words[0] === '--list' || words.some(w => c.name.includes(w)))
).filter(g => g.length > 0);

if (words[0] === '--list') {
  for (const { name } of groups.flat()) console.log(name);
  process.exit(0);
}
if (groups.length === 0) {
  console.error(`check:merge: no check is named ${words.join(' or ')}; --list prints them`);
  process.exit(1);
}

mkdirSync(logs, { recursive: true });
const t0 = Date.now();

// Every check reads the built libraries, so nothing else can be trusted without them.
const built = await run({ name: 'build', args: ['run', 'build:libs'] });
report(built);
if (built.state === 'FAILED') {
  console.log('\ncheck:merge: FAILED (build); no other check was run');
  process.exit(1);
}

const chosen = groups.flat();
const missing = {
  browser: chosen.some(c => c.missing === 'browser') ? await noBrowser() : null,
  infra: noInfra(),
};

const results = [];
for (const group of groups) {
  await Promise.all(
    group.map(async check => {
      const why = check.missing && missing[check.missing];
      const result = why ? { name: check.name, state: 'NOT RUN', why } : await run(check);
      results.push(result);
      report(result);
    })
  );
}

const named = state => results.filter(r => r.state === state).map(r => r.name);
const failed = named('FAILED');
const skipped = named('NOT RUN');
console.log('\n── check:merge');
for (const { name, state, took } of results)
  console.log(`${state.padEnd(8)} ${name}  ${took ?? ''}`);
console.log(
  `\n${failed.length ? `FAILED: ${failed.join(', ')}` : skipped.length ? 'INCOMPLETE' : 'passed'}` +
    `${skipped.length ? `; not run: ${skipped.join(', ')}` : ''}; ${seconds(t0)}`
);
process.exit(failed.length ? 1 : skipped.length ? 2 : 0);
