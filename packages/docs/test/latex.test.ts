/**
 * Ticket 0320: the engine's `latex` target renders every
 * expression cell of every example as LaTeX KaTeX accepts strictly, so
 * a cell's formula can be shown beside its source (ticket 0311's
 * follow-up).
 */
import test from 'tape';
import katex from 'katex';
import { createMath } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { flattenCells } from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';

test('latex: every example cell renders with KaTeX, strictly (ticket 0320)', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  let checked = 0;
  for (const { load } of corpusFiles()) {
    const ex = load();
    const cells = flattenCells(
      (ex.definition as { cells?: { id?: string; value?: unknown }[] }).cells ?? []
    );
    for (const cell of cells) {
      if (typeof cell.value !== 'string') continue;
      let tex: string;
      try {
        tex = m.latex(cell.value);
      } catch {
        // A cell that does not parse (an error example) has no LaTeX.
        continue;
      }
      try {
        katex.renderToString(tex, { throwOnError: true, strict: 'error' });
        checked++;
      } catch (e) {
        t.fail(`${ex.slug}/${cell.id}: ${cell.value} → ${tex}: ${(e as Error).message}`);
      }
      // A string literal (a drawing's text, D34 §4) is `\text{“…”}`, and a
      // conditional reads `\text{if }`, `\text{for }` and `\text{otherwise}`,
      // with `\text{:}` after a heading (D45 B5, ticket 2534); a name never is.
      t.notOk(
        /_tmp|\\text\{(?!“|if \}|for \}|otherwise\}|:\})/.test(tex),
        `${ex.slug}/${cell.id}: no temporaries or \\text names`
      );
    }
  }
  t.ok(checked > 50, `${checked} cells checked`);
  t.end();
});

test('latex: a string literal keeps every character, and KaTeX renders it strictly (ticket 0534)', t => {
  const m = createMath();
  const special = String.raw`a\b $1 x_1 {y} 2^3 50% #4 & ~`;
  for (const call of [
    `text('${special}', (0, 1))`,
    `tex('${String.raw`\int_0^x e^{-t^2}\,dt`}', 0)`,
    // Ticket 0602: characters KaTeX's text mode has no metrics for.
    `text('ω = 2π, θ ≤ 90°, x ± ∞ ≠ 2, a → b ∈ A', 0)`,
  ]) {
    const tex = m.latex(call);
    try {
      const html = katex.renderToString(tex, { throwOnError: true, strict: 'error' });
      // KaTeX's text: the characters as written, HTML-escaped.
      const shown = html
        .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/\u200b/g, '')
        .replace(/\u00a0|&nbsp;/g, ' ');
      const content = call.slice(call.indexOf("'") + 1, call.lastIndexOf("'"));
      t.ok(shown.includes(content), `${call}: shown as written (${shown})`);
    } catch (e) {
      t.fail(`${call} → ${tex}: ${(e as Error).message}`);
    }
  }
  t.end();
});
