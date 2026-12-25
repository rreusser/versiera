/**
 * What a display property may read on a drawing: the axes it may vary over,
 * and where it is computed. `drawable` checks each property against it, and
 * `stage` plans by it.
 */

import type { DisplaySampling } from './display.js';
import type { CellDrawing } from './drawable.js';

/**
 * The axes a per-sample display property of `drawing` may depend on, and
 * where it is computed (tickets 0065, 0400); undefined for a drawing on
 * which nothing varies per sample. An explicit curve's include its
 * dependent axis, read as the drawn value (`drawn`, ticket 0562). With
 * `pixel`, the property is a fill's, which may read the plane too (ticket
 * 2547), on one drawing as on a set.
 */
export function sampleOver(drawing: CellDrawing, pixel = false): DisplaySampling['over'] {
  const d = drawing.drawable;
  switch (d.kind) {
    case 'explicit-curve':
      // D40 C5 (ticket 0562): the dependent axis names the drawn value
      // at the sample, as it does for `omit` (D36 §2).
      return {
        axes: [d.independent, d.dependent, ...(d.members ?? [])],
        target: 'js',
        drawing: 'explicit curve',
        drawn: d.dependent,
      };
    case 'implicit-curve':
      return { axes: [...d.axes, ...(d.members ?? [])], target: 'js', drawing: 'implicit curve' };
    case 'scalar-field':
    case 'complex-field':
      return { axes: drawing.screen.slice(0, 2), target: 'wgsl', drawing: 'field' };
    case 'condition-region':
      return { axes: drawing.screen.slice(0, 2), target: 'wgsl', drawing: 'region' };
    case 'point-set':
      // Per point, in the set's sweep (ticket 0540): a finite set has no
      // parameters, so nothing varies over it.
      if (d.parameters.length === 0) return undefined;
      return { axes: d.parameters.map(p => p.symbol), target: 'js', drawing: 'point set' };
    case 'trajectory':
      // D46 V5: per vertex, in the time and the stepped parameters.
      if (d.parameters.length === 0) return undefined;
      return {
        axes: d.parameters.map(p => p.symbol),
        target: 'js',
        drawing: d.output === 'curves' ? 'trajectory' : 'point set',
      };
    case 'parametric-curve':
      // Per sample, in the sweep's parameters (tickets 0900, 0970):
      // computed at each drawn vertex with the curve's own sweep.
      return {
        axes: d.parameters.map(p => p.symbol),
        target: 'js',
        drawing: 'parametric curve',
      };
    case 'text':
    case 'line':
    case 'circle':
    case 'polygon':
    case 'segment':
      // Per element of a set of drawings, in its sweep (D54 §3, ticket
      // 0581). `polygon(S)` is one polygon, `line(L)` one line: its parameters are vertices;
      // in a set, per polygon, over the set's (ticket 2500).
      // A fill reads the plane as well, per pixel (ticket 2547); a list
      // of several kinds has a stage per kind, so there it does not yet.
      if (d.parameters.length === 0 && (!pixel || d.kinds !== undefined)) return undefined;
      return {
        axes: d.parameters.map(p => p.symbol),
        target: 'js',
        drawing: `set of ${d.kind}s`,
        ...(pixel ? { pixel: drawing.screen.slice(0, 2) } : {}),
      };
    default:
      return undefined;
  }
}

/**
 * Where a condition (`display.omit`, D36 §2) may vary, and in what: the
 * drawn point in the cell's screen symbols, plus a set's parameters,
 * computed on the CPU beside the drawing (ticket 0487), or per pixel in
 * a field's shader (ticket 0488). An explicit curve's are its sample and
 * its drawn value. Undefined for a drawing with no stage to fold it into
 * (a shader, a drawing such as `text`).
 */
export function omitOver(drawing: CellDrawing): DisplaySampling['over'] {
  const d = drawing.drawable;
  const screen = drawing.screen.slice(0, 2);
  switch (d.kind) {
    case 'explicit-curve':
      return {
        axes: [d.independent, d.dependent, ...(d.members ?? [])],
        target: 'js',
        drawing: 'explicit curve',
      };
    case 'implicit-curve':
      return { axes: [...screen, ...(d.members ?? [])], target: 'js', drawing: 'implicit curve' };
    case 'point':
      return { axes: screen, target: 'js', drawing: 'point' };
    case 'trajectory':
      return {
        axes: [...screen, ...d.parameters.map(p => p.symbol)],
        target: 'js',
        drawing:
          d.output === 'point' ? 'point' : d.output === 'points' ? 'point set' : 'trajectory',
      };
    case 'point-set':
    case 'parametric-curve':
    case 'parametric-region':
      return {
        axes: [...screen, ...d.parameters.map(p => p.symbol)],
        target: 'js',
        drawing:
          d.kind === 'point-set'
            ? 'point set'
            : d.kind === 'parametric-region'
              ? 'region'
              : d.kind.replace('-', ' '),
      };
    case 'text':
    case 'line':
    case 'circle':
    case 'polygon':
    case 'segment':
    case 'tex': {
      // A collection of drawings (D54 §1; tickets 0467, 0468): a condition on the
      // set's parameters leaves out an element, computed in its sweep. A
      // drawing has no one drawn point, so the screen symbols are not in
      // it. `polygon(S)` and `line(S)` over a set-builder leave out a vertex.
      const parameters = [...d.parameters, ...(d.drawings[0]?.vertices ?? [])];
      if (parameters.length === 0) return undefined;
      return {
        axes: parameters.map(p => p.symbol),
        target: 'js',
        drawing:
          d.drawings[0]?.vertices && d.parameters.length === 0 ? d.kind : `set of ${d.kind}s`,
      };
    }
    case 'scalar-field':
    case 'complex-field':
      // Per pixel, in the field's shader (ticket 0488): the pixel's point,
      // and through it the view's complex variable.
      return { axes: screen, target: 'wgsl', drawing: 'field' };
    case 'condition-region':
      return { axes: screen, target: 'wgsl', drawing: 'region' };
    default:
      return undefined;
  }
}
