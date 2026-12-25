/** A cell's control under its text: the slider with its bounds, or the checkbox. */

import { createSliderMain } from './elements.js';
import { booleanDefinition, isCheckboxCell, literalDefinition, sliderSpan } from './document.js';
import type { MountCellsOptions } from './options.js';
import { OFF_TITLE, controlsOff } from './describe.js';
import type { ListView, Row } from './rows.js';
import type { CellDef } from './document.js';

export interface SliderRow {
  /** Draw the control the cell has now, or none. */
  render(row: Row, cell: CellDef): void;
}

export function createSliderRow({
  doc,
  editor,
  ui: { make },
  sliderScale,
}: Pick<ListView, 'doc' | 'editor' | 'ui'> & Pick<MountCellsOptions, 'sliderScale'>): SliderRow {
  /** Ticket 2261: a checkbox cell's control, a checkbox with the name beside it. */
  const renderCheckbox = (row: Row, cell: CellDef) => {
    const flag = booleanDefinition(cell.value ?? '');
    let input = row.sliderBox.querySelector<HTMLInputElement>('input.cell-checkbox-input');
    if (!input) {
      const id = cell.id;
      const box = make('input', 'cell-checkbox-input');
      box.type = 'checkbox';
      box.addEventListener('change', () => {
        const name = booleanDefinition(editor.cells().find(c => c.id === id)?.value ?? '')?.name;
        if (name !== undefined) editor.check(name, box.checked);
      });
      const wrap = make('label', 'cell-checkbox');
      wrap.append(box, make('span', 'cell-checkbox-name'));
      row.sliderBox.replaceChildren(wrap);
      row.slider = undefined;
      input = box;
    }
    const live = flag ? editor.checkboxValue(flag.name) : undefined;
    const off = controlsOff(editor.description(cell.id));
    input.checked = live ?? flag?.value ?? false;
    input.disabled = live === undefined || off;
    input.setAttribute('aria-label', flag ? `Checkbox ${flag.name}` : 'Checkbox');
    input.title =
      live === undefined
        ? 'The viewer has not accepted this checkbox; see the message below'
        : off
          ? OFF_TITLE
          : '';
    const name = row.sliderBox.querySelector('.cell-checkbox-name');
    if (name) name.textContent = flag?.name ?? '';
  };

  const renderSlider = (row: Row, cell: CellDef) => {
    if (isCheckboxCell(cell)) return renderCheckbox(row, cell);
    const literal = cell.value === undefined ? null : literalDefinition(cell.value);
    if (row.sliderBox.querySelector('.cell-checkbox')) row.sliderBox.replaceChildren();
    if (cell.slider === undefined) {
      row.sliderBox.replaceChildren();
      row.slider = undefined;
      return;
    }
    if (!row.slider) {
      const id = cell.id;
      const control = createSliderMain(
        doc,
        value => {
          const name = literalDefinition(editor.cells().find(c => c.id === id)?.value ?? '')?.name;
          if (name !== undefined) editor.slide(name, value);
        },
        { readout: false }
      );
      const { range, readout } = control;
      const main = control.element;
      row.sliderBox.replaceChildren(main);
      row.slider = {
        control,
        range,
        readout,
      };
    }
    const s = row.slider;
    const live = literal ? editor.sliderValue(literal.name) : undefined;
    const span = sliderSpan(cell.slider, literal?.value ?? 0, literal?.name, sliderScale);
    s.range.setAttribute('aria-label', literal ? `Slider ${literal.name}` : 'Slider');
    const off = controlsOff(editor.description(cell.id));
    s.range.disabled = live === undefined || off;
    s.control.show(span, live ?? literal?.value);
    s.range.title =
      live === undefined
        ? 'The viewer has not accepted this slider; see the message below'
        : off
          ? OFF_TITLE
          : '';
  };
  return { render: renderSlider };
}
