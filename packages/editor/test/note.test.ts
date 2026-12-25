/** A click in a rendered note, as a place in its markdown (ticket 2522). */
import test from 'tape';
import { sourceOffset } from '../src/note.js';

test('sourceOffset: the words before a place are matched through the markdown', t => {
  const source =
    'A **bold** word, `A` and [a link](https://a.b/word) of $\\pi r^2$.\n\nThe *next* word.';
  const at = (before: string, cut?: number) => {
    const n = sourceOffset(source, before, cut);
    return `${source.slice(Math.max(0, n - 5), n)}|${source.slice(n, n + 5)}`;
  };
  t.equal(at(''), '|A **b', 'the start');
  t.equal(at('A bold', 2), 'A **bo|ld** '.slice(1), 'inside a word in bold');
  t.equal(at('A  bold  word, '), 'ord, |`A` a', 'the punctuation after a word is kept');
  t.equal(at('A  bold  word,  A'), 'd, `A|` and', 'the second A, in code');
  t.equal(
    at('A  bold  word,  A  and  a link  of  .  The  next  word'),
    ' word|.',
    'past an address and a formula, the word of the next paragraph'
  );
  t.equal(at('A  bold  … word', 1), 'd** w|ord, ', 'what the source does not have is skipped');
  t.equal(sourceOffset('plain text', 'plain text'), 10, 'the end');
  t.end();
});
