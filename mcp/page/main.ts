/**
 * The page a plot is drawn on (ticket 2876), as the docs site draws it:
 * with the extended math library and the TeX typesetter. `src/render.ts`
 * opens it in the person's own browser, headless, and calls `renderPlot`.
 */
import { Plot, type Diagnostic } from '@versiera/plot';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { createTexTypesetter } from '@versiera/tex';

export interface RenderRequest {
  definition: unknown;
  width: number;
  height: number;
  colorScheme: 'light' | 'dark';
  /** Slider values, by the name the cell defines. */
  sliders: Record<string, number>;
  /** `@time`, in seconds. */
  time: number;
}

export interface RenderResult {
  /** A PNG as a data URL. */
  image: string;
  diagnostics: Diagnostic[];
  /** The view drawn, fitted ranges included. */
  view: unknown;
  cells: { id: string; drawnAs: string | null; type?: string; reason: string }[];
  /** Sliders asked for that the plot does not have. */
  unknownSliders: string[];
}

declare global {
  interface Window {
    renderPlot(request: RenderRequest): Promise<RenderResult>;
  }
}

const tex = createTexTypesetter();

window.renderPlot = async request => {
  const el = document.getElementById('plot')!;
  el.style.width = `${request.width}px`;
  el.style.height = `${request.height}px`;
  const plot = await Plot.create(el, {
    libraries: [createExtendedLibrary()],
    tex,
    colorScheme: request.colorScheme,
    editorLink: false,
  });
  try {
    plot.set(request.definition);
    plot.pause();
    const unknownSliders: string[] = [];
    for (const [name, value] of Object.entries(request.sliders)) {
      // It throws for a name that is not a slider.
      try {
        plot.setValue(name, value);
      } catch {
        unknownSliders.push(name);
      }
    }
    const bitmap = await plot.capture({ time: request.time });
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return {
      image: canvas.toDataURL('image/png'),
      diagnostics: plot.diagnostics(),
      view: plot.getView(),
      cells: plot.cellIds().flatMap(id => {
        const d = plot.describe(id);
        return d ? [{ id, drawnAs: d.drawnAs, type: d.type, reason: d.reason }] : [];
      }),
      unknownSliders,
    };
  } finally {
    plot.destroy();
  }
};
