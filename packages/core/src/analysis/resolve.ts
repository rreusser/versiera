/**
 * Phase 2: resolve (docs/compiler.md §2.2).
 *
 * Binds every identifier occurrence in the program to exactly one
 * symbol. Lookup order for a name inside a cell:
 *
 *   a set-builder's parameters (`bound`, inside that set's element only)
 *   → function parameters (inside that function's body only)
 *   → the cell's mapped names (`display.axes`, D33 §2; its display
 *     expressions read them too, ticket 0453)
 *   → user definitions → the view's complex variable → axes → host
 *   → library constants → library functions
 *
 * (In call position a library function is preferred over a library
 * constant of the same name.) Cells are an unordered system of
 * definitions (D18 rule 1): every top-level definition is registered
 * before any body is resolved, so forward references resolve.
 *
 * Ported from `planner/analysis/semantic.ts` (producer map) and
 * `planner/analysis/program-analysis.ts` (layered scope), and from the
 * planner's phase 4b name check; it does not import them.
 */

import { SAME_TEXT } from '@versiera/mathlib';
import { phaseStyleOf } from '../color/arb.js';
import type { AST, IdentifierNode, ReduceOperator } from '../parser/ast.js';
import {
  isArrayExpressionNode,
  isAssignmentExpressionNode,
  isCallExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isLogicalAndNode,
  isLogicalNotNode,
  isLogicalOrNode,
  isPowerNode,
  isProductNode,
  isRangeNode,
  isTupleNode,
  isIndexNode,
  isDestructureNode,
  isPatternClause,
  patternNames,
  isFiniteSetNode,
  isSetBuilderNode,
  isReduceNode,
  isSumNode,
  isValueNode,
  isTemplateNode,
  isContinuousBinding,
  isBindingNode,
} from '../parser/ast.js';
import { EXTENDED_FUNCTION_NAMES } from '../registry/library-hints.js';
import { serialize } from '../parser/serialize.js';
import { isRealValue } from '../values/main.js';
import type {
  CompileContext,
  Diagnostic,
  HostName,
  PhaseResult,
  ProgramInput,
  SourceRange,
} from './input.js';
import { HOST_NAMES, THEME_VALUE_NAMES, defaultThemeMap } from './input.js';
import type { ThemeValueName } from './input.js';
import { removedMapFunction } from '../registry/color-names.js';
import { limitProblem } from './limits.js';
import { displayOwner } from './display.js';
import { bindHalves, type OneEnd } from './interval-halves.js';
import { DRAWING_CONSTRUCTORS, DRAWING_MESSAGES, isDrawingKind } from './drawings.js';
import { COLOR_FUNCTIONS, isColorFunctionName } from './color.js';
import { FIT_USAGES, MEASURES, isFitFunctionName, type MeasureName } from './fit.js';
import { FLOW_NAME, FLOW_USAGE, isFlowName } from './flow.js';
import { ITERATE_USAGE, isIterateName } from './iterate.js';
import {
  APPLY_NAME,
  DERIVATIVE_NAMES,
  DERIVATIVE_USAGE,
  isDerivativeName,
  ruleCalls,
} from './derivative.js';
import { FORMAT_USAGE, isFormatName } from './number-format.js';
import { CONDITIONAL_USAGE, isConditionalName } from './conditional.js';
import { PART_FUNCTIONS } from './drawable.js';
import { wgslNameProblem } from './shader.js';
import { isViewName, VIEW_USAGE } from './view.js';
import type { Scalar, Symbol, SymbolId, SymbolTable } from './symbols.js';
import {
  cellOrdinalId,
  createSymbolTable,
  drawnValueId,
  elementIndexId,
  elementIndexParameterId,
  isCollectionFunction,
  symbolId,
} from './symbols.js';
import { closestDefined, type NamedThing } from './suggest.js';
import { movedSystemName } from './system-names.js';
import {
  axesCount,
  axesHide,
  axesImaginary,
  axesOnDefinition,
  axesOnPoint,
  axesOnShader,
  axesShape,
  axesTaken,
  axesTwice,
  axisDefined,
  boundOutside,
  boundTwice,
  cellOfNothing,
  definedTwice,
  functionInside,
  hidesName,
  removedMap,
  replacesName,
  shaderFieldName,
  shaderFunction,
  shaderPerPixel,
  shaderUndefined,
  sliderFunction,
  sliderValue,
  sliderElsewhere,
  sliderOfSeveral,
  intervalEnd,
  undefinedInPair,
  undefinedName,
  type Expected,
  type NameProblem,
} from './name-messages.js';
import type { BindingNode } from '../parser/ast.js';
import {
  DRAGGABLE,
  SELECTED,
  draggableName,
  selectedName,
  type ParsedCell,
  type ParsedProgram,
  statementForm,
} from './parse.js';

export interface ResolvedCell extends ParsedCell {
  /** The symbol this cell defines, if it is a definition or function definition. */
  defines?: SymbolId;
  /** The symbols `(u, v) := p` defines, one per name (ticket 1341). */
  destructures?: readonly SymbolId[];
  /** The hidden index of each `sum(C)` and `prod(C)` call (ticket 1342). */
  reductions?: ReadonlyMap<AST, SymbolId>;
  /**
   * Binding of every IdentifierNode occurrence in `ast`, keyed by node
   * identity (the parser creates one object per occurrence). This map
   * lives only until `elaborate`, which bakes the ids into the IR.
   */
  bindings: ReadonlyMap<IdentifierNode, SymbolId>;
  /**
   * The cell's screen symbols, horizontal first, when it has an accepted
   * `display.axes` (D33 §2). Absent: the view's axes.
   */
  screen?: readonly SymbolId[];
}

/** The view, as symbols. */
export interface ResolvedView {
  /** One `axis` symbol per `ProgramInput.axes` entry, in order. */
  axes: readonly SymbolId[];
  /**
   * The synthesized complex variable (`z := axes[0] + i*axes[1]`), or null
   * when `view.complex` is null, names an axis, or a cell defines it.
   */
  complex: SymbolId | null;
}

export interface ResolvedProgram {
  symbols: SymbolTable;
  /** The theme's color cycle, `themeColor(n)`'s colors (D63 S4): `ProgramInput.themeColors`. */
  themeColors?: readonly string[];
  /**
   * The theme's maps by role (D64 M2), as `@sequential` and the others
   * read them and as `colormap(t)` takes the first.
   */
  themeMaps: Readonly<Record<'sequential' | 'diverging' | 'cyclic', string>>;
  cells: readonly ResolvedCell[];
  /** The editable strings' texts (ticket 2391): `ParsedProgram.texts`. */
  texts?: readonly string[];
  view: ResolvedView;
  /**
   * Cells with an error of their own (parse or resolve). `order` adds
   * every cell that depends on one (compiler.md §1, error isolation).
   */
  poisoned: ReadonlySet<string>;
}

type Frame = Map<string, SymbolId>;

const isThemeValueName = (name: string): name is ThemeValueName =>
  (THEME_VALUE_NAMES as readonly string[]).includes(name);

/** A theme value as the plan reads it (D64 M2); a map defaults to the `default` theme's. */
function themeValue(name: ThemeValueName, input: ProgramInput): string | undefined {
  const given = input.theme?.[name];
  if (given !== undefined) return given;
  if (name === 'background' || name === 'foreground') return undefined;
  return defaultThemeMap(name, input.colorScheme ?? 'light');
}

/** The drawings that reduce a complex value to a real one (D33 §1). */
const REDUCING_TYPES: ReadonlySet<string> = new Set(['scalar-field']);

/**
 * Asks `resolve` what a name written at one place could bind to (ticket
 * 2537): the identifier that starts at `offset` in the text of the parsed
 * cell `cellId`. `found` is filled when `resolve` looks that name up, with
 * each user-space name in scope there (a library or `@` name is not one).
 */
export interface ScopeProbe {
  readonly cellId: string;
  readonly offset: number;
  found?: ReadonlyMap<string, SymbolId>;
}

export function resolve(
  parsed: ParsedProgram,
  input: ProgramInput,
  ctx: CompileContext,
  probe?: ScopeProbe
): PhaseResult<ResolvedProgram> {
  const diagnostics: Diagnostic[] = [];
  const poisoned = new Set<string>();
  const symbols = new Map<SymbolId, Symbol>();
  const add = <S extends Symbol>(s: S): S => {
    symbols.set(s.id, s);
    return s;
  };
  const report = (cellId: string, problem: NameProblem, range?: SourceRange) => {
    diagnostics.push({
      severity: 'error',
      phase: 'resolve',
      cellId,
      ...problem,
      ...(range ? { range: [range[0], range[1]] as SourceRange } : {}),
    });
  };
  const error = (cellId: string, problem: NameProblem, range?: SourceRange) => {
    report(cellId, problem, range);
    poisoned.add(cellId);
  };
  // A slider with no number to move is dropped, and its cell means what
  // it would without one (D28 §2).

  for (const cell of parsed.cells) if (cell.form === null) poisoned.add(cell.id);

  // Axes and host values.
  const axisIds = new Map<string, SymbolId>();
  input.axes.forEach((name, index) => {
    const id = symbolId(`axis:${name}`);
    const given = input.options?.inputs?.[name];
    add({ kind: 'axis', id, name, index, ...(given ? { input: given } : {}) });
    axisIds.set(name, id);
  });
  const hostIds = new Map<string, SymbolId>();
  for (const name of input.host ?? HOST_NAMES) {
    const id = symbolId(`host:${name}`);
    add(
      name === 'colorScheme'
        ? { kind: 'host', id, name, value: input.colorScheme ?? 'light' }
        : isThemeValueName(name)
          ? { kind: 'host', id, name, value: themeValue(name, input) }
          : { kind: 'host', id, name: name as HostName }
    );
    // D63 S1: a host value is written with `@`, so only `@time` reads it.
    hostIds.set(`@${name}`, id);
  }

  // Top-level definitions, registered before any body is resolved. A
  // definition that cannot claim its name (it names an axis, or another
  // cell already defines it) gets a cell-qualified symbol so its own
  // body still resolves, and the cell is poisoned.
  const userDefs = new Map<string, { id: SymbolId; cellId: string }>();
  const defines = new Map<string, SymbolId>();
  const paramIds = new Map<string, SymbolId[]>();
  /**
   * The key a definition of `name` takes: the name, or `name@cell` when it
   * cannot claim it (an axis, or a second definition), with the error.
   */
  const claim = (
    name: string,
    cell: ParsedCell,
    prefix: 'def' | 'fn',
    body: AST | undefined,
    range: SourceRange | undefined
  ): string => {
    let key = name;

    if (axisIds.has(name)) {
      error(
        cell.id,
        axisDefined(name, cell.source, prefix === 'fn' ? 'function' : body ? 'name' : 'pattern'),
        range
      );
      key = `${name}@${cell.id}`;
    } else {
      const first = userDefs.get(name);
      if (first) {
        // The first definition's id stays in the data (`cellId` is this
        // cell's); the text reads without ids (ticket 0374).
        error(
          cell.id,
          first.cellId === cell.id ? boundTwice(name, 'definition') : definedTwice(name),
          range
        );
        key = `${name}@${cell.id}`;
      }
    }
    const id = symbolId(`${prefix}:${key}`);
    if (key === name) {
      userDefs.set(name, { id, cellId: cell.id });
      // D18 rule 4: the user's definition wins over a library name, and
      // says so once (ticket 0123). Not an error: loading a library must
      // never break a definition. A host value is an `@` name (D63 S1),
      // which no definition can take, so there is none to shadow.
      const replaced = languageMeaning(name) ?? libraryMeaning(name, ctx);
      if (replaced) {
        diagnostics.push({
          severity: replaced.severity,
          phase: 'resolve',
          cellId: cell.id,
          ...replacesName(replaced.what),
          ...(range ? { range } : {}),
        });
      }
    }
    return key;
  };
  const destructured = new Map<string, SymbolId[]>();
  for (const cell of parsed.cells) {
    const form = cell.form;
    if (form?.kind === 'destructure') {
      // D52 §3 (ticket 1341): one definition per name.
      if (cell.slider) {
        const names = patternNames(form.pattern).map(n => n.name.name);
        report(cell.id, sliderOfSeveral(names));
      }
      const ids = patternNames(form.pattern).map(({ name: { name, range } }) => {
        const id = symbolId(`def:${claim(name, cell, 'def', undefined, range)}`);
        add({ kind: 'definition', id, name, origin: { cellId: cell.id } });
        return id;
      });
      destructured.set(cell.id, ids);
      continue;
    }
    if (!form || (form.kind !== 'definition' && form.kind !== 'function-definition')) {
      if (cell.slider) {
        report(cell.id, sliderElsewhere());
      }
      continue;
    }
    const name = form.name;
    const prefix = form.kind === 'definition' ? 'def' : 'fn';
    const body = form.kind === 'definition' ? form.body : undefined;
    const key = claim(name, cell, prefix, body, definedAt(cell));
    const id = symbolId(`${prefix}:${key}`);
    defines.set(cell.id, id);

    if (form.kind === 'definition') {
      let slider = cell.slider;
      if (slider && !isRealLiteral(form.body)) {
        report(cell.id, sliderValue(name));
        slider = undefined;
      }
      // D60 E1 (ticket 2375): a live value names the hidden sliders that
      // hold its numbers (a live real is a slider of its own).
      const live = cell.editable;
      const editable = live
        ? {
            type: live.type,
            numbers: live.numbers.map(n => userDefs.get(n)?.id ?? symbolId(`def:${n}`)),
            ...(live.owner !== undefined ? { owner: live.owner } : {}),
          }
        : undefined;
      add({
        kind: 'definition',
        id,
        name,
        origin: { cellId: cell.id },
        ...(slider ? { slider } : {}),
        ...(editable ? { editable } : {}),
        ...(cell.text ? { text: true as const } : {}),
      });
    } else {
      if (cell.slider) {
        report(cell.id, sliderFunction(name));
      }
      const params = form.params.map((p, index) => {
        const pid = symbolId(`param:${key}/${index}`);
        add({ kind: 'parameter', id: pid, name: p, owner: id, index });
        return pid;
      });
      paramIds.set(cell.id, params);
      add({ kind: 'function-definition', id, name, cellId: cell.id, params });
    }
  }

  // The view's complex variable (D27 §4): a synthesized definition, unless
  // a cell defines the same name (which then takes precedence, with info).
  let complexId: SymbolId | null = null;
  if (input.complex !== null && !axisIds.has(input.complex)) {
    const user = userDefs.get(input.complex);
    if (user) {
      diagnostics.push({
        severity: 'info',
        phase: 'resolve',
        cellId: user.cellId,
        ...replacesName(`the view's complex variable \`${input.axes[0]} + i*${input.axes[1]}\``),
      });
    } else {
      complexId = symbolId(`def:${input.complex}`);
      add({ kind: 'definition', id: complexId, name: input.complex, origin: 'view' });
    }
  }

  // Global lookup: user definitions → complex → axes → host → library.
  // `library`: a drawing's default color (D40 C12, ticket 2062) is the
  // library's formula, so it sees no definition, axis or host value but
  // the theme's (D64 M4), which no definition can shadow.
  const lookupGlobal = (name: string, callee: boolean, library = false): SymbolId | undefined => {
    if (!library) {
      const user = userDefs.get(name);
      if (user) return user.id;
      if (complexId && name === input.complex) return complexId;
      const axis = axisIds.get(name);
      if (axis) return axis;
      const host = hostIds.get(name);
      if (host) return host;
    } else if (isThemeValueName(name.slice(1)) && name.startsWith('@')) {
      const host = hostIds.get(name);
      if (host) return host;
    }
    // D34 §1: a drawing constructor, before the library (`composeRegistry`
    // refuses a library operation with its name).
    if (isDrawingKind(name)) {
      const id = symbolId(`drawing:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    // D40 C1 (ticket 1311): a color function, before the library
    // (`composeRegistry` refuses a library operation with its name).
    if (isColorFunctionName(name)) {
      const id = symbolId(`color:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    // D40 C11 (ticket 1982): `normalize` and `centered`, before the library.
    if (isFitFunctionName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    // `if(c, a, b)` (D45 B1, ticket 1061): a function `elaborate` handles.
    if (isConditionalName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name: 'if' });
      return id;
    }
    // `view(u, v)` (D50, ticket 1301): a function `elaborate` handles.
    if (isViewName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name: 'view' });
      return id;
    }
    // `format(v, spec)` (ticket 2862): a function `elaborate` handles.
    if (isFormatName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name: 'format' });
      return id;
    }
    // `flow(F, p, t)` (D52 §8, ticket 1347): a function `elaborate` handles.
    if (isFlowName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name: 'flow' });
      return id;
    }
    // `iterate`, `orbit` and `fold` (ticket 2160): functions `elaborate` handles.
    if (isIterateName(name)) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    // `diff(f)` and `grad(f)` (ticket 2196): functions `elaborate` handles.
    if (isDerivativeName(name) || name === APPLY_NAME) {
      const id = symbolId(`lang:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    // D53 §5 (ticket 1342): `length(C)`, `sum(C)`, … act on structure.
    if (callee && isCollectionFunction(name) && !ctx.registry.hasOperation(name)) {
      const id = symbolId(`coll:${name}`);
      if (!symbols.has(id)) add({ kind: 'language-function', id, name });
      return id;
    }
    const constant = ctx.registry.getConstant(name);
    const isFn = ctx.registry.hasOperation(name);
    if (constant && !(callee && isFn)) {
      const id = symbolId(`const:${name}`);
      if (!symbols.has(id)) {
        add({ kind: 'library-constant', id, name, value: toScalar(constant.value) });
      }
      return id;
    }
    if (isFn) {
      const id = symbolId(`lib:${name}`);
      if (!symbols.has(id)) {
        add({
          kind: 'library-function',
          id,
          name,
          arities: ctx.registry.getArities(name),
          ...(ctx.registry.acceptsPoints(name) ? { points: true as const } : {}),
        });
      }
      return id;
    }
    return undefined;
  };

  // D33 §2 (ticket 0388): each cell's `display.axes`. A name that is a
  // view axis keeps its symbol; any other becomes `axis:<cellId>/<name>`,
  // visible only in that cell. A rejected mapping poisons the cell (a
  // fallback would draw a different picture); the names that passed are
  // still bound, so the cell reports only the mapping's problem.
  const inputs = new Map(input.cells.map(c => [c.id, c]));
  const scoped = new Map<string, Map<string, SymbolId>>(); // cell → name → symbol
  const screens = new Map<string, SymbolId[]>();
  const mappedIn = new Map<string, number>(); // name → the direction it names in another cell
  const quiet = new Map<string, Set<string>>(); // cell → its listed names, until accepted
  for (const cell of parsed.cells) {
    const raw: unknown = inputs.get(cell.id)?.axes;
    if (raw === undefined) continue;
    const at = (k?: number): (string | number)[] =>
      k === undefined
        ? ['cells', cell.id, 'display', 'axes']
        : ['cells', cell.id, 'display', 'axes', k];
    const problem = (
      said: NameProblem,
      phase: 'schema' | 'resolve',
      k?: number,
      severity: 'error' | 'warning' = 'error'
    ) => {
      diagnostics.push({ severity, phase, ...said, cellId: cell.id, path: at(k) });
      if (severity === 'error') poisoned.add(cell.id);
    };
    // A mapping rejected for its shape leaves its names unbound in the
    // cell; the cell already has its error, so they are not reported too.
    if (Array.isArray(raw)) {
      quiet.set(cell.id, new Set(raw.filter((n): n is string => typeof n === 'string')));
    }
    const placement = axesPlacementProblem(cell, Array.isArray(raw) ? raw : []);
    if (placement !== null) {
      problem(placement, 'schema');
      continue;
    }
    if (cell.form === null) continue;
    if (!Array.isArray(raw) || raw.some(n => typeof n !== 'string' || !NAME.test(n))) {
      const bad = Array.isArray(raw) ? raw.find(n => typeof n !== 'string' || !NAME.test(n)) : raw;
      problem(axesShape(input.axes.length, Array.isArray(raw) ? bad : undefined), 'schema');
      continue;
    }
    const names = raw as readonly string[];
    if (names.length !== input.axes.length) {
      problem(axesCount(names.length, input.axes.length), 'schema');
      continue;
    }
    const twice = names.find((n, k) => names.indexOf(n) !== k);
    if (twice !== undefined) {
      problem(axesTwice(twice), 'schema');
      continue;
    }
    const own = new Map<string, SymbolId>();
    const screen: SymbolId[] = [];
    let rejected = false;
    names.forEach((name, k) => {
      const axis = axisIds.get(name);
      if (axis) {
        screen.push(axis);
        return;
      }
      const reject = (said: NameProblem) => {
        problem(said, 'resolve', k);
        rejected = true;
      };
      // D33 §3 case 6: the imaginary unit is never a variable.
      if (name === 'i') return reject(axesImaginary());
      // Case 2 (M4): a mapped name must be free in the plot.
      if (userDefs.has(name)) return reject(axesTaken(name, 'defined in another cell'));
      if (name === input.complex && complexId) {
        const z = `${input.axes[0]} + i*${input.axes[1]}`;
        return reject(axesTaken(name, `the view's complex variable \`${z}\``));
      }
      // Case 6: a host value or library name is shadowed in this cell only.
      const hidden = libraryMeaning(name, ctx);
      if (hidden) {
        problem(axesHide(name, hidden.what), 'resolve', k, 'warning');
      }
      const id = symbolId(`axis:${cell.id}/${name}`);
      add({ kind: 'axis', id, name, index: k, cellId: cell.id });
      own.set(name, id);
      screen.push(id);
      if (!mappedIn.has(name)) mappedIn.set(name, k);
    });
    scoped.set(cell.id, own);
    quiet.delete(cell.id);
    if (!rejected) screens.set(cell.id, screen);
  }

  /** The name each cell defines, or null. */
  const definedBy = new Map(
    parsed.cells.map(({ id, form }) => [
      id,
      form?.kind === 'definition' || form?.kind === 'function-definition' ? form.name : null,
    ])
  );

  /** Whether a cell is a display expression that is a default color (ticket 2062). */
  const isDefaulted = (id: string): boolean => {
    const owner = displayOwner(id);
    return owner !== null && inputs.get(owner.cellId)?.defaulted?.includes(owner.property) === true;
  };

  /**
   * A shader cell's `u.<name>` references (D31 §2): each resolves as a
   * name in a statement would, and must be a value the same for every
   * pixel. Per-sample definitions are caught by `drawable`, which knows
   * rates.
   */
  const resolveShader = (
    cell: ParsedCell,
    references: readonly IdentifierNode[],
    bindings: Map<IdentifierNode, SymbolId>
  ) => {
    for (const ref of references) {
      const name = ref.name;
      // WGSL cannot spell `@`: `u.time` reads the host value `@time`
      // unless a cell defines `time` (D63 S2).
      const id =
        lookupGlobal(name, false) ??
        (movedSystemName(name) ? lookupGlobal(`@${name}`, false) : undefined);
      if (id === undefined) {
        error(
          cell.id,
          EXTENDED_FUNCTION_NAMES.includes(name)
            ? shaderFunction(name)
            : shaderUndefined(name, definedBy.get(name), !wgslNameProblem(name)),
          ref.range
        );
        continue;
      }
      const s = symbols.get(id) as Symbol;
      if (s.kind === 'axis') {
        const p = s.index === 0 ? 'p.x' : s.index === 1 ? 'p.y' : 'p';
        error(cell.id, shaderPerPixel(name, p, ref.range), ref.range);
        continue;
      }
      if (s.kind === 'definition' && s.origin === 'view') {
        error(cell.id, shaderPerPixel(name, 'p', ref.range), ref.range);
        continue;
      }
      if (s.kind === 'library-function' || s.kind === 'function-definition') {
        error(cell.id, shaderFunction(name), ref.range);
        continue;
      }
      if (wgslNameProblem(name)) {
        error(cell.id, shaderFieldName(name), ref.range);
        continue;
      }
      bindings.set(ref, id);
    }
  };

  // Whether any cell indexes `p[k]` (ticket 1341).
  let indexed = false;
  /** A parameter is called, `g(t)` (ticket 2696). */
  let called = false;
  // Whether any cell counts a collection (ticket 1342): a range's count is
  // `max(0, floor((b - a) / h + ε) + 1)`, calls elaborate builds.
  let collections = false;
  // Whether any string has a placeholder (ticket 1373): comparing two
  // strings reads each number's parts, `re(h)` and `im(h)`.
  let templated = false;
  /** A call of an Arb phase style (ticket 2236), which elaborate writes with `arg` and `abs`. */
  let phaseStyled = false;
  // Functions passed by name as a flow's field (ticket 2222): a name one
  // reads that is not defined gets the hint on the running time.
  const flowFields = new Set<string>();
  const findFlows = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach(findFlows);
    const node = n as AST;
    if (isCallExpressionNode(node) && node.callee.name === 'flow') {
      const f = node.args[0];
      const inner = f && isExpressionStatementNode(f) ? f.expression : f;
      if (inner && isIdentifierNode(inner)) flowFields.add(inner.name);
    }
    for (const [k, v] of Object.entries(node)) if (k !== 'range') findFlows(v);
  };
  for (const cell of parsed.cells) findFlows(cell.ast);

  /**
   * The cell with an interval in two parts, `0 <= t, t <= 1`, binding a
   * name nothing defines (D68 L5), and the names given one end only.
   */
  const withIntervals = (cell: ParsedCell): { cell: ParsedCell; oneEnd: readonly OneEnd[] } => {
    if (!cell.ast || displayOwner(cell.id) !== null || !/[<>]/.test(cell.source)) {
      return { cell, oneEnd: [] };
    }
    const { ast, oneEnd } = bindHalves(
      cell.ast,
      name =>
        scoped.get(cell.id)?.has(name) === true ||
        quiet.get(cell.id)?.has(name) === true ||
        lookupGlobal(name, false) !== undefined
    );
    return { cell: ast === cell.ast ? cell : { ...cell, ast, form: statementForm(ast) }, oneEnd };
  };

  /** Undefined names so far: past `SUGGESTIONS_MAX`, none looks for a close one. */
  let undefinedNames = 0;

  const cells: ResolvedCell[] = parsed.cells.map(written => {
    const { cell, oneEnd } = withIntervals(written);
    const bindings = new Map<IdentifierNode, SymbolId>();
    const ownId = defines.get(cell.id);
    if (cell.form?.kind === 'shader') {
      resolveShader(cell, cell.form.references, bindings);
      return { ...cell, bindings };
    }
    if (!cell.ast || !cell.form) return { ...cell, bindings };

    const reported = new Set<string>();
    const reductions = new Map<AST, SymbolId>();
    // Ticket 0453: a display expression is its owning cell's text (D33
    // §2), so it reads the owner's mapped names.
    const scopeOf = displayOwner(cell.id)?.cellId ?? cell.id;
    // A default color (ticket 2062) resolves in the library's scope: the
    // drawn `value` and the library, never a name the definition binds.
    const defaulted = isDefaulted(cell.id);
    const own = defaulted ? undefined : scoped.get(scopeOf);
    let localCount = 0;
    const freshId = (kind: string, name: string, node: IdentifierNode) =>
      symbolId(
        `${kind}:${cell.id}/${name}${node.range ? `@${node.range[0]}` : `#${localCount++}`}`
      );

    for (const one of oneEnd) {
      reported.add(one.name);
      error(cell.id, intervalEnd(one.name, one.has), one.range);
    }

    /**
     * Context while walking, for the limits met there (`not-supported`,
     * D55 §2): inside a point's coordinates (`point`, where reading the
     * axes makes a field of points, D54 §1).
     */
    let point: 'tuple' | 'set' | 'drawing' | 'placeholder' | null = null;
    /** Inside a flow's field, written in the axes or as a function passed to `flow` (ticket 2222). */
    const definedId = defines.get(cell.id);
    let flowField =
      cell.form.kind === 'function-definition' &&
      definedId !== undefined &&
      flowFields.has(symbols.get(definedId)?.name ?? '');
    const unresolvedId = (node: IdentifierNode) => {
      const id = freshId('unresolved', node.name, node);
      add({
        kind: 'unresolved',
        id,
        name: node.name,
        cellId: cell.id,
        ...(node.range ? { range: node.range } : {}),
      });
      return id;
    };
    const axisInPoint = (id: SymbolId, node: IdentifierNode) => {
      if (point === null || reported.has(' axis')) return;
      const s = symbols.get(id);
      const isAxis = s?.kind === 'axis' || (s?.kind === 'definition' && s.origin === 'view');
      if (!isAxis) return;
      reported.add(' axis');
      const detail =
        point === 'tuple'
          ? `this point reads ${node.name}`
          : point === 'drawing'
            ? DRAWING_MESSAGES.axes(node.name)
            : point === 'placeholder'
              ? DRAWING_MESSAGES.placeholderAxes(node.name)
              : `a set's element reads ${node.name}`;
      error(cell.id, limitProblem('field-of-points', detail), node.range);
    };

    /** Whether a name of the cell is an axis, or the view's complex variable. */
    const readsScreen = (bound: ReadonlyMap<IdentifierNode, SymbolId>) =>
      [...bound.values()].some(id => {
        const s = symbols.get(id);
        return s?.kind === 'axis' || (s?.kind === 'definition' && s.origin === 'view');
      });
    /** What a name is read as, where that is not a number: set by the node around it. */
    const expected = new Map<IdentifierNode, Expected>();
    const expect = (node: AST | undefined, what: Expected | undefined) => {
      const inner = node && isExpressionStatementNode(node) ? node.expression : node;
      if (what && inner && isIdentifierNode(inner)) expected.set(inner, what);
    };
    /** The name whose range is being read, which that range cannot read. */
    let ranged: string | undefined;
    const walkDomain = (b: BindingNode, frames: readonly Frame[]) => {
      const outer = ranged;
      ranged = b.variable.name;
      expect(b.domain, 'list');
      walk(b.domain, frames);
      ranged = outer;
    };
    /** The undefined names of this cell, each where its diagnostic is. */
    const missing: { name: string; at: number; plain: boolean }[] = [];
    /** Every name of the program and of the scopes around `frames`, for "did you mean". */
    const visible = function* (frames: readonly Frame[]): Iterable<NamedThing> {
      const scopes = [...frames].reverse();
      for (const f of own ? [...scopes, own] : scopes) {
        for (const [name, id] of f) if (name !== ranged) yield { name, symbol: symbols.get(id) };
      }
      if (defaulted) return;
      for (const [name, def] of userDefs) {
        // Not the name the cell itself defines, which would read itself.
        if (def.cellId !== cell.id) yield { name, symbol: symbols.get(def.id) };
      }
      if (drawsPair) return; // a drawn point that reads the axes is no answer
      if (complexId) yield { name: input.complex as string, symbol: symbols.get(complexId) };
      for (const [name, id] of axisIds) yield { name, symbol: symbols.get(id) };
    };

    const lookup = (node: IdentifierNode, frames: readonly Frame[], call?: { args: number }) => {
      const callee = call !== undefined;
      if (probe?.cellId === cell.id && probe.offset === node.range?.[0]) {
        // The order of the lookups below, the first to bind a name winning.
        const found = new Map<string, SymbolId>();
        const see = (name: string, id: SymbolId) => {
          if (!found.has(name)) found.set(name, id);
        };
        for (let i = frames.length - 1; i >= 0; i--) frames[i].forEach((id, name) => see(name, id));
        own?.forEach((id, name) => see(name, id));
        userDefs.forEach((def, name) => see(name, def.id));
        if (complexId) see(input.complex as string, complexId);
        axisIds.forEach((id, name) => see(name, id));
        probe.found = found;
      }
      if (node.name === '@cell') return cellOrdinal(node);
      for (let i = frames.length - 1; i >= 0; i--) {
        const hit = frames[i].get(node.name);
        if (hit) return hit;
      }
      const mapped = own?.get(node.name);
      if (mapped) return mapped;
      const global = lookupGlobal(node.name, callee, defaulted);
      if (global) {
        if (!callee) axisInPoint(global, node);
        return global;
      }
      const id = unresolvedId(node);
      if (quiet.get(scopeOf)?.has(node.name)) return id;
      if (!reported.has(node.name)) {
        reported.add(node.name);
        const direction = mappedIn.get(node.name);
        const map = removedMapFunction(node.name);
        const expects = expected.get(node) ?? 'number';
        const looks = undefinedNames++ < SUGGESTIONS_MAX;
        const near = closestDefined(node.name, looks ? visible(frames) : [], ctx.registry, {
          ...(call ?? {}),
          function: callee || expects === 'function',
        });
        missing.push({
          name: node.name,
          at: diagnostics.length,
          plain: !callee && expects === 'number' && near.names.length === 0,
        });
        error(
          cell.id,
          map
            ? removedMap(node.name, map)
            : undefinedName(node.name, {
                ...(node.range ? { range: node.range } : {}),
                callee,
                // D33 §2: a name another cell maps to the screen is that cell's only.
                ...(direction !== undefined ? { elsewhere: input.axes[direction] } : {}),
                collection: isCollectionFunction(node.name),
                flowField,
                expects,
                addable: displayOwner(cell.id) === null && !cell.slider,
                near,
                isDefined: name => lookupGlobal(name, true) !== undefined,
              }),
          node.range
        );
      }
      return id;
    };

    /**
     * `@cell` (D63 S4): the position of this cell, or of the cell a
     * display expression belongs to, among the cells that draw, a
     * constant. `input.cellOrdinals` says it once the drawable phase has
     * run (`analyzeWithDefaults`); before that it is 0.
     */
    const cellOrdinal = (node: IdentifierNode): SymbolId => {
      const at = scopeOf;
      const ordinals = input.cellOrdinals;
      if (ordinals !== undefined && ordinals[at] === undefined) {
        if (!reported.has(node.name)) {
          reported.add(node.name);
          error(cell.id, cellOfNothing(), node.range);
        }
        return unresolvedId(node);
      }
      const id = cellOrdinalId(at);
      if (!symbols.has(id)) {
        add({ kind: 'library-constant', id, name: '@cell', value: ordinals?.[at] ?? 0 });
      }
      return id;
    };

    /** An `info` when a bound name hides a definition or a constant; `role` says what it is. */
    const noteHidden = (node: IdentifierNode, where: string): void => {
      const name = node.name;
      if (name.startsWith('(')) return; // a pattern's hidden member (`isPatternClause`)
      const hidden =
        userDefs.get(name) || (complexId && name === input.complex)
          ? `the definition \`${name}\``
          : (languageMeaning(name) ?? libraryMeaning(name, ctx))?.what;
      if (!hidden) return;
      diagnostics.push({
        severity: 'info',
        phase: 'resolve',
        cellId: cell.id,
        ...hidesName(name, where, hidden),
        ...(node.range ? { range: [node.range[0], node.range[1]] as SourceRange } : {}),
      });
    };

    /**
     * A set-builder's parameter (D53 §3): `bound:<cell>/<name>`, with the
     * source offset appended when the cell binds the name twice. It may be
     * an axis name (D53 §3, ticket 1399): inside the comprehension it hides
     * the axis, with no diagnostic, as a function's parameter does.
     */
    const defineBound = (
      node: IdentifierNode,
      continuous: boolean,
      frame: Frame,
      where: string
    ) => {
      const name = node.name;
      if (frame.has(name)) {
        error(cell.id, boundTwice(name, where), node.range);
      } else {
        noteHidden(node, where);
      }
      let id = symbolId(`bound:${cell.id}/${name}`);
      if (symbols.has(id)) id = freshId('bound', name, node);
      add({
        kind: 'bound',
        id,
        name,
        cellId: cell.id,
        continuous,
        ...(node.range ? { range: node.range } : {}),
      });
      frame.set(name, id);
      bindings.set(node, id);
    };

    /**
     * The names a comprehension's definition clauses define (D53 §3,
     * ticket 1344): `local` symbols in the comprehension's frame, which
     * may not repeat a name the comprehension binds or defines.
     */
    const defineLocals = (clauses: readonly AST[], frame: Frame, where: string): void => {
      for (const c of clauses) {
        const names = isAssignmentExpressionNode(c)
          ? [c.left]
          : isDestructureNode(c)
            ? patternNames(c.pattern).map(n => n.name)
            : [];
        for (const n of names) {
          if (frame.has(n.name)) {
            error(cell.id, boundTwice(n.name, where), n.range);
            continue;
          }
          // A pattern's names are bound, as `k` in `k in L` is (ticket 1910).
          if (isPatternClause(c)) noteHidden(n, where);
          let id = symbolId(`local:${cell.id}/${n.name}`);
          if (symbols.has(id)) id = freshId('local', n.name, n);
          add({
            kind: 'local',
            id,
            name: n.name,
            cellId: cell.id,
            ...(n.range ? { range: n.range } : {}),
          });
          frame.set(n.name, id);
          bindings.set(n, id);
        }
      }
    };

    /** A comprehension's definitions' right sides and its conditions, in its scope. */
    const walkClauses = (clauses: readonly AST[], frames: readonly Frame[]): void => {
      const outer = point;
      point = null;
      for (const c of clauses) {
        if (isAssignmentExpressionNode(c) || isDestructureNode(c)) walk(c.right, frames);
        else walk(c, frames);
      }
      point = outer;
    };

    /**
     * The index of a `sum` or `prod` (D53 §6, ticket 1010): a `bound`
     * symbol like a set's parameter, visible in the call's body only. It
     * may not shadow another bound name in scope. It may be an axis name
     * (D53 §3, ticket 1399): inside the call it hides the axis, with no
     * diagnostic, as a function's parameter does.
     */
    const defineIndex = (
      node: IdentifierNode,
      reduction: ReduceOperator,
      frames: readonly Frame[],
      frame: Frame
    ): void => {
      const name = node.name;
      const enclosing = frames.some(f => {
        const id = f.get(name);
        return id !== undefined && symbols.get(id)?.kind === 'bound';
      });
      if (enclosing) {
        error(cell.id, boundOutside(name, reduction), node.range);
      } else {
        noteHidden(node, reduction);
      }
      let id = symbolId(`bound:${cell.id}/${name}`);
      if (symbols.has(id)) id = freshId('bound', name, node);
      add({
        kind: 'bound',
        id,
        name,
        cellId: cell.id,
        continuous: false,
        reduction,
        ...(node.range ? { range: node.range } : {}),
      });
      frame.set(name, id);
      bindings.set(node, id);
    };

    const walk = (node: AST, frames: readonly Frame[]): void => {
      if (isExpressionStatementNode(node)) return walk(node.expression, frames);
      if (isIdentifierNode(node)) {
        bindings.set(node, lookup(node, frames));
        return;
      }
      if (isCallExpressionNode(node)) {
        const callee = lookup(node.callee, frames, { args: node.args.length });
        bindings.set(node.callee, callee);
        const lang = symbols.get(callee);
        // `orbit` counts its members and `fold` reads its list's (ticket 2160).
        if (
          lang?.kind === 'language-function' &&
          (isCollectionFunction(lang.name) || isIterateName(lang.name))
        ) {
          collections = true;
        }
        if (lang?.kind === 'language-function' && phaseStyleOf(lang.name)) phaseStyled = true;
        if (lang?.kind === 'parameter') called = true;
        // `sum(C)`, `prod(C)` (D53 §6, ticket 1342): a hidden index, so a
        // collection whose count varies sums as a `reduce` node does.
        const fn = symbols.get(callee);
        if (fn?.kind === 'language-function' && (fn.name === 'sum' || fn.name === 'prod')) {
          const id = freshId('bound', `#${fn.name}`, node.callee);
          add({
            kind: 'bound',
            id,
            name: `#${fn.name}`,
            cellId: cell.id,
            continuous: false,
            reduction: fn.name,
          });
          reductions.set(node, id);
        }
        // A drawing whose arguments read the axes is a limit (D34 §5). What
        // the call means is `elaborate`'s question.
        const outer = point;
        const s = symbols.get(callee);
        // `flow(F, p, t)` (D52 §8, ticket 1347): its field may read the axes,
        // as any value may; what it means is `elaborate`'s question.
        if (s?.kind === 'language-function' && s.name === 'flow') point = null;
        if (s?.kind === 'language-function' && isDrawingKind(s.name)) point = 'drawing';
        const outerField = flowField;
        node.args.forEach((arg, k) => {
          if (s?.kind === 'language-function') expect(arg, argumentOf(s.name, k));
          flowField = s?.kind === 'language-function' && s.name === 'flow' ? k === 0 : outerField;
          // A point written for a complex argument (ticket 0612) is a
          // number `x + y i`, not a drawn point: its coordinates may read
          // the axes, as the argument it stands for may.
          const inner = isExpressionStatementNode(arg) ? arg.expression : arg;
          if (s?.kind === 'library-function' && s.points && isTupleNode(inner)) {
            for (const e of inner.elements) walk(e, frames);
          } else walk(arg, frames);
        });
        flowField = outerField;
        point = outer;
        return;
      }
      if (isAssignmentExpressionNode(node)) {
        walk(node.left, frames);
        walk(node.right, frames);
        return;
      }
      if (isFunctionDefinitionNode(node)) {
        error(cell.id, functionInside(node.name.name), node.name.range);
        return;
      }
      if (isSumNode(node) || isPowerNode(node) || isLogicalAndNode(node) || isLogicalOrNode(node)) {
        const logical = isLogicalAndNode(node) || isLogicalOrNode(node);
        for (const t of node.terms) {
          if (logical) expect(t, 'boolean');
          walk(t, frames);
        }
        return;
      }
      if (isProductNode(node)) {
        for (const f of node.factors) walk(f, frames);
        return;
      }
      if (isLogicalNotNode(node)) {
        expect(node.arg, 'boolean');
        return walk(node.arg, frames);
      }
      if (isComparisonNode(node)) {
        walk(node.left, frames);
        walk(node.right, frames);
        return;
      }
      if (isArrayExpressionNode(node)) {
        for (const e of node.elements) walk(e, frames);
        return;
      }
      if (isRangeNode(node)) {
        collections = true;
        walk(node.start, frames);
        walk(node.end, frames);
        if (node.step) walk(node.step, frames);
        return;
      }
      // Tuples and collections (D52 §3, D53): what they mean is
      // `elaborate`'s question; here every name in them is bound.
      if (isIndexNode(node)) {
        indexed = true;
        expect(node.object, 'list');
        walk(node.object, frames);
        walk(node.index, frames);
        return;
      }
      // A tuple is a value (D52 §3, ticket 1341): it may read the axes, as
      // a number may. Only a drawn point that reads them is a limit, and
      // the drawable phase says so where the point is drawn.
      if (isTupleNode(node)) {
        for (const e of node.elements) walk(e, frames);
        return;
      }
      if (isFiniteSetNode(node)) {
        // A set's members may read the axes (ticket 1346): a set of
        // graphs. A drawn point that reads them is the drawable phase's.
        for (const e of node.elements) walk(e, frames);
        return;
      }
      if (isSetBuilderNode(node)) {
        // Every name the set binds or defines is visible in its element and
        // in all of its clauses, its ranges included (D53 §3, ticket 1378).
        const outerPoint = point;
        point = null;
        const frame: Frame = new Map();
        const where = node.ordered ? 'list' : 'set';
        for (const b of node.bindings) {
          defineBound(b.variable, isContinuousBinding(b), frame, where);
        }
        // Member `i` of several clauses binds each to its digit of `i`,
        // which `floor` computes (ticket 2540).
        if (node.bindings.length > 1) collections = true;
        const inner = [...frames, frame];
        defineLocals(node.clauses ?? [], frame, where);
        for (const b of node.bindings) {
          walkDomain(b, inner);
        }
        walkClauses(node.clauses ?? [], inner);
        point = outerPoint;
        walk(node.element, inner);
        return;
      }
      if (isReduceNode(node)) {
        // The index and the other clauses' names are the call's, visible in
        // its body and all of its clauses, the ranges included (D53 §3, §6;
        // tickets 1344, 1378).
        const more = node.clauses ?? [];
        const extra = more.filter(isBindingNode);
        const frame: Frame = new Map();
        defineIndex(node.binding.variable, node.operator, frames, frame);
        for (const b of extra) {
          if (frame.has(b.variable.name)) {
            error(cell.id, boundTwice(b.variable.name, node.operator), b.variable.range);
          } else defineIndex(b.variable, node.operator, frames, frame);
        }
        const rest = more.filter(c => !isBindingNode(c));
        defineLocals(rest, frame, node.operator);
        for (const b of [node.binding, ...extra]) {
          walkDomain(b, [...frames, frame]);
        }
        walkClauses(rest, [...frames, frame]);
        walk(node.body, [...frames, frame]);
        return;
      }
      // A string's `${…}` placeholders (D34 §4, ticket 0469): ordinary
      // expressions of the cell; one that reads the axes is a limit.
      if (isTemplateNode(node)) {
        if (node.holes.length > 0) templated = true;
        const outer = point;
        point = 'placeholder';
        for (const hole of node.holes) walk(hole, frames);
        point = outer;
        return;
      }
      if (isValueNode(node)) return;
    };

    const top = isExpressionStatementNode(cell.ast) ? cell.ast.expression : cell.ast;
    const drawsPair = displayOwner(cell.id) === null && isTupleNode(top);
    const names = destructured.get(cell.id);
    if (cell.form.kind === 'definition' && isAssignmentExpressionNode(top) && ownId) {
      bindings.set(top.left, ownId);
      walk(top.right, []);
    } else if (isDestructureNode(top) && names) {
      patternNames(top.pattern).forEach((n, i) => bindings.set(n.name, names[i]));
      walk(top.right, []);
    } else if (cell.form.kind === 'function-definition' && isFunctionDefinitionNode(top) && ownId) {
      bindings.set(top.name, ownId);
      const params = paramIds.get(cell.id) ?? [];
      const frame: Frame = new Map();
      top.params.forEach((p, i) => {
        bindings.set(p, params[i]);
        frame.set(p.name, params[i]);
      });
      walk(top.body, [frame]);
    } else {
      // D36 §2 (ticket 0487): a set's `omit` reads the set's parameters,
      // at the point being drawn; so does any other display expression of
      // the set (D54 §3, tickets 0540, 0581), computed per element. The
      // drawable phase says whether the property may vary there.
      const owner = displayOwner(cell.id);
      const params: Frame = new Map();
      // D40 C5 (ticket 1313): `value` is the owner's drawn value, a scope
      // around the expression like a comprehension's names, so a
      // parameter of the owner's set, or a name the expression binds,
      // hides it. Whether the owner's drawing has a value is `elaborate`'s
      // and the drawable phase's question.
      const drawn: Frame = new Map();
      if (owner !== null) {
        drawn.set('@value', drawnValueId(owner.cellId));
        // D63 S4: `@index`, the element's position; `elaborate` writes it
        // from the drawing's parameters, or says why there is none.
        drawn.set('@index', elementIndexId(owner.cellId));
        // D65 F4: what the drawing shows is measured for its display only.
        for (const name of Object.keys(MEASURES) as MeasureName[]) {
          const id = symbolId(`lang:${name}`);
          if (!symbols.has(id)) add({ kind: 'language-function', id, name });
          drawn.set(name, id);
        }
      }
      // D59 P3 (ticket 2314): `selected`, whether the owner's drawing is
      // the plot's selection, is the hidden boolean `parse` added for it.
      const selected = owner !== null ? userDefs.get(selectedName(owner.cellId)) : undefined;
      if (selected !== undefined) drawn.set(SELECTED, selected.id);
      // Ticket 2228: `draggable`, whether a pointer can drag the owner's
      // point, likewise.
      const draggable = owner !== null ? userDefs.get(draggableName(owner.cellId)) : undefined;
      if (draggable !== undefined) drawn.set(DRAGGABLE, draggable.id);
      if (owner !== null && !defaulted) {
        for (const s of symbols.values()) {
          if (
            s.kind === 'bound' &&
            !s.reduction &&
            s.flow === undefined &&
            s.cellId === owner.cellId &&
            !params.has(s.name)
          ) {
            params.set(s.name, s.id);
          }
        }
        // The names its clauses define, `m := 2*k` or `(u, v) in P`
        // (ticket 1402).
        const owned = parsed.cells.find(c => c.id === owner.cellId)?.form;
        const set = owned?.kind === 'expression' ? owned.body : undefined;
        for (const c of (set && isSetBuilderNode(set) && set.clauses) || []) {
          const names = isAssignmentExpressionNode(c)
            ? [c.left]
            : isDestructureNode(c)
              ? patternNames(c.pattern).map(n => n.name)
              : [];
          for (const { name } of names) {
            const id = symbolId(`local:${owner.cellId}/${name}`);
            if (symbols.has(id) && !params.has(name)) params.set(name, id);
          }
        }
      }
      walk(top, [...(drawn.size > 0 ? [drawn] : []), ...(params.size > 0 ? [params] : [])]);
      if (owner !== null && [...bindings.values()].includes(drawnValueId(owner.cellId))) {
        const id = drawnValueId(owner.cellId);
        if (!symbols.has(id)) {
          const asked = input.cells.find(c => c.id === owner.cellId)?.displayType;
          add({
            kind: 'definition',
            id,
            name: '@value',
            origin: { cellId: owner.cellId },
            drawn: { reduces: REDUCING_TYPES.has(asked ?? '') },
          });
        }
      }
      if (owner !== null && [...bindings.values()].includes(elementIndexId(owner.cellId))) {
        const id = elementIndexId(owner.cellId);
        if (!symbols.has(id)) {
          add({ kind: 'definition', id, name: '@index', origin: { cellId: owner.cellId } });
          // A written list drawn with its index is drawn over a hidden
          // parameter that counts its members (`elaborate`).
          const hidden = elementIndexParameterId(owner.cellId);
          add({
            kind: 'bound',
            id: hidden,
            name: '@index',
            cellId: owner.cellId,
            continuous: false,
          });
        }
        // Its arithmetic calls `floor`, as a range's count does.
        collections = true;
      }
    }

    // A pair that reads one undefined name is a curve somebody left the
    // range out of (D68, ticket 1430).
    const [only] = missing;
    if (drawsPair && !own && missing.length === 1 && only.plain && !readsScreen(bindings)) {
      const problem = undefinedInPair(only.name, cell.source);
      if (problem) {
        const { severity, phase, cellId, range } = diagnostics[only.at];
        diagnostics[only.at] = { severity, phase, cellId, ...(range ? { range } : {}), ...problem };
      }
    }

    const screen = screens.get(cell.id);
    return {
      ...cell,
      ...(ownId ? { defines: ownId } : {}),
      ...(names ? { destructures: names } : {}),
      ...(reductions.size > 0 ? { reductions } : {}),
      bindings,
      ...(screen ? { screen } : {}),
    };
  });

  // A range's count, and a member read by an index known only when it
  // runs (ticket 1372), are arithmetic elaborate writes with these; so is
  // a CSS clamp on a color string's placeholder (ticket 1985).
  // `themeColor(n)` (D63 S4) wraps n with `floor`.
  // `re` and `im` put complex vertices beside pairs (ticket 1931).
  const themed = symbols.has(symbolId('color:themeColor'));
  if (collections || indexed || templated || themed) {
    for (const fn of ['floor', 'max', 'min', 're', 'im']) {
      const id = symbolId(`lib:${fn}`);
      if (!symbols.has(id) && ctx.registry.hasOperation(fn)) {
        add({ kind: 'library-function', id, name: fn, arities: ctx.registry.getArities(fn) });
      }
    }
  }

  // D52 §3 (ticket 1341): a complex number's components `w[0]` and `w[1]`
  // are `re(w)` and `im(w)`, calls elaborate builds; so is a complex field
  // of `flow`, `(re(f), im(f))` (ticket 1076), and the point a complex
  // number is where a parameter bound to an expression in the axes is
  // called with one (ticket 2696).
  const flows = symbols.has(symbolId(`lang:${FLOW_NAME}`));
  if (((indexed || flows || called) && input.complex !== null) || templated) {
    for (const fn of ['re', 'im']) {
      const id = symbolId(`lib:${fn}`);
      if (!symbols.has(id) && ctx.registry.hasOperation(fn)) {
        add({ kind: 'library-function', id, name: fn, arities: ctx.registry.getArities(fn) });
      }
    }
  }

  // Ticket 1955: two strings whose numbers could run together are compared
  // by a call elaborate builds.
  if (templated && ctx.registry.hasOperation(SAME_TEXT)) {
    const id = symbolId(`lib:${SAME_TEXT}`);
    const arities = ctx.registry.getArities(SAME_TEXT);
    if (!symbols.has(id)) add({ kind: 'library-function', id, name: SAME_TEXT, arities });
  }

  // Ticket 2196: the operations a derivative's rules call, and those the
  // derivatives of these call in turn.
  if (
    input.options?.fieldGradients ||
    DERIVATIVE_NAMES.some(name => symbols.has(symbolId(`lang:${name}`)))
  ) {
    const needed = ['pow', ...[...symbols.values()].flatMap(libraryName)];
    const seen = new Set<string>();
    while (needed.length > 0) {
      const name = needed.pop()!;
      const rule = seen.has(name) ? undefined : ctx.registry.getDerivative(name);
      seen.add(name);
      for (const fn of rule ? ruleCalls(rule) : []) {
        const id = symbolId(`lib:${fn}`);
        if (!symbols.has(id) && ctx.registry.hasOperation(fn)) {
          add({ kind: 'library-function', id, name: fn, arities: ctx.registry.getArities(fn) });
        }
        needed.push(fn);
      }
    }
  }

  // Ticket 2236: `phasePaint(w)` is the phase `arg(w)` and the modulus
  // `abs(w)`, calls elaborate builds.
  if (phaseStyled) {
    for (const fn of ['arg', 'abs']) {
      const id = symbolId(`lib:${fn}`);
      if (!symbols.has(id) && ctx.registry.hasOperation(fn)) {
        add({ kind: 'library-function', id, name: fn, arities: ctx.registry.getArities(fn) });
      }
    }
  }

  // D33 §1 (ticket 0387): a complex value drawn as a heatmap or contour is
  // reduced by a call the drawable phase synthesizes (`abs(e)`, …), which
  // needs its library symbol whether or not any cell wrote the name.
  if (input.cells.some(c => REDUCING_TYPES.has(c.displayType ?? ''))) {
    for (const fn of Object.values(PART_FUNCTIONS)) {
      const id = symbolId(`lib:${fn}`);
      if (!symbols.has(id) && ctx.registry.hasOperation(fn)) {
        add({ kind: 'library-function', id, name: fn, arities: ctx.registry.getArities(fn) });
      }
    }
  }

  return {
    value: {
      symbols: createSymbolTable(symbols.values()),
      cells,
      ...(parsed.texts ? { texts: parsed.texts } : {}),
      view: { axes: input.axes.map(a => axisIds.get(a) as SymbolId), complex: complexId },
      poisoned,
      ...(input.themeColors ? { themeColors: input.themeColors } : {}),
      themeMaps: {
        sequential: themeValue('sequential', input)!,
        diverging: themeValue('diverging', input)!,
        cyclic: themeValue('cyclic', input)!,
      },
    },
    diagnostics,
  };
}

/** What a name means before a cell defines it (D18 rule 4), said after "not". */
interface Meaning {
  what: string;
  /** A library name's is a warning; a drawing's, or a name's newer than some plots, an `info`. */
  severity: 'warning' | 'info';
}

/** The meaning of a name the language itself has: a drawing, a color function, `if`, `flow`, … */
function languageMeaning(name: string): Meaning | undefined {
  const fn = (usage: string, severity: Meaning['severity']): Meaning => ({
    what: `the function \`${usage}\``,
    severity,
  });
  if (isDrawingKind(name)) {
    return { what: `the drawing \`${DRAWING_CONSTRUCTORS[name].usage}\``, severity: 'info' };
  }
  if (isFitFunctionName(name)) return fn(FIT_USAGES[name], 'warning');
  if (isColorFunctionName(name)) return fn(COLOR_FUNCTIONS[name].usages[0], 'warning');
  if (isConditionalName(name)) return fn(CONDITIONAL_USAGE, 'warning');
  if (isViewName(name)) return fn(VIEW_USAGE, 'info');
  if (isFormatName(name)) return fn(FORMAT_USAGE, 'info');
  if (isIterateName(name)) return fn(ITERATE_USAGE[name], 'info');
  if (isDerivativeName(name)) return fn(DERIVATIVE_USAGE[name], 'info');
  if (isFlowName(name)) return fn(FLOW_USAGE, 'info');
  return undefined;
}

/**
 * The meaning a library gives `name`: the constant `e ≈ 2.71828`, the
 * function `sin`. Undefined when the name collides with nothing; a host
 * value is an `@` name (D63), which no definition can take.
 */
function libraryMeaning(name: string, ctx: CompileContext): Meaning | undefined {
  const constant = ctx.registry.getConstant(name);
  const whats = [
    constant ? `the constant \`${name} ${formatScalar(toScalar(constant.value))}\`` : '',
    ctx.registry.hasOperation(name) ? `the function \`${name}\`` : '',
  ].filter(Boolean);
  return whats.length > 0 ? { what: whats.join(' or '), severity: 'warning' } : undefined;
}

/**
 * How many undefined names of a program are compared with every name it
 * defines. Without an end, a program of n cells that each read an
 * undefined name takes n² comparisons: 10 s for 2000 of them.
 */
const SUGGESTIONS_MAX = 100;

/** What argument `k` of the language's function `name` is, where it is not a number. */
function argumentOf(name: string, k: number): Expected | undefined {
  if (isDrawingKind(name)) {
    const { slots, vertices } = DRAWING_CONSTRUCTORS[name];
    return vertices || slots[k] === 'position' ? 'point' : undefined;
  }
  if (name === 'zeros' || name === 'poles') return k === 0 ? 'function' : undefined;
  if (isFlowName(name)) return k === 0 ? 'function' : k === 1 ? 'point' : undefined;
  if (isIterateName(name))
    return k === 0 ? 'function' : name === 'fold' && k === 2 ? 'list' : undefined;
  if (isDerivativeName(name)) return 'function';
  if (isConditionalName(name)) return k === 0 ? 'boolean' : undefined;
  return isCollectionFunction(name) && k === 0 ? 'list' : undefined;
}

const libraryName = (s: Symbol): string[] => (s.kind === 'library-function' ? [s.name] : []);

/** `≈ 2.71828` for a rounded value, `= 2` for an exact one. */
function formatScalar(value: Scalar): string {
  if (typeof value === 'boolean') return `= ${value}`;
  const fmt = (v: number) => {
    const short = Number(v.toPrecision(6));
    return { text: String(short), exact: short === v };
  };
  if (typeof value === 'number') {
    const { text, exact } = fmt(value);
    return `${exact ? '=' : '≈'} ${text}`;
  }
  const re = fmt(value.re);
  const im = fmt(value.im);
  const sign = value.im < 0 ? '-' : '+';
  const imText = String(Math.abs(Number(im.text)));
  return `${re.exact && im.exact ? '=' : '≈'} ${re.text} ${sign} ${imText}i`;
}

/** Where a definition writes the name it defines. */
function definedAt({ ast }: ParsedCell): SourceRange | undefined {
  const top = ast && isExpressionStatementNode(ast) ? ast.expression : ast;
  if (top && isAssignmentExpressionNode(top)) return top.left.range;
  return top && isFunctionDefinitionNode(top) ? top.name.range : undefined;
}

/** A real literal, or a negated one (`-1.5` parses as `-1 * 1.5`). */
function isRealLiteral(ast: AST): boolean {
  if (isValueNode(ast)) return isRealValue(ast.value);
  if (isProductNode(ast) && ast.factors.length === 2) {
    const [a, b] = ast.factors;
    return (
      isValueNode(a) &&
      isRealValue(a.value) &&
      a.value.value === -1 &&
      isValueNode(b) &&
      isRealValue(b.value)
    );
  }
  return false;
}

function toScalar(value: unknown): Scalar {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value && typeof value === 'object') {
    const v = value as { re?: unknown; im?: unknown };
    if (typeof v.re === 'number' && typeof v.im === 'number') return { re: v.re, im: v.im };
  }
  return NaN;
}

/** A name `display.axes` may list: an identifier, as the tokenizer reads one. */
const NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Why `display.axes` does not apply to this cell (D33 §2 "Where it may
 * appear"), or null. Only a cell that draws an expression or a relation
 * takes a mapping.
 */
function axesPlacementProblem(cell: ParsedCell, listed: readonly unknown[]): NameProblem | null {
  const form = cell.form;
  const names = listed.every(n => typeof n === 'string' && NAME.test(n)) && listed.length > 0;
  const params = names ? listed.join(', ') : 'p, q';
  if (form === null) return null;
  switch (form.kind) {
    case 'definition':
      return axesOnDefinition(form.name, `${form.name}(${params})`);
    case 'function-definition':
      return axesOnDefinition(`${form.name}(…)`);
    case 'destructure':
      return axesOnDefinition(serialize(form.pattern));
    case 'shader':
      return axesOnShader();
    case 'expression': {
      const b = form.body;
      if (isTupleNode(b) || isFiniteSetNode(b) || isSetBuilderNode(b)) {
        const swapped =
          isTupleNode(b) && b.elements.length === 2
            ? `(${[b.elements[1], b.elements[0]].map(e => serialize(e)).join(', ')})`
            : undefined;
        const what = isTupleNode(b) ? 'a point' : 'a set';
        return axesOnPoint(what, swapped && swapped.length <= 40 ? swapped : undefined);
      }
      // D34 §2: a drawing's positions are points.
      if (isCallExpressionNode(b) && isDrawingKind(b.callee.name)) {
        return axesOnPoint('a drawing');
      }
      // D52 §8: `flow(…)` is a tuple.
      if (isCallExpressionNode(b) && isFlowName(b.callee.name)) {
        return axesOnPoint('the point `flow` gives');
      }
      return null;
    }
    case 'relation':
      return null;
  }
}
