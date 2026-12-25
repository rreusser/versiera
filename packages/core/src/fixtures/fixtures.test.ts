import test from 'tape';

import FIXTURES from './fixtures.js';

test('fixtures', function (t) {
  t.ok(Array.isArray(FIXTURES), 'should be an array');

  for (const fixture of FIXTURES) {
    t.test(`fixture ${JSON.stringify(fixture.input)}`, function (t) {
      t.ok(fixture.input, 'should have input');
      t.match(fixture.filename, /\.json$/, 'should have filename');
      t.ok(fixture.output, 'should have the output');
      t.ok(fixture.tokens, 'should have tokens');
      t.ok(fixture.ast, 'should have ast');
      t.ok(fixture.simplified_ast, 'should have simplified_ast');
      t.ok(fixture.simplified_ast, 'should have simplified_ast');
      t.ok(fixture.simplified_output, 'should have simplified_output');
      t.end();
    });
  }
  t.end();
});
