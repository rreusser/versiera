/**
 * The editor's icons, as SVG markup: the ones its buttons are drawn with,
 * and the same ones in the docs' prose, so a page that says "click the
 * style button" shows that button as it is (`docIcon`). No icon font.
 */

/** The icons a row's gutter can show (ticket 0420). */
export type KindIcon =
  | 'explicit'
  | 'implicit'
  | 'parametric'
  | 'scalar-field'
  | 'complex-field'
  | 'point'
  | 'polyline'
  | 'text'
  | 'tex'
  | 'circle'
  | 'polygon'
  | 'region'
  | 'segment'
  | 'shader'
  | 'slider'
  | 'checkbox'
  | 'definition'
  | 'note'
  | 'grip'
  | 'error'
  | 'pending';

/** The row's action icons (ticket 0543), on the same 16×16 box as `ICON_PATHS`. */
const ACTION_PATHS = {
  slider: '<path d="M2 8h12"/><circle cx="10" cy="8" r="2.5" class="fill"/>',
  checkbox:
    '<rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2"/><path d="M5.5 8.2l1.9 1.9 3.3-4"/>',
  constant: '<path d="M3 6h10M3 10h10"/>',
  style:
    '<path d="M2 4h7M12 4h2M2 8h2M7 8h7M2 12h9"/><circle cx="10.5" cy="4" r="1.5"/><circle cx="5.5" cy="8" r="1.5"/><circle cx="12.5" cy="12" r="1.5"/>',
  delete: '<path d="M4 4l8 8M12 4l-8 8"/>',
  // A folder's row (D61 F5): its disclosure triangle, its handle, and its own actions.
  disclosure: '<path d="M6.5 4.5l4 3.5-4 3.5z" class="fill"/>',
  folder: '<path d="M2 12.5v-9h4l1.5 2H14v7z"/>',
  'add-folder': '<path d="M7 12.5H2v-9h4l1.5 2H14v2M12 9.5v5M9.5 12h5"/>',
  ungroup: '<path d="M2 6V3h3.5l1 1.5H9M14 8v5H7M9 10.5L6.5 13 9 15.5M2 9v1M2 13v.01M12 3h2v2"/>',
  shown:
    '<path d="M1.5 8S4 3.75 8 3.75 14.5 8 14.5 8 12 12.25 8 12.25 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  hidden: '<path d="M1.5 7S4 11 8 11s6.5-4 6.5-4M8 11v2.5M4 10l-1.5 2M12 10l1.5 2"/>',
} as const;

/** The SVG markup of a row action's icon; `aria-hidden`, since its button carries the label. */
export function actionSvg(icon: keyof typeof ACTION_PATHS): string {
  return (
    '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false" ' +
    'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
    `stroke-linejoin="round">${ACTION_PATHS[icon]}</svg>`
  );
}

/**
 * The icons' SVG contents, on a 16×16 box, stroked in `currentColor`
 * (filled where `fill` is set). Drawn for this editor, no icon font.
 */
const ICON_PATHS: Record<KindIcon, string> = {
  explicit: '<path d="M1.5 10c2-7 4.5-7 6.5-2s4.5 5 6.5-2"/>',
  implicit: '<ellipse cx="8" cy="8" rx="6" ry="4.5"/>',
  parametric: '<path d="M8 8C6 4.5 2 4.5 2 8s4 3.5 6 0 4-3.5 6 0-4 3.5-6 0"/>',
  'scalar-field':
    '<rect x="2" y="2" width="12" height="12" rx="1.5"/><rect x="2" y="2" width="6" height="6" class="fill" opacity=".85"/><rect x="8" y="8" width="6" height="6" class="fill" opacity=".35"/><rect x="8" y="2" width="6" height="6" class="fill" opacity=".6"/>',
  'complex-field':
    '<circle cx="8" cy="8" r="6"/><path d="M8 8V2M8 8l5.2 3M8 8l-5.2 3"/><path d="M8 2a6 6 0 0 1 5.2 9L8 8z" class="fill" opacity=".6"/>',
  point: '<circle cx="8" cy="8" r="2.75" class="fill"/>',
  polyline:
    '<path d="M3 12l4-6 3 3 3-6"/><circle cx="3" cy="12" r="1.5" class="fill"/><circle cx="7" cy="6" r="1.5" class="fill"/><circle cx="10" cy="9" r="1.5" class="fill"/><circle cx="13" cy="3" r="1.5" class="fill"/>',
  // D34's drawings (ticket 0470): a "T", a formula's sigma, a ring with
  // its center, a filled irregular triangle (unlike `error`'s); a
  // segment (D58 P4) with its two ends.
  text: '<path d="M3 3.5h10M8 3.5v9.5"/>',
  tex: '<path d="M12.5 4V3H3.5L8 8l-4.5 5h9v-1"/>',
  circle: '<circle cx="8" cy="8" r="5.75"/><circle cx="8" cy="8" r="1.1" class="fill"/>',
  polygon:
    '<path d="M2.5 12.5L6 3l7.5 6z" class="fill" opacity=".3"/><path d="M2.5 12.5L6 3l7.5 6z"/>',
  // A filled region (D54 §1): a kidney, curved and dented where the polygon is straight.
  region:
    '<path d="M8.5 2.5C4.5 1.8 1.6 4.6 2.1 8.6c.5 3.9 4 5.6 7.6 4.7 1.8-.5 1.7-2.4.2-3.2-1.3-.7-1.4-2.4.1-3.2 1.9-1 2.4-3.9-1.5-4.4z" class="fill" opacity=".3"/><path d="M8.5 2.5C4.5 1.8 1.6 4.6 2.1 8.6c.5 3.9 4 5.6 7.6 4.7 1.8-.5 1.7-2.4.2-3.2-1.3-.7-1.4-2.4.1-3.2 1.9-1 2.4-3.9-1.5-4.4z"/>',
  segment:
    '<path d="M3.5 12.5l9-9"/><circle cx="3.5" cy="12.5" r="1.5" class="fill"/><circle cx="12.5" cy="3.5" r="1.5" class="fill"/>',
  shader: '<path d="M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.5 4"/>',
  slider: '<path d="M2 8h12"/><circle cx="10" cy="8" r="2.75" class="fill"/>',
  checkbox:
    '<rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2"/><path d="M5.5 8.2l1.9 1.9 3.3-4"/>',
  definition:
    '<circle cx="3.5" cy="5.5" r="1.1" class="fill"/><circle cx="3.5" cy="10.5" r="1.1" class="fill"/><path d="M7 5.5h7M7 10.5h7"/>',
  note: '<path d="M2.5 4h11M2.5 8h11M2.5 12h7"/>',
  // A note's handle: its row has no gutter to hold a kind icon, and what it is needs no saying.
  grip: '<circle cx="5.5" cy="4" r="1" class="fill"/><circle cx="9.5" cy="4" r="1" class="fill"/><circle cx="5.5" cy="8" r="1" class="fill"/><circle cx="9.5" cy="8" r="1" class="fill"/><circle cx="5.5" cy="12" r="1" class="fill"/><circle cx="9.5" cy="12" r="1" class="fill"/>',
  error:
    '<path d="M8 2.5l6 11H2z"/><path d="M8 6.5v3.5"/><circle cx="8" cy="12" r=".6" class="fill"/>',
  pending: '<circle cx="8" cy="8" r="2.5"/>',
};

/** The SVG markup of an icon; `aria-hidden`, since its button carries the label. */
export function iconSvg(icon: KindIcon): string {
  return (
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" ' +
    'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
    `stroke-linejoin="round">${ICON_PATHS[icon]}</svg>`
  );
}

/** The sliders icon of the Plot settings button. */
export const PLOT_SETTINGS_SVG =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 4h7M13 4h1M2 12h1M7 12h7"/><circle cx="11" cy="4" r="2"/><circle cx="5" cy="12" r="2"/></svg>';

const barSvg = (paths: string): string =>
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false" ' +
  'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
  `stroke-linejoin="round">${paths}</svg>`;

/** The time bar's icons (`time-bar.ts`), and Record's. */
export const PLAY_SVG = barSvg('<path d="M4.5 3l8 5-8 5z" fill="currentColor"/>');
/** Back to the start: a bar, and a triangle pointing at it. */
export const REWIND_SVG = barSvg(
  '<path d="M4 3.5v9" stroke-width="2"/><path d="M13 3l-7.5 5 7.5 5z" fill="currentColor"/>'
);
export const PAUSE_SVG = barSvg('<path d="M5 3.5v9M11 3.5v9" stroke-width="2.5"/>');
export const LOOP_SVG = barSvg(
  '<path d="M2.5 8V6.5a2 2 0 0 1 2-2h9M11.5 2.5l2 2-2 2M13.5 8v1.5a2 2 0 0 1-2 2h-9M4.5 13.5l-2-2 2-2"/>'
);
export const RECORD_SVG =
  '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" stroke-width="1.4"/><circle class="capture-dot" cx="8" cy="8" r="3.4"/></svg>';

/** The icons prose can show: `:icon-<name>:` in the docs' markdown. */
export const DOC_ICONS = {
  slider: actionSvg('slider'),
  constant: actionSvg('constant'),
  checkbox: actionSvg('checkbox'),
  style: actionSvg('style'),
  'add-folder': actionSvg('add-folder'),
  folder: actionSvg('folder'),
  disclosure: actionSvg('disclosure'),
  ungroup: actionSvg('ungroup'),
  shown: actionSvg('shown'),
  hidden: actionSvg('hidden'),
  delete: actionSvg('delete'),
  curve: iconSvg('explicit'),
  point: iconSvg('point'),
  'plot-settings': PLOT_SETTINGS_SVG,
  play: PLAY_SVG,
  rewind: REWIND_SVG,
  loop: LOOP_SVG,
  record: RECORD_SVG,
} as const;

/**
 * An editor icon in a line of prose, or null for a name that is none. It
 * is decoration to a screen reader, so the words beside it name the button.
 */
export function docIcon(name: string): string | null {
  return Object.hasOwn(DOC_ICONS, name)
    ? `<span class="doc-icon">${DOC_ICONS[name as keyof typeof DOC_ICONS]}</span>`
    : null;
}
