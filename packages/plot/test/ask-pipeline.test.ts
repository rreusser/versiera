/** Pipelines asked for together and taken at the frame (ticket 2648). */
import test from 'tape';
import {
  askCompute,
  askRender,
  askThrough,
  Late,
  takeAsked,
} from '../src/render/webgpu/ask-pipeline.js';

/** A device that logs its calls in order; one whose descriptor says `bad` rejects. */
function device(log: string[], asynchronous = true) {
  const make = (d: { label?: string }) => {
    log.push(`make ${d.label}`);
    return { label: d.label, getBindGroupLayout: (i: number) => `${d.label} ${i}` };
  };
  const ask = async (d: { label?: string }) => {
    log.push(`ask ${d.label}`);
    if (d.label === 'bad') throw new Error('no entry point');
  };
  return {
    createRenderPipeline: make,
    createComputePipeline: make,
    ...(asynchronous ? { createRenderPipelineAsync: ask, createComputePipelineAsync: ask } : {}),
    createShaderModule: (d: { code: string }) => (log.push(`module ${d.code}`), { code: d.code }),
    createBuffer: () => (log.push('buffer'), { destroy() {} }),
    createBindGroup: (d: { layout: unknown }) => (log.push(`group ${d.layout}`), {}),
    pushErrorScope: () => log.push('push'),
    popErrorScope: async () => (log.push('pop'), null),
  } as unknown as GPUDevice;
}
const render = (label: string) => ({ label }) as unknown as GPURenderPipelineDescriptor;
const compute = (label: string) => ({ label }) as unknown as GPUComputePipelineDescriptor;

test('2648: every pipeline is asked for before any is made', t => {
  const log: string[] = [];
  const d = device(log);
  const a = askRender(d, render('a'));
  const group = new Late(() =>
    d.createBindGroup({ layout: a.value.getBindGroupLayout(0), entries: [] })
  );
  askCompute(d, compute('b'));
  t.deepEqual(log, ['ask a', 'ask b'], 'nothing made while a set builds');
  takeAsked(d);
  t.deepEqual(log.slice(2), ['make a', 'make b'], 'both at the frame, drawn with or not');
  void group.value;
  void group.value;
  takeAsked(d);
  t.deepEqual(log.slice(4), ['group a 0'], 'a bind group once, when read; nothing made twice');
  t.end();
});

test('2648: a pipeline read before the frame is made then, and not again', t => {
  const log: string[] = [];
  const d = device(log);
  const a = askRender(d, render('a'));
  t.equal(a.ifMade, undefined, 'not made yet');
  t.equal(a.value, a.ifMade, 'made by the read');
  takeAsked(d);
  t.deepEqual(log, ['ask a', 'make a'], 'once');
  t.end();
});

test('2648: a checked pipeline says what is wrong with it, and nothing else does', async t => {
  const log: string[] = [];
  const d = device(log);
  const bad = askRender(d, render('bad'), true);
  const good = askRender(d, render('good'), true);
  takeAsked(d);
  t.equal(await bad.problem, 'no entry point', 'the problem');
  t.equal(await good.problem, null, 'none');
  t.deepEqual(log.slice(2, 5), ['push', 'make bad', 'pop'], 'made in an error scope');
  t.end();
});

test('2648: a library that makes its own pipeline is asked through', t => {
  const log: string[] = [];
  const d = device(log);
  const built = askThrough(d, dev => {
    const module = dev.createShaderModule({ code: 'x' });
    const p = dev.createRenderPipeline({ label: 'lib', vertex: { module } } as never);
    const buffer = dev.createBuffer({ size: 4, usage: 0 });
    dev.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [] });
    return { p, buffer };
  });
  t.deepEqual(log, ['module x', 'ask lib'], 'only its module and the asking');
  takeAsked(d);
  t.equal(built.value.p.label, 'lib', 'then the library, with the pipeline taken');
  t.deepEqual(log.slice(2), ['make lib', 'buffer', 'group lib 0'], 'one module, one pipeline');
  t.end();
});

test('2648: a device with the synchronous calls alone makes a pipeline at once', async t => {
  const log: string[] = [];
  const a = askRender(device(log, false), render('a'));
  t.deepEqual(log, ['make a']);
  t.ok(a.ifMade, 'made');
  t.equal(await a.problem, null);
  t.end();
});
