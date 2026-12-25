/**
 * Ticket 2842: which answers of a curve's requests are drawn, and which go
 * on (`StageRequests`), with a client that answers when the test says.
 */
import test from 'tape';
import type { StageOutputs } from '@versiera/core/evaluator';
import type { CellStage, viewRanges } from '../src/declarative/layer.js';
import { StageRequests } from '../src/plot-types/stage-requests.js';

type Ranges = ReturnType<typeof viewRanges>;
const RANGES = {} as Ranges;

/** A plan's client: `land(k)` answers its `k`th request with `value`. */
function client() {
  const asked: { options: { quiet?: boolean; pin?: boolean }; land: (value?: string) => void }[] =
    [];
  return {
    asked,
    request(
      id: string,
      _ranges: Ranges,
      done: (outputs: StageOutputs) => void,
      options: { quiet?: boolean; pin?: boolean }
    ) {
      const land = (value?: string) =>
        done({ curves: value === undefined ? {} : { [id]: value } } as unknown as StageOutputs);
      asked.push({ options, land });
    },
  };
}
type Client = ReturnType<typeof client>;

/** A plan's stage: `adopted` lists the records its evaluator took. */
function stageOf(key: string, on: Client, evaluator = { adopted: [] as unknown[] }) {
  const stage = {
    key,
    client: on,
    stage: { id: 's' },
    evaluator: {
      ...evaluator,
      record: () => `the record of ${key}`,
      adopt: (_id: string, record: unknown) => void evaluator.adopted.push(record),
    },
  };
  return stage as unknown as CellStage;
}

function requests(pinned = false) {
  const drawn: string[] = [];
  const r = new StageRequests<string>({
    read: (outputs, id) => outputs.curves[id] as unknown as string | undefined,
    draw: out => void drawn.push(out),
    pinned: () => pinned,
  });
  return { r, drawn };
}

test('2842: an older chain is drawn as it lands, goes no further, and never replaces a newer one', t => {
  const { r, drawn } = requests();
  const c = client();
  const went: string[] = [];
  const steps = { after: (out: string) => void went.push(out) };
  for (const key of ['a', 'b', 'c']) r.begin(stageOf(key, c)).request(RANGES, false, steps);

  c.asked[1].land('b');
  t.deepEqual(drawn, ['b'], 'the second is drawn, though a third is out');
  t.deepEqual(went, [], 'and goes no further');
  c.asked[0].land('a');
  t.deepEqual(drawn, ['b'], 'the first, landing late, is not');
  c.asked[2].land('c');
  t.deepEqual([drawn, went], [['b', 'c'], ['c']], 'the newest is drawn and goes on');
  t.end();
});

test('2842: an answer whose chain asks again is not drawn, unless another chain begins', t => {
  const { r, drawn } = requests();
  const c = client();
  const chain = r.begin(stageOf('a', c));
  const again = () => {
    chain.request(RANGES, false);
    return true;
  };
  chain.request(RANGES, false, { before: again });
  c.asked[0].land('first');
  t.equal(c.asked.length, 2, 'it asks again');
  t.deepEqual(drawn, [], 'and its first answer is not drawn');
  c.asked[1].land('second');
  t.deepEqual(drawn, ['second']);

  r.begin(stageOf('b', c)).request(RANGES, false, { before: again });
  r.begin(stageOf('c', c));
  c.asked[2].land('b');
  t.equal(c.asked.length, 3, 'an older chain does not ask again');
  t.deepEqual(drawn, ['second', 'b'], 'its answer is drawn as it is');
  t.end();
});

test('2842: a stage is kept while its samples are drawn or on their way, and only then', t => {
  const { r, drawn } = requests();
  const old = client();
  t.notOk(r.has(stageOf('a', old)), 'nothing was asked');
  r.begin(stageOf('a', old)).request(RANGES, false);
  t.ok(r.has(stageOf('a', old)), 'on its way');
  t.notOk(r.has(stageOf('a', client())), 'on its way on an older plan: it never lands');
  old.asked[0].land('a');
  const replan = client();
  t.ok(r.has(stageOf('a', replan)), 'drawn: a replan asks nothing');
  t.notOk(r.has(stageOf('b', replan)), 'another key');

  const evaluator = { adopted: [] as unknown[] };
  const kept = stageOf('a', replan, evaluator);
  r.keep(kept);
  t.deepEqual(evaluator.adopted, ['the record of a'], 'its evaluator takes the record');
  t.equal(r.source, kept);

  // a → b → a, and b's answer lands last but one: what is drawn is b.
  r.begin(stageOf('b', replan)).request(RANGES, false);
  r.begin(stageOf('a', replan)).request(RANGES, false);
  replan.asked[0].land('b');
  t.deepEqual(drawn, ['a', 'b']);
  t.notOk(r.has(stageOf('a', client())), 'a replan then asks for a again: b is drawn');
  t.end();
});

test('2842: a first answer that was not drawn does not count as drawn', t => {
  const { r } = requests();
  const old = client();
  const chain = r.begin(stageOf('a', old));
  chain.request(RANGES, false, {
    before: () => {
      chain.request(RANGES, false);
      return true;
    },
  });
  old.asked[0].land('first');
  t.notOk(r.has(stageOf('a', client())), 'a replan asks again: the second answer never lands');
  t.end();
});

test('2842: `look` draws nothing and answers the newest chain alone; `pin` is for what is drawn', t => {
  const { r, drawn } = requests(true);
  const c = client();
  const looked: (string | undefined)[] = [];
  const look = (key: string) =>
    r.begin(stageOf(key, c)).look(RANGES, true, out => void looked.push(out));
  look('a');
  look('b');
  c.asked[0].land('a');
  c.asked[1].land();
  t.deepEqual(looked, [undefined], 'the older is dropped; no output is an answer');
  r.begin(stageOf('c', c)).request(RANGES, false);
  t.deepEqual(
    c.asked.map(a => [a.options.quiet, !!a.options.pin]),
    [
      [true, false],
      [true, false],
      [false, true],
    ]
  );
  c.asked[2].land();
  t.deepEqual(drawn, [], 'a run with no output draws nothing');
  t.end();
});
