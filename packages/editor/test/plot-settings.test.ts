/**
 * The plot's view and style in the cell editor (ticket 1411): rows
 * generated from the plot's style schema, the view rows, and the
 * editor's edits. Headless: the rows are pure, and the DOM is checked in
 * the browser (docs/conventions.md).
 */
import test from 'tape';
import { THEMES, THEME_NAMES } from '@versiera/plot';
import { DEFAULT_STYLE, stylePaths, styleValue, themeStyle } from '@versiera/plot/internals';
import { PROPERTY_SPEC } from '@versiera/plot/properties';
import { createCellsEditor, type DiagnosticLike } from '../src/cells.js';
import {
  chosenTheme,
  roundRange,
  styleGroups,
  styleInput,
  styleText,
  viewRows,
  viewSummary,
  withRangeEnd,
  withStylePath,
  withTheme,
  withView,
  type PlotStyleSupport,
} from '../src/plot-settings.js';
/** The specification's style entries, as the page passes them (ticket 1095). */
const entries = PROPERTY_SPEC.properties.filter(p => p.scope === 'style');
const support: PlotStyleSupport = {
  properties: entries,
  defaultValue: name => styleValue(DEFAULT_STYLE.light, name),
};
const none: DiagnosticLike[] = [];

test('style rows: one per style entry, under its group, labeled in words (ticket 1095)', t => {
  const groups = styleGroups({ style: undefined, diagnostics: none, support });
  const names = groups.flatMap(g => g.rows.map(r => r.name));
  t.deepEqual(
    [...names].sort(),
    stylePaths()
      .map(([p]) => p)
      .sort(),
    'every style key has exactly one row'
  );
  t.deepEqual(
    groups.map(g => g.label),
    [...new Set(entries.map(p => p.group))],
    'the specification’s groups, in the order they first appear'
  );
  t.deepEqual(
    groups.find(g => g.id === 'General')?.rows.map(r => r.name),
    ['background', 'foreground', 'text-scale', 'line-colors']
  );
  const rows0 = groups.flatMap(g => g.rows);
  t.ok(
    rows0.every(r => r.label !== undefined && r.label !== r.name),
    'no row is labeled with its full name'
  );
  const minor = groups
    .find(g => g.id === 'Minor grid')
    ?.rows.find(r => r.name === 'grid-minor-visible');
  t.equal(minor?.label, 'Visible', 'the entry’s label');
  t.equal(minor?.control, 'boolean');
  t.equal(minor?.value, undefined, 'not set');
  t.equal(minor?.source, 'default');
  t.equal(minor?.inherited, false, 'the theme default');
  t.ok(minor?.reset, 'offers a reset');
  t.match(minor?.description ?? '', /Draw the minor gridlines/, 'the reference’s words');
  const rows = groups.flatMap(g => g.rows);
  const sub = rows.find(r => r.name === 'grid-minor-subdivisions');
  t.equal(sub?.control, 'number');
  t.equal(sub?.prop?.min, 1);
  t.equal(sub?.prop?.max, 10);
  t.match(sub?.description ?? '', /whole number, 1 to 10/);
  t.equal(rows.find(r => r.name === 'background')?.control, 'color');
  const colors = rows.find(r => r.name === 'line-colors');
  t.equal(colors?.control, 'text', 'a list of colors is text');
  t.equal(colors?.inheritedText, DEFAULT_STYLE.light['line-colors'].join(', '));
  t.end();
});

test('style rows: an entry added to the specification appears, a type unknown here as text (ticket 1095)', t => {
  const made = {
    name: 'grid-wobble',
    scope: 'style',
    type: 'wobble',
    description: 'A made-up property.',
    label: 'Wobble',
    group: 'Grid',
  };
  const groups = styleGroups({
    style: { 'grid-wobble': [1, 'pi'], 'axis-label-x': 't' },
    diagnostics: none,
    support: { properties: [...entries, made] },
  });
  const rows = groups.flatMap(g => g.rows);
  const wobble = rows.find(r => r.name === 'grid-wobble');
  t.equal(wobble?.label, 'Wobble', 'its label');
  t.ok(
    groups.find(g => g.id === 'Grid')?.rows.includes(wobble!),
    'under its group, with no change to the panel'
  );
  t.equal(wobble?.control, 'text');
  t.equal(wobble?.value, '1, pi', 'shown as written');
  t.equal(wobble?.source, 'set');
  const label = rows.find(r => r.name === 'axis-label-x');
  t.equal(label?.control, 'text');
  t.equal(label?.value, 't');
  t.equal(groups.find(g => g.id === 'Axis labels')?.label, 'Axis labels');
  t.equal(label?.label, 'Horizontal', 'the entry’s words');
  t.deepEqual(styleInput({ type: 'step' }, '[1, 2]'), [1, 2], 'JSON is read as JSON');
  t.equal(styleInput({ type: 'step' }, 'auto'), 'auto', 'other text as typed');
  t.equal(styleInput({ type: 'step' }, 2), 2);
  t.deepEqual(styleInput({ type: 'colors' }, '#f00, blue'), ['#f00', 'blue']);
  t.equal(styleInput({ type: 'colors' }, ''), undefined);
  t.equal(styleText({ a: 1 }), '{"a":1}');
  t.end();
});

test('style rows: set values, per-theme sections left alone, diagnostics on their row', t => {
  const style = {
    'grid-minor-visible': true,
    'grid-minor-width': -1,
    dark: { background: '#000000' },
  };
  const diagnostics: DiagnosticLike[] = [
    {
      severity: 'error',
      phase: 'schema',
      message: 'expected a number of at least 0, got -1',
      path: ['style', 'grid-minor-width'],
    },
    { severity: 'error', message: 'about dark', path: ['style', 'dark', 'background'] },
  ];
  const rows = styleGroups({ style, diagnostics, support }).flatMap(g => g.rows);
  const visible = rows.find(r => r.name === 'grid-minor-visible');
  t.equal(visible?.value, true);
  t.equal(visible?.source, 'set');
  t.equal(
    rows.find(r => r.name === 'grid-minor-width')?.invalid,
    'expected a number of at least 0, got -1'
  );
  const background = rows.find(r => r.name === 'background');
  t.equal(background?.value, undefined, 'style.dark is not the top level');
  t.equal(background?.invalid, undefined, 'nor are its diagnostics');
  t.equal(rows.filter(r => r.invalid).length, 1);
  t.end();
});

test('view rows: aspect with 1:1, two ranges, values and diagnostics', t => {
  const empty = viewRows({ view: undefined, diagnostics: none });
  t.deepEqual(
    empty.map(r => [r.name, r.control]),
    [
      ['aspect', 'number'],
      ['x-range', 'range'],
      ['y-range', 'range'],
    ]
  );
  t.equal(empty[0].keyword, '1:1');
  t.equal(empty[0].keywordValue, 1, '1:1 writes aspect 1');
  t.equal(empty[0].inheritedText, 'free');
  t.ok(empty.every(r => r.source === 'default' && r.reset));
  const rows = viewRows({
    view: { aspect: -1, 'x-range': ['-pi', 'pi'], axes: ['t', 'y'] },
    diagnostics: [
      { severity: 'error', phase: 'schema', message: 'must be above 0', path: ['view', 'aspect'] },
      { severity: 'error', message: 'bad end', path: ['view', 'y-range', 0] },
    ],
  });
  t.equal(rows.length, 3, 'axes is not a row');
  t.equal(rows[0].value, -1);
  t.equal(rows[0].invalid, 'must be above 0', 'aspect’s diagnostic on its row');
  t.deepEqual(rows[1].ends, ['-pi', 'pi']);
  t.equal(rows[1].source, 'set');
  t.equal(rows[2].invalid, 'bad end', 'an end’s diagnostic on its range');
  t.end();
});

test('withStylePath, withView, withRangeEnd, roundRange', t => {
  t.deepEqual(withStylePath(undefined, 'grid-minor-visible', false), {
    'grid-minor-visible': false,
  });
  const style = { 'grid-minor-visible': false, light: { background: '#fff' } };
  t.deepEqual(
    withStylePath(style, 'grid-minor-visible', undefined),
    { light: { background: '#fff' } },
    'clearing removes the key and keeps light'
  );
  t.deepEqual(
    withStylePath({ 'grid-minor-visible': true }, 'grid-minor-visible', undefined),
    {},
    'an emptied style is {}'
  );
  t.equal(withStylePath(style, 'grid-minor-visible', false), null, 'no change');
  t.deepEqual(withView({ axes: ['t', 'y'] }, { aspect: 1 }), { axes: ['t', 'y'], aspect: 1 });
  t.deepEqual(withView({ aspect: 1 }, { aspect: undefined }), {}, 'an emptied view is {}');
  t.equal(withView({ aspect: 1 }, { aspect: 1 }), null);
  t.deepEqual(withRangeEnd(undefined, 0, '-pi'), ['-pi', '']);
  t.deepEqual(withRangeEnd(['-pi', ''], 1, 'pi'), ['-pi', 'pi']);
  t.deepEqual(withRangeEnd([-1, 1], 1, undefined), [-1, '']);
  t.equal(withRangeEnd([-1, ''], 0, undefined), undefined, 'both empty removes it');
  t.deepEqual(roundRange([-3.14159265358979, 3.14159265358979]), [-3.142, 3.142]);
  t.deepEqual(roundRange([1000.123456, 5000.98765]), [1000, 5001]);
  t.deepEqual(roundRange([-0.0000001, 0.01]), [0, 0.01]);
  t.equal(
    viewSummary({ aspect: 1, 'x-range': [-1.6, 1.6], 'y-range': [-1.6, 1.6] }),
    'square, ±1.6'
  );
  t.equal(viewSummary({ 'x-range': [0, 10], 'y-range': ['-pi', 'pi'] }), 'x 0 to 10 · y ±pi');
  t.equal(viewSummary({ aspect: 2 }), 'aspect 2');
  t.equal(viewSummary(undefined), 'auto', 'nothing written');
  t.end();
});

test('the editor: setView and setStyle write exactly the keys, and emit', t => {
  const editor = createCellsEditor({ debounce: 0 });
  editor.load({ cells: [{ value: 'y = x' }], style: { dark: { background: '#000000' } } });
  const sent: unknown[] = [];
  editor.onDefinition(d => sent.push(d));
  editor.setView({ aspect: 1 });
  editor.setView({ 'x-range': ['-pi', 'pi'] });
  editor.setStyle('grid-minor-visible', false);
  t.equal(sent.length, 3, 'one definition per edit');
  t.deepEqual(editor.definition(), {
    cells: [{ value: 'y = x' }],
    style: { dark: { background: '#000000' }, 'grid-minor-visible': false },
    view: { aspect: 1, 'x-range': ['-pi', 'pi'] },
  });
  editor.setView({ aspect: undefined, 'x-range': undefined });
  editor.setStyle('grid-minor-visible', undefined);
  t.deepEqual(editor.view(), {}, 'cleared to {}, so the plot returns to its default');
  t.deepEqual(editor.style(), { dark: { background: '#000000' } });
  editor.setStyle('grid-minor-visible', undefined);
  t.equal(sent.length, 5, 'no change, no definition');
  t.end();
});

test('2526: the theme picker writes a theme’s values, and default removes them', t => {
  const themes = THEME_NAMES.map(name => ({
    name,
    values: THEMES[name] as Record<string, unknown>,
    ground: themeStyle(name, 'light').background,
    cycle: themeStyle(name, 'light')['line-colors'],
  }));
  const geometry = themes.find(c => c.name === 'geometry')!;
  t.equal(chosenTheme(undefined, themes), 'default', 'nothing written: default');
  t.equal(chosenTheme({ 'frame-width': 2 }, themes), 'default', 'other keys: still default');
  const written = withTheme({ 'frame-width': 2 }, geometry, themes)!;
  t.equal(written['frame-width'], 2, 'other keys kept');
  t.equal(written.background, '#7a1f24', "the theme's values written");
  t.deepEqual(written['line-colors'], THEMES.geometry['line-colors'], 'its cycle too');
  t.equal(chosenTheme(written, themes), 'geometry', 'and it reads as chosen');
  t.equal(withTheme(written, geometry, themes), null, 'choosing it again changes nothing');
  const edited = { ...written, background: '#000000' };
  t.equal(chosenTheme(edited, themes), undefined, 'a value written over it: its own colors');
  t.deepEqual(
    withTheme(edited, themes[0], themes),
    { 'frame-width': 2 },
    'default removes every key a theme sets'
  );
  t.end();
});
