/**
 * The language reference (ticket 0031) cannot drift from the parser:
 * every sample on the page is parsed, serialized and run through
 * `compileProgram` here (the page's own `planSample`, as `Plot` runs a
 * definition), and must read as, and do, what the page says.
 */
import test from 'tape';
import {
  getOperatorPrecedence,
  getProducedName,
  parseRecovering,
  serialize,
  type AST,
} from '@versiera/core';
import { LIMITS, type DrawableKind } from '@versiera/core/analysis';
import { parsePlotSpec, type Cell } from '@versiera/plot';
// The drawing table is internal to the plot package (ticket 0037); read it
// from the built module so "draws" here means what it means in `Plot`.
import { chooseDrawingFor, rendererFor, isShaderCell, isTextCell } from '@versiera/plot/internals';
import { LANGUAGE_SECTIONS, languageReference } from './reference-files.js';
import { loadLanguageReference, SYSTEM_NAMES_PLACEHOLDER } from '../src/pages/language-markdown.js';
import {
  OPERATOR_TABLE,
  entryHref,
  languagePages,
  languageRedirect,
  limitRows,
  planSample,
  sectionSamples,
  systemNamesTable,
  type LanguageSample,
  type SampleStatus,
} from '../src/pages/language.js';
import { parseRoute, languageHref, languageSectionHref, sectionHref } from '../src/pages/routes.js';
/** A sample as a cell reads it: completed at its end when it ends early (ticket 0545). */
const parseCell = (src: string): AST | null => parseRecovering(src).ast;

interface Outcome {
  readsAs?: string;
  status: SampleStatus;
  errors: string[];
}

/** What actually happens to a sample as a cell in a plot. */
function run(sample: LanguageSample): Outcome {
  let ast: AST | null;
  try {
    ast = parseCell(sample.source);
  } catch {
    // As a cell says it, which knows the functions (`sin x`).
    return { status: 'error', errors: planSample(sample.source, sample.with).errors };
  }
  // `y = ` (ticket 0545): no AST, a warning, and nothing drawn.
  if (!ast) return { status: 'not-drawn', errors: planSample(sample.source, sample.with).errors };
  const readsAs = serialize(ast);
  const { errors, drawable: kind } = planSample(sample.source, sample.with);
  const drawable = kind as DrawableKind | undefined;
  if (errors.length > 0) return { readsAs, status: 'error', errors };

  if (
    drawable !== undefined &&
    drawable !== 'none' &&
    rendererFor(chooseDrawingFor(drawable, undefined).drawing.kind) !== undefined
  ) {
    return { readsAs, status: 'draws', errors };
  }
  // A definition draws nothing by design. (An axis-named `:=` is a
  // `resolve` error, D27 §3, so it never gets here.)
  const inner = ast.type === 'ExpressionStatement' ? ast.expression : ast;
  const isDefinition =
    ast.type === 'FunctionDefinition' ||
    inner.type === 'Destructure' ||
    getProducedName(ast) !== null;
  if (isDefinition) {
    return { readsAs, status: 'defines', errors };
  }
  return { readsAs, status: 'not-drawn', errors };
}

test('pages/language: every sample reads as and does what the page says', t => {
  let count = 0;
  for (const section of LANGUAGE_SECTIONS) {
    for (const sample of sectionSamples(section)) {
      count++;
      const got = run(sample);
      const label = `[${section.id}] \`${sample.source}\``;
      t.equal(got.readsAs, sample.readsAs, `${label} reads as ${sample.readsAs ?? '(no parse)'}`);
      t.equal(
        got.status,
        sample.status,
        `${label} ${sample.status}${got.errors.length ? `: ${got.errors.join('; ')}` : ''}`
      );
      if (sample.status === 'error') {
        t.ok(sample.error, `${label} names the error it expects`);
        t.ok(
          got.errors.some(m => m.includes(sample.error ?? '\0')),
          `${label} error mentions "${sample.error}" (got: ${got.errors.join('; ')})`
        );
      } else {
        t.equal(sample.error, undefined, `${label} has no error text`);
      }
    }
  }
  // 197 before the reference became a page per section (ticket 2122).
  t.ok(count >= 197, `${count} samples checked`);
  t.end();
});

test('pages/language: every reads-as form parses back to the same tree (ticket 0234)', t => {
  for (const section of LANGUAGE_SECTIONS) {
    for (const sample of sectionSamples(section)) {
      if (sample.readsAs === undefined) continue;
      const label = `[${section.id}] \`${sample.source}\` → \`${sample.readsAs}\``;
      let again: string | undefined;
      try {
        again = parseCell(sample.readsAs)?.hash;
      } catch (e) {
        t.fail(`${label} does not parse: ${(e as Error).message}`);
        continue;
      }
      t.equal(again, parseCell(sample.source)?.hash, label);
    }
  }
  t.end();
});

test('pages/language: live examples plan without errors', t => {
  for (const section of LANGUAGE_SECTIONS) {
    if (!section.live) continue;
    const spec = parsePlotSpec(section.live.definition);
    const cells = spec.cells!.filter((c): c is Cell => !isTextCell(c) && !isShaderCell(c));
    for (const c of cells) {
      const others = cells.filter(o => o !== c).map(o => o.value);
      t.deepEqual(
        planSample(c.value, others).errors,
        [],
        `${section.live.title}: cell ${c.id} plans`
      );
    }
  }
  t.end();
});

test('pages/language: the operator table matches the parser', t => {
  let previous = 0;
  for (const row of OPERATOR_TABLE) {
    const ranks = new Set(
      row.operators.map(op =>
        getOperatorPrecedence(
          (op === '^' ? '**' : op) as Parameters<typeof getOperatorPrecedence>[0]
        )
      )
    );
    t.equal(ranks.size, 1, `${row.operators.join(' ')} share one precedence`);
    const [rank] = ranks;
    t.ok(rank > previous, `${row.operators.join(' ')} bind tighter than the row above`);
    previous = rank;
  }
  // `**` is right-associative, as the table says: the exponent nests.
  // A parenthesized base stays the base (ticket 0204).
  const right = parseCell('a ** b ** c') as unknown as {
    expression: { type: string; terms: { type: string }[] };
  };
  t.equal(right.expression.type, 'Power');
  t.deepEqual(
    right.expression.terms.map(n => n.type),
    ['Identifier', 'Power'],
    'a ** (b ** c)'
  );
  const left = parseCell('(a ** b) ** c') as unknown as typeof right;
  t.deepEqual(
    left.expression.terms.map(n => n.type),
    ['Power', 'Identifier'],
    '(a ** b) ** c'
  );
  // Minus binds looser than a power.
  t.equal(serialize(parseCell('-2 ** 2')!), '-(2 ** 2)');
  t.end();
});

test('pages/language: the display section links the display properties (ticket 2123)', t => {
  const section = LANGUAGE_SECTIONS.find(s => s.id === 'display');
  t.ok(section, 'the page has a display section');
  t.ok(section?.prose?.includes('](/display)'), 'it links /display, which lists them');
  t.end();
});

test('pages/language: Color is entries, and every CSS notation is a sample (ticket 2129)', t => {
  const section = LANGUAGE_SECTIONS.find(s => s.id === 'color');
  t.equal(section?.prose, undefined, 'no prose');
  t.equal(section?.samples, undefined, 'no samples outside an entry');
  t.deepEqual(
    section?.entries?.map(e => e.id),
    ['css-color', 'channels', 'map', 'color-functions', 'normalize', 'centered']
  );
  const sources = sectionSamples(section!).map(s => s.source);
  for (const css of [
    '#',
    'hsl(',
    'hwb(',
    'lab(',
    'lch(',
    'oklab(',
    'oklch(',
    'color(display-p3',
    ' / ',
  ]) {
    t.ok(
      sources.some(s => s.includes(`color('`) && s.includes(css)),
      `a sample writes ${css.trim()} in a CSS string`
    );
  }
  t.deepEqual(
    LANGUAGE_SECTIONS.filter(s => s.prose !== undefined).map(s => s.id),
    ['display'],
    'Display properties is the one prose section: a line that links /display'
  );
  t.end();
});

test('pages/language: "Limits today" lists every limit in the math table (ticket 1336)', t => {
  const section = LANGUAGE_SECTIONS.find(s => s.id === 'limits');
  t.ok(section, 'the page has a limits section');
  t.deepEqual(
    limitRows().map(r => r.id),
    Object.keys(LIMITS),
    'one row per limit, in order'
  );
  for (const row of limitRows()) {
    t.ok(row.what.length > 0, `${row.id}: the row says what is not supported`);
  }
  // Every limit an entry names is a row of the table.
  for (const section of LANGUAGE_SECTIONS) {
    for (const entry of section.entries ?? []) {
      for (const limit of entry.limits ?? []) {
        if (limit.limit)
          t.ok(limit.limit in LIMITS, `${section.id}/${entry.id}: ${limit.limit} is a limit`);
        t.ok(
          /\binstead\b|:/.test(limit.text),
          `${section.id}/${entry.id}: the limit says what to write instead`
        );
      }
    }
  }
  t.end();
});

const wordsOf = (text: string): number => text.split(/\s+/).filter(Boolean).length;

test('pages/language: every entry has the same parts, within their budget (ticket 2122)', t => {
  const shown: number[] = [];
  const ids = new Set<string>();
  for (const section of LANGUAGE_SECTIONS) {
    t.ok(
      section.summary.length > 0 && section.summary.length <= 120,
      `${section.id}: a one-line summary`
    );
    for (const entry of section.entries ?? []) {
      const label = `${section.id}/${entry.id}`;
      t.notOk(ids.has(`${section.id}/${entry.id}`), `${label}: one id per page`);
      ids.add(label);
      t.ok(entry.form.length > 0, `${label}: has its form`);
      t.ok(
        entry.short.length > 0 && entry.short.length <= 60,
        `${label}: a short line for the quick reference`
      );
      t.ok(wordsOf(entry.rule) <= 60, `${label}: the rule is one sentence of at most 60 words`);
      for (const paragraph of (entry.detail ?? '').split(/\n\s*\n/)) {
        if (/^\s*(\||```)/.test(paragraph)) continue;
        t.ok(wordsOf(paragraph) <= 60, `${label}: a paragraph of the detail has at most 60 words`);
      }
      const n = entry.samples?.length ?? 0;
      t.ok(n <= 5, `${label}: ${n} samples shown, at most five`);
      shown.push(n);
      for (const sample of entry.samples ?? []) {
        t.ok((sample.note ?? '').length <= 160, `${label}: \`${sample.source}\`: a short note`);
      }
    }
  }
  const sorted = [...shown].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  t.ok(median <= 3, `the median entry shows ${median} samples`);
  t.end();
});

test('pages/language: a page per section; the old addresses land on it (ticket 2122)', t => {
  t.deepEqual(
    languagePages(languageReference).map(p => p.href),
    LANGUAGE_SECTIONS.map(s => languageSectionHref(s.id))
  );
  for (const section of LANGUAGE_SECTIONS) {
    t.deepEqual(parseRoute(languageSectionHref(section.id)), {
      page: 'language',
      section: section.id,
    });
    t.equal(
      languageRedirect(languageReference, sectionHref(languageHref(), `lang-${section.id}`)),
      languageSectionHref(section.id),
      `/language?s=lang-${section.id} opens its page`
    );
    for (const entry of section.entries ?? []) {
      t.equal(entryHref(section, entry), `/language/${section.id}?s=${entry.id}`);
    }
  }
  t.equal(languageRedirect(languageReference, languageHref()), null, 'the overview stays');
  t.equal(
    languageRedirect(languageReference, sectionHref(languageHref(), 'lang-nope')),
    null,
    'an unknown section stays'
  );
  t.equal(
    languageRedirect(languageReference, sectionHref(languageSectionHref('tuples'), 'tuple')),
    null
  );
  t.end();
});

test('pages/routes: language reference route', t => {
  t.deepEqual(parseRoute(languageHref()), { page: 'language' });
  t.deepEqual(parseRoute('#/language/'), { page: 'language' });
  t.end();
});

test('a malformed language file is an error that names it (ticket 2789)', t => {
  const overview = { file: 'reference/language.md', text: '# L\n\nLede.\n\n1. [A](/language/a)\n' };
  const load = (text: string) => () => loadLanguageReference(overview, { a: text }, '');
  t.doesNotThrow(load('# A\n\nSummary.\n'), 'a section of a title and a summary');
  const cases: [string, RegExp][] = [
    ['A\n', /a\.md: a section starts with its `# title`/],
    ['# A\n\nS.\n\n## Entry\n', /a\.md: expected an entry/],
    ['# A\n\nS.\n\n## E {#e}\n\nRule.\n', /a\.md: entry #e: its Form and In short/],
    [
      '# A\n\nS.\n\n## E {#e}\n\n- **Form:** `e`\n- **In short:** it\n\nRule.\n\n```samples\nsource: 1\n```\n',
      /a\.md: a sample needs a source and a status/,
    ],
    [
      '# A\n\nS.\n\n## E {#e}\n\n- **Form:** `e`\n- **In short:** it\n\nRule.\n\n```samples\nsource: 1\nstatus: shows\n```\n',
      /a\.md: a sample's status is one of/,
    ],
    ['# B\n\nS.\n', /language\.md: reference\/language\/a\.md is titled "B", listed as "A"/],
  ];
  for (const [text, message] of cases) t.throws(load(text), message, String(message));
  t.throws(
    () => loadLanguageReference(overview, { a: '# A\n\nS.\n', b: '# B\n\nS.\n' }, ''),
    /reference\/language\/b\.md is not listed/
  );
  t.throws(() => loadLanguageReference(overview, {}, ''), /a\.md is listed and missing/);
  t.end();
});

test('the @ names table is printed from math (ticket 2789)', t => {
  const entry = LANGUAGE_SECTIONS.find(s => s.id === 'host')?.entries?.find(
    e => e.id === 'host-values'
  );
  t.ok(entry?.detail?.includes(systemNamesTable()), "the host values' detail holds the table");
  t.notOk(entry?.detail?.includes(SYSTEM_NAMES_PLACEHOLDER), 'and not its placeholder');
  t.end();
});
