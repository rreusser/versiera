// Ticket 0131: `isWebGPUSupported` and `WebGPUNotSupportedError` from the package main.
import test from 'tape';
import { isWebGPUSupported, WebGPUNotSupportedError, type WebGPUNavigator } from '../src/main.js';

const withAdapter = (adapter: unknown): WebGPUNavigator => ({
  gpu: { requestAdapter: async () => adapter as GPUAdapter | null },
});

test('isWebGPUSupported: false without navigator.gpu', async t => {
  t.equal(await isWebGPUSupported({}), false, 'gpu property missing');
  t.equal(await isWebGPUSupported({ gpu: null }), false, 'gpu is null');
  t.equal(await isWebGPUSupported(undefined), false, 'no navigator at all');
});

test('isWebGPUSupported: false when requestAdapter() resolves null', async t => {
  t.equal(await isWebGPUSupported(withAdapter(null)), false);
});

test('isWebGPUSupported: false when requestAdapter() rejects', async t => {
  const nav: WebGPUNavigator = {
    gpu: {
      requestAdapter: async () => {
        throw new Error('blocked');
      },
    },
  };
  t.equal(await isWebGPUSupported(nav), false);
});

test('isWebGPUSupported: true when an adapter is returned', async t => {
  t.equal(await isWebGPUSupported(withAdapter({})), true);
});

test('isWebGPUSupported: the default navigator in Node has no gpu', async t => {
  t.equal(await isWebGPUSupported(), false);
});

test('WebGPUNotSupportedError is exported from the package main', t => {
  const err = new WebGPUNotSupportedError('no adapter');
  t.ok(err instanceof Error);
  t.equal(err.name, 'WebGPUNotSupportedError');
  t.equal(err.message, 'WebGPU not available: no adapter');
  t.end();
});
