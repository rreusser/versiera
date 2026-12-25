/**
 * Drawing constructors (D34 §1, §2; ticket 0465).
 *
 * `text`, `line` (D68 L1), `circle`, `polygon`, `segment` (D58 P4) and `tex` (D35) are functions that
 * return a drawing, a value (D52 §7, ticket 1343): it can be named,
 * returned and collected, and it computes nothing. Their arguments are
 * values in typed slots (a position, a real, points or lists of points
 * for `line` and `polygon`), or for `text` and `tex` a string (D52 §6). Everything about how a drawing looks
 * is a display property (D34 §3), never an argument.
 *
 * The table lives here, not in the operation registry (D12 is a registry
 * of operations; these have no implementation, fold or codegen). The two
 * share one namespace: `composeRegistry` refuses a library operation with
 * a constructor's name, and a user definition with one shadows it with an
 * `info` (D18, ticket 0123).
 */

import { DRAWING_NAMES, type DrawingName } from '../registry/drawing-names.js';

/** A drawing constructor's name, and the drawable kind it builds (D34 §6). */
export type DrawingKind = DrawingName;

/**
 * What a member of a collection of drawings is: a constructor's drawing,
 * or a point, a curve or a region beside one, taken as its drawing (D68
 * L6, ticket 2785). No name builds the last three: `(1, 2)` is the point.
 */
export type DrawnKind = DrawingKind | 'point' | 'curve' | 'region';

/**
 * What one argument of a constructor is (D34 §2):
 *
 * - `string`: a string literal, the text itself (D34 §4);
 * - `position`: a point `(x, y)`, or one numeric expression read as
 *   `(re, im)` in the complex plane (D52 §3);
 * - `real`: one real expression (a radius).
 */
export type DrawingSlot = 'string' | 'position' | 'real';

export interface DrawingConstructor {
  name: DrawingKind;
  /** How the docs and messages write a call: `circle(c, r)`. */
  usage: string;
  /** Its argument slots in order. Empty for `line` and `polygon`, whose arguments are `vertices`. */
  slots: readonly DrawingSlot[];
  /**
   * `line` and `polygon`: `min` points or more, or lists of points,
   * each a line or a ring of its own (D68 L1, L3).
   */
  vertices?: { min: number };
  /** The noun for one, with its article: "a circle". */
  one: string;
  /** The plural, for sets: "circles". */
  many: string;
  /** The ticket that draws it (D34 §5, D35). */
  rendererTicket: string;
}

/** The constructors (D34 §2). */
export const DRAWING_CONSTRUCTORS: Readonly<Record<DrawingKind, DrawingConstructor>> = {
  text: {
    name: 'text',
    usage: 'text(s, p)',
    slots: ['string', 'position'],
    one: 'text',
    many: 'texts',
    rendererTicket: '0466',
  },
  // D68 L1 (ticket 2782): points joined in order. Points are one line,
  // and each list of points is a line of its own.
  line: {
    name: 'line',
    usage: 'line(p, q, …)',
    slots: [],
    vertices: { min: 2 },
    one: 'a line',
    many: 'lines',
    rendererTicket: '2782',
  },
  circle: {
    name: 'circle',
    usage: 'circle(c, r)',
    slots: ['position', 'real'],
    one: 'a circle',
    many: 'circles',
    rendererTicket: '0467',
  },
  // D68 L3 (ticket 2783): points are one ring, and each list of points is
  // a ring of one shape.
  polygon: {
    name: 'polygon',
    usage: 'polygon(p, q, …)',
    slots: [],
    vertices: { min: 3 },
    one: 'a polygon',
    many: 'polygons',
    rendererTicket: '0467',
  },
  // D58 P4 (ticket 2267): the straight line from p to q, drawn as a
  // `line`; an arrow is a segment with `"line-head": "end"`.
  segment: {
    name: 'segment',
    usage: 'segment(p, q)',
    slots: ['position', 'position'],
    one: 'a segment',
    many: 'segments',
    rendererTicket: '2267',
  },
  tex: {
    name: 'tex',
    usage: 'tex(s, p)',
    slots: ['string', 'position'],
    one: 'a TeX formula',
    many: 'TeX formulas',
    rendererTicket: '0472',
  },
};

/**
 * The coordinate of the vertex between two rings of one `polygon` (D68
 * L3, ticket 2783). A `NaN` point cannot part them, as it does the lines
 * of a `line`: a polygon says which vertex has no value, or leaves it
 * out. This is a number no program draws at, and it passes through a
 * choice or a list as any other.
 */
export const RING_BREAK = -Number.MAX_VALUE;

/** The coordinate of the point between two lines, or rings, of one call. */
export const breakPoint = (kind: 'line' | 'polygon'): number =>
  kind === 'line' ? NaN : RING_BREAK;

/** What people call one drawing, and several: `a circle`, `circles`. */
export const drawnWords = (kind: DrawnKind): { one: string; many: string } =>
  kind === 'point' || kind === 'curve' || kind === 'region'
    ? { one: `a ${kind}`, many: `${kind}s` }
    : DRAWING_CONSTRUCTORS[kind];

/** Every constructor name, in table order (`composeRegistry` reserves these). */
export const DRAWING_KINDS: readonly DrawingKind[] = DRAWING_NAMES;

export function isDrawingKind(name: string): name is DrawingKind {
  return Object.hasOwn(DRAWING_CONSTRUCTORS, name);
}

/** D34's messages. */
export const DRAWING_MESSAGES = {
  /** The detail of the `field-of-points` limit, where what reads the axes is part of a drawing. */
  axes: (names: string) => `a drawing's geometry reads ${names}`,
  placeholderAxes: (names: string) => `a placeholder \`\${…}\` reads ${names}`,
  placeholderType: 'a placeholder `${…}` is a real or complex number, or a tuple of them',
} as const;

/** What a value written as a drawing is said to be: `` `segment(a, b)` is a drawing ``. */
export const drawingUsed = (kind: DrawingKind): string =>
  `${DRAWING_CONSTRUCTORS[kind].usage} is a drawing`;
