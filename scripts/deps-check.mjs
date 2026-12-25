#!/usr/bin/env node
// Checks that each package imports, and declares, only the packages of
// ours that D69 P1 allows (ticket 2800): what lets an application take
// `@versiera/mathlib` alone, or a plot with no editor.
//
// Reads every source file a package builds (`src/`, its tests aside) for
// `@versiera/...` in an import, an export or an `import()`, and the
// `dependencies` and `peerDependencies` of its package.json. An import
// must also be declared there.
//
// Usage: node scripts/deps-check.mjs

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** D69 P1's "may import" column. `docs` is the site: it puts them together. */
const MAY_IMPORT = {
  mathlib: [],
  'mathlib-extended': ['mathlib'],
  core: ['mathlib'],
  tex: [],
  editor: [],
  plot: ['core', 'mathlib'],
};
const SITES = new Set(['docs']);

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])@versiera\/([\w-]+)[^'"]*\1/g;

function* sources(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* sources(p);
    else if (/\.[cm]?[jt]s$/.test(e.name) && !/\.test\.ts$/.test(e.name)) yield p;
  }
}

const problems = [];
let files = 0;
for (const { name } of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
  const dir = join(root, 'packages', name);
  if (SITES.has(name) || !existsSync(join(dir, 'package.json'))) continue;
  const allowed = MAY_IMPORT[name];
  if (!allowed) {
    problems.push(`packages/${name} is not in MAY_IMPORT: say what it may import (D69 P1)`);
    continue;
  }
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const declared = Object.keys({ ...pkg.dependencies, ...pkg.peerDependencies })
    .filter(d => d.startsWith('@versiera/'))
    .map(d => d.slice('@versiera/'.length));
  for (const d of declared) {
    if (!allowed.includes(d)) problems.push(`packages/${name}/package.json depends on ${d}`);
  }
  for (const file of sources(join(dir, 'src'))) {
    files++;
    // An import in a comment is an example, not an import.
    const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const line of text.split('\n')) {
      if (/^\s*\/\//.test(line)) continue;
      for (const [, , to] of line.matchAll(IMPORT_RE)) {
        if (to === name) continue;
        const at = file.slice(root.length + 1);
        if (!allowed.includes(to)) problems.push(`${at} imports @versiera/${to}`);
        else if (!declared.includes(to))
          problems.push(`${at} imports @versiera/${to}, which package.json does not declare`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error('packages import what D69 P1 does not allow:');
  for (const p of new Set(problems)) console.error(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`✓ package dependencies: ${files} source files import only what D69 P1 allows`);
