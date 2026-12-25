/**
 * Ticket 2653: the frame's depth buffer is a counter. Each see-through
 * stroke is nearer than everything before it, its solid core a step nearer
 * than its soft edge, and a pass with no buffer draws as it always did.
 */

import test from 'tape';
import { FrameDepth, drawOnce } from '../src/render/webgpu/frame-depth.js';

function setUp() {
  const log: (string | number)[] = [];
  const pass = {
    setViewport: (_x: number, _y: number, _w: number, _h: number, near: number, far: number) =>
      log.push(near === far ? Math.round(near * 65535) : 'whole range'),
  } as unknown as GPURenderPassEncoder;
  return { log, pass };
}

test('2653: each drawing is nearer than the last, its core nearer than its edge', t => {
  const { log, pass } = setUp();
  new FrameDepth({} as GPUDevice).count(pass, 100, 50);
  const draw = (name: string) =>
    drawOnce(pass, [
      { core: () => log.push(`${name} core`), edge: () => log.push(`${name} edge`) },
    ]);
  t.ok(draw('a') && draw('b'), 'both drawn');
  t.deepEqual(log, [
    65533,
    'a core',
    65534,
    'a edge',
    'whole range',
    65531,
    'b core',
    65532,
    'b edge',
    'whole range',
  ]);
  t.end();
});

test('2653: a pass with no depth buffer, or no depths left, draws nothing here', t => {
  const { log, pass } = setUp();
  const draw = () =>
    drawOnce(pass, [{ core: () => log.push('core'), edge: () => log.push('edge') }]);
  t.notOk(draw(), 'no buffer');
  t.deepEqual(log, [], 'and nothing is drawn');
  new FrameDepth({} as GPUDevice).count(pass, 1, 1);
  let n = 0;
  while (draw()) n++;
  t.equal(n, 32767, 'two depths each');
  t.end();
});
