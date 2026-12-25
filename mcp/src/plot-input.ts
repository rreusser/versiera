/** A tool's `plot` argument: a definition, or where one is on disk. */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type Definition = Record<string, unknown>;

/** The whole path of a plot's file, as a tool was given it. */
export function plotPath(path: string): string {
  if (!path.endsWith('.json')) throw new Error('`path` is the path of a .json file');
  return resolve(path);
}

export async function readPlot(plot: string | Definition): Promise<Definition> {
  if (typeof plot !== 'string') return plot;
  let text = plot;
  let from = 'the plot';
  // Some clients send an object argument as its JSON text.
  if (!plot.trimStart().startsWith('{')) {
    if (!plot.endsWith('.json'))
      throw new Error('`plot` is a definition or the path of a .json file');
    from = resolve(plot);
    try {
      text = await readFile(from, 'utf8');
    } catch {
      throw new Error(`cannot read ${from}`);
    }
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(`${from} is not JSON: ${(e as Error).message}`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${from} is not a definition: it holds no object`);
  return value as Definition;
}
