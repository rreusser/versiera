/**
 * The style panel's rows (ticket 0416), built from the plot's own
 * declarations, and the editor's display edits. Headless: the rows are
 * pure, and the DOM is checked in the browser (docs/conventions.md).
 */
import test from 'tape';
import {
  DEFAULT_STYLE,
  DISPLAY_PROPERTIES,
  dashLengths,
  parseColor,
} from '@versiera/plot/internals';
import { PROPERTY_SPEC } from '@versiera/plot/properties';
import { COLOR_MAPS, mapColor } from '@versiera/core/color';
import { createCellsEditor, kindInfo, withProperty, type DiagnosticLike } from '../src/cells.js';
import {
  ANCHOR_GRID,
  CHIP_MARK,
  cardPlans,
  cardSummary,
  cardSwitch,
  alphaPercent,
  cellStyleRows,
  chipped,
  colorAlpha,
  colorWithAlpha,
  colormapGradient,
  dashPreview,
  formatStyleValue,
  hexColor,
  isColorExpression,
  isExpressionText,
  mapCalls,
  notApplyingCount,
  parseStyleInput,
  sliderOf,
  isCheckRow,
  checkedValue,
  inheritsCondition,
  plotStyleRows,
  OTHER_GROUP,
  withMap,
  type StyleRow,
  type StyleSupport,
} from '../src/style.js';

const support: StyleSupport = {
  properties: DISPLAY_PROPERTIES,
  parseColor,
  colormap: mapColor,
  dash: dashLengths,
};
/** The declared properties of a renderer, as `describe().properties` gives them. */
const propertiesOf = (kind: string) =>
  DISPLAY_PROPERTIES.find(d => d.kind === kind)?.properties ?? [];
/** A `describe()` result (D54 §2): the type in words, the drawing, its properties. */
const described = (
  type: string,
  drawnAs: string,
  kind: string,
  displayTypes: string[] = [drawnAs]
) => ({ type, drawnAs, reason: '', displayTypes, properties: propertiesOf(kind) });
const explicit = {
  ...described('an equation', 'line', 'explicit2D'),
  meaning: 'equation',
  variables: ['x'],
};
const field = {
  ...described('a real field', 'scalar-field', 'scalarField', ['scalar-field', 'complex-field']),
  meaning: 'real-field',
  variables: ['x', 'y'],
};
const implicit = {
  ...described('an equation', 'line', 'implicit2D'),
  meaning: 'equation',
  variables: ['x', 'y'],
};
/**
 * The properties with a row when nothing is written: not one that applies
 * only under another's value (`when`) that is not its default.
 */
const rowsOf = (kind: string) => {
  const props = propertiesOf(kind);
  return props.filter(
    p => !p.when || props.find(q => q.name === p.when?.property)?.default === p.when.equals
  );
};
const declared = (kind: string) => rowsOf(kind).map(p => p.name);
/**
 * The declared names as the panel lists them (ticket 1095): by group,
 * in the order the groups first appear, the group of the names every
 * drawing has (`visible`) last; declaration order within a group.
 */
const grouped = (kind: string) => {
  const props = rowsOf(kind);
  const last = props.find(p => p.name === 'visible')?.group;
  const groups = [...new Set(props.map(p => p.group))].sort(
    (a, b) => Number(a === last) - Number(b === last)
  );
  return groups.flatMap(g => props.filter(p => p.group === g).map(p => p.name));
};

test('style rows: exactly the drawing’s declared properties, in order, from the declarations', t => {
  const rows = cellStyleRows({
    display: {},
    plotDisplay: undefined,
    description: explicit,
    diagnostics: [],
    index: 0,
    support,
  });
  t.deepEqual(
    rows.map(r => r.name),
    ['numbers', ...declared('explicit2D')],
    'numbers (ticket 0212), then one row per declared property; no type row with one choice'
  );
  const byName = new Map(rows.map(r => [r.name, r]));
  t.equal(byName.get('line-color')?.control, 'color', 'line-color: swatch and text');
  t.equal(byName.get('line-width')?.perSample, 'allowed', 'line-width may vary along the curve');
  t.ok(
    rows.every(r => r.source === 'default' && r.value === undefined),
    'nothing set: all defaults'
  );
  t.equal(byName.get('line-width')?.inheritedText, '2', 'the default as the placeholder');

  const fieldRows = cellStyleRows({
    display: {},
    plotDisplay: undefined,
    description: field,
    diagnostics: [],
    index: 0,
    support,
  });
  t.deepEqual(
    fieldRows.map(r => r.name),
    ['numbers', 'type', ...declared('scalarField')],
    'a field: numbers, display.type (two choices), then its properties'
  );
  t.deepEqual(
    fieldRows[1].choices,
    ['scalar-field', 'complex-field'],
    'the meaning’s choices from describe()'
  );
  t.equal(
    fieldRows.find(r => r.name === 'scalar-field-legend')?.control,
    'boolean',
    'scalar-field-legend: a boolean'
  );
  // Tickets 2069, 2070: neither a curve nor a real field declares
  // `colormap`, `min` and `max`; the field's color is an expression.
  const fieldByName = new Map(fieldRows.map(r => [r.name, r]));
  t.notOk(
    ['colormap', 'min', 'max'].some(k => fieldByName.has(k)),
    'a field: no colormap, min or max row'
  );
  t.equal(fieldByName.get('scalar-field-color')?.control, 'color', 'its color: a color row');
  t.end();
});

test('style rows: a point shows its shape rows; its fill is a color that offers none (ticket 0529)', t => {
  const rows = cellStyleRows({
    display: { 'point-shape': 'star' },
    plotDisplay: undefined,
    description: described('a point', 'point', 'points'),
    diagnostics: [],
    index: 0,
    support,
  });
  const byName = new Map(rows.map(r => [r.name, r]));
  for (const name of ['point-shape', 'point-line-color', 'point-line-width', 'point-opacity'])
    t.ok(byName.has(name), name);
  t.equal(byName.get('point-shape')?.control, 'enum', 'point-shape: a select');
  t.equal(byName.get('point-shape')?.value, 'star', 'set on the cell');
  t.equal(byName.get('point-shape')?.choices?.length, 8, 'eight shapes');
  t.equal(byName.get('point-color')?.control, 'color', 'point-color: swatch and text');
  // D58 P5 (ticket 2269): the inside takes `none` for a hollow marker.
  t.equal(byName.get('point-color')?.keyword, 'none', 'point-color offers none');
  t.equal(byName.get('point-line-color')?.keyword, undefined, 'point-line-color offers no keyword');
  t.end();
});

test('style rows: each value’s source, and the inherited value', t => {
  const rows = cellStyleRows({
    display: { 'line-width': '1 + 4 * abs(sin(x))', 'line-dash': 'dashed' },
    plotDisplay: { 'line-width': 3, 'line-color': 'red' },
    description: { ...explicit, perSample: ['line-width'] },
    diagnostics: [],
    index: 1,
    support,
  });
  const byName = new Map(rows.map(r => [r.name, r]));
  t.equal(byName.get('line-width')?.source, 'cell', 'set on the cell');
  t.equal(byName.get('line-width')?.inheritedText, '3', 'clearing it gives the plot’s 3');
  t.equal(byName.get('line-width')?.perSample, 'varies', 'the pipeline says it varies: f(x)');
  t.equal(byName.get('line-color')?.source, 'plot', 'from the plot');
  t.equal(byName.get('line-dash')?.source, 'cell', 'a dash set on the cell');
  t.equal(byName.get('omit')?.source, 'default', 'the default');
  t.end();
});

test('style rows: the f(…) mark follows the drawing’s variables (ticket 0400)', t => {
  const marks = (rows: ReturnType<typeof cellStyleRows>) =>
    rows.filter(r => r.perSample !== 'no').map(r => [r.name, r.perSample, r.varies?.names]);
  const base = { plotDisplay: undefined, diagnostics: [], index: 0, support };
  t.deepEqual(
    marks(
      cellStyleRows({
        ...base,
        display: { 'line-width': '1 + y^2' },
        description: { ...implicit, perSample: ['line-width'] },
      })
    ),
    [
      // Ticket 1315: a curve's color may vary along it.
      ['line-color', 'allowed', ['x', 'y']],
      ['line-width', 'varies', ['x', 'y']],
      // Ticket 2266: its dash scale and opacity too.
      ['line-dash-scale', 'allowed', ['x', 'y']],
      ['line-opacity', 'allowed', ['x', 'y']],
      // Ticket 2310: its halo's width too.
      ['line-halo-width', 'allowed', ['x', 'y']],
    ],
    'an implicit curve: f(x, y) on line-color, -width, -dash-scale, -opacity and -halo-width; y counts'
  );
  t.deepEqual(
    marks(
      cellStyleRows({
        ...base,
        display: { 'scalar-field-opacity': 'exp(-x^2)' },
        description: { ...field, perSample: ['scalar-field-opacity'] },
      })
    ),
    [
      // Ticket 1316: a real field's color may vary over the plane.
      ['scalar-field-color', 'allowed', ['x', 'y']],
      // D58 P9: the contours' color, width and opacity may vary too.
      ['scalar-field-contour-color', 'allowed', ['x', 'y']],
      ['scalar-field-contour-width', 'allowed', ['x', 'y']],
      ['scalar-field-contour-opacity', 'allowed', ['x', 'y']],
      ['scalar-field-opacity', 'varies', ['x', 'y']],
    ],
    'a field: f(x, y) on its opacity'
  );
  t.deepEqual(
    marks(
      cellStyleRows({
        ...base,
        display: { 'line-width': '1 + cos(p)' },
        description: { ...explicit, axes: ['p', 'q'], variables: ['p'], perSample: ['line-width'] },
      })
    ),
    [
      ['line-color', 'allowed', ['p']],
      ['line-width', 'varies', ['p']],
      ['line-dash-scale', 'allowed', ['p']],
      ['line-opacity', 'allowed', ['p']],
      ['line-halo-width', 'allowed', ['p']],
    ],
    'a mapped curve: f(p), from its display.axes (ticket 0453)'
  );
  t.end();
});

test('style rows: a stepped point set marks f(k), its own names (ticket 0540)', t => {
  const marks = (rows: ReturnType<typeof cellStyleRows>) =>
    rows.filter(r => r.perSample !== 'no').map(r => [r.name, r.perSample, r.varies?.names]);
  t.deepEqual(
    marks(
      cellStyleRows({
        plotDisplay: undefined,
        diagnostics: [],
        index: 0,
        support,
        display: { 'point-size': '4 + k/2' },
        description: {
          ...described('a set of 21 points', 'points', 'points', ['points', 'line']),
          meaning: 'points',
          collection: 'set',
          variables: ['k'],
          perSample: ['point-size'],
        },
      })
    ),
    [
      // Ticket 2064: a set's color may vary per point.
      ['point-color', 'allowed', ['k']],
      ['point-size', 'varies', ['k']],
      // Ticket 2269: so may its border (D58 P5, P2.5).
      ['point-line-color', 'allowed', ['k']],
      ['point-line-width', 'allowed', ['k']],
      // Ticket 2268: and its halo's width.
      ['point-halo-width', 'allowed', ['k']],
      ['point-opacity', 'allowed', ['k']],
    ],
    'f(k) on point-size (varies); point-color, the border and point-opacity (may)'
  );
  t.end();
});

test('style rows and icons read no wording (ticket 2831)', t => {
  const cell = { id: 'a', value: 'v' };
  const drawn: [meaning: string, drawnAs: string, kind: string, where?: string][] = [
    ['graph', 'line', 'explicit2D', 'along the curve'],
    ['equation', 'line', 'implicit2D', 'over the plane'],
    ['curve', 'line', 'parametric2D', 'along the curve'],
    ['line', 'line', 'polyline'],
    ['segment', 'line', 'segment'],
    ['real-field', 'scalar-field', 'scalarField', 'over the plane'],
    ['points', 'points', 'points', 'from one to the next'],
    ['circle', 'circle', 'circle', 'from one to the next'],
  ];
  for (const [meaning, drawnAs, kind, where] of drawn) {
    for (const collection of [undefined, 'set'] as const) {
      const description = {
        ...described('a real number in x', drawnAs, kind),
        meaning,
        ...(collection ? { collection } : {}),
        variables: ['k', 'y'],
      };
      const reworded = { ...description, type: 'an equation of 3 segments' };
      const rows = (d: typeof description) =>
        cellStyleRows({
          display: { 'line-width': 'k' },
          plotDisplay: undefined,
          diagnostics: [],
          index: 0,
          support,
          description: d,
        }).map(r => ({ ...r, description: r.name === 'type' ? '' : r.description }));
      const what = `${collection ?? 'one'} ${meaning}`;
      t.deepEqual(rows(reworded), rows(description), `${what}: the same rows`);
      t.equal(
        kindInfo(cell, reworded, false).icon,
        kindInfo(cell, description, false).icon,
        `${what}: the same icon`
      );
      const varies = rows(description).find(r => r.varies)?.varies;
      if (where) t.deepEqual(varies, { names: ['k', 'y'], where }, `${what}: ${where}`);
    }
  }
  t.end();
});

test('style rows: the f(…) mark is the pipeline’s answer, not a text match (ticket 0499)', t => {
  const marks = (rows: ReturnType<typeof cellStyleRows>) =>
    rows.filter(r => r.perSample !== 'no').map(r => [r.name, r.perSample, r.varies?.names]);
  const complexField = {
    ...described('a complex field', 'complex-field', 'complexField'),
    meaning: 'complex-field',
    variables: ['x', 'y'],
  };
  // Ticket 2515: the families the default coordinates, polar, draw.
  const CONTOUR_ROWS = ['mag', 'phase'].flatMap(f =>
    ['color', 'width', 'opacity'].map(a => [
      `complex-field-${f}-contour-${a}`,
      'allowed',
      ['x', 'y'],
    ])
  );
  // `field-opacity`: `w := (z - 5) / (z - 3 - i)`, and the cell `w`.
  const base = {
    display: { 'complex-field-opacity': 'min(1, log(abs(w))^2)' },
    plotDisplay: undefined,
    diagnostics: [],
    index: 4,
    support,
  };
  t.deepEqual(
    marks(
      cellStyleRows({
        ...base,
        description: { ...complexField, perSample: ['complex-field-opacity'] },
      })
    ),
    [
      // Ticket 1317: a complex field's color may vary over the plane;
      // ticket 2515: its group is first.
      ['complex-field-color', 'allowed', ['x', 'y']],
      // Ticket 2274: each contour family's color, width and opacity, by family.
      ...CONTOUR_ROWS,
      // Ticket 1095: the fill's group, then the whole drawing's.
      ['complex-field-opacity', 'varies', ['x', 'y']],
    ],
    'reads x and y only through w: solid, because describe() lists it'
  );
  t.deepEqual(
    marks(cellStyleRows({ ...base, description: complexField })),
    [
      // Ticket 1317: a complex field's color may vary over the plane;
      // ticket 2515: its group is first.
      ['complex-field-color', 'allowed', ['x', 'y']],
      // Ticket 2274: each contour family's color, width and opacity, by family.
      ...CONTOUR_ROWS,
      // Ticket 1095: the fill's group, then the whole drawing's.
      ['complex-field-opacity', 'allowed', ['x', 'y']],
    ],
    'dashed when the pipeline does not list it'
  );
  t.deepEqual(
    marks(
      cellStyleRows({
        ...base,
        display: { 'complex-field-opacity': 'x' },
        description: complexField,
      })
    ),
    [
      // Ticket 1317: a complex field's color may vary over the plane;
      // ticket 2515: its group is first.
      ['complex-field-color', 'allowed', ['x', 'y']],
      // Ticket 2274: each contour family's color, width and opacity, by family.
      ...CONTOUR_ROWS,
      // Ticket 1095: the fill's group, then the whole drawing's.
      ['complex-field-opacity', 'allowed', ['x', 'y']],
    ],
    'naming x is not enough: only describe() makes it solid'
  );
  t.end();
});

test('style rows: a 0417 code dims the row with its explanation; nothing is hidden', t => {
  // The 0417 reproduction, as a field (ticket 0400 lets an implicit curve
  // keep the wave's display): `a * sin(x) * y` with the wave's display.
  const diagnostics: DiagnosticLike[] = [
    {
      severity: 'warning',
      // Ticket 2069: `point-size`, a point's, where this was `colorValue`.
      message: '`point-size` depends on x …',
      path: ['cells', 1, 'display', 'point-size'],
      code: 'display-not-per-sample',
    },
    {
      severity: 'warning',
      message: '`line-width` depends on x …',
      path: ['cells', 1, 'display', 'line-width'],
      code: 'display-not-per-sample',
    },
    {
      severity: 'info',
      message: '`line-dash` does not apply to a real scalar field …',
      path: ['cells', 1, 'display', 'line-dash'],
      code: 'display-not-applicable',
    },
    {
      severity: 'error',
      message: 'unknown',
      path: ['cells', 0, 'display', 'line-color'],
    },
  ];
  const rows = cellStyleRows({
    display: {
      'point-size': 'a * cos(x)',
      'line-dash': 'dashed',
      'line-width': '1 + 4 * abs(sin(x))',
    },
    plotDisplay: undefined,
    description: field,
    diagnostics,
    index: 1,
    support,
  });
  t.deepEqual(
    rows.map(r => r.name),
    ['numbers', 'type', ...declared('scalarField'), 'point-size', 'line-dash', 'line-width'],
    'the field’s properties, then the cell’s others'
  );
  const dim = rows.filter(r => r.notApplying).map(r => [r.name, r.notApplying?.code]);
  t.deepEqual(
    dim,
    [
      ['point-size', 'display-not-per-sample'],
      ['line-dash', 'display-not-applicable'],
      ['line-width', 'display-not-per-sample'],
    ],
    'the three are dimmed, info included'
  );
  t.ok(
    rows.every(r => r.invalid === undefined),
    'none is a mistake (the error is another cell’s)'
  );
  t.equal(
    rows.find(r => r.name === 'point-size')?.control,
    'number',
    'a property another drawing declares keeps its control'
  );
  t.equal(notApplyingCount(rows), 3, 'the toggle’s count');
  t.deepEqual(
    rows.filter(r => r.perSample !== 'no').map(r => [r.name, r.perSample, r.varies?.names]),
    [
      ['scalar-field-color', 'allowed', ['x', 'y']],
      // D58 P9: the contours' color, width and opacity may vary too.
      ['scalar-field-contour-color', 'allowed', ['x', 'y']],
      ['scalar-field-contour-width', 'allowed', ['x', 'y']],
      ['scalar-field-contour-opacity', 'allowed', ['x', 'y']],
      ['scalar-field-opacity', 'allowed', ['x', 'y']],
    ],
    'on a field its colors, opacities and contour width may vary, in x and y'
  );

  const typed = cellStyleRows({
    display: { type: 'scalar-field' },
    plotDisplay: undefined,
    description: { ...explicit },
    diagnostics: [
      {
        severity: 'warning',
        message: 'falls back',
        path: ['cells', 0, 'display', 'type'],
        code: 'display-type-fallback',
      },
    ],
    index: 0,
    support,
  });
  t.equal(typed[1].name, 'type', 'a type the cell sets is shown even with one choice');
  t.deepEqual(typed[1].choices, ['line'], 'the type’s one choice');
  t.equal(typed[1].notApplying?.code, 'display-type-fallback', 'and dimmed when it falls back');
  t.end();
});

test('style rows: numbers, ℂ by default, real as one key (ticket 0212)', t => {
  const base = { display: {}, plotDisplay: undefined, diagnostics: [], index: 2, support };
  const off = cellStyleRows({ ...base, description: explicit })[0];
  t.deepEqual(
    [off.name, off.control, off.choices, off.value, off.source, off.inheritedText],
    ['numbers', 'enum', ['real'], undefined, 'default', 'complex'],
    'a drawn cell offers it; absent is complex'
  );
  const on = cellStyleRows({ ...base, description: explicit, numbers: 'real' })[0];
  t.deepEqual([on.value, on.source], ['real', 'cell'], 'set on the cell');
  const none = { drawnAs: null, reason: 'a definition' };
  t.deepEqual(
    cellStyleRows({ ...base, description: none }),
    [],
    'a cell that draws nothing does not offer it'
  );
  t.deepEqual(
    cellStyleRows({ ...base, description: none, numbers: 'real' }).map(r => r.name),
    ['numbers'],
    'unless it sets it (a definition computed in ℝ)'
  );
  const bad = cellStyleRows({
    ...base,
    description: explicit,
    numbers: 'reals',
    diagnostics: [{ severity: 'error', message: 'not "reals"', path: ['cells', 2, 'numbers'] }],
  })[0];
  t.equal(bad.invalid, 'not "reals"', 'a bad value shows the schema message');
  t.end();
});

test('style rows: a cell that draws nothing shows only what it sets', t => {
  const none = { drawnAs: null, reason: 'a definition' };
  const base = { plotDisplay: undefined, description: none, diagnostics: [], index: 0, support };
  t.deepEqual(cellStyleRows({ ...base, display: undefined }), [], 'nothing to show');
  const rows = cellStyleRows({ ...base, display: { 'line-width': 2, nonsense: 'x' } });
  t.deepEqual(
    rows.map(r => [r.name, r.control]),
    [
      ['line-width', 'number'],
      ['nonsense', 'text'],
    ],
    'its own properties; one no drawing declares is plain text'
  );
  t.end();
});

test('plot style rows: the drawings in use, once each, with no f(x)', t => {
  const rows = plotStyleRows({
    plotDisplay: { 'line-width': '0.5 + a / 2' },
    drawings: [propertiesOf('explicit2D'), propertiesOf('scalarField'), propertiesOf('explicit2D')],
    diagnostics: [
      {
        severity: 'error',
        message: 'plot-level values cannot read cells',
        path: ['display', 'line-width'],
      },
    ],
    support,
  });
  const names = rows.map(r => r.name);
  t.equal(new Set(names).size, names.length, 'each name once');
  t.ok(
    [...declared('explicit2D'), ...declared('scalarField')].every(n => names.includes(n)),
    'every property the drawings in use declare'
  );
  t.notOk(names.includes('type'), 'no display.type at plot level');
  t.notOk(names.includes('complex-field-shading-strength'), 'nothing for a drawing not in use');
  const lw = rows.find(r => r.name === 'line-width');
  t.equal(lw?.source, 'plot', 'set at plot level');
  t.equal(lw?.inheritedText, '2', 'a line’s default: one type declares the name (D47)');
  t.equal(lw?.invalid, 'plot-level values cannot read cells', '0431’s diagnostic marks it');
  t.ok(
    rows.every(r => r.perSample === 'no'),
    'no f(x) at plot level'
  );
  t.deepEqual(
    plotStyleRows({ plotDisplay: undefined, drawings: [], diagnostics: [], support }),
    [],
    'nothing drawn and nothing set: no panel'
  );
  t.end();
});

test('style inputs: parsing, variables, colors and gradients', t => {
  t.equal(parseStyleInput('number', ''), undefined, 'empty removes');
  t.equal(parseStyleInput('number', ' 2.5 '), 2.5, 'a number is a JSON number');
  t.equal(parseStyleInput('number', 'auto'), 'auto', 'a keyword');
  t.equal(parseStyleInput('number', '1 + x^2'), '1 + x^2', 'an expression is a string');
  t.equal(parseStyleInput('color', 'crimson'), 'crimson', 'a color name');
  t.equal(parseStyleInput('text', 'true'), true, 'free text: a boolean');
  // A label's offset (ticket 0466): a pair, with or without brackets.
  t.deepEqual(parseStyleInput('offset', '0, -8'), [0, -8], 'an offset pair');
  t.deepEqual(parseStyleInput('offset', '[2.5, 4]'), [2.5, 4], 'an offset in brackets');
  t.equal(parseStyleInput('offset', '1, a'), '1, a', 'not a pair: written as typed');
  t.equal(formatStyleValue([0, -8]), '0, -8', 'a pair in a field');
  // A scalar field's listed levels (tickets 2179, 2272): a list where the property takes one.
  const levels = {
    name: 'scalar-field-contour-levels',
    type: 'number' as const,
    list: true as const,
    description: '',
  };
  t.deepEqual(parseStyleInput('number', '[0]', levels), [0], 'one written level');
  t.deepEqual(parseStyleInput('number', '-1, 0, 1', levels), [-1, 0, 1], 'levels without brackets');
  t.deepEqual(parseStyleInput('number', '[]', levels), [], 'no levels');
  t.equal(parseStyleInput('number', '0', levels), 0, 'a bare number stays one number');
  t.equal(parseStyleInput('number', '[0, a]', levels), '[0, a]', 'not numbers: written as typed');
  t.equal(parseStyleInput('number', '[0]'), '[0]', 'a property with no list: as typed');
  // A dash (ticket 0671): a keyword, or a list with or without brackets.
  t.equal(parseStyleInput('dash', 'dashed'), 'dashed', 'a dash keyword');
  t.deepEqual(parseStyleInput('dash', '6, 4'), [6, 4], 'a dash list');
  t.deepEqual(parseStyleInput('dash', '[8, 3, 1, 3]'), [8, 3, 1, 3], 'a dash list in brackets');
  t.deepEqual(parseStyleInput('dash', '5'), [5], 'one length is a list');
  t.equal(parseStyleInput('dash', '6, x'), '6, x', 'not a list: written as typed');
  t.equal(hexColor('crimson', parseColor), '#dc143c', 'a name as hex for the swatch');
  t.equal(hexColor('#abc', parseColor), '#aabbcc', 'short hex');
  t.equal(
    hexColor('oklch(0.7 0.15 250)', parseColor),
    '#4ba3f7',
    'oklch() has a swatch (ticket 1980)'
  );
  t.equal(hexColor('nope', parseColor), null, 'not a color');
  t.match(
    colormapGradient('coolwarm', mapColor) ?? '',
    /^linear-gradient\(to right, rgb\(59 76 192\), .*rgb\(180 4 38\)\)$/,
    'coolwarm from its endpoints'
  );
  t.equal(colormapGradient('jet', mapColor), null, 'an unknown map has no preview');
  t.end();
});

test('style rows: the miter limit has a row once the join is a miter (ticket 2379)', t => {
  const names = (display: Record<string, unknown>) =>
    cellStyleRows({
      index: 0,
      display,
      plotDisplay: {},
      description: explicit,
      diagnostics: [],
      support,
    } as Parameters<typeof cellStyleRows>[0]).map(r => r.name);
  t.notOk(names({}).includes('line-miter-limit'), 'round joins: no limit to set');
  t.ok(names({ 'line-join': 'miter' }).includes('line-miter-limit'), 'a miter: its limit');
  t.end();
});

test('style rows: a dash offers its keywords and previews its pattern (ticket 0711)', t => {
  const rows = cellStyleRows({
    index: 0,
    display: { 'line-dash': [6, 4] },
    plotDisplay: {},
    description: explicit,
    diagnostics: [],
    support,
  });
  const dash = rows.find(r => r.name === 'line-dash');
  t.equal(dash?.control, 'dash', 'its own control');
  t.deepEqual(dash?.choices, ['solid', 'dashed', 'dotted'], 'the keywords, from the declaration');
  t.deepEqual(dash?.value, [6, 4], 'a list is the value as written');
  t.equal(dash?.inheritedText, 'solid', 'clearing it inherits solid');
  // The preview draws what the plot draws: round caps inside each length.
  t.equal(dashPreview('solid', 2, dashLengths), '', 'solid: no dasharray');
  t.equal(dashPreview(undefined, 2, dashLengths), '', 'unset: solid');
  t.equal(dashPreview('dashed', 2, dashLengths), '6 8', 'dashed at 2 px: 8-px dashes, 6-px gaps');
  t.equal(dashPreview('dotted', 2, dashLengths), '0 6', 'dotted at 2 px: dots 6 px apart');
  t.equal(dashPreview([6, 4], 2, dashLengths), '4 6', 'a list: its own lengths');
  t.equal(dashPreview([5, 2, 1], 1, dashLengths), '4 3 0 6 1 2', 'an odd list repeats');
  t.equal(dashPreview('dashd', 2, dashLengths), null, 'not a dash: no preview');
  t.equal(dashPreview([6, 4], 2, undefined), '4 6', 'a list without the plot’s helper');
  t.equal(dashPreview('dashed', 2, undefined), null, 'a keyword needs the helper');
  t.end();
});

test('style rows: each D34 drawing shows its declared properties (ticket 0470)', t => {
  const kinds: [string, string, string?][] = [
    ['text', 'text'],
    ['tex', 'a TeX formula'],
    ['circle', 'a circle'],
    ['polygon', 'a polygon'],
    // D58 P4 (ticket 2267): a segment is drawn as a line.
    ['segment', 'a segment', 'line'],
  ];
  for (const [kind, type, drawnAs = kind] of kinds) {
    const description = described(type, drawnAs, kind);
    const rows = cellStyleRows({
      index: 0,
      display: {},
      plotDisplay: {},
      description,
      diagnostics: [],
      support,
    });
    const names = rows.filter(r => r.name !== 'numbers').map(r => r.name);
    t.ok(declared(kind).length > 0, `${kind} declares properties`);
    t.deepEqual(names, grouped(kind), `${kind}: its declared rows, by group (ticket 1095)`);
  }
  t.end();
});

test('style rows: a label’s anchor is a 3×3 picker, a line’s head a select (tickets 0470, 2267)', t => {
  const text = described('text', 'text', 'text');
  const rows = cellStyleRows({
    index: 0,
    display: { 'text-anchor': 'bottom' },
    plotDisplay: {},
    description: text,
    diagnostics: [],
    support,
  });
  const anchor = rows.find(r => r.name === 'text-anchor');
  t.equal(anchor?.control, 'anchor', 'the picker');
  t.equal(anchor?.value, 'bottom', 'the value as written');
  t.equal(anchor?.inheritedText, 'center', 'clearing it inherits the default');
  const declaredAnchors = DISPLAY_PROPERTIES.find(d => d.kind === 'text')?.properties.find(
    p => p.name === 'text-anchor'
  )?.values;
  t.deepEqual(
    [...ANCHOR_GRID.flat()].sort(),
    [...(declaredAnchors ?? [])].sort(),
    'the grid is exactly the declared anchors'
  );
  const tex = cellStyleRows({
    index: 0,
    display: {},
    plotDisplay: {},
    description: described('a TeX formula', 'tex', 'tex'),
    diagnostics: [],
    support,
  });
  t.equal(tex.find(r => r.name === 'text-anchor')?.control, 'anchor', 'a TeX formula’s too');
  const head = cellStyleRows({
    index: 0,
    display: {},
    plotDisplay: {},
    description: described('a segment', 'line', 'segment'),
    diagnostics: [],
    support,
  }).find(r => r.name === 'line-head');
  t.equal(head?.control, 'enum', 'line-head: a select');
  t.deepEqual(head?.choices, ['end', 'start', 'both', 'none'], 'its choices');
  // Another enum stays a select.
  const marker = cellStyleRows({
    index: 0,
    display: {},
    plotDisplay: {},
    description: described('a set of points', 'points', 'points'),
    diagnostics: [],
    support,
  }).find(r => r.name === 'point-shape');
  t.equal(marker?.control, 'enum', 'a point shape is a select');
  t.end();
});

test('editor: display edits round-trip through the definition', t => {
  const ed = createCellsEditor({
    definition: {
      cells: [{ id: 'w', value: 'y = sin(x)', display: { 'line-color': 'red', 'line-width': 2 } }],
    },
    debounce: 0,
  });
  const sent: unknown[] = [];
  ed.onDefinition(d => sent.push(d));
  ed.setDisplay('w', 'line-width', 3);
  t.deepEqual(
    (sent.at(-1) as { cells: { display: unknown }[] }).cells[0].display,
    { 'line-color': 'red', 'line-width': 3 },
    'replaced in place, key order kept'
  );
  ed.setDisplay('w', 'line-dash', 'dashed');
  ed.setDisplay('w', 'line-color', undefined);
  ed.setDisplay('w', 'line-width', undefined);
  t.deepEqual(ed.definition().cells[0].display, { 'line-dash': 'dashed' }, 'cleared ones removed');
  ed.setDisplay('w', 'line-dash', undefined);
  t.notOk('display' in ed.definition().cells[0], 'an emptied display is removed');
  const count = sent.length;
  ed.setDisplay('w', 'line-dash', undefined);
  t.equal(sent.length, count, 'removing what is not there sends nothing');
  ed.setPlotDisplay('line-width', 4);
  t.deepEqual(ed.definition().display, { 'line-width': 4 }, 'the plot-level display');
  ed.setPlotDisplay('line-width', undefined);
  t.notOk('display' in ed.definition(), 'and removed again');
  t.equal(withProperty({ a: 1 }, 'a', 1), null, 'withProperty: no change is null');
  t.end();
});

test('editor: the numbers toggle adds or removes one key (ticket 0212)', t => {
  const ed = createCellsEditor({
    definition: { cells: [{ id: 'w', value: 'y = sqrt(x)^2' }] },
    debounce: 0,
  });
  const sent: unknown[] = [];
  ed.onDefinition(d => sent.push(d));
  ed.setNumbers('w', 'real');
  t.deepEqual(
    (sent.at(-1) as { cells: unknown[] }).cells[0],
    { id: 'w', value: 'y = sqrt(x)^2', numbers: 'real' },
    'real adds the key; the text is untouched'
  );
  const count = sent.length;
  ed.setNumbers('w', 'real');
  t.equal(sent.length, count, 'setting it again sends nothing');
  ed.setNumbers('w', undefined);
  t.deepEqual(ed.definition().cells[0], { id: 'w', value: 'y = sqrt(x)^2' }, 'complex removes it');
  t.end();
});

test('editor: a typed display edit is debounced like a statement', t => {
  const ed = createCellsEditor({
    definition: { cells: [{ id: 'w', value: 'y = sin(x)' }] },
    debounce: 1000,
  });
  const sent: unknown[] = [];
  ed.onDefinition(d => sent.push(d));
  ed.setDisplay('w', 'line-width', '1 +', true);
  ed.setDisplay('w', 'line-width', '1 + x', true);
  t.equal(sent.length, 0, 'nothing sent while typing');
  ed.flush();
  t.equal(sent.length, 1, 'one definition on flush');
  t.deepEqual(ed.definition().cells[0].display, { 'line-width': '1 + x' }, 'with the last text');
  ed.destroy();
  t.end();
});

test('style rows: a text shows the theme default it is drawn with, in dark and light (ticket 2050)', t => {
  for (const theme of ['light', 'dark'] as const) {
    const style = DEFAULT_STYLE[theme];
    // What `plot.describe(id).defaults` gives a text: the style's label
    // color, size and halo color.
    const description = {
      ...described('text', 'text', 'text'),
      defaults: {
        'text-color': style['label-color'],
        'text-size': 13,
        'text-halo-color': style['label-halo-color'],
      },
    };
    const rows = cellStyleRows({
      index: 0,
      display: { 'text-halo-width': 3 },
      plotDisplay: {},
      description,
      diagnostics: [],
      support,
    });
    const byName = new Map(rows.map(r => [r.name, r]));
    const halo = byName.get('text-halo-color');
    t.equal(halo?.source, 'default', `${theme}: the halo color is not set`);
    t.equal(
      halo?.inheritedText,
      style['label-halo-color'],
      `${theme}: shown as the theme's background`
    );
    t.equal(
      byName.get('text-color')?.inheritedText,
      style['label-color'],
      `${theme}: the label color`
    );
    t.equal(byName.get('text-halo-width')?.source, 'cell', `${theme}: the width is the cell's`);
  }
  t.notEqual(
    DEFAULT_STYLE.dark['label-halo-color'],
    DISPLAY_PROPERTIES.find(d => d.kind === 'text')?.properties.find(
      p => p.name === 'text-halo-color'
    )?.default,
    "the dark theme's halo is not the declared default, so the test can tell them apart"
  );
  const plotSet = cellStyleRows({
    index: 0,
    display: {},
    plotDisplay: { 'text-halo-color': 'gold' },
    description: {
      ...described('text', 'text', 'text'),
      defaults: { 'text-halo-color': '#000000' },
    },
    diagnostics: [],
    support,
  });
  t.equal(
    plotSet.find(r => r.name === 'text-halo-color')?.inheritedText,
    'gold',
    "the plot's display still wins over the theme"
  );
  t.end();
});

test('color opacity: read, written, and kept across a hue (ticket 2051)', t => {
  t.equal(colorAlpha('#ff0000', parseColor), 1, 'a color without alpha is opaque');
  t.equal(colorAlpha('red', parseColor), 1, 'a named color too');
  t.equal(alphaPercent(colorAlpha('#ff000080', parseColor)!), 50, '#rrggbbaa: 80 is 50 %');
  t.equal(alphaPercent(colorAlpha('rgb(0 0 255 / 25%)', parseColor)!), 25, 'any CSS notation');
  t.equal(colorAlpha('none', parseColor), null, 'a keyword has none');
  t.equal(colorAlpha('#123456', undefined), 1, 'without a parser, a hex is opaque');
  t.equal(colorWithAlpha('#FFD700', 1), '#ffd700', 'opaque: #rrggbb, so nothing churns');
  t.equal(colorWithAlpha('#ffd700', 0.5), '#ffd70080', 'half: #rrggbb80');
  t.equal(colorWithAlpha('#ffd700', 0), '#ffd70000', 'transparent');
  t.equal(colorWithAlpha('#ffd700', 1.5), '#ffd700', 'clamped');
  // A hue picked keeps the alpha written; an opacity keeps the hue.
  const written = '#ffd70080';
  t.equal(
    colorWithAlpha('#00ff00', colorAlpha(written, parseColor)!),
    '#00ff0080',
    'a new hue keeps the alpha'
  );
  t.equal(
    colorWithAlpha(hexColor(written, parseColor)!, 0.25),
    '#ffd70040',
    'a new opacity keeps the hue'
  );
  t.end();
});

test('style panel: a complex field color expression is shown as text, not rewritten (ticket 1317)', t => {
  const complex = described('a complex function', 'complex-field', 'complexField');
  const color = "colormap(arg(value) / (2 * pi) + 0.5, 'viridis')";
  const rows = cellStyleRows({
    display: { 'complex-field-color': color },
    plotDisplay: undefined,
    description: { ...complex, perSample: ['complex-field-color'] },
    diagnostics: [],
    index: 0,
    support,
  });
  const row = rows.find(r => r.name === 'complex-field-color');
  t.equal(row?.control, 'color', 'a color row: swatch and text');
  t.equal(formatStyleValue(row?.value), color, 'the text field shows the expression');
  t.equal(row?.perSample, 'varies', 'it varies over the plane');
  t.equal(hexColor(color, parseColor), null, 'the swatch shows no color for it');
  t.equal(row?.inheritedText, '', 'no default: an empty placeholder');
  t.ok(isColorExpression(color, parseColor), 'the swatch and opacity do not rewrite it');
  t.end();
});

test('style panel: a field with no color shows its default formula as text (ticket 2062)', t => {
  const wheel = "colormap(fract(arg(value) / (2 * pi)), 'wheel')";
  const complex = described('a complex function', 'complex-field', 'complexField');
  const rowOf = (description: object, display: object = {}) =>
    cellStyleRows({
      display,
      plotDisplay: undefined,
      description: description as typeof complex,
      diagnostics: [],
      index: 0,
      support,
    }).find(r => r.name === 'complex-field-color');
  const row = rowOf({ ...complex, defaults: { 'complex-field-color': wheel } });
  t.equal(row?.value, undefined, 'nothing written');
  t.equal(row?.inheritedText, wheel, 'the placeholder is the formula');
  t.ok(isColorExpression(wheel, parseColor), 'which the swatch and opacity do not rewrite');
  t.equal(hexColor(wheel, parseColor), null, 'the swatch shows no color for it');
  t.equal(
    rowOf(complex)?.inheritedText,
    '',
    'where describe(id) gives no default (a plot-level color takes its place), no placeholder'
  );
  const scalar = cellStyleRows({
    display: {},
    plotDisplay: undefined,
    description: {
      ...field,
      defaults: { 'scalar-field-color': "colormap(normalize(value), 'viridis')" },
    },
    diagnostics: [],
    index: 0,
    support,
  }).find(r => r.name === 'scalar-field-color');
  t.equal(
    scalar?.inheritedText,
    "colormap(normalize(value), 'viridis')",
    'a scalar field: viridis'
  );
  t.notOk(isColorExpression('none', parseColor), 'a keyword is not an expression');
  t.notOk(isColorExpression('#336699', parseColor), 'nor is a CSS color');
  t.end();
});

test('style rows: labels and groups from the specification, never the long name (ticket 1095)', t => {
  for (const d of DISPLAY_PROPERTIES) {
    const rows = cellStyleRows({
      display: {},
      plotDisplay: undefined,
      description: described('a value', d.kind, d.kind),
      diagnostics: [],
      index: 0,
      support,
    });
    for (const r of rows) {
      t.ok(r.label !== undefined && r.label !== r.name, `${d.kind}.${r.name}: labeled ${r.label}`);
      if (r.prop) t.equal(r.group, r.prop.group, `${d.kind}.${r.name}: under ${r.group}`);
    }
    // A group's rows are together: no group comes back after another.
    const seen = rows.map(r => r.group).filter((g, i, all) => g !== all[i - 1]);
    t.equal(new Set(seen).size, seen.length, `${d.kind}: each group once`);
  }
  const field = cellStyleRows({
    display: { 'line-width': 2 },
    plotDisplay: undefined,
    description: described('a complex field', 'complex-field', 'complexField'),
    diagnostics: [],
    index: 0,
    support,
  });
  const opacity = field.find(r => r.name === 'complex-field-mag-contour-opacity');
  t.deepEqual(
    [opacity?.group, opacity?.label],
    ['Modulus contours', 'Opacity'],
    'D47 N5: Modulus contours › Opacity'
  );
  const extent = field.find(r => r.name === 'complex-field-fade-extent');
  t.deepEqual([extent?.group, extent?.label], ['Fades', 'Extent'], 'D47 N5: Fades › Extent');
  t.deepEqual(
    [...new Set(field.map(r => r.group))],
    [
      undefined,
      // Ticket 2515: the fill first, and the two families that are drawn.
      'Fill',
      'Shading',
      'Contours',
      'Modulus contours',
      'Argument contours',
      'Fades',
      'Drawing',
      OTHER_GROUP,
    ],
    'a complex field: its own groups, the whole drawing’s last, then what it does not declare'
  );
  const other = field.find(r => r.name === 'line-width');
  t.equal(other?.label, 'Line width', 'a property of another drawing names it');
  t.end();
});

test('style rows: a cell in error says nothing is foreign to its drawing (ticket 2728)', t => {
  const rowsOf = (undrawn: boolean) =>
    cellStyleRows({
      display: { 'line-width': 3.2, nonsense: 1 },
      plotDisplay: undefined,
      description: { drawnAs: null, reason: 'an error' },
      ...(undrawn ? { undrawn } : {}),
      diagnostics: [],
      index: 0,
      support,
    });
  const group = (rows: StyleRow[], name: string) => rows.find(r => r.name === name)?.group;
  t.equal(group(rowsOf(false), 'line-width'), OTHER_GROUP, 'a cell that draws nothing');
  t.notEqual(group(rowsOf(true), 'line-width'), OTHER_GROUP, 'a cell whose drawing is not known');
  t.equal(group(rowsOf(true), 'nonsense'), OTHER_GROUP, 'a name that nothing declares');
  t.end();
});

test("style rows: a cell's `axes` is its own drawing's, not foreign to it (ticket 2555)", t => {
  const axes = PROPERTY_SPEC.properties.find(p => p.name === 'axes');
  const rows = cellStyleRows({
    display: { axes: ['y', 'x'] },
    plotDisplay: undefined,
    description: explicit,
    diagnostics: [],
    index: 0,
    support: {
      ...support,
      cellKeys: axes
        ? [
            {
              name: 'axes',
              type: 'names',
              label: axes.label,
              group: axes.group,
              description: axes.description,
            },
          ]
        : [],
    },
  });
  const row = rows.find(r => r.name === 'axes');
  t.deepEqual([row?.group, row?.label], ['Drawing', 'Axes'], 'under the drawing, labeled');
  t.notOk(
    rows.some(r => r.group === OTHER_GROUP),
    'nothing is foreign to the drawing'
  );
  t.deepEqual(
    parseStyleInput(row?.control ?? 'text', 'y, x', row?.prop),
    ['y', 'x'],
    'typed as names'
  );
  t.equal(
    cardSummary(rows.filter(r => r.group === 'Drawing')).text,
    'axes y, x',
    'the card names them, not "2 colors"'
  );
  t.end();
});

test("style rows: a number's slider covers its declared range, in a round step", t => {
  const prop = (name: string) =>
    DISPLAY_PROPERTIES.flatMap(d => d.properties).find(p => p.name === name);
  t.deepEqual(sliderOf(prop('line-opacity')), { min: 0, max: 1, step: 0.01 }, 'min to max');
  t.deepEqual(
    sliderOf(prop('line-width')),
    { min: 0, max: 10, step: 0.1 },
    'a width: its slider range'
  );
  t.deepEqual(sliderOf(prop('point-size')), { min: 0, max: 40, step: 0.5 }, 'up to a 1-2-5 step');
  t.equal(sliderOf(prop('complex-field-octave-count'))?.step, 1, 'a whole number steps by 1');
  t.equal(sliderOf(prop('text-digits'))?.step, 1, 'digits are rounded, so they step by 1');
  for (const name of ['scalar-field-octave-steps', 'complex-field-octave-steps'])
    t.equal(sliderOf(prop(name))?.step, 1, `${name} is floored, so it steps by 1`);
  t.equal(sliderOf(prop('scalar-field-contour-offset')), undefined, 'unbounded: no slider');
  t.equal(sliderOf(prop('scalar-field-contour-levels')), undefined, 'a list: no slider');
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      if (p.type !== 'number' || p.list || p.name.endsWith('-step') || p.name.endsWith('-offset'))
        continue;
      t.ok(sliderOf(p), `${p.name} has a slider`);
    }
  }
  t.end();
});

test('style rows: a property added to the specification appears with no change here (ticket 1095)', t => {
  const glow = {
    name: 'line-glow',
    type: 'number' as const,
    min: 0,
    default: 0,
    description: 'A made-up glow round the line.',
    label: 'Glow',
    group: 'Effects',
    drawing: 'line',
  };
  const explicitProps = [...propertiesOf('explicit2D'), glow];
  const made = { ...explicit, properties: explicitProps };
  const madeSupport: StyleSupport = {
    ...support,
    properties: DISPLAY_PROPERTIES.map(d =>
      d.kind === 'explicit2D' ? { ...d, properties: explicitProps } : d
    ),
  };
  const rows = cellStyleRows({
    display: { 'line-glow': 3 },
    plotDisplay: undefined,
    description: made,
    diagnostics: [],
    index: 0,
    support: madeSupport,
  });
  const row = rows.find(r => r.name === 'line-glow');
  t.equal(row?.label, 'Glow', 'its label');
  t.equal(row?.group, 'Effects', 'its group');
  t.equal(row?.control, 'number', 'the control of its type');
  t.equal(row?.value, 3, 'the value the cell writes under the full name');
  t.equal(row?.source, 'cell');
  const plot = plotStyleRows({
    plotDisplay: undefined,
    drawings: [explicitProps],
    diagnostics: [],
    support: madeSupport,
  });
  const atPlot = plot.find(r => r.name === 'line-glow');
  t.deepEqual([atPlot?.group, atPlot?.label], ['Line: Effects', 'Glow'], 'and at plot level');
  t.end();
});

test('plot style rows: headed by drawing, then group; the bare names last (ticket 1095)', t => {
  const rows = plotStyleRows({
    plotDisplay: undefined,
    drawings: [propertiesOf('explicit2D'), propertiesOf('complexField')],
    diagnostics: [],
    support,
  });
  t.deepEqual(
    [...new Set(rows.map(r => r.group))],
    [
      'Line',
      'Line: Heads',
      'Complex field: Shading',
      'Complex field: Contours',
      'Complex field: Modulus contours',
      'Complex field: Argument contours',
      'Complex field: Real contours',
      'Complex field: Imaginary contours',
      'Complex field: Fill',
      'Complex field: Drawing',
      'Complex field: Fades',
      'Every drawing',
    ],
    'each drawing’s groups in turn, then what every drawing has'
  );
  t.ok(
    rows.every(r => r.label !== undefined && r.label !== r.name),
    'no row is labeled with its full name'
  );
  t.equal(rows.find(r => r.name === 'visible')?.label, 'Visible');
  t.end();
});

test('tickets 1319, 2531: a colormap an expression calls is found, and a pick rewrites only its map', t => {
  const text = "colormap(normalize(@value), 'viridis')";
  const [call] = mapCalls(text, COLOR_MAPS);
  t.deepEqual(call, { name: 'viridis', start: 0, end: 8, cut: [26, 37] });
  t.equal(withMap(text, call, { name: 'magma' }), "colormap(normalize(@value), 'magma')");
  t.equal(
    withMap(text, call, { role: 'diverging' }),
    'colormap(normalize(@value), @diverging)',
    "the theme's map by its role"
  );
  t.equal(
    withMap(text, call, { role: 'sequential' }),
    'colormap(normalize(@value))',
    "the theme's sequential map is colormap(t)"
  );

  const bare = mapCalls('colormap(normalize(@value))', COLOR_MAPS, {
    sequential: 'magma',
    diverging: 'rdbu',
    cyclic: 'wheel',
  });
  t.deepEqual(
    bare.map(c => [c.name, c.role]),
    [['magma', 'sequential']],
    "colormap(t) is the theme's sequential map, drawn as it is now"
  );
  t.equal(
    withMap('colormap(normalize(@value))', bare[0], { name: 'turbo' }),
    "colormap(normalize(@value), 'turbo')",
    'a name is added after t'
  );
  const role = mapCalls('colormap(centered(@value), @diverging)', COLOR_MAPS);
  t.deepEqual(
    role.map(c => [c.name, c.role]),
    [['frostfireLight', 'diverging']],
    'a role'
  );

  const nested = "lighten(colormap(1 - centered(@value), 'rdbu'), 0.2)";
  const inner = mapCalls(nested, COLOR_MAPS);
  t.equal(inner.length, 1, 'a map inside another call is found');
  t.equal(
    withMap(nested, inner[0], { name: 'spectral' }),
    "lighten(colormap(1 - centered(@value), 'spectral'), 0.2)"
  );

  const two = "interpolateOklab(colormap(u, 'viridis'), colormap (f(v, 2), 'magma'), 0.5)";
  t.deepEqual(
    mapCalls(two, COLOR_MAPS).map(c => c.name),
    ['viridis', 'magma'],
    'each call in order; a space before the bracket is a call; a comma inside t is not its'
  );
  t.equal(
    withMap(two, mapCalls(two, COLOR_MAPS)[1], { name: 'turbo' }),
    "interpolateOklab(colormap(u, 'viridis'), colormap (f(v, 2), 'turbo'), 0.5)",
    'the second pick leaves the first alone'
  );

  // What the source field holds: a chip before each call, and nowhere else.
  t.equal(
    chipped(two, mapCalls(two, COLOR_MAPS)),
    `interpolateOklab(${CHIP_MARK}colormap(u, 'viridis'), ${CHIP_MARK}colormap (f(v, 2), 'magma'), 0.5)`
  );
  t.equal(chipped('1 + x', []), '1 + x', 'no map, no chip');

  t.deepEqual(mapCalls('color("colormap(0, \'viridis\')")', COLOR_MAPS), [], 'not inside a string');
  t.deepEqual(mapCalls('colormap', COLOR_MAPS), [], 'a name that is not called');
  t.deepEqual(mapCalls("colormapX(t, 'viridis')", COLOR_MAPS), [], 'not a longer name');
  t.deepEqual(mapCalls("colormap(t, 'nope')", COLOR_MAPS), [], 'no chip for a name that is no map');
  t.deepEqual(mapCalls('colormap(t, m)', COLOR_MAPS), [], 'nor for a name it cannot read');
  t.end();
});

test('ticket 1319: which texts get the expression field', t => {
  const color = { control: 'color' as const };
  t.ok(isExpressionText(color, "colormap(normalize(value), 'viridis')", parseColor));
  t.notOk(isExpressionText(color, '#1f77b4', parseColor), 'a color the swatch shows');
  t.notOk(isExpressionText(color, 'rgb(255, 0, 0)', parseColor), 'a CSS color is a constant');
  t.notOk(isExpressionText(color, 'none', parseColor));

  const width = propertiesOf('explicit2D').find(p => p.name === 'line-width');
  const number = { control: 'number' as const, prop: width };
  t.ok(isExpressionText(number, '1 + 3 * abs(sin(x))', parseColor));
  t.ok(isExpressionText(number, 'k', parseColor), 'a name is an expression');
  t.notOk(isExpressionText(number, '2.5', parseColor));
  t.notOk(isExpressionText(number, '1e3', parseColor), 'an exponent is a number');
  t.notOk(isExpressionText(number, '', parseColor));

  const levels = propertiesOf('scalarField').find(p => p.name === 'scalar-field-contour-levels');
  t.notOk(isExpressionText({ control: 'number', prop: levels }, '[0, 1]', parseColor), 'a list');

  const omit = propertiesOf('explicit2D').find(p => p.name === 'omit');
  const condition = { control: 'text' as const, prop: omit };
  t.ok(isExpressionText(condition, 'x > 0 && y < 1', parseColor));
  t.notOk(isExpressionText(condition, 'false', parseColor), 'a boolean');
  t.notOk(isExpressionText({ control: 'text' }, 'anything(x)', parseColor), 'an undeclared row');
  t.end();
});

test('ticket 2515: a row that has no effect now is left out, unless the cell sets it', t => {
  const groups = (display: Record<string, unknown>, plotDisplay?: Record<string, unknown>) => [
    ...new Set(
      cellStyleRows({
        display: display as never,
        plotDisplay: plotDisplay as never,
        description: described('a complex field', 'complex-field', 'complexField'),
        diagnostics: [],
        index: 0,
        support,
      })
        .map(r => r.group)
        .filter(g => g !== undefined && /contours$/.test(g))
    ),
  ];
  t.deepEqual(groups({}), ['Modulus contours', 'Argument contours'], 'polar by default');
  t.deepEqual(
    groups({ 'complex-field-coordinates': 'cartesian' }),
    ['Real contours', 'Imaginary contours'],
    'the cell’s coordinates'
  );
  t.deepEqual(
    groups({}, { 'complex-field-coordinates': 'cartesian' }),
    ['Real contours', 'Imaginary contours'],
    'the plot’s coordinates'
  );
  t.deepEqual(
    groups({ 'complex-field-re-contour-width': 2 }),
    ['Modulus contours', 'Argument contours', 'Real contours'],
    'a family the cell wrote stays, though it is not drawn'
  );
  const scalar = (display: Record<string, unknown>) =>
    cellStyleRows({
      display: display as never,
      plotDisplay: undefined,
      description: described('a scalar field', 'scalar-field', 'scalarField'),
      diagnostics: [],
      index: 0,
      support,
    }).some(r => r.name === 'scalar-field-octave-steps');
  const adaptive = DISPLAY_PROPERTIES.find(d => d.kind === 'scalarField')?.properties.find(
    p => p.name === 'scalar-field-adaptive'
  )?.default;
  t.equal(scalar({}), adaptive === true, 'octave steps only with adaptive contours: the default');
  t.equal(scalar({ 'scalar-field-adaptive': true }), true, 'adaptive: shown');
  t.equal(scalar({ 'scalar-field-adaptive': false }), false, 'not adaptive: left out');
  t.end();
});

test('ticket 2515: a card’s summary, and how wide a row is', t => {
  const row = (name: string, over: Partial<StyleRow>): StyleRow => ({
    name,
    control: 'number',
    value: undefined,
    inherited: undefined,
    inheritedText: '',
    description: '',
    source: 'default',
    perSample: 'no',
    ...over,
  });
  t.deepEqual(
    cardSummary([row('line-width', {}), row('line-color', { control: 'color' })]),
    { text: '', off: false, open: false },
    'nothing set: closed, and nothing said'
  );
  t.deepEqual(
    cardSummary([
      row('line-width', { label: 'Width', value: 3, source: 'cell' }),
      row('line-color', { label: 'Color', value: "colormap(t, 'viridis')", source: 'cell' }),
      row('line-dash', { label: 'Dash', value: 'dashed', source: 'cell' }),
    ]),
    { text: 'width 3 · color ƒ · +1', off: false, open: true },
    'what is set, an expression as ƒ'
  );
  t.deepEqual(
    cardSummary([row('circle-fill-opacity', { value: 0, source: 'cell' })]),
    { text: 'off', off: true, open: false },
    'a part at zero opacity is off, and closed'
  );
  t.deepEqual(
    cardSummary([row('circle-fill-opacity', { inherited: 0 }), row('circle-fill-color', {})]),
    { text: 'off', off: true, open: false },
    'off by its default'
  );
  t.equal(cardSummary([row('grid-color', { source: 'plot' })]).text, '1 from the plot');
  t.equal(
    cardSummary([row('text-halo-width', { value: 0, source: 'cell' })]).text,
    'off',
    'a part of no width is off'
  );
  t.equal(
    cardSummary([
      row('scalar-field-contour-width', { inherited: 1 }),
      row('scalar-field-contour-halo-width', { inherited: 0 }),
    ]).off,
    false,
    'by its own width, not its halo’s'
  );
  t.equal(
    cardSummary([
      row('line-width', {
        notApplying: { message: 'not drawn', severity: 'warning', code: 'display' },
      }),
    ]).open,
    true,
    'a note opens it'
  );
  t.end();
});

test('ticket 2860: the Draggable row says why the points cannot be dragged', t => {
  const properties = propertiesOf('points');
  const row = (display: object, fixed?: string) => {
    const rows = cellStyleRows({
      display,
      plotDisplay: {},
      index: 0,
      diagnostics: [],
      support,
      description: { drawnAs: 'point', reason: '', properties, ...(fixed ? { fixed } : {}) },
    } as unknown as Parameters<typeof cellStyleRows>[0]);
    const own = rows.find(r => r.name === 'point-draggable');
    return { remark: own?.remark, card: cardSummary(rows.filter(r => r.group === own?.group)) };
  };
  const plain = row({}, 'the points read no editable value');
  t.equal(plain.remark, 'Not draggable: the points read no editable value.');
  t.deepEqual(plain.card, { text: 'not draggable', off: false, open: false });
  t.deepEqual(row({}).card.text, '', 'a handle: nothing set, nothing said');
  t.equal(row({ 'point-draggable': false }, 'x').remark, undefined, 'unticked says it');
  t.end();
});

test('ticket 2515: groups with the same rows share a card, a column each', t => {
  const rowsOf = (kind: string, type: string, what: string, display = {}) =>
    cellStyleRows({
      display,
      plotDisplay: undefined,
      description: described(what, type, kind),
      diagnostics: [],
      index: 0,
      support,
    });
  const field = rowsOf('complexField', 'complex-field', 'a complex field');
  const plans = cardPlans(field);
  const twins = plans.find(p => p.groups.length > 1);
  t.deepEqual(twins?.groups, ['Modulus contours', 'Argument contours'], 'the two families drawn');
  t.equal(twins?.title, 'Modulus · Argument contours', 'what they share is said once');
  t.deepEqual(twins?.heads, ['Modulus', 'Argument'], 'a column’s heading');
  t.deepEqual(
    twins?.rows.map(column => column.map(i => field[i].label)),
    Array(2).fill(['Color', 'Width', 'Opacity', 'Halo width', 'Halo color']),
    'the same rows in each'
  );
  t.deepEqual(
    plans.flatMap(p => p.rows.flat()).sort((a, b) => a - b),
    field.map((_, i) => i),
    'every row is in one card'
  );
  t.equal(plans[0].groups.length, 0, 'the rows with no group come first, in a card with none');
  const written = cardPlans(
    rowsOf('complexField', 'complex-field', 'a complex field', {
      'complex-field-re-contour-width': 2,
    })
  );
  t.deepEqual(
    written.filter(p => /contours$/.test(p.title)).map(p => p.title),
    ['Modulus · Argument contours', 'Real contours'],
    'a property of a family that is not drawn is a card of its own, after the twins'
  );
  const circle = cardPlans(rowsOf('circle', 'circle', 'a circle'));
  t.ok(
    circle.every(p => p.groups.length <= 1),
    'an outline and a fill have different rows: a card each'
  );
  t.end();
});

test('ticket 2515: a card’s switch writes the zero that turns its part off', t => {
  const groupOf = (kind: string, type: string, group: string, display = {}) =>
    cellStyleRows({
      display,
      plotDisplay: undefined,
      description: described('a drawing', type, kind),
      diagnostics: [],
      index: 0,
      support,
    }).filter(r => r.group === group);
  t.deepEqual(
    cardSwitch(groupOf('circle', 'circle', 'Fill')),
    { name: 'circle-fill-opacity', on: false, write: 0.5 },
    'off by default: on writes an opacity that shows'
  );
  t.deepEqual(
    cardSwitch(groupOf('circle', 'circle', 'Fill', { 'circle-fill-opacity': 0.3 })),
    { name: 'circle-fill-opacity', on: true, write: 0 },
    'on: off writes 0'
  );
  t.deepEqual(
    cardSwitch(
      groupOf('complexField', 'complex-field', 'Modulus contours', {
        'complex-field-mag-contour-opacity': 0,
      })
    ),
    { name: 'complex-field-mag-contour-opacity', on: false, write: undefined },
    'a written 0 over a default that shows: on clears it'
  );
  t.deepEqual(
    cardSwitch(groupOf('points', 'point', 'Halo')),
    { name: 'point-halo-width', on: false, write: 2 },
    'a part with no opacity is switched by its width'
  );
  t.equal(
    cardSwitch(groupOf('scalarField', 'scalar-field', 'Shading'))?.name,
    'scalar-field-shading-strength',
    'a shading by its strength'
  );
  t.equal(cardSwitch(groupOf('circle', 'circle', 'Drawing')), undefined, 'not the whole drawing');
  t.equal(
    cardSwitch(groupOf('complexField', 'complex-field', 'Fill')),
    undefined,
    'not the drawing’s own color'
  );
  t.equal(cardSwitch(groupOf('text', 'text', 'Placement')), undefined, 'nothing to turn off');
  t.end();
});

test('2677: a yes/no style is a checkbox, and ticking back to the inherited value clears it', t => {
  const condition = { type: 'condition' } as NonNullable<StyleRow['prop']>;
  t.ok(isCheckRow({ name: 'visible', control: 'text', prop: condition }), 'on, off or a formula');
  t.ok(isCheckRow({ name: 'grid-fade', control: 'boolean' }), 'a boolean');
  t.notOk(isCheckRow({ name: 'omit', control: 'text', prop: condition }), 'omit says where');
  t.equal(checkedValue({ inherited: true }, false), false, 'another value is written');
  t.equal(checkedValue({ inherited: true }, true), undefined, 'the inherited one is not');
  t.equal(checkedValue({ inherited: 'n > 3' }, true), true, 'over an inherited formula');
  t.equal(checkedValue({ inherited: undefined }, false), false, 'over cells that differ');
  t.end();
});

// Ticket 2868: the editor's `readout: "selected"` is what a cell's Readout row inherits.
test('2868: a checkbox that inherits a condition turns it off, and off is written', t => {
  t.ok(inheritsCondition({ value: undefined, inherited: 'selected' }), 'a condition from the plot');
  t.notOk(inheritsCondition({ value: true, inherited: 'selected' }), 'not once the cell sets it');
  t.notOk(inheritsCondition({ value: undefined, inherited: false }), 'not plain on or off');
  t.equal(checkedValue({ inherited: 'selected' }, false), false, 'off is written, not left out');
  t.equal(checkedValue({ inherited: 'selected' }, true), true, 'and so is on');
  t.end();
});
