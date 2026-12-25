/**
 * A uniform block described once (ticket 2843): the offsets the renderer
 * writes at are those WGSL gives the struct the shader declares.
 */

import test from 'tape';
import { uniformLayout, writeIdentity } from '../src/render/webgpu/uniform-layout.js';

const ITEM = uniformLayout('Item', { color: 'vec4f', width: 'f32' });

const LAYOUT = uniformLayout('Block', {
  matrix: 'mat4x4f',
  a: 'f32',
  pair: 'vec2f',
  b: 'f32',
  color: 'vec4f',
  c: 'f32',
  list: { array: 'vec4f', count: 3 },
  d: 'f32',
  items: { array: ITEM, count: 2 },
  e: 'f32',
});

test('2843: the offsets follow the alignment of each type', t => {
  t.deepEqual(
    LAYOUT.at,
    // By hand from WGSL's rules: vec2f on 8 bytes; vec4f, arrays and structs on 16.
    { matrix: 0, a: 16, pair: 18, b: 20, color: 24, c: 28, list: 32, d: 44, items: 48, e: 64 },
    'in floats'
  );
  t.equal(ITEM.floats, 8, "a struct's size is rounded up to 16 bytes, so it is an array's stride");
  t.equal(LAYOUT.floats, 68, 'and so is the block');
  t.end();
});

test('2843: the struct lists the same fields in the same order', t => {
  t.equal(
    LAYOUT.wgsl,
    `struct Block {
  matrix: mat4x4f,
  a: f32,
  pair: vec2f,
  b: f32,
  color: vec4f,
  c: f32,
  list: array<vec4f, 3>,
  d: f32,
  items: array<Item, 2>,
  e: f32,
};`
  );
  t.end();
});

test('2843: an identity is written in place', t => {
  const target = new Float32Array(18).fill(7);
  writeIdentity(target, 1);
  t.deepEqual([...target], [7, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 7]);
  t.end();
});
