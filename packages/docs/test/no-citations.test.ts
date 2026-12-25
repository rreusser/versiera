/**
 * Reader-facing text never cites an ADR or a ticket: a diagnostic, a
 * reason `describe` gives or a label a reference page shows is read by
 * people who have no access to the project's decisions. Comments may
 * cite them; string literals in the libraries' source may not. And the
 * site is called Versiera wherever a reader sees its name (tickets 2661, 2875).
 */
import test from 'tape';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('../../', import.meta.url).pathname;
const SOURCES = [
  'mathlib/src',
  'core/src',
  'plot/src',
  'mathlib-extended/src',
  'editor/src',
  'tex/src',
];
// "(D53 §7)", "(D47: …)", "(ticket 0517)", "(ADR D12)", "…, D36 M5)".
const CITATION = /\((?:ADR )?D\d+(?=[\s§:,)])|\(tickets? \d+|, D\d+ [A-Z§]/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'vendor' ? [] : files(path);
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : [];
  });
}

/** The string literals of a line of code, outside comments; WGSL in a template is code too, and its comments are skipped. */
function literals(line: string): string {
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) return '';
  const from = line.search(/['`"]/);
  if (from < 0) return '';
  const comment = line.indexOf('// ', from);
  const text = line.slice(from, comment > 0 ? comment : undefined);
  return text.startsWith('`// ') ? '' : text;
}

test('no reader-facing string cites an ADR or a ticket', t => {
  const found: string[] = [];
  for (const dir of SOURCES) {
    for (const path of files(join(ROOT, dir))) {
      readFileSync(path, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (CITATION.test(literals(line)))
            found.push(`${path.slice(ROOT.length)}:${i + 1}: ${line.trim()}`);
        });
    }
  }
  t.deepEqual(found, [], 'every string literal is free of citations');
  t.end();
});

test('what a reader sees calls the project Versiera, by no older name, and names no package', t => {
  // It was tuiplot in code and Agnesi on the site (ticket 2875). A reader
  // loads `versiera` (ticket 2873), never `@versiera/...`. Agnesi the
  // person, and the curve, keep their name.
  const OLD =
    /tuiplot|@versiera\/|(?<!witch of |maria |gaetana |witch-of-|witch_of_)agnesi(?! described| at first)/i;
  const prose = (text: string) => text.replace(/<script>[^]*?<\/script>/g, '');
  const pages = ['guide', 'examples', 'reference', 'pages', 'blog'].flatMap(dir =>
    readdirSync(join(ROOT, 'docs', dir))
      .filter(name => name.endsWith('.md') && name !== 'README.md')
      .map(name => join(ROOT, 'docs', dir, name))
  );
  t.ok(pages.length > 50, 'the pages are found');
  const found = [...pages, join(ROOT, 'docs/index.html')].filter(path =>
    OLD.test(prose(readFileSync(path, 'utf8')))
  );
  // Page titles, and the sentences of messages.
  for (const path of [...SOURCES, 'docs/src'].flatMap(dir => files(join(ROOT, dir))))
    for (const line of readFileSync(path, 'utf8').split('\n'))
      if (
        /· (tuiplot|Agnesi)|\b(in|of|how \w+) tuiplot\b|(bug in|version of) Agnesi/i.test(
          literals(line)
        )
      )
        found.push(`${path}: ${line.trim()}`);
  t.deepEqual(found, []);
  t.end();
});
