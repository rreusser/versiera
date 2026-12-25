/**
 * Holds tape until every test file has registered its tests (ticket 0598).
 *
 * `renderers.ts` loads the renderers with a top-level `await`, so a test
 * file that imports it registers its tests only once those dynamic imports
 * arrive, while files that do not are evaluated, and their tests queued, at
 * once. Tape runs the queue as soon as it can; if it drains the early tests
 * before the renderers arrive, it ends the run and every later test "exited
 * without ending". test.ts imports this module before any test file, so its
 * test is first in the queue and waits until test.ts, the last module to be
 * evaluated, calls `allTestFilesLoaded()`.
 */

import test from 'tape';

let release: () => void = () => {};
const loaded = new Promise<void>(resolve => (release = resolve));

test('every test file has registered its tests before any runs (ticket 0598)', async t => {
  await loaded;
  t.pass('test.ts finished loading every test file');
  t.end();
});

/** Called by test.ts after its last import. */
export function allTestFilesLoaded(): void {
  release();
}
