/**
 * Ticket 2061 (D40 C6): a field reads its color map from one table of
 * every map, one texture per device shared by every field, bound at the
 * index the field's module declares it (`StageCode.colorMaps.index`).
 * Changing the map is a uniform write: no shader module, no pipeline.
 *
 * GPU-free, on the stub device of gpu-stub.ts.
 */

import './renderers.js';
import test from 'tape';
import type { CellStage } from '../src/declarative/layer.js';
import type { Cell } from '../src/declarative/spec.js';
import { drawAll, newLog, settle, stubPlot, type GpuLog } from './gpu-stub.js';

(globalThis as Record<string, unknown>).GPUTextureUsage ??= new Proxy({}, { get: () => 0 });

interface Recorded {
  /** `createTexture` labels, in order. */
  textures: string[];
  /** Each bind group's entries' bindings, and whether that entry is the map table's view. */
  groups: { binding: number; table: boolean }[][];
}

/** A stub plot whose device also records textures and bind groups. */
function setUp(cells: unknown[]) {
  const log: GpuLog = newLog();
  const plot = stubPlot(log);
  const services = (plot as unknown as { services: { device: GPUDevice } }).services;
  const inner = services.device as unknown as Record<string, unknown>;
  const recorded: Recorded = { textures: [], groups: [] };
  const views = new Set<unknown>();
  services.device = new Proxy(inner, {
    get: (t, key) => {
      if (key === 'createTexture') {
        return (desc: { label?: string }) => {
          recorded.textures.push(desc.label ?? '');
          const texture = (t.createTexture as (d: unknown) => unknown)(desc);
          if (desc.label !== 'color-map-table') return texture;
          return {
            createView: () => {
              const view = {};
              views.add(view);
              return view;
            },
          };
        };
      }
      if (key === 'createBindGroup') {
        return (desc: { entries: { binding: number; resource: unknown }[] }) => {
          recorded.groups.push(
            desc.entries.map(e => ({ binding: e.binding, table: views.has(e.resource) }))
          );
          return (t.createBindGroup as (d: unknown) => unknown)(desc);
        };
      }
      return t[key as string];
    },
  }) as unknown as GPUDevice;
  plot.set({ cells: cells as Cell[] });
  return { plot, log, recorded };
}

const stageOf = (plot: unknown, id: string): CellStage =>
  (plot as { cellStages: Map<string, CellStage> }).cellStages.get(id)!;
const colorMapsOf = (plot: unknown, id: string) => {
  const code = stageOf(plot, id).code;
  return code?.kind === 'wgsl' ? code.colorMaps : undefined;
};

test('2061: two fields on one plot share one table of the maps, bound where the module says', async t => {
  const { plot, log, recorded } = setUp([
    {
      id: 'c',
      value: '(z^2 - 1) / (z^2 + 1)',
      display: { 'complex-field-color': "colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')" },
    },
    {
      id: 's',
      value: 'sin(x) * cos(y)',
      display: { 'scalar-field-color': "colormap((@value + 1) / 2, 'magma')" },
    },
  ]);
  const problems = plot.diagnostics().filter(d => d.severity !== 'info');
  t.deepEqual(problems, [], 'no problem');
  t.equal(
    recorded.textures.filter(l => l === 'color-map-table').length,
    1,
    'one createTexture for the table'
  );
  // Bound at the first draw, once the modules are accepted (ticket 2820).
  await settle();
  drawAll(plot, log);
  for (const id of ['c', 's']) {
    const maps = colorMapsOf(plot, id);
    t.ok(maps, `${id}: its module reads the table`);
    const bound = recorded.groups.flatMap(g => g.filter(e => e.table).map(e => e.binding));
    t.ok(
      maps !== undefined && bound.includes(maps.index),
      `${id}: the table is bound at StageCode.colorMaps.index (${maps?.index})`
    );
  }
  t.ok(
    recorded.groups.every(g => g.filter(e => e.table).every(e => e.binding !== 0)),
    'never at the user struct’s binding'
  );
  t.end();
});

test('2061: a field whose color calls no map binds no table', t => {
  const { plot, recorded } = setUp([
    {
      id: 's',
      value: 'sin(x) * cos(y)',
      display: { 'scalar-field-color': 'rgb((@value + 1) / 2, 0.5, 0)' },
    },
  ]);
  t.equal(colorMapsOf(plot, 's'), undefined, 'no StageCode.colorMaps');
  t.ok(
    recorded.groups.every(g => g.every(e => !e.table)),
    'no bind group holds the table'
  );
  t.end();
});

test('2061: changing the map builds no shader module and no pipeline', t => {
  const cell = (color: string) => ({
    id: 'c',
    value: '(z^2 - 1) / (z^2 + 1)',
    display: { 'complex-field-color': color },
  });
  const { plot, log } = setUp([cell("colormap(arg(@value) / (2 * pi) + 0.5, 'viridis')")]);
  const shaders = log.shaders.length;
  const pipelines = log.pipelines;
  plot.set({ cells: [cell("colormap(arg(@value) / (2 * pi) + 0.5, 'magma')")] as Cell[] });
  t.equal(log.shaders.length - shaders, 0, 'no shader module');
  t.equal(log.pipelines - pipelines, 0, 'no pipeline');
  t.end();
});
