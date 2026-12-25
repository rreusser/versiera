/**
 * A guide figure's slider row (ticket 0930): one compact control per
 * slider cell under the figure's plot (name, range, value), driving
 * `plot.setValue` and following the plot's `value` event, so a point
 * dragged on the plot moves its sliders. Only a figure that opens on
 * its JSON has one (ticket 2111): with the cells shown, a slider is its
 * cell's row.
 *
 * The row is built with the page, from the definition alone, so it holds
 * its place while the figure's plot comes and goes (G4). While the plot
 * is mounted the controls are connected to it; when it is destroyed they
 * are disconnected and disabled, and the values the reader chose are
 * kept and given to the next plot.
 */
import type { PlotValue } from '@versiera/plot';
import {
  createSliderMain,
  literalDefinition,
  type SliderDecl,
  type SliderScaleLike,
  sliderScaleFor,
  type SliderSpan,
  sliderRange,
  writtenList,
} from '@versiera/editor';

/** A slider a figure's definition declares, with its range resolved. */
export interface FigureSlider {
  name: string;
  min: number;
  max: number;
  step?: number;
  /** The function its travel is even in (`"log"`), as the definition writes it. */
  transform?: string;
  /** The value the definition writes. */
  value: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/**
 * The sliders `definition` declares, in cell order: each cell with a
 * `slider` object whose `value` defines a name as a real literal
 * (`a := 0.5`), with D28's default range where the declaration has
 * none. Anything else is left to the viewer's diagnostics.
 */
export function figureSliders(definition: unknown): FigureSlider[] {
  if (!isRecord(definition) || !Array.isArray(definition.cells)) return [];
  const out: FigureSlider[] = [];
  for (const cell of writtenList(definition.cells).cells) {
    if (!isRecord(cell) || !isRecord(cell.slider) || typeof cell.value !== 'string') continue;
    const literal = literalDefinition(cell.value);
    if (!literal || out.some(s => s.name === literal.name)) continue;
    const decl: SliderDecl = {
      min: finite(cell.slider.min),
      max: finite(cell.slider.max),
      step: finite(cell.slider.step),
      ...(typeof cell.slider.transform === 'string' ? { transform: cell.slider.transform } : {}),
    };
    const [min, max] = sliderRange(decl, literal.value);
    const slider: FigureSlider = { name: literal.name, min, max, value: literal.value };
    if (decl.step !== undefined && decl.step > 0) slider.step = decl.step;
    if (decl.transform !== undefined) slider.transform = decl.transform;
    out.push(slider);
  }
  return out;
}

/** What the row needs of a plot (structural, so tests pass a fake). */
export interface SliderRowPlot {
  setValue(name: string, value: number): void;
  /** Where a slider's values sit on its track, for one with a `transform`. */
  sliderScale?(name: string): SliderScaleLike | null;
  on(event: 'value', listener: (e: { name: string; value: PlotValue }) => void): () => void;
}

/** One control of the row, as the connection drives it. */
export interface SliderRowControl {
  readonly slider: FigureSlider;
  /**
   * Show `value`; `enabled` false while no plot is connected. `scale` is
   * the plot's for a slider whose transform is a written function.
   */
  show(value: number, enabled: boolean, scale?: SliderScaleLike | null): void;
  /** The reader moved the control; returns the unsubscribe. */
  onInput(listener: (value: number) => void): () => void;
}

/**
 * Connect `controls` to `plot`. `values` holds the reader's values by
 * name across connections: each is given to the new plot, and updated
 * from the controls and from the plot's `value` event. Returns the
 * disconnect, which removes every listener and disables the controls.
 * `onError` gets what `setValue` throws (a name the viewer did not
 * accept as a slider); that control stays disabled.
 */
export function connectSliderRow(
  controls: readonly SliderRowControl[],
  plot: SliderRowPlot,
  values: Map<string, number>,
  onError: (e: unknown) => void = () => {}
): () => void {
  const accepted = new Set<string>();
  const set = (name: string, value: number): boolean => {
    try {
      plot.setValue(name, value);
      return true;
    } catch (e) {
      onError(e);
      return false;
    }
  };
  const offs: (() => void)[] = [];
  for (const control of controls) {
    const { name } = control.slider;
    const value = values.get(name) ?? control.slider.value;
    // The plot starts from the definition's value; a value the reader
    // chose before the figure scrolled away is given back. Every name is
    // set once, so a name the viewer refuses is found now.
    const ok = set(name, value);
    if (ok) accepted.add(name);
    control.show(value, ok, ok ? plot.sliderScale?.(name) : undefined);
    offs.push(
      control.onInput(v => {
        if (!accepted.has(name)) return;
        values.set(name, v);
        set(name, v);
      })
    );
  }
  offs.push(
    plot.on('value', ({ name, value }) => {
      // A checkbox's boolean (ticket 2261) has no control in this row.
      if (!accepted.has(name) || typeof value !== 'number') return;
      values.set(name, value);
      for (const control of controls) if (control.slider.name === name) control.show(value, true);
    })
  );
  return () => {
    for (const off of offs.splice(0)) off();
    for (const control of controls) {
      const { name } = control.slider;
      control.show(values.get(name) ?? control.slider.value, false);
    }
  };
}

/** The row's element and its controls, built once per figure. */
export interface SliderRow {
  element: HTMLElement;
  controls: SliderRowControl[];
}

/**
 * The row for `sliders` (`.guide-figure-sliders`): per slider its name,
 * the cell editor's range and readout. Disabled until connected.
 */
export function createSliderRow(doc: Document, sliders: readonly FigureSlider[]): SliderRow {
  const element = doc.createElement('div');
  element.className = 'guide-figure-sliders';
  const controls = sliders.map((slider): SliderRowControl => {
    const listeners = new Set<(value: number) => void>();
    const main = createSliderMain(doc, value => {
      for (const listener of listeners) listener(value);
    });
    main.range.setAttribute('aria-label', `Slider ${slider.name}`);
    main.range.disabled = true;
    const label = doc.createElement('label');
    label.className = 'guide-slider';
    const name = doc.createElement('span');
    name.className = 'guide-slider-name';
    name.textContent = slider.name;
    label.append(name, main.element);
    element.append(label);
    const { min: lo, max: hi, step } = slider;
    // A transform the editor knows by name is placed at once; a written
    // function is the plot's to place, once one is connected.
    const known = sliderScaleFor(slider.transform, slider.name, lo, hi);
    let span: SliderSpan = { lo, hi, step, ...(known ? { scale: known } : {}) };
    main.show(span, slider.value);
    return {
      slider,
      show(value, enabled, scale) {
        if (scale && !known) span = { lo, hi, step, scale };
        main.range.disabled = !enabled;
        main.show(span, value);
      },
      onInput(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  return { element, controls };
}
