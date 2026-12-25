/**
 * Writing an edited definition back to the markdown it came from (ticket
 * 2257): the dev server's **Save to file** button. Pure functions; the
 * Vite middleware in `vite.config.ts` does the file reads and writes.
 */
import { findBlocks } from './examples/load.js';

/** Where a page's definition lives: a corpus file and, for a guide figure, its block id. */
export interface DefinitionSource {
  /** Its home: a gallery example, a fixture or a guide figure. */
  home: 'examples' | 'fixtures' | 'guide';
  /** The example's or figure's slug. */
  slug: string;
  /** A guide figure's page slug. */
  page?: string;
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The file, relative to the docs package, that holds `source`'s
 * definition, and the block id to look for (a gallery example's block
 * has none: `replaceDefinitionBlock` then takes the file's only one).
 * `null` for a source that names no corpus file: an
 * unknown home or a slug that is not a plain file name.
 */
export function definitionFile(source: DefinitionSource): { file: string; id: string } | null {
  if (!SLUG.test(source.slug)) return null;
  if (source.home === 'examples' || source.home === 'fixtures') {
    return { file: `${source.home}/${source.slug}.md`, id: source.slug };
  }
  if (source.home === 'guide' && source.page !== undefined && SLUG.test(source.page)) {
    return { file: `guide/${source.page}.md`, id: source.slug };
  }
  return null;
}

/**
 * `markdown` with the `json` block for `id` holding `text`: the block
 * whose info string has `id=<id>`, else the file's only `json` block. The
 * fences, frontmatter and prose are kept. Throws when no block matches,
 * or when several do.
 */
export function replaceDefinitionBlock(markdown: string, id: string, text: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const { json } = findBlocks('', lines, 0);
  const byId = json.filter(b => b.attributes.split(/\s+/).includes(`id=${id}`));
  const block = byId.length > 0 ? byId : json.length === 1 ? json : [];
  if (block.length !== 1) {
    throw new Error(
      block.length === 0
        ? `no \`json\` block for \`${id}\` (${json.length} json blocks)`
        : `${block.length} \`json\` blocks for \`${id}\``
    );
  }
  const { open, close } = block[0];
  return [...lines.slice(0, open + 1), ...text.split('\n'), ...lines.slice(close)].join('\n');
}

/** The widest line `formatDefinition` keeps on one line when it can open it. */
const WIDTH = 120;

/** `value` as JSON on one line, with spaces inside braces: `{ "a": [1, 2] }`. */
function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value);
    if (entries.length === 0) return '{}';
    return `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`).join(', ')} }`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * `value` at `indent`, after `prefix` on its line (a key, or nothing) and
 * before `suffix` (a comma, or nothing). One line when it fits in
 * `WIDTH` or opening it would not help (one entry, or none); otherwise
 * one entry per line. `open` forces it open.
 */
function layout(
  value: unknown,
  indent: string,
  prefix: string,
  suffix: string,
  open = false
): string {
  const one = `${indent}${prefix}${inline(value)}${suffix}`;
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === 'object';
  if (!isObject) return one;
  const entries: [string | null, unknown][] = isArray
    ? (value as unknown[]).map(v => [null, v])
    : Object.entries(value as object);
  if (!open && (one.length <= WIDTH || entries.length < 2)) return one;
  const inner = `${indent}  `;
  const body = entries.map(([k, v], i) =>
    layout(
      v,
      inner,
      k === null ? '' : `${JSON.stringify(k)}: `,
      i < entries.length - 1 ? ',' : '',
      k === 'cells'
    )
  );
  const [l, r] = isArray ? ['[', ']'] : ['{', '}'];
  return [`${indent}${prefix}${l}`, ...body, `${indent}${r}${suffix}`].join('\n');
}

/**
 * A definition as the corpus writes it: a top-level key per line, a
 * cell per line, and any line that would run past 120 columns opened
 * one level, recursively. JSON, so it parses back to `definition`, less
 * its `version`: the corpus is rewritten with every change of format,
 * so its definitions are always in the current one and leave it out
 * (D66 V2), though `snapshot()`, which the editor saves, writes it.
 * `keepVersion` keeps it, for a definition from elsewhere (a shared
 * plot, ticket 2631), whose version says how to read it.
 */
export function formatDefinition(definition: unknown, { keepVersion = false } = {}): string {
  if (
    !keepVersion &&
    typeof definition === 'object' &&
    definition !== null &&
    'version' in definition
  ) {
    const { version: _version, ...rest } = definition as Record<string, unknown>;
    definition = rest;
  }
  return layout(definition, '', '', '', true);
}
