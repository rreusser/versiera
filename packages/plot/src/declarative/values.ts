/**
 * The value channel (ADR D25 amendment, D28 §1–2, ticket 0045; D60).
 *
 * A cell is a slider when it carries a `slider` key and defines a name
 * with a real literal (`k := 3`), and a checkbox with `checkbox: true`
 * on `on := false`. A cell with `editable` (D60 E1, ticket 2376) defines
 * a name with a literal the viewer may rewrite: a real, a boolean, a
 * complex number, a tuple, a list. Only these are addressable by
 * `Plot.setValue`; a plain `k := 3` is a constant. This module finds them
 * in a definition and keeps their live values across `set` calls.
 *
 * What a cell defines is read by `@versiera/core` (`readDefinition`,
 * ticket 0057); nothing here parses. A slider's live value reaches the
 * compiled program as a uniform (`Evaluator.setUniform`), never as text.
 */

import type { DefinitionShape } from '@versiera/core/analysis';
import type { EditableValue } from '@versiera/core/evaluator';
import { LOG_RANGE, type Cell } from './spec.js';
import { isLogTransform } from './slider-transform.js';
import type { Identified } from './cell-ids.js';
import type { Diagnostic } from './diagnostics.js';

/** One slider's declaration and live value. */
export interface SliderState {
  /** The name the slider defines, which `setValue` addresses. */
  name: string;
  cellId: string;
  /** Path of the cell's `slider` key in the definition. */
  path: (string | number)[];
  min: number;
  max: number;
  step?: number;
  /** Ticket 2857: the function its travel is even in (`"log"`), when it is one that can be used. */
  transform?: string;
  /** The literal in the definition. */
  defaultValue: number;
  /** The literal's `[start, end)` offsets in the cell's `value`, for `snapshot()`. */
  literalRange?: [number, number];
  /** The live value: the default, or the last `setValue`, clamped to the range. */
  value: number;
  /**
   * Ticket 2261: a checkbox, declared with `checkbox: true` on
   * `name := true` or `name := false`. Its value is 0 or 1 here, in the
   * range 0..1 with step 1; `setValue`, `getValue`, the `value` event and
   * `snapshot()` carry it as a boolean.
   */
  checkbox?: true;
}

/**
 * One editable cell without `slider` or `checkbox` (D60 E1, ticket 2376).
 * Its value is the evaluator's (`Evaluator.editable`, `setEditable`), in
 * D60 E5's shapes; the plot holds only what `setValue` wrote, so a `set`
 * that keeps the cell keeps it.
 */
export interface EditableState {
  /** The name the cell defines, which `setValue` addresses. */
  name: string;
  cellId: string;
  /** Path of the cell in the definition. */
  path: (string | number)[];
  /** The right-hand side as written: a `set` that keeps it keeps `value`. */
  literal: string;
  /** The right-hand side's `[start, end)` offsets in the cell's `value`, for `snapshot()`. */
  literalRange?: [number, number];
  /** The last value `setValue` wrote; absent while the value is as written. */
  value?: EditableValue;
  /**
   * An editable destructure's names, in order (`a`, `b` of `(a, b)`):
   * each sets and reads its own component (owner, 2026-12-17, ticket 2377),
   * which the indexes in `path` read: `b` of `((a, b), n)` is `[0, 1]`.
   */
  parts?: { name: string; path: readonly number[] }[];
}

/** What kind of definition a name has, so `setValue` can say why it refuses. */
export interface NameInfo {
  cellId: string;
  /** For `destructured`: the name of the destructure's value, `(a, b)`. */
  of?: string;
  /** Ticket 2861, for `constant`: its value is written out, so the cell could be `editable`. */
  canEdit?: true;
  kind:
    | 'slider'
    | 'editable'
    | 'constant'
    | 'function'
    | 'invalid-slider'
    | 'invalid-checkbox'
    | 'invalid-editable'
    | 'destructured';
}

export interface SliderAnalysis {
  sliders: Map<string, SliderState>;
  editables: Map<string, EditableState>;
  names: Map<string, NameInfo>;
  /** Cells whose `slider` has no number to move. The compiler says what is wrong with each. */
  misplaced: Set<string>;
  diagnostics: Diagnostic[];
}

/**
 * The cell's `editable` key as written (D60 E2): `true`, `false` or a
 * condition. A cell with `slider` or `checkbox` and no `editable` is
 * editable.
 */
export function editableKey(cell: Cell): boolean | string {
  if (cell.editable !== undefined) return cell.editable;
  return cell.slider !== undefined || cell.checkbox === true;
}

/**
 * Whether the cell's value is live (D60 E2): it has `slider` or
 * `checkbox`, or an `editable` that is not the literal `false`. Only a
 * cell with neither, or with `"editable": false` and no `slider`, is a
 * constant that folds.
 */
export function isLiveCell(cell: Cell): boolean {
  return (
    cell.slider !== undefined ||
    cell.checkbox === true ||
    (cell.editable !== undefined && cell.editable !== false)
  );
}

/**
 * Find the sliders among `cells` (with `shapes[i]` what `cells[i]`
 * defines, from `readDefinition`). A slider whose name,
 * cell and default are unchanged from `previous` keeps its live value
 * (clamped to its possibly new range), the way an unchanged `view`
 * keeps pan and zoom; otherwise the value is the definition's literal.
 *
 * A `slider` key on a cell that is not `name := <real literal>` is a
 * `resolve` error the compiler reports, and the cell is an ordinary
 * definition (D28 §2). A default outside the declared range is clamped with a warning.
 */
export function analyzeSliders(
  cells: readonly Identified<Cell>[],
  shapes: readonly DefinitionShape[],
  previous: {
    sliders: ReadonlyMap<string, SliderState>;
    editables: ReadonlyMap<string, EditableState>;
  },
  pathOf: (i: number) => (string | number)[],
  /** Ticket 2857: why a slider's `transform` can't be used over its range, or undefined. */
  transformProblem?: (
    transform: string,
    name: string,
    min: number,
    max: number
  ) => string | undefined
): SliderAnalysis {
  const sliders = new Map<string, SliderState>();
  const editables = new Map<string, EditableState>();
  const names = new Map<string, NameInfo>();
  const misplaced = new Set<string>();
  const diagnostics: Diagnostic[] = [];

  cells.forEach((cell, i) => {
    const shape = shapes[i];
    if (shape.kind === 'unparsed') return; // the parse error is reported elsewhere
    const binding =
      shape.kind === 'value' || shape.kind === 'function'
        ? { name: shape.name, isFunction: shape.kind === 'function' }
        : null;
    const path = [...pathOf(i), 'slider'];
    const problem = (severity: Diagnostic['severity'], message: string): void => {
      diagnostics.push({ severity, phase: 'resolve', message, cellId: cell.id, path });
    };

    if (cell.checkbox) {
      // Ticket 2261. `slider` beside it is a schema error. A value that is
      // not `true` or `false` is the compiler's to report.
      const at = [...pathOf(i), 'checkbox'];
      const flag = shape.kind === 'value' ? shape.boolean : undefined;
      if (shape.kind !== 'value' || flag === undefined) {
        if (binding !== null)
          names.set(binding.name, { cellId: cell.id, kind: 'invalid-checkbox' });
        return;
      }
      const defaultValue = flag.value ? 1 : 0;
      const prev = previous.sliders.get(shape.name);
      const kept =
        prev && prev.checkbox && prev.cellId === cell.id && prev.defaultValue === defaultValue;
      const state: SliderState = {
        name: shape.name,
        cellId: cell.id,
        path: at,
        min: 0,
        max: 1,
        step: 1,
        defaultValue,
        value: kept ? prev.value : defaultValue,
        checkbox: true,
      };
      if (flag.range !== undefined) state.literalRange = flag.range;
      sliders.set(shape.name, state);
      names.set(shape.name, { cellId: cell.id, kind: 'slider' });
      return;
    }

    if (cell.slider === undefined && isLiveCell(cell)) {
      // D60 E1 (ticket 2376): math checks the literal and plans it live;
      // a value that is not one is its error at the cell.
      if (shape.kind !== 'value' && shape.kind !== 'destructure') {
        if (binding !== null) names.set(binding.name, { cellId: cell.id, kind: 'function' });
        return;
      }
      // A destructure's value is its tuple (D60 E1, ticket 2390), named by
      // its pattern as math names it: `(a, b)`.
      const name = shape.kind === 'value' ? shape.name : shape.pattern;
      if (shape.kind === 'destructure') {
        for (const part of shape.names) {
          names.set(part, { cellId: cell.id, kind: 'destructured', of: name });
        }
      }
      const range = shape.body;
      const literal = range ? cell.value.slice(range[0], range[1]) : cell.value;
      const prev = previous.editables.get(name);
      const state: EditableState = {
        name,
        cellId: cell.id,
        path: pathOf(i),
        literal,
      };
      if (range !== undefined) state.literalRange = [range[0], range[1]];
      if (shape.kind === 'destructure') {
        state.parts = shape.names.map((part, k) => ({ name: part, path: shape.paths[k] }));
      }
      if (prev && prev.cellId === cell.id && prev.literal === literal && prev.value !== undefined)
        state.value = prev.value;
      editables.set(name, state);
      names.set(name, { cellId: cell.id, kind: 'editable' });
      return;
    }

    if (cell.slider === undefined) {
      if (binding !== null) {
        const kind = binding.isFunction ? 'function' : 'constant';
        const canEdit = shape.kind === 'value' && shape.canEdit === true;
        names.set(binding.name, { cellId: cell.id, kind, ...(canEdit ? { canEdit } : {}) });
      }
      return;
    }

    const literal =
      shape.kind === 'value' && shape.literal
        ? { name: shape.name, value: shape.literal.value, range: shape.literal.range }
        : null;
    if (literal === null) {
      if (binding !== null) names.set(binding.name, { cellId: cell.id, kind: 'invalid-slider' });
      misplaced.add(cell.id);
      return;
    }

    const { name, value: defaultValue } = literal;
    const [min, max] = sliderRange(cell.slider, defaultValue);
    if (!(min < max)) {
      names.set(name, { cellId: cell.id, kind: 'invalid-slider' });
      problem(
        'error',
        `the slider range [${min}, ${max}] is empty; give both \`min\` and \`max\`. ` +
          `\`${name}\` is an ordinary definition`
      );
      return;
    }
    if (isLogTransform(cell.slider.transform) && !(min * max > 0)) {
      names.set(name, { cellId: cell.id, kind: 'invalid-slider' });
      problem('error', `${LOG_RANGE}, not [${min}, ${max}]. \`${name}\` is an ordinary definition`);
      return;
    }
    const start = clamp(defaultValue, min, max);
    if (start !== defaultValue) {
      problem(
        'warning',
        `the default ${defaultValue} is outside the slider range [${min}, ${max}]; ` +
          `\`${name}\` starts at ${start}`
      );
    }
    const prev = previous.sliders.get(name);
    const kept = prev && prev.cellId === cell.id && prev.defaultValue === defaultValue;
    const state: SliderState = {
      name,
      cellId: cell.id,
      path,
      min,
      max,
      defaultValue,
      value: kept ? clamp(prev.value, min, max) : start,
    };
    if (cell.slider.step !== undefined) state.step = cell.slider.step;
    const transform = cell.slider.transform;
    if (transform !== undefined) {
      const why = transformProblem?.(transform, name, min, max);
      if (why === undefined) state.transform = transform;
      else {
        diagnostics.push({
          severity: 'warning',
          phase: 'resolve',
          message: why,
          cellId: cell.id,
          path: [...path, 'transform'],
        });
      }
    }
    if (literal.range !== undefined) state.literalRange = literal.range;
    sliders.set(name, state);
    names.set(name, { cellId: cell.id, kind: 'slider' });
  });

  return { sliders, editables, names, misplaced, diagnostics };
}

/**
 * D28 §2: `min`/`max` default to `0` and twice the value; `-1` and `1`
 * for zero. On a log scale, to a tenth and ten times the value.
 */
function sliderRange(slider: NonNullable<Cell['slider']>, value: number): [number, number] {
  if (isLogTransform(slider.transform) && value !== 0) {
    // Without the last digits a tenth of a decimal picks up (0.7 / 10).
    const ends = [value / 10, value * 10].map(x => Number(x.toPrecision(12)));
    return [slider.min ?? Math.min(...ends), slider.max ?? Math.max(...ends)];
  }
  const lo = value === 0 ? -1 : Math.min(0, 2 * value);
  const hi = value === 0 ? 1 : Math.max(0, 2 * value);
  return [slider.min ?? lo, slider.max ?? hi];
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Ticket 2861: why a drag cannot move `name`, which a `point-drags`
 * lists, or null when it can: no cell defines it, its value is computed,
 * or its value is written out and the cell only lacks `editable`.
 */
export function dragNameProblem(name: string, info: NameInfo | undefined): string | null {
  const q = `\`${name}\``;
  if (info === undefined) return `${q} is not defined by any cell`;
  switch (info.kind) {
    case 'slider':
    case 'editable':
      return null;
    case 'constant':
      return info.canEdit
        ? `${q} is a constant: add \`"editable": true\` to its cell, or make it a slider`
        : `${q} is computed from other values, so a drag cannot set it: name the editable values it reads`;
    case 'function':
      return `${q} is a function, which a drag cannot set`;
    case 'destructured':
      return `${q} is one name of ${info.of}, which a drag cannot move alone: write it in a cell of its own`;
    default:
      return `${q} is not editable: see its cell's error`;
  }
}

/** Why `setValue(name, …)` is refused, as an error message (a programming error). */
export function notSliderMessage(name: string, info: NameInfo | undefined): string {
  const q = JSON.stringify(name);
  const head = `Plot.setValue: ${q}`;
  if (info === undefined) return `${head} is not defined by any cell, so there is no value to set`;
  const cell = `cell ${JSON.stringify(info.cellId)}`;
  switch (info.kind) {
    case 'constant':
      return (
        `${head} is a constant (${cell}), not editable. To change it with setValue, ` +
        `add "editable": true to that cell (or "slider": {} for a number with a slider); ` +
        `or change its value with set()`
      );
    case 'function':
      return `${head} is a function (${cell}), not a slider; change it with set()`;
    case 'invalid-slider':
      return (
        `${head} declares a slider (${cell}), but the declaration is invalid, so it is an ` +
        `ordinary definition; see that cell's diagnostic`
      );
    case 'invalid-checkbox':
      return (
        `${head} declares a checkbox (${cell}), but its value is not \`true\` or \`false\`, ` +
        `so it is an ordinary definition; see that cell's diagnostic`
      );
    case 'destructured':
      return `${head} is one name of the editable destructure ${info.of} (${cell}), which is not live`;
    case 'invalid-editable':
      return (
        `${head} is marked editable (${cell}), but its value is not a literal, so it is an ` +
        `ordinary definition; see that cell's diagnostic`
      );
    default:
      return `${head} is not live`;
  }
}
