/**
 * The catalog (ticket 1433): every name a cell can write, as plain data.
 * An editor's completion list, "did you mean" and the function reference
 * read this one list, so none of them keeps its own.
 *
 * It gathers what each part of the package knows: the libraries'
 * operations and constants (the registry), the language's own functions
 * (`language-forms.ts`), the group, description and sample of each
 * (`places.ts`), the system's `@` names (`SYSTEM_NAMES`) and the names a
 * compiled program adds (`programNames`).
 *
 * Not here: a name bound inside a function or a comprehension, which
 * depends on where it is read (`namesInScope`), and a display property,
 * which is not part of the expression language.
 */
import { toLatex } from '../compiler/latex.js';
import type { ProgramNames } from '../analysis/program-names.js';
import { SYSTEM_NAMES, type SystemNameScope } from '../analysis/system-names.js';
import { EXTENDED_FUNCTION_NAMES } from '../registry/library-hints.js';
import {
  type OperationRegistry,
  type MultiTargetOperation,
  type OperationSignature,
  describeRealDomain,
  isRealSignature,
} from '@versiera/mathlib';
import { parse, tokenize, type DocsSection } from '../parser/main.js';
import { LANGUAGE_FORMS, languageForm, type LanguageForm } from '../analysis/language-forms.js';
import {
  CATALOG_PLACES,
  FUNCTION_GROUPS,
  type FunctionGroupId,
  type SampleCell,
} from './places.js';

export type CatalogKind =
  /** Anything written `name(…)`: `sin`, `besselj`, `circle`, `sum`. */
  | 'function'
  /** A library's constant: `pi`, `e`. */
  | 'constant'
  /** A screen variable, `x` and `y`, or the complex variable `z`. */
  | 'axis'
  /** A value the system provides: `@time`, `@width`. */
  | 'host'
  /** A name a cell of the plot defines. */
  | 'definition'
  /** A word the language itself reads, which no cell can define: `in`, `i`, `true`. */
  | 'keyword';

export interface CatalogEntry {
  readonly name: string;
  readonly kind: CatalogKind;
  /**
   * How a function is written, with its arguments named: `besselj(n, x)`.
   * For a library's function of several numbers of arguments, the longest.
   */
  readonly usage?: string;
  /** Every way to call a function: `centered(v)`, `centered(v, c)`. */
  readonly calls?: readonly string[];
  /** Calls worth showing, each with its value and, for a fitted call, its range. */
  readonly examples?: readonly { call: string; value: string; range?: string }[];
  /** A few words: "Bessel function of the first kind". For a definition, what its value is. */
  readonly summary?: string;
  /** One line, at most 80 characters for a function Versiera ships. */
  readonly description?: string;
  /** What it does, in full. */
  readonly documentation?: string;
  /** The notation as LaTeX: `J_{n}(x)`. */
  readonly notation?: string;
  /** The names of the arguments in `usage`. */
  readonly params?: readonly string[];
  /** The last argument repeats. */
  readonly variadic?: boolean;
  /** Where the site's references describe it: a page, and a section of it. */
  readonly docs?: DocsSection;
  /** An outside page about it. */
  readonly url?: string;
  /**
   * The library that supplies it, `'language'` for the language's own
   * functions and words, or `'plot'` for an axis, a system value or a
   * definition.
   */
  readonly source: string;
  /**
   * False for a function whose library is not loaded. Such an entry has
   * its name, kind and source only.
   */
  readonly available: boolean;
  /** For a function: whether some signature runs on the GPU, where that is known. */
  readonly gpu?: boolean;
  /** For a function not real at every real argument: where it is, `[0, ∞)`. */
  readonly realDomain?: string;
  /** For a constant: its value. */
  readonly value?: unknown;
  /** For a definition: the cell that defines it. */
  readonly cellId?: string;
  /** For a system value: which expressions can read it. */
  readonly scope?: SystemNameScope;
  /** For a function or a constant: its group in `FUNCTION_GROUPS`. */
  readonly group?: FunctionGroupId;
  /** For a function or a constant: cells that use it. */
  readonly sample?: readonly SampleCell[];
  /** For `colormap`: every map it can name. */
  readonly maps?: readonly { name: string; kind: string }[];
}

/** What the extended math library is called as a library (`createExtendedLibrary().name`). */
const EXTENDED = 'extended';

/** The longest description made from a function's documentation. */
export const DESCRIPTION_LENGTH = 80;

const language = (id: string): DocsSection => ({ page: 'language', id });

const KEYWORDS: readonly CatalogEntry[] = (
  [
    [
      'i',
      'The imaginary unit',
      'The imaginary unit, written alone or after a number: 2i.',
      'literals',
    ],
    ['in', 'Member of', 'Runs a name over a range, a list or a set: k in 1..5.', 'lists'],
    ['true', 'True', 'The boolean that holds.', 'literals'],
    ['false', 'False', 'The boolean that does not hold.', 'literals'],
  ] as const
).map(([name, summary, description, id]) => ({
  name,
  kind: 'keyword',
  summary,
  description,
  docs: language(id),
  source: 'language',
  available: true,
}));

/**
 * Every name a cell can write, each once: a program's own names first
 * when there is one, then functions and constants by group, the `@`
 * names, the language's words, and last the functions of a library that
 * is not loaded.
 *
 * Without `program` it is what a registry alone gives. With one (a
 * `CompiledPlan`'s `names`), it adds the axes, the complex variable, the
 * `@` names and the definitions; a definition hides an axis, a function
 * or a constant of its name, as it does in a cell.
 */
export function catalog(registry: OperationRegistry, program?: ProgramNames): CatalogEntry[] {
  const out = new Map<string, CatalogEntry>();
  const add = (entry: CatalogEntry) => {
    if (!out.has(entry.name)) out.set(entry.name, entry);
  };
  if (program) for (const entry of programEntries(program)) add(entry);
  for (const entry of libraryEntries(registry)) add(entry);
  if (program) for (const entry of systemEntries()) add(entry);
  KEYWORDS.forEach(add);
  for (const name of EXTENDED_FUNCTION_NAMES) {
    if (registry.hasOperation(name)) continue;
    add({ name, kind: 'function', source: EXTENDED, available: false });
  }
  return [...out.values()];
}

function programEntries(program: ProgramNames): CatalogEntry[] {
  const own = { source: 'plot', available: true } as const;
  const axis = (name: string, summary: string): CatalogEntry => ({
    name,
    kind: 'axis',
    summary,
    docs: { page: 'definition', id: 'view' },
    ...own,
  });
  const [across, up] = program.axes;
  return [
    ...program.definitions.map(({ name, cellId, params, type }) => ({
      name,
      kind: 'definition' as const,
      ...(params ? { usage: `${name}(${params.join(', ')})`, params } : {}),
      ...(type ? { summary: type } : {}),
      cellId,
      docs: language('names'),
      ...own,
    })),
    ...program.axes.map((name, k) => axis(name, k === 0 ? 'Horizontal axis' : 'Vertical axis')),
    ...(program.complex === null
      ? []
      : [axis(program.complex, `Complex variable, ${across} + ${up}*i`)]),
  ];
}

function systemEntries(): CatalogEntry[] {
  return SYSTEM_NAMES.map(({ name, description, scope, call }) => ({
    name,
    kind: 'host',
    ...(call ? { usage: `${name}(v)`, params: ['v'] } : {}),
    summary: description,
    docs: language('host'),
    source: 'plot',
    available: true,
    scope,
  }));
}

/** Per registry: its entries, and how many libraries they were read from. */
const LIBRARY_ENTRIES = new WeakMap<
  OperationRegistry,
  { libraries: number; entries: readonly CatalogEntry[] }
>();

/** The functions and constants of `registry`, the language's own functions included, by group. */
function libraryEntries(registry: OperationRegistry): readonly CatalogEntry[] {
  const libraries = registry.getLibraries().length;
  const known = LIBRARY_ENTRIES.get(registry);
  if (known?.libraries === libraries) return known.entries;
  const entries = readLibraries(registry).map(entry => Object.freeze(entry));
  LIBRARY_ENTRIES.set(registry, { libraries, entries });
  return entries;
}

/** An operation as its libraries describe it together: the first to say a thing says it. */
interface Operation extends Omit<MultiTargetOperation, 'signatures'> {
  source: string;
  signatures: OperationSignature[];
}

function readLibraries(registry: OperationRegistry): CatalogEntry[] {
  const operations = new Map<string, Operation>();
  const constants = new Map<string, CatalogEntry>();
  for (const lib of registry.getLibraries()) {
    for (const op of lib.operations) {
      // Built by the compiler (`text$same`); no expression can name it.
      if (!/^[A-Za-z_]\w*$/.test(op.name)) continue;
      const seen = operations.get(op.name);
      if (!seen) {
        operations.set(op.name, { ...op, source: lib.name, signatures: [...op.signatures] });
        continue;
      }
      seen.fullName ??= op.fullName;
      seen.documentation ??= op.documentation;
      seen.url ??= op.url;
      seen.params ??= op.params;
      const key = (s: OperationSignature) => s.argTypes.join(',');
      const keys = new Set(seen.signatures.map(key));
      seen.signatures.push(...op.signatures.filter(s => !keys.has(key(s))));
    }
    for (const c of lib.constants ?? []) {
      const { summary, documentation, url, ...first } = constants.get(c.name) ?? {
        name: c.name,
        kind: 'constant' as const,
        notation: notationOf(c.name, registry),
        source: lib.name,
        available: true,
        value: c.value,
      };
      constants.set(c.name, {
        ...first,
        ...present({
          summary: summary ?? c.fullName,
          documentation: documentation ?? c.documentation,
          url: url ?? c.url,
        }),
      });
    }
  }

  const entries: CatalogEntry[] = [];
  for (const op of operations.values()) {
    // `fft`, `roots`, …: the registered signature is an internal one.
    if (!languageForm(op.name)) entries.push(operationEntry(op, registry));
  }
  for (const form of LANGUAGE_FORMS) {
    const op = operations.get(form.name);
    if (!op && EXTENDED_FUNCTION_NAMES.includes(form.name)) continue;
    entries.push(formEntry(form, op?.source ?? 'language', registry));
  }
  entries.push(...constants.values());
  return entries.map(withPlace).sort(byPlace);
}

function operationEntry(op: Operation, registry: OperationRegistry): CatalogEntry {
  const calls = callsOf(op.name, op);
  const fixed = op.signatures.filter(s => !s.variadic);
  const longest = (fixed.length > 0 ? fixed : op.signatures).reduce((a, b) =>
    b.argTypes.length > a.argTypes.length ? b : a
  );
  const params = argumentNames({ params: op.params, signatures: [longest] });
  const domain = realDomainOf(op.signatures);
  return {
    name: op.name,
    kind: 'function',
    usage: `${op.name}(${[...params, ...(longest.variadic ? ['…'] : [])].join(', ')})`,
    calls,
    ...present({ summary: op.fullName, documentation: op.documentation }),
    notation: notationOf(calls[0], registry),
    params,
    ...(longest.variadic ? { variadic: true } : {}),
    ...present({ url: op.url }),
    source: op.source,
    available: true,
    gpu: op.signatures.some(s => s.targets.wgsl !== undefined),
    ...present({ realDomain: domain, sample: defaultSample(op) }),
  };
}

function formEntry(form: LanguageForm, source: string, registry: OperationRegistry): CatalogEntry {
  const { params, variadic } = argumentsOf(form.usage);
  return {
    name: form.name,
    kind: 'function',
    usage: form.usage,
    calls: form.calls ?? [form.usage],
    ...(form.rows
      ? {
          examples: form.rows.map(([call, value, range]) => ({
            call,
            value,
            ...present({ range }),
          })),
        }
      : {}),
    summary: form.fullName,
    documentation: form.documentation,
    notation: notationOf(form.usage, registry),
    params,
    ...(variadic ? { variadic } : {}),
    source,
    available: true,
    ...present({ gpu: form.gpu, maps: form.maps }),
  };
}

/** `entry` with its group, its description, its sample and its section of the reference. */
function withPlace(entry: CatalogEntry): CatalogEntry {
  const place = Object.hasOwn(CATALOG_PLACES, entry.name) ? CATALOG_PLACES[entry.name] : undefined;
  const description = descriptionOf(entry.documentation ?? '', place?.summary);
  return {
    ...entry,
    ...(description ? { description } : {}),
    // The reference lists the libraries Versiera ships.
    ...(place ? { docs: { page: 'functions', id: `fn-${entry.name}` } } : {}),
    group: place?.group ?? 'other',
    ...present({ sample: place?.sample ?? entry.sample }),
  };
}

const GROUP_RANK = new Map<string, number>(FUNCTION_GROUPS.map((g, k) => [g.id, k]));
const NAME_RANK = new Map(Object.keys(CATALOG_PLACES).map((name, k) => [name, k]));

function byPlace(a: CatalogEntry, b: CatalogEntry): number {
  const group = (e: CatalogEntry) => GROUP_RANK.get(e.group ?? 'other')!;
  const rank = (e: CatalogEntry) => NAME_RANK.get(e.name) ?? NAME_RANK.size;
  return group(a) - group(b) || rank(a) - rank(b) || a.name.localeCompare(b.name);
}

/** `y = f(x)` for a function of one real argument, `f(z)` for one of one complex argument. */
function defaultSample(op: Operation): SampleCell[] | undefined {
  const types = op.signatures[0]?.argTypes ?? [];
  if (types.length !== 1) return undefined;
  return types[0] === 'complex' ? [`${op.name}(z)`] : [`y = ${op.name}(x)`];
}

/**
 * A function's description: the one written for it, else the first
 * sentence of its documentation, with stdlib's "Compute the" read as "The".
 */
export function descriptionOf(documentation: string, written?: string): string {
  if (written !== undefined) return written;
  const first = /^(.*?[.;:])(?:\s|$)/.exec(documentation.trim());
  const sentence = (first ? first[1] : documentation.trim()).replace(/[;:]$/, '.');
  return sentence.replace(/^Compute (the |an? )?/, (_m, article?: string) =>
    article ? article[0].toUpperCase() + article.slice(1) : ''
  );
}

/** What names a call's arguments. */
interface Arguments {
  params?: readonly string[];
  signatures: readonly Pick<OperationSignature, 'argTypes' | 'variadic'>[];
}

/**
 * The names of the arguments of a function's first signature: the
 * operation's `params`, else by type and position, `x`, `y`, `u`, `v` for
 * reals and `z`, `w`, `s` for complex numbers.
 */
export function argumentNames(fn: Arguments): string[] {
  const argTypes = fn.signatures[0]?.argTypes ?? [];
  if (fn.params?.length === argTypes.length) return [...fn.params];
  const pools: Record<string, string[]> = { real: ['x', 'y', 'u', 'v'], complex: ['z', 'w', 's'] };
  const used: Record<string, number> = {};
  return argTypes.map((type, i) => {
    const k = used[type] ?? 0;
    used[type] = k + 1;
    return pools[type]?.[k] ?? `a${i + 1}`;
  });
}

/** One call per number of arguments its signatures take: `f(x)`, `f(x, y)`. */
function callsOf(name: string, fn: Arguments): string[] {
  const out = new Map<number, string>();
  for (const sig of fn.signatures) {
    if (out.has(sig.argTypes.length)) continue;
    const args = argumentNames({ params: fn.params, signatures: [sig] });
    if (sig.variadic) args.push('…');
    out.set(sig.argTypes.length, `${name}(${args.join(', ')})`);
  }
  return [...out.values()];
}

/** The arguments a usage names: `gradient(space, t, c0, c1, …)`. */
function argumentsOf(usage: string): { params: string[]; variadic: boolean } {
  const params = usage.slice(usage.indexOf('(') + 1, -1).split(', ');
  const variadic = params.at(-1) === '…';
  return { params: variadic ? params.slice(0, -1) : params, variadic };
}

/** A call or a name as LaTeX; one whose last argument repeats ends with an ellipsis. */
function notationOf(text: string, registry: OperationRegistry): string {
  const tex = toLatex(parse(tokenize(text.replace(/,\s*…/, ''))), { registry });
  return text.includes('…') ? tex.replace(/(\\right\)|\))$/, ', \\ldots$1') : tex;
}

/** Where a function's first real signature is defined, unless that is every real argument. */
function realDomainOf(signatures: readonly OperationSignature[]): string | undefined {
  const real = signatures.find(isRealSignature);
  if (!real) return undefined;
  const arity = real.argTypes.length;
  const domain = describeRealDomain(real.realDomain, arity);
  return domain === describeRealDomain(undefined, arity) ? undefined : domain;
}

/** `fields` without those that are undefined. */
function present<T extends object>(fields: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };
}
