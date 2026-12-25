/**
 * Function reference (ticket 0030): every function and constant a cell
 * can use, read from the library's catalog (`catalog()`, ticket 1433)
 * of the registry `Plot` builds by default. The page keeps no list of
 * its own: what it adds is how an operator is written, and each
 * signature's argument types and target coverage, from the registry.
 *
 * The page (ticket 2124) opens on one index of every row, grouped by
 * what a function is for, with a filter and an A–Z order; each row links
 * to an entry of the same parts for every name.
 *
 * Target coverage is shown per signature because partial GPU coverage
 * is normal (D4): a function with no WGSL implementation still runs on
 * the CPU, and the compiler names the missing combination when a GPU
 * strategy needs it.
 *
 * Operators (ticket 0195). Some registered operations are what an
 * operator means: `a + b` is `add`, `a % b` is `mod`. The rule: an
 * operation named in `OPERATOR_FORMS` is listed once, in the Operators
 * section, written the way a cell writes it (`a + b`), with its
 * function name as a second spelling — `add(a, b)` does compile on
 * every target, it is just not how anyone writes a sum. Every other
 * operation is a function. Coverage comes from the same registry data
 * as for functions; for real arguments codegen also emits these
 * natively, and the docs test checks the registry agrees.
 */
import {
  FUNCTION_GROUPS,
  OperationRegistry,
  catalog,
  describeRealDomain,
  isRealSignature,
  languageForm,
  parse,
  toLatex,
  tokenize,
  type CatalogEntry,
  type CompilationTarget,
  type FunctionGroup,
  type FunctionGroupId,
  type MultiTargetLibrary,
  type SampleCell,
} from '@versiera/core';
import { mapColor } from '@versiera/core/color';
import { highlightExpression } from '../highlight.js';
import { renderInlineText, typeset } from '../markdown.js';
import type { Example } from '../examples/load.js';
import type { GuidePage } from '../examples/guide.js';
import { writtenList } from '@versiera/editor';
import { EDITOR_STATE_KEY } from './editor-state.js';
import { save, storage } from './full-bleed.js';
import { formatReference } from './reference-format.js';
import {
  editorHref,
  exampleHref,
  functionsHref,
  guideHref,
  languageSectionHref,
  navigate,
  sectionHref,
} from './routes.js';
import { headingId } from './shell.js';

/** The targets the reference reports, with their column labels. */
export const REFERENCE_TARGETS: readonly { target: CompilationTarget; label: string }[] = [
  { target: 'js-runtime', label: 'JS' },
  { target: 'wgsl', label: 'WGSL' },
];

export interface SignatureEntry {
  argTypes: string[];
  returnType: string;
  /** Targets this signature implements, in `REFERENCE_TARGETS` order. */
  targets: CompilationTarget[];
  /** The library that supplies this signature. */
  library: string;
  /**
   * For a real signature, where its real algorithm is defined (ADR D30
   * §1, ticket 0209): `[0, ∞)`, `|x| ≥ 1`, or `ℝ` when the function is
   * total. Absent for a signature with a complex argument or result.
   */
  realDomain?: string;
  /** The last argument type repeats: `inpolygon(complex, complex, …)` (ticket 0510). */
  variadic?: boolean;
}

export interface FunctionEntry {
  name: string;
  fullName?: string;
  documentation?: string;
  url?: string;
  /**
   * The signatures a call can resolve to. When several libraries
   * register the same argument types, the registry resolves to the
   * highest-priority one, so only that one is listed.
   */
  signatures: SignatureEntry[];
  /** Some signature has a WGSL implementation. */
  gpu: boolean;
}

/**
 * Operations an operator lowers to, keyed by operation name: how a cell
 * writes it, for one or two operands `a`, `b`. The parser turns `%`
 * into a `mod` call; codegen routes `+`, `*`, `/`, `**` and
 * reciprocals through `add`, `multiply`, `divide`, `pow` and `inv`
 * (`tryEmitBinaryOp`, `tryEmitUnaryOp`); `a - b` and `-a` are sums and
 * products with `-1`, which `subtract` and `neg` name.
 */
export const OPERATOR_FORMS: Readonly<Record<string, { symbol: string; form: string }>> = {
  add: { symbol: '+', form: 'a + b' },
  subtract: { symbol: '-', form: 'a - b' },
  neg: { symbol: '-', form: '-a' },
  multiply: { symbol: '*', form: 'a * b' },
  divide: { symbol: '/', form: 'a / b' },
  inv: { symbol: '/', form: '1 / a' },
  mod: { symbol: '%', form: 'a % b' },
  pow: { symbol: '**', form: 'a ** b' },
};

/** One color function on the reference (D40, ticket 1311). */
/** What each kind is for, in the order the reference lists them. */
/**
 * A map's gradient as CSS: 64 stops of `mapColor`, from t = 0 to t = 1.
 */
export function mapGradient(map: string): string {
  const stops: string[] = [];
  for (let i = 0; i < 64; i++) {
    const t = i / 63;
    const c = mapColor(map, t) ?? [0, 0, 0, 1];
    const [r, g, b] = c.map(v => Math.round(v * 255));
    stops.push(`rgb(${r}, ${g}, ${b}) ${(t * 100).toFixed(2)}%`);
  }
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** One fitted call on the reference (D40 C11, ticket 1982). */
export interface OperatorEntry extends FunctionEntry {
  symbol: string;
  /** How a cell writes it, e.g. `a + b`. */
  form: string;
}

export interface ConstantEntry {
  name: string;
  fullName?: string;
  documentation?: string;
  url?: string;
  value: unknown;
  library: string;
}

export interface FunctionReference {
  /** Operations a cell calls by name, sorted by name. */
  functions: FunctionEntry[];
  /** Operations an operator lowers to, in `OPERATOR_FORMS` order. */
  operators: OperatorEntry[];
  constants: ConstantEntry[];
  /** The index at the top of the page (tickets 1368, 2124), by group, in page order. */
  index: IndexRow[];
}

/**
 * Build the reference from `libraries`, registered the way `Plot`
 * registers them, so library priority decides both which signature a
 * call resolves to and whose metadata is shown.
 */
export function buildFunctionReference(
  libraries: readonly MultiTargetLibrary[]
): FunctionReference {
  const registry = new OperationRegistry();
  for (const lib of libraries) registry.registerLibrary(lib);
  // Every function and constant these libraries give a cell, in page order.
  const entries = catalog(registry).filter(
    e => e.available && (e.kind === 'function' || e.kind === 'constant')
  );

  const functions: FunctionEntry[] = [];
  const operators: OperatorEntry[] = [];
  const constants: ConstantEntry[] = [];
  const index: IndexRow[] = [];
  for (const entry of entries) {
    const { name, summary: fullName, documentation, url } = entry;
    if (entry.kind === 'constant') {
      constants.push({
        name,
        fullName,
        documentation,
        url,
        value: entry.value,
        library: entry.source,
      });
      index.push(rowOf(entry, []));
      continue;
    }
    if (languageForm(name)) {
      index.push(rowOf(entry, []));
      continue;
    }
    const signatures = signaturesOf(name, registry);
    const fn = { name, fullName, documentation, url, signatures, gpu: entry.gpu === true };
    if (!Object.hasOwn(OPERATOR_FORMS, name)) {
      functions.push(fn);
      index.push(rowOf(entry, signatures));
      continue;
    }
    const op = { ...fn, ...OPERATOR_FORMS[name] };
    operators.push(op);
    index.push({
      ...rowOf(entry, signatures),
      kind: 'operator',
      label: op.form,
      args: '',
      calls: [],
      notation: toLatex(parse(tokenize(op.form)), { registry }),
      tags: ['operator', ...libraryTags(entry, signatures)],
    });
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    functions: functions.sort(byName),
    operators,
    constants: constants.sort(byName),
    index,
  };
}

/** The signatures a call of `name` can resolve to, each from the library that wins it. */
function signaturesOf(name: string, registry: OperationRegistry): SignatureEntry[] {
  const out = new Map<string, SignatureEntry>();
  for (const lib of registry.getLibraries()) {
    for (const op of lib.operations) {
      if (op.name !== name) continue;
      for (const sig of op.signatures) {
        const key = sig.argTypes.join(',');
        if (out.has(key)) continue;
        out.set(key, {
          argTypes: [...sig.argTypes],
          returnType: sig.returnType,
          targets: REFERENCE_TARGETS.map(t => t.target).filter(t => sig.targets[t] !== undefined),
          library: lib.name,
          ...(sig.variadic ? { variadic: true } : {}),
          ...(isRealSignature(sig)
            ? { realDomain: describeRealDomain(sig.realDomain, sig.argTypes.length) }
            : {}),
        });
      }
    }
  }
  return [...out.values()];
}

/** One library's row in the GPU coverage table (ticket 0078). */
export interface LibraryCoverage {
  library: string;
  /** Functions and operators the library supplies a resolved signature for. */
  names: string[];
  /** Of `names`, those where one of this library's signatures has WGSL. */
  gpu: string[];
  /** `names` minus `gpu`. */
  cpuOnly: string[];
}

/**
 * GPU coverage per library, from the same registry data as the entries
 * (each signature's `targets`, which the planner's capability analysis
 * also reads — ticket 0052). A name counts for every library that
 * supplies one of its resolved signatures, so `sin` counts for
 * `builtin-real` (real) and `builtin-complex` (complex). Libraries in
 * registration order.
 */
export function coverageByLibrary(reference: FunctionReference): LibraryCoverage[] {
  const rows = new Map<string, LibraryCoverage>();
  const entries = [...reference.functions, ...reference.operators].sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  for (const entry of entries) {
    for (const sig of entry.signatures) {
      let row = rows.get(sig.library);
      if (!row) {
        row = { library: sig.library, names: [], gpu: [], cpuOnly: [] };
        rows.set(sig.library, row);
      }
      if (!row.names.includes(entry.name)) row.names.push(entry.name);
      if (sig.targets.includes('wgsl') && !row.gpu.includes(entry.name)) row.gpu.push(entry.name);
    }
  }
  for (const row of rows.values()) row.cpuOnly = row.names.filter(n => !row.gpu.includes(n));
  return [...rows.values()];
}

/** Every string `value` in a plot definition's `cells`. */
function cellValues(definition: unknown): string[] {
  const cells = (definition as { cells?: unknown } | null)?.cells;
  if (!Array.isArray(cells)) return [];
  return writtenList(cells)
    .cells.map(c => (c as { value?: unknown } | null)?.value)
    .filter((v): v is string => typeof v === 'string');
}

/**
 * Which examples use each name: identifier → example slugs, in the
 * order given. A name counts when it appears as an identifier in some
 * cell's `value`.
 */
export function examplesByName(examples: readonly Example[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const ex of examples) {
    const names = new Set<string>();
    for (const value of cellValues(ex.definition)) {
      for (const m of value.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) names.add(m[0]);
    }
    for (const name of names) {
      const slugs = out.get(name) ?? [];
      slugs.push(ex.slug);
      out.set(name, slugs);
    }
  }
  return out;
}

/**
 * The functions a definition calls, alphabetically (ticket 2125): each
 * name in `known` that some cell's `value` writes before a `(`, read
 * from the cells `examplesByName` reads for "Used in", the other way
 * round. A name the
 * definition defines itself (`dot(p, q) := …`) is its own, not the
 * reference's.
 */
export function functionsCalled(definition: unknown, known: ReadonlySet<string>): string[] {
  const values = cellValues(definition);
  const own = new Set(
    values.flatMap(v => /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?\s*:=/.exec(v)?.[1] ?? [])
  );
  const names = new Set<string>();
  for (const value of values) {
    for (const m of value.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
      if (known.has(m[1]) && !own.has(m[1])) names.add(m[1]);
    }
  }
  return [...names].sort();
}

/** The names `/functions` has an entry for that a cell calls: its functions and the language's. */
export function callableNames(reference: Pick<FunctionReference, 'index'>): Set<string> {
  return new Set(reference.index.filter(r => r.kind === 'function').map(r => r.name));
}

/** `besselj0(real) → real`; a variadic one `inpolygon(complex, complex, complex, complex, …) → boolean`. */
export function formatSignature(
  name: string,
  sig: Pick<SignatureEntry, 'argTypes' | 'returnType' | 'variadic'>
): string {
  const args = sig.variadic ? [...sig.argTypes, '…'] : sig.argTypes;
  return `${name}(${args.join(', ')}) → ${sig.returnType}`;
}

/** `real + real → real`, `-complex → complex` */
export function formatOperatorSignature(
  op: Pick<OperatorEntry, 'form'>,
  sig: Pick<SignatureEntry, 'argTypes' | 'returnType'>
): string {
  const [a, b] = sig.argTypes;
  return `${op.form.replace(/\ba\b/, a ?? 'a').replace(/\bb\b/, b ?? 'b')} → ${sig.returnType}`;
}

/** How the index writes a type: `real` is ℝ, `complex` is ℂ (ticket 1368). */
const TYPE_SYMBOLS: Readonly<Record<string, string>> = { real: 'ℝ', complex: 'ℂ' };

/** `ℝ → ℝ`, `(ℝ, ℂ) → ℂ`; a variadic one `(ℂ, ℂ, ℂ, ℂ, …) → boolean`. */
export function formatMapping(
  sig: Pick<SignatureEntry, 'argTypes' | 'returnType' | 'variadic'>
): string {
  const t = (type: string) => TYPE_SYMBOLS[type] ?? type;
  const args = sig.argTypes.map(t);
  if (sig.variadic) args.push('…');
  const domain = args.length === 1 ? args[0] : `(${args.join(', ')})`;
  return `${domain} → ${t(sig.returnType)}`;
}

/** A small tag on an index row and its entry. */
export type IndexTag = 'real' | 'complex' | 'gpu' | 'cpu' | 'extended' | 'operator' | 'constant';

/** How each tag reads, and what it means on hover. */
export const TAG_TEXT: Readonly<Record<IndexTag, { label: string; title: string }>> = {
  real: { label: 'ℝ', title: 'Takes real arguments' },
  complex: { label: 'ℂ', title: 'Takes complex arguments' },
  gpu: { label: 'GPU', title: 'Runs on the GPU, per pixel' },
  cpu: { label: 'CPU only', title: 'Runs on the CPU only' },
  extended: { label: 'extended', title: 'Needs the extended math library' },
  operator: { label: 'operator', title: 'An operator, written between its operands' },
  constant: { label: 'constant', title: 'A constant' },
};

/** What a row names: a function (the language's own included), an operator or a constant. */
export type IndexKind = 'function' | 'operator' | 'constant';

/** One row of the index at the top of the page (tickets 1368, 2124). */
export interface IndexRow {
  /** The entry's anchor is `fn-<name>`. */
  name: string;
  /** What the first column shows: the function name, or an operator as a cell writes it (`a + b`). */
  label: string;
  kind: IndexKind;
  /** The group it is listed under (`FUNCTION_GROUPS`). */
  group: FunctionGroupId;
  /** The arguments in short form, `(n, x)`; empty for an operator or a constant. */
  args: string;
  /** Every way to call it, `normalize(v)` and `normalize(v, lo, hi)`; empty for an operator or a constant. */
  calls: string[];
  /** The common name (the operation's `fullName`). */
  fullName: string;
  /** One line, at most `DESCRIPTION_LENGTH` characters. */
  summary: string;
  /** The notation as TeX, printed by the `latex` target. */
  notation: string;
  /** `ℝ → ℝ` per signature; a function of the language shows its usage instead. */
  signatures: string[];
  /** The signatures are a function of the language's usage, not argument-to-output mappings. */
  form?: boolean;
  tags: IndexTag[];
  /** The cells of a sample a reader can open in the editor. */
  sample: SampleCell[];
  /** What the catalog says of the name. */
  entry: CatalogEntry;
}

/** The tags of a library's function: the numbers it takes, where it runs, its library. */
function libraryTags(entry: CatalogEntry, signatures: readonly SignatureEntry[]): IndexTag[] {
  const tags: IndexTag[] = [];
  if (signatures.some(s => s.argTypes.every(a => a === 'real'))) tags.push('real');
  if (signatures.some(s => s.argTypes.includes('complex'))) tags.push('complex');
  tags.push(entry.gpu ? 'gpu' : 'cpu');
  if (signatures.some(s => s.library === 'extended')) tags.push('extended');
  return tags;
}

/**
 * The index's row for a function or a constant (tickets 1368, 2124). A
 * function of the language has no `signatures`, and shows its usage.
 */
function rowOf(entry: CatalogEntry, signatures: readonly SignatureEntry[]): IndexRow {
  const { name, kind } = entry;
  const constant = kind === 'constant';
  const form = !constant && signatures.length === 0;
  const calls = entry.calls ?? [];
  let tags: IndexTag[];
  if (constant) tags = entry.source === 'extended' ? ['constant', 'extended'] : ['constant'];
  else if (!form) tags = libraryTags(entry, signatures);
  else tags = entry.gpu === undefined ? [] : [entry.gpu ? 'gpu' : 'cpu'];
  return {
    name,
    label: name,
    kind: constant ? 'constant' : 'function',
    group: entry.group ?? 'other',
    args: ((form ? entry.usage : calls[0]) ?? name).slice(name.length),
    calls: [...calls],
    fullName: entry.summary ?? '',
    summary: entry.description ?? '',
    notation: entry.notation ?? '',
    signatures: form ? [entry.usage ?? name] : signatures.map(formatMapping),
    ...(form ? { form } : {}),
    tags,
    sample: [...(entry.sample ?? [])],
    entry,
  };
}

/** The title of the group with id `id`. */
export function groupTitle(id: string): string {
  return FUNCTION_GROUPS.find(g => g.id === id)?.title ?? id;
}

/** What the filter reads of a row: its name, its label, its common name and its group. */
function haystack(row: IndexRow): string {
  const group: FunctionGroup | undefined = FUNCTION_GROUPS.find(g => g.id === row.group);
  return [row.name, row.label, row.fullName, group?.title ?? '', group?.section ?? '']
    .join('\n')
    .toLowerCase();
}

/**
 * The rows `query` leaves: those whose name, label, common name or group
 * holds every word of it, case ignored. An empty query leaves them all.
 */
export function filterIndex(rows: readonly IndexRow[], query: string): IndexRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...rows];
  return rows.filter(row => {
    const text = haystack(row);
    return words.every(w => text.includes(w));
  });
}

/**
 * The row Enter in the filter goes to: the one named `query` exactly,
 * else the first whose name starts with it, else the first row.
 */
export function bestMatch(rows: readonly IndexRow[], query: string): IndexRow | undefined {
  const q = query.trim().toLowerCase();
  return (
    rows.find(r => r.name.toLowerCase() === q || r.label.toLowerCase() === q) ??
    rows.find(r => r.name.toLowerCase().startsWith(q)) ??
    rows[0]
  );
}

/** The index's two orders: by group (the page's) or A to Z. */
export type IndexOrder = 'group' | 'az';

/**
 * `rows` in `order`. A to Z sorts functions and constants by name, case
 * ignored, and keeps the operators, which have no name a reader types,
 * at the end.
 */
export function orderIndex(rows: readonly IndexRow[], order: IndexOrder): IndexRow[] {
  if (order === 'group') return [...rows];
  const named = rows.filter(r => r.kind !== 'operator');
  const operators = rows.filter(r => r.kind === 'operator');
  named.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  return [...named, ...operators];
}

/** The text of a sample cell, as the editor shows it. */
export function sampleDefinition(cells: readonly SampleCell[]): { cells: object[] } {
  return { cells: cells.map(c => (typeof c === 'string' ? { value: c } : { ...c })) };
}

/**
 * Where a page that is not this site learns to load the extended math library:
 * the how-to's section on it.
 */
export const EXTENDED_HOWTO = { page: 'embed', section: 'load-the-extended-math-library' };

/** A real domain that is every real argument: `ℝ`, `ℝ²`, `ℝ^3`. */
const TOTAL = /^ℝ(?:²|\^\d+)?$/;

/** How a source link reads: the site it goes to. */
export function sourceName(url: string): string {
  if (/developer\.mozilla\.org/.test(url)) return 'MDN';
  if (/stdlib\.io|github\.com\/stdlib-js/.test(url)) return 'stdlib';
  if (/wikipedia\.org/.test(url)) return 'Wikipedia';
  if (/dlmf\.nist\.gov/.test(url)) return 'DLMF';
  return 'Reference';
}

/**
 * Which guide pages use each name: identifier → page slugs, once each,
 * in the order given. A page uses a name when one of its figures does
 * (D23 A2 G6, ticket 0833).
 */
export function guidePagesByName(pages: readonly GuidePage[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const page of pages) {
    for (const name of examplesByName(page.figures).keys()) {
      const slugs = out.get(name) ?? [];
      slugs.push(page.slug);
      out.set(name, slugs);
    }
  }
  return out;
}

/**
 * Draws the page into `el`: the opening, the filter, the index, then an
 * entry per row, by group. Returns the page's teardown (the `/` key).
 */
export function renderFunctionReference(
  el: HTMLElement,
  reference: FunctionReference,
  examples: readonly Example[],
  guide: readonly GuidePage[] = []
): () => void {
  const doc = el.ownerDocument;
  const h = <K extends keyof HTMLElementTagNameMap>(name: K, text?: string, cls?: string) => {
    const node = doc.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const link = (href: string, text: string, cls?: string) => {
    const a = h('a', text, cls);
    a.href = href;
    return a;
  };
  const external = (href: string, text: string) => {
    const a = link(href, text, 'ext');
    a.rel = 'noopener';
    return a;
  };
  const entryHref = (name: string) => sectionHref(functionsHref(), `fn-${name}`);
  const groupId = (id: string) => `group-${id}`;
  const titles = new Map(examples.map(e => [e.slug, e.meta.title]));
  const usage = examplesByName(examples);
  const pageTitles = new Map(guide.map(p => [p.slug, p.meta.title]));
  const guideUsage = guidePagesByName(guide);
  const functions = new Map(reference.functions.map(f => [f.name, f]));
  const operators = new Map(reference.operators.map(o => [o.name, o]));
  const constants = new Map(reference.constants.map(c => [c.name, c]));

  const tagList = (tags: readonly IndexTag[]) => {
    const box = h('span', undefined, 'fn-tags');
    for (const tag of tags) {
      const t = h('span', TAG_TEXT[tag].label, `fn-tag tag-${tag}`);
      t.title = TAG_TEXT[tag].title;
      box.append(t);
    }
    return box;
  };
  /** The gallery examples, then the guide pages, whose figures use `name`. */
  const usedIn = (name: string) => {
    const slugs = usage.get(name) ?? [];
    const pages = guideUsage.get(name) ?? [];
    if (slugs.length === 0 && pages.length === 0) return null;
    const p = h('dd', undefined, 'used-in');
    const links = [
      ...slugs.map(slug => link(exampleHref(slug), titles.get(slug) ?? slug)),
      ...pages.map(slug => link(guideHref(slug), `${pageTitles.get(slug) ?? slug} (guide)`)),
    ];
    links.forEach((a, i) => {
      if (i > 0) p.append(', ');
      p.append(a);
    });
    return p;
  };
  const text = (cls: string, source: string) => {
    const p = h('p', undefined, cls);
    if (source.includes('`')) p.innerHTML = renderInlineText(source);
    else p.textContent = source;
    return p;
  };
  /** A table of forms: a header row, then a row of cells each. */
  const formTable = (head: readonly string[], rows: readonly (readonly string[])[]) => {
    const table = h('table', undefined, 'signatures fn-forms');
    const tr = h('tr');
    for (const label of head) tr.append(h('th', label));
    table.append(tr);
    for (const row of rows) {
      const line = h('tr');
      row.forEach((cell, i) => {
        const td = h('td');
        if (i === 0) td.append(h('code', cell, 'fn-form'));
        else td.textContent = cell;
        line.append(td);
      });
      table.append(line);
    }
    return table;
  };
  const signatureTable = (
    signatures: readonly SignatureEntry[],
    format: (sig: SignatureEntry) => string
  ) => {
    const table = h('table', undefined, 'signatures');
    const headRow = h('tr');
    headRow.append(h('th', 'Signature'));
    const domains = signatures.some(s => s.realDomain !== undefined);
    if (domains) {
      const th = h('th', 'Real domain');
      th.title = 'Where the real algorithm is defined; ℝ means every real argument';
      headRow.append(th);
    }
    for (const t of REFERENCE_TARGETS) headRow.append(h('th', t.label));
    table.append(headRow);
    for (const sig of signatures) {
      const row = h('tr');
      row.append(h('td', format(sig), 'sig'));
      if (domains) {
        row.append(
          sig.realDomain !== undefined ? h('td', sig.realDomain, 'domain') : h('td', '—', 'no')
        );
      }
      for (const t of REFERENCE_TARGETS) {
        const has = sig.targets.includes(t.target);
        const cell = h('td', has ? '✓' : '—', has ? 'yes' : 'no');
        cell.title = `${t.label}: ${has ? 'implemented' : 'not implemented'}`;
        row.append(cell);
      }
      table.append(row);
    }
    return table;
  };
  const sampleBlock = (cells: readonly SampleCell[]) => {
    const box = h('dd', undefined, 'fn-sample');
    const code = h('div', undefined, 'fn-sample-cells');
    for (const cell of cells) {
      const value = typeof cell === 'string' ? cell : cell.value;
      const line = h('code', undefined, 'fn-sample-cell');
      line.innerHTML = highlightExpression(value);
      code.append(line);
      if (typeof cell !== 'string') {
        for (const [key, v] of Object.entries(cell.display)) {
          const prop = h('code', undefined, 'fn-sample-display');
          prop.append(h('span', `${key}: `, 'fn-sample-key'));
          const val = h('span');
          val.innerHTML = typeof v === 'string' ? highlightExpression(v) : String(v);
          prop.append(val);
          code.append(prop);
        }
      }
    }
    // As "Open in editor" on an example: the sample replaces what the
    // editor page has stored. A link, so it can open in a new tab too.
    const open = link(editorHref(), 'Open in editor', 'open-in-editor');
    const send = () => {
      const definition = JSON.stringify(sampleDefinition(cells), null, 2);
      save(
        storage(doc.defaultView),
        EDITOR_STATE_KEY,
        JSON.stringify({ mode: 'cells', text: definition })
      );
    };
    open.addEventListener('click', send);
    open.addEventListener('auxclick', send);
    box.append(code, open);
    return box;
  };

  /** One entry: the same parts, in the same order, for every row. */
  const entry = (row: IndexRow) => {
    const item = h('li', undefined, 'fn-entry');
    item.id = `fn-${row.name}`;
    if (row.kind === 'constant') {
      // The anchor constants had before (ticket 2124 gave every entry `fn-`).
      const old = h('span');
      old.id = `const-${row.name}`;
      item.append(old);
    }
    const head = h('div', undefined, 'ref-head');
    head.append(h('code', row.kind === 'function' ? row.name + row.args : row.label, 'ref-name'));
    // The notation, where it says more than the call: J_n(x), |x|, a sum.
    if (row.kind !== 'operator' && !row.notation.includes(row.name)) {
      const notation = h('span', row.notation, 'math math-inline fn-notation');
      notation.dataset.tex = row.notation;
      head.append(notation);
    }
    if (row.fullName) head.append(h('span', row.fullName, 'full-name'));
    head.append(tagList(row.tags));
    item.append(head);
    const fn = functions.get(row.name) ?? operators.get(row.name);
    const constant = row.kind === 'constant' ? constants.get(row.name) : undefined;
    const { documentation, examples, maps, url } = row.entry;
    if (documentation) item.append(text('doc', documentation));
    if (maps) {
      const list = h('dl', undefined, 'color-maps');
      for (const m of maps) {
        const bar = h('div', undefined, 'color-map');
        bar.style.background = mapGradient(m.name);
        bar.setAttribute('role', 'img');
        bar.setAttribute('aria-label', `${m.name} from t = 0 to t = 1`);
        const term = h('dt');
        term.append(h('code', `'${m.name}'`), h('span', ` ${m.kind}`, 'color-map-kind'));
        const def = h('dd');
        def.append(bar);
        list.append(term, def);
      }
      item.append(list);
    }
    const op = operators.get(row.name);
    if (op) {
      const arity = op.signatures[0]?.argTypes.length ?? 2;
      const alias = h('p', 'Also written as the function ', 'doc');
      alias.append(h('code', `${op.name}(${['a', 'b'].slice(0, arity).join(', ')})`), '.');
      item.append(alias);
      item.append(signatureTable(op.signatures, sig => formatOperatorSignature(op, sig)));
    } else if (fn) {
      item.append(signatureTable(fn.signatures, sig => formatSignature(fn.name, sig)));
    } else if (examples) {
      const ranged = examples.some(e => e.range !== undefined);
      item.append(
        formTable(
          ranged ? ['Form', 'Value', 'Range'] : ['Form', 'Value'],
          examples.map(e => [e.call, e.value, ...(ranged ? [e.range ?? ''] : [])])
        )
      );
    }
    // The facts every entry has, in one order: domain, sample, library,
    // where it is used, its source.
    const facts = h('dl', undefined, 'fn-facts');
    const fact = (label: string, value: HTMLElement) => facts.append(h('dt', label), value);
    if (constant && typeof constant.value === 'number') {
      fact('Value', h('dd', String(constant.value)));
    }
    if (fn?.signatures.some(s => s.realDomain !== undefined && !TOTAL.test(s.realDomain))) {
      const dd = h(
        'dd',
        'Outside the real domain the value is not real, and a curve is not drawn there. See '
      );
      dd.append(
        link(sectionHref(languageSectionHref('numbers'), 'real-where-real'), 'Drawn where real'),
        '.'
      );
      fact('Domain', dd);
    }
    if (row.sample.length > 0) fact('Sample', sampleBlock(row.sample));
    if (row.tags.includes('extended')) {
      const dd = h(
        'dd',
        'The extended math library, which this site loads. On a page of your own, '
      );
      dd.append(
        link(sectionHref(guideHref(EXTENDED_HOWTO.page), EXTENDED_HOWTO.section), 'load it'),
        '.'
      );
      fact('Needs', dd);
    }
    const used = usedIn(row.name);
    if (used) fact('Used in', used);
    if (url) {
      const dd = h('dd');
      dd.append(external(url, sourceName(url)));
      fact('Source', dd);
    }
    item.append(facts);
    return item;
  };

  // ---- the opening ----
  const gpu = reference.functions.filter(f => f.gpu).length;
  el.replaceChildren(h('h1', 'Functions and constants'));
  const opening = h(
    'p',
    'Every function, operator and constant a cell can use, grouped by what it is for. ' +
      `${gpu} of the ${reference.functions.length} library functions run on the GPU; the rest are tagged CPU only. ` +
      'A curve can call any of them; a field can call one only where the call depends on one axis alone, which the plot computes on the CPU into a table.',
    'prose'
  );
  el.append(opening);

  // ---- the filter and the index ----
  const bar = h('div', undefined, 'fn-filter');
  const input = h('input');
  input.type = 'search';
  input.placeholder = 'Filter by name or group';
  input.setAttribute('aria-label', 'Filter the functions by name or group');
  input.setAttribute('aria-controls', 'fn-index');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const key = h('kbd', '/', 'fn-filter-key');
  key.title = 'Press / to filter';
  const field = h('label', undefined, 'fn-filter-field');
  field.append(input, key);
  const count = h('span', undefined, 'fn-filter-count');
  count.setAttribute('role', 'status');
  const orderBox = h('div', undefined, 'segmented fn-order');
  orderBox.setAttribute('role', 'group');
  orderBox.setAttribute('aria-label', 'Order');
  const orderButtons = (['group', 'az'] as const).map(order => {
    const b = h('button', order === 'group' ? 'By group' : 'A–Z', 'mode');
    b.type = 'button';
    b.dataset.order = order;
    orderBox.append(b);
    return b;
  });
  bar.append(field, orderBox, count);

  const table = h('table', undefined, 'fn-index');
  table.id = 'fn-index';
  const head = h('thead');
  const headRow = h('tr');
  for (const label of ['Function', 'Description', 'Tags']) headRow.append(h('th', label));
  head.append(headRow);
  const body = h('tbody');
  table.append(head, body);
  const wrap = h('div', undefined, 'table-scroll fn-index-scroll');
  wrap.append(table);
  const empty = h('p', undefined, 'fn-filter-empty');
  empty.hidden = true;
  el.append(bar, wrap, empty);

  const rowFor = (row: IndexRow) => {
    const tr = h('tr');
    tr.dataset.name = row.name;
    const name = h('td', undefined, 'fn');
    const call = h('code');
    call.append(link(entryHref(row.name), row.label, 'fn-name'));
    if (row.args) call.append(h('span', row.args, 'fn-args'));
    name.append(call);
    tr.append(name, h('td', row.summary, 'fn-desc'));
    const tags = h('td', undefined, 'fn-tags-cell');
    tags.append(tagList(row.tags));
    tr.append(tags);
    return tr;
  };
  const groupRow = (id: string, title: string, size: number) => {
    const tr = h('tr', undefined, 'fn-index-group');
    const th = h('th');
    th.colSpan = 3;
    th.scope = 'colgroup';
    th.append(
      link(sectionHref(functionsHref(), groupId(id)), title),
      h('span', String(size), 'fn-group-count')
    );
    tr.append(th);
    return tr;
  };

  let order: IndexOrder = 'group';
  let query = '';
  let shown: IndexRow[] = [];
  const draw = () => {
    shown = orderIndex(filterIndex(reference.index, query), order);
    body.replaceChildren();
    let group: string | null = null;
    for (const row of shown) {
      if (order === 'group' && row.group !== group) {
        group = row.group;
        const size = shown.filter(r => r.group === group).length;
        body.append(groupRow(group, groupTitle(group), size));
      }
      body.append(rowFor(row));
    }
    const total = reference.index.length;
    count.textContent = query ? `${shown.length} of ${total}` : `${total} entries`;
    empty.hidden = shown.length > 0;
    empty.textContent = shown.length > 0 ? '' : `Nothing matches “${query}”.`;
    wrap.hidden = shown.length === 0;
    for (const b of orderButtons) b.setAttribute('aria-pressed', String(b.dataset.order === order));
  };
  input.addEventListener('input', () => {
    query = input.value;
    draw();
  });
  input.addEventListener('keydown', e => {
    const best = e.key === 'Enter' ? bestMatch(shown, query) : undefined;
    if (best) {
      e.preventDefault();
      // To the best row's entry; `/` then filters again.
      input.blur();
      const win = doc.defaultView;
      if (win) navigate(entryHref(best.name), win);
    } else if (e.key === 'Escape' && input.value) {
      e.preventDefault();
      input.value = '';
      query = '';
      draw();
    }
  });
  for (const b of orderButtons) {
    b.addEventListener('click', () => {
      order = b.dataset.order === 'az' ? 'az' : 'group';
      draw();
    });
  }
  draw();
  // `/` filters, from anywhere on the page but a field.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    input.focus();
    input.select();
  };
  doc.addEventListener('keydown', onKey);

  // ---- the entries, by group ----
  let section: string | null = null;
  for (const group of FUNCTION_GROUPS) {
    const rows = reference.index.filter(r => r.group === group.id);
    if (rows.length === 0) continue;
    const parent = 'section' in group ? group.section : undefined;
    if (parent && parent !== section) {
      const h2 = h('h2', parent);
      h2.id = headingId(parent, new Set());
      el.append(h2);
    }
    section = parent ?? null;
    const heading = h(parent ? 'h3' : 'h2', group.title);
    heading.id = groupId(group.id);
    el.append(heading);
    const list = h('ul', undefined, 'reference fn-entries');
    for (const row of rows) list.append(entry(row));
    el.append(list);
  }

  formatReference(el, [
    ['.ref-name, .fn-forms code.fn-form, td.sig, .fn-index .fn code', 'versiera'],
  ]);
  void typeset(el);
  return () => doc.removeEventListener('keydown', onKey);
}
