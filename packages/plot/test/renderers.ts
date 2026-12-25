/**
 * Loads every renderer before a test runs (ticket 0484). Outside the
 * curve renderer they are dynamic imports, loaded the first time a cell
 * needs them; a test that drives the reconciler synchronously imports
 * this first so its layers are built in the same `set`.
 */
import './renderers.js';
import { loadRenderers } from '../src/plot-types/main.js';

await loadRenderers();
