/**
 * Headless corpus test (ticket 0026, ADR D23: examples are fixtures).
 *
 * For every file of every home (`examples/` and `fixtures/`, read through
 * `corpus-files.ts`, ticket 0832): load it, validate the
 * definition with `parsePlotSpec`, then parse, analyze, plan and generate
 * code for the whole program with `compileProgram`, as the reconciler
 * does (ticket 0057). No GPU, no DOM.
 *
 * One test case per file, named by slug. New files are picked up
 * automatically. A gallery example is loaded and its definition validated,
 * but not planned: the gallery holds the largest programs (a few take
 * seconds each), and the docs' smoke run draws every one at merge (D23 A4
 * T6, ticket 2450). Guide figures and fixtures are planned. An example with `expectError: true` in its frontmatter
 * must instead fail somewhere along that path.
 */

import test from 'tape';
import { compileProgram, composeRegistry, parse, serialize, tokenize } from '@versiera/core';
import { analyze, type ProgramInput } from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import * as versiera from '@versiera/plot';
import { parsePlotSpec } from '@versiera/plot';
import { planDefinition, isShaderCell, isTextCell } from '@versiera/plot/internals';
import { loadExample, type Example, type ExampleScript } from '../src/examples/load.js';
import { compileScript, ExampleScriptError } from '../src/examples/script.js';
import { CORPUS_HOMES, corpusFiles, guidePageFiles } from './corpus-files.js';
import { seeProblems } from '../src/pages/gallery.js';

/** The core functions and the extended library, one registry for every case. */
const CONTEXT = { registry: composeRegistry([createExtendedLibrary()]) };

/**
 * Run one example through load → spec → `compileProgram`. Returns the
 * errors as messages that each quote the offending cell's text, or an
 * empty list when everything succeeds.
 */
function checkExample(example: Example): string[] {
  const { input, cells, inheritedKeys, displayProblems } = planDefinition(
    example.definition,
    CONTEXT
  );
  const { diagnostics } = compileProgram(input, CONTEXT);
  const sourceOf = (id: string) => {
    const cell = cells.find(c => c.id === id);
    return cell && isShaderCell(cell) ? cell.shader : cell?.value;
  };
  const errors: string[] = [];
  // Ticket 2062: the second run of `analyze`, which adds the default
  // colors, draws every cell as the first does. The first run is the
  // analysis of the program without the defaults.
  const kinds = (p: ProgramInput) =>
    [...analyze(p, CONTEXT).value.drawings].map(([id, d]) => `${id}:${d.drawable.kind}`);
  const first = kinds({
    ...input,
    cells: input.cells.map(({ colorDefaults: _defaults, ...c }) => c),
  });
  const second = kinds(input);
  if (first.join() !== second.join()) {
    errors.push(`the default colors change what is drawn: ${first} → ${second}`);
  }
  for (const p of displayProblems) errors.push(`\`display.${p.key}\`: ${p.message}`);
  for (const d of diagnostics) {
    if (d.severity !== 'error') continue;
    // An inherited expression a cell cannot read is the plot's one warning (ticket 2277).
    const key = d.path?.[2] === 'display' ? String(d.path[3]) : undefined;
    if (key !== undefined && inheritedKeys.get(d.cellId ?? '')?.has(key)) continue;
    const at = d.cellId === undefined ? (d.path ?? []).join('.') : sourceOf(d.cellId);
    errors.push(`\`${at}\`: ${d.message}`);
  }
  return errors;
}

/** A minimal example file with the given cells, for the cases below. */
function syntheticExample(values: string[]): Example {
  // Cells need ids (ticket 0033).
  const cells = values.map((value, i) => ({ id: `c${i}`, value }));
  return loadExample(
    'synthetic.md',
    `---\ntitle: Synthetic\n---\n\n\`\`\`json\n${JSON.stringify({ cells })}\n\`\`\`\n`
  );
}

// Ticket 0099: a typo'd function name or a wrong argument count must fail
// before drawing, quoting the cell that makes the call.
test('corpus: unknown function fails at plan time, quoting its cell', t => {
  const errors = checkExample(syntheticExample(['a := 2', 'y = a * nosuchfn(x)']));
  t.equal(errors.length, 1, 'one failure');
  t.ok(errors[0]?.includes('`y = a * nosuchfn(x)`'), `quotes the calling cell: ${errors[0]}`);
  t.notOk(errors[0]?.includes('`a := 2`'), 'does not blame the other cell');
  t.ok(errors[0]?.includes('nosuchfn'), 'names the function');
  t.end();
});

test('corpus: wrong arity fails at plan time, naming function and arity', t => {
  const errors = checkExample(syntheticExample(['y = sin(x, x, x)']));
  t.equal(errors.length, 1, 'one failure');
  t.ok(errors[0]?.includes('`y = sin(x, x, x)`'), `quotes the cell: ${errors[0]}`);
  // Ticket 0315: the arity message names the function and both counts.
  t.ok(
    errors[0]?.includes('`sin(x)` takes 1 argument, not 3'),
    `names the function and its arity: ${errors[0]}`
  );
  t.end();
});

// Ticket 0261: a definition cycle fails each cell in it, and only those.
test('corpus: a definition cycle fails each of its cells, quoting them', t => {
  const errors = checkExample(syntheticExample(['a := b', 'b := a', 'm := 3', 'y = m * x']));
  t.equal(errors.length, 2, 'two failures');
  t.ok(errors[0]?.startsWith('`a := b`'), `quotes the first cell: ${errors[0]}`);
  t.ok(errors[1]?.startsWith('`b := a`'), `quotes the second cell: ${errors[1]}`);
  t.end();
});

// Ticket 0034: a name that is neither an axis nor defined is an error
// for the cell that uses it, and only that cell.
test('corpus: unresolved name fails, quoting its cell', t => {
  const errors = checkExample(syntheticExample(['a := 2', 'y = a * sin(xx)']));
  t.equal(errors.length, 1, 'one failure');
  t.ok(errors[0]?.includes('`y = a * sin(xx)`'), `quotes the cell: ${errors[0]}`);
  t.ok(errors[0]?.includes('`xx` is not defined'), 'names the unresolved name');
  t.end();
});

// Every home: the gallery and the fixtures (D23 A2 G3, ticket 0832).
const files = corpusFiles();

test('corpus: examples/ contains at least one example', t => {
  const examples = files.filter(f => f.home === 'examples').length;
  t.ok(examples > 0, `${examples} example file(s) found, ${files.length} in all homes`);
  t.end();
});

// D23 A2 G2: one namespace of slugs across homes.
test('corpus: slugs are unique across homes', t => {
  t.doesNotThrow(() => corpusFiles(), 'no slug is in two homes');
  const slugs = files.map(f => f.slug);
  t.equal(new Set(slugs).size, slugs.length, `${slugs.length} distinct slugs`);
  t.throws(
    () => corpusFiles({ examples: CORPUS_HOMES.examples, fixtures: CORPUS_HOMES.examples }),
    /"([^"]+)" is in both examples\/\1\.md and fixtures\/\1\.md/,
    'a slug in two homes throws, naming both'
  );
  t.end();
});

// Ticket 2125: an example's `see` names guide pages, at most three.
test("corpus: every gallery example's `see` names guide pages", t => {
  const pages = new Set(guidePageFiles().map(f => f.page.slug));
  t.ok(pages.has('points'), 'the guide has its pages');
  for (const file of files.filter(f => f.home === 'examples')) {
    t.deepEqual(seeProblems(file.label, file.load(), pages), [], file.label);
  }
  const bad = loadExample(
    'examples/bad-see.md',
    '---\ntitle: Bad\nsee: [points, no-such-page, points, view]\n---\n\n```json\n{ "cells": [] }\n```\n'
  );
  t.deepEqual(
    seeProblems('examples/bad-see.md', bad, pages),
    [
      'examples/bad-see.md: `see` names `no-such-page`, which is not a guide page',
      'examples/bad-see.md: `see` names `points` twice',
      'examples/bad-see.md: `see` names 4 pages; an example names at most 3',
    ],
    'a slug that is not a page fails, naming the file and the slug'
  );
  t.end();
});

for (const { slug, home, load } of files) {
  test(`corpus: ${slug}`, t => {
    let expectError = false;
    let errors: string[];
    try {
      // A format error fails the test even with `expectError: true`: a
      // malformed file is never the error an example means to show.
      const example = load();
      if (home === 'examples') {
        parsePlotSpec(example.definition);
        t.pass(`${slug} loads and its definition is valid`);
        t.end();
        return;
      }
      expectError = example.meta.expectError === true;
      errors = checkExample(example);
    } catch (e) {
      // ExampleFormatError, SchemaError from parsePlotSpec, or anything
      // else unexpected.
      t.fail((e as Error).message);
      t.end();
      return;
    }

    if (expectError) {
      t.ok(errors.length > 0, `${slug} has expectError: true and fails as expected`);
      for (const err of errors) t.comment(err);
    } else if (errors.length === 0) {
      t.pass(`${slug} parses and plans`);
    } else {
      for (const err of errors) t.fail(err);
    }
    t.end();
  });
}

/**
 * Run an example's `js` block (ticket 0069) headless: it must compile,
 * import only names `versiera` exports, and run to completion
 * against a fake plot that records `attachLayer` calls and holds the values
 * of the definition's sliders. GPU callbacks (`init`, `frame`) need a device
 * and are not called, nor is an animation frame.
 */
async function runScriptHeadless(
  file: string,
  script: ExampleScript,
  definition: unknown = { cells: [] }
): Promise<{ attached: number; buttons: string[]; cleanup: boolean }> {
  const run = compileScript(file, script, versiera as unknown as Record<string, unknown>);
  let attached = 0;
  const buttons: string[] = [];
  const values = new Map<string, unknown>();
  for (const cell of (definition as { cells: { value?: string; slider?: unknown }[] }).cells) {
    const [name, value] = (cell.value ?? '').split(':=').map(s => s.trim());
    if (cell.slider && value !== undefined) values.set(name, Number(value));
  }
  const g = globalThis as Record<string, unknown>;
  g.requestAnimationFrame ??= () => 0;
  g.cancelAnimationFrame ??= () => {};
  const plot = {
    getValue: (name: string) => values.get(name),
    setValue: (name: string, value: unknown) => void values.set(name, value),
    on: () => () => {},
    attachLayer(options: { frame?: unknown }) {
      if (typeof options.frame !== 'function') throw new Error('attachLayer without a frame');
      attached++;
      let mode = 'reactive';
      return {
        invalidate() {},
        detach() {},
        setRenderMode: (m: string) => void (mode = m),
        get renderMode() {
          return mode;
        },
      };
    },
  };
  const ui = {
    button: (label: string, _onClick: () => void) => {
      buttons.push(label);
      return { setLabel() {} };
    },
    status() {},
  };
  const cleanup = await run({ plot, ui });
  cleanup?.();
  return { attached, buttons, cleanup: cleanup !== null };
}

for (const { label, load } of files) {
  let example: Example;
  try {
    example = load();
  } catch {
    continue; // a malformed file fails its own corpus test
  }
  const script = example.script;
  if (!script) continue;
  test(`corpus: ${example.slug} js block runs headless`, async t => {
    try {
      const r = await runScriptHeadless(label, script, example.definition);
      t.pass(
        `ran: ${r.attached} layer(s) attached, buttons [${r.buttons.join(', ')}]${
          r.cleanup ? ', cleanup returned' : ''
        }`
      );
    } catch (e) {
      t.fail((e as Error).message);
    }
  });
}

test('corpus: a js block importing a missing name fails before running', t => {
  const script: ExampleScript = {
    text: '',
    imports: [['NoSuchExport', 'NoSuchExport']],
    body: '',
    line: 7,
  };
  t.throws(
    () => compileScript('x.md', script, versiera as unknown as Record<string, unknown>),
    (e: unknown) => e instanceof ExampleScriptError && /x\.md:7: .*NoSuchExport/.test(String(e))
  );
  const bad: ExampleScript = { text: '', imports: [], body: 'plot.(', line: 3 };
  t.throws(
    () => compileScript('x.md', bad, {}),
    (e: unknown) => e instanceof ExampleScriptError && /x\.md:3: .*does not compile/.test(String(e))
  );
  t.end();
});

// Tickets 0244 and 0247: every cell's printed form parses back to the same
// tree, compared by structural hash. The viewer shows cells through the
// serializer, so printed text that re-parses differently misstates a cell.
test('corpus: every cell prints as text that parses back to the same tree', t => {
  let count = 0;
  for (const { slug, load } of files) {
    let example: Example;
    try {
      example = load();
    } catch {
      continue; // a malformed file fails its own corpus test
    }
    for (const cell of parsePlotSpec(example.definition).cells ?? []) {
      if (isTextCell(cell) || isShaderCell(cell)) continue;
      let ast;
      try {
        ast = parse(tokenize(cell.value));
      } catch {
        continue; // a cell that does not parse fails its own corpus test
      }
      const printed = serialize(ast);
      const label = `${slug}: \`${cell.value}\` → \`${printed}\``;
      let again: string;
      try {
        again = parse(tokenize(printed)).hash;
      } catch (e) {
        t.fail(`${label} does not parse: ${(e as Error).message}`);
        continue;
      }
      if (again !== ast.hash) t.fail(`${label} parses as a different tree`);
      count++;
    }
  }
  t.ok(count > 0, `${count} cells round-trip`);
  t.end();
});
