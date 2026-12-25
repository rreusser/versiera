/**
 * The analysis phases in order, from input text to the drawn program
 * (docs/compiler.md §2.1–§2.8). Diagnostics are every phase's, in phase
 * order. `analyzeAndPlan` goes on through `fold`, the optional CAS pass
 * (§8, `options.simplify`), `select` (§2.8.3, ticket 0211) and `stage`
 * (§2.9, §2.10); `codegen` follows
 * (ticket 0055).
 */

import { children, walkNodes } from './ir.js';
import { nodeText } from './node-text.js';
import { inferCapability } from './capability.js';
import { displayCellId, ownDisplayDiagnostics } from './display.js';
import type { DrawnProgram } from './drawable.js';
import { inferDrawables } from './drawable.js';
import { withFieldGradients } from './field-gradient.js';
import { elaborate } from './elaborate.js';
import { fold } from './fold.js';
import type {
  CellInput,
  CompileContext,
  Diagnostic,
  PerSampleDrawing,
  PhaseResult,
  ProgramInput,
  ColorScheme,
} from './input.js';
import { THEME_VALUE_NAMES } from './input.js';
import { withReferences } from './limits.js';
import { order } from './order.js';
import { parseProgram } from './parse.js';
import type { Plan } from './plan.js';
import { inferRates } from './rate.js';
import { resolve, type ResolvedProgram } from './resolve.js';
import type { SelectOptions } from './select.js';
import { selectAlgorithms } from './select.js';
import { simplifyProgram } from './simplify.js';
import { stage } from './stage.js';
import type { ShapeRequest, ValueShape } from './cell-value.js';
import { isCellOrdinalId, type Scalar, type Symbol, type SymbolId } from './symbols.js';
import { inferTypes } from './type.js';

export function analyze(input: ProgramInput, ctx: CompileContext): PhaseResult<DrawnProgram> {
  const { value, diagnostics } = analyzeWithDefaults(input, ctx);
  return { value: value.program, diagnostics };
}

/** How many times the phases ran since the module loaded: a test reads it (ticket 2062). */
let phaseRuns = 0;
export function analysisRuns(): number {
  return phaseRuns;
}

/**
 * `analyze`, and the input it planned: `input` itself, or `input` with the
 * cells' color defaults added (D40 C12, tickets 2062, 2079). The phases
 * run once; if a cell's drawing has a default color for a property the
 * cell did not write, or wrote with an error (`erredProperties`), they run
 * a second time over the input with the default as that property's
 * display expression. The drawable's kind does not depend on the display
 * expressions, so the second run draws the same kinds and two runs always
 * suffice.
 *
 * The diagnostics are the second run's, and the first run's about each
 * property the default replaced, unchanged: the author still sees what is
 * wrong with what they wrote (ticket 2079).
 */
export function analyzeWithDefaults(
  input: ProgramInput,
  ctx: CompileContext
): PhaseResult<{
  program: DrawnProgram;
  input: ProgramInput;
  colorScheme?: ColorScheme;
  readsTheme?: true;
  /** The shape of `options.value`'s cell. */
  shape?: ValueShape;
}> {
  const computed = input.options?.value;
  const shapes = new Map<string, ValueShape>();
  const request = computed === undefined ? undefined : { shapes, computed };
  const first = runPhases(input, ctx, request);
  const firstDiagnostics = ownDisplayDiagnostics(first.diagnostics, defaultedTexts(first.value));
  const erred = erredProperties(firstDiagnostics);
  // D63 S4: `@cell` is known once the first run says which cells draw.
  const ordinals =
    first.readsCell && input.cellOrdinals === undefined
      ? cellOrdinalsOf(input, first.value)
      : undefined;
  const base = ordinals ? { ...input, cellOrdinals: ordinals } : input;
  const withDefaults =
    applyColorDefaults(base, first.value, erred) ?? (ordinals ? base : undefined);
  if (withDefaults === undefined) {
    return {
      value: {
        program: first.value,
        input,
        ...(first.colorScheme ? { colorScheme: first.colorScheme } : {}),
        ...(first.readsTheme ? { readsTheme: true as const } : {}),
        ...shapeOf(shapes, computed),
      },
      diagnostics: firstDiagnostics,
    };
  }
  const result = runPhases(withDefaults, ctx, request);
  // The written text each default replaced: its diagnostics are kept.
  const replaced = new Set<string>();
  for (const cell of withDefaults.cells) {
    const written = input.cells.find(c => c.id === cell.id)?.display;
    for (const p of cell.defaulted ?? []) {
      if (written?.[p] !== undefined) replaced.add(displayCellId(cell.id, p));
    }
  }
  return {
    value: {
      program: result.value,
      input: withDefaults,
      ...(result.colorScheme ? { colorScheme: result.colorScheme } : {}),
      ...(result.readsTheme ? { readsTheme: true as const } : {}),
      ...shapeOf(shapes, computed),
    },
    diagnostics: [
      ...ownDisplayDiagnostics(result.diagnostics, defaultedTexts(result.value)),
      ...firstDiagnostics.filter(d => {
        const owner = propertyOf(d);
        return owner !== undefined && replaced.has(owner);
      }),
    ],
  };
}

/**
 * `@cell` (D63 S4): the position of each cell that draws among those
 * that do, from 0, in the order written. A hidden cell draws; a note, a
 * definition that draws nothing and a cell in error do not.
 */
export function cellOrdinalsOf(
  input: ProgramInput,
  drawn: DrawnProgram
): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  let n = 0;
  for (const cell of input.cells) {
    const kind = drawn.drawings.get(cell.id)?.drawable.kind;
    if (kind !== undefined && kind !== 'none') out[cell.id] = n++;
  }
  return out;
}

/**
 * The anonymous id of the display property a diagnostic belongs to, as
 * `ownDisplayDiagnostics` addresses it (`['cells', id, 'display', p]`), or
 * undefined when it belongs to none.
 */
function propertyOf(d: Diagnostic): string | undefined {
  const path = d.path;
  if (path?.length !== 4 || path[0] !== 'cells' || path[2] !== 'display') return undefined;
  if (typeof path[1] !== 'string' || typeof path[3] !== 'string') return undefined;
  return displayCellId(path[1], path[3]);
}

/**
 * The display properties in error (ticket 2079), by anonymous cell id: an
 * `error` belongs to each, a `not-supported` limit among them (it plans no
 * color either). A `warning` or an `info` does not count.
 */
export function erredProperties(diagnostics: readonly Diagnostic[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const d of diagnostics) {
    if (d.severity !== 'error') continue;
    const owner = propertyOf(d);
    if (owner !== undefined) out.add(owner);
  }
  return out;
}

/**
 * The input with each cell's color defaults added (D40 C12, tickets
 * 2062, 2079), or undefined when no cell takes one. A cell takes the
 * entry of `colorDefaults` for its drawing's kind in `drawn`, for each
 * property its `display` does not have or has in error (`erred`, by
 * anonymous cell id); each property `p` it takes, with text `t`, gives
 * `display[p] = t`, `p` in `colors`, in `perSample[kind]` and in
 * `defaulted`.
 */
export function applyColorDefaults(
  input: ProgramInput,
  drawn: DrawnProgram,
  erred: ReadonlySet<string> = new Set()
): ProgramInput | undefined {
  let changed = false;
  const cells = input.cells.map((cell): CellInput => {
    if (cell.colorDefaults === undefined) return cell;
    const kind = drawn.drawings.get(cell.id)?.drawable.kind;
    const entry = kind === undefined ? undefined : cell.colorDefaults[kind];
    if (entry === undefined) return cell;
    const kept = Object.keys(entry).filter(
      p => cell.display?.[p] === undefined || erred.has(displayCellId(cell.id, p))
    );
    if (kept.length === 0) return cell;
    changed = true;
    const display = { ...cell.display };
    for (const p of kept) display[p] = entry[p];
    const union = (a: readonly string[] | undefined) => [
      ...(a ?? []),
      ...kept.filter(p => !(a ?? []).includes(p)),
    ];
    const drawing = kind as PerSampleDrawing;
    return {
      ...cell,
      display,
      colors: union(cell.colors),
      perSample: { ...cell.perSample, [drawing]: union(cell.perSample?.[drawing]) },
      defaulted: union(cell.defaulted),
    };
  });
  return changed ? { ...input, cells } : undefined;
}

/**
 * The text of each display expression that is a default (ticket 2062),
 * by its anonymous cell id, for `ownDisplayDiagnostics`.
 */
export function defaultedTexts(program: DrawnProgram): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const [cellId, drawing] of program.drawings) {
    for (const [property, text] of Object.entries(drawing.defaulted ?? {})) {
      out.set(displayCellId(cellId, property), text);
    }
  }
  return out;
}

/**
 * Each cell's value as a shape, and the number each of its definitions
 * folded to (ticket 1388). `failed` holds the cells with an error. A cell
 * that is not needed is left out before the costly phases: one that reads a
 * live value, and one that is not `wanted` and that no wanted cell reads,
 * directly or through others (ticket 2806).
 */
export function analyzeShapes(
  input: ProgramInput,
  ctx: CompileContext,
  wanted: (cellId: string) => boolean = () => true
): {
  shapes: ReadonlyMap<string, ValueShape>;
  literal: (symbol: SymbolId) => Scalar | undefined;
  failed: ReadonlySet<string>;
} {
  const shapes = new Map<string, ValueShape>();
  const cells = input.cells.map(({ display: _display, colorDefaults: _colors, ...cell }) => cell);
  const plain = { ...input, cells };
  const parsed = parseProgram(plain, ctx.registry);
  const resolved = resolve(parsed.value, plain, ctx);
  const ordered = order(resolved.value);
  const { graph } = ordered.value;
  const needed = new Set(cells.map(c => c.id).filter(wanted));
  // A set visits what is added to it on the way.
  for (const id of needed) for (const read of graph.dependsOn(id)) needed.add(read);
  const dropped = new Set(cells.map(c => c.id).filter(id => !needed.has(id)));
  for (const cell of ordered.value.cells) {
    if ([...cell.bindings.values()].some(id => isLive(ordered.value.symbols.get(id)))) {
      for (const id of graph.affectedBy(cell.id)) dropped.add(id);
    }
  }
  const run = runPhases({ ...input, cells: cells.filter(c => !dropped.has(c.id)) }, ctx, {
    shapes,
  });
  const { definitions } = fold(run.value, ctx).value;
  // The first phases' errors too: without a dropped cell, the other of two
  // definitions of one name would look right.
  const diagnostics = [parsed, resolved, ordered, run].flatMap(r => r.diagnostics);
  return {
    shapes,
    literal: symbol => {
      const body = definitions.get(symbol);
      return body?.op === 'literal' ? body.value : undefined;
    },
    failed: new Set(
      diagnostics.flatMap(d => (d.severity === 'error' && d.cellId ? [d.cellId] : []))
    ),
  };
}

/** Whether a symbol's value is known only when the plot runs. */
function isLive(s: Symbol): boolean {
  if (s.kind === 'axis') return true;
  if (s.kind === 'host') return s.value === undefined;
  return s.kind === 'definition' && (s.slider !== undefined || s.editable !== undefined);
}

/** The definitions that hold a shape's numbers. */
function shapeSymbols(shape: ValueShape): SymbolId[] {
  if (shape.kind === 'number') return [shape.symbol];
  if (shape.kind === 'string') return [...shape.holes];
  return shape.items.flatMap(shapeSymbols);
}

const isReal = (v: Scalar) => typeof v !== 'object' || v.im === 0;

/** Whether a definition is written with `i`, itself or through a definition it reads. */
function writesComplex(symbol: SymbolId, written: DrawnProgram): boolean {
  let found = false;
  walkNodes(written.definitions.get(symbol)!, node => {
    if (node.op === 'literal') found ||= !isReal(node.value);
    if (node.op !== 'ref') return children(node);
    const s = written.symbols.get(node.symbol);
    if (s.kind === 'library-constant') found ||= !isReal(s.value);
    const body = written.definitions.get(node.symbol);
    return body ? [body] : [];
  });
  return found;
}

/**
 * The errors of a value that is complex because the program says so (it
 * is written with `i`, ticket 0274): it has no real reading, where
 * `sqrt(x)` is a real number that is undefined in places, so `NaN` there.
 * `written` is the program before it is simplified, `chosen` after.
 */
function writtenComplex(
  shape: ValueShape,
  written: DrawnProgram,
  chosen: DrawnProgram
): Diagnostic[] {
  return shapeSymbols(shape).flatMap((symbol): Diagnostic[] => {
    const node = chosen.definitions.get(symbol);
    if (node?.ann.type !== 'complex' || (node.op === 'literal' && isReal(node.value))) return [];
    if (!writesComplex(symbol, written)) return [];
    const { cellId } = node.origin;
    const text = nodeText(node, chosen.symbols).replace(
      /^\((.*)\)$/,
      node.op === 'literal' ? '$1' : '$&'
    );
    return [
      {
        severity: 'error',
        phase: 'type',
        code: 'complex-value',
        message:
          `cannot compile the complex value ${text} to a number: the expression is complex, ` +
          `not a real number that is undefined in places. Take a part of it, such as ` +
          `\`re(${text})\`, or use simplify() for exact complex arithmetic`,
        cellId,
      },
    ];
  });
}

const shapeOf = (shapes: ReadonlyMap<string, ValueShape>, computed: string | undefined) => {
  const shape = computed === undefined ? undefined : shapes.get(computed);
  return shape ? { shape } : {};
};

/** The analysis phases, once over `input`. */
function runPhases(
  input: ProgramInput,
  ctx: CompileContext,
  request?: ShapeRequest
): PhaseResult<DrawnProgram> & {
  colorScheme?: ColorScheme;
  readsCell: boolean;
  readsTheme: boolean;
} {
  phaseRuns++;
  const diagnostics: Diagnostic[] = [];
  const take = <T>(r: PhaseResult<T>): T => {
    diagnostics.push(...r.diagnostics);
    return r.value;
  };
  const parsed = take(parseProgram(input, ctx.registry));
  const resolved = take(resolve(parsed, input, ctx));
  const ordered = take(order(resolved));
  const elaborated = take(elaborate(ordered, ctx.registry, request, input.maxNesting));
  const typed = take(
    inferTypes(elaborated, ctx, {
      allComplex: input.options?.allComplex,
      realCells: realCellsOf(input),
    })
  );
  const rated = take(inferRates(typed));
  const capable = take(inferCapability(rated));
  const drawn = take(inferDrawables(capable, input, ctx));
  const colorScheme = readsColorScheme(resolved) ? (input.colorScheme ?? 'light') : undefined;
  const readsCell = resolved.symbols.all().some(s => isCellOrdinalId(s.id));
  return {
    value: drawn,
    diagnostics,
    readsCell,
    readsTheme: readsTheme(resolved),
    ...(colorScheme ? { colorScheme } : {}),
  };
}

/**
 * Whether a cell reads the host value `@colorScheme` (ticket 2076, D62
 * T2), which is a constant of the plan: a plan that does is made again
 * when the scheme changes, and one that does not is not.
 */
function readsColorScheme(resolved: ResolvedProgram): boolean {
  const scheme = resolved.symbols.all().find(s => s.kind === 'host' && s.name === 'colorScheme');
  if (scheme === undefined) return false;
  return resolved.cells.some(cell => [...cell.bindings.values()].includes(scheme.id));
}

/**
 * Whether a cell reads what the theme provides (D64 M2): one of its five
 * values, or `colormap`, whose map defaults to `@sequential`. A plan that
 * does is made again when the theme's values change.
 */
function readsTheme(resolved: ResolvedProgram): boolean {
  const ids = new Set<string>(['color:colormap', ...THEME_VALUE_NAMES.map(n => `host:${n}`)]);
  return resolved.cells.some(cell => [...cell.bindings.values()].some(id => ids.has(id)));
}

/** `fold`, and the optional CAS pass. */
function optimize(
  program: DrawnProgram,
  input: ProgramInput,
  ctx: CompileContext
): PhaseResult<DrawnProgram> {
  const first = fold(program, ctx);
  if (input.options?.simplify === false) return first;
  const simplified = simplifyProgram(first.value, ctx, {
    allComplex: input.options?.allComplex,
    realCells: realCellsOf(input),
  }).value;
  if (simplified === first.value) return first;
  // Fold again over what it rewrote, so every constant subtree is still a
  // literal; folding is not the CAS (§8).
  const again = fold(simplified, ctx);
  return { value: again.value, diagnostics: [...first.diagnostics, ...again.diagnostics] };
}

/** An expression ready to be written as code (`compiler/expression-code.ts`). */
export interface AnalyzedExpression {
  program: DrawnProgram;
  /** The value of `options.value`'s cell; undefined where it has none, as a function. */
  shape?: ValueShape;
  /**
   * The numbers of `shape` that are complex because the program says so,
   * by its `i` or a complex input. Any other is real where it has a value.
   */
  complex: ReadonlySet<SymbolId>;
}

/**
 * The phases up to the choice of algorithms, for the one value
 * `options.value` names (ticket 2828). Nothing is staged: the value is
 * written as code of its inputs, which are the program's axes.
 */
export function analyzeExpression(
  written: ProgramInput,
  ctx: CompileContext
): PhaseResult<AnalyzedExpression> {
  const analyzed = analyzeWithDefaults(written, ctx);
  const { program, input, shape } = analyzed.value;
  const optimized = optimize(program, input, ctx);
  const numbers = shape ? shapeSymbols(shape) : [];
  const complex = new Set(numbers.filter(symbol => writesComplex(symbol, program)));
  return {
    value: {
      program: selectAlgorithms(optimized.value, ctx, {
        allComplex: input.options?.allComplex,
        numbers: numbers.filter(symbol => !complex.has(symbol)),
      }),
      complex,
      ...(shape ? { shape } : {}),
    },
    diagnostics: [...analyzed.diagnostics, ...optimized.diagnostics].map(withReferences),
  };
}

/**
 * `analyze`, then `fold` and `stage`: the plan, and the folded program its
 * node ids refer to (codegen needs both).
 */
export function analyzeAndPlan(
  written: ProgramInput,
  ctx: CompileContext
): PhaseResult<{ program: DrawnProgram; plan: Plan }> {
  const analyzedWith = analyzeWithDefaults(written, ctx);
  const analyzed = { value: analyzedWith.value.program, diagnostics: analyzedWith.diagnostics };
  // The input as planned: with the color defaults the analysis added.
  const input = analyzedWith.value.input;
  const optimized = optimize(analyzed.value, input, ctx);
  // Which algorithm computes each node (D30 §2, ticket 0211): after the
  // last pass that retypes, so the choice sees the final program.
  const { shape } = analyzedWith.value;
  const selectOptions: SelectOptions = {
    allComplex: input.options?.allComplex,
    ...(shape ? { numbers: shapeSymbols(shape) } : {}),
  };
  const chosen = selectAlgorithms(optimized.value, ctx, selectOptions);
  const selected = input.options?.fieldGradients ? withFieldGradients(chosen, ctx) : chosen;
  const complex = shape ? writtenComplex(shape, analyzed.value, selected) : [];
  const staged = stage(selected, complex.length === 0 ? shape : undefined);
  const colorScheme = analyzedWith.value.colorScheme;
  let plan = colorScheme ? { ...staged.value, colorScheme } : staged.value;
  // D63 S4: `themeColor(n)` folds the theme's colors into the plan.
  const themed = selected.symbols.all().some(s => s.id === 'color:themeColor');
  if (themed && input.themeColors) plan = { ...plan, themeColors: input.themeColors };
  // D64 M2: the theme's values fold into the plan.
  if (analyzedWith.value.readsTheme && input.theme) plan = { ...plan, theme: input.theme };
  // D63 S7: the count `@cell` reads, by which a drawing that sets no
  // color takes `themeColor(@cell)`.
  plan = { ...plan, cellOrdinals: cellOrdinalsOf(input, analyzed.value) };
  if (input.options?.generalPaths) plan = { ...plan, general: true };
  return {
    value: { program: selected, plan },
    // `analyzed.diagnostics` are already owned; owning them again would
    // take a written color's, kept where a default replaced it (ticket
    // 2079), for the default's.
    diagnostics: [
      ...analyzed.diagnostics,
      ...ownDisplayDiagnostics(
        [...optimized.diagnostics, ...complex, ...staged.diagnostics],
        defaultedTexts(selected)
      ),
    ].map(withReferences),
  };
}

/**
 * The cells computed in ℝ (`"numbers": "real"`; ADR D30 §5, ticket 0212),
 * with their display expressions' anonymous cells: those are part of what
 * the cell draws, so they are computed in ℝ too (D38 R7, ticket 0521).
 */
export function realCellsOf(input: ProgramInput): ReadonlySet<string> {
  const out = new Set<string>();
  for (const c of input.cells) {
    if (c.numbers !== 'real') continue;
    out.add(c.id);
    for (const property of Object.keys(c.display ?? {})) out.add(displayCellId(c.id, property));
  }
  return out;
}
