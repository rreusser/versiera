#!/usr/bin/env node
/**
 * Runs a package's unit tests, a chosen part of them, or all of them split
 * across processes (ticket 2319).
 *
 * Run it from a package directory, through that package's `test:unit`:
 *
 *   npm run test:unit --workspace=packages/core                 every test file, in parallel
 *   npm run test:unit --workspace=packages/core -- parser cas   only the files whose path contains "parser" or "cas"
 *   npm run test:unit --workspace=packages/docs -- --jobs 1     one process, the old way
 *   npm run test:unit --workspace=packages/docs -- --list       print the test files and stop
 *   npm run test:unit --workspace=packages/core -- --time cas   one process per file, then each file's time
 *
 * The package's `test/test.ts` lists its test files as side-effect imports
 * (`import './x.test.js';`); that list is the one source. Each process runs
 * a copy of `test/test.ts` that imports only its share of the list, so the
 * rest of that file (a prelude, a closing check) runs in every process, and
 * a test file must not rely on another one having run first.
 *
 * Every process's TAP goes through tap-spec. A process's output is printed
 * whole when it finishes, and a last line totals all of them. The exit code
 * is non-zero when any test fails or any process exits non-zero.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const bin = name => join(root, 'node_modules', '.bin', name);

/** Exit once stdout has drained: process.exit() cuts off output still on its way down a pipe. */
const exitAfterOutput = code => process.stdout.write('', () => process.exit(code));

const args = process.argv.slice(2);
// One core left for the shell and tap-spec (ticket 2450: half the cores
// left a third of the speed unused on an 8-core machine).
let jobs = Math.max(1, availableParallelism() - 1);
let list = false;
let time = false;
const filters = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--jobs' || a === '-j') jobs = Math.max(1, Number(args[++i]) || 1);
  else if (a.startsWith('--jobs=')) jobs = Math.max(1, Number(a.slice(7)) || 1);
  else if (a === '--list') list = true;
  else if (a === '--time') time = true;
  else if (a === '--help' || a === '-h') {
    process.stdout.write(
      readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0] + '\n'
    );
    exitAfterOutput(0);
    await new Promise(() => {});
  } else filters.push(a);
}

const entry = resolve('test/test.ts');
const source = readFileSync(entry, 'utf8');
const TEST_IMPORT = /^import '(\.[^']+)';\s*$/;
const imports = [];
for (const line of source.split('\n')) {
  const m = TEST_IMPORT.exec(line);
  if (m) imports.push(resolve(dirname(entry), m[1]));
}
// Everything else in test/test.ts (a prelude such as plot's prototype guard,
// a closing call, a test of its own) runs in every process, around that
// process's share of the test files.
const absolute = text =>
  text.replace(
    /(from\s+|import\s+)'(\.{1,2}\/[^']+)'/g,
    (_, kw, spec) => `${kw}${JSON.stringify(resolve(dirname(entry), spec))}`
  );
const tapeWait = JSON.stringify(join(root, 'scripts', 'tape-wait.mjs'));
function chunkEntry(chunk) {
  const lines = [`import { run as __runTape } from ${tapeWait};`];
  let placed = false;
  for (const line of source.split('\n')) {
    if (TEST_IMPORT.test(line)) {
      if (!placed) lines.push(...chunk.map(f => `import ${JSON.stringify(f)};`));
      placed = true;
    } else lines.push(absolute(line));
  }
  lines.push('__runTape();');
  return lines.join('\n');
}

const files = filters.length ? imports.filter(f => filters.some(s => f.includes(s))) : imports;
if (files.length === 0) {
  console.error(`No test file in ${entry} matches ${filters.join(', ')}.`);
  process.exit(1);
}
if (list) {
  process.stdout.write(files.map(f => f.slice(root.length + 1)).join('\n') + '\n');
  exitAfterOutput(0);
  await new Promise(() => {});
}

// About two chunks per process so a slow chunk does not hold the others
// back; a process takes the next chunk when it finishes one. Files are
// dealt out in turn, not in runs, so a directory of slow neighbours is
// spread over the chunks. --time runs each file in its own process so its
// time is its own.
const chunkCount = time ? files.length : Math.min(files.length, jobs === 1 ? 1 : jobs * 2);
const chunks = Array.from({ length: chunkCount }, (_, i) =>
  files.filter((_, k) => k % chunkCount === i)
);

const dir = mkdtempSync(join(tmpdir(), 'versiera-unit-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

function runChunk(chunk, index) {
  const file = join(dir, `chunk-${index}.mts`);
  writeFileSync(file, chunkEntry(chunk));
  const t0 = Date.now();
  return new Promise(done => {
    // tsx as a loader in this node, not its CLI, which starts a second node.
    const tsx = spawn(process.execPath, ['--disable-warning=DEP0205', '--import', 'tsx', file], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const spec = spawn(bin('tap-spec'), [], { stdio: ['pipe', 'pipe', 'pipe'] });
    let tap = '';
    let out = '';
    let err = '';
    tsx.stdout.on('data', d => {
      tap += d;
      spec.stdin.write(d);
    });
    tsx.stderr.on('data', d => (err += d));
    spec.stdout.on('data', d => (out += d));
    spec.stderr.on('data', d => (err += d));
    let tsxCode;
    tsx.on('close', code => {
      tsxCode = code;
      spec.stdin.end();
    });
    spec.on('close', specCode => {
      const count = name =>
        Number((tap.match(new RegExp(`^# ${name}\\s+(\\d+)`, 'm')) ?? [])[1] ?? 0);
      done({
        chunk,
        ms: Date.now() - t0,
        out,
        err,
        tsxCode,
        specCode,
        pass: count('pass'),
        fail: count('fail'),
        tests: count('tests'),
      });
    });
  });
}

const started = Date.now();
const results = new Array(chunks.length);
let next = 0;
await Promise.all(
  Array.from({ length: Math.min(jobs, chunks.length) }, async () => {
    while (next < chunks.length) {
      const i = next++;
      results[i] = await runChunk(chunks[i], i);
      const r = results[i];
      const names = r.chunk.map(f => f.slice(root.length + 1));
      process.stdout.write(
        `\n=== ${names.length} file(s): ${names[0]}${names.length > 1 ? ` … ${names.at(-1)}` : ''}\n`
      );
      process.stdout.write(r.out);
      if (r.err.trim()) process.stderr.write(r.err);
    }
  })
);

let pass = 0;
let fail = 0;
let broken = 0;
for (const r of results) {
  pass += r.pass;
  fail += r.fail;
  // A process that crashed before its plan reports no failures but exits non-zero.
  if (r.tsxCode !== 0 || r.specCode !== 0) broken++;
}
if (time) {
  console.log('\nPer-file time (own process, tsx startup included):');
  for (const r of [...results].sort((a, b) => b.ms - a.ms))
    console.log(`${(r.ms / 1000).toFixed(1).padStart(7)} s  ${r.chunk[0].slice(root.length + 1)}`);
}
const seconds = ((Date.now() - started) / 1000).toFixed(1);
console.log(
  `\n${files.length} test file(s) in ${chunks.length} process(es), ${Math.min(jobs, chunks.length)} at a time, ${seconds} s: ` +
    `${pass} passing, ${fail} failing${broken ? `, ${broken} process(es) exited non-zero` : ''}`
);
// Not process.exit(): it would cut off output still on its way down a pipe.
process.exitCode = fail > 0 || broken > 0 ? 1 : 0;
