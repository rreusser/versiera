/**
 * The editor UI for a Versiera plot (D24, D69): the cells, the style panel,
 * Plot settings, the JSON text box and the time bar. It imports nothing of
 * ours: a page passes it the plot, and what it knows of the plot's
 * properties and functions (`@versiera/plot/editor-support`).
 *
 * `attachEditor` puts them together. The parts are exported for a page
 * that lays them out itself, as the docs site does.
 */
export * from './attach.js';
export * from './cells.js';
export * from './code.js';
export * from './complete.js';
export * from './connect.js';
export * from './deselect.js';
export * from './folders.js';
export * from './icons.js';
export * from './json.js';
export * from './note.js';
export * from './plot-settings.js';
export * from './selection.js';
export * from './style.js';
export * from './time-bar.js';
