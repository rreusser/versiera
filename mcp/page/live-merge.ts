/**
 * What the live page keeps of the screen, and what of the file (ticket
 * 2877). Moving a slider or dragging a point writes a cell's literal, and is
 * looking, not editing: it stays on screen when the file changes elsewhere.
 */
type Json = Record<string, unknown>;

/** Every cell of a definition in order, those in folders too. */
function flat(definition: Json): Json[] {
  const walk = (list: unknown): Json[] =>
    Array.isArray(list)
      ? list.flatMap(c =>
          typeof c !== 'object' || c === null
            ? []
            : Array.isArray((c as Json).cells)
              ? walk((c as Json).cells)
              : [c as Json]
        )
      : [];
  return walk(definition.cells);
}

/**
 * `next`, the file as it is now, with each value the person moved: a cell
 * whose text was moved from what `base`, the file before, had to what
 * `screen` has, and which the change to the file left alone.
 */
export function keepMoved(base: Json, screen: Json, next: Json): Json {
  const out = structuredClone(next);
  const cells = flat(out);
  const now = flat(screen);
  flat(base).forEach((was, i) => {
    const moved = now[i]?.value;
    if (typeof moved !== 'string' || moved === was.value) return;
    const cell = cells[i]?.value === was.value ? cells[i] : cells.find(c => c.value === was.value);
    if (cell) cell.value = moved;
  });
  return out;
}

/** `definition` without the cells that hold an empty statement, as one just added does. */
export function withoutEmpty(definition: Json): Json {
  const walk = (list: unknown[]): unknown[] =>
    list.flatMap(c => {
      const cell = c as Json;
      if (Array.isArray(cell.cells)) return [{ ...cell, cells: walk(cell.cells) }];
      return cell.value === '' ? [] : [cell];
    });
  return Array.isArray(definition.cells)
    ? { ...definition, cells: walk(definition.cells) }
    : definition;
}

/** What to save: the editor's `edited` in the order of the file's keys, with the format version the file states. */
export function toSave(base: Json, edited: Json): Json {
  const out: Json = {};
  for (const key of Object.keys(base)) {
    if (edited[key] !== undefined) out[key] = edited[key];
    else if (key === 'version') out[key] = base[key];
  }
  return { ...out, ...edited };
}
