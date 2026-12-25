/**
 * The settings of a row that defines a written-out value (ticket 2861),
 * where a row that draws has its style panel. A menu says what the cell
 * is, a statement, a slider or a checkbox, and the panel under it holds
 * what that has: a slider's range, step and scale, and whether the plot
 * may change the value (`editable`, D60 E2). Both follow the cell's
 * text: a value retyped as something else loses what no longer applies.
 */

import {
  booleanDefinition,
  definedName,
  isCheckboxCell,
  literalDefinition,
  sliderSpan,
  SLIDER_TRANSFORMS,
} from './document.js';
import type { CellsEditor } from './editor.js';
import type { CellDef, DescriptionLike, SliderScaleOf } from './document.js';

/** The scale menu's entry for a written function. */
const WRITTEN = '\u0000written';

/** Whether a cell is editable (D60 E2): as it says, else a slider or a checkbox is. */
export function isEditable(cell: CellDef): boolean {
  if (cell.editable !== undefined) return cell.editable !== false;
  return cell.slider !== undefined || cell.checkbox === true;
}

/**
 * Whether a cell has settings: its text defines a number, `true` or
 * `false`, or another written-out value the plot says could be
 * editable. The text decides, not the keys the cell still has.
 */
export function hasSettings(cell: CellDef, description: DescriptionLike | undefined): boolean {
  const text = cell.value;
  if (text === undefined) return false;
  // A control the text no longer fits is taken off here (ticket 2867).
  if (cell.slider !== undefined || isCheckboxCell(cell)) return true;
  if (literalDefinition(text) !== null || booleanDefinition(text) !== null) return true;
  return description?.canEdit === true && definedName(text) !== null;
}

/** What a cell is: a statement, or one with a slider or a checkbox. */
export type CellControl = 'statement' | 'slider' | 'checkbox';

export function controlOf(cell: CellDef): CellControl {
  if (cell.slider !== undefined) return 'slider';
  return isCheckboxCell(cell) ? 'checkbox' : 'statement';
}

export interface SettingsPanel {
  element: HTMLElement;
  update(cell: CellDef, label: string): void;
}

export function createSettingsPanel(
  doc: Document,
  editor: CellsEditor,
  id: string,
  sliderScale: SliderScaleOf | undefined
): SettingsPanel {
  let serial = 0;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const element = make('div', 'cell-settings');
  element.setAttribute('role', 'group');
  // What the cell is, over the panel of what that has.
  const kind = make('select', 'style-select settings-kind');
  kind.id = `settings-${id}-kind`;
  const kinds = (['statement', 'slider', 'checkbox'] as const).map(value =>
    Object.assign(doc.createElement('option'), {
      value,
      textContent: value[0].toUpperCase() + value.slice(1),
    })
  );
  kind.append(...kinds);
  kind.addEventListener('change', () => {
    if (kind.value === 'slider') editor.toSlider(id);
    else if (kind.value === 'checkbox') editor.toCheckbox(id);
    else editor.dropControl(id);
  });
  const kindLabel = make('label', 'style-name', 'Type');
  kindLabel.htmlFor = kind.id;
  kindLabel.title = 'What the cell is: a statement, or a value with a slider or a checkbox';
  const kindLine = make('div', 'settings-type');
  kindLine.append(kindLabel, kind);
  const panel = make('div', 'style-panel settings-panel');
  element.append(kindLine, panel);

  /** One line of the panel: its name, its control and a note after it. */
  const line = (
    name: string,
    label: string,
    title: string,
    control: HTMLElement[],
    fx?: HTMLElement
  ) => {
    const el = make('div', 'style-row');
    el.dataset.name = name;
    const head = make('label', 'style-name');
    head.append(make('span', undefined, label));
    head.title = title;
    const field = control[0];
    field.id = `settings-${id}-${++serial}`;
    head.htmlFor = field.id;
    const box = make('div', 'style-control');
    box.append(...control);
    el.append(head, box, make('span', 'style-source'));
    // ƒ in the place a style row has it.
    if (fx) el.append(fx);
    panel.append(el);
    return { el };
  };

  const check = (label: string, onChange: (on: boolean) => void) => {
    const input = make('input', 'style-check');
    input.type = 'checkbox';
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () => onChange(input.checked));
    return input;
  };
  const number = (label: string, onChange: (v: number | undefined) => void) => {
    const input = make('input', 'style-input slider-bound');
    input.type = 'number';
    input.step = 'any';
    input.setAttribute('aria-label', label);
    input.addEventListener('change', () =>
      onChange(input.value === '' ? undefined : Number(input.value))
    );
    return input;
  };

  const min = number('Slider min', v => editor.setRange(id, { min: v }));
  const max = number('Slider max', v => editor.setRange(id, { max: v }));
  const step = number('Slider step', v => editor.setRange(id, { step: v }));
  step.placeholder = 'any';
  const bounds = [
    line('min', 'Min', 'The least value the slider reaches', [min]),
    line('max', 'Max', 'The greatest value the slider reaches', [max]),
    line('step', 'Step', 'The step its values are multiples of; empty slides freely', [step]),
  ];

  // The scale: a menu of the transforms with a name, and ƒ, which swaps it
  // for a field that takes a function (`log`, or an expression in the
  // slider's name, `k^3`; ticket 2857).
  const select = make('select', 'style-select slider-scale');
  select.setAttribute('aria-label', 'Slider scale');
  const option = (label: string, value: string) =>
    Object.assign(doc.createElement('option'), { textContent: label, value });
  for (const t of SLIDER_TRANSFORMS) select.append(option(t.label, t.name));
  const written = option('Function', WRITTEN);
  written.hidden = true;
  select.append(written);
  const transform = make('input', 'style-input slider-transform');
  transform.type = 'text';
  transform.spellcheck = false;
  transform.setAttribute('aria-label', 'Slider transform');
  transform.placeholder = 'log';
  transform.hidden = true;
  const fx = make('button', 'style-fx slider-fx', 'ƒ');
  fx.type = 'button';
  fx.title = 'Write the scale as a function';
  fx.setAttribute('aria-label', 'Write the scale as a function');
  fx.setAttribute('aria-pressed', 'false');
  const setTransform = (text: string | undefined) => editor.setTransform(id, text);
  select.addEventListener('change', () => {
    if (select.value !== WRITTEN) setTransform(select.value === '' ? undefined : select.value);
  });
  transform.addEventListener('change', () => setTransform(transform.value.trim() || undefined));
  fx.addEventListener('click', () => {
    const on = transform.hidden;
    select.hidden = on;
    transform.hidden = !on;
    fx.setAttribute('aria-pressed', String(on));
    if (on) {
      if (select.value !== WRITTEN) transform.value = select.value;
      transform.focus();
      transform.select();
    } else select.focus();
  });
  // A written function is the host's to place: without one, the menu alone.
  const scaleLine = line(
    'scale',
    'Scale',
    'The function the slider is even in: Log spreads powers of ten evenly',
    [select, transform],
    sliderScale ? fx : undefined
  );

  // Editable: yes or no, or with ƒ a condition, such as `!@playing`.
  const editable = check('Editable', on => editor.setEditable(id, on));
  const condition = make('input', 'style-input settings-condition');
  condition.type = 'text';
  condition.spellcheck = false;
  condition.setAttribute('aria-label', 'Editable while');
  condition.placeholder = '!@playing';
  condition.hidden = true;
  const whenFx = make('button', 'style-fx settings-fx', 'ƒ');
  whenFx.type = 'button';
  whenFx.title = 'Write when it is editable as a condition';
  whenFx.setAttribute('aria-label', 'Write when it is editable as a condition');
  /** Show the field for a condition, or the checkbox. */
  const conditional = (on: boolean) => {
    editable.hidden = on;
    condition.hidden = !on;
    whenFx.setAttribute('aria-pressed', String(on));
  };
  conditional(false);
  condition.addEventListener('change', () =>
    editor.setEditable(id, condition.value.trim() || true)
  );
  whenFx.addEventListener('click', () => {
    const on = condition.hidden;
    conditional(on);
    if (on) condition.focus();
    else {
      // Back to yes or no: a condition that was written is editable always.
      if (condition.value.trim() !== '') editor.setEditable(id, true);
      condition.value = '';
      editable.focus();
    }
  });
  const editableLine = line(
    'editable',
    'Editable',
    'Whether the plot may change the value: a dragged point, or a page that sets it',
    [editable, condition],
    whenFx
  );

  const showBound = (input: HTMLInputElement, v: number | undefined, fallback?: number) => {
    if (doc.activeElement === input) return;
    input.value = v === undefined ? '' : String(v);
    input.placeholder = fallback === undefined ? 'any' : String(fallback);
  };

  return {
    element,
    update(cell, label) {
      element.setAttribute('aria-label', label);
      const text = cell.value ?? '';
      const literal = literalDefinition(text);
      const flag = booleanDefinition(text);
      // A slider's fields only while the text is still a number.
      const decl = literal === null ? undefined : cell.slider;
      const now = controlOf(cell);
      // The control the cell has, even one its text no longer fits
      // (ticket 2867): Statement takes it off.
      kind.value = now;
      // All three are listed; one the value cannot be is not offered.
      kinds[1].disabled = literal === null;
      kinds[2].disabled = flag === null;
      for (const b of [...bounds, scaleLine]) b.el.hidden = decl === undefined;
      if (decl !== undefined) {
        const span = sliderSpan(decl, literal?.value ?? 0, literal?.name, sliderScale);
        showBound(min, decl.min, span.lo);
        showBound(max, decl.max, span.hi);
        showBound(step, decl.step);
        const named = SLIDER_TRANSFORMS.some(t => t.name === (decl.transform ?? ''));
        written.hidden = named;
        written.textContent = named ? 'Function' : (decl.transform ?? '');
        select.value = named ? (decl.transform ?? '') : WRITTEN;
        if (doc.activeElement !== transform) transform.value = decl.transform ?? '';
      }
      editable.checked = isEditable(cell);
      const when = typeof cell.editable === 'string' ? cell.editable : undefined;
      // A condition shows in its field; one being typed stays as it is.
      if (when !== undefined) conditional(true);
      else if (doc.activeElement !== condition && condition.value.trim() !== '') conditional(false);
      if (doc.activeElement !== condition && when !== undefined) condition.value = when;
      editableLine.el.dataset.condition = String(when !== undefined);
    },
  };
}
