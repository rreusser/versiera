import test from 'tape';
import { describeResolution } from '../src/resolution.js';

test('@versiera/plot resolves and parses a definition', t => {
  const line = describeResolution();
  t.equal(
    line,
    '@versiera/plot loaded; Plot.create is a function; a definition with 1 cell parses'
  );
  t.end();
});
