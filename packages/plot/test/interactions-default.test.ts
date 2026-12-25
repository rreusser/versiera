/**
 * Ticket 0166 / D27: a definition without `interactions` gets pan, zoom
 * and reset; an explicit list (including `[]`) wins and persists.
 */
import './renderers.js';
import test, { type Test } from 'tape';
import { Plot } from '../src/declarative/plot.js';
import { makePlot } from './make-plot.js';

type Listeners = string[];

function setup(t: Test): { plot: Plot; listeners: Listeners } {
  const listeners: Listeners = [];
  const target = {
    style: {} as Record<string, string>,
    addEventListener: (type: string) => listeners.push(type),
    removeEventListener: (type: string) => {
      const i = listeners.indexOf(type);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  // Node has no window; stubbed in case a listener goes on it. Restored after
  // the test so other files' window stubs are untouched.
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  g.window = target;
  t.teardown(() => {
    g.window = prevWindow;
  });
  const plot = makePlot({ canvas: target }, { detachInteractions: null });
  return { plot, listeners };
}

test('interactions: absent means pan, zoom and reset', t => {
  const { plot, listeners } = setup(t);
  plot.set({});
  t.ok(listeners.includes('pointerdown'), 'pan attached');
  t.ok(listeners.includes('wheel'), 'zoom attached');
  t.ok(listeners.includes('dblclick'), 'reset attached');
  t.end();
});

test('interactions: [] is a static figure, and a later set without the key keeps it', t => {
  const { plot, listeners } = setup(t);
  plot.set({ interactions: [] });
  t.deepEqual(listeners, [], 'nothing attached');
  plot.set({});
  t.deepEqual(listeners, [], 'still nothing attached');
  t.end();
});

test('interactions: an explicit list is used as given', t => {
  const { plot, listeners } = setup(t);
  plot.set({ interactions: ['zoom'] });
  // Zoom alone still listens for pointers: shift-drag in an axis band
  // scales that axis (ticket 0452).
  t.ok(listeners.includes('wheel'), 'zoom attached');
  t.notOk(listeners.includes('dblclick'), 'reset not attached');
  t.end();
});
