/** The time bar's text and track (ticket 2763); the bar itself is checked in `editor-layout.ts`. */
import test from 'tape';
import { DEFAULT_SPAN, TIME_CHARS, formatTime, growEnd, timeView } from '../src/time-bar.js';

test('2763: the time prints in a bounded number of characters', t => {
  t.equal(formatTime(0), '0.00');
  t.equal(formatTime(9.996), '10.00');
  t.equal(formatTime(12345.678), '12345.68');
  t.equal(formatTime(123456.78), '123456.8');
  t.equal(formatTime(99999999), '99999999');
  for (let e = -3; e < 300; e += 0.37) {
    const text = formatTime(10 ** e);
    if (text.length > TIME_CHARS) t.fail(`${text} is too long`);
  }
  t.end();
});

test('2763: the track doubles until the time is on it', t => {
  t.equal(growEnd(0, DEFAULT_SPAN, 3), 10, 'a time on it leaves it');
  t.equal(growEnd(0, 10, 10), 10, 'its end is on it');
  t.equal(growEnd(0, 10, 10.01), 20);
  t.equal(growEnd(0, 4, 100), 128);
  // Ticket 2775: the length doubles, from the start.
  t.equal(growEnd(-2, 3, 4), 8, 'from -2, a length of 5 doubles to 10');
  t.equal(growEnd(-5, -1, 2), 3, 'an end below 0 reaches a later time');
  t.equal(growEnd(1, 4, 7), 7, 'from 1, a length of 3 doubles to 6');
  t.end();
});

test('the track and the loop come from the view', t => {
  t.deepEqual(timeView(undefined), { start: 0, end: DEFAULT_SPAN, loop: false }, 'no view');
  t.deepEqual(timeView({ 'time-range': [1, 4], 'time-loop': true }), {
    start: 1,
    end: 4,
    loop: true,
  });
  t.deepEqual(timeView({ 'time-loop': true }), { start: 0, end: DEFAULT_SPAN, loop: true });
  t.deepEqual(
    timeView({ 'time-range': [-1, 2] }),
    { start: -1, end: 2, loop: false },
    'a start below 0 (ticket 2775)'
  );
  for (const bad of [[4, 1], [2, 2], [0], ['0', '2'], [0, Infinity], [-Infinity, 0], 'x'])
    t.equal(
      timeView({ 'time-range': bad }).end,
      DEFAULT_SPAN,
      `${JSON.stringify(bad)} is not a range`
    );
  t.end();
});
