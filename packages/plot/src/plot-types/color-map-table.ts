/**
 * The table of every color map (ticket 2061, D40 C6), on the GPU: one
 * `rgba32float` texture per device, shared by every field, made from
 * math's `colorMapTable()` the first time a field's module reads it
 * (`StageCode.colorMaps`). A field chooses its map by two uniforms, so
 * changing the map writes a uniform and builds nothing.
 *
 * The texture lives as long as its device: no field destroys it.
 */

import type { StageCode } from '@versiera/core/evaluator';
import { colorMapTable } from '@versiera/core/color';

const tables = new WeakMap<GPUDevice, GPUTexture>();

/** The device's table of the maps, made and filled on first use. */
export function colorMapTexture(device: GPUDevice): GPUTexture {
  let texture = tables.get(device);
  if (texture) return texture;
  const { width, height, data } = colorMapTable();
  texture = device.createTexture({
    label: 'color-map-table',
    size: { width, height },
    format: 'rgba32float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture(
    { texture },
    data.buffer as ArrayBuffer,
    { offset: data.byteOffset, bytesPerRow: width * 16, rowsPerImage: height },
    { width, height }
  );
  tables.set(device, texture);
  return texture;
}

/**
 * The bind group entry for the table, at the index the field's module
 * declares it (`StageCode.colorMaps.index`), or none when the module
 * reads no map. A layer adds it to the lookup tables it hands its
 * renderer (`userTextures`).
 */
export function colorMapEntries(
  device: GPUDevice,
  code: StageCode | undefined
): GPUBindGroupEntry[] {
  if (code?.kind !== 'wgsl' || code.colorMaps === undefined) return [];
  return [{ binding: code.colorMaps.index, resource: colorMapTexture(device).createView() }];
}
