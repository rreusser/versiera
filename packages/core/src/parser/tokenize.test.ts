import test from 'tape';
import { tokenize } from './tokenize.js';
import fixtures from '../fixtures/fixtures.js';

test('tokenize', function (t) {
  fixtures.forEach(({ skip, input, filename, tokens: expectedTokens }) => {
    const testName = `tokenize ${filename.replace('.json', '')}: ${JSON.stringify(input)}`;
    if (skip) {
      t.skip(`(SKIP) ${testName}`);
      return;
    }
    if (!expectedTokens) {
      return;
    }
    const tokens = tokenize(input);

    t.deepEqual(tokens, expectedTokens, testName);
  });
  t.end();
});
