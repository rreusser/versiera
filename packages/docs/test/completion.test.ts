/**
 * Completion over the libraries the site loads (D63 S5, tickets 2528,
 * 2537): which functions are listed, and in what order with the plot's
 * names. What needs no library is tested in `packages/editor/test/`.
 */
import test from 'tape';
import { completionQuery, matchingItems, nameItems } from '@versiera/editor';
import { docsLibraryItems, functionReference, libraryItems } from '../src/pages/completion.js';
import { docsLibraries } from '../src/libraries.js';
import { editorSupport } from '@versiera/plot/editor-support';

const CELLS = [
  { id: 's', value: 'speed := 3', slider: { min: 0, max: 5 } },
  { id: 'f', value: 'f(t) := t^2' },
  { id: 'b', value: 'beta := 2' },
  { id: 'here', value: '' },
];
const support = editorSupport(() => null, { libraries: docsLibraries() });
/** The list for `text` with the caret at `|`, in the cell `here`. */
const list = (text: string, library = docsLibraryItems(), cellId = 'here') => {
  const at = text.indexOf('|');
  const written = text.replace('|', '');
  const query = completionQuery(written, at)!;
  const scope = support.scope(CELLS, undefined, { cellId, text: written, offset: query.from });
  const about = () => ({ description: 'a slider', value: '3' });
  return matchingItems(nameItems(scope ?? [], library, about), query);
};
const listed = (...args: Parameters<typeof list>) => list(...args).items.map(i => i.name);

test('completion: functions are those of the libraries loaded', t => {
  const be = listed('y = be|');
  t.ok(be.includes('besselj') && be.includes('besselj0'));
  const core = libraryItems([]);
  t.notOk(
    listed('y = be|', core).some(n => n.startsWith('bessel')),
    'none without the library'
  );
  t.ok(core.some(i => i.name === 'sin' && i.call && i.value === 'sin(x)' && i.description));
  t.ok(
    core.some(i => i.name === 'circle'),
    "the language's own functions"
  );
  t.notOk(
    core.some(i => i.name === 'add'),
    'no operator'
  );
  t.deepEqual(
    docsLibraryItems()
      .filter(i => i.group === 'Constants')
      .map(i => `${i.name} ${i.value}`),
    ['e 2.718', 'eulerGamma 0.5772', 'phi 1.618', 'pi 3.142']
  );
  t.end();
});

test('completion: the list is the function reference, less its operators', t => {
  const rows = functionReference().index.filter(r => r.kind !== 'operator');
  const byName = (a: string[], b: string[]) => a[0].localeCompare(b[0]);
  t.deepEqual(
    docsLibraryItems()
      .map(i => [i.name, i.description, ...(i.call ? [i.value, ...(i.calls ?? [])] : [])])
      .sort(byName),
    rows
      .map(r => [
        r.name,
        r.summary,
        ...(r.kind === 'function' ? [`${r.name}${r.args}`, ...r.calls] : []),
      ])
      .sort(byName)
  );
  t.end();
});

test('completion: the plot\u2019s names come first, and hide the library\u2019s', t => {
  const sp = list('y = sp|').items;
  t.deepEqual(
    [sp[0].name, sp[0].group, sp[0].value, sp[1].group],
    ['speed', 'Your names', '3', 'Functions']
  );
  const beta = list('y = beta|').items.filter(i => i.name === 'beta');
  t.deepEqual(
    beta.map(i => i.group),
    [],
    'a definition of beta hides the function, and typed whole needs nothing'
  );
  t.deepEqual(listed('y = speed|'), [], 'a name typed whole');
  t.deepEqual(listed('y = sinh|'), ['sinh', 'asinh'], 'a function still wants its parentheses');
  t.end();
});

test('completion: one letter lists the plot\u2019s names by their start; two, everything', t => {
  t.deepEqual(listed('y = s|'), ['speed']);
  t.deepEqual(listed('y = x|'), [], 'an axis alone');
  t.deepEqual(listed('g(radius) := r|'), ['radius'], 'a parameter');
  t.deepEqual(listed('y = r|'), [], 'not outside its function');
  const { items, first } = list('y = ee|');
  t.equal(items[first].name, 'speed', 'the middle of a name');
  const si = list('y = si|');
  t.equal(si.items[si.first].name, 'si', 'the whole word is chosen first');
  const names = si.items.map(i => i.name);
  t.ok(names.indexOf('sinh') < names.indexOf('asin'), 'a start before a middle');
  t.end();
});
