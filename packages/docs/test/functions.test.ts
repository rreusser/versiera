import test from 'tape';
import katex from 'katex';
import { readFileSync } from 'node:fs';
import {
  CATALOG_PLACES,
  DESCRIPTION_LENGTH,
  FUNCTION_GROUPS,
  LANGUAGE_FORMS,
  OperationRegistry,
  languageForm,
  type SampleCell,
} from '@versiera/core';
import { COLOR_MAPS } from '@versiera/core/color';
import { allDocsLibraries } from '../src/libraries.js';
import type { Example } from '../src/examples/load.js';
import {
  OPERATOR_FORMS,
  mapGradient,
  buildFunctionReference,
  coverageByLibrary,
  examplesByName,
  formatMapping,
  formatOperatorSignature,
  formatSignature,
  guidePagesByName,
  EXTENDED_HOWTO,
  bestMatch,
  filterIndex,
  orderIndex,
  sampleDefinition,
  sourceName,
} from '../src/pages/functions.js';
import { headingId } from '../src/pages/shell.js';
import { docsLibraries } from '../src/libraries.js';
import { compileProgram, composeRegistry } from '@versiera/core';
import { planDefinition } from '@versiera/plot/internals';
import { loadGuidePage } from '../src/examples/guide.js';
import { parseRoute, functionsHref } from '../src/pages/routes.js';

const reference = buildFunctionReference(allDocsLibraries());

test('pages/functions: every registered function and constant has documentation', t => {
  for (const fn of reference.functions) {
    t.ok(fn.documentation?.trim(), `function ${fn.name} has a documentation string`);
  }
  for (const c of reference.constants) {
    t.ok(c.documentation?.trim(), `constant ${c.name} has a documentation string`);
  }
  t.end();
});

test('pages/functions: lists exactly the names the default registry resolves', t => {
  const registry = new OperationRegistry();
  for (const lib of allDocsLibraries()) registry.registerLibrary(lib);
  // `fft`, `roots`, … are functions of the language, and `text$same` is internal.
  const registered = new Set(
    registry
      .getLibraries()
      .flatMap(l => l.operations.map(o => o.name))
      .filter(n => !languageForm(n) && !n.includes('$'))
  );
  t.deepEqual(
    [...reference.functions, ...reference.operators].map(f => f.name).sort(),
    [...registered].sort(),
    'one entry per registered operation name, as a function or an operator'
  );
  t.deepEqual(
    reference.constants.map(c => c.name).sort(),
    registry
      .getAllConstants()
      .map(c => c.name)
      .sort(),
    'one entry per registered constant'
  );
  for (const fn of [...reference.functions, ...reference.operators]) {
    for (const sig of fn.signatures) {
      const chosen = registry.findSignature(fn.name, sig.argTypes);
      t.equal(
        chosen?.returnType,
        sig.returnType,
        `${formatSignature(fn.name, sig)} is what a call resolves to`
      );
      t.equal(
        sig.targets.includes('wgsl'),
        chosen?.targets.wgsl !== undefined,
        `${fn.name}(${sig.argTypes.join(', ')}) WGSL coverage matches the registry`
      );
    }
  }
  t.end();
});

test('pages/functions: GPU coverage is per function and partial (D4)', t => {
  const get = (name: string) => reference.functions.find(f => f.name === name);
  t.equal(get('sin')?.gpu, true, 'sin has a WGSL implementation');
  t.equal(get('ellipk')?.gpu, false, 'ellipk is CPU only');
  t.deepEqual(get('ellipk')?.signatures[0].targets, ['js-runtime']);
  t.ok(get('ellipk')?.url, 'extended functions carry their reference URL');
  t.equal(get('besselj0')?.gpu, true, 'besselj0 has a WGSL helper (ticket 0281)');
  t.deepEqual(get('besselj0')?.signatures[0].targets, ['js-runtime', 'wgsl']);
  // Tickets 0297, 1191: ζ runs on the GPU on complex and on real numbers.
  const zeta = get('riemannZeta');
  t.equal(zeta?.gpu, true, 'riemannZeta has a WGSL signature');
  t.deepEqual(
    zeta?.signatures.map(s => [s.argTypes.join(','), s.targets.includes('wgsl')]),
    [
      ['real', true],
      ['complex', true],
    ],
    'riemannZeta(real) and riemannZeta(complex) run on the GPU'
  );
  t.end();
});

test('pages/functions: every function links to a reference page (tickets 0252, 0265)', t => {
  const missing = reference.functions.filter(f => !f.url).map(f => f.name);
  t.deepEqual(missing, [], 'every function has a url');
  t.match(
    reference.functions.find(f => f.name === 'conj')?.url ?? '',
    /Complex_conjugate$/,
    'a complex-only operation links to its own page'
  );
  t.match(
    reference.functions.find(f => f.name === 'sin')?.url ?? '',
    /Math\/sin$/,
    'sin links to MDN Math.sin'
  );
  t.end();
});

/** Functions whose page documents several, or is named otherwise. */
const PAGE_OF: Readonly<Record<string, string>> = {
  // One stdlib.io page for the four Jacobi functions, one for both integrals.
  sn: 'ellipj',
  cn: 'ellipj',
  dn: 'ellipj',
  am: 'ellipj',
  si: 'sici',
  ci: 'sici',
};

test('pages/functions: each function names its arguments, itself and its own page (1419)', t => {
  const plain = (s: string) => s.toLowerCase().replace(/[-_]/g, '');
  const all = [...reference.functions, ...reference.operators];
  const named = new Map<string, string>();
  for (const fn of all) {
    const fullName = fn.fullName?.trim() ?? '';
    t.ok(fullName && fn.documentation?.trim(), `${fn.name}: a full name and a sentence`);
    t.notOk(named.get(fullName), `${fn.name}: no other function is the ${fullName}`);
    named.set(fullName, fn.name);
    const arity = Math.max(...fn.signatures.map(s => s.argTypes.length));
    const params = reference.index.find(r => r.name === fn.name)?.entry.params;
    t.equal(params?.length, arity, `${fn.name}: params name its arguments`);
    t.ok(fn.url, `${fn.name}: a link`);
    // Pages filed by function name; DLMF and Wikipedia file by subject.
    if (/stdlib\.io|developer\.mozilla\.org/.test(fn.url ?? '')) {
      const page = fn.url!.split('/').pop()!;
      t.equal(plain(page), plain(PAGE_OF[fn.name] ?? fn.name), `${fn.name}: its own page`);
    }
  }
  t.end();
});

test('pages/functions: examples are found by the names their cells use', t => {
  const ex = (slug: string, values: string[]): Example => ({
    slug,
    meta: { title: slug, tags: [] },
    prose: '',
    definition: { cells: values.map((value, i) => ({ id: `c${i}`, value })) },
    definitionText: '',
  });
  const usage = examplesByName([
    ex('a', ['y = sin(x) * pi']),
    ex('b', ['y = sin(2 * x)', 'z = 1']),
    ex('c', []),
  ]);
  t.deepEqual(usage.get('sin'), ['a', 'b']);
  t.deepEqual(usage.get('pi'), ['a']);
  t.equal(usage.get('cos'), undefined);
  t.end();
});

test('pages/routes: function reference route', t => {
  t.deepEqual(parseRoute(functionsHref()), { page: 'functions' });
  t.deepEqual(parseRoute('#/functions/'), { page: 'functions' });
  t.end();
});

// Ticket 0195: operator operations are listed as operators, by a rule
// (`OPERATOR_FORMS`), and real arithmetic is not shown as CPU-only.
test('pages/functions: operator operations are listed as operators', t => {
  const names = reference.functions.map(f => f.name);
  for (const name of Object.keys(OPERATOR_FORMS)) {
    t.notOk(names.includes(name), `${name} is not in the function list`);
  }
  t.deepEqual(
    reference.operators.map(o => o.name),
    Object.keys(OPERATOR_FORMS).filter(n => reference.operators.some(o => o.name === n)),
    'operators keep OPERATOR_FORMS order'
  );
  for (const name of ['add', 'subtract', 'multiply', 'divide', 'neg', 'inv', 'mod', 'pow']) {
    const op = reference.operators.find(o => o.name === name);
    const real = op?.signatures.find(s => s.argTypes.every(a => a === 'real'));
    t.ok(real?.targets.includes('wgsl'), `real ${OPERATOR_FORMS[name].form} runs on the GPU`);
  }
  const add = reference.operators.find(o => o.name === 'add')!;
  t.equal(formatOperatorSignature(add, add.signatures[0]), 'real + real → real');
  const neg = reference.operators.find(o => o.name === 'neg')!;
  t.equal(formatOperatorSignature(neg, neg.signatures[0]), '-real → real');
  const inv = reference.operators.find(o => o.name === 'inv')!;
  t.equal(formatOperatorSignature(inv, inv.signatures[0]), '1 / real → real');
  t.end();
});

// Ticket 0078: the GPU coverage table is generated from the registry.
test('pages/functions: GPU coverage by library', t => {
  const rows = coverageByLibrary(reference);
  t.deepEqual(
    rows.map(r => r.library),
    ['builtin-real', 'builtin-complex', 'extended'],
    'one row per library, in registration order'
  );
  const all = [...reference.functions, ...reference.operators];
  for (const row of rows) {
    t.deepEqual(
      [...row.gpu, ...row.cpuOnly].sort(),
      [...row.names].sort(),
      `${row.library}: GPU and CPU-only partition its names`
    );
    for (const name of row.gpu) {
      const entry = all.find(f => f.name === name);
      t.ok(
        entry?.signatures.some(s => s.library === row.library && s.targets.includes('wgsl')),
        `${row.library}: ${name} has a WGSL signature from this library`
      );
    }
  }
  const extended = rows.find(r => r.library === 'extended');
  t.ok(extended?.cpuOnly.includes('ellipk'), 'ellipk is CPU-only in the extended library');
  t.ok(
    extended?.gpu.includes('besselj0'),
    'besselj0 is on the GPU in the extended library (ticket 0281)'
  );
  t.ok(extended?.gpu.includes('riemannZeta'), 'complex riemannZeta counts as GPU (ticket 0297)');
  t.notOk(
    extended?.names.includes('sin'),
    'sin resolves to builtin-real, not the extended library'
  );
  t.end();
});

test('pages/functions: each real signature shows its real domain (ticket 0209)', t => {
  const all = [...reference.functions, ...reference.operators];
  const domain = (name: string, argTypes: string) =>
    all.find(f => f.name === name)?.signatures.find(s => s.argTypes.join(',') === argTypes)
      ?.realDomain;
  t.equal(domain('sqrt', 'real'), '[0, ∞)', 'sqrt');
  t.equal(domain('log', 'real'), '[0, ∞)', 'log');
  t.equal(domain('log2', 'real'), '[0, ∞)', 'log2');
  t.equal(domain('log10', 'real'), '[0, ∞)', 'log10');
  t.equal(domain('asin', 'real'), '[−1, 1]', 'asin');
  t.equal(domain('acosh', 'real'), '[1, ∞)', 'acosh (builtin-real, ticket 1151)');
  t.equal(domain('acsc', 'real'), '|x| ≥ 1', 'acsc: a union of intervals');
  t.equal(domain('pow', 'real,real'), 'base ≥ 0, or an integer exponent', 'pow');
  t.equal(domain('sin', 'real'), 'ℝ', 'a total function reads ℝ');
  t.equal(domain('sqrt', 'complex'), undefined, 'a complex signature has none');
  for (const fn of all) {
    for (const sig of fn.signatures) {
      const real = sig.returnType === 'real' && sig.argTypes.every(a => a === 'real');
      if (real) t.ok(sig.realDomain, `${formatSignature(fn.name, sig)} shows a domain`);
    }
  }
  t.end();
});

// D23 A2 G6, ticket 0832: "Used in" lists gallery examples, not fixtures.
// The site hands the page `corpus.ts`'s `examples`, which globs `examples/`
// only; the fixtures are a module of their own, imported nowhere eagerly.
test('pages/functions: "used in" reads the gallery, not the fixtures', t => {
  const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const main = src('../src/main.ts');
  t.match(
    main,
    /\(content, guide\) =>\s*renderFunctionReference\(content, [^,]+, examples, guide\)/,
    'main.ts passes the gallery examples and the guide'
  );
  // The shell (ticket 2112) renders the page once the guide's chunk has loaded.
  t.match(main, /loadGuide\(\)\.then\(pages =>/, 'the guide from its chunk');
  t.match(main, /import \{[^}]*\bexamples\b[^}]*\} from '\.\/pages\/corpus\.js'/, 'from corpus.ts');
  const corpus = src('../src/pages/corpus.ts');
  const globs = [...corpus.matchAll(/import\.meta\.glob\(([^)]*)\)/g)].map(m => m[1] ?? '');
  t.equal(globs.length, 1, 'corpus.ts has one glob');
  t.ok(globs[0]?.includes('examples/') && !globs[0].includes('fixtures'), 'over examples/ only');
  t.ok(/import\('\.\/fixtures\.js'\)/.test(corpus), 'fixtures load by dynamic import');
  t.ok(/import\('\.\/guide-pages\.js'\)/.test(corpus), 'the guide loads by dynamic import');
  for (const file of ['../src/main.ts', '../src/pages/corpus.ts', '../src/pages/functions.ts']) {
    t.notOk(/from '[^']*fixtures\.js'/.test(src(file)), `${file} imports no fixtures statically`);
    t.notOk(/from '[^']*guide-pages\.js'/.test(src(file)), `${file} imports no guide statically`);
  }
  t.end();
});

// D23 A2 G6, ticket 0833: "Used in" lists guide pages whose figures use a name.
test('pages/functions: guide pages are found by the names their figures use', t => {
  const page = loadGuidePage(
    'guide/p.md',
    [
      '---',
      'title: P',
      'kind: how-to',
      'topic: drawing',
      'label: L',
      'summary: S',
      '---',
      '',
      '```json id=f-one',
      '{ "cells": [{ "value": "y = sin(x)" }] }',
      '```',
      '',
      '```json id=f-two',
      '{ "cells": [{ "value": "y = sin(x) + cos(x)" }] }',
      '```',
    ].join('\n')
  );
  const usage = guidePagesByName([page]);
  t.deepEqual(usage.get('sin'), ['p'], 'a page is listed once, however many figures use the name');
  t.deepEqual(usage.get('cos'), ['p']);
  t.equal(usage.get('tan'), undefined);
  t.end();
});

test("pages/functions: if's notation is the latex target's cases block (ticket 1064)", t => {
  t.equal(
    reference.index.find(r => r.name === 'if')?.notation,
    '\\begin{cases} a & \\text{if } c \\\\ b & \\text{otherwise} \\end{cases}'
  );
  t.end();
});

test('pages/functions: Jacobi sn, cn, dn run on the GPU, real and complex (ticket 1102)', t => {
  const rows = coverageByLibrary(reference);
  const extended = rows.find(r => r.library === 'extended');
  for (const name of ['sn', 'cn', 'dn']) {
    const fn = reference.functions.find(f => f.name === name);
    t.deepEqual(
      fn?.signatures.map(s => [s.argTypes.join(','), s.targets.includes('wgsl')]),
      [
        ['real,real', true],
        ['complex,real', true],
      ],
      `${name}(real, real) and ${name}(complex, real) both have WGSL`
    );
    t.ok(extended?.gpu.includes(name), `${name} counts as GPU in the extended library`);
  }
  t.end();
});

test('pages/functions: every map colormap lists has a gradient (ticket 1311)', t => {
  const maps = reference.index.find(r => r.name === 'colormap')?.entry.maps ?? [];
  t.equal(maps.length, COLOR_MAPS.length);
  for (const m of maps) {
    const stops = mapGradient(m.name).match(/rgb\(/g) ?? [];
    t.equal(stops.length, 64, `${m.name}: a gradient of 64 stops`);
  }
  t.end();
});

// Tickets 1368, 2124: the index at the top of the page, by group.
test('pages/functions: the index has one row per function, form, operator and constant, by group', t => {
  const onPage = [
    ...reference.functions.map(f => f.name),
    ...LANGUAGE_FORMS.map(f => f.name),
    ...reference.operators.map(o => o.name),
    ...reference.constants.map(c => c.name),
  ];
  t.deepEqual(
    reference.index.map(r => r.name).sort(),
    [...onPage].sort(),
    'exactly one row for each entry the page lists'
  );
  t.equal(new Set(onPage).size, onPage.length, 'and each entry once');
  for (const name of ['circle', 'sum', 'if', 'flow', 'pi', 'add']) {
    t.ok(
      reference.index.some(r => r.name === name),
      `${name} is a row`
    );
  }
  t.equal(reference.index.find(r => r.name === 'add')?.label, 'a + b', '+ is a row, as written');
  const groups = FUNCTION_GROUPS.map(g => g.id as string);
  const order = reference.index.map(r => groups.indexOf(r.group));
  t.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    'rows run group by group, in page order'
  );
  for (const op of reference.operators) {
    t.equal(
      reference.index.find(r => r.name === op.name)?.label,
      op.form,
      `${op.form} is labeled as written`
    );
  }
  for (const row of reference.index) {
    t.ok(row.fullName.trim(), `${row.label} has a common name`);
  }
  t.end();
});

test('pages/functions: every name has a group, from the catalog, and none is "other"', t => {
  const names = reference.index.map(r => r.name);
  const listed = Object.keys(CATALOG_PLACES);
  t.deepEqual(
    [...listed].sort(),
    [...names].sort(),
    'the catalog names exactly the rows: none missing, none stale'
  );
  t.deepEqual(
    reference.index.filter(r => r.group === 'other').map(r => r.name),
    [],
    'no row falls into "other"'
  );
  for (const group of FUNCTION_GROUPS) {
    if (group.id === 'other') continue;
    t.ok(
      reference.index.some(r => r.group === group.id),
      `group "${group.title}" has a row`
    );
  }
  t.deepEqual(
    reference.index
      .filter(r => r.group === 'bessel')
      .map(r => r.name)
      .slice(0, 3),
    ['besselj', 'besselj0', 'besselj1'],
    'a group lists in the catalog order'
  );
  t.end();
});

test('pages/functions: every index description is one line of at most 80 characters', t => {
  for (const row of reference.index) {
    t.ok(row.summary.trim(), `${row.label} has a description`);
    t.ok(
      row.summary.length <= DESCRIPTION_LENGTH,
      `${row.label}: ${row.summary.length} characters: ${row.summary}`
    );
    t.notOk(/\n/.test(row.summary), `${row.label}: one line`);
  }
  t.end();
});

test('pages/functions: the tags say real, complex, GPU or CPU only, extended', t => {
  const tags = (name: string) => reference.index.find(r => r.name === name)?.tags;
  t.deepEqual(tags('sin'), ['real', 'complex', 'gpu']);
  t.deepEqual(tags('conj'), ['complex', 'gpu']);
  t.deepEqual(tags('ellipk'), ['real', 'cpu', 'extended']);
  t.deepEqual(tags('besselj'), ['real', 'complex', 'gpu', 'extended']);
  t.deepEqual(tags('flow'), ['cpu']);
  t.deepEqual(tags('add')?.[0], 'operator');
  t.deepEqual(tags('pi'), ['constant']);
  t.deepEqual(tags('phi'), ['constant']);
  t.deepEqual(tags('eulerGamma'), ['constant', 'extended']);
  t.deepEqual(tags('sec'), ['real', 'complex', 'gpu']);
  for (const row of reference.index) {
    const fn = reference.functions.find(f => f.name === row.name);
    if (!fn) continue;
    t.equal(row.tags.includes('gpu'), fn.gpu, `${row.name}: GPU tag matches the registry`);
    t.equal(row.tags.includes('cpu'), !fn.gpu, `${row.name}: CPU only otherwise`);
  }
  t.end();
});

test('pages/functions: the filter narrows by name, common name and group', t => {
  const names = (q: string) => filterIndex(reference.index, q).map(r => r.name);
  const bessel = reference.index.filter(r => r.group === 'bessel').map(r => r.name);
  t.deepEqual(names('bessel'), bessel, '"bessel" leaves the Bessel functions');
  t.deepEqual(names('BESSEL'), bessel, 'case is ignored');
  t.ok(bessel.includes('hankel1'), 'by group: the Hankel functions are Bessel functions');
  t.deepEqual(
    names(''),
    reference.index.map(r => r.name),
    'an empty filter leaves every row'
  );
  t.deepEqual(
    names('   '),
    reference.index.map(r => r.name),
    'so does a blank one'
  );
  t.ok(names('round').includes('round'), '"round" finds round');
  t.ok(names('arg').includes('arg'), '"arg" finds arg');
  t.ok(names('floor').includes('floor'), '"floor" finds floor');
  t.ok(names('circle').includes('circle'), '"circle" finds circle');
  t.ok(names('arc tangent').includes('atan'), 'every word must match: "arc tangent"');
  t.ok(names('+').includes('add'), 'an operator by its symbol');
  t.ok(names('special').includes('gamma'), 'by the section a family sits under');
  t.deepEqual(names('no such thing'), [], 'nothing matches');
  const best = (q: string) => bestMatch(filterIndex(reference.index, q), q)?.name;
  t.equal(best('arg'), 'arg', 'Enter goes to the name typed, not the first row (atan2)');
  t.equal(best('bessel'), 'besselj', 'else the first name that starts with it');
  t.equal(best('a + b'), 'add', 'an operator as written');
  t.equal(best('tangent'), 'tan', 'else the first row');
  t.end();
});

test('pages/functions: A to Z orders by name, operators last', t => {
  const az = orderIndex(reference.index, 'az');
  t.equal(az.length, reference.index.length, 'every row');
  const named = az.filter(r => r.kind !== 'operator').map(r => r.name);
  t.deepEqual(
    named,
    [...named].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
    'by name'
  );
  t.deepEqual(
    az.filter(r => r.kind === 'operator').map(r => r.name),
    Object.keys(OPERATOR_FORMS),
    'the operators at the end, in their order'
  );
  t.deepEqual(orderIndex(reference.index, 'group'), reference.index, 'by group is the page order');
  t.end();
});

const SAMPLE_CONTEXT = { registry: composeRegistry(docsLibraries()) };

/** Plan `cells` as the plot does, display expressions included; the errors. */
function planSample(cells: readonly SampleCell[]): { errors: string[]; kinds: string[] } {
  const { input } = planDefinition(sampleDefinition(cells), SAMPLE_CONTEXT);
  const { value, diagnostics } = compileProgram(input, SAMPLE_CONTEXT);
  return {
    errors: diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    kinds: input.cells.map(c => value.plan.cells[c.id]?.drawing.drawable.kind ?? 'none'),
  };
}

test('pages/functions: every entry has a sample that calls it and draws', t => {
  for (const row of reference.index) {
    t.ok(row.sample.length > 0, `${row.label} has a sample`);
    if (row.sample.length === 0) continue;
    const text = row.sample
      .map(c => (typeof c === 'string' ? c : `${c.value} ${JSON.stringify(c.display)}`))
      .join('\n');
    const uses =
      row.kind === 'operator'
        ? text.includes(OPERATOR_FORMS[row.name].symbol)
        : new RegExp(`\\b${row.name}\\b`).test(text);
    t.ok(uses, `${row.label}: the sample uses it`);
    const { errors, kinds } = planSample(row.sample);
    t.deepEqual(errors, [], `${row.label}: ${text} plans without an error`);
    t.ok(
      kinds[kinds.length - 1] !== 'none',
      `${row.label}: its last cell draws (${kinds.join(', ')})`
    );
  }
  t.deepEqual(sampleDefinition(['y = x', { value: 'y = 1', display: { 'line-color': 'red' } }]), {
    cells: [{ value: 'y = x' }, { value: 'y = 1', display: { 'line-color': 'red' } }],
  });
  t.end();
});

// Reader copy cites no ADR and no ticket (D23 G10): the text the page
// shows from the registry and from the page's own tables included.
test('pages/functions: no rendered text cites an ADR or a ticket', t => {
  const CITATIONS = [
    /\bADRs?\s+D\d+/,
    /\(D\d+\b/,
    /\bD\d+\s*(?:§|G\d|C\d|A\d)/,
    /\btickets?\s+#?\d+/i,
    /(?<![\w&/])#\d{3,4}(?!\w)/,
  ];
  const shown = [
    ...reference.index.flatMap(r => [r.summary, r.fullName, ...r.signatures]),
    ...[...reference.functions, ...reference.operators].map(f => f.documentation ?? ''),
    ...reference.constants.map(c => c.documentation ?? ''),
    ...LANGUAGE_FORMS.map(f => f.documentation),
  ];
  const cited = shown.filter(s => CITATIONS.some(re => re.test(s)));
  t.deepEqual(cited, [], 'nothing shown cites');
  t.end();
});

test('pages/functions: the extended math library how-to is a guide section', t => {
  for (const howto of [EXTENDED_HOWTO]) {
    const file = new URL(`../guide/${howto.page}.md`, import.meta.url);
    const sections = new Set<string>();
    for (const m of readFileSync(file, 'utf8').matchAll(/^#{2,3}\s+(.*)$/gm))
      headingId(m[1], sections);
    t.ok(sections.has(howto.section), `${howto.page} has #${howto.section}`);
  }
  t.equal(
    sourceName(
      'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/sin'
    ),
    'MDN'
  );
  t.end();
});

test("pages/functions: each index row's signatures are the registry's", t => {
  const registry = new OperationRegistry();
  for (const lib of allDocsLibraries()) registry.registerLibrary(lib);
  for (const row of reference.index) {
    if (row.form || row.kind === 'constant') continue;
    const fromRegistry = registry.getAllSignatures(row.name).map(formatMapping);
    t.deepEqual(
      [...row.signatures].sort(),
      [...fromRegistry].sort(),
      `${row.label}: ${row.signatures.join('; ')}`
    );
  }
  const form = (name: string) => reference.index.find(r => r.name === name);
  for (const f of LANGUAGE_FORMS) {
    t.deepEqual(form(f.name)?.signatures, [f.usage], `${f.name} shows its usage`);
  }
  const sigs = (name: string) => form(name)?.signatures;
  t.deepEqual(sigs('besselj0'), ['ℝ → ℝ']);
  t.deepEqual(sigs('atan2'), ['(ℝ, ℝ) → ℝ']);
  t.deepEqual(sigs('abs'), ['ℝ → ℝ', 'ℂ → ℝ']);
  t.deepEqual(sigs('besselj'), ['(ℝ, ℝ) → ℝ', '(ℝ, ℂ) → ℂ']);
  t.deepEqual(sigs('inpolygon'), ['(ℂ, ℂ, ℂ, ℂ, …) → boolean']);
  t.end();
});

test('pages/functions: index notation is the latex target, with the arguments named', t => {
  const notation = (name: string) => reference.index.find(r => r.name === name)?.notation;
  t.equal(notation('besselj0'), 'J_0(x)');
  t.equal(notation('besselj'), 'J_{n}(x)', 'params name the order n');
  t.equal(notation('abs'), '\\left|x\\right|');
  t.equal(notation('floor'), '\\left\\lfloor x \\right\\rfloor');
  t.equal(notation('gamma'), '\\Gamma(x)');
  t.equal(notation('conj'), '\\overline{z}', 'a complex-only function reads z');
  t.equal(notation('atan2'), '\\operatorname{atan2}(y, x)', 'atan2(y, x)');
  t.match(notation('inpolygon') ?? '', /\\ldots\)$/, 'a variadic call ends with an ellipsis');
  for (const { name, entry } of reference.index) {
    const params = entry.params ?? [];
    t.equal(new Set(params).size, params.length, `${name}: argument names are distinct`);
  }
  for (const row of reference.index) {
    t.doesNotThrow(
      () => katex.renderToString(row.notation, { throwOnError: true, strict: 'error' }),
      `KaTeX parses ${row.notation}`
    );
  }
  t.end();
});
