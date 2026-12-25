/**
 * The renderer alone (ticket 0083, vision goal 3): lines and axes drawn
 * with `@versiera/plot/render` from plain arrays. No definition, no
 * compiler, no evaluator: this page imports nothing else from Versiera,
 * and the docs test builds it and checks that its bundle holds no code
 * from `@versiera/core` (`test/render-alone.test.ts`).
 *
 * Served as its own page, `render-alone.html`; the guide page
 * `guide/headless.md` links here.
 */
import {
  AxesRenderer,
  LineRenderer,
  View,
  attachInteractions,
  dataToCanvas,
  formatTick,
  initWebGPU,
  resizeCanvas,
} from '@versiera/plot/render';

/** The data: plain arrays, computed with `Math`, as any other source would give them. */
function lissajous(n: number): { xs: Float64Array; ys: Float64Array } {
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / (n - 1);
    xs[i] = Math.cos(3 * t);
    ys[i] = Math.sin(2 * t);
  }
  return { xs, ys };
}

/**
 * A sampled damped wave with no data for |x| < 0.25: the samples skip the
 * hole, and `breakBefore` starts a new line after it, so the renderer does
 * not join across.
 */
function dampedWave(n: number): { xs: number[]; ys: number[]; breakBefore: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = -1.5 + (3 * i) / (n - 1);
    if (Math.abs(x) < 0.25) continue;
    if (x > 0 && xs.length > 0 && xs[xs.length - 1] < 0) breakBefore.push(xs.length);
    xs.push(x);
    ys.push(Math.exp(-x * x) * Math.cos(8 * x) * 0.6);
  }
  return { xs, ys, breakBefore };
}

async function main(): Promise<void> {
  const container = document.getElementById('plot')!;
  const status = document.getElementById('status')!;
  const labels = document.getElementById('labels')!;
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.prepend(canvas);

  let gpu;
  try {
    gpu = await initWebGPU(canvas);
  } catch (e) {
    status.textContent = String(e);
    return;
  }
  const { device, format, context } = gpu;

  // The view: viewport, plot rect, pan and zoom. Pure view math.
  const view = new View(container);
  view.apply({ xRange: [-1.6, 1.6], yRange: [-1.2, 1.2] });

  const axes = new AxesRenderer({ device, format });
  const curve = new LineRenderer({ device, format, color: [0.12, 0.47, 0.71, 1], lineWidth: 2 });
  const wave = new LineRenderer({ device, format, color: [0.84, 0.15, 0.16, 1], lineWidth: 2 });
  const l = lissajous(400);
  curve.setData(l.xs, l.ys);
  const w = dampedWave(300);
  wave.setData(w.xs, w.ys, w.breakBefore);

  let pending = false;
  const render = () => {
    pending = false;
    const r = container.getBoundingClientRect();
    resizeCanvas(canvas, r.width, r.height);
    view.measure();
    const { viewport, plotRect, cssWidth, cssHeight } = view;
    axes.setViewport(viewport, plotRect, cssWidth, cssHeight);
    curve.setViewport(viewport, plotRect, cssWidth, cssHeight);
    wave.setViewport(viewport, plotRect, cssWidth, cssHeight);

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: context.getCurrentTexture().createView(),
          clearValue: { r: 1, g: 1, b: 1, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    const W = canvas.width;
    const H = canvas.height;
    const dpr = view.dpr;
    axes.drawBackground(pass, W, H);
    // Data lines are clipped to the plot rect.
    pass.setScissorRect(
      Math.round(plotRect.x * dpr),
      Math.round(plotRect.y * dpr),
      Math.round(plotRect.width * dpr),
      Math.round(plotRect.height * dpr)
    );
    curve.draw(pass, W, H);
    wave.draw(pass, W, H);
    pass.setScissorRect(0, 0, W, H);
    axes.drawForeground(pass, W, H);
    pass.end();
    device.queue.submit([encoder.finish()]);

    // Tick labels as HTML, placed with the renderer's own ticks and transform.
    const { x, y } = axes.lastTicks;
    const spans: string[] = [];
    for (const t of x.ticks) {
      const [px] = dataToCanvas(t, 0, viewport, plotRect);
      const top = plotRect.y + plotRect.height + 8;
      spans.push(
        `<span style="left:${px}px;top:${top}px;transform:translateX(-50%)">${formatTick(t, x.precision)}</span>`
      );
    }
    for (const t of y.ticks) {
      const [, py] = dataToCanvas(0, t, viewport, plotRect);
      spans.push(
        `<span style="right:${cssWidth - plotRect.x + 8}px;top:${py}px;transform:translateY(-50%)">${formatTick(t, y.precision)}</span>`
      );
    }
    labels.innerHTML = spans.join('');
    status.textContent = `x ∈ [${viewport.xRange.map(v => v.toFixed(2)).join(', ')}], y ∈ [${viewport.yRange.map(v => v.toFixed(2)).join(', ')}]`;
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(render);
  };

  view.subscribe(schedule);
  attachInteractions(['pan', 'zoom', 'reset'], { view, canvas, onChange: schedule });
  new ResizeObserver(() => view.remeasure()).observe(container);
  schedule();
}

void main();
