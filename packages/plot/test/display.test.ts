/**
 * Declared, typed display properties (ticket 0038, ADR D26): the
 * declarations, the schema-level check, the per-drawing check and the
 * cascade, and color parsing. Reconciler-level behavior (diagnostics on
 * a live plot) is in diagnostics.test.ts.
 *
 * Run with: npx tsx test/display.test.ts | tap-spec
 */

import test from 'tape';
import {
  DISPLAY_PROPERTIES,
  CSS_COLOR_NAMES,
  D47_RENAMES,
  D47_TYPE_RENAMES,
  D58_RENAMES,
  KIND_TYPES,
  checkDisplay,
  displayExpressions,
  listsFor,
  parseColor,
  replacedColorKey,
  replacedColorValue,
  replacedColoring,
  resolveDisplay,
  resolvePlotDisplay,
} from '../src/declarative/display.js';
import { parsePlotSpec, parsePlotSpecParts } from '../src/declarative/spec.js';
import { ReadsCellError } from '../src/declarative/view-definition.js';
import * as pkg from '../src/internals.js';

test('display: the declarations are exported as data', t => {
  t.equal(pkg.DISPLAY_PROPERTIES, DISPLAY_PROPERTIES, 'from its entry point');
  const byKind = Object.fromEntries(
    DISPLAY_PROPERTIES.map(d => [d.kind, d.properties.map(p => [p.name, p.type, p.default])])
  );
  t.deepEqual(byKind, {
    explicit2D: [
      ['line-color', 'color', '#1f77b4'],
      ['line-width', 'number', 2],
      ['line-dash', 'dash', 'solid'],
      ['line-dash-scale', 'number', 1],
      ['line-opacity', 'number', 1],
      ['line-halo-width', 'number', 0],
      ['line-halo-color', 'color', '#ffffff'],
      // Ticket 2379.
      ['line-join', 'enum', 'round'],
      ['line-cap', 'enum', 'round'],
      ['line-miter-limit', 'number', 4],
      // Ticket 2267 (D58 P3).
      ['line-head', 'enum', 'none'],
      ['line-head-size', 'number', 10],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    implicit2D: [
      ['line-color', 'color', '#1f77b4'],
      ['line-width', 'number', 2],
      ['line-dash', 'dash', 'solid'],
      ['line-dash-scale', 'number', 1],
      ['line-opacity', 'number', 1],
      ['line-halo-width', 'number', 0],
      ['line-halo-color', 'color', '#ffffff'],
      // Ticket 2379.
      ['line-join', 'enum', 'round'],
      ['line-cap', 'enum', 'round'],
      ['line-miter-limit', 'number', 4],
      // Ticket 2267 (D58 P3).
      ['line-head', 'enum', 'none'],
      ['line-head-size', 'number', 10],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    complexField: [
      ['complex-field-shading-strength', 'number', 0.5],
      ['complex-field-shading-exponent', 'number', 2],
      ['complex-field-coordinates', 'enum', 'polar'],
      // D58 P8 (ticket 2274): the octaves, then four contour families.
      ['complex-field-octave-steps', 'number', 6],
      ['complex-field-octave-count', 'number', 5],
      ['complex-field-mag-contour-spacing', 'number', 2],
      ['complex-field-mag-contour-color', 'color', '#000000'],
      ['complex-field-mag-contour-width', 'number', 1],
      ['complex-field-mag-contour-opacity', 'number', 0.2],
      ['complex-field-mag-contour-halo-width', 'number', 0],
      ['complex-field-mag-contour-halo-color', 'color', '#ffffff'],
      ['complex-field-phase-contour-spacing', 'number', 2],
      ['complex-field-phase-contour-color', 'color', '#000000'],
      ['complex-field-phase-contour-width', 'number', 1],
      ['complex-field-phase-contour-opacity', 'number', 0.2],
      ['complex-field-phase-contour-halo-width', 'number', 0],
      ['complex-field-phase-contour-halo-color', 'color', '#ffffff'],
      ['complex-field-re-contour-spacing', 'number', 2],
      ['complex-field-re-contour-color', 'color', '#000000'],
      ['complex-field-re-contour-width', 'number', 1],
      ['complex-field-re-contour-opacity', 'number', 0.2],
      ['complex-field-re-contour-halo-width', 'number', 0],
      ['complex-field-re-contour-halo-color', 'color', '#ffffff'],
      ['complex-field-im-contour-spacing', 'number', 2],
      ['complex-field-im-contour-color', 'color', '#000000'],
      ['complex-field-im-contour-width', 'number', 1],
      ['complex-field-im-contour-opacity', 'number', 0.2],
      ['complex-field-im-contour-halo-width', 'number', 0],
      ['complex-field-im-contour-halo-color', 'color', '#ffffff'],
      // Ticket 2062 (D40 C12): the default is an expression math plans.
      ['complex-field-color', 'color', 'colormap(fract(arg(@value) / (2 * pi)), @cyclic)'],
      // Ticket 0400.
      ['complex-field-opacity', 'number', 1],
      // D58 P8 (ticket 2275).
      ['complex-field-zero-fade-strength', 'number', 0.5],
      ['complex-field-pole-fade-strength', 'number', 0.5],
      ['complex-field-fade-extent', 'number', 0.1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 2070 (D40 C8): `colormap`, `min` and `max` are a color.
    scalarField: [
      ['scalar-field-color', 'color', 'colormap(normalize(@value))'],
      // D58 P9 (ticket 2273).
      ['scalar-field-shading-strength', 'number', 0],
      ['scalar-field-shading-exponent', 'number', 4],
      // D58 P9 (ticket 2272): where the contours fall.
      ['scalar-field-adaptive', 'boolean', true],
      ['scalar-field-contour-step', 'number', 1],
      ['scalar-field-contour-offset', 'number', 0],
      ['scalar-field-contour-levels', 'number', []],
      ['scalar-field-contour-spacing', 'number', 2],
      ['scalar-field-octave-steps', 'number', 10],
      ['scalar-field-octave-count', 'number', 4],
      // D58 P9 (ticket 2271): the contours' paint.
      ['scalar-field-contour-color', 'color', '#000000'],
      ['scalar-field-contour-width', 'number', 1],
      ['scalar-field-contour-opacity', 'number', 0.5],
      ['scalar-field-contour-halo-width', 'number', 0],
      ['scalar-field-contour-halo-color', 'color', '#ffffff'],
      ['scalar-field-legend', 'boolean', true],
      ['scalar-field-opacity', 'number', 1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    shader: [
      ['shader-opacity', 'number', 1],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 0076.
    parametric2D: [
      ['line-color', 'color', '#1f77b4'],
      ['line-width', 'number', 2],
      ['line-dash', 'dash', 'solid'],
      ['line-dash-scale', 'number', 1],
      ['line-opacity', 'number', 1],
      ['line-halo-width', 'number', 0],
      ['line-halo-color', 'color', '#ffffff'],
      // Ticket 2379.
      ['line-join', 'enum', 'round'],
      ['line-cap', 'enum', 'round'],
      ['line-miter-limit', 'number', 4],
      // Ticket 2267 (D58 P3).
      ['line-head', 'enum', 'none'],
      ['line-head-size', 'number', 10],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 0077.
    polyline: [
      ['line-color', 'color', '#1f77b4'],
      ['line-width', 'number', 2],
      ['line-dash', 'dash', 'solid'],
      ['line-dash-scale', 'number', 1],
      ['line-opacity', 'number', 1],
      ['line-halo-width', 'number', 0],
      ['line-halo-color', 'color', '#ffffff'],
      // Ticket 2379.
      ['line-join', 'enum', 'round'],
      ['line-cap', 'enum', 'round'],
      ['line-miter-limit', 'number', 4],
      // Ticket 2267 (D58 P3).
      ['line-head', 'enum', 'none'],
      ['line-head-size', 'number', 10],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 2267 (D58 P4): a segment is a line.
    segment: [
      ['line-color', 'color', '#1f77b4'],
      ['line-width', 'number', 2],
      ['line-dash', 'dash', 'solid'],
      ['line-dash-scale', 'number', 1],
      ['line-opacity', 'number', 1],
      ['line-halo-width', 'number', 0],
      ['line-halo-color', 'color', '#ffffff'],
      // Ticket 2379.
      ['line-join', 'enum', 'round'],
      ['line-cap', 'enum', 'round'],
      ['line-miter-limit', 'number', 4],
      ['line-head', 'enum', 'none'],
      ['line-head-size', 'number', 10],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Tickets 0296, 0077; markers, ticket 0529.
    points: [
      ['point-color', 'color', '#1f77b4'],
      ['point-size', 'number', 6],
      ['point-shape', 'enum', 'circle'],
      ['point-line-color', 'color', '#1f77b4'],
      ['point-line-width', 'number', 0],
      ['point-opacity', 'number', 1],
      ['point-halo-width', 'number', 0],
      ['point-halo-color', 'color', '#ffffff'],
      // Ticket 0494.
      ['point-draggable', 'condition', true],
      ['point-drags', 'names', undefined],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Tickets 0467, 0468.
    circle: [
      ['circle-line-color', 'color', '#1f77b4'],
      ['circle-line-width', 'number', 2],
      ['circle-line-opacity', 'number', 1],
      ['circle-line-dash', 'dash', 'solid'],
      // Ticket 0710.
      ['circle-line-dash-scale', 'number', 1],
      ['circle-line-halo-width', 'number', 0],
      ['circle-line-halo-color', 'color', '#ffffff'],
      ['circle-fill-color', 'color', '#1f77b4'],
      ['circle-fill-opacity', 'number', 0],
      ['circle-opacity', 'number', 1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    polygon: [
      ['polygon-line-color', 'color', '#454545'],
      ['polygon-line-width', 'number', 2],
      ['polygon-line-opacity', 'number', 1],
      ['polygon-line-dash', 'dash', 'solid'],
      // Ticket 0710.
      ['polygon-line-dash-scale', 'number', 1],
      ['polygon-line-halo-width', 'number', 0],
      ['polygon-line-halo-color', 'color', '#ffffff'],
      ['polygon-fill-color', 'color', '#1f77b4'],
      ['polygon-fill-opacity', 'number', 1],
      ['polygon-opacity', 'number', 1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // D54 §1, D58 P7, ticket 1356.
    region: [
      ['region-line-color', 'color', '#1f77b4'],
      ['region-line-width', 'number', 2],
      ['region-line-opacity', 'number', 1],
      ['region-line-dash', 'dash', 'solid'],
      ['region-line-dash-scale', 'number', 1],
      ['region-line-halo-width', 'number', 0],
      ['region-line-halo-color', 'color', '#ffffff'],
      ['region-fill-color', 'color', '#1f77b4'],
      ['region-fill-opacity', 'number', 0.25],
      ['region-opacity', 'number', 1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 1005: the same properties; the fill's vary over the plane.
    conditionRegion: [
      ['region-line-color', 'color', '#1f77b4'],
      ['region-line-width', 'number', 2],
      ['region-line-opacity', 'number', 1],
      ['region-line-dash', 'dash', 'solid'],
      ['region-line-dash-scale', 'number', 1],
      ['region-line-halo-width', 'number', 0],
      ['region-line-halo-color', 'color', '#ffffff'],
      ['region-fill-color', 'color', '#1f77b4'],
      ['region-fill-opacity', 'number', 0.25],
      ['region-opacity', 'number', 1],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],

    // D34 §3, ticket 0466.
    text: [
      ['text-color', 'color', '#454545'],
      ['text-size', 'number', 13],
      ['text-anchor', 'enum', 'center'],
      ['text-offset', 'offset', [0, 0]],
      ['text-opacity', 'number', 1],
      ['text-digits', 'number', 4],
      ['text-halo-width', 'number', 2],
      ['text-halo-color', 'color', '#ffffff'],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
    // Ticket 0472: TeX takes text's properties.
    tex: [
      ['text-color', 'color', '#454545'],
      ['text-size', 'number', 13],
      ['text-anchor', 'enum', 'center'],
      ['text-offset', 'offset', [0, 0]],
      ['text-opacity', 'number', 1],
      ['text-digits', 'number', 4],
      ['text-halo-width', 'number', 2],
      ['text-halo-color', 'color', '#ffffff'],
      ['omit', 'condition', false],
      ['visible', 'condition', true],
      ['readout', 'condition', false],
    ],
  });
  for (const d of DISPLAY_PROPERTIES) {
    for (const p of d.properties) {
      t.ok(p.description.length > 0, `${d.kind}.${p.name} has a description`);
      // Ticket 1317: a property with no default is unset.
      if (p.default === undefined) continue;
      t.deepEqual(
        checkDisplay({ [p.name]: p.default }, 'cell').problems,
        [],
        `${d.kind}.${p.name}: its default is a valid value`
      );
    }
  }
  t.end();
});

test('display: an unknown property is an error naming it, with a suggestion', t => {
  const { display, problems } = checkDisplay({ 'line-wdith': 3, 'line-color': 'red' }, 'cell');
  t.deepEqual(display, { 'line-color': 'red' }, 'the good property is kept');
  t.equal(problems.length, 1);
  t.equal(problems[0].key, 'line-wdith');
  t.match(problems[0].message, /unknown display property `line-wdith`/);
  t.match(problems[0].message, /did you mean `line-width`\?/);
  const far = checkDisplay({ banana: 1 }, 'cell').problems[0];
  t.notOk(/did you mean/.test(far.message), 'no suggestion when nothing is close');
  t.end();
});

test('display: a renamed property names its new name (ticket 0541)', t => {
  for (const level of ['cell', 'plot'] as const) {
    const { display, problems } = checkDisplay(
      { contrast: 0.5, 'complex-field-shading-strength': 1 },
      level
    );
    t.deepEqual(
      display,
      { 'complex-field-shading-strength': 1 },
      `${level}: the old name is left out, the rest kept`
    );
    t.equal(problems.length, 1);
    t.equal(problems[0].key, 'contrast');
    // Ticket 2273: `complex-field-shading-contrast` is removed since.
    t.match(
      problems[0].message,
      /^`contrast` became `complex-field-shading-contrast`, which is removed: the shading is `complex-field-shading-strength`/
    );
  }
  t.deepEqual(
    checkDisplay({ toString: 1 }, 'cell').problems.map(p => p.message.startsWith('unknown')),
    [true],
    'an inherited object key is not a rename'
  );
  t.end();
});

/** Ticket 2069 (D40 C8): the color expression `replacedColorValue` writes for each display. */
const REPLACED_COLOR_VALUE: [Record<string, unknown>, string, string][] = [
  // The ticket's six rows.
  [{ colorValue: 'y' }, "colormap(normalize(y), 'viridis')", ''],
  [
    { colorValue: 'a * cos(x)', colormap: 'coolwarm' },
    "colormap(centered(a * cos(x)), 'coolwarm')",
    ' and remove `colormap`',
  ],
  [
    { colorValue: 'k', colormap: 'magma', min: -1, max: 5 },
    "colormap(normalize(k, -1, 5), 'magma')",
    ' and remove `colormap`, `min`, `max`',
  ],
  [
    { colorValue: 'x', max: 'b' },
    "colormap(normalize(x, @min(x), b), 'viridis')",
    ' and remove `max`',
  ],
  [
    { colorValue: 'sqrt(k - 10)', colormap: 'plasma', color: '#999999' },
    "fallback(colormap(normalize(sqrt(k - 10)), 'plasma'), color('#999999'))",
    ' and remove `colormap`',
  ],
  [{ colorValue: 2, min: 'auto' }, "colormap(normalize(2), 'viridis')", ' and remove `min`'],
  // One per line of the rule.
  [
    { colorValue: 't', colormap: 'sinebow' },
    "colormap(normalize(t), 'sinebow')",
    ' and remove `colormap`',
  ],
  [
    { colorValue: 'y', colormap: 'rdbu' },
    "colormap(centered(y), 'rdbu')",
    ' and remove `colormap`',
  ],
  [
    { colorValue: 'y', min: 0 },
    "colormap(normalize(y, 0, @max(y)), 'viridis')",
    ' and remove `min`',
  ],
  [
    { colorValue: 'y', colormap: 'spectral', min: -2, max: 2 },
    "colormap(normalize(y, -2, 2), 'spectral')",
    ' and remove `colormap`, `min`, `max`',
  ],
  [
    { colorValue: 'y', colormap: 'nope' },
    "colormap(normalize(y), 'viridis')",
    ' and remove `colormap`',
  ],
  [
    { colorValue: 'y', color: 'tomato' },
    "fallback(colormap(normalize(y), 'viridis'), color('tomato'))",
    '',
  ],
];

test('display: an old colorValue reports the color expression that replaces it (ticket 2069)', t => {
  for (const [display, color, remove] of REPLACED_COLOR_VALUE) {
    t.equal(
      replacedColorValue(display),
      `\`colorValue\` is now a color expression: write \`"line-color": "${color}"\` ` +
        `(\`"point-color"\` on points)${remove}`,
      JSON.stringify(display)
    );
  }
  t.equal(
    replacedColorValue({ colorValue: 'y', 'point-color': 'tomato' }),
    '`colorValue` is now a color expression: write `"point-color": "fallback(colormap(normalize(y), \'viridis\'), color(\'tomato\'))"`',
    'a written key names the drawing (D47)'
  );
  t.equal(
    replacedColorValue({ colorValue: 'none' }),
    '`colorValue` was removed; delete it',
    '"none"'
  );
  t.equal(
    replacedColorValue({
      colorValue: 'x',
      'line-color': "colormap(normalize(y), 'magma')",
      min: 0,
    }),
    '`colorValue` was removed and `line-color` already colors this drawing; delete `colorValue` and remove `min`',
    'a color expression already wins'
  );
  t.equal(
    replacedColorValue({ colorValue: 'x', 'point-color': "colormap(normalize(y), 'magma')" }),
    '`colorValue` was removed and `point-color` already colors this drawing; delete `colorValue`',
    'and with nothing else to remove'
  );
  for (const level of ['cell', 'plot'] as const) {
    const { display, problems } = checkDisplay({ colorValue: 'y', 'line-width': 3 }, level);
    t.deepEqual(display, { 'line-width': 3 }, `${level}: the old name is left out, the rest kept`);
    t.deepEqual(
      problems,
      [
        {
          key: 'colorValue',
          message:
            '`colorValue` is now a color expression: write `"line-color": "colormap(normalize(y), \'viridis\')"` (`"point-color"` on points)',
        },
      ],
      `${level}: the message, at the property`
    );
  }
  t.end();
});

/** Ticket 2070 (D40 C8): the color a heatmap's old `colormap`, `min` and `max` message spells out. */
const REPLACED_COLOR_KEYS: [Record<string, unknown>, string][] = [
  // The ticket's five rows.
  [{ colormap: 'inferno', min: 0, max: 1.4 }, "colormap(normalize(@value, 0, 1.4), 'inferno')"],
  [{ colormap: 'coolwarm' }, "colormap(centered(@value), 'coolwarm')"],
  [{ min: -1 }, "colormap(normalize(@value, -1, @max(@value)), 'viridis')"],
  [{ max: 'b' }, "colormap(normalize(@value, @min(@value), b), 'viridis')"],
  [{ colormap: 'magma', min: 'auto' }, "colormap(normalize(@value), 'magma')"],
  // And the cyclic and other diverging maps.
  [{ colormap: 'sinebow' }, "colormap(normalize(@value), 'sinebow')"],
  [{ colormap: 'rdbu', max: 2 }, "colormap(normalize(@value, @min(@value), 2), 'rdbu')"],
];

test("display: a heatmap's colormap, min and max report the color that replaces them (ticket 2070)", t => {
  for (const [display, color] of REPLACED_COLOR_KEYS) {
    const written = ['colormap', 'min', 'max'].filter(k => display[k] !== undefined);
    const [first, ...rest] = written;
    const remove = written.map(k => `\`${k}\``).join(', ');
    t.equal(
      replacedColorKey(first, display),
      `\`${first}\` is now part of the color: on a scalar field write \`"scalar-field-color": "${color}"\` and remove ${remove}`,
      JSON.stringify(display)
    );
    for (const key of rest) {
      t.equal(
        replacedColorKey(key, display),
        `\`${key}\` was removed with \`${first}\`; see the message there`,
        `${JSON.stringify(display)}: ${key} points to ${first}`
      );
    }
  }
  t.equal(
    replacedColorKey('min', { colorValue: 'y', colormap: 'magma', min: 0 }),
    '`min` was removed with `colorValue`; see the message there',
    'beside colorValue, which names all three'
  );
  t.equal(
    replacedColorKey('colormap', {
      colormap: 'magma',
      'scalar-field-color': "colormap(@value / 2, 'viridis')",
    }),
    '`colormap` was removed and `scalar-field-color` already colors this drawing; delete it',
    'beside a written color'
  );
  t.equal(
    replacedColorKey('max', { max: 1, color: 'tomato' }),
    '`max` was removed and `color` already colors this drawing; delete it',
    'a CSS color too'
  );
  for (const level of ['cell', 'plot'] as const) {
    const { display, problems } = checkDisplay(
      { colormap: 'magma', max: 2, 'scalar-field-contour-step': 4 },
      level
    );
    t.deepEqual(
      display,
      { 'scalar-field-contour-step': 4 },
      `${level}: the old names are left out, the rest kept`
    );
    t.deepEqual(
      problems,
      [
        {
          key: 'colormap',
          message:
            '`colormap` is now part of the color: on a scalar field write `"scalar-field-color": "colormap(normalize(@value, @min(@value), 2), \'magma\')"` and remove `colormap`, `max`',
        },
        { key: 'max', message: '`max` was removed with `colormap`; see the message there' },
      ],
      `${level}: a schema problem at each property`
    );
  }
  const curve = checkDisplay({ colorValue: 'y', colormap: 'magma' }, 'cell').problems;
  t.deepEqual(
    curve.map(p => p.key),
    ['colorValue', 'colormap'],
    'beside colorValue: both reported'
  );
  t.end();
});

/** Ticket 2071 (D40 C8, C12): what an old `coloring` reports, a row a line of the ticket's table. */
const PART_TAIL =
  ', `"complex-field-shading-strength": 0`, `"complex-field-zero-fade-strength": 0` and `"complex-field-pole-fade-strength": 0`';
const REPLACED_COLORING: [Record<string, unknown>, string][] = [
  [
    { coloring: 'phase' },
    "`coloring` is removed: the phase coloring is a complex field's default fill, so delete `coloring`",
  ],
  [
    { coloring: 'none' },
    '`coloring` is removed: for the contour lines alone write `"complex-field-color": "none"`',
  ],
  [
    { coloring: 're' },
    '`coloring` is removed: to fill by the real part write `"complex-field-color": "colormap(normalize(re(@value)), \'viridis\')"`' +
      PART_TAIL,
  ],
  [
    { coloring: 'im' },
    '`coloring` is removed: to fill by the imaginary part write `"complex-field-color": "colormap(normalize(im(@value)), \'viridis\')"`' +
      PART_TAIL,
  ],
  [
    { coloring: 'rainbow' },
    '`coloring` is removed: the fill is `complex-field-color`, a color, a color expression or `"none"`',
  ],
  [
    { coloring: 'phase', 'complex-field-color': 'teal' },
    '`coloring` is removed and `complex-field-color` already says what fills the plane: delete `coloring`',
  ],
  [
    { coloring: 're', 'complex-field-color': "colormap(normalize(abs(@value)), 'magma')" },
    '`coloring` is removed and `complex-field-color` already says what fills the plane: delete `coloring`',
  ],
  [
    { coloring: 'none', 'complex-field-color': 'none' },
    '`coloring` is removed and `complex-field-color` already says what fills the plane: delete `coloring`',
  ],
  // C8's rewrite from the display's own values: a part with the old map and ends.
  [
    { coloring: 'im', colormap: 'coolwarm' },
    '`coloring` is removed: to fill by the imaginary part write `"complex-field-color": "colormap(centered(im(@value)), \'coolwarm\')"`' +
      PART_TAIL +
      ' and remove `colormap`',
  ],
  [
    { coloring: 're', colormap: 'magma', min: -2, max: 2 },
    '`coloring` is removed: to fill by the real part write `"complex-field-color": "colormap(normalize(re(@value), -2, 2), \'magma\')"`' +
      PART_TAIL +
      ' and remove `colormap`, `min`, `max`',
  ],
];

test('display: an old coloring reports what fills the plane instead (ticket 2071)', t => {
  for (const [display, message] of REPLACED_COLORING) {
    t.equal(replacedColoring(display), message, JSON.stringify(display));
    for (const level of ['cell', 'plot'] as const) {
      const { problems } = checkDisplay(display, level);
      t.deepEqual(
        problems.find(p => p.key === 'coloring'),
        { key: 'coloring', message },
        `${level}, ${JSON.stringify(display)}: a schema problem at the property`
      );
    }
  }
  t.equal(
    replacedColorKey('colormap', { coloring: 're', colormap: 'magma' }),
    '`colormap` was removed with `coloring`; see the message there',
    "beside a part, the old map points to coloring's message, which names it"
  );
  const curve = resolveDisplay('explicit2D', undefined, { 'line-width': 2 });
  t.deepEqual(curve.problems, [], 'a curve has no coloring to be not-applicable');
  t.deepEqual(
    checkDisplay({ coloring: 'phase', 'line-width': 2 }, 'cell').display,
    { 'line-width': 2 },
    'the old name is left out, the rest kept'
  );
  t.end();
});

test('display: gridReColor and gridImColor are removed (ticket 2101), and name the family (ticket 2274)', t => {
  t.deepEqual(
    checkDisplay(
      {
        gridReColor: '#777777',
        gridImColor: 'auto',
        'complex-field-coordinates': 'cartesian',
      },
      'cell'
    ),
    {
      display: { 'complex-field-coordinates': 'cartesian' },
      problems: [
        {
          key: 'gridReColor',
          message:
            '`gridReColor` is removed: the first family of lines is colored by `complex-field-re-contour-color`; write `"complex-field-re-contour-color": "#777777"`',
        },
        {
          key: 'gridImColor',
          message:
            '`gridImColor` is removed: the second family of lines is colored by `complex-field-im-contour-color`; write `"complex-field-im-contour-color": "auto"`',
        },
      ],
    },
    'a schema problem that spells out the new text; the rest is kept'
  );
  t.end();
});

test('display: a contour family takes a color, a width, an opacity, a spacing (ticket 2274)', t => {
  const cf = (d: Record<string, unknown>) =>
    checkDisplay(
      Object.fromEntries(Object.entries(d).map(([k, v]) => [`complex-field-${k}`, v])),
      'cell'
    ).problems;
  for (const f of ['mag', 'phase', 're', 'im']) {
    t.deepEqual(cf({ [`${f}-contour-color`]: '#336699' }), [], `${f}: a color`);
    t.equal(cf({ [`${f}-contour-color`]: 'nope' }).length, 1, `${f}: not a color`);
    t.equal(cf({ [`${f}-contour-color`]: 'auto' }).length, 1, `${f}: no "auto" (D58 P2.1)`);
    t.deepEqual(cf({ [`${f}-contour-width`]: 2, [`${f}-contour-opacity`]: 0 }), []);
    t.equal(cf({ [`${f}-contour-width`]: -1 }).length, 1, `${f}: a width is at least 0`);
    t.equal(cf({ [`${f}-contour-opacity`]: 2 }).length, 1, `${f}: an opacity is at most 1`);
    t.equal(cf({ [`${f}-contour-spacing`]: 0 }).length, 1, `${f}: a spacing is at least 1`);
  }
  t.deepEqual(cf({ 'octave-steps': 10, 'octave-count': 8 }), []);
  t.equal(cf({ 'octave-steps': 1.5 }).length, 1, 'steps are at least 2');
  t.equal(cf({ 'octave-count': 9 }).length, 1, 'at most 8 octaves');
  t.end();
});

test('display: a wrong-typed value is an error', t => {
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ 'line-width': '' }, /`line-width`: expected a number or an expression, got ""/],
    [{ 'line-width': true }, /`line-width`: expected a number or an expression, got true/],
    [{ 'line-width': -1 }, /at least 0/],
    [{ 'complex-field-shading-strength': -1 }, /at least 0/],
    [{ 'line-color': 3 }, /`line-color`: expected a CSS color as a string, got 3/],
    [{ 'line-color': '#zz' }, /`line-color`: `#zz`/],
    [{ 'line-color': '#12345' }, /`#12345` has 5 hex digits/],
    [
      { 'line-color': 'tomatoe' },
      /^`line-color`: `tomatoe` is not a CSS color name; did you mean `tomato`\?$/,
    ],
    [{ type: ['line'] }, /expected a string/],
  ];
  for (const [input, message] of cases) {
    const { problems } = checkDisplay(input, 'cell');
    t.equal(problems.length, 1, JSON.stringify(input));
    t.match(problems[0]?.message ?? '', message, JSON.stringify(input));
  }
  t.end();
});

test("display: a color property's single word is an expression when it is a defined name (ticket 2053)", t => {
  const isDefined = (name: string) => name === 'warm';
  t.deepEqual(
    checkDisplay({ 'line-color': 'warm' }, 'cell', isDefined).problems,
    [],
    'a defined name'
  );
  t.match(
    checkDisplay({ 'line-color': 'tomatoe' }, 'cell', isDefined).problems[0]?.message ?? '',
    /did you mean `tomato`\?$/,
    'a word defined nowhere is a misspelled color'
  );
  t.equal(
    checkDisplay({ 'line-color': 'warm' }, 'cell').problems.length,
    1,
    'without names, a CSS error'
  );
  t.deepEqual(
    parsePlotSpec({
      cells: [
        { value: "warm := color('#f80')" },
        { value: 'z^2', display: { 'complex-field-color': 'warm' } },
      ],
    }).cells?.[1],
    { value: 'z^2', display: { 'complex-field-color': 'warm' } },
    "parsePlotSpec knows the definition's own names"
  );
  const members = {
    value: "{ circle((0, 0), 1) : c in ['tomato', 'teal'] }",
    display: { 'circle-fill-color': 'c' },
  };
  t.deepEqual(
    parsePlotSpec({ cells: [members] }).cells?.[0],
    members,
    "and a set's members (ticket 2539)"
  );
  t.end();
});

test('display: a number property on a cell takes an expression string (ticket 0063)', t => {
  t.deepEqual(checkDisplay({ 'line-width': '2 * m', 'scalar-field-contour-step': 'n' }, 'cell'), {
    display: { 'line-width': '2 * m', 'scalar-field-contour-step': 'n' },
    problems: [],
  });
  t.deepEqual(
    checkDisplay(
      { 'complex-field-zero-fade-strength': '1 - m', 'complex-field-pole-fade-strength': 0 },
      'cell'
    ).problems,
    [],
    'a fade strength is an expression or a number (ticket 2275)'
  );
  t.match(
    checkDisplay({ 'line-color': 'two' }, 'cell').problems[0]?.message ?? '',
    /`two` is not a color/,
    'a color is never an expression'
  );
  t.match(
    checkDisplay({ 'complex-field-coordinates': 'm' }, 'cell').problems[0]?.message ?? '',
    /expected one of/,
    'nor is an enum'
  );
  t.deepEqual(
    displayExpressions({
      'line-width': '2 * m',
      'line-color': 'red',
      'complex-field-pole-fade-strength': 0,
      type: 'line',
      'scalar-field-levels': 4,
    }),
    {
      'line-width': '2 * m',
    }
  );
  t.deepEqual(
    checkDisplay({ 'line-width': '2 * m', 'line-color': 'red' }, 'plot'),
    { display: { 'line-width': '2 * m', 'line-color': 'red' }, problems: [] },
    'the plot level takes one too; it is folded at set() (ticket 0431)'
  );
  t.match(
    checkDisplay({ 'line-color': 'm' }, 'plot').problems[0]?.message ?? '',
    /`m` is not a color/,
    'and a color there is still never an expression'
  );
  t.end();
});

const noColor = (): never => {
  throw new Error('no color expression here');
};

test('display: resolvePlotDisplay folds the plot level; one that reads a name is inherited (tickets 0431, 2277)', t => {
  const evaluate = (source: string): number => {
    if (source === 'm') throw new ReadsCellError('`m` is read on each cell');
    if (source === '1 +') throw new Error('not a valid expression');
    return Number(
      source
        .replace(/\s/g, '')
        .split('+')
        .reduce((a, b) => String(+a + +b))
    );
  };
  t.deepEqual(
    resolvePlotDisplay(
      { 'line-width': '1 + 2', 'line-color': 'red', 'complex-field-pole-fade-strength': 0 },
      evaluate,
      noColor
    ),
    {
      display: { 'line-width': 3, 'line-color': 'red', 'complex-field-pole-fade-strength': 0 },
      problems: [],
      inherited: {},
    },
    'an expression folds; a color and a number are kept as they are'
  );
  t.deepEqual(
    resolvePlotDisplay({ 'line-width': 'm', 'point-opacity': 0.5 }, evaluate, noColor),
    {
      display: { 'point-opacity': 0.5 },
      problems: [],
      inherited: { 'line-width': 'm' },
    },
    'one that reads a name is inherited as written, not a problem (D58 P11)'
  );
  t.deepEqual(
    resolvePlotDisplay({ 'line-width': '1 +' }, evaluate, noColor),
    {
      display: {},
      problems: [{ key: 'line-width', message: 'not a valid expression' }],
      inherited: {},
    },
    'one that fails otherwise is a problem and left out'
  );
  t.match(
    resolvePlotDisplay({ 'line-width': '-1 + -1' }, evaluate, noColor).problems[0]?.message ?? '',
    /at least 0, got -2, from `-1 \+ -1`/,
    'a folded value is checked like a written number'
  );
  t.deepEqual(resolvePlotDisplay(undefined, evaluate, noColor), {
    display: undefined,
    problems: [],
    inherited: {},
  });
  t.end();
});

test('display: resolvePlotDisplay folds a plot-level color expression (ticket 2068)', t => {
  const evaluateColor = (
    source: string,
    key: string
  ): readonly [number, number, number, number] | null => {
    if (source === 'one') return [1, 0, 0.5, 1];
    if (source === 'undefined') return null;
    if (source === 'reads') throw new ReadsCellError('read on each cell');
    throw new Error(`${key}: ${source} refused`);
  };
  const number = (): number => 2;
  t.deepEqual(
    resolvePlotDisplay(
      { 'line-color': 'one', 'text-halo-color': 'tomato', 'line-width': '1' },
      number,
      evaluateColor
    ),
    {
      display: {
        'line-color': 'color(srgb 1 0 0.5 / 1)',
        'text-halo-color': 'tomato',
        'line-width': 2,
      },
      problems: [],
      inherited: {},
    },
    'folds to the CSS text the layers read; a CSS color is kept as written'
  );
  t.deepEqual(
    resolvePlotDisplay({ 'text-halo-color': 'undefined' }, number, evaluateColor),
    {
      display: {},
      problems: [
        {
          key: 'text-halo-color',
          message:
            '`text-halo-color`: `undefined` is not a color: one of its numbers is not finite',
        },
      ],
      inherited: {},
    },
    'an undefined color is a problem and left out'
  );
  t.deepEqual(
    resolvePlotDisplay({ 'complex-field-mag-contour-color': 'other' }, number, evaluateColor),
    {
      display: {},
      problems: [
        {
          key: 'complex-field-mag-contour-color',
          message: 'complex-field-mag-contour-color: other refused',
        },
      ],
      inherited: {},
    },
    'a refusal is a problem with no code, and left out'
  );
  t.deepEqual(
    resolvePlotDisplay({ 'line-color': 'reads' }, number, evaluateColor),
    { display: {}, problems: [], inherited: { 'line-color': 'reads' } },
    'one that reads a name is inherited (D58 P11)'
  );
  t.end();
});

test('display: plot-level `type` is reported; a cell-level one is left to the reconciler', t => {
  t.match(checkDisplay({ type: 'line' }, 'plot').problems[0]?.message ?? '', /set it on the cell/);
  t.deepEqual(checkDisplay({ type: 7 }, 'cell'), { display: { type: 7 }, problems: [] });
  t.end();
});

test('display: colors accept every CSS Color 4 notation (ticket 1980)', t => {
  t.deepEqual(parseColor('#f00'), [1, 0, 0, 1], '#rgb');
  t.deepEqual(parseColor('#f008'), [1, 0, 0, 0x88 / 255], '#rgba');
  t.deepEqual(parseColor('#00ff00'), [0, 1, 0, 1], '#rrggbb');
  t.deepEqual(parseColor('#0000ff80'), [0, 0, 1, 0x80 / 255], '#rrggbbaa');
  t.deepEqual(parseColor('#1F77B4'), parseColor('#1f77b4'), 'case-insensitive hex');
  t.deepEqual(parseColor('SteelBlue'), [0x46 / 255, 0x82 / 255, 0xb4 / 255, 1], 'a CSS name');
  t.deepEqual(parseColor('transparent'), [0, 0, 0, 0], 'transparent');
  t.equal(CSS_COLOR_NAMES.length, 149, 'all 148 CSS named colors, plus transparent');
  t.deepEqual(parseColor('rgb(0,0,0)'), [0, 0, 0, 1], 'rgb()');
  t.deepEqual(parseColor('hsl(120 100% 50% / 50%)'), [0, 1, 0, 0.5], 'hsl() with alpha');
  t.ok(parseColor('oklch(0.7 0.15 250)'), 'oklch()');
  t.deepEqual(
    parseColor('color(display-p3 1 0 0)'),
    [1, 0, 0, 1],
    'outside sRGB is clamped for upload'
  );
  for (const bad of [
    '',
    '#',
    'f00',
    '#ff',
    '#12345',
    '#gggggg',
    'blurple',
    'rgb(0,0)',
    'color-mix(in oklab, red, blue)',
  ]) {
    t.equal(parseColor(bad), null, `rejects ${JSON.stringify(bad)}`);
  }
  t.end();
});

test('display: the cascade is cell over plot over the declared default', t => {
  const plot = {
    'line-width': 3,
    'line-color': '#ff0000',
    'complex-field-color': '#ff0000',
    'complex-field-shading-strength': 0.5,
  };
  const { display, problems } = resolveDisplay('explicit2D', plot, { 'line-color': 'blue' });
  t.deepEqual(problems, [], 'plot-level shading is a default for fields, not a curve problem');
  t.deepEqual(
    display,
    {
      'line-color': 'blue',
      'line-width': 3,
      'line-dash': 'solid',
      'line-dash-scale': 1,
      'line-opacity': 1,
      'line-halo-width': 0,
      'line-halo-color': '#ffffff',
      'line-join': 'round',
      'line-cap': 'round',
      'line-miter-limit': 4,
      'line-head': 'none',
      'line-head-size': 10,
    },
    'cell color, plot width'
  );
  t.deepEqual(
    resolveDisplay('explicit2D', undefined, undefined).display,
    {
      'line-color': '#1f77b4',
      'line-width': 2,
      'line-dash': 'solid',
      'line-dash-scale': 1,
      'line-opacity': 1,
      'line-halo-width': 0,
      'line-halo-color': '#ffffff',
      'line-join': 'round',
      'line-cap': 'round',
      'line-miter-limit': 4,
      'line-head': 'none',
      'line-head-size': 10,
    },
    'declared defaults with nothing set'
  );
  t.deepEqual(
    resolveDisplay('complexField', plot, { 'complex-field-shading-exponent': 0.5 }).display,
    {
      'complex-field-shading-strength': 0.5,
      'complex-field-shading-exponent': 0.5,
      'complex-field-coordinates': 'polar',
      'complex-field-octave-steps': 6,
      'complex-field-octave-count': 5,
      // D58 P8 (ticket 2274): four contour families.
      ...Object.fromEntries(
        ['mag', 'phase', 're', 'im'].flatMap(f => [
          [`complex-field-${f}-contour-spacing`, 2],
          [`complex-field-${f}-contour-color`, '#000000'],
          [`complex-field-${f}-contour-width`, 1],
          [`complex-field-${f}-contour-opacity`, 0.2],
          [`complex-field-${f}-contour-halo-width`, 0],
          [`complex-field-${f}-contour-halo-color`, '#ffffff'],
        ])
      ),
      // Ticket 1317: the plot's color reaches a complex field's fill (the cascade).
      'complex-field-color': '#ff0000',
      'complex-field-opacity': 1,
      'complex-field-zero-fade-strength': 0.5,
      'complex-field-pole-fade-strength': 0.5,
      'complex-field-fade-extent': 0.1,
    },
    'a field takes plot shading, its own exponent, the default contours'
  );
  t.deepEqual(
    resolveDisplay('complexField', undefined, { type: 'complex-field' }).display.type,
    'complex-field',
    'type passes through'
  );
  t.end();
});

test('display: a cell property must suit the cell’s drawing', t => {
  const { display, problems } = resolveDisplay(
    'explicit2D',
    { 'line-width': 4 },
    { 'complex-field-shading-strength': 0.5 }
  );
  t.equal(problems.length, 1);
  t.equal(problems[0].key, 'complex-field-shading-strength');
  // Ticket 0417: another drawing declares it, so it is kept, not wrong.
  t.equal(problems[0].code, 'display-not-applicable');
  t.match(
    problems[0].message,
    /`complex-field-shading-strength` does not apply to an explicit curve/
  );
  t.match(problems[0].message, /only to a complex field/);
  t.match(problems[0].message, /kept and ignored/);
  t.deepEqual(
    display,
    {
      'line-color': '#1f77b4',
      'line-width': 4,
      'line-dash': 'solid',
      'line-dash-scale': 1,
      'line-opacity': 1,
      'line-halo-width': 0,
      'line-halo-color': '#ffffff',
      'line-join': 'round',
      'line-cap': 'round',
      'line-miter-limit': 4,
      'line-head': 'none',
      'line-head-size': 10,
    },
    'the rest still applies'
  );
  t.end();
});

test('display: plot-level properties must suit at least one drawing', t => {
  const { spec, problems } = parsePlotSpecParts({
    display: { 'line-width': 2, 'complex-field-shading-strength': 0.5, 'line-widht': 3 },
    cells: [{ id: 'a', value: 'y = x' }],
  });
  t.deepEqual(
    spec.display,
    { 'line-width': 2, 'complex-field-shading-strength': 0.5 },
    'good properties kept'
  );
  t.equal(problems.length, 1);
  t.deepEqual(problems[0].path, ['display', 'line-widht']);
  t.match(problems[0].message, /did you mean `line-width`/);
  t.end();
});

test('display: a bad cell property is reported with the cell id and the cell is kept', t => {
  const { spec, problems } = parsePlotSpecParts({
    cells: [{ id: 'wave', value: 'y = x', display: { lineWdith: 3, 'line-color': 'red' } }],
  });
  t.deepEqual(spec.cells, [{ id: 'wave', value: 'y = x', display: { 'line-color': 'red' } }]);
  t.equal(problems.length, 1);
  t.equal(problems[0].cellId, 'wave', 'names the cell id');
  t.deepEqual(problems[0].path, ['cells', 0, 'display', 'lineWdith'], 'and the property');
  t.throws(
    () => parsePlotSpec({ cells: [{ id: 'wave', value: 'y = x', display: { lineWdith: 3 } }] }),
    /cells\.0\.display\.lineWdith/,
    'strict parsing throws the same problem'
  );
  t.end();
});

test('display: where the contours of a field fall (D58 P9, ticket 2272)', t => {
  t.deepEqual(
    checkDisplay(
      {
        'scalar-field-adaptive': false,
        'scalar-field-contour-step': 0.5,
        'scalar-field-contour-levels': '[1, a]',
      },
      'cell'
    ).problems,
    [],
    'a boolean, a number and a list expression'
  );
  t.deepEqual(
    displayExpressions({ 'scalar-field-contour-levels': '[1, a]', 'scalar-field-adaptive': true }),
    { 'scalar-field-contour-levels': '[1, a]' },
    'the list goes to the compiler'
  );
  t.deepEqual(
    listsFor({ 'scalar-field-contour-levels': '[1, a]', 'line-width': '2' }),
    { 'scalar-field-contour-levels': true },
    'declared a list, of any length (ticket 2372)'
  );
  const { display, problems } = resolveDisplay('scalarField', undefined, {
    'scalar-field-contour-levels': [0, 0.5],
    'scalar-field-octave-steps': 4,
  });
  t.deepEqual(problems, [], 'the drawing accepts them');
  t.deepEqual(display['scalar-field-contour-levels'], [0, 0.5], 'resolved as written');
  const many = Array.from({ length: 500 }, (_, k) => k);
  const long = resolveDisplay('scalarField', undefined, { 'scalar-field-contour-levels': many });
  t.deepEqual(long.problems, [], 'a JSON list of 500: no problem (ticket 2372)');
  t.equal((long.display['scalar-field-contour-levels'] as number[]).length, 500, 'all of it');
  t.equal(display['scalar-field-octave-steps'], 4, 'octave steps on a real field');
  t.equal(display['scalar-field-contour-spacing'], 2, 'spacing defaults to 2 CSS px');
  t.equal(display['scalar-field-octave-count'], 4, 'four octaves');
  t.equal(display['scalar-field-adaptive'], true, 'adaptive by default');
  t.match(
    resolveDisplay('scalarField', undefined, { 'scalar-field-contour-levels': true }).problems[0]
      ?.message ?? '',
    /expected a number or a list of numbers/,
    'the problem names the list'
  );
  t.match(
    resolveDisplay('scalarField', undefined, { 'scalar-field-octave-count': 9 }).problems[0]
      ?.message ?? '',
    /at most 8/,
    'at most eight octaves'
  );
  for (const [old, now] of [
    [
      'scalar-field-levels',
      /`scalar-field-levels` is removed: a list of levels is `scalar-field-contour-levels`.*`"scalar-field-adaptive": true`.*`scalar-field-contour-step`/,
    ],
    ['scalar-field-level-steps', /`scalar-field-level-steps` is now `scalar-field-octave-steps`/],
    [
      'scalar-field-level-spacing',
      /`scalar-field-level-spacing` is now `scalar-field-contour-spacing`/,
    ],
    ['levels', /`levels` became `scalar-field-levels`, which is removed/],
    ['gridSteps', /`scalar-field-octave-steps` on a scalar field/],
  ] as [string, RegExp][]) {
    const { problems } = checkDisplay({ [old]: 'adaptive' }, 'cell');
    t.match(problems[0]?.message ?? '', now, `${old}: ${problems[0]?.message}`);
  }
  t.end();
});

test('display: every name is `<type>-<what>`, and a name is on one type (D47 N1, ticket 1092)', t => {
  const owner = new Map<string, string>();
  for (const d of DISPLAY_PROPERTIES) {
    const type = KIND_TYPES[d.kind];
    t.ok(type, `${d.kind}: a type`);
    for (const p of d.properties) {
      // `type` is not a declaration; `omit`, `visible` and `readout` are the bare names here (N1, N7).
      if (['omit', 'visible', 'readout'].includes(p.name)) continue;
      t.ok(p.name.startsWith(`${type}-`), `${d.kind}.${p.name} starts with \`${type}-\``);
      const seen = owner.get(p.name);
      if (seen !== undefined && seen !== type) t.fail(`${p.name} is on ${seen} and ${type}`);
      owner.set(p.name, type);
    }
  }
  t.ok(owner.size > 0, `${owner.size} names, each on one type`);
  t.end();
});

/** A name as it is after D58's renames: the name, or the advice where it has no successor. */
function afterD58(name: string): string {
  let now = name;
  while (Object.hasOwn(D58_RENAMES, now) && /^[a-z][a-z0-9-]*$/.test(now)) now = D58_RENAMES[now];
  return now;
}
const isName = (s: string) => /^[a-z][a-z0-9-]*$/.test(s);

test("display: every old name of D47's table is a schema error that names its replacement (N4)", t => {
  for (const [type, names] of Object.entries(D47_RENAMES)) {
    for (const [old, d47] of Object.entries(names)) {
      // A name D58 renamed since is given as it is now; one it removed, with its advice.
      const advice = afterD58(d47);
      const now = isName(advice) ? advice : d47;
      for (const level of ['cell', 'plot'] as const) {
        const { display, problems } = checkDisplay({ [old]: 1 }, level);
        t.deepEqual(display, {}, `${level} ${old}: not applied`);
        t.equal(problems.length, 1, `${level} ${old}: one problem`);
        t.ok(
          problems[0]?.message.includes(`\`${now}\``),
          `${level} ${old}: names \`${now}\` (${problems[0]?.message})`
        );
      }
      // With the cell's type written, the one replacement.
      const typed = checkDisplay({ type, [old]: 1 }, 'cell').problems.filter(p => p.key === old);
      t.equal(
        typed[0]?.message,
        isName(advice)
          ? `\`${old}\` is now \`${now}\` (a display property is named by its drawing's type)`
          : `\`${old}\` became \`${d47}\`, which is removed: ${advice}`,
        `${type} ${old}: the one name`
      );
    }
  }
  t.end();
});

/** Run `body` with `entries` added to `D58_RENAMES`, then take them out. */
function withD58Renames(entries: Record<string, string>, body: () => void): void {
  const table = D58_RENAMES as Record<string, string>;
  Object.assign(table, entries);
  try {
    body();
  } finally {
    for (const k of Object.keys(entries)) delete table[k];
  }
}

test('2265: D58_RENAMES names only removed names, and a replacement that exists (D58)', t => {
  const declared = new Set(DISPLAY_PROPERTIES.flatMap(d => d.properties.map(p => p.name)));
  for (const [old, now] of Object.entries(D58_RENAMES)) {
    t.notOk(declared.has(old), `${old}: no longer a property`);
    if (isName(now))
      t.ok(declared.has(afterD58(now)), `${old}: \`${afterD58(now)}\` is a property`);
    else t.ok(now.trim().endsWith('.'), `${old}: its advice is a sentence`);
  }
  t.end();
});

test('2265: a name in D58_RENAMES is a schema error that names its replacement, at either level', t => {
  withD58Renames(
    {
      'line-shade': 'line-opacity',
      'line-glow': 'write the glow into `line-color` instead.',
      // A D47 name D58 renamed since: the D47 message names the name it has now.
      'point-shape': 'point-size',
    },
    () => {
      for (const level of ['cell', 'plot'] as const) {
        const renamed = checkDisplay({ 'line-shade': 0.5 }, level);
        t.deepEqual(renamed.display, {}, `${level}: not applied`);
        t.deepEqual(
          renamed.problems.map(p => [p.key, p.message]),
          [
            [
              'line-shade',
              '`line-shade` is now `line-opacity` (a display property is named by the part it paints)',
            ],
          ],
          `${level}: one problem that names the new name`
        );
        const removed = checkDisplay({ 'line-glow': 1 }, level);
        t.deepEqual(
          removed.problems.map(p => p.message),
          ['`line-glow` is removed: write the glow into `line-color` instead.'],
          `${level}: a removed name gives its advice`
        );
      }
      t.equal(
        checkDisplay({ type: 'point', marker: 'square' }, 'cell').problems[0]?.message,
        "`marker` is now `point-size` (a display property is named by its drawing's type)",
        "a D47 name: D58's name for it"
      );
    }
  );
  t.equal(checkDisplay({ 'line-shade': 0.5 }, 'cell').problems.length, 1, 'gone again: unknown');
  t.match(
    checkDisplay({ 'line-shade': 0.5 }, 'cell').problems[0]?.message ?? '',
    /unknown display property/,
    'an unknown name once the entry is out'
  );
  t.end();
});

test('display: every old type name is a schema error that names the new one (D47 N2)', t => {
  for (const [old, now] of Object.entries(D47_TYPE_RENAMES)) {
    const { display, problems } = checkDisplay({ type: old }, 'cell');
    t.deepEqual(display, {}, `${old}: not applied`);
    t.equal(problems.length, 1, `${old}: one problem`);
    t.equal(problems[0]?.key, 'type', `${old}: at type`);
    t.ok(problems[0]?.message.includes(`"type": "${now}"`), `${old}: ${problems[0]?.message}`);
  }
  t.equal(
    checkDisplay({ type: 'contour' }, 'cell').problems[0]?.message,
    '`"type": "contour"` is now `"type": "scalar-field"` with `"scalar-field-color": "none"`',
    'contour: the fill switch too'
  );
  const { spec, problems } = parsePlotSpecParts({
    cells: [{ id: 'c', value: 'y = x', display: { type: 'curve', color: 'red' } }],
  });
  t.deepEqual(spec.cells, [{ id: 'c', value: 'y = x', display: {} }], 'neither is applied');
  t.deepEqual(
    problems.map(p => [p.path, p.message]),
    [
      [['cells', 0, 'display', 'type'], '`"type": "curve"` is now `"type": "line"`'],
      [
        ['cells', 0, 'display', 'color'],
        "`color` is now `line-color` (a display property is named by its drawing's type)",
      ],
    ],
    'each at its key; the old type still picks the new name'
  );
  t.end();
});
