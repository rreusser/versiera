/**
 * An expression shown as code in an editor (ticket 2520): laid out over
 * lines to a width, its constant colors found so each can have a chip,
 * and painted as a fenced block is. Like the other `editor-*.ts` files it
 * imports nothing from `@versiera/*`; the page passes the highlighter.
 *
 * The layout is the view's alone. `layOut` adds line breaks after a
 * bracket or a comma, and `oneLine` takes them out again, so what is
 * written to the definition is one line.
 */

// ---- the layout ----

const OPEN = '([{';
const CLOSE = ')]}';

/**
 * The offset after the string that starts at `at`, or the text's end. A
 * string inside one of its `${…}` may use the same quote (ticket 2862).
 */
function stringEnd(text: string, at: number): number {
  /** What is open, innermost last: a string by its quote, or a brace of a `${…}`. */
  const open = [text[at]];
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i];
    const top = open.at(-1);
    if (top === '{') {
      if (c === '{' || c === "'" || c === '"') open.push(c);
      else if (c === '}') open.pop();
    } else if (c === '\\') i++;
    else if (c === top) open.pop();
    else if (c === '$' && text[i + 1] === '{') open.push(text[++i]);
    if (open.length === 0) return i + 1;
  }
  return text.length;
}

/**
 * `text` on one line: each line break, with the spaces round it, is
 * nothing inside a bracket's edge and a space elsewhere. A string keeps
 * what it holds.
 */
export function oneLine(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const end = stringEnd(text, i);
      out += text.slice(i, end);
      i = end;
      continue;
    }
    const space = /^\s+/.exec(text.slice(i))?.[0];
    if (space === undefined) {
      out += c;
      i++;
      continue;
    }
    i += space.length;
    if (!/[\n\r]/.test(space)) out += space;
    else if (
      out !== '' &&
      i < text.length &&
      !OPEN.includes(out.at(-1)!) &&
      !/[)\]},]/.test(text[i])
    )
      out += ' ';
  }
  return out;
}

/** What to put in place of `[start, end)` for a new line, and where the caret goes in it. */
export interface NewLine {
  start: number;
  end: number;
  insert: string;
  /** The caret's offset in `insert`. */
  caret: number;
}

/**
 * Enter in a statement, with `[from, to)` selected (ticket 2869): the new
 * line is indented as the one it is typed in, and two spaces more after an
 * open bracket. Between a bracket and its close, the close goes on a line
 * of its own. Spaces at the break go, so none is left at a line's end.
 */
export function newLineAt(text: string, from: number, to: number): NewLine {
  const lineStart = text.lastIndexOf('\n', from - 1) + 1;
  const indent = /^ */.exec(text.slice(lineStart, from))![0];
  let start = from;
  while (start > lineStart && text[start - 1] === ' ') start--;
  let end = to;
  while (text[end] === ' ') end++;
  const opens = start > lineStart ? OPEN.indexOf(text[start - 1]) : -1;
  const insert = `\n${indent}${opens < 0 ? '' : '  '}`;
  const between = opens >= 0 && text[end] === CLOSE[opens];
  return { start, end, insert: between ? `${insert}\n${indent}` : insert, caret: insert.length };
}

/** A bracketed group: offsets of its brackets, and of each argument between them. */
interface Group {
  open: number;
  close: number;
  args: [start: number, end: number][];
}

/** The outermost groups of `text` between two offsets, or null when its brackets do not match. */
function groupsIn(text: string, from: number, to: number): Group[] | null {
  const out: Group[] = [];
  const stack: string[] = [];
  let group: Group | null = null;
  let arg = 0;
  const endArg = (at: number) => {
    let [a, b] = [arg, at];
    while (a < b && text[a] === ' ') a++;
    while (b > a && text[b - 1] === ' ') b--;
    group?.args.push([a, b]);
    arg = at + 1;
  };
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i = stringEnd(text, i) - 1;
      if (i >= to) return null;
    } else if (OPEN.includes(c)) {
      stack.push(CLOSE[OPEN.indexOf(c)]);
      if (stack.length === 1) {
        group = { open: i, close: i, args: [] };
        arg = i + 1;
      }
    } else if (CLOSE.includes(c)) {
      if (stack.pop() !== c) return null;
      if (stack.length === 0 && group) {
        endArg(i);
        group.close = i;
        out.push(group);
        group = null;
      }
    } else if (c === ',' && stack.length === 1) endArg(i);
  }
  return stack.length === 0 ? out : null;
}

/** Something drawn in the text that takes room: a chip before the character at `at`. */
export interface Inset {
  at: number;
  /** Its width in characters. */
  columns: number;
}

/**
 * `text` (one line) broken over lines so that each is at most `columns`
 * wide where its brackets and commas allow. A call that does not fit has
 * its arguments on a line of their own, or a line each; one whose first
 * argument is a call of the same function is a chain, which would march
 * off to the right, so it has a line per level instead, and what does not
 * fit on that is set in under it:
 *
 *     interpolateSRGB(interpolateSRGB(
 *       a,
 *       b, t),
 *       c, u)
 *
 * Text whose brackets do not match comes back as it is.
 */
export function layOut(text: string, columns: number, insets: readonly Inset[] = []): string {
  if (/[\n\r]/.test(text) || groupsIn(text, 0, text.length) === null) return text;
  const width = (a: number, b: number) =>
    insets.reduce((n, i) => (i.at >= a && i.at < b ? n + i.columns : n), b - a);
  let out = '';
  let column = 0;
  const put = (a: number, b: number) => {
    out += text.slice(a, b);
    column += width(a, b);
  };
  const literal = (s: string) => {
    out += s;
    column += s.length;
  };
  const newLine = (indent: number) => {
    out += `\n${' '.repeat(indent)}`;
    column = indent;
  };
  /** The name right before a group's `(`, as offsets; empty for a plain bracket. */
  const nameOf = (g: Group, from: number): [number, number] => {
    let a = g.open;
    if (text[g.open] === '(') while (a > from && /\w/.test(text[a - 1])) a--;
    return [a, g.open];
  };

  /** Write `[a, b)`, with `after` columns to come on its last line. */
  const write = (a: number, b: number, indent: number, after: number): void => {
    if (column + width(a, b) + after <= columns) return put(a, b);
    const groups = groupsIn(text, a, b) ?? [];
    let at = a;
    groups.forEach((g, k) => {
      const last = k === groups.length - 1;
      put(at, g.open);
      at = g.close + 1;
      // What must stay on the group's last line: up to the next group, or the end.
      const tail = last ? width(at, b) + after : 0;
      if (column + width(g.open, at) + tail <= columns || g.args.every(([s, e]) => s === e))
        put(g.open, at);
      else breakGroup(g, nameOf(g, a), indent, tail);
    });
    put(at, b);
  };

  const breakGroup = (g: Group, name: [number, number], indent: number, after: number): void => {
    const inner = indent + 2;
    const levels = chain(g, name);
    if (levels.length === 1) {
      put(g.open, g.open + 1);
      const joined = g.args.reduce((n, [a, b]) => n + width(a, b) + 2, -2);
      const together = inner + joined <= columns;
      g.args.forEach(([a, b], i) => {
        if (i === 0 || !together) newLine(inner);
        else literal(' ');
        write(a, b, inner, 1);
        if (i < g.args.length - 1) literal(',');
      });
      newLine(indent);
      put(g.close, g.close + 1);
      return;
    }
    // The chain's heads, as many to a line as fit.
    const head = width(name[0], name[1]) + 1;
    levels.forEach((level, i) => {
      if (i > 0) {
        if (column + head > columns) newLine(indent);
        put(name[0], name[1]);
      }
      put(level.open, level.open + 1);
    });
    // Innermost first: its first argument, then each level's others.
    for (let i = levels.length - 1; i >= 0; i--) {
      const { args } = levels[i];
      if (i === levels.length - 1) {
        newLine(inner);
        write(...args[0], inner, 1);
      }
      literal(',');
      args.slice(1).forEach(([a, b], k) => {
        const end = k === args.length - 2 ? 1 + (i > 0 ? 1 : after) : 1;
        if (k > 0) literal(',');
        const under = k > 0 ? inner + 2 : inner;
        if (k > 0 && column + 1 + width(a, b) + end <= columns) literal(' ');
        else newLine(under);
        write(a, b, under, end);
      });
      literal(')');
    }
  };

  /** `g` and the calls of the same function nested as its first argument, outermost first. */
  const chain = (g: Group, [a, b]: [number, number]): Group[] => {
    const out = [g];
    const name = text.slice(a, b);
    while (name !== '') {
      const { args } = out[out.length - 1];
      const [s, e] = args[0];
      if (args.length < 2 || text.slice(s, s + name.length) !== name) break;
      const inner = groupsIn(text, s, e)?.[0];
      if (!inner || inner.open !== s + name.length || inner.close !== e - 1) break;
      if (inner.args.length < 2) break;
      out.push(inner);
    }
    return out;
  };

  write(0, text.length, 0, 0);
  return out;
}

// ---- the colors ----

/** A constant color in an expression's text. */
export interface ColorCall {
  /** `color('#e0482b')`, or a call of numbers: `rgb(0.9, 0.5, 0.2)`. */
  fn: 'color' | 'rgb' | 'hsl' | 'oklch';
  /** Half-open offsets of the call. */
  start: number;
  end: number;
  /** The color in CSS, for the page's `parseColor`. */
  css: string;
}

const NUM = String.raw`\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*`;
const COLOR_CALL = new RegExp(
  String.raw`(color)\s*\(\s*(?:'([^'\\{]*)'|"([^"\\{]*)")\s*\)|` +
    String.raw`(rgb|hsl|oklch)\s*\(${NUM},${NUM},${NUM}(?:,${NUM})?\)`,
  'y'
);

/**
 * Every constant color in `text`, in order: `color` of a string, and
 * `rgb`, `hsl` and `oklch` of plain numbers. A color that depends on
 * anything has none.
 */
export function colorCalls(text: string): ColorCall[] {
  const out: ColorCall[] = [];
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '"' || c === "'") {
      i = stringEnd(text, i);
      continue;
    }
    if (!/[A-Za-z_]/.test(c)) {
      i++;
      continue;
    }
    COLOR_CALL.lastIndex = i;
    const m = COLOR_CALL.exec(text);
    if (!m) {
      i += /^\w+/.exec(text.slice(i))![0].length;
      continue;
    }
    const start = i;
    i += m[0].length;
    if (m[1]) {
      out.push({ fn: 'color', start, end: i, css: m[2] ?? m[3] });
      continue;
    }
    const [a, b, d] = [m[5], m[6], m[7]].map(Number);
    const alpha = m[8] === undefined ? '' : ` / ${Number(m[8])}`;
    const fn = m[4] as ColorCall['fn'];
    const css =
      fn === 'rgb'
        ? `color(srgb ${a} ${b} ${d}${alpha})`
        : fn === 'hsl'
          ? `hsl(${a} ${b * 100}% ${d * 100}%${alpha})`
          : `oklch(${a} ${b} ${d}${alpha})`;
    out.push({ fn, start, end: i, css });
  }
  return out;
}

/**
 * `text` with the color at `call` made `hex` (`#rrggbb`, or `#rrggbbaa`):
 * the string inside `color('…')`, else a call of `rgb`, to three places,
 * since a picker gives sRGB.
 */
export function withColor(text: string, call: ColorCall, hex: string): string {
  let next: string;
  if (call.fn === 'color') {
    const quote = /['"]/.exec(text.slice(call.start, call.end))?.[0] ?? "'";
    next = `color(${quote}${hex}${quote})`;
  } else {
    const channels = (hex.slice(1).match(/../g) ?? []).map(h =>
      String(Math.round((parseInt(h, 16) / 255) * 1000) / 1000)
    );
    next = `rgb(${channels.join(', ')})`;
  }
  return text.slice(0, call.start) + next + text.slice(call.end);
}

// ---- the paint ----

/** A colored run of a text: half-open offsets and the highlight's name, `hl-…`. */
export interface ColoredRun {
  start: number;
  end: number;
  name: string;
}

/** The four escapes `highlight.ts`'s `escapeHtml` writes, undone. */
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"' };
const unescape = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot);/g, (_, e: string) => ENTITIES[e]);

/**
 * The colored runs of highlighted HTML as `highlight.ts` writes it
 * (escaped text and `<span class="hl-…">` around a token), and its
 * text. Text outside such a span is not a run; another tag is dropped.
 */
export function coloredRuns(html: string): { text: string; runs: ColoredRun[] } {
  const runs: ColoredRun[] = [];
  let text = '';
  for (const m of html.matchAll(/<span class="(hl-[a-z]+)">([^<]*)<\/span>|([^<]+)|<[^>]*>?/g)) {
    if (m[1] !== undefined) {
      const token = unescape(m[2]);
      if (token.length > 0)
        runs.push({ start: text.length, end: text.length + token.length, name: m[1] });
      text += token;
    } else if (m[3] !== undefined) {
      text += unescape(m[3]);
    }
  }
  return { text, runs };
}

/** The structural types of the CSS Custom Highlight API, which the DOM lib may not have. */
interface HighlightLike {
  add(range: AbstractRange): unknown;
  delete(range: AbstractRange): unknown;
}
interface HighlightRegistryLike {
  get(name: string): HighlightLike | undefined;
  set(name: string, highlight: HighlightLike): unknown;
}

interface HighlightApi {
  registry: HighlightRegistryLike;
  Highlight: new () => HighlightLike;
  StaticRange: typeof StaticRange;
}

/**
 * The document's highlight registry and the constructors it takes, or
 * null where the browser has no CSS Custom Highlight API.
 */
function highlightApi(doc: Document): HighlightApi | null {
  const win = doc.defaultView as {
    CSS?: { highlights?: HighlightRegistryLike };
    Highlight?: HighlightApi['Highlight'];
    StaticRange?: HighlightApi['StaticRange'];
  } | null;
  const registry = win?.CSS?.highlights;
  const { Highlight, StaticRange } = win ?? {};
  return registry && Highlight && StaticRange ? { registry, Highlight, StaticRange } : null;
}

export interface Painter {
  /**
   * Color the text of `nodes`, in order, as `highlight` colors it, in
   * place of what was painted before. Highlighting that does not give
   * the text back is not painted.
   */
  paint(nodes: readonly Text[]): void;
  clear(): void;
}

/** Every painter with ranges in a registry now. */
const painted = new Set<{ host: Element; clear(): void }>();

/**
 * Colors text nodes without touching them (`::highlight(hl-…)` in
 * `style.css`), so an editable text keeps its caret and its undo. The
 * registry is the document's, shared: a painter takes out only its own
 * ranges, and those of painters whose `host` has left the page, which
 * would keep its text in memory. Null where the browser has no CSS Custom
 * Highlight API, and the text stays plain.
 */
export function createPainter(host: Element, highlight: (text: string) => string): Painter | null {
  const api = highlightApi(host.ownerDocument);
  if (!api) return null;
  let mine: [name: string, range: AbstractRange][] = [];
  const clear = () => {
    for (const [name, range] of mine) api.registry.get(name)?.delete(range);
    mine = [];
    painted.delete(entry);
  };
  const entry = { host, clear };
  return {
    clear,
    paint(nodes) {
      clear();
      for (const other of painted) if (!other.host.isConnected) other.clear();
      painted.add(entry);
      const text = nodes.map(n => n.data).join('');
      const { text: drawn, runs } = coloredRuns(highlight(text));
      if (drawn !== text) return;
      let k = 0;
      let before = 0;
      for (const { start, end, name } of runs) {
        let set = api.registry.get(name);
        if (!set) api.registry.set(name, (set = new api.Highlight()));
        while (before + nodes[k].data.length <= start) before += nodes[k++].data.length;
        // A token over two nodes is a range in each.
        for (
          let i = k, from = before;
          i < nodes.length && from < end;
          from += nodes[i++].data.length
        ) {
          const range = new api.StaticRange({
            startContainer: nodes[i],
            startOffset: Math.max(0, start - from),
            endContainer: nodes[i],
            endOffset: Math.min(nodes[i].data.length, end - from),
          });
          set.add(range);
          mine.push([name, range]);
        }
      }
    },
  };
}

// ---- code in a message ----

/**
 * Text from the library (a diagnostic's message, `describe()`'s reason)
 * writes code in backticks. `setCodeSpans` puts it in `parent` with each
 * span as a `code` element, so a reader sees code, not backticks
 * (ticket 2548).
 */
export function setCodeSpans(parent: HTMLElement, text: string): void {
  parent.replaceChildren();
  appendCodeSpans(parent, text);
}

/** As `setCodeSpans`, after what `parent` already holds. */
export function appendCodeSpans(parent: HTMLElement, text: string): void {
  const doc = parent.ownerDocument;
  text.split(/`([^`]+)`/).forEach((part, i) => {
    if (part === '') return;
    if (i % 2 === 1) {
      const code = doc.createElement('code');
      code.textContent = part;
      parent.append(code);
    } else parent.append(doc.createTextNode(part));
  });
}
