/**
 * The "Editor keys" page (`guide/editor-keys.md`, ticket 2117) against
 * the editor's pure key functions: every binding `rowArrowKey` and
 * `rowDeleteKey` make has a row in the table that says what it does,
 * and every row of the table for those keys says what they do. A
 * rebinding in `cells/keys.ts` of the editor package fails here until the page follows.
 *
 * A row is read by its "Key" column (`<kbd>Alt</kbd>+<kbd>↑</kbd> /
 * <kbd>↓</kbd>`, the second key with the first one's modifiers), its "Where" (a closed row, an icon, an empty text box, a
 * shader's text) and the first word of "What it does" (Goes, Moves,
 * Copies, Deletes). Keys the handlers bind inline (Enter, Escape) are
 * listed on the page and checked in the browser, not here.
 */
import test from 'tape';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rowArrowKey, rowDeleteKey, tipAfter, type RowFocus, type RowKey } from '@versiera/editor';

const PAGE = join(dirname(fileURLToPath(import.meta.url)), '..', 'guide', 'editor-keys.md');

const KEY_NAMES: Record<string, string> = {
  '↑': 'ArrowUp',
  '↓': 'ArrowDown',
  '←': 'ArrowLeft',
  '→': 'ArrowRight',
  Esc: 'Escape',
  Space: ' ',
};
const MODIFIERS = ['Alt', 'Shift', 'Ctrl', 'Meta'] as const;
type Modifier = (typeof MODIFIERS)[number];

/** A key with its modifiers, as `Alt+Shift+ArrowUp`, modifiers in `MODIFIERS` order. */
function comboName(key: string, mods: ReadonlySet<Modifier>): string {
  return [...MODIFIERS.filter(m => mods.has(m)), key].join('+');
}

interface Row {
  line: number;
  /** The keys, as `comboName`s; empty when the cell is not only keys. */
  combos: string[];
  where: string;
  what: string;
}

/** The table's rows. */
export function keyRows(markdown: string): Row[] {
  const rows: Row[] = [];
  markdown.split('\n').forEach((text, i) => {
    if (!text.startsWith('| <kbd>')) return;
    const cells = text
      .slice(1, -1)
      .split(' | ')
      .map(c => c.trim());
    if (cells.length !== 3) throw new Error(`editor-keys.md:${i + 1}: a row has three columns`);
    const [keys, where, what] = cells;
    const combos: string[] = [];
    let mods = new Set<Modifier>();
    for (const [j, alt] of keys.split(' / ').entries()) {
      const parts = alt.split('+');
      const names = parts.map(p => /^<kbd>([^<]+)<\/kbd>$/.exec(p)?.[1]);
      if (names.some(n => n === undefined))
        return void rows.push({ line: i + 1, combos: [], where, what });
      // `Alt+↑ / ↓`: a lone key after the first takes the first one's modifiers.
      if (j === 0 || names.length > 1) mods = new Set<Modifier>();
      for (const n of names.slice(0, -1)) {
        if (!(MODIFIERS as readonly string[]).includes(n!))
          throw new Error(`editor-keys.md:${i + 1}: ${n} is not a modifier`);
        mods.add(n as Modifier);
      }
      const last = names[names.length - 1]!;
      combos.push(comboName(KEY_NAMES[last] ?? last, mods));
    }
    rows.push({ line: i + 1, combos, where: where.toLowerCase(), what });
  });
  return rows;
}

const event = (key: string, mods: ReadonlySet<Modifier>): RowKey => ({
  key,
  altKey: mods.has('Alt'),
  shiftKey: mods.has('Shift'),
  ctrlKey: mods.has('Ctrl'),
  metaKey: mods.has('Meta'),
  isComposing: false,
});

/** Every set of modifiers. */
const MOD_SETS: ReadonlyArray<ReadonlySet<Modifier>> = Array.from(
  { length: 1 << MODIFIERS.length },
  (_, bits) => new Set(MODIFIERS.filter((_, i) => bits & (1 << i)))
);

/** What a row's "What it does" says, by its first word. */
function said(what: string): string | null {
  const verb = /^(Goes|Moves|Copies|Deletes)\b/.exec(what)?.[1];
  return verb === undefined
    ? null
    : ({ Goes: 'focus', Moves: 'move', Copies: 'copy', Deletes: 'delete' } as const)[
        verb as 'Goes' | 'Moves' | 'Copies' | 'Deletes'
      ];
}

/** The places of a row's "Where" that the pure functions model. */
function places(where: string): Array<'closed' | 'icon' | 'empty' | 'caret'> {
  const out: Array<'closed' | 'icon' | 'empty' | 'caret'> = [];
  if (where.includes('closed row')) out.push('closed');
  if (/\bits icon\b|row's icon/.test(where)) out.push('icon');
  if (where.includes('empty text box')) out.push('empty');
  if (where.includes("shader's")) out.push('caret');
  return out;
}

/** What the pure functions do with `combo` in `place`, as `said` would put it. */
function bound(key: string, mods: ReadonlySet<Modifier>, place: ReturnType<typeof places>[number]) {
  const k = event(key, mods);
  const del = rowDeleteKey(
    k,
    place === 'closed' || place === 'icon' ? 'closed' : place === 'empty' ? 'empty' : null
  );
  if (del) return { action: 'delete', delta: del.toward };
  if (place === 'icon' || place === 'empty') {
    // The icon's own handler moves and copies with Alt, as on a closed row.
    if (place === 'icon' && (key === 'ArrowUp' || key === 'ArrowDown') && mods.has('Alt')) {
      const act = rowArrowKey(k, 'closed');
      return act && act.action !== 'focus' ? act : null;
    }
    return null;
  }
  const focus: RowFocus[] =
    place === 'closed'
      ? ['closed']
      : [
          { atStart: true, atEnd: false },
          { atStart: false, atEnd: true },
        ];
  for (const f of focus) {
    const act = rowArrowKey(k, f);
    if (act) return act;
  }
  return null;
}

const PURE_KEYS = ['ArrowUp', 'ArrowDown', 'j', 'k', 'Backspace', 'Delete'];

test('editor-keys: the table says what the pure key functions do', t => {
  const rows = keyRows(readFileSync(PAGE, 'utf8'));
  t.ok(rows.length >= 10, `the table has rows (${rows.length})`);

  // Every row about these keys, in a place the functions model, says what they do.
  for (const row of rows) {
    for (const combo of row.combos) {
      const parts = combo.split('+');
      const key = parts.pop()!;
      if (!PURE_KEYS.includes(key)) continue;
      const mods = new Set(parts as Modifier[]);
      for (const place of places(row.where)) {
        const act = bound(key, mods, place);
        t.equal(
          act?.action ?? null,
          said(row.what),
          `line ${row.line}: ${combo} on ${place} ${act ? act.action : 'does nothing'}`
        );
        if (act?.action === 'delete') {
          t.ok(
            row.what.includes(act.delta < 0 ? 'row above' : 'row below'),
            `line ${row.line}: ${combo} sends the focus to the row ${act.delta < 0 ? 'above' : 'below'}`
          );
        }
      }
    }
  }

  // Every binding the functions make has a row.
  for (const place of ['closed', 'icon', 'empty', 'caret'] as const) {
    for (const key of PURE_KEYS) {
      for (const mods of MOD_SETS) {
        const act = bound(key, mods, place);
        if (!act) continue;
        const combo = comboName(key, mods);
        const row = rows.find(
          r =>
            r.combos.includes(combo) &&
            places(r.where).includes(place) &&
            said(r.what) === act.action
        );
        t.ok(row, `${combo} on ${place} (${act.action}) has a row`);
      }
    }
  }
  t.end();
});

test('editor-keys: Esc on an icon closes its tooltip', t => {
  const rows = keyRows(readFileSync(PAGE, 'utf8'));
  const row = rows.find(r => r.combos.includes('Escape') && r.where.includes("row's icon"));
  t.ok(row && /tooltip/.test(row.what), 'the table has it');
  t.equal(tipAfter(true, { type: 'escape' }), false, 'tipAfter closes it');
  t.end();
});
