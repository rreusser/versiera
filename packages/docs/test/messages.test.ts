/**
 * What the library says, case by case (ticket 1452; `docs/messages.md`).
 * `packages/docs/messages/*.json` pins each message, what it marks and
 * what its fixes make of the definition. Unit tests assert codes and
 * ranges; the wording is pinned here only.
 */
import test from 'tape';
import { readFileSync, readdirSync } from 'node:fs';
import { catalog, composeRegistry } from '@versiera/core';
import { DIAGNOSTIC_CODES, LIMITS, type Diagnostic } from '@versiera/core/analysis';
import { applyFix } from '@versiera/plot';
import { languagePages } from '../src/pages/language.js';
import { LANGUAGE_SECTIONS, languageReference } from './reference-files.js';
import { DEFINITION_SECTIONS } from './reference-files.js';
import { diagnosticsOf, markedText } from './corpus-program.js';

type Definition = { cells: ({ value: string } | { shader: string })[] };

interface MessageCase {
  code: string;
  limit?: string;
  severity?: 'warning' | 'info';
  definition: Definition;
  message: string;
  marks?: string;
  fixes?: { title: string; after: Definition }[];
  libraries?: [];
  also?: string[];
}

const DIR = new URL('../messages/', import.meta.url);
const CASES: [file: string, cases: MessageCase[]][] = readdirSync(DIR)
  .filter(name => name.endsWith('.json'))
  .map(name => [name, JSON.parse(readFileSync(new URL(name, DIR), 'utf8')) as MessageCase[]]);

/** Codes and limits no case here can report, and why. */
const UNREACHABLE: Readonly<Record<string, string>> = {
  'deep-nesting':
    'its text is hundreds of brackets long: `compiler/deep.test.ts` in math reports it',
  'internal-error': 'a site no text can reach; reaching one would be a bug',
  'unclosed-string':
    'a cell reads the string as closed, with `incomplete-input`; `math.parse` reports it',
  'compile-value': "the engine's `compile` and `code` report it, not a plot",
  'view-host-value': 'the viewer reports it, when it folds the view and the style',
  'drag-computed-points': 'the viewer reports it, which knows what a drag can move',
  'shaders-off': 'an option of the plot, which a definition does not hold',
  'draws-nothing-now': 'the evaluator reports it, at the values the sliders have',
  'stage-steps': 'the evaluator reports it, when a drawing is computed',
  'collection-size': 'the evaluator reports it, when a drawing is computed',
  'function-range': 'the evaluator reports it, for the view shown',
  'flow-stopped': 'the evaluator reports it, when a trajectory is computed',
  'display-not-per-sample': 'a limit with a code of its own, which has a case',
};

const same = (a: Definition, b: Definition) => JSON.stringify(a) === JSON.stringify(b);
const label = (c: MessageCase) =>
  `${c.limit ?? c.code}: ${c.definition.cells.map(x => ('value' in x ? x.value : '(shader)')).join(' | ')}`;

function found(c: MessageCase, definition: Definition): Diagnostic | undefined {
  return diagnosticsOf(definition, { extended: c.libraries === undefined }).find(
    d => d.code === c.code && d.limit === c.limit
  );
}

test('messages: each case reports its message, and nothing else is wrong', t => {
  for (const [file, cases] of CASES) {
    for (const c of cases) {
      const d = found(c, c.definition);
      if (!d) {
        t.fail(`${file}, ${label(c)}: not reported`);
        continue;
      }
      const others = diagnosticsOf(c.definition, { extended: c.libraries === undefined })
        .filter(o => o.severity === 'error' && !(o.code === c.code && o.message === c.message))
        .map(o => o.code ?? o.message);
      t.deepEqual(
        [d.message, markedText(c.definition, d), d.severity, others],
        [c.message, c.marks, c.severity ?? 'error', c.also ?? []],
        `${file}, ${label(c)}`
      );
    }
  }
  t.end();
});

test('messages: each fix makes the definition the case shows, without the problem', t => {
  for (const [file, cases] of CASES) {
    for (const c of cases) {
      const d = found(c, c.definition);
      t.deepEqual(
        (d?.fixes ?? []).map(f => f.title),
        (c.fixes ?? []).map(f => f.title),
        `${file}, ${label(c)}: its fixes`
      );
      t.ok((c.fixes?.length ?? 0) <= 2, `${file}, ${label(c)}: at most two`);
      c.fixes?.forEach((fix, i) => {
        const after = applyFix(c.definition, d!, i);
        t.ok(same(after, fix.after), `${label(c)}: ${fix.title} → ${JSON.stringify(after.cells)}`);
        t.notOk(found(c, after), `${label(c)}: ${fix.title} removes the problem`);
      });
    }
  }
  t.end();
});

test('messages: every code and every limit has a case', t => {
  const all = CASES.flatMap(([, cases]) => cases);
  const codes = new Set(all.map(c => c.code));
  const limits = new Set(all.map(c => c.limit));
  for (const code of Object.keys(DIAGNOSTIC_CODES)) {
    t.ok(codes.has(code) || code in UNREACHABLE, `code ${code} has a case`);
  }
  for (const id of Object.keys(LIMITS)) {
    t.ok(limits.has(id) || id in UNREACHABLE, `limit ${id} has a case`);
  }
  t.end();
});

test('messages: `docs` names a section that exists', t => {
  const sections = {
    language: new Set([
      ...LANGUAGE_SECTIONS.map(s => s.id),
      ...languagePages(languageReference).map(pageId),
    ]),
    definition: new Set(DEFINITION_SECTIONS.map(s => s.id)),
    functions: new Set<string>(),
  };
  for (const [code, row] of Object.entries(DIAGNOSTIC_CODES)) {
    if (!('docs' in row)) continue;
    const { page, id } = row.docs;
    t.ok(sections[page].has(id), `${code}: ${page}/${id}`);
  }
  // The catalog's entries too (ticket 1433); a function's section is its row's.
  const names = { axes: ['x', 'y'], complex: 'z', definitions: [{ name: 'a', cellId: 'c' }] };
  for (const { name, docs } of catalog(composeRegistry(), names)) {
    if (docs && docs.page !== 'functions') {
      t.ok(sections[docs.page].has(docs.id), `${name}: ${docs.page}/${docs.id}`);
    }
  }
  for (const [, cases] of CASES) {
    for (const c of cases) t.ok(found(c, c.definition)?.docs, `${label(c)}: carries \`docs\``);
  }
  t.end();
});

/** The last part of a page's address, which is its section's id. */
function pageId(page: { href: string }): string {
  return page.href.split('/').at(-1) ?? '';
}

// ---- The lint (docs/messages.md, R1, R2 and R5) ---------------------------

const WORDS =
  /\b(tokens?|identifiers?|nodes?|AST|symbols?|frames?|bound|variants?|elaborat\w*|operands?|arity|invalid|illegal|unexpected|failed)\b/i;

const RULES: Readonly<Record<string, (message: string, prose: string) => boolean>> = {
  citation: m => /\bD\d+\b|§|\bticket\b/i.test(m),
  word: (_, prose) => WORDS.test(prose),
  period: m => m.endsWith('.'),
  url: m => /https?:|www\.|#\//.test(m),
  length: m => m.length > 200,
  capital: m => /^[A-Z]/.test(m),
};

/** The rules a message breaks, read without the person's own text (in backticks). */
const broken = (message: string): string[] =>
  Object.keys(RULES).filter(rule => RULES[rule](message, message.replace(/`[^`]*`/g, '')));

test('messages: the lint', t => {
  for (const [, cases] of CASES) {
    for (const c of cases) {
      t.deepEqual(broken(c.message), [], `${label(c)}: ${c.message}`);
    }
  }
  t.deepEqual(broken('a set has no order (D53 §4)'), ['citation'], 'a citation is caught');
  t.deepEqual(broken("Unexpected token 'x'."), ['word', 'period', 'capital'], 'and these');
  t.end();
});
