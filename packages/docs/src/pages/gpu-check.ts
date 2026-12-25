/**
 * `gpu-check.html` on the dev server (tickets 0290, 2740; it left the
 * site with the docs that were cut): run every `wgsl` emit on this device's
 * GPU and compare with the `js-runtime` implementation. The cases, the
 * shaders and the comparison are in `../gpu-check.ts`; this page only
 * drives WebGPU and shows the table. Results for the devices checked so
 * far are in `docs/gpu-accuracy.md`.
 *
 * `window.__gpuCheck` holds the last run (adapter, results, compile
 * messages) for reading from a script.
 */
import { buildCases, compare, resultRow, type CheckCase, type CheckResult } from '../gpu-check.js';
import { allDocsLibraries } from '../libraries.js';

export interface GpuCheckRun {
  adapter: Record<string, string>;
  userAgent: string;
  results: CheckResult[];
  /** Shader compilation messages, by case id. */
  messages: Record<string, string[]>;
  /** Markdown table rows, as `docs/gpu-accuracy.md` records them. */
  markdown: string;
}

declare global {
  interface Window {
    __gpuCheck?: GpuCheckRun;
  }
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

/** Run one case: upload its inputs, dispatch, read the results back. */
async function runCase(
  device: GPUDevice,
  c: CheckCase
): Promise<{ outputs: Float32Array; messages: string[] }> {
  const module = device.createShaderModule({ code: c.shader });
  const info = await module.getCompilationInfo();
  const messages = info.messages.map(m => `${m.type} ${m.lineNum}:${m.linePos} ${m.message}`);
  if (info.messages.some(m => m.type === 'error')) {
    return { outputs: new Float32Array(0), messages };
  }
  const outFloats = c.count * (c.returnType === 'complex' ? 2 : 1);
  const ins = device.createBuffer({
    size: c.inputs.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(ins, 0, c.inputs);
  const outs = device.createBuffer({
    size: outFloats * 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const read = device.createBuffer({
    size: outFloats * 4,
    usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
  });
  const pipeline = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'main' },
  });
  const bind = device.createBindGroup({
    layout: pipeline.getBindGroupLayout(0),
    entries: [
      { binding: 0, resource: { buffer: ins } },
      { binding: 1, resource: { buffer: outs } },
    ],
  });
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipeline);
  pass.setBindGroup(0, bind);
  pass.dispatchWorkgroups(Math.ceil(c.count / 64));
  pass.end();
  enc.copyBufferToBuffer(outs, 0, read, 0, outFloats * 4);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const outputs = new Float32Array(read.getMappedRange().slice(0));
  read.unmap();
  ins.destroy();
  outs.destroy();
  read.destroy();
  return { outputs, messages };
}

/** Run every case on this device. */
export async function runGpuCheck(
  onProgress?: (done: number, total: number) => void
): Promise<GpuCheckRun> {
  if (!navigator.gpu) throw new Error('WebGPU is not available in this browser');
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) throw new Error('no WebGPU adapter');
  const device = await adapter.requestDevice();
  const cases = buildCases(allDocsLibraries());
  const results: CheckResult[] = [];
  const messages: Record<string, string[]> = {};
  for (const [k, c] of cases.entries()) {
    const run = await runCase(device, c);
    if (run.messages.length) messages[c.id] = run.messages;
    results.push(
      run.outputs.length
        ? compare(c, run.outputs)
        : {
            id: c.id,
            library: c.library,
            compared: 0,
            max: Infinity,
            over: 1,
            lostFrom: null,
            at: [],
            measure: c.measure,
          }
    );
    onProgress?.(k + 1, cases.length);
  }
  device.destroy();
  const info = adapter.info;
  return {
    adapter: {
      vendor: info.vendor,
      architecture: info.architecture,
      device: info.device,
      description: info.description,
    },
    userAgent: navigator.userAgent,
    results,
    messages,
    markdown: results.map(resultRow).join('\n'),
  };
}

export function renderGpuCheck(el: HTMLElement): () => void {
  let live = true;
  el.replaceChildren();
  el.append(h('h1', 'GPU accuracy check'));
  el.append(
    h(
      'p',
      'Every function with a WGSL implementation, run in a compute shader on this device and ' +
        'compared with its JavaScript implementation at the same f32 inputs. "Model" is the ' +
        'tolerance the shader tests hold the WGSL to, with correctly rounded built-ins; a device ' +
        'is only bound by WGSL’s accuracy rules, and may compile with fast math. Rows more than ' +
        '10× their model are marked.'
    )
  );
  const status = h('p', 'Running…');
  el.append(status);
  const table = h('table', undefined, 'gpu-check');
  const head = h('tr');
  for (const label of [
    'Signature',
    'Library',
    'Points',
    'Max error',
    'Over 1e-4',
    'Model',
    '× model',
    'Measure',
    'At',
  ]) {
    head.append(h('th', label));
  }
  table.append(head);
  el.append(table);
  const pre = h('pre');
  el.append(pre);

  runGpuCheck((done, total) => {
    if (live) status.textContent = `Running… ${done} of ${total}`;
  })
    .then(run => {
      window.__gpuCheck = run;
      if (!live) return;
      status.textContent = `${run.adapter.vendor} ${run.adapter.architecture} ${run.adapter.description} · ${run.userAgent}`;
      const fmt = (v: number | undefined): string =>
        v === undefined ? '—' : v === Infinity ? '∞' : v === 0 ? '0' : v.toExponential(2);
      for (const r of run.results) {
        const tr = h('tr', undefined, r.ratio !== undefined && r.ratio > 10 ? 'flag' : undefined);
        const at = r.at
          .map(v => (typeof v === 'number' ? String(v) : `${v.re}+${v.im}i`))
          .join(', ');
        for (const cell of [
          r.id,
          r.library,
          String(r.compared),
          r.compared === 0 ? '—' : fmt(r.max),
          r.compared === 0
            ? '—'
            : `${(100 * r.over).toFixed(r.over > 0 && r.over < 0.001 ? 3 : 1)}%`,
          fmt(r.model),
          r.ratio === undefined ? '—' : r.ratio.toFixed(1),
          r.measure,
          at,
        ]) {
          tr.append(h('td', cell));
        }
        table.append(tr);
      }
      const msgs = Object.entries(run.messages).map(([id, m]) => `${id}: ${m.join('; ')}`);
      pre.textContent = [
        msgs.length ? `Compilation messages:\n${msgs.join('\n')}\n` : 'No compilation messages.\n',
        run.markdown,
      ].join('\n');
    })
    .catch((e: unknown) => {
      if (live) status.textContent = `Could not run: ${e instanceof Error ? e.message : String(e)}`;
    });
  return () => {
    live = false;
  };
}
