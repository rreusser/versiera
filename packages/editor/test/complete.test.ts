/**
 * Completion in an expression field (D63 S5, tickets 2528, 2537): which
 * names each place lists, what counts as typing one, and how a value is
 * shown. The list over a library's functions is tested in `docs`.
 */
import test from 'tape';
import { SYSTEM_NAMES, SYSTEM_NAME_GROUPS } from '@versiera/core/analysis';
import {
  atItems as itemsOf,
  balanced,
  completionQuery,
  formatSystemValue,
  matchingItems,
  measuredText,
  shownNumber,
  type AtPlace,
} from '../src/main.js';

const LIST = SYSTEM_NAMES.map(n => ({ ...n, group: SYSTEM_NAME_GROUPS[n.group] }));
const atItems = (place: AtPlace, values?: Readonly<Record<string, unknown>>) =>
  itemsOf(LIST, place, values);

const names = (place: Parameters<typeof atItems>[0]) => atItems(place).map(i => i.name);
const PLOT = ['@colorScheme', '@width', '@height', '@pixelRatio', '@time', '@playing'];
const THEME = ['@background', '@foreground', '@sequential', '@diverging', '@cyclic'];
const POINTER = ['@pointer', '@pointerOver', '@pressed'];

test('completion: a formula lists the plot, the theme and the pointer, and @cell where the cell draws', t => {
  t.deepEqual(names({ display: false, draws: false, collection: false }), [
    ...PLOT,
    ...THEME,
    ...POINTER,
  ]);
  t.deepEqual(names({ display: false, draws: true, collection: false }), [
    '@cell',
    ...PLOT,
    ...THEME,
    ...POINTER,
  ]);
  t.end();
});

test("completion: a field's color lists @value; a point set's color @index too", t => {
  t.deepEqual(names({ display: true, draws: true, collection: false }), [
    '@value',
    '@min',
    '@max',
    '@cell',
    ...PLOT,
    ...THEME,
    ...POINTER,
  ]);
  t.deepEqual(names({ display: true, draws: true, collection: true }), [
    '@value',
    '@min',
    '@max',
    '@index',
    '@cell',
    ...PLOT,
    ...THEME,
    ...POINTER,
  ]);
  const groups = atItems({ display: true, draws: true, collection: true }).map(i => i.group);
  t.deepEqual(
    [...new Set(groups)],
    ['This drawing', 'The plot', 'The theme', 'The pointer'],
    'grouped'
  );
  t.end();
});

test('completion: the name being typed', t => {
  const at = (text: string) => completionQuery(text.replace('|', ''), text.indexOf('|'));
  t.deepEqual(at('normalize(@|'), { from: 10, prefix: '', system: true });
  t.deepEqual(at('themeColor(@in|)'), { from: 11, prefix: 'in', system: true });
  t.deepEqual(at('y = be|'), { from: 4, prefix: 'be', system: false });
  t.deepEqual(at('0..sp|'), { from: 3, prefix: 'sp', system: false }, "a range's end");
  t.deepEqual(at('x_0|'), { from: 0, prefix: 'x_0', system: false });
  t.equal(at('a@b|'), null, 'not an @ after a letter');
  t.equal(at('sin(x)|'), null, 'no name');
  t.equal(at('1e5|'), null, 'a number');
  t.equal(at('y = 12|'), null);
  t.equal(at('u.sp|'), null, 'after a dot');
  t.equal(at('si|n(x)'), null, 'inside a word');
  t.end();
});

test('completion: an @ name matches by its start', t => {
  t.deepEqual(
    matchingItems(atItems({ display: true, draws: true, collection: true }), {
      prefix: 'in',
      system: true,
    }).items.map(i => i.name),
    ['@index']
  );
  t.end();
});

test('completion: brackets that close, for typing over a parenthesis', t => {
  t.ok(balanced('sin(x)'));
  t.ok(balanced("text(')', (0, 1))"));
  t.notOk(balanced('(sin(x)'));
  t.notOk(balanced('x)'));
  t.end();
});

test('completion: values as the list shows them', t => {
  t.equal(formatSystemValue(812.4), '812');
  t.equal(formatSystemValue(12.43), '12.4');
  t.equal(formatSystemValue('light'), '"light"');
  t.equal(formatSystemValue([0.3, -1.1]), '(0.3, −1.1)');
  t.equal(formatSystemValue(false), 'false');
  t.equal(formatSystemValue(null), '');
  t.equal(shownNumber(0.05), '0.05');
  t.equal(shownNumber(-1 / 3), '−0.3333');
  t.deepEqual(
    atItems({ display: false, draws: false, collection: false }, { '@width': 812 }).find(
      i => i.name === '@width'
    )?.value,
    '812'
  );
  t.end();
});

test('completion: @min and @max say what they measure, and take an expression', t => {
  const max = atItems({ display: true, draws: true, collection: false }).find(
    i => i.name === '@max'
  );
  t.ok(/99th percentile/.test(max?.description ?? ''), 'the percentile rule');
  t.equal(max?.value, '@max(v)', 'its usage');
  t.ok(max?.call, 'inserted with its parentheses');
  t.end();
});

test('D65 F7: what a hovered expression measures', t => {
  const ranges = [
    { text: '@value', min: -1, max: 0.98765 },
    { text: 'abs(@value)', min: 0, max: 2 },
  ];
  t.equal(measuredText('0.5 * @max( @value )', ranges), '@max(@value) = 0.9877');
  t.equal(
    measuredText('colormap(normalize(abs(@value)))', ranges),
    '@min(abs(@value)) = 0\n@max(abs(@value)) = 2',
    'normalize(v) reads both'
  );
  t.equal(measuredText('@value > 1', ranges), '', 'nothing measured');
  t.end();
});
