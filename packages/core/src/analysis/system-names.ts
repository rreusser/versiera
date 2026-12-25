/**
 * The values the system provides, written with `@` (D63 S1, ticket 2528).
 *
 * A name that starts with `@` is the system's; a bare name is the user's,
 * an axis or the library's. This table is the one list: the resolver
 * reads it, the editor's completion lists it, and the language reference
 * prints it. Each entry says where the name is in scope.
 */

import type { HostName } from './input.js';
import { editDistance } from '../values/closest-name.js';

/**
 * Where an `@` name is in scope:
 * - `everywhere`: any expression of the plot.
 * - `cell`: any expression of a cell that draws, its formula and its
 *   display expressions.
 * - `display`: a drawing's display expressions.
 * - `element`: the display expressions of a drawing of a list or a set.
 */
export type SystemNameScope = 'everywhere' | 'cell' | 'display' | 'element';

/** How the editor groups the names (D63 S5). */
export type SystemNameGroup = 'drawing' | 'plot' | 'theme' | 'pointer';

export interface SystemName {
  /** As written, with the sigil: `@width`. */
  name: string;
  group: SystemNameGroup;
  scope: SystemNameScope;
  /** One line, for the completion list and the reference. */
  description: string;
  /** The host value it reads, for a host value. */
  host?: HostName;
  /** A measured value (D65): written with an expression, `@max(v)`. */
  call?: true;
}

/** Every `@` name, grouped as the editor shows them. */
export const SYSTEM_NAMES: readonly SystemName[] = [
  {
    name: '@value',
    group: 'drawing',
    scope: 'display',
    description: "the drawing's value at this sample",
  },
  {
    name: '@min',
    group: 'drawing',
    scope: 'display',
    description: 'least v shown, or the 1st percentile',
    call: true,
  },
  {
    name: '@max',
    group: 'drawing',
    scope: 'display',
    description: 'greatest v shown, or the 99th percentile',
    call: true,
  },
  {
    name: '@index',
    group: 'drawing',
    scope: 'element',
    description: "this element's position in the list or set, from 0",
  },
  {
    name: '@cell',
    group: 'drawing',
    scope: 'cell',
    description: "this cell's position among the cells that draw, from 0",
  },
  {
    name: '@colorScheme',
    group: 'plot',
    scope: 'everywhere',
    description: "the color scheme, 'light' or 'dark'",
    host: 'colorScheme',
  },
  {
    name: '@width',
    group: 'plot',
    scope: 'everywhere',
    description: "the plot's width, in CSS pixels",
    host: 'width',
  },
  {
    name: '@height',
    group: 'plot',
    scope: 'everywhere',
    description: "the plot's height, in CSS pixels",
    host: 'height',
  },
  {
    name: '@pixelRatio',
    group: 'plot',
    scope: 'everywhere',
    description: 'device pixels per CSS pixel',
    host: 'pixelRatio',
  },
  {
    name: '@time',
    group: 'plot',
    scope: 'everywhere',
    description: 'seconds the plot has been animating',
    host: 'time',
  },
  {
    name: '@playing',
    group: 'plot',
    scope: 'everywhere',
    description: "whether the plot's clock is running, false while it is paused",
    host: 'playing',
  },
  {
    name: '@background',
    group: 'theme',
    scope: 'everywhere',
    description: "the theme's ground, a color",
    host: 'background',
  },
  {
    name: '@foreground',
    group: 'theme',
    scope: 'everywhere',
    description: "the theme's ink, what text and axes are drawn in",
    host: 'foreground',
  },
  {
    name: '@sequential',
    group: 'theme',
    scope: 'everywhere',
    description: "the theme's map for a magnitude, low to high: colormap(t)",
    host: 'sequential',
  },
  {
    name: '@diverging',
    group: 'theme',
    scope: 'everywhere',
    description: "the theme's map for a signed value about a middle",
    host: 'diverging',
  },
  {
    name: '@cyclic',
    group: 'theme',
    scope: 'everywhere',
    description: "the theme's map for a phase or an angle",
    host: 'cyclic',
  },
  {
    name: '@pointer',
    group: 'pointer',
    scope: 'everywhere',
    description: 'the point under the pointer, in data coordinates',
    host: 'pointer',
  },
  {
    name: '@pointerOver',
    group: 'pointer',
    scope: 'everywhere',
    description: 'whether the pointer is over the plot',
    host: 'pointerOver',
  },
  {
    name: '@pressed',
    group: 'pointer',
    scope: 'everywhere',
    description: 'whether a button is down',
    host: 'pressed',
  },
];

/** The heading of each group, as the editor and the reference write it. */
export const SYSTEM_NAME_GROUPS: Readonly<Record<SystemNameGroup, string>> = {
  drawing: 'This drawing',
  plot: 'The plot',
  theme: 'The theme',
  pointer: 'The pointer',
};

/** Where each scope is, as a phrase: "in a drawing's display expressions". */
export const SYSTEM_NAME_SCOPES: Readonly<Record<SystemNameScope, string>> = {
  everywhere: 'in every expression',
  cell: 'in every expression of a cell that draws',
  display: "in a drawing's display expressions",
  element: 'in the display expressions of a drawing of a list or a set',
};

/** The entry for an `@` name, or undefined. */
export function systemName(name: string): SystemName | undefined {
  return SYSTEM_NAMES.find(s => s.name === name);
}

/**
 * The bare words that were system names before D63 and are now the
 * user's: a bare one no cell defines is an error that names its `@` form.
 */
export function movedSystemName(bare: string): SystemName | undefined {
  return SYSTEM_NAMES.find(s => s.name === `@${bare}`);
}

/** The `@` name nearest `name` by edit distance, for "did you mean". */
export function nearestSystemName(name: string): string | undefined {
  let best: string | undefined;
  let bestD = Infinity;
  for (const s of SYSTEM_NAMES) {
    const d = editDistance(name.toLowerCase(), s.name.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = s.name;
    }
  }
  return bestD <= Math.max(2, Math.floor(name.length / 3)) ? best : undefined;
}
