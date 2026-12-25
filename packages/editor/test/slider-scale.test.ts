/** Ticket 2857: a slider's scale in the cell editor, and the control's scaled track. */
import test from 'tape';
import { Window } from 'happy-dom';
import { createCellsEditor, createSliderMain, mountCellsEditor } from '../src/cells.js';

/** A host that reads one written function, the cube. */
const CUBE = { to: (v: number) => v ** 3, from: (t: number) => Math.cbrt(t) };

function page() {
  const window = new Window();
  const document = window.document as unknown as Document;
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createCellsEditor({
    definition: { cells: [{ id: 'f', value: 'f := 100', slider: { min: 1, max: 10000 } }] },
    debounce: 0,
  });
  const asked: string[] = [];
  mountCellsEditor(host, editor, {
    sliderScale: transform => {
      asked.push(transform);
      return transform === 'f^3' ? CUBE : null;
    },
  });
  const q = <T extends Element>(selector: string) => host.querySelector(selector) as unknown as T;
  const change = (el: Element) =>
    el.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
  const slider = () => (editor.cells()[0] as { slider?: object }).slider;
  return { window, document, host, editor, asked, q, change, slider };
}

test('2857: the control places its thumb by the scale and reads a value back', t => {
  const window = new Window();
  const document = window.document as unknown as Document;
  const heard: number[] = [];
  const main = createSliderMain(document, v => heard.push(v));
  main.show({ lo: 1, hi: 10, scale: CUBE }, 5);
  t.deepEqual(
    [main.range.min, main.range.max],
    ['0', '1'],
    'the input holds a share of the travel'
  );
  const share = (5 ** 3 - 1) / (10 ** 3 - 1);
  t.ok(Math.abs(Number(main.range.value) - share) < 1e-12, 'the thumb is where the scale puts 5');
  main.range.value = '0.5';
  main.range.dispatchEvent(new window.Event('input') as unknown as Event);
  t.ok(Math.abs(heard[0] - Math.cbrt(500.5)) < 1e-9, `the middle is the scale's: ${heard[0]}`);
  main.show({ lo: 1, hi: 10, step: 1 }, 5);
  t.equal(main.range.max, '10', 'without a scale it is linear again');
  t.equal(main.range.step, '1');
  t.end();
});

test('2857: the scale menu writes and removes transform', t => {
  const p = page();
  const select = p.q<HTMLSelectElement>('.slider-scale');
  t.ok(select, 'a slider row has a scale');
  t.equal(select.value, '', 'linear');
  select.value = 'log';
  p.change(select);
  t.deepEqual(p.slider(), { min: 1, max: 10000, transform: 'log' }, 'Log writes transform');
  const range = p.q<HTMLInputElement>('.slider-range');
  t.ok(Math.abs(Number(range.value) - 0.5) < 1e-12, 'and 100 is the middle of 1 to 10000');
  t.deepEqual(p.asked, [], 'the editor knows the logarithm itself');
  select.value = 'sqrt';
  p.change(select);
  t.deepEqual(p.slider(), { min: 1, max: 10000, transform: 'sqrt' }, 'Square root replaces it');
  t.ok(Math.abs(Number(range.value) - 9 / 99) < 1e-12, 'with its own travel');
  select.value = '';
  p.change(select);
  t.deepEqual(p.slider(), { min: 1, max: 10000 }, 'Linear removes it');
  t.equal(range.value, '100');
  t.end();
});

test('2857: ƒ takes a written function, which the menu then names', t => {
  const p = page();
  const fx = p.q<HTMLButtonElement>('.slider-fx');
  const input = p.q<HTMLInputElement>('.slider-transform');
  const select = p.q<HTMLSelectElement>('.slider-scale');
  t.ok(input.hidden && !select.hidden, 'the menu shows first');
  fx.click();
  t.ok(!input.hidden && select.hidden, 'ƒ shows the field');
  t.equal(fx.getAttribute('aria-pressed'), 'true');
  input.value = ' f^3 ';
  p.change(input);
  t.deepEqual(p.slider(), { min: 1, max: 10000, transform: 'f^3' }, 'written, trimmed');
  t.ok(p.asked.includes('f^3'), 'the host is asked for its scale');
  fx.click();
  t.ok(input.hidden && !select.hidden, 'ƒ again shows the menu');
  t.equal(select.selectedOptions[0]?.textContent, 'f^3', 'which names the function');
  fx.click();
  input.value = '';
  p.change(input);
  t.deepEqual(p.slider(), { min: 1, max: 10000 }, 'emptied, it is linear');
  t.end();
});

test('2857: without a host that reads a function, the menu alone', t => {
  const window = new Window();
  const document = window.document as unknown as Document;
  const host = document.createElement('div');
  document.body.append(host);
  const editor = createCellsEditor({
    definition: {
      cells: [{ id: 'f', value: 'f := 100', slider: { min: 1, max: 10000, transform: 'f^3' } }],
    },
    debounce: 0,
  });
  mountCellsEditor(host, editor, {});
  const select = host.querySelector('.slider-scale') as unknown as HTMLSelectElement;
  t.ok(select, 'the scale menu is there');
  t.equal(host.querySelector('.slider-fx'), null, 'with no ƒ');
  t.equal(select.selectedOptions[0]?.textContent, 'f^3', 'a written function is named');
  const range = host.querySelector('.slider-range') as unknown as HTMLInputElement;
  t.equal(range.max, '10000', 'and its slider is linear');
  t.end();
});
