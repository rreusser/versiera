/**
 * Completion in an expression field (D63 S5, tickets 2528, 2537): typing a
 * name opens a list of the names in scope there, grouped, each with one
 * line of description and its value now. `@` lists the system's names; a
 * bare word the plot's own, the axes, the functions and the constants.
 * Arrow keys choose, Tab or Enter inserts, Escape closes. Like the other
 * `editor-*.ts` files it imports nothing from `@versiera/*`.
 */

/** Where a field is: which of the scopes of `SystemNameScope` reach it. */
export interface AtPlace {
  /** A drawing's display expression (`@value`). */
  display: boolean;
  /** The cell draws (`@cell`). */
  draws: boolean;
  /** The drawing is a list or a set (`@index`). */
  collection: boolean;
}

/** One line of the list. */
export interface CompletionItem {
  name: string;
  /** Its group's heading: "This drawing", "The plot", "The pointer". */
  group: string;
  description: string;
  /** Its value now, formatted; empty when it has none here. A function's is its usage. */
  value: string;
  /** A function: inserted with its parentheses, the caret between them. */
  call?: boolean;
  /** Every way to call it, where it has more than `value` (`normalize(v, lo, hi)`). */
  calls?: readonly string[];
  /** Its entry on the reference. */
  href?: string;
}

/**
 * A name the system provides, as the page passes it from math's
 * `SYSTEM_NAMES` (D63): the editor imports nothing of `@versiera`.
 */
export interface SystemNameLike {
  name: string;
  /** Its group's heading: "This drawing", "The plot", "The pointer". */
  group: string;
  scope: 'everywhere' | 'cell' | 'display' | 'element';
  description: string;
  /** Written with an expression, `@max(v)`: inserted with its parentheses. */
  call?: boolean;
}

const inScope = (scope: SystemNameLike['scope'], place: AtPlace): boolean => {
  switch (scope) {
    case 'everywhere':
      return true;
    case 'cell':
      return place.draws;
    case 'display':
      return place.display;
    case 'element':
      return place.display && place.collection;
  }
};

/** A value as the list shows it: `812`, `12.4`, `"light"`, `(0.3, −1.1)`, `false`. */
export function formatSystemValue(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    const r = Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
    return String(r).replace('-', '−');
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return `(${v.map(formatSystemValue).join(', ')})`;
  return '';
}

/** An expression a drawing measures, as `plot.measuredRanges()` gives it. */
export interface MeasuredRangeLike {
  text: string;
  min: number;
  max: number;
}

/**
 * What `@min(v)` and `@max(v)` are now in `source`, a line for each one
 * written there, then for each `normalize(v)`, which reads both:
 * `@max(@value) = 0.98`. Empty when it reads none.
 */
export function measuredText(source: string, ranges: readonly MeasuredRangeLike[]): string {
  const bare = (text: string) => text.replace(/\s+/g, '');
  const written = bare(source);
  return ranges
    .flatMap(r => {
      const arg = bare(r.text);
      const both = written.includes(`normalize(${arg})`);
      return (['min', 'max'] as const)
        .filter(end => both || written.includes(`@${end}(${arg})`))
        .map(end => `@${end}(${r.text}) = ${shownNumber(r[end])}`);
    })
    .join('\n');
}

/** The names of `names` in scope at `place`, in their order, with `values` now. */
export function atItems(
  names: readonly SystemNameLike[],
  place: AtPlace,
  values: Readonly<Record<string, unknown>> = {}
): CompletionItem[] {
  return names
    .filter(s => inScope(s.scope, place))
    .map(s => ({
      name: s.name,
      group: s.group,
      description: s.description,
      value: s.call ? `${s.name}(v)` : formatSystemValue(values[s.name]),
      ...(s.call ? { call: true } : {}),
    }));
}

/** The groups of the bare names, in the list's order. */
export const NAME_GROUPS = {
  own: 'Your names',
  axes: 'The axes',
  functions: 'Functions',
  constants: 'Constants',
} as const;

/** A function or a constant a cell can use, as the plot's catalog describes it. */
export interface CatalogEntryLike {
  name: string;
  kind: string;
  /** Whose it is: `'language'` for the language's own functions. */
  source: string;
  usage?: string;
  calls?: readonly string[];
  description?: string;
  value?: unknown;
  /** The reference section that describes it. */
  docs?: { page: 'language' | 'functions' | 'definition'; id: string };
}

/** The catalog's functions, then its constants, for the list; `href` gives an entry's address. */
export function catalogItems(
  entries: readonly CatalogEntryLike[],
  href?: (entry: CatalogEntryLike) => string | undefined
): CompletionItem[] {
  const base = (e: CatalogEntryLike) => ({
    name: e.name,
    description: e.description ?? '',
    href: href?.(e),
  });
  return [
    ...entries
      .filter(e => e.kind === 'function')
      .map(e => ({
        ...base(e),
        group: NAME_GROUPS.functions,
        value: (e.source === 'language' ? e.usage : e.calls?.[0]) ?? e.name,
        call: true,
        calls: [...(e.calls ?? [])],
      })),
    ...entries
      .filter(e => e.kind === 'constant')
      .map(e => ({
        ...base(e),
        group: NAME_GROUPS.constants,
        value: typeof e.value === 'number' ? shownNumber(e.value) : '',
      })),
  ];
}

/** A name in scope, as the page passes it from math's `namesInScope`. */
export interface ScopeNameLike {
  name: string;
  kind: 'value' | 'function' | 'parameter' | 'axis' | 'complex';
  cellId?: string;
  params?: readonly string[];
}

/** A number as the list shows a value the reader wrote: four significant digits. */
export function shownNumber(v: number): string {
  return Number.isFinite(v) ? String(Number(v.toPrecision(4))).replace('-', '−') : '';
}

/**
 * The bare names: those `scope` holds, then the library's `functions` and
 * constants, without the ones a name in scope hides. `about` says what a
 * cell's value is and its value now.
 */
export function nameItems(
  scope: readonly ScopeNameLike[],
  library: readonly CompletionItem[],
  about: (name: ScopeNameLike) => { description: string; value: string }
): CompletionItem[] {
  const own: CompletionItem[] = [];
  const axes: CompletionItem[] = [];
  for (const n of scope) {
    const { name } = n;
    const item = (group: string, description: string, value = '') => ({
      name,
      group,
      description,
      value,
    });
    switch (n.kind) {
      case 'axis':
        axes.push(item(NAME_GROUPS.axes, 'an axis of the view'));
        break;
      case 'complex':
        axes.push(item(NAME_GROUPS.axes, "the view's point as a complex number"));
        break;
      case 'parameter':
        own.push(item(NAME_GROUPS.own, 'a parameter here'));
        break;
      case 'function': {
        const params = (n.params ?? []).join(', ');
        own.push({
          ...item(NAME_GROUPS.own, `a function of ${params}`, `${name}(${params})`),
          call: true,
        });
        break;
      }
      case 'value': {
        const { description, value } = about(n);
        own.push(item(NAME_GROUPS.own, description, value));
      }
    }
  }
  const taken = new Set(scope.map(n => n.name));
  return [...own, ...axes, ...library.filter(i => !taken.has(i.name))];
}

/** A name being typed: where it starts, and what is typed of it so far. */
export interface CompletionQuery {
  from: number;
  /** After the sigil, for an `@` name. */
  prefix: string;
  /** Written with `@`. */
  system: boolean;
}

/**
 * The name being typed at `caret`. Null when the caret is not at the end
 * of one: inside a word, or after a number or a property's dot.
 */
export function completionQuery(text: string, caret: number): CompletionQuery | null {
  const m = /(@?)([A-Za-z0-9_]*)$/.exec(text.slice(0, caret))!;
  const [word, sigil, prefix] = m;
  if (word === '' || /^[0-9]/.test(word) || /[A-Za-z0-9_]/.test(text[caret] ?? '')) return null;
  const before = text.slice(0, m.index);
  // `0..n` ends a range; `u.n` and `1.n` do not start a name.
  if (/[A-Za-z0-9_@]$/.test(before) || /(^|[^.])\.$/.test(before)) return null;
  return { from: m.index, prefix, system: sigil !== '' };
}

/**
 * The items a query lists, in their groups' order, and the one to choose
 * first. An `@` name, and a word of one letter, match by their start, and
 * one letter lists no function or constant; a longer word also matches
 * inside a name, after the names that start with it. Empty when all that
 * matches is the word itself: there is nothing to complete.
 */
export function matchingItems(
  items: readonly CompletionItem[],
  query: Pick<CompletionQuery, 'prefix' | 'system'>
): { items: CompletionItem[]; first: number } {
  const p = query.prefix.toLowerCase();
  const at = (i: CompletionItem) =>
    (query.system ? i.name.slice(1) : i.name).toLowerCase().indexOf(p);
  const brief = !query.system && p.length < 2;
  const library: readonly string[] = [NAME_GROUPS.functions, NAME_GROUPS.constants];
  const matches: CompletionItem[] = [];
  for (const group of new Set(items.map(i => i.group))) {
    if (brief && library.includes(group)) continue;
    const own = items.filter(i => i.group === group);
    matches.push(...own.filter(i => at(i) === 0));
    if (!brief && !query.system) matches.push(...own.filter(i => at(i) > 0));
  }
  if (matches.length === 1 && isWritten(matches[0], query)) return { items: [], first: 0 };
  const exact = matches.findIndex(i => i.name === query.prefix);
  const first = exact >= 0 ? exact : matches.findIndex(i => at(i) === 0);
  return { items: matches, first: Math.max(0, first) };
}

/** Whether `item` is already written whole: a function's parentheses are still to come. */
function isWritten(item: CompletionItem, query: Pick<CompletionQuery, 'prefix' | 'system'>) {
  return !item.call && item.name === (query.system ? '@' : '') + query.prefix;
}

/** Whether every bracket of `text` outside its strings is closed. */
export function balanced(text: string): boolean {
  let depth = 0;
  for (const c of text.replace(/'(\\.|[^'\\])*'|"(\\.|[^"\\])*"/g, '')) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth < 0) return false;
  }
  return depth === 0;
}

/** A field the list completes in. */
export interface CompletionTarget {
  el: HTMLElement;
  text(): string;
  /** The caret's offset in `text()`, or null with no collapsed selection in the field. */
  caret(): number | null;
  /** Replace `[from, to)` with `text`, leave the caret after it, and fire `input`. */
  replace(from: number, to: number, text: string): void;
  moveCaret(to: number): void;
}

/** An `<input>` or `<textarea>` as a target. */
export function fieldTarget(el: HTMLInputElement | HTMLTextAreaElement): CompletionTarget {
  return {
    el,
    text: () => el.value,
    caret: () =>
      el.selectionStart !== null && el.selectionStart === el.selectionEnd
        ? el.selectionStart
        : null,
    replace(from, to, text) {
      el.focus();
      el.setSelectionRange(from, to);
      // `insertText` keeps the field's undo; `setRangeText` where it is gone.
      const done = el.ownerDocument.execCommand?.('insertText', false, text);
      if (!done) {
        el.setRangeText(text, from, to, 'end');
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    moveCaret: to => el.setSelectionRange(to, to),
  };
}

/** The text nodes under `root`, in order. */
function textNodes(root: Node): Text[] {
  const out: Text[] = [];
  const walk = root.ownerDocument!.createTreeWalker(root, 4 /* SHOW_TEXT */);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) out.push(n as Text);
  return out;
}

/** The node and offset at character `at` of `root`'s text. */
function pointAt(root: Node, at: number): [Node, number] {
  let before = 0;
  for (const t of textNodes(root)) {
    if (at <= before + t.data.length) return [t, at - before];
    before += t.data.length;
  }
  return [root, root.childNodes.length];
}

/** An editable block (`contenteditable`) as a target. */
export function editableTarget(el: HTMLElement): CompletionTarget {
  const doc = el.ownerDocument;
  return {
    el,
    text: () => el.textContent ?? '',
    caret() {
      const sel = doc.getSelection();
      if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
      const r = sel.getRangeAt(0);
      if (!el.contains(r.startContainer)) return null;
      const before = doc.createRange();
      before.selectNodeContents(el);
      before.setEnd(r.startContainer, r.startOffset);
      return before.toString().length;
    },
    replace(from, to, text) {
      const sel = doc.getSelection();
      if (!sel) return;
      const range = doc.createRange();
      range.setStart(...pointAt(el, from));
      range.setEnd(...pointAt(el, to));
      sel.removeAllRanges();
      sel.addRange(range);
      const done = doc.execCommand?.('insertText', false, text);
      if (!done) {
        range.deleteContents();
        range.insertNode(doc.createTextNode(text));
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    },
    moveCaret: to => doc.getSelection()?.collapse(...pointAt(el, to)),
  };
}

/** The items for a name being typed in `text`; none where no name is read. */
export type CompletionItems = (query: CompletionQuery, text: string) => readonly CompletionItem[];

/**
 * Open the list on `target` while a name is typed, with `items` filtered
 * by what is typed. Returns a function that removes the list and its
 * listeners.
 */
export function attachCompletion(target: CompletionTarget, items: CompletionItems): () => void {
  const { el } = target;
  const doc = el.ownerDocument;
  let box: HTMLElement | null = null;
  let shown: CompletionItem[] = [];
  let chosen = 0;
  let query: CompletionQuery | null = null;
  /** An arrow key chose the item, so Enter means it. */
  let picked = false;
  /** The list is writing to the field: that is not typing. */
  let inserting = false;
  /** Closing parentheses the list wrote that have not been typed over. */
  let closers = 0;

  const close = () => {
    box?.remove();
    box = null;
    shown = [];
    query = null;
    el.removeAttribute('aria-activedescendant');
    el.setAttribute('aria-expanded', 'false');
  };

  const insert = (item: CompletionItem) => {
    const caret = target.caret();
    if (!query || caret === null) return close();
    const { from } = query;
    close();
    // Before a call's own parentheses, only the name is missing.
    const called = item.call && target.text()[caret] === '(';
    inserting = true;
    target.replace(from, caret, item.call && !called ? `${item.name}()` : item.name);
    inserting = false;
    if (!item.call) return;
    target.moveCaret(from + item.name.length + 1);
    if (!called) closers++;
  };

  const render = () => {
    if (!box) {
      box = doc.createElement('div');
      box.className = 'at-list';
      box.setAttribute('role', 'listbox');
      // A press on a heading or the scroll bar leaves the field focused.
      box.addEventListener('mousedown', e => e.preventDefault());
      box.id = `at-list-${Math.random().toString(36).slice(2, 8)}`;
      el.setAttribute('aria-controls', box.id);
      doc.body.append(box);
    }
    const rect = el.getBoundingClientRect();
    const win = doc.defaultView;
    box.replaceChildren();
    const rows = doc.createElement('div');
    rows.className = 'at-rows';
    box.append(rows);
    let group = '';
    shown.forEach((item, k) => {
      if (item.group !== group) {
        group = item.group;
        const head = doc.createElement('div');
        head.className = 'at-group';
        head.textContent = group;
        rows.append(head);
      }
      const row = doc.createElement('div');
      row.className = k === chosen ? 'at-item chosen' : 'at-item';
      row.id = `${box!.id}-${k}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(k === chosen));
      const name = doc.createElement('code');
      name.className = item.name.startsWith('@') ? 'at-name hl-system' : 'at-name';
      name.textContent = item.name;
      const what = doc.createElement('span');
      what.className = 'at-description';
      what.textContent = item.description;
      const value = doc.createElement('span');
      value.className = 'at-value';
      value.textContent = item.value;
      row.append(name, what, value);
      // Before the field blurs, so the caret is still where it was.
      row.addEventListener('mousedown', e => {
        e.preventDefault();
        insert(item);
      });
      rows.append(row);
    });
    // The chosen name in full: what it is, every call, its reference.
    const item = shown[chosen];
    if (item) {
      const detail = doc.createElement('div');
      detail.className = 'at-detail';
      const calls = item.calls ?? (item.call && item.value ? [item.value] : []);
      for (const call of calls) {
        const code = doc.createElement('code');
        code.className = 'at-call';
        code.textContent = call;
        detail.append(code);
      }
      const what = doc.createElement('p');
      what.textContent = item.description;
      detail.append(what);
      if (item.href) {
        const link = doc.createElement('a');
        link.className = 'at-link';
        link.href = item.href;
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = `${item.name} in the function reference ↗`;
        detail.append(link);
      }
      box.append(detail);
    }
    const foot = doc.createElement('div');
    foot.className = 'at-foot';
    foot.textContent = '↑↓ choose   Tab insert   Esc close';
    box.append(foot);
    // Under the field, or over it where the window ends first.
    const height = box.offsetHeight + 4;
    const under = rect.bottom + height <= (win?.innerHeight ?? Infinity) || rect.top < height;
    // Inside the window: a field near its right edge opens the list leftward.
    const right = (win?.innerWidth ?? Infinity) - box.offsetWidth - 8;
    box.style.left = `${Math.max(8, Math.min(rect.left, right)) + (win?.scrollX ?? 0)}px`;
    box.style.top = `${(under ? rect.bottom + 4 : rect.top - height) + (win?.scrollY ?? 0)}px`;
    rows.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' });
    el.setAttribute('aria-expanded', 'true');
    el.setAttribute('aria-activedescendant', `${box.id}-${chosen}`);
  };

  const update = () => {
    if (inserting) return;
    const caret = target.caret();
    const text = target.text();
    query = caret === null ? null : completionQuery(text, caret);
    if (!query) return close();
    const next = matchingItems(items(query, text), query);
    if (next.items.length === 0) return close();
    chosen = next.first;
    picked = false;
    shown = next.items;
    render();
  };

  const onKey = (e: KeyboardEvent) => {
    // The parenthesis a function was inserted with is typed over, not doubled.
    if (e.key === ')' && closers > 0) {
      const caret = target.caret();
      const text = target.text();
      if (caret !== null && text[caret] === ')' && balanced(text)) {
        e.preventDefault();
        closers--;
        close();
        target.moveCaret(caret + 1);
        return;
      }
    }
    if (!box || !query || shown.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      chosen = (chosen + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
      picked = true;
      render();
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      // Shift+Enter and Alt+Enter are the field's, and Shift+Tab leaves it.
      if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return close();
      // A name typed whole needs nothing inserted: the key is the field's.
      if (!picked && isWritten(shown[chosen], query)) return close();
      e.preventDefault();
      e.stopImmediatePropagation();
      insert(shown[chosen]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  const onInput = () => update();
  const onBlur = () => {
    closers = 0;
    close();
  };

  el.setAttribute('aria-autocomplete', 'list');
  el.setAttribute('aria-expanded', 'false');
  // Capture, so the list's keys come before the field's own Enter.
  el.addEventListener('keydown', onKey, true);
  el.addEventListener('input', onInput);
  el.addEventListener('blur', onBlur);
  return () => {
    close();
    el.removeEventListener('keydown', onKey, true);
    el.removeEventListener('input', onInput);
    el.removeEventListener('blur', onBlur);
  };
}
