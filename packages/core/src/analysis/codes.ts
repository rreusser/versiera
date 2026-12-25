/**
 * Every mistake the pipeline names (D28, ticket 1452): a row per
 * `DiagnosticCode`, with the phase that reports it, its title in a
 * reader's words and the reference section that states the rule. Hosts
 * and tests read the code, never a message's wording, which is free to
 * improve (`docs/messages.md`).
 *
 * The audit of the other phases' messages (epic 1418) adds their rows; a
 * diagnostic without a code is one it has not reached.
 */

import { PARSE_CODES, type CodeRow, type DocsSection } from '../parser/main.js';

const language = (id: string): DocsSection => ({ page: 'language', id });
const definition = (id: string): DocsSection => ({ page: 'definition', id });

export const DIAGNOSTIC_CODES = {
  ...PARSE_CODES,
  /** Text read with an insertion at its end (ticket 0545): a `parse` warning. */
  'incomplete-input': {
    phase: 'parse',
    title: 'an expression that is not finished, and is read as if it were',
    docs: language('operators'),
  },
  'display-equation': {
    phase: 'parse',
    title: 'an equation as a display value',
    docs: language('display'),
  },
  'display-definition': {
    phase: 'parse',
    title: 'a definition as a display value',
    docs: language('display'),
  },
  'shader-entry': {
    phase: 'schema',
    title: 'a shader without its main function',
    docs: definition('cells'),
  },
  'undefined-name': {
    phase: 'resolve',
    title: 'a name that nothing defines',
    docs: language('names'),
  },
  'interval-end': {
    phase: 'resolve',
    title: 'an interval with one end',
    docs: language('sets'),
  },
  'system-value-name': {
    phase: 'resolve',
    title: "a system value's name without its `@`",
    docs: language('host'),
  },
  'system-name-scope': {
    phase: 'resolve',
    title: 'an `@` name where it has no value',
    docs: language('host'),
  },
  'unknown-system-name': {
    phase: 'resolve',
    title: 'an `@` name the system does not provide',
    docs: language('host'),
  },
  'screen-name-elsewhere': {
    phase: 'resolve',
    title: 'a screen name of another cell',
    docs: definition('display'),
  },
  'removed-name': {
    phase: 'resolve',
    title: 'a function that is written another way now',
    docs: language('calls'),
  },
  'library-not-loaded': {
    phase: 'resolve',
    title: 'a function of a library that is not loaded',
    docs: language('calls'),
  },
  'function-without-arguments': {
    phase: 'resolve',
    title: 'a function written without its arguments',
    docs: language('calls'),
  },
  'not-a-function': {
    phase: 'resolve',
    title: 'a value called as if it were a function',
    docs: language('calls'),
  },
  'flow-time': {
    phase: 'resolve',
    title: "a flow's running time read by a name",
    docs: language('flow'),
  },
  'axis-defined': {
    phase: 'resolve',
    title: 'a definition of an axis of the view',
    docs: language('statements'),
  },
  'defined-twice': {
    phase: 'resolve',
    title: 'one name defined in two cells',
    docs: language('names'),
  },
  'name-replaced': {
    phase: 'resolve',
    title: 'a definition in place of a name that already means something',
    docs: language('names'),
  },
  'name-hidden': {
    phase: 'resolve',
    title: 'a name that means something else inside a set, a sum or a cell',
    docs: language('names'),
  },
  'slider-value': {
    phase: 'resolve',
    title: 'a slider on something that is not a number',
    docs: definition('cells'),
  },
  'axes-names': {
    phase: 'resolve',
    title: 'a `display.axes` that is not one name for each direction',
    docs: definition('display'),
  },
  'axes-name-taken': {
    phase: 'resolve',
    title: 'a `display.axes` name that is defined elsewhere',
    docs: definition('display'),
  },
  'axes-not-applicable': {
    phase: 'resolve',
    title: 'a `display.axes` on a cell it does not apply to',
    docs: definition('display'),
  },
  'shader-reads-pixel': {
    phase: 'resolve',
    title: 'a shader that reads as one value what each pixel has its own of',
    docs: definition('cells'),
  },
  'shader-reads-function': {
    phase: 'resolve',
    title: 'a shader that reads a function as a value',
    docs: definition('cells'),
  },
  'shader-name': {
    phase: 'resolve',
    title: 'a shader that reads a name it cannot write',
    docs: definition('cells'),
  },
  cycle: {
    phase: 'resolve',
    title: 'definitions that read each other in a circle',
    docs: language('names'),
  },
  'cycle-member': {
    phase: 'resolve',
    title: 'a definition that is part of such a circle',
    docs: language('names'),
  },
  'depends-on-error': {
    phase: 'resolve',
    title: 'a cell that reads a cell with an error',
    docs: language('names'),
  },
  'checkbox-value': {
    phase: 'resolve',
    title: 'a checkbox on something that is not true or false',
    docs: definition('cells'),
  },
  'editable-value': {
    phase: 'resolve',
    title: 'an editable cell whose value cannot be written back',
    docs: definition('cells'),
  },
  'state-name-replaced': {
    phase: 'resolve',
    title: 'a definition in place of a name the viewer sets',
    docs: language('host'),
  },
  // ---- Values and types (ticket 1426) ---------------------------------
  'number-needed': {
    phase: 'type',
    title: 'a value where a number is needed',
    docs: language('operators'),
  },
  'wrong-argument-count': {
    phase: 'type',
    title: 'a call with too many or too few arguments',
    docs: language('calls'),
  },
  'wrong-argument': {
    phase: 'type',
    title: 'an argument of the wrong kind',
    docs: language('calls'),
  },
  'condition-needed': {
    phase: 'type',
    title: 'a number where a condition is needed',
    docs: language('conditionals'),
  },
  'choice-values': {
    phase: 'type',
    title: 'an `if` whose values do not go together',
    docs: language('conditionals'),
  },
  'tuple-arithmetic': {
    phase: 'type',
    title: 'tuples combined in a way they have no rule for',
    docs: language('tuples'),
  },
  'names-mismatch': {
    phase: 'type',
    title: 'names that do not match the value they take apart',
    docs: language('tuples'),
  },
  'member-index': {
    phase: 'type',
    title: 'an index no member has',
    docs: language('reading-collections'),
  },
  'empty-list': {
    phase: 'type',
    title: 'an empty list where a member is needed',
    docs: language('reading-collections'),
  },
  'lengths-differ': {
    phase: 'type',
    title: 'lists of different lengths read together',
    docs: language('reading-collections'),
  },
  'no-order': {
    phase: 'type',
    title: 'a set where the order matters',
    docs: language('sets'),
  },
  'equality-region': {
    phase: 'type',
    title: '`==` or `!=` where a drawing is given by a condition',
    docs: language('operators'),
  },
  'mixed-members': {
    phase: 'type',
    title: 'members of different kinds',
    docs: language('lists'),
  },
  'step-needed': {
    phase: 'type',
    title: 'an interval where separate values are needed',
    docs: language('ranges'),
  },
  'zero-step': {
    phase: 'type',
    title: 'a range whose step is 0',
    docs: language('ranges'),
  },
  'clause-cycle': {
    phase: 'type',
    title: 'clauses that define each other',
    docs: language('sets'),
  },
  'string-arithmetic': {
    phase: 'type',
    title: 'a string used as a number',
    docs: language('literals'),
  },
  'placeholder-value': {
    phase: 'type',
    title: 'a placeholder that does not hold a number',
    docs: language('literals'),
  },
  'drawing-arithmetic': {
    phase: 'type',
    title: 'arithmetic with a drawing',
    docs: language('drawings'),
  },
  'color-argument': {
    phase: 'type',
    title: 'a color function given something else',
    docs: language('color'),
  },
  'unknown-color-map': {
    phase: 'type',
    title: 'a color map that does not exist',
    docs: language('color'),
  },
  'measured-range': {
    phase: 'type',
    title: 'a measured range that cannot be found',
    docs: language('color'),
  },
  'not-in-real': {
    phase: 'type',
    title: 'a complex value in a cell computed in real numbers',
    docs: language('numbers'),
  },
  'iterate-step': {
    phase: 'type',
    title: 'a step that does not fit what it repeats on',
    docs: language('iteration'),
  },
  'derivative-of': {
    phase: 'type',
    title: 'a derivative of something that has none',
    docs: language('derivatives'),
  },
  'flow-field': {
    phase: 'type',
    title: 'a flow whose field or start does not fit',
    docs: language('flow'),
  },
  'complex-value': {
    phase: 'type',
    title: 'a complex number where a real one is needed',
    docs: language('complex'),
  },
  // ---- What a cell draws and how it runs (ticket 1427) -----------------
  'never-real': {
    phase: 'type',
    title: 'a drawing of a value that is never real',
    docs: language('complex'),
  },
  'partly-drawn': {
    phase: 'type',
    title: 'a drawing that leaves out the points where its value is not real',
    docs: language('complex'),
  },
  'constant-equation': {
    phase: 'plan',
    title: 'an equation that reads no axis',
    docs: language('statements'),
  },
  'axis-not-mapped': {
    phase: 'resolve',
    title: 'a cell that reads an axis it gives no direction',
    docs: definition('display'),
  },
  'shaders-off': {
    phase: 'plan',
    title: 'a shader cell in a plot with shaders turned off',
    docs: definition('cells'),
  },
  'display-value': {
    phase: 'type',
    title: 'a display property given the wrong kind of value',
    docs: definition('display'),
  },
  'display-reads': {
    phase: 'resolve',
    title: 'a display property that reads what it has no value for',
    docs: definition('display'),
  },
  'omit-everything': {
    phase: 'plan',
    title: 'a condition that leaves out the whole drawing',
    docs: definition('display'),
  },
  'draws-nothing-now': {
    phase: 'plan',
    title: 'a drawing with no real value at the current settings',
    docs: language('complex'),
  },
  'flow-stopped': {
    phase: 'plan',
    title: 'a trajectory that ends before its time',
    docs: language('flow'),
  },
  /**
   * D55 §2: the program is meaningful and this implementation cannot run
   * it yet. Built by `notSupported` / `limitMessage` from `LIMITS`
   * (`limits.ts`, ticket 1336), listed under "Limits today"; the
   * diagnostic's `limit` names the row.
   */
  'not-supported': {
    phase: 'plan',
    title: 'something that cannot run yet',
    docs: language('limits'),
  },
  /**
   * Ticket 0417: the drawing does not declare the property (an `info`);
   * the setting is kept and ignored. `path` names it.
   */
  'display-not-applicable': {
    phase: 'plan',
    title: 'a display property the drawing does not have',
    docs: definition('display'),
  },
  /** Ticket 0400: the property's expression varies over a drawing that takes one value. */
  'display-not-per-sample': {
    phase: 'plan',
    title: 'a display property that varies where it takes one value',
    docs: definition('display'),
  },
  /** The value does not offer the cell's `display.type`; it draws its default. */
  'display-type-fallback': {
    phase: 'plan',
    title: 'a `display.type` the value cannot be drawn as',
    docs: definition('display'),
  },
} as const satisfies Record<string, CodeRow>;

export type DiagnosticCode = keyof typeof DIAGNOSTIC_CODES;
