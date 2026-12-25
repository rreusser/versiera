/**
 * One GPU device for a whole test page (tickets 2425, 2470), shared by the
 * plot's test sheets and the docs' image cases and smoke run. Serialized
 * into the page as an init script (`context.addInitScript(initSharedDevice)`),
 * so it imports nothing and refers to nothing outside itself.
 *
 * It sets `window.__gpuCreates`, counters on the GPU objects a move must not
 * build, and, unless `share` is false, makes every plot in the page use one
 * device that hands back the object it already made for an identical shader
 * module, layout or pipeline.
 *
 * Sharing is the harness's speed: on SwiftShader a plot's time goes to
 * compiling its shaders (a plot of `y = x` creates 15 shader modules and 8
 * pipelines, about 190 kB of WGSL, nearly all the same in every plot), and
 * a device of its own per plot compiles them all again. Every WebGPU object
 * handed back is immutable, so a plot cannot tell. Counting happens before
 * the cache, so a move that asks for a pipeline is counted whether or not
 * one was compiled. `destroy()` on the shared device does nothing, so a plot
 * torn down (the docs site does so on every route, ticket 0760) leaves it to
 * the next; a page that checks that a destroyed plot loses its device passes
 * `share: false`. An invalid module made twice is one object: its compilation
 * messages are reported both times, but a pipeline error is reported once,
 * so a pipeline meant to fail belongs in a figure with `expectError` that no
 * other entry repeats.
 */
export function initSharedDevice(share = true): void {
  const counts = { shaderModules: 0, pipelines: 0 };
  // What the device compiled, after the cache: the sheets' `--phases` prints it.
  const compiled = { shaderModules: 0, pipelines: 0 };
  (window as unknown as { __gpuCreates: typeof counts }).__gpuCreates = counts;
  (window as unknown as { __gpuCompiled: typeof compiled }).__gpuCompiled = compiled;
  if (typeof GPUDevice === 'undefined' || typeof GPUAdapter === 'undefined') return;
  const proto = GPUDevice.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
  const pipelineMethods = [
    'createRenderPipeline',
    'createRenderPipelineAsync',
    'createComputePipeline',
    'createComputePipelineAsync',
  ];
  if (!share) {
    const count = (name: string, key: keyof typeof counts) => {
      const original = proto[name];
      if (typeof original !== 'function') return;
      proto[name] = function (this: unknown, ...a: unknown[]) {
        counts[key]++;
        return original.apply(this, a);
      };
    };
    count('createShaderModule', 'shaderModules');
    for (const name of pipelineMethods) count(name, 'pipelines');
    return;
  }
  const requestDevice = GPUAdapter.prototype.requestDevice;
  let device: Promise<GPUDevice> | null = null;
  let shared: GPUDevice | null = null;
  GPUAdapter.prototype.requestDevice = function (this: GPUAdapter, descriptor) {
    return (device ??= requestDevice.call(this, descriptor).then(d => (shared = d)));
  };
  const destroy = GPUDevice.prototype.destroy;
  GPUDevice.prototype.destroy = function (this: GPUDevice) {
    if (this !== shared) destroy.call(this);
  };
  // A descriptor as a key: its GPU objects by an id, labels left out.
  const ids = new WeakMap<object, number>();
  let nextId = 0;
  const key = (descriptor: unknown) =>
    JSON.stringify(descriptor, (k, v: unknown) => {
      if (k === 'label') return undefined;
      if (
        v &&
        typeof v === 'object' &&
        !Array.isArray(v) &&
        Object.getPrototypeOf(v) !== Object.prototype
      ) {
        let id = ids.get(v);
        if (id === undefined) ids.set(v, (id = ++nextId));
        return `#${id}`;
      }
      return v;
    });
  const cache = new Map<string, unknown>();
  const wrap = (name: string, counter: keyof typeof counts | null) => {
    const original = proto[name];
    if (typeof original !== 'function') return;
    proto[name] = function (this: unknown, descriptor: unknown, ...rest: unknown[]) {
      if (counter) counts[counter]++;
      const k = `${name} ${key(descriptor)}`;
      if (!cache.has(k)) {
        if (counter) compiled[counter]++;
        cache.set(k, original.call(this, descriptor, ...rest));
      }
      return cache.get(k);
    };
  };
  wrap('createShaderModule', 'shaderModules');
  wrap('createBindGroupLayout', null);
  wrap('createPipelineLayout', null);
  for (const name of pipelineMethods) wrap(name, 'pipelines');
}
