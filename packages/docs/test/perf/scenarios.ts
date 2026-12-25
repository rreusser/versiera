/**
 * The browser perf harness's scenarios (ticket 2252), read from
 * `test/images/perf-scenarios.json` beside the image cases. Node only.
 *
 * A scenario opens a docs entry by slug (a gallery example, a guide
 * figure or a fixture), installs its own definition when it has one, and
 * drives gestures. `stresses` names what the scenario is for: the stage
 * kinds and renderers that are its main cost. `scenarios.test.ts` checks
 * those names against the planned definition, and fails when a stage kind
 * or a renderer has no scenario.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SCENARIOS_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'images',
  'perf-scenarios.json'
);

export type Gesture =
  /** A mouse drag by (dx, dy) CSS px in `steps` moves, one per frame. */
  | { kind: 'pan'; dx: number; dy: number; steps: number }
  /** `ticks` wheel events of `deltaY` at the canvas's center. */
  | { kind: 'wheel'; deltaY: number; ticks: number }
  /**
   * A slider moved one step per animation frame, through `setValue`. With
   * `im`, the value is complex (an editable point): its real part moves
   * and its imaginary part stays `im`.
   */
  | { kind: 'slider'; name: string; from: number; to: number; steps: number; im?: number }
  /** Watch an animated plot (one that reads `time`) for `ms`, with no input. */
  | { kind: 'time'; ms: number }
  /** The page grows by (dw, dh) CSS px in `steps`, one per frame, then back. */
  | { kind: 'resize'; dw: number; dh: number; steps: number };

export interface Scenario {
  name: string;
  /** The docs entry to open; its plot gets `definition`, when given. */
  slug: string;
  /** One line: what the scenario measures. */
  about: string;
  /** Replaces the entry's definition (a harder view, a denser sweep, a load of its own). */
  definition?: unknown;
  /** The stage kinds and renderers (files of `packages/plot/src/render/webgpu/`, no `.ts`) it is the main cost of. */
  stresses: { stages: string[]; renderers: string[] };
  /** Part of `--quick`: its first gesture runs. */
  quick?: boolean;
  gestures: Gesture[];
}

export interface PlanEntry {
  /** A docs entry whose `plot.set` is timed on an edit. */
  slug: string;
  quick?: boolean;
}

export interface ScenariosFile {
  about?: string;
  scenarios: Scenario[];
  plans: PlanEntry[];
}

const GESTURE_FIELDS: Record<Gesture['kind'], Record<string, 'number' | 'string'>> = {
  pan: { dx: 'number', dy: 'number', steps: 'number' },
  wheel: { deltaY: 'number', ticks: 'number' },
  slider: { name: 'string', from: 'number', to: 'number', steps: 'number' },
  time: { ms: 'number' },
  resize: { dw: 'number', dh: 'number', steps: 'number' },
};

/** The fields a gesture may leave out. */
const OPTIONAL_FIELDS: Partial<Record<Gesture['kind'], Record<string, 'number'>>> = {
  slider: { im: 'number' },
};

/** The file's problems, one message each; empty when it is well formed. */
export function scenarioProblems(file: ScenariosFile): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const [i, s] of (file.scenarios ?? []).entries()) {
    const at = `scenarios[${i}]${typeof s?.name === 'string' ? ` (${s.name})` : ''}`;
    if (typeof s?.name !== 'string' || !/^[a-z0-9-]+$/.test(s.name)) {
      problems.push(`${at}: name is a kebab-case string`);
    } else if (names.has(s.name)) problems.push(`${at}: the name is taken`);
    else names.add(s.name);
    if (typeof s?.slug !== 'string') problems.push(`${at}: slug is a string`);
    if (typeof s?.about !== 'string' || s.about === '')
      problems.push(`${at}: about says what it measures`);
    const st = s?.stresses;
    if (
      !st ||
      !Array.isArray(st.stages) ||
      !Array.isArray(st.renderers) ||
      ![...st.stages, ...st.renderers].every(x => typeof x === 'string')
    ) {
      problems.push(`${at}: stresses is { stages: string[], renderers: string[] }`);
    }
    if (!Array.isArray(s?.gestures) || s.gestures.length === 0) {
      problems.push(`${at}: gestures is a non-empty list`);
      continue;
    }
    for (const [j, g] of s.gestures.entries()) {
      const fields = GESTURE_FIELDS[g?.kind as Gesture['kind']];
      if (!fields) {
        problems.push(
          `${at}.gestures[${j}]: kind is one of ${Object.keys(GESTURE_FIELDS).join(', ')}`
        );
        continue;
      }
      for (const [k, type] of Object.entries(fields)) {
        const v = (g as unknown as Record<string, unknown>)[k];
        if (typeof v !== type || (type === 'number' && !Number.isFinite(v))) {
          problems.push(`${at}.gestures[${j}]: ${g.kind} needs ${k}, a ${type}`);
        }
      }
      const optional = OPTIONAL_FIELDS[g.kind] ?? {};
      for (const [k, type] of Object.entries(optional)) {
        const v = (g as unknown as Record<string, unknown>)[k];
        if (v !== undefined && (typeof v !== type || !Number.isFinite(v)))
          problems.push(`${at}.gestures[${j}]: ${g.kind}'s ${k} is a ${type}`);
      }
      for (const k of Object.keys(g)) {
        if (k !== 'kind' && !(k in fields) && !(k in optional))
          problems.push(`${at}.gestures[${j}]: ${g.kind} has no ${k}`);
      }
    }
  }
  const slugs = new Set<string>();
  for (const [i, p] of (file.plans ?? []).entries()) {
    if (typeof p?.slug !== 'string') problems.push(`plans[${i}]: slug is a string`);
    else if (slugs.has(p.slug)) problems.push(`plans[${i}]: ${p.slug} is listed twice`);
    else slugs.add(p.slug);
  }
  return problems;
}

export function loadScenarios(path = SCENARIOS_FILE): ScenariosFile {
  const file = JSON.parse(readFileSync(path, 'utf8')) as ScenariosFile;
  const problems = scenarioProblems(file);
  if (problems.length > 0) throw new Error(`${path}:\n  ${problems.join('\n  ')}`);
  return file;
}

/** A gesture's name in the output and in a result file's metric keys. */
export function gestureLabel(g: Gesture): string {
  switch (g.kind) {
    case 'pan':
      return `pan ${g.dx},${g.dy} px in ${g.steps} moves`;
    case 'wheel':
      return `wheel ${g.ticks} × ${g.deltaY}`;
    case 'slider':
      return `slider ${g.name} ${g.from} → ${g.to}${g.im === undefined ? '' : ` (im ${g.im})`} in ${g.steps} steps`;
    case 'time':
      return `time ${g.ms} ms`;
    case 'resize':
      return `resize ${g.dw},${g.dh} px in ${g.steps} steps and back`;
  }
}

/** What `--quick` runs: the quick scenarios' first gesture, and the quick plans. */
export function quickSubset(file: ScenariosFile): ScenariosFile {
  return {
    scenarios: file.scenarios
      .filter(s => s.quick)
      .map(s => ({ ...s, gestures: s.gestures.slice(0, 1) })),
    plans: file.plans.filter(p => p.quick),
  };
}
