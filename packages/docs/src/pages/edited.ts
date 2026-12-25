/**
 * When an example counts as edited (ticket 2524 §4): its definition
 * changed. A slider moved, a point dragged or a checkbox clicked writes
 * the cell's literal (tickets 0375, 2378, 2261), and a folder opened or
 * closed writes its `collapsed`; none of these is an edit. `editKey`
 * says what is left: two definitions with the same key are the same
 * program as the reader wrote it.
 */

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** A number or a truth value written in a statement, which a control moves. */
const LITERAL = /(?<![A-Za-z_0-9.])(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|\b(?:true|false)\b/g;

/** A cell whose literal a control writes: a slider, a checkbox, an editable value. */
function moves(cell: Record<string, unknown>): boolean {
  return (
    cell.slider !== undefined ||
    cell.checkbox !== undefined ||
    cell.editable === true ||
    typeof cell.editable === 'string'
  );
}

function strip(entry: unknown): unknown {
  if (!isRecord(entry)) return entry;
  if (Array.isArray(entry.cells)) {
    // A folder: its open state is not the program.
    const { collapsed: _collapsed, ...rest } = entry;
    return { ...rest, cells: entry.cells.map(strip) };
  }
  if (moves(entry) && typeof entry.value === 'string') {
    // A sign a drag writes goes too: `(0.5, -1)` and `(0.5, 1)` are one program.
    const unsigned = entry.value.replace(/(^|[(,=[:]\s*)-\s*(?=\.?\d)/g, '$1');
    return { ...entry, value: unsigned.replace(LITERAL, '#') };
  }
  return entry;
}

/** JSON with object keys in order, so key order is no difference. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(',')}]`;
  if (isRecord(x)) {
    return `{${Object.keys(x)
      .sort()
      .filter(k => x[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${canonical(x[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(x) ?? 'undefined';
}

/**
 * `definition` with what a control moves taken out: each literal of a
 * cell a slider, a checkbox or a drag writes, and each folder's
 * `collapsed`. Equal keys: not edited.
 */
export function editKey(definition: unknown): string {
  if (!isRecord(definition) || !Array.isArray(definition.cells)) return canonical(definition);
  return canonical({ ...definition, cells: definition.cells.map(strip) });
}

/**
 * `definition` as one text, whatever its key order and format version:
 * equal texts are the same plot, sliders and view included. A saved
 * document has unsaved changes while its text differs from the last
 * save's (ticket 2666).
 */
export function definitionKey(definition: unknown): string {
  if (!isRecord(definition)) return canonical(definition);
  const { version: _version, ...rest } = definition;
  return canonical(rest);
}
