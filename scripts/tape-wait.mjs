/**
 * The first import of every process `test-unit.mjs` starts (ticket 2319).
 *
 * Tape starts running tests as soon as the queue it has is ready. A test
 * file that loads part of its code with a top-level `await` registers its
 * tests late, after tape may have finished the others and ended the run.
 * `wait()` holds tape until the generated entry, whose body runs only once
 * every import has finished, calls `run()`.
 */
import tape from 'tape';

tape.wait();

export function run() {
  tape.run();
}
