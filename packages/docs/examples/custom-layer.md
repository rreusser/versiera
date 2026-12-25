---
tags: [custom-layer, javascript, 2d]
order: 200
section: geometry
see: [shaders, embed]
draft: true
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-2, 2] },
  "cells": [
    {
      "text": "# Custom WGSL layer\n\n`plot.attachLayer` draws your own WebGPU code as part of a plot. Here a hand-written WGSL shader draws bands that follow `y = sin(x)`, underneath the two curves. Pan and zoom, and the bands move with them, because the layer reads the plot's `viewMatrix` on every frame.\n\nThe layer starts **reactive**, which means it redraws when the plot does or when the code calls `invalidate()`, as *Shift bands* does. *Animate* makes it **continuous**, and it then redraws on every animation frame."
    },
    { "value": "y = sin(x)" },
    { "value": "y = cos(x)", "display": { "line-color": "#c0392b" } },
    {
      "text": "`plot.set(...)` leaves an attached layer alone, so you can edit the cells above and the bands stay."
    }
  ]
}
```

```js
import { ZOrder } from 'versiera';

const WGSL = /* wgsl */ `
struct U { m: mat4x4f, bounds: vec4f, phase: f32 };
@group(0) @binding(0) var<uniform> u: U;

struct V { @builtin(position) pos: vec4f, @location(0) p: vec2f };

@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  // Corners of the visible data range, as a triangle strip.
  let corner = vec2f(f32(i & 1u), f32(i >> 1u));
  let p = mix(u.bounds.xy, u.bounds.zw, corner);
  var out: V;
  out.pos = u.m * vec4f(p, 0.0, 1.0);
  out.p = p;
  return out;
}

@fragment fn fs(v: V) -> @location(0) vec4f {
  let band = 0.5 + 0.5 * sin(6.0 * (v.p.y - sin(v.p.x)) - u.phase);
  let a = 0.22 * band;
  return vec4f(vec3f(0.15, 0.35, 0.85) * a, a); // premultiplied alpha
}`;

let device, pipeline, buffer, bindGroup;
const uniforms = new Float32Array(24); // mat4 + vec4 + phase, padded to 96 bytes
let phase = 0;
let last = null;

const layer = plot.attachLayer({
  zOrder: ZOrder.Data - 10, // under the curves, over the gridlines
  init(ctx) {
    device = ctx.device;
    const module = device.createShaderModule({ code: WGSL });
    pipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: {
        module,
        entryPoint: 'fs',
        targets: [
          {
            format: ctx.format,
            blend: {
              color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
              alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
            },
          },
        ],
      },
      primitive: { topology: 'triangle-strip' },
    });
    buffer = device.createBuffer({
      size: uniforms.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer } }],
    });
  },
  frame(f) {
    // Time only moves the bands while the layer is continuous.
    if (layer.renderMode === 'continuous' && last !== null) phase += (f.time - last) / 400;
    last = f.time;
    const { xRange, yRange } = f.view.viewport;
    uniforms.set(f.viewMatrix, 0);
    uniforms.set([xRange[0], yRange[0], xRange[1], yRange[1], phase], 16);
    device.queue.writeBuffer(buffer, 0, uniforms);
    f.pass.setPipeline(pipeline);
    f.pass.setBindGroup(0, bindGroup);
    f.pass.draw(4);
  },
  destroy() {
    buffer?.destroy();
  },
});

const animate = ui.button('Animate', () => {
  const next = layer.renderMode === 'continuous' ? 'reactive' : 'continuous';
  layer.setRenderMode(next);
  animate.setLabel(next === 'continuous' ? 'Pause' : 'Animate');
  ui.status(`render: '${next}'`);
});
ui.button('Shift bands', () => {
  phase += Math.PI / 2;
  layer.invalidate();
});
ui.status(`render: '${layer.renderMode}'`);

return () => layer.detach();
```
