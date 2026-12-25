import test from 'tape';
import { containerSize } from '../src/render/view.js';

const element = (width: number, height: number) =>
  ({
    getBoundingClientRect: () => ({ width, height }),
    clientWidth: width,
    clientHeight: height,
  }) as unknown as HTMLElement;

test('2881: an element with no height makes a plot half as tall as wide', t => {
  t.deepEqual(containerSize(element(900, 300)), { width: 900, height: 300 }, 'its own size');
  t.deepEqual(containerSize(element(900, 0)), { width: 900, height: 450 }, 'a width alone');
  t.deepEqual(containerSize(element(0, 0)), { width: 640, height: 320 }, 'not on the page yet');
  t.end();
});
