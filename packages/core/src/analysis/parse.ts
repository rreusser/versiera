/**
 * Phase 1: parse (docs/compiler.md §2.1).
 *
 * Parses every cell and reads its statement form from the AST's shape.
 * A cell that fails to parse keeps `ast: null` and gets a `parse` error;
 * the rest of the program goes on.
 *
 * Cells parse with end-of-input recovery (ticket 0545): text that is only
 * incomplete at its end (`y = sin(x) + `, `a * (`) is read completed, with
 * a `parse` warning (code `incomplete-input`) at the insertion, so a plot
 * does not blank on every keystroke. The library API parses strictly
 * unless asked (`math.parse(src, { recover: true })`).
 *
 * An empty cell (ticket 1396), whose text is empty or only whitespace,
 * is a cell with no value yet, not a mistake: no AST, no form and no
 * diagnostic. It draws nothing and defines nothing.
 */

import { systemName } from './system-names.js';
import type { AST, TupleNode } from '../parser/ast.js';
import type { Recovery } from '../parser/recover.js';
import {
  CallExpressionNode,
  ComparisonNode,
  DestructureNode,
  IdentifierNode,
  createRealNode,
  createStringNode,
  setRange,
  isAssignmentExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isDestructureNode,
  patternNames,
  isFunctionDefinitionNode,
  isIdentifierNode,
  isTupleNode,
  isValueNode,
} from '../parser/ast.js';
import { isBooleanValue } from '../values/main.js';
import { planeSets } from './plane-set.js';
import { spreadRanges } from './spread-ranges.js';
import { serialize } from '../parser/serialize.js';
import { parseRecovering } from '../parser/recover.js';
import { repair } from '../parser/repair.js';
import { ParserError, TokenizerError, type Fix } from '../parser/error.js';
import { systemName as systemNameTaken } from '../parser/messages.js';
import type { ParseOptions } from '../parser/parse.js';
import { displayCellId } from './display.js';
import { MAIN_IMAGE, scanShader } from './shader.js';
import { derivativeDefinition } from './derivative.js';
import type { OperationRegistry } from '@versiera/mathlib';
import type { CellInput, Diagnostic, PhaseResult, ProgramInput, SourceRange } from './input.js';
import {
  BOOLEAN_NUMBER,
  UNBOUNDED,
  definitionAst,
  editableError,
  expandEditable,
  type EditableType,
  type LiteralNames,
} from './editable.js';
import { notSupported } from './limits.js';

export type StatementForm =
  | { kind: 'definition'; name: string; nameRange: SourceRange; body: AST } // m := 7
  | { kind: 'function-definition'; name: string; params: readonly string[]; body: AST } // f(t) := …
  /** `(u, v) := p` (D52 §3, ticket 1341): one name per component. */
  | { kind: 'destructure'; pattern: TupleNode; body: AST }
  | { kind: 'relation'; op: '='; left: AST; right: AST } // y = sin(x), x^2 + y^2 = 1
  | { kind: 'expression'; body: AST } // sin(x), 1 / z
  /**
   * A shader cell (D31): its `u.<name>` references, as identifiers with
   * ranges into the WGSL, which `resolve` binds like any other.
   */
  | { kind: 'shader'; references: readonly IdentifierNode[] };

export interface ParsedCell {
  id: string;
  source: string;
  /** null on parse error, and for a shader cell (its text is WGSL). */
  ast: AST | null;
  /** null on parse error, for `y = ` and for an empty cell (ticket 1396). */
  form: StatementForm | null;
  slider?: CellInput['slider'];
  displayType?: string;
  /**
   * D60 E1 (ticket 2375): the cell's value is live, held by the hidden
   * sliders `numbers` names, in the value's order. Absent for a real: a
   * live real is a slider. `owner` is the cell the value belongs to when
   * this is a hidden part of it: the tuple an editable destructure reads
   * (ticket 2390).
   */
  editable?: { type: EditableType; numbers: readonly string[]; owner?: string };
  /**
   * Ticket 2375: a hidden definition that holds part of another cell's
   * live value: one of its numbers, or the tuple an editable destructure
   * reads (ticket 2390).
   */
  part?: true;
  /** Ticket 2391: the hidden number is an index into `ParsedProgram.texts`. */
  text?: true;
}

export interface ParsedProgram {
  cells: readonly ParsedCell[];
  /**
   * The texts the editable strings hold as written, which their hidden
   * numbers index (ticket 2391). Absent when there are none.
   */
  texts?: readonly string[];
}

/**
 * Read a statement form from a parsed cell AST: `:=` assignment →
 * definition; a function definition → function-definition; `=` as an
 * assignment or a comparison → relation; anything else → expression.
 */
export function statementForm(ast: AST): StatementForm {
  const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (isAssignmentExpressionNode(inner)) {
    if (inner.operator === ':=') {
      return {
        kind: 'definition',
        name: inner.left.name,
        nameRange: inner.left.range ?? [0, 0],
        body: inner.right,
      };
    }
    return { kind: 'relation', op: '=', left: inner.left, right: inner.right };
  }
  if (isDestructureNode(inner)) {
    return { kind: 'destructure', pattern: inner.pattern, body: inner.right };
  }
  if (isFunctionDefinitionNode(inner)) {
    return {
      kind: 'function-definition',
      name: inner.name.name,
      params: inner.params.map(p => p.name),
      body: inner.body,
    };
  }
  if (isComparisonNode(inner) && inner.operator === '=') {
    return { kind: 'relation', op: '=', left: inner.left, right: inner.right };
  }
  return { kind: 'expression', body: inner };
}

/**
 * Whether a cell's text is empty or only whitespace (ticket 1396): a cell
 * with no value yet, which reports nothing.
 */
export function isEmptySource(source: string): boolean {
  return source.trim() === '';
}

/**
 * Ticket 2261: the name of the hidden slider behind the checkbox `name`,
 * and the id of its cell. The viewer sets it through this name.
 */
export function checkboxName(name: string): string {
  return `checkbox_${name}`;
}

/** Ticket 2261: the id of the hidden slider cell of checkbox cell `id`. */
export function checkboxCellId(id: string): string {
  return `${id}:checkbox`;
}

/** The boolean a definition's body is, when it is the literal `true` or `false`. */
export function booleanLiteral(body: AST): boolean | null {
  return isValueNode(body) && isBooleanValue(body.value) ? body.value.value : null;
}

/**
 * Ticket 2261: a checkbox cell `h := false` as two cells: the hidden
 * slider `checkbox_h := 0` in 0..1 with step 1, and `h := checkbox_h != 0`
 * under the cell's own id. A condition of sliders is a uniform (D45 B5),
 * so a toggle builds nothing. Any other cell with `checkbox` is an error
 * and is read as written.
 */
function checkboxCells(cell: ParsedCell, diagnostics: Diagnostic[]): readonly ParsedCell[] {
  const form = cell.form;
  const value = form?.kind === 'definition' ? booleanLiteral(form.body) : null;
  if (form?.kind !== 'definition' || value === null) {
    // A cell that did not parse has its own error.
    if (form !== null) {
      diagnostics.push({
        severity: 'error',
        phase: 'resolve',
        cellId: cell.id,
        message:
          form.kind === 'definition'
            ? `\`${form.name}\` is a checkbox, so its value is \`true\` or \`false\`; write one of them`
            : 'a checkbox sets a name to true or false; write a definition, such as `a := true`',
        code: 'checkbox-value',
        ...(form.kind === 'definition' && form.body.range
          ? { range: [form.body.range[0], form.body.range[1]] as SourceRange }
          : {}),
      });
    }
    return [cell];
  }
  const hidden = checkboxName(form.name);
  const slider = parseRecovering(`${hidden} := ${value ? 1 : 0}`).ast;
  const read = parseRecovering(`${form.name} := ${hidden} != 0`).ast;
  if (!slider || !read) return [cell];
  return [
    {
      id: checkboxCellId(cell.id),
      source: '',
      ast: slider,
      form: statementForm(slider),
      slider: { ...BOOLEAN_NUMBER },
      part: true,
    },
    {
      ...cell,
      ast: read,
      form: { ...statementForm(read), nameRange: form.nameRange } as StatementForm,
      editable: { type: { kind: 'boolean' }, numbers: [hidden] },
    },
  ];
}

/** The names a statement defines. */
function definedNames(form: StatementForm | null): string[] {
  if (form?.kind === 'definition' || form?.kind === 'function-definition') return [form.name];
  return form?.kind === 'destructure' ? patternNames(form.pattern).map(n => n.name.name) : [];
}

/** Whether `type` has as many components as `pattern` names, at every level. */
function fits(pattern: AST, type: EditableType): boolean {
  if (!isTupleNode(pattern)) return true;
  return (
    type.kind === 'tuple' &&
    type.components.length === pattern.elements.length &&
    pattern.elements.every((e, k) => fits(e, type.components[k]))
  );
}

/**
 * D60 E1 (ticket 2375): an editable cell `P := (1, 2)` as its hidden
 * sliders and its value read from them (`editable.ts`). A real is itself
 * a slider with no range. A cell that is not a definition of a literal of
 * an editable type is an error and is read as written. `expanded` holds the names already expanded,
 * so a second definition of a name, which is an error of its own, adds no
 * second set of hidden sliders.
 *
 * An editable destructure `(a, b) := (1, 2)` (ticket 2390) makes each
 * name live: its literal is held as a hidden tuple named `(a, b)`, as
 * `P := (1, 2)` holds one, and the cell reads `(a, b) := (a, b)`. The
 * cell's live value is that tuple.
 */
function editableCells(
  cell: ParsedCell,
  diagnostics: Diagnostic[],
  expanded: Set<string>,
  texts: string[],
  names: LiteralNames
): readonly ParsedCell[] {
  const form = cell.form;
  if (form === null) return [cell]; // it has its own error, or is empty
  if (form.kind !== 'definition' && form.kind !== 'destructure') {
    diagnostics.push(
      editableError(
        cell.id,
        'an editable cell is a definition whose value is written out, such as `P := (1, 2)` or `(a, b) := (1, 2)`'
      )
    );
    return [cell];
  }
  const destructure = form.kind === 'destructure';
  const name = destructure ? serialize(form.pattern) : form.name;
  const expansion = expandEditable(name, form.body, texts, names);
  if (expansion === null) return [cell];
  if ('error' in expansion) {
    diagnostics.push(editableError(cell.id, expansion.error, form.body.range));
    return [cell];
  }
  if ('limit' in expansion) {
    diagnostics.push(
      notSupported(expansion.limit, {
        phase: 'resolve',
        cellId: cell.id,
        ...(form.body.range ? { range: form.body.range } : {}),
      })
    );
    return [cell];
  }
  const { type, body, numbers } = expansion;
  // A destructure of anything but a tuple its pattern fits is a type error of its own.
  if (destructure && !fits(form.pattern, type)) {
    return [cell];
  }
  if (expanded.has(name)) return [cell];
  expanded.add(name);
  const parts = numbers.map((n): ParsedCell => {
    const value = definitionAst(n.name, createRealNode(n.value), n.range);
    return {
      id: `${cell.id}:${n.name}`,
      source: '',
      ast: value,
      form: statementForm(value),
      slider: { ...n.slider },
      part: true,
      ...(n.text ? { text: true as const } : {}),
    };
  });
  const live = { type, numbers: numbers.map(n => n.name) };
  if (form.kind === 'destructure') {
    const held = definitionAst(name, body, form.body.range);
    const tuple: ParsedCell = {
      id: `${cell.id}:${name}`,
      source: '',
      ast: held,
      form: statementForm(held),
      editable: { ...live, owner: cell.id },
      part: true,
    };
    const read = new IdentifierNode(name);
    const ast = new DestructureNode(
      form.pattern,
      form.body.range ? setRange(read, form.body.range) : read
    );
    const own: ParsedCell = { ...cell, ast, form: { ...form, body: ast.right } };
    return [...parts, tuple, own];
  }
  const ast = definitionAst(form.name, body, form.nameRange);
  const own: ParsedCell = {
    ...cell,
    ast,
    form: { kind: 'definition', name: form.name, nameRange: form.nameRange, body },
    ...(type.kind === 'real' ? { slider: { ...UNBOUNDED } } : {}),
    // A real is a slider, which is live already.
    ...(type.kind === 'real' ? {} : { editable: live }),
  };
  return [...parts, own];
}

/**
 * `registry` counts a library function's arguments for `g := grad(atan2)`;
 * without it a library function is read as one of one argument.
 */
export function parseProgram(
  input: ProgramInput,
  registry?: OperationRegistry
): PhaseResult<ParsedProgram> {
  const diagnostics: Diagnostic[] = [];
  const expanded = new Set<string>();
  const texts: string[] = [];
  const options = functionNames(input, registry);
  const read = input.cells.map(parseCell);
  // A name a cell defines is that cell's, not the library's (ticket 2792).
  const names: LiteralNames = {
    ...(registry ? { registry } : {}),
    defined: new Set(read.flatMap(cell => definedNames(cell.form))),
  };
  const cells: ParsedCell[] = input.cells.flatMap((cell, k): readonly ParsedCell[] => {
    const parsed = read[k];
    if (cell.checkbox) return checkboxCells(parsed, diagnostics);
    // D60 E2: a cell with `slider` is live already, whatever `editable` says.
    return cell.editable && !cell.slider
      ? editableCells(parsed, diagnostics, expanded, texts, names)
      : [parsed];
  });
  function parseCell(cell: CellInput): ParsedCell {
    const base = {
      id: cell.id,
      source: cell.source,
      ...(cell.slider ? { slider: cell.slider } : {}),
      ...(cell.displayType !== undefined ? { displayType: cell.displayType } : {}),
    };
    if (cell.kind === 'shader') {
      const form = shaderForm(cell.source);
      if (form) return { ...base, ast: null, form };
      // D31 §1 as amended: no entry point, nothing to draw.
      diagnostics.push(noEntryDiagnostic(cell.id));
      return { ...base, ast: null, form: null };
    }
    // An empty cell (ticket 1396): nothing yet, and nothing to report.
    if (isEmptySource(cell.source)) return { ...base, ast: null, form: null };
    try {
      const { ast: written, recovery } = parseRecovering(cell.source, options);
      const ast =
        written && planeSets(spreadRanges(written), cell.axes ?? input.axes, input.complex);
      if (recovery) diagnostics.push(incompleteWarning(cell.id, recovery));
      // `y = ` (owner, 2026-12-12): a warning, no AST, draws nothing.
      if (!ast) return { ...base, ast: null, form: null };
      const form = statementForm(ast);
      // D63 S1: `@a = 3` reads as defining `@a`, which only the system names.
      const named = form.kind === 'relation' ? form.left : undefined;
      if (
        named &&
        isIdentifierNode(named) &&
        named.name.startsWith('@') &&
        !systemName(named.name)
      ) {
        const right = form.kind === 'relation' ? form.right.range : undefined;
        const taken = systemNameTaken(
          named.name,
          named.range ? [...named.range] : [0, 0],
          right?.[0]
        );
        diagnostics.push(parseErrorDiagnostic(taken, cell.id, cell.source, options));
        return { ...base, ast: null, form: null };
      }
      return { ...base, ast, form };
    } catch (e) {
      diagnostics.push(parseErrorDiagnostic(e, cell.id, cell.source, options));
      return { ...base, ast: null, form: null };
    }
  }
  // Display expressions (ticket 0063): one anonymous expression cell
  // each, after the cells, so they never change a cell's position.
  const displays: ParsedCell[] = [];
  for (const cell of input.cells) {
    for (const [property, source] of Object.entries(cell.display ?? {})) {
      const id = displayCellId(cell.id, property);
      const parsed = parseDisplay(id, source, diagnostics, options);
      const choices = cell.choices?.[property];
      displays.push(choices ? choiceIndex(parsed, choices) : parsed);
    }
  }
  cells.push(
    ...stateCells(SELECTED, input, cells, displays, diagnostics),
    ...stateCells(DRAGGABLE, input, cells, displays, diagnostics),
    ...displays
  );
  const forms = cells.map(c => c.form);
  return {
    value: { cells: cells.map(namedDerivative), ...(texts.length > 0 ? { texts } : {}) },
    diagnostics,
  };

  /** `fp := diff(f)` (ticket 2196) is the function it names. */
  function namedDerivative(cell: ParsedCell): ParsedCell {
    if (cell.form?.kind !== 'definition') return cell;
    const { name, nameRange, body } = cell.form;
    const ast = derivativeDefinition(
      name,
      nameRange,
      body,
      forms,
      fn => registry?.getArities(fn)[0]
    );
    return ast ? { ...cell, ast, form: statementForm(ast) } : cell;
  }
}

/**
 * D59 P3 (ticket 2314): the name `selected` in a cell's display
 * expressions is whether the plot's selection is that cell's drawing.
 */
export const SELECTED = 'selected';

/**
 * Ticket 2314: the hidden slider that holds whether the drawing of
 * `cellId` is selected, 0 or 1. The viewer sets it through this name
 * (`setUniform(symbolId(`def:${selectionSliderName(id)}`), 1)`); no
 * identifier can spell it.
 */
export function selectionSliderName(cellId: string): string {
  return `selected#${cellId}`;
}

/** Ticket 2314: the hidden boolean `selected` reads in the display expressions of `cellId`. */
export function selectedName(cellId: string): string {
  return `selected(${cellId})`;
}

/** Whether `ast` reads the identifier `name` anywhere (a scope that binds it included). */
function mentions(ast: unknown, name: string): boolean {
  if (ast === null || typeof ast !== 'object') return false;
  if (isIdentifierNode(ast)) return ast.name === name;
  return Object.values(ast).some(v =>
    Array.isArray(v) ? v.some(x => mentions(x, name)) : mentions(v, name)
  );
}

/**
 * Ticket 2228: the name `draggable` in a point cell's display
 * expressions is whether a pointer can drag the point.
 */
export const DRAGGABLE = 'draggable';

/**
 * Ticket 2228: the hidden slider that holds whether the points of
 * `cellId` have a drag handle, 0 or 1, as `selectionSliderName` holds
 * `selected`. The viewer sets it once it has found the handles.
 */
export function draggableSliderName(cellId: string): string {
  return `${DRAGGABLE}#${cellId}`;
}

/** Ticket 2228: the hidden boolean `draggable` reads in the display expressions of `cellId`. */
export function draggableName(cellId: string): string {
  return `${DRAGGABLE}(${cellId})`;
}

/**
 * The hidden boolean a drawing-state name (`selected`, `draggable`)
 * reads in the display expressions of `cellId`.
 */
export function stateName(name: string, cellId: string): string {
  return `${name}(${cellId})`;
}

/**
 * D59 P3 (ticket 2314), ticket 2228: for each cell whose display
 * expressions read `name` (`selected`, `draggable`), two hidden cells, as
 * a checkbox has (ticket 2261): the slider `<name>#<id> := 0` in 0..1
 * with step 1, which the viewer sets, and `<name>(<id>) := <name>#<id>
 * != 0`, which `resolve` binds `name` to in that cell's display
 * expressions only. A condition of sliders is a uniform, so selecting,
 * or finding a drag handle, builds nothing. A cell that defines `name`
 * replaces it, with an `info`, as a definition replaces a host value
 * (ticket 0058).
 */
function stateCells(
  name: string,
  input: ProgramInput,
  cells: readonly ParsedCell[],
  displays: readonly ParsedCell[],
  diagnostics: Diagnostic[]
): ParsedCell[] {
  // The first display cell of each id, as `find` gave it: found per cell
  // and property, n cells with a display value each searched n (ticket 2742).
  const displayById = new Map<string, ParsedCell>();
  for (const d of displays) if (!displayById.has(d.id)) displayById.set(d.id, d);
  const readers = input.cells.filter(cell =>
    Object.keys(cell.display ?? {}).some(property =>
      mentions(displayById.get(displayCellId(cell.id, property))?.ast, name)
    )
  );
  if (readers.length === 0) return [];
  const own = cells.find(c => {
    const f = c.form;
    if (c.part || !f) return false;
    if (f.kind === 'definition' || f.kind === 'function-definition') return f.name === name;
    return f.kind === 'destructure' && patternNames(f.pattern).some(n => n.name.name === name);
  });
  if (own) {
    const what =
      name === SELECTED ? 'whether a drawing is selected' : 'whether a pointer can drag a point';
    const range =
      own.form?.kind === 'definition' || own.form?.kind === 'function-definition'
        ? own.source.indexOf(name)
        : -1;
    diagnostics.push({
      severity: 'info',
      phase: 'resolve',
      cellId: own.id,
      message:
        `\`${name}\` in a display value is this definition, not ${what}; ` +
        'to read that, give the definition another name',
      code: 'state-name-replaced',
      ...(range >= 0 ? { range: [range, range + name.length] as SourceRange } : {}),
    });
    return [];
  }
  return readers.flatMap((cell): ParsedCell[] => {
    const hidden = `${name}#${cell.id}`;
    const slider = definitionAst(hidden, createRealNode(0));
    const read = definitionAst(
      stateName(name, cell.id),
      new ComparisonNode('!=', new IdentifierNode(hidden), createRealNode(0))
    );
    return [
      {
        id: `${cell.id}:${hidden}`,
        source: '',
        ast: slider,
        form: statementForm(slider),
        slider: { ...BOOLEAN_NUMBER },
        part: true,
      },
      {
        id: `${cell.id}:${stateName(name, cell.id)}`,
        source: '',
        ast: read,
        form: statementForm(read),
        part: true,
      },
    ];
  });
}

/**
 * A string expression as the index of its value among `choices`, -1 for
 * none of them (`CellInput.choices`, ticket 2693): `if(e == "polar", 0,
 * if(e == "cartesian", 1, -1))`. Every node has the range of `e`, the
 * only text there is.
 */
function choiceIndex(cell: ParsedCell, choices: readonly string[]): ParsedCell {
  if (!cell.ast) return cell;
  const e = isExpressionStatementNode(cell.ast) ? cell.ast.expression : cell.ast;
  const at = <T extends AST>(node: T): T => (e.range ? setRange(node, e.range) : node);
  const ast = choices.reduceRight<AST>(
    (rest, choice, k) =>
      at(
        new CallExpressionNode(at(new IdentifierNode('if')), [
          at(new ComparisonNode('==', e, at(createStringNode(choice)))),
          at(createRealNode(k)),
          rest,
        ])
      ),
    at(createRealNode(-1))
  );
  return { ...cell, ast, form: statementForm(ast) };
}

/** A display expression: an expression, never a definition or an equation. */
function parseDisplay(
  id: string,
  source: string,
  diagnostics: Diagnostic[],
  options: ParseOptions
): ParsedCell {
  /** An error on the whole text, which `right`, the text after its sign, undoes. */
  const notAValue = (definition: boolean, right?: AST): void => {
    const text = right?.range ? source.slice(right.range[0], right.range[1]) : undefined;
    const write = text ? `write \`${text}\`` : 'write the value alone';
    diagnostics.push({
      severity: 'error',
      phase: 'parse',
      message: definition
        ? `a display value is not a definition; ${write}`
        : `a display value is not an equation; ${write}`,
      cellId: id,
      range: [0, source.length],
      code: definition ? 'display-definition' : 'display-equation',
      ...(text
        ? { fixes: [{ title: `Write \`${text}\``, edits: [{ range: [0, source.length], text }] }] }
        : {}),
    });
  };
  try {
    const { ast: written, recovery } = parseRecovering(source, options);
    const ast = written && spreadRanges(written);
    if (!ast) {
      // `=` with nothing after it: a display value is never an equation.
      notAValue(false);
      return { id, source, ast: null, form: null };
    }
    if (recovery) diagnostics.push(incompleteWarning(id, recovery));
    const form = statementForm(ast);
    if (form.kind === 'expression') return { id, source, ast, form };
    if (form.kind === 'relation') notAValue(false, form.right);
    else notAValue(true, form.kind === 'definition' ? form.body : undefined);
  } catch (e) {
    diagnostics.push(parseErrorDiagnostic(e, id, source, options));
  }
  return { id, source, ast: null, form: null };
}

/** What the parser is told of the program: which names are functions, so `sin x` can say what to write. */
function functionNames(input: ProgramInput, registry?: OperationRegistry): ParseOptions {
  const own = new Set(
    input.cells.flatMap(c => /^\s*([a-zA-Z_]\w*)\s*\([^()]*\)\s*:=/.exec(c.source)?.[1] ?? [])
  );
  return {
    isFunction: name => own.has(name) || (registry?.getArities(name).length ?? 0) > 0,
    ...(input.maxNesting !== undefined ? { maxNesting: input.maxNesting } : {}),
  };
}

/** A parse error of `source` as a diagnostic, with the fixes of it that work (ticket 1452). */
function parseErrorDiagnostic(
  e: unknown,
  cellId: string,
  source: string,
  options: ParseOptions
): Diagnostic {
  if (!(e instanceof ParserError || e instanceof TokenizerError)) throw e;
  const fixes = repair(source, e.fixes ?? [], text => {
    if (!parseRecovering(text, options).ast) throw new Error('nothing is left to draw');
  });
  return {
    severity: 'error',
    phase: 'parse',
    cellId,
    range: [e.range[0], e.range[1]],
    message: e.message,
    ...e.problem,
    ...(fixes.length > 0 ? { fixes } : {}),
  };
}

/** The warning for text read completed (ticket 0545), and the fix that writes it so. */
function incompleteWarning(cellId: string, recovery: Recovery): Diagnostic {
  const range: SourceRange = [recovery.range[0], recovery.range[1]];
  const fix: Fix = {
    title: `Write \`${recovery.completed}\``,
    edits: [{ range, text: recovery.inserted }],
  };
  return {
    severity: 'warning',
    phase: 'parse',
    message: recovery.message,
    cellId,
    range,
    code: 'incomplete-input',
    // A made-up value (`x + 0`) is how it is drawn, not what is meant.
    ...(recovery.emptySide || recovery.guessed ? {} : { fixes: [fix] }),
  };
}

/**
 * A shader cell's form: its `u.<name>` references as identifiers (D31
 * §2). Null when the text declares no `mainImage` (D31 §1 as amended).
 */
function shaderForm(source: string): StatementForm | null {
  const scan = scanShader(source);
  if (!scan.hasEntry) return null;
  return {
    kind: 'shader',
    references: scan.references.map(r => setRange(new IdentifierNode(r.name), r.range)),
  };
}

/** The `schema` error for a shader text with no entry point, showing the signature. */
function noEntryDiagnostic(cellId: string): Diagnostic {
  return {
    severity: 'error',
    phase: 'schema',
    message:
      `a shader needs a main function; write \`${MAIN_IMAGE} { … }\`, ` +
      'which returns the color at the point `p`',
    code: 'shader-entry',
    cellId,
    path: ['cells', cellId, 'shader'],
  };
}
