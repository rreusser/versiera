/**
 * The value of a cell that is known when the definition is set (ticket
 * 1388), as text in the language: `a := pi/2` is `1.5708`, `L := [k^2 : k
 * in 1..5]` is `[1, 4, 9, 16, 25]`. `Plot.describe(id, { value: true })`
 * gives it.
 *
 * `elaborate` gives each cell's value as a shape whose numbers are
 * definitions of their own (`ValueShape`), so the type phase and `fold`
 * compute them as they compute a plot's: over ℂ, or in ℝ where the cell
 * says so. A number that is not a literal after `fold` reads a slider, an
 * axis or a host value, and the cell has no value to give.
 */

import { analyzeShapes } from './analyze.js';
import type { CompileContext, ProgramInput } from './input.js';
import { templateText, type HoleTexts } from './ir.js';
import { numberFormat } from './number-format.js';
import type { Scalar, SymbolId } from './symbols.js';

/** A cell's value, its numbers by the definitions that hold them. */
export type ValueShape =
  | { kind: 'number'; symbol: SymbolId }
  | {
      kind: 'string';
      parts: readonly string[];
      holes: readonly SymbolId[];
      /** Per hole, the texts its number is an index into or its format, or null (ticket 2539). */
      texts?: HoleTexts;
    }
  /** The first members only (`SHAPE_MEMBERS`), and how many there are. */
  | {
      kind: 'tuple' | 'list' | 'set';
      count: number;
      items: readonly ValueShape[];
    };

/** What `elaborate` is asked for beside the drawings: the value of cells, as shapes. */
export interface ShapeRequest {
  /** Filled with each cell's value (ticket 1388), its numbers added to `definitions`. */
  readonly shapes: Map<string, ValueShape>;
  /**
   * The one cell whose value will be computed (`CompileOptions.value`,
   * ticket 2826): its every member is in the shape, and a value with no
   * shape is an error that says why.
   */
  readonly computed?: string;
}

/** A cell's value, when it is known without running. */
export interface CellValue {
  /** The value in the language, numbers to 6 significant digits. */
  text: string;
  /** The value itself, when it is one real number. */
  real?: number;
  /** Whether `text` leaves members or characters out, with `…` in their place. */
  truncated: boolean;
  /** When `text` is cut: the value with up to 100 members, or the whole text. */
  full?: string;
}

/** How many members a shape keeps, for `full`, and one inside another. */
export const SHAPE_MEMBERS = 100;
export const INNER_MEMBERS = 10;
/** A collection of more members than this is cut. */
const MAX_MEMBERS = 10;
/** How many members a cut collection shows. */
const CUT_MEMBERS = 3;
/** A text longer than this is cut. */
const MAX_TEXT = 80;

/**
 * The value of each cell that has one known now, by id. Absent: a slider
 * or another live value, a function, a relation, a drawing, a color, a
 * cell in error, and a value that reads a slider, an axis or a host value.
 * One analysis for every cell, without their display. `wanted` is false
 * for a cell the caller does not ask about, such as one that draws.
 */
export function describeValues(
  input: ProgramInput,
  ctx: CompileContext,
  wanted: (cellId: string) => boolean = () => true
): ReadonlyMap<string, CellValue> {
  const out = new Map<string, CellValue>();
  const { shapes, literal, failed } = analyzeShapes(input, ctx, wanted);
  for (const cell of input.cells) {
    if (cell.slider || cell.checkbox || cell.editable !== undefined) continue;
    const shape = shapes.get(cell.id);
    if (shape === undefined || failed.has(cell.id) || !wanted(cell.id)) continue;
    const text = shapeText(shape, literal);
    if (text === undefined) continue;
    const real = shape.kind === 'number' ? realOf(literal(shape.symbol)) : undefined;
    out.set(cell.id, {
      ...text,
      ...(real !== undefined ? { real } : {}),
      ...(text.truncated ? { full: shapeText(shape, literal, true)?.text ?? text.text } : {}),
    });
  }
  return out;
}

type Literal = (symbol: SymbolId) => Scalar | undefined;

function realOf(v: Scalar | undefined): number | undefined {
  const x = typeof v === 'object' && v.im === 0 ? v.re : v;
  return typeof x === 'number' && Number.isFinite(x) ? x : undefined;
}

function shapeText(
  shape: ValueShape,
  literal: Literal,
  full = false
): { text: string; truncated: boolean } | undefined {
  if (shape.kind === 'number') {
    const v = literal(shape.symbol);
    return v === undefined ? undefined : { text: scalarText(v), truncated: false };
  }
  if (shape.kind === 'string') {
    const { holes } = shape;
    const s = templateText(
      shape.parts,
      shape.texts,
      h => Number(literal(holes[h]) ?? NaN),
      (h, format) => {
        const v = literal(holes[h]);
        if (v === undefined) return undefined;
        if (format === undefined || typeof v === 'boolean') return scalarText(v);
        return typeof v === 'number'
          ? numberFormat(format)(v, 0)
          : numberFormat(format)(v.re, v.im);
      }
    );
    if (s === undefined) return undefined;
    const characters = [...s];
    const truncated = !full && characters.length > MAX_TEXT;
    return { text: `'${truncated ? `${characters.slice(0, MAX_TEXT).join('')}…` : s}'`, truncated };
  }
  const members: { text: string; truncated: boolean }[] = [];
  for (const item of shape.items) {
    const m = shapeText(item, literal, full);
    if (m === undefined) return undefined;
    members.push(m);
  }
  const [open, close] = { tuple: '()', list: '[]', set: '{}' }[shape.kind];
  const whole = `${open}${members.map(m => m.text).join(', ')}${close}`;
  if (
    members.length === shape.count &&
    (full || (shape.count <= MAX_MEMBERS && whole.length <= MAX_TEXT))
  ) {
    return { text: whole, truncated: members.some(m => m.truncated) };
  }
  // As many of the first members as fit, at least one.
  const shown: string[] = [];
  for (const { text } of full ? members : members.slice(0, CUT_MEMBERS)) {
    if (!full && shown.length > 0 && [...shown, text].join(', ').length > MAX_TEXT) break;
    shown.push(text);
  }
  if (shown.length === shape.count)
    return { text: whole, truncated: members.some(m => m.truncated) };
  const unit = shape.kind === 'tuple' ? 'components' : 'members';
  return {
    text: `${open}${shown.join(', ')}, …${close} (${shape.count} ${unit})`,
    truncated: true,
  };
}

/** A number as the language writes it: a whole one in full, another to 6 significant digits. */
function realText(v: number): string {
  if (Number.isNaN(v)) return 'undefined';
  if (!Number.isFinite(v)) return v < 0 ? '-∞' : '∞';
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v === 0 ? 0 : v);
  return String(Number(v.toPrecision(6)));
}

function scalarText(v: Scalar): string {
  if (typeof v !== 'object') return typeof v === 'boolean' ? String(v) : realText(v);
  if (Number.isNaN(v.re) || Number.isNaN(v.im)) return 'undefined';
  if (v.im === 0) return realText(v.re);
  const size = Math.abs(v.im);
  const im = `${size === 1 ? '' : realText(size)}i`;
  if (v.re === 0) return v.im < 0 ? `-${im}` : im;
  return `${realText(v.re)} ${v.im < 0 ? '-' : '+'} ${im}`;
}
