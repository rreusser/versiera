/**
 * The names in scope at a place of a program (ticket 2537), for an
 * editor's completion list: what the cells define, the view's axes, and
 * the parameters and bound names around the place. `resolve` answers it
 * (`ScopeProbe`), so the list is what a name written there would bind to.
 *
 * The library's functions and constants are in scope everywhere and are
 * the registry's to list; `@` names are `SYSTEM_NAMES`.
 */

import { displayCellId } from './display.js';
import type { CompileContext, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve, type ScopeProbe } from './resolve.js';

export interface NameInScope {
  name: string;
  /**
   * `value` and `function`: a cell defines it. `parameter`: a function's
   * parameter, or a name the set, list, sum or product around the place
   * binds or defines. `axis`: a screen variable, the cell's own
   * (`display.axes`) included. `complex`: the view's complex variable.
   */
  kind: 'value' | 'function' | 'parameter' | 'axis' | 'complex';
  /** The cell that defines a `value` or a `function`. */
  cellId?: string;
  /** A function's parameters, in order. */
  params?: readonly string[];
}

/** Where a name is being written. */
export interface ScopePlace {
  /** The cell; none for an expression of the plot's own `display`. */
  cellId?: string;
  /** A display property of the cell, when the text is that property's expression. */
  property?: string;
  /** The text as it stands, which replaces what `input` holds there. */
  text: string;
  /** Where the name starts in `text`. */
  offset: number;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** The id of an expression that is no cell's; no written id holds a NUL. */
const ANONYMOUS = '\0scope';

/**
 * The user-space names in scope at `place`, innermost first, or null when
 * what starts there is not the use of a name: it is in a string, or it is
 * a name being defined or bound. Text that does not parse yet is read as
 * if only its head (`f(t) :=`) stood before the name.
 */
export function namesInScope(
  input: ProgramInput,
  ctx: CompileContext,
  place: ScopePlace
): NameInScope[] | null {
  const { property } = place;
  const cellId = place.cellId ?? ANONYMOUS;
  const inDisplay = property !== undefined && place.cellId !== undefined;
  // Only what binds names: no controls, whose hidden cells define names
  // nobody can write, and no display expression but the one asked about.
  const programWith = (text: string): ProgramInput => {
    const cells = input.cells
      .filter(c => c.kind !== 'shader')
      .map(c => ({
        id: c.id,
        source: c.id === cellId && !inDisplay ? text : c.source,
        ...(c.axes ? { axes: c.axes } : {}),
        ...(c.id === cellId && inDisplay ? { display: { [property]: text } } : {}),
      }));
    if (place.cellId === undefined) cells.push({ id: ANONYMOUS, source: text });
    return { axes: input.axes, complex: input.complex, cells };
  };
  const ask = (text: string, offset: number) => {
    const program = programWith(text);
    const parsed = parseProgram(program).value;
    const probe: ScopeProbe = {
      cellId: inDisplay ? displayCellId(cellId, property) : cellId,
      offset,
    };
    const { symbols } = resolve(parsed, program, ctx, probe).value;
    const reads = parsed.cells.find(c => c.id === probe.cellId)?.form != null;
    return { found: probe.found, symbols, reads };
  };

  let answer = ask(place.text, place.offset);
  if (!answer.found) {
    if (answer.reads || inString(place.text, place.offset)) return null;
    const head = inDisplay ? '' : (/^[^=]*:=/.exec(place.text.slice(0, place.offset))?.[0] ?? '');
    answer = ask(`${head} q`, head.length + 1);
    if (!answer.found) return null;
  }

  const names: NameInScope[] = [];
  for (const [name, id] of answer.found) {
    // `@value` has no symbol until something reads it.
    if (!NAME.test(name)) continue;
    const s = answer.symbols.get(id);
    if (s.kind === 'axis') names.push({ name, kind: 'axis' });
    else if (s.kind === 'definition') {
      if (s.origin === 'view') names.push({ name, kind: 'complex' });
      // A cell that reads its own name is a cycle.
      else if (inDisplay || s.origin.cellId !== cellId) {
        names.push({ name, kind: 'value', cellId: s.origin.cellId });
      }
    } else if (s.kind === 'function-definition') {
      if (!inDisplay && s.cellId === cellId) continue;
      const params = s.params.map(p => answer.symbols.get(p).name);
      names.push({ name, kind: 'function', cellId: s.cellId, params });
    } else names.push({ name, kind: 'parameter' });
  }
  return names;
}

/** Whether `offset` is inside a string of `text`, and not in one of its `${…}` placeholders. */
function inString(text: string, offset: number): boolean {
  /** The open strings' quotes, with `{` for each placeholder open in one. */
  const open: string[] = [];
  for (let i = 0; i < offset; i++) {
    const c = text[i];
    const top = open.at(-1);
    if (top === "'" || top === '"') {
      if (c === '\\') i++;
      else if (c === top) open.pop();
      else if (c === '$' && text[i + 1] === '{') {
        open.push('{');
        i++;
      }
    } else if (c === "'" || c === '"') open.push(c);
    else if (c === '{') open.push('{');
    else if (c === '}' && top === '{') open.pop();
  }
  const top = open.at(-1);
  return top === "'" || top === '"';
}
