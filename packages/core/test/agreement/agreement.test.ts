/**
 * Ticket 2825: `createMath`, on both entries, and a plot give one
 * expression one number. The plan is the reference (`corpus.ts`).
 */

import test from 'tape';
import { corpus, disagreements, realCalls } from './corpus.js';

test('createMath agrees with the plan', t => {
  const sources = corpus();
  const calls = realCalls();
  t.ok(calls.length > 50, `every registered real function is called: ${calls.length} calls`);
  t.ok(
    calls.every(call => sources.includes(call)),
    'and each is in the corpus'
  );
  const wrong = sources.flatMap(source =>
    Object.entries(disagreements(source)).map(([way, { at, plan, got }]) => {
      const point = Object.entries(at).map(([name, v]) => `${name} = ${v}`);
      return `${source}: at ${point.join(', ')} the plan gives ${plan} and ${way} ${got}`;
    })
  );
  t.deepEqual(wrong, [], `${sources.length} expressions`);
  t.end();
});
