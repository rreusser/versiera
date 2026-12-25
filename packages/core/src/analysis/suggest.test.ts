/** What an undefined name suggests (ticket 1430). Its messages and fixes are pinned in docs' `names.json`. */
import test from 'tape';
import { compileProgram, composeRegistry } from '../main.js';
import { OTHER_NAMES } from '../registry/other-names.js';
import type { CellInput } from './input.js';

const registry = composeRegistry([]);

const plan = (...sources: (string | Omit<CellInput, 'id'>)[]) =>
  compileProgram(
    {
      axes: ['x', 'y'],
      complex: 'z',
      cells: sources.map((s, i) => ({
        id: `c${i}`,
        ...(typeof s === 'string' ? { source: s } : s),
      })),
    },
    { registry }
  ).diagnostics.filter(d => d.severity === 'error');
const titles = (...sources: Parameters<typeof plan>) =>
  plan(...sources).map(d => (d.fixes ?? []).map(f => f.title));

test('suggest: a slider only where a number is read, and a cell can be added', t => {
  t.deepEqual(titles('circle(c, 1)'), [[]], 'a point');
  t.deepEqual(titles('a := L[0]'), [[]], 'a list');
  t.deepEqual(titles('a := sum(k, k in L)'), [[]], 'a list a sum runs over');
  t.deepEqual(titles('y = if(q, x, 1)'), [[]], 'a condition');
  t.deepEqual(titles('circle((0, 0), r)'), [['Add a slider `r`']], 'a radius');
  t.deepEqual(
    titles({ source: 'y = x', display: { 'line-width': 'w' } }),
    [[]],
    'not in a display property'
  );
  t.end();
});

test('suggest: only names the place can read', t => {
  t.deepEqual(titles('rate(x) := x', 'y = rat * x'), [['Add a slider `rat`']], 'no function');
  t.deepEqual(titles('rate := 2', 'y = rat(x)'), [[]], 'no value for a call');
  t.deepEqual(titles('speed := sped + 1'), [['Add a slider `sped`']], 'not the name defined');
  t.deepEqual(titles('{ (t, t) : 0 <= t <= T }'), [['Add a slider `T`']], 'not its own range');
  t.deepEqual(titles('f(u) := U^2'), [['Write `u`', 'Add a slider `U`']], 'a parameter');
  t.deepEqual(
    titles('rata(u) := u', 'ratb(u, v) := u', 'y = rate(x)'),
    [['Write `rata`']],
    'the one that takes that many arguments'
  );
  t.end();
});

test('suggest: past a hundred undefined names, none is compared with the rest', t => {
  const cells = Array.from({ length: 200 }, (_, i) => `v${i} := velocty${i % 2 ? '' : 'y'}`);
  const errors = plan('velocity := 2', ...cells);
  t.equal(errors.length, 200, 'each is reported');
  t.match(errors[99].message, /did you mean `velocity`/, 'the hundredth suggests');
  t.notOk(/did you mean/.test(errors[100].message), 'the next does not');
  t.end();
});

test('suggest: every example of a name from elsewhere draws or defines', t => {
  for (const [name, row] of Object.entries(OTHER_NAMES)) {
    t.ok(row.name !== undefined || row.say !== undefined, `${name} says something`);
    if (row.example === undefined) continue;
    t.ok(row.say?.includes(row.example) || row.from === 'drawing', `${name} shows its example`);
    t.deepEqual(plan(row.example), [], `${name}: ${row.example}`);
  }
  t.end();
});
