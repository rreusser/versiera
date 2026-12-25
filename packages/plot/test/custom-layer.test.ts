/**
 * CustomLayerAdapter — the attachLayer escape hatch's Layer adapter.
 * GPU-free: the adapter only threads contexts through, so stubs
 * suffice. The full attachLayer flow (render pass, scheduling) is
 * verified live in a browser like the rest of the WebGPU path
 * (docs/conventions.md "Verifying rendering").
 */

import test from 'tape';
import { CustomLayerAdapter } from '../src/render/custom-layer.js';
import { ZOrder, type PlotServices, type FrameContext } from '../src/declarative/layer.js';
import type { View } from '../src/render/view.js';

const MATRIX = new Float32Array(16).fill(7);

function stubView(): View {
  return { dataToClipMatrix: () => MATRIX } as unknown as View;
}

function stubServices(): PlotServices {
  return {
    device: { label: 'stub-device' } as unknown as GPUDevice,
    format: 'bgra8unorm' as GPUTextureFormat,
    text: null,
  };
}

const FRAME: FrameContext = {
  canvasPxWidth: 1280,
  canvasPxHeight: 960,
  cssWidth: 640,
  cssHeight: 480,
  dpr: 2,
};

test('adapter defaults: zOrder above data, clipped, reactive', t => {
  const adapter = new CustomLayerAdapter({ frame: () => {} }, stubView(), stubServices());
  t.equal(adapter.zOrder, ZOrder.Data + 10, 'default zOrder just above data layers');
  t.equal(adapter.clipToPlotRect, true, 'clipped to plot rect by default');
  t.equal(adapter.renderMode, 'reactive', 'reactive by default');
  t.end();
});

test('adapter honors explicit options', t => {
  const adapter = new CustomLayerAdapter(
    { frame: () => {}, zOrder: ZOrder.Labels + 1, clipToPlotRect: false, render: 'continuous' },
    stubView(),
    stubServices()
  );
  t.equal(adapter.zOrder, ZOrder.Labels + 1);
  t.equal(adapter.clipToPlotRect, false);
  t.equal(adapter.renderMode, 'continuous');
  t.end();
});

test('init runs once at construction with device/format/view/services', t => {
  const view = stubView();
  const services = stubServices();
  let calls = 0;
  new CustomLayerAdapter(
    {
      init: ctx => {
        calls++;
        t.equal(ctx.device, services.device, 'device passed through');
        t.equal(ctx.format, services.format, 'format passed through');
        t.equal(ctx.view, view, 'view passed through');
        t.equal(ctx.services, services, 'full services available');
      },
      frame: () => {},
    },
    view,
    services
  );
  t.equal(calls, 1, 'init called exactly once');
  t.end();
});

test('draw invokes frame with pass, view, viewMatrix, and time', t => {
  const view = stubView();
  const pass = { label: 'stub-pass' } as unknown as GPURenderPassEncoder;
  let seen = 0;
  const adapter = new CustomLayerAdapter(
    {
      frame: f => {
        seen++;
        t.equal(f.pass, pass, 'render pass forwarded');
        t.equal(f.view, view, 'view forwarded');
        t.equal(f.viewMatrix, MATRIX, 'viewMatrix comes from view.dataToClipMatrix()');
        t.equal(f.time, 1234, 'time comes from the clock');
        t.equal(f.dpr, FRAME.dpr, 'frame context spread through');
        t.equal(f.cssWidth, FRAME.cssWidth, 'frame context spread through');
      },
    },
    view,
    stubServices(),
    () => 1234
  );
  adapter.draw(pass, FRAME);
  t.equal(seen, 1, 'frame called once per draw');
  t.end();
});

test('setView redirects the matrix source; destroy delegates', t => {
  const view1 = stubView();
  const m2 = new Float32Array(16).fill(9);
  const view2 = { dataToClipMatrix: () => m2 } as unknown as View;
  let destroyed = 0;
  let lastMatrix: Float32Array | null = null;
  const adapter = new CustomLayerAdapter(
    {
      frame: f => {
        lastMatrix = f.viewMatrix;
      },
      destroy: () => {
        destroyed++;
      },
    },
    view1,
    stubServices()
  );
  const pass = {} as GPURenderPassEncoder;
  adapter.draw(pass, FRAME);
  t.equal(lastMatrix, MATRIX, 'matrix from initial view');
  adapter.setView(view2);
  adapter.draw(pass, FRAME);
  t.equal(lastMatrix, m2, 'matrix follows setView');
  adapter.destroy();
  t.equal(destroyed, 1, 'user destroy hook invoked');
  t.end();
});

test('adapter without optional hooks tolerates draw/destroy', t => {
  const adapter = new CustomLayerAdapter({ frame: () => {} }, stubView(), stubServices());
  adapter.destroy(); // no user hook — must not throw
  t.pass('destroy without hook is a no-op');
  t.end();
});

test('busy reads the layer hook, and is false without one (ticket 0557)', t => {
  t.equal(
    new CustomLayerAdapter({ frame: () => {} }, stubView(), stubServices()).busy(),
    false,
    'no hook: never busy'
  );
  let loading = true;
  const adapter = new CustomLayerAdapter(
    { frame: () => {}, busy: () => loading },
    stubView(),
    stubServices()
  );
  t.equal(adapter.busy(), true, 'busy while the hook says so');
  loading = false;
  t.equal(adapter.busy(), false, 'idle once it lands');
  t.end();
});
