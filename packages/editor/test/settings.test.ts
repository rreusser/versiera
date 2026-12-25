/** Ticket 2861: the settings panel of a row that defines a written-out value. */
import test from 'tape';
import { Window } from 'happy-dom';
import { createCellsEditor, mountCellsEditor } from '../src/cells.js';
import type { CellDef } from '../src/cells.js';

function page(cells: CellDef[], canEdit: readonly string[] = []) {
  const window = new Window();
  const document = window.document as unknown as Document;
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createCellsEditor({ definition: { cells }, debounce: 0 });
  mountCellsEditor(host, editor, {});
  editor.setDescriptions(
    new Map(canEdit.map(id => [id, { drawnAs: null, reason: '', canEdit: true }]))
  );
  const row = (id: string) =>
    [...host.querySelectorAll('.cell')].find(
      r => (r as HTMLElement).dataset.cellId === id
    ) as unknown as HTMLElement;
  const field = (id: string, label: string) =>
    row(id).querySelector(`.settings-panel [aria-label="${label}"]`) as unknown as HTMLInputElement;
  const set = (input: HTMLInputElement, checked: boolean) => {
    input.checked = checked;
    input.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
  };
  const shown = (id: string) =>
    [...row(id).querySelectorAll<HTMLElement>('.settings-panel .style-row')]
      .filter(r => !r.hidden)
      .map(r => r.dataset.name);
  const cell = (id: string) => editor.cells().find(c => c.id === id)!;
  const kind = (id: string) =>
    row(id).querySelector('.settings-kind') as unknown as HTMLSelectElement;
  /** The types the menu offers: those it lists and does not disable. */
  const kinds = (id: string) => [...kind(id).options].filter(o => !o.disabled).map(o => o.value);
  const choose = (id: string, value: string) => {
    kind(id).value = value;
    kind(id).dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
  };
  return { window, host, editor, row, field, set, shown, cell, kind, kinds, choose };
}

test('2861: a definition of a number has a settings button, and no slider button', t => {
  const p = page([
    { id: 'k', value: 'k := 2' },
    { id: 'y', value: 'y = k * x' },
  ]);
  t.equal(p.host.querySelector('.slider-toggle'), null, 'the slider button is gone');
  const toggle = p.row('k').querySelector('.cell-style-toggle') as unknown as HTMLButtonElement;
  t.equal(toggle.getAttribute('aria-label'), 'Settings of k');
  t.equal(toggle.getAttribute('aria-expanded'), 'false', 'closed until pressed');
  toggle.click();
  t.equal(toggle.getAttribute('aria-expanded'), 'true');
  t.deepEqual(p.kinds('k'), ['statement', 'slider'], 'a number is a statement or a slider');
  t.equal(p.kind('k').value, 'statement');
  t.deepEqual(p.shown('k'), ['editable'], 'a statement has one setting');
  t.equal(p.row('y').querySelector('.settings-panel'), null, 'a relation has none');
  t.end();
});

test('2861: the panel makes a slider, sets its range, and takes it away', t => {
  const p = page([{ id: 'k', value: 'k := 2' }]);
  p.choose('k', 'slider');
  t.deepEqual(p.cell('k').slider, { min: 0, max: 4 });
  t.deepEqual(p.shown('k'), ['min', 'max', 'step', 'scale', 'editable']);
  t.ok(p.field('k', 'Editable').checked, 'a slider is editable');
  const max = p.field('k', 'Slider max');
  t.equal(max.value, '4');
  max.value = '10';
  max.dispatchEvent(new p.window.Event('change', { bubbles: true }) as unknown as Event);
  t.deepEqual(p.cell('k').slider, { min: 0, max: 10 });
  const scale = p.row('k').querySelector('.slider-scale') as unknown as HTMLSelectElement;
  scale.value = 'sqrt';
  scale.dispatchEvent(new p.window.Event('change', { bubbles: true }) as unknown as Event);
  t.deepEqual(p.cell('k').slider, { min: 0, max: 10, transform: 'sqrt' });
  p.set(p.field('k', 'Editable'), false);
  t.equal(p.cell('k').editable, false, 'a slider that is not editable says so');
  p.set(p.field('k', 'Editable'), true);
  t.notOk('editable' in p.cell('k'), 'and one that is says nothing');
  p.choose('k', 'statement');
  t.notOk('slider' in p.cell('k'));
  t.notOk(p.field('k', 'Editable').checked, 'a constant again');
  t.deepEqual(p.shown('k'), ['editable'], 'with no slider fields');
  t.end();
});

test('2861: Editable alone, on a number and on a point', t => {
  const p = page(
    [
      { id: 'k', value: 'k := 2' },
      { id: 'P', value: 'P := (1, 2)' },
      { id: 's', value: 's := k + 1' },
    ],
    ['P']
  );
  p.set(p.field('k', 'Editable'), true);
  t.equal(p.cell('k').editable, true);
  p.choose('k', 'slider');
  p.choose('k', 'statement');
  t.equal(p.cell('k').editable, true, 'taking the slider away leaves what it wrote');
  p.set(p.field('k', 'Editable'), false);
  t.notOk('editable' in p.cell('k'), 'off writes nothing on a constant');
  t.deepEqual(p.shown('P'), ['editable']);
  t.deepEqual(p.kinds('P'), ['statement'], 'a point is a statement only');
  t.equal(p.kind('P').options.length, 3, 'with the other two listed, not offered');
  p.set(p.field('P', 'Editable'), true);
  t.equal(p.cell('P').editable, true);
  t.equal(p.row('s').querySelector('.settings-panel'), null, 'a computed value has no settings');
  t.end();
});

test('2861: true or false has a checkbox switch; a condition is shown', t => {
  const p = page([
    { id: 'on', value: 'on := false' },
    { id: 'k', value: 'k := 2', slider: {}, editable: 'on' },
  ]);
  t.deepEqual(p.kinds('on'), ['statement', 'checkbox'], 'no slider for true or false');
  t.deepEqual(p.shown('on'), ['editable']);
  p.choose('on', 'checkbox');
  t.equal(p.cell('on').checkbox, true);
  t.deepEqual(p.shown('on'), ['editable'], 'a checkbox has no slider fields');
  p.choose('on', 'statement');
  t.notOk('checkbox' in p.cell('on'));
  t.ok(p.field('k', 'Editable').checked, 'a condition counts as editable');
  const when = p.field('k', 'Editable while');
  t.equal(when.value, 'on', 'and shows in its field');
  t.notOk(when.hidden);
  t.ok(p.field('k', 'Editable').hidden, 'in place of the checkbox');
  t.equal(p.cell('k').editable, 'on', 'and stays as written');
  t.end();
});

test('2861: ƒ writes a condition for Editable, and takes it away', t => {
  const p = page([{ id: 'k', value: 'k := 2' }]);
  const when = p.field('k', 'Editable while');
  const fx = p.row('k').querySelector('.settings-fx') as unknown as HTMLButtonElement;
  t.ok(when.hidden, 'a checkbox until ƒ');
  fx.click();
  t.notOk(when.hidden);
  when.value = ' !@playing ';
  when.dispatchEvent(new p.window.Event('change', { bubbles: true }) as unknown as Event);
  t.equal(p.cell('k').editable, '!@playing');
  t.equal(fx.getAttribute('aria-pressed'), 'true');
  fx.click();
  t.equal(p.cell('k').editable, true, 'ƒ off: editable always');
  t.ok(when.hidden);
  t.ok(p.field('k', 'Editable').checked);
  t.end();
});

test('2861: the settings follow the text: a slider retyped shows no slider fields', t => {
  const p = page([{ id: 'k', value: 'k := 2', slider: { min: 0, max: 4 } }]);
  t.deepEqual(p.shown('k'), ['min', 'max', 'step', 'scale', 'editable']);
  p.editor.editValue('k', 'on := true');
  t.deepEqual(p.kinds('k'), ['statement', 'checkbox']);
  t.deepEqual(p.shown('k'), ['editable'], 'true or false: no slider fields');
  t.end();
});

// Ticket 2867: a slider whose text became a formula is an error, and its
// settings are where the control is taken off.
test('2867: a slider retyped as a formula keeps its settings, and Statement takes it off', t => {
  const p = page([{ id: 'n', value: 'n := 4', slider: { min: 3, max: 10 } }]);
  p.editor.editValue('n', 'n := @time');
  const slot = p.row('n').querySelector('.cell-style-slot') as unknown as HTMLElement;
  t.notOk(slot.hidden, 'the settings button is still there');
  t.equal(p.kind('n').value, 'slider', 'the Type menu says what the cell is');
  t.deepEqual(p.kinds('n'), ['statement'], 'a slider it cannot be: only Statement is offered');
  t.deepEqual(p.shown('n'), ['editable'], 'no slider fields for a formula');
  p.choose('n', 'statement');
  t.equal(p.cell('n').slider, undefined, 'Statement takes the slider off');
  t.equal(p.cell('n').value, 'n := @time', 'and leaves the text');
  t.ok(slot.hidden, 'a plain formula has no settings');
  t.end();
});

test('2867: a retyped number of a slider with a problem is sent as a definition', t => {
  const p = page([{ id: 'n', value: 'n := 0', slider: { min: 3, max: 10 } }]);
  const sent: unknown[] = [];
  const moved: [string, number | boolean][] = [];
  p.editor.setSliderValue('n', 3);
  p.editor.onDefinition(d => sent.push(d));
  p.editor.onValue((name, value) => moved.push([name, value]));
  p.editor.setDiagnostics([
    { severity: 'warning', message: 'the default 0 is outside the slider range', cellId: 'n' },
  ]);
  p.editor.editValue('n', 'n := 4');
  p.editor.flush();
  t.equal(sent.length, 1, 'the plot plans again, so the warning goes');
  t.deepEqual(moved, [], 'not a value alone');
  // With no problem, a new number is the same slider at a new value.
  p.editor.setDiagnostics([]);
  p.editor.editValue('n', 'n := 5');
  p.editor.flush();
  t.equal(sent.length, 1, 'no new definition');
  t.deepEqual(moved, [['n', 5]], 'a value');
  t.end();
});

test('2861: a warning or an error marks its row, and its folder, edited or not', t => {
  const window = new Window();
  const document = window.document as unknown as Document;
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createCellsEditor({
    definition: {
      cells: [
        { id: 'a', value: 'y = x' },
        { folder: 'Group', collapsed: true, cells: [{ id: 'b', value: 'y = 2 * x' }] },
        { folder: 'Other', cells: [{ id: 'c', value: 'y = 3 * x' }] },
      ],
    },
    debounce: 0,
  });
  mountCellsEditor(host, editor, {});
  const classes = (selector: string) => [
    ...(host.querySelector(selector) as unknown as HTMLElement).classList,
  ];
  const folders = () => [...host.querySelectorAll('.folder-row')] as unknown as HTMLElement[];
  editor.setDiagnostics([
    { severity: 'warning', message: 'w', cellId: 'a', path: ['cells', 0, 'display', 'x'] },
    { severity: 'warning', message: 'w', cellId: 'b', path: ['cells', 1, 'cells', 0, 'value'] },
    { severity: 'error', message: 'e', cellId: 'c', path: ['cells', 2, 'cells', 0, 'value'] },
  ]);
  t.ok(classes('[data-cell-id="a"]').includes('has-warning'), 'a warning marks a row at rest');
  t.notOk(classes('[data-cell-id="a"]').includes('has-error'));
  t.ok(folders()[0].classList.contains('has-warning'), 'and the closed folder of one');
  t.ok(folders()[1].classList.contains('has-error'), 'an error marks an open folder');
  t.notOk(folders()[1].classList.contains('has-warning'), 'in the one color');
  editor.setDiagnostics([]);
  t.notOk(classes('[data-cell-id="a"]').includes('has-warning'), 'and goes with the problem');
  t.notOk(folders()[0].classList.contains('has-warning'));
  t.end();
});
