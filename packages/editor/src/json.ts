/**
 * The JSON text-box editor (D23, D24): a text area whose only output is
 * a definition. It knows nothing about the viewer or `@versiera/*`;
 * a page wires `onChange` to the viewer's `set`.
 *
 * Given a `highlight` function (ticket 2128) the text is drawn colored:
 * a layer of highlighted HTML lies over the text area's padding box,
 * with the same font, padding, tab width and no wrapping, moved with
 * the text area's scroll position. The text area stays the plain text
 * box the keyboard and assistive technology use; only its glyphs are
 * transparent. The layer takes no pointer events and is `aria-hidden`.
 */
import { createPainter } from './code.js';

/** Where a parse failed, 1-based. */
export interface ParseError {
  message: string;
  line: number;
  column: number;
}

export type EditorResult = { definition: unknown } | { error: ParseError };

export interface MountOptions {
  /** Initial text. */
  value?: string;
  /** Debounce before parsing, in ms. Default 250. */
  debounce?: number;
  /** Spaces inserted by Tab. Default 2. */
  tabSize?: number;
  /**
   * Text to highlighted HTML (every character of the text, escaped, in
   * order, as `highlight.ts` gives it). Omitted, the text is plain.
   */
  highlight?: (text: string) => string;
}

export interface JsonEditor {
  /** Subscribe to parse results; returns an unsubscribe function. */
  onChange(cb: (result: EditorResult) => void): () => void;
  /** Replace the text and emit a parse result immediately. */
  setValue(text: string): void;
  /** Remove the text area and stop emitting. */
  destroy(): void;
  readonly textarea: HTMLTextAreaElement;
}

/**
 * Parse editor text as JSON. On failure the error carries a line and
 * column computed here rather than read from the engine's message,
 * whose format differs between browsers (Safari gives no position).
 */
export function parseDefinition(text: string): EditorResult {
  try {
    return { definition: JSON.parse(text) };
  } catch (e) {
    const found = locateJsonError(text);
    const offset = found?.offset ?? text.length;
    const message = found?.message ?? (e instanceof Error ? e.message : String(e));
    return { error: { message, ...lineColumn(text, offset) } };
  }
}

/** 1-based line and column of a character offset. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, column: offset - lineStart + 1 };
}

/**
 * Text after inserting `tabSize` spaces in place of the selection
 * [start, end), and where the caret lands.
 */
export function insertTab(
  text: string,
  start: number,
  end: number,
  tabSize = 2
): { text: string; caret: number } {
  const spaces = ' '.repeat(tabSize);
  return { text: text.slice(0, start) + spaces + text.slice(end), caret: start + tabSize };
}

class JsonSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number
  ) {
    super(message);
  }
}

/**
 * A strict JSON (RFC 8259) scanner used only to find where a parse
 * failed. Returns null if it finds no error.
 */
function locateJsonError(text: string): { message: string; offset: number } | null {
  let i = 0;
  const fail = (message: string): never => {
    throw new JsonSyntaxError(message, i);
  };
  const describe = () => (i >= text.length ? 'end of input' : `'${text[i]}'`);
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i])) i++;
  };
  const literal = (word: string) => {
    for (const ch of word) {
      if (text[i] !== ch) fail(`Unexpected ${describe()}`);
      i++;
    }
  };
  const string = () => {
    i++; // opening quote
    for (;;) {
      if (i >= text.length) fail('Unterminated string');
      const ch = text[i];
      if (ch === '"') {
        i++;
        return;
      }
      if (ch < ' ') fail('Control character in string');
      if (ch === '\\') {
        i++;
        const esc = text[i];
        if (esc === 'u') {
          i++;
          for (let k = 0; k < 4; k++, i++) {
            if (!/[0-9a-fA-F]/.test(text[i] ?? '')) fail('Invalid \\u escape');
          }
          continue;
        }
        if (esc === undefined || !'"\\/bfnrt'.includes(esc)) fail('Invalid escape');
      }
      i++;
    }
  };
  const digits = () => {
    const s = i;
    while (/[0-9]/.test(text[i] ?? '')) i++;
    if (i === s) fail(`Expected a digit, got ${describe()}`);
  };
  const number = () => {
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else digits();
    if (text[i] === '.') {
      i++;
      digits();
    }
    if (text[i] === 'e' || text[i] === 'E') {
      i++;
      if (text[i] === '+' || text[i] === '-') i++;
      digits();
    }
  };
  const value = (): void => {
    ws();
    const ch = text[i];
    if (ch === '{') {
      i++;
      ws();
      if (text[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a double-quoted property name, got ${describe()}`);
        string();
        ws();
        if (text[i] !== ':') fail(`Expected ':' after property name, got ${describe()}`);
        i++;
        value();
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return;
        }
        fail(`Expected ',' or '}', got ${describe()}`);
      }
    }
    if (ch === '[') {
      i++;
      ws();
      if (text[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return;
        }
        fail(`Expected ',' or ']', got ${describe()}`);
      }
    }
    if (ch === '"') return string();
    if (ch === 't') return literal('true');
    if (ch === 'f') return literal('false');
    if (ch === 'n') return literal('null');
    if (ch === '-' || /[0-9]/.test(ch ?? '')) return number();
    fail(`Unexpected ${describe()}`);
  };

  try {
    value();
    ws();
    if (i < text.length) fail(`Unexpected ${describe()} after JSON value`);
    return null;
  } catch (e) {
    if (e instanceof JsonSyntaxError) return { message: e.message, offset: e.offset };
    throw e;
  }
}

/** The text area's font family; the highlighted layer uses the same. */
const MONOSPACE = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** Mount a monospace, resizable JSON text area into `el`. */
export function mountJsonEditor(el: HTMLElement, options: MountOptions = {}): JsonEditor {
  const { value = '', debounce = 250, tabSize = 2, highlight } = options;
  const doc = el.ownerDocument;
  const textarea = doc.createElement('textarea');
  textarea.className = 'json-input';
  textarea.value = value;
  textarea.spellcheck = false;
  textarea.setAttribute('autocapitalize', 'off');
  textarea.setAttribute('autocomplete', 'off');
  textarea.setAttribute('aria-label', 'Plot definition (JSON)');
  Object.assign(textarea.style, {
    fontFamily: MONOSPACE,
    resize: 'both',
    tabSize: String(tabSize),
    whiteSpace: 'pre',
    boxSizing: 'border-box',
    width: '100%',
    minHeight: '12em',
  });
  const colored = highlight ? createLayer(textarea, highlight, tabSize) : null;
  el.appendChild(colored?.box ?? textarea);

  const listeners = new Set<(result: EditorResult) => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const emit = () => {
    timer = undefined;
    const result = parseDefinition(textarea.value);
    for (const cb of listeners) cb(result);
  };
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(emit, debounce);
  };
  const onInput = () => {
    colored?.render();
    schedule();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const next = insertTab(textarea.value, textarea.selectionStart, textarea.selectionEnd, tabSize);
    textarea.value = next.text;
    textarea.setSelectionRange(next.caret, next.caret);
    onInput();
  };

  textarea.addEventListener('input', onInput);
  textarea.addEventListener('keydown', onKeyDown);

  return {
    textarea,
    onChange(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    setValue(text) {
      textarea.value = text;
      colored?.render();
      if (timer !== undefined) clearTimeout(timer);
      emit();
    },
    destroy() {
      if (timer !== undefined) clearTimeout(timer);
      listeners.clear();
      textarea.removeEventListener('input', onInput);
      textarea.removeEventListener('keydown', onKeyDown);
      colored?.destroy();
      textarea.remove();
    },
  };
}

/**
 * The highlighted layer over `textarea` (ticket 2128). `box` holds the
 * two and takes the text area's place in the page: it is a flex row, so
 * the text area keeps the width, height and flex sizing its page's
 * styles give it. The layer covers the text area's padding box (inside
 * its border and scrollbars), has its padding, and shows the text moved
 * by the text area's scroll offsets.
 *
 * The layer is one text node colored with the CSS Custom Highlight API
 * (`::highlight(hl-…)` in `style.css`), not a `<span>` per token: an
 * inline box per token rounds each token's position to the layout's
 * unit, and over a long line of many tokens the layer drifts from the
 * text area's single run by a pixel or two. A browser without the API
 * gets no layer: the text area as it was, plain.
 */
function createLayer(
  textarea: HTMLTextAreaElement,
  highlight: (text: string) => string,
  tabSize: number
): { box: HTMLElement; render(): void; destroy(): void } | null {
  const doc = textarea.ownerDocument;
  const painter = createPainter(textarea, highlight);
  if (!painter) return null;
  const win = doc.defaultView!;
  const box = doc.createElement('div');
  box.className = 'json-text';
  const layer = doc.createElement('div');
  layer.className = 'json-layer';
  layer.setAttribute('aria-hidden', 'true');
  const pre = doc.createElement('pre');
  Object.assign(pre.style, { fontFamily: MONOSPACE, tabSize: String(tabSize) });
  const node = doc.createTextNode('');
  pre.appendChild(node);
  layer.appendChild(pre);
  textarea.setAttribute('wrap', 'off');
  box.append(textarea, layer);

  let frame: number | undefined;
  const draw = () => {
    frame = undefined;
    const text = textarea.value;
    // A final newline gets a line of its own, as in the text area.
    node.data = text + (text.endsWith('\n') ? ' ' : '');
    painter.paint([node]);
    place();
  };
  /**
   * Draw on the next frame, before it is painted: the keys and pastes of
   * one frame are highlighted once, so a long definition does not make
   * typing lag (ticket 2128).
   */
  const render = () => {
    if (frame === undefined) frame = win.requestAnimationFrame(draw);
  };
  const scroll = () => {
    pre.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
  };
  /** The layer over the text area's padding box, with its padding. */
  const place = () => {
    Object.assign(layer.style, {
      left: `${textarea.offsetLeft + textarea.clientLeft}px`,
      top: `${textarea.offsetTop + textarea.clientTop}px`,
      width: `${textarea.clientWidth}px`,
      height: `${textarea.clientHeight}px`,
    });
    // The font is the stylesheet's (`.editor .json-layer pre`), so the
    // reader's text size moves both at once; the padding is in pixels.
    pre.style.padding = win.getComputedStyle(textarea).padding;
    scroll();
  };
  // The text area's content box shrinks when a scrollbar appears, and
  // its size changes with the page, the reader's text size and a drag of
  // its resize handle: each moves or resizes the layer.
  const observer = new win.ResizeObserver(() => place());
  observer.observe(textarea);
  textarea.addEventListener('scroll', scroll);
  draw();
  return {
    box,
    render,
    destroy() {
      if (frame !== undefined) win.cancelAnimationFrame(frame);
      observer.disconnect();
      textarea.removeEventListener('scroll', scroll);
      painter.clear();
      box.remove();
    },
  };
}
