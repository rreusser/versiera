/**
 * The docs' image cases (ticket 0525), as data: `images/cases.json`.
 * The docs' share of the pixel suite (D23 A4, tickets 2424, 2429) is the
 * `integration` examples in the dark theme, plus the `light` list and the
 * `states` of those; the rest of the pixel suite is the plot's test
 * sheets. No fixture is drawn: `fixtures` says which test reads each one.
 * The smoke run draws every corpus entry, gallery, guide and fixtures
 * included, and makes the slider moves of `smoke` and `states`, with no
 * picture. Pure: no browser, no files beyond what the caller
 * passes in, so the unit tests check the list (`image-cases.test.ts`)
 * and the runner (`image-test.ts`) draws it.
 */

/** Pixel comparison settings; see `images/cases.json` `defaults`. */
export interface Tolerance {
  /** pixelmatch's per-pixel color threshold, 0–1 (YIQ distance; smaller is stricter). */
  threshold: number;
  /** Pixels allowed to differ beyond `threshold` before the case fails. */
  maxDiffPixels: number;
}

/** A value a state sets: what `plot.setValue` takes (D60 E5). */
export type StateValue = number | boolean | StateValue[];

/** A state: what the runner does to an example after it has drawn, before capturing. */
export interface StateSpec {
  /** The case name's suffix: `<example>.<name>`. */
  name: string;
  /** The example's slug. */
  example: string;
  /**
   * Values to set with `plot.setValue`, by the name the cell defines;
   * `true` or `false` for a checkbox (ticket 2261), and for an editable
   * point, complex number or list (ticket 2377) the arrays `setValue`
   * takes, `[1.3, 2.4]`.
   */
  values?: Record<string, StateValue>;
  /**
   * How many equal steps each value moves in, from its starting value,
   * as a drag would (default 1). Each step waits for the plot to be idle.
   */
  steps?: number;
  /**
   * A JSON merge patch (RFC 7386) on the example's definition, applied
   * with `plot.set`: `view` ranges, `display`, `style`. An object patch
   * on an array edits the entries at its numeric keys, so
   * `{ "cells": { "0": { "display": { "line-color": "red" } } } }` edits the
   * first cell and keeps the rest.
   */
  patch?: Record<string, unknown>;
  /**
   * A selection to make with `plot.select` (ticket 2314), after `values`:
   * the cell's id and the member of its collection (default 0).
   */
  select?: { cell: string; member?: number };
  /**
   * GPU objects the change may create: shader modules plus render and
   * compute pipelines. Default 0 for a state that sets `values` (ticket
   * 0248: a slider rebuilds nothing) or `select` (ticket 2314: selecting
   * rebuilds nothing); no check otherwise.
   */
  maxCreates?: number;
  theme?: Theme;
  /**
   * The page's `devicePixelRatio` (Playwright's `deviceScaleFactor`,
   * ticket 1026), default 1. The canvas, and so the baseline, is this
   * many times the CSS size on each side. A state may set only this: the
   * example as it loads, at another pixel ratio.
   */
  dpr?: number;
  /**
   * The editor face to capture in place of the plot (ticket 2128):
   * `json` opens the example page's JSON face and captures its text box,
   * so the highlighting there is pinned. A state may set only this.
   */
  face?: 'json';
}

export type Theme = 'light' | 'dark';

/** The cases file, `test/images/cases.json`. */
export interface CasesFile {
  about?: string;
  defaults: Tolerance;
  /**
   * Gallery examples (or a guide figure) kept whole in the pixel suite,
   * each with what it is there for: together they draw every stage kind
   * and renderer (`image-cases.test.ts`). Each has at most one light copy
   * or state.
   */
  integration: Record<string, string>;
  /** Integration cases drawn in the light theme too, as `<slug>.light`. */
  light: string[];
  /** States of integration cases: each a picture. */
  states: StateSpec[];
  /**
   * Slider moves (`values`) and selections (`select`) of the gallery and
   * the guide, made by the smoke run only: no picture, no `patch`, `dpr`,
   * `face` or `theme`.
   */
  smoke?: StateSpec[];
  /**
   * Every fixture, with the test that reads it (`npm run test:pick`, a perf
   * scenario, the headless corpus or equivalence tests). No fixture is in
   * the pixel suite: a behavior to pin in pixels is a variant in a test
   * sheet's tile (D23 A4 T2). The smoke run still draws them.
   */
  fixtures: Record<string, string>;
  /** Per-case tolerance overrides, by case name. */
  tolerance?: Record<string, Partial<Tolerance>>;
}

/** One capture. */
export interface ImageCase {
  /** The baseline's file name without `.png`. */
  name: string;
  example: string;
  theme: Theme;
  /** The page's device pixel ratio (`StateSpec.dpr`), 1 unless a state sets it. */
  dpr: number;
  tolerance: Tolerance;
  state?: StateSpec;
  /** A smoke case's moves (`smokeCases`), made one after another; no picture is compared. */
  moves?: StateSpec[];
}

/** A corpus entry as the cases see it: its slug and its home (`corpus-files.ts`). */
export interface CaseEntry {
  slug: string;
  home: 'examples' | 'guide' | 'fixtures';
}

/**
 * Expand the cases file over the corpus into the docs' pixel cases: every
 * integration case, dark, then the light copies and states. Throws on a
 * case that names no entry or an entry that is not an integration case,
 * and on a fixture `fixtures` does not list (or an entry it lists that is
 * not a fixture).
 */
export function expandCases(file: CasesFile, corpus: readonly CaseEntry[]): ImageCase[] {
  const home = new Map(corpus.map(e => [e.slug, e.home]));
  const integration = file.integration ?? {};
  const problems: string[] = [];
  const exists = (slug: string, where: string): boolean => {
    if (home.has(slug)) return true;
    problems.push(`${where}: no example named "${slug}"`);
    return false;
  };
  const check = (slug: string, where: string): boolean => {
    if (!exists(slug, where)) return false;
    if (Object.hasOwn(integration, slug)) return true;
    problems.push(`${where}: "${slug}" is not an integration case`);
    return false;
  };
  const kept = file.fixtures ?? {};
  for (const slug of Object.keys(kept)) {
    if (exists(slug, 'fixtures') && home.get(slug) !== 'fixtures') {
      problems.push(`fixtures: "${slug}" is not a fixture`);
    }
  }
  for (const e of corpus) {
    if (e.home === 'fixtures' && !Object.hasOwn(kept, e.slug)) {
      problems.push(
        `fixtures: "${e.slug}" is not listed: say which test reads it, or pin its behavior in a test sheet's tile and delete it`
      );
    }
  }
  for (const slug of Object.keys(integration)) {
    if (exists(slug, 'integration') && home.get(slug) === 'fixtures') {
      problems.push(`integration: "${slug}" is a fixture, not a gallery example or guide figure`);
    }
  }
  const tolerance = (name: string): Tolerance => ({ ...file.defaults, ...file.tolerance?.[name] });
  const out: ImageCase[] = [];
  for (const slug of Object.keys(integration).sort()) {
    if (!home.has(slug)) continue;
    out.push({ name: slug, example: slug, theme: 'dark', dpr: 1, tolerance: tolerance(slug) });
  }
  for (const slug of file.light) {
    if (!check(slug, 'light')) continue;
    const name = `${slug}.light`;
    out.push({ name, example: slug, theme: 'light', dpr: 1, tolerance: tolerance(name) });
  }
  for (const state of file.states) {
    if (!check(state.example, `state ${state.name}`)) continue;
    if (!/^[a-z0-9-]+$/.test(state.name)) {
      problems.push(`state ${state.name}: a name is lowercase letters, digits and dashes`);
    }
    if (state.dpr !== undefined && !(state.dpr >= 1 && state.dpr <= 4)) {
      problems.push(`state ${state.name}: dpr is a number from 1 to 4`);
    }
    if (state.face !== undefined && state.face !== 'json') {
      problems.push(`state ${state.name}: face is "json"`);
    }
    if (
      !state.values &&
      !state.patch &&
      !state.select &&
      state.dpr === undefined &&
      state.face === undefined
    ) {
      problems.push(`state ${state.name}: sets none of values, patch, select, dpr and face`);
    }
    const name = `${state.example}.${state.name}`;
    out.push({
      name,
      example: state.example,
      theme: state.theme ?? 'dark',
      dpr: state.dpr ?? 1,
      tolerance: tolerance(name),
      state,
    });
  }
  for (const slug of Object.keys(integration)) {
    const more = out.filter(c => c.example === slug && c.name !== slug).map(c => c.name);
    if (more.length > 1) {
      problems.push(
        `integration ${slug}: at most one light copy or state (has ${more.join(', ')})`
      );
    }
  }
  const names = new Set<string>();
  for (const c of out) {
    if (names.has(c.name)) problems.push(`case ${c.name} appears twice`);
    names.add(c.name);
  }
  for (const name of Object.keys(file.tolerance ?? {})) {
    if (!names.has(name)) problems.push(`tolerance: no case named "${name}"`);
  }
  if (problems.length > 0) throw new Error(`images/cases.json:\n  ${problems.join('\n  ')}`);
  return out;
}

/** A state the smoke run can make with no picture: it moves values or selects, and nothing else. */
function isMove(state: StateSpec): boolean {
  return (
    (state.values !== undefined || state.select !== undefined) &&
    state.patch === undefined &&
    state.dpr === undefined &&
    state.face === undefined
  );
}

/**
 * The smoke run (D23 A4 T6, ticket 2424): every corpus entry, dark, with
 * the moves `smoke` and `states` list for it, made in order. Throws on a
 * `smoke` entry that names no entry or does more than move.
 */
export function smokeCases(file: CasesFile, corpus: readonly CaseEntry[]): ImageCase[] {
  const known = new Set(corpus.map(e => e.slug));
  const problems: string[] = [];
  const moves = new Map<string, StateSpec[]>();
  for (const state of file.smoke ?? []) {
    if (!known.has(state.example))
      problems.push(`smoke ${state.name}: no example named "${state.example}"`);
    if (!isMove(state) || state.theme !== undefined) {
      problems.push(`smoke ${state.name}: sets values or select, and nothing else`);
    }
  }
  for (const state of [...(file.smoke ?? []), ...file.states.filter(isMove)]) {
    const list = moves.get(state.example) ?? [];
    if (list.some(m => m.name === state.name)) {
      problems.push(`smoke ${state.example}.${state.name}: appears twice`);
    }
    list.push(state);
    moves.set(state.example, list);
  }
  if (problems.length > 0) throw new Error(`images/cases.json:\n  ${problems.join('\n  ')}`);
  return [...known].sort().map(slug => ({
    name: slug,
    example: slug,
    theme: 'dark' as const,
    dpr: 1,
    tolerance: file.defaults,
    moves: moves.get(slug) ?? [],
  }));
}

/** The creation budget of a state: `maxCreates`, else 0 when it moves sliders. */
export function createBudget(state: StateSpec | undefined): number | undefined {
  if (!state) return undefined;
  return state.maxCreates ?? (state.values || state.select ? 0 : undefined);
}

/** RFC 7386 merge patch, plus numeric keys editing array entries (see `StateSpec.patch`). */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const p = patch as Record<string, unknown>;
  if (Array.isArray(target)) {
    const out = [...target];
    for (const [k, v] of Object.entries(p)) {
      const i = Number(k);
      if (!Number.isInteger(i) || i < 0 || i >= out.length) {
        throw new Error(`patch: no entry ${k} in an array of ${out.length}`);
      }
      out[i] = mergePatch(out[i], v);
    }
    return out;
  }
  const out: Record<string, unknown> =
    target !== null && typeof target === 'object' ? { ...(target as Record<string, unknown>) } : {};
  for (const [k, v] of Object.entries(p)) {
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/**
 * What a change to these files (from the repository root) makes the docs'
 * pixel cases draw (D23 A4 T7, ticket 2429): every integration case when
 * the source they draw changed (`INTEGRATION_SOURCES`: the docs site, the
 * plot, the math and the libraries it draws with, this harness), else
 * the cases of an entry whose own file (`files`, slug to path from the
 * root) or baseline changed. `because` is the file that picked them, or
 * null when nothing did.
 */
export function casesForChanges(
  cases: readonly ImageCase[],
  changed: readonly string[],
  files: ReadonlyMap<string, string>
): { cases: ImageCase[]; because: string | null } {
  const source = changed.find(f => INTEGRATION_SOURCES.some(s => f.startsWith(s)));
  if (source) return { cases: [...cases], because: source };
  const picked = cases.filter(c => {
    const own = files.get(c.example);
    return (
      (own !== undefined && changed.includes(own)) ||
      changed.includes(`${BASELINES_PATH}${c.name}.png`)
    );
  });
  const hit = picked[0];
  return {
    cases: picked,
    because: hit
      ? (changed.find(f => f.endsWith(`${hit.name}.png`)) ?? files.get(hit.example)!)
      : null,
  };
}

/** Where the plot's renderers are, from the repository root: `<dir><renderer>.ts`. */
export const RENDERER_DIR = 'packages/plot/src/render/webgpu/';

/** What `smokeForChanges` needs besides the cases and the changed files. */
export interface SmokeChanges {
  /** Each entry's file, slug to path from the repository root. */
  files: ReadonlyMap<string, string>;
  /**
   * Each renderer file's name (`data-lines`) and the drawable kinds that
   * draw with it, `null` for one every plot draws with (`RENDERERS` in
   * `perf/plan-kinds.ts`).
   */
  renderers: Readonly<Record<string, readonly string[] | null>>;
  /** The drawable kinds an entry's cells plan to, or null when it could not be planned. */
  drawables(slug: string): ReadonlySet<string> | null;
  /**
   * The entries whose moves differ from those of the cases file at the
   * branch point, or null when that file could not be read.
   */
  movedEntries(): ReadonlySet<string> | null;
}

/**
 * The smoke entries a change to these files (from the repository root)
 * can move (ticket 2470): an entry whose own file changed; when
 * `images/cases.json` changed, the entries whose moves changed; when a
 * renderer changed that only some drawables use (`renderers`), the
 * entries that plan to one of them, or that could not be planned; and
 * every entry when any other source an entry draws through changed
 * (`INTEGRATION_SOURCES`), or the moves could not be compared. Other
 * files (docs, tickets, other tests) move none. `because` names the
 * files that picked any.
 */
export function smokeForChanges(
  cases: readonly ImageCase[],
  changed: readonly string[],
  inputs: SmokeChanges
): { cases: ImageCase[]; because: string[] } {
  const slugs = new Set<string>();
  const because: string[] = [];
  const all = (file: string) => ({ cases: [...cases], because: [file] });
  // A guide page holds many figures.
  const inFile = new Map<string, Set<string>>();
  for (const [slug, path] of inputs.files)
    inFile.set(path, (inFile.get(path) ?? new Set()).add(slug));
  const pick = (file: string, hit: (c: ImageCase) => boolean) => {
    const before = slugs.size;
    for (const c of cases) if (hit(c)) slugs.add(c.example);
    if (slugs.size > before) because.push(file);
  };
  for (const file of changed) {
    const own = inFile.get(file);
    if (own !== undefined) {
      pick(file, c => own.has(c.example));
      continue;
    }
    if (file === CASES_PATH) {
      const moved = inputs.movedEntries();
      if (moved === null) return all(file);
      pick(file, c => moved.has(c.example));
      continue;
    }
    const renderer = file.startsWith(RENDERER_DIR)
      ? file.slice(RENDERER_DIR.length).replace(/\.ts$/, '')
      : null;
    const uses = renderer !== null ? inputs.renderers[renderer] : undefined;
    if (uses) {
      pick(file, c => {
        const kinds = inputs.drawables(c.example);
        return kinds === null || uses.some(d => kinds.has(d));
      });
      continue;
    }
    if (INTEGRATION_SOURCES.some(s => file.startsWith(s))) return all(file);
  }
  return { cases: cases.filter(c => slugs.has(c.example)), because };
}

/** The cases file, from the repository root. */
export const CASES_PATH = 'packages/docs/test/images/cases.json';

/** The docs' baselines, from the repository root. */
export const BASELINES_PATH = 'packages/docs/test/images/';

/**
 * Source an integration case draws through, from the repository root: a
 * change to one of these runs every integration case. A path ending in
 * `/` is a directory.
 */
export const INTEGRATION_SOURCES: readonly string[] = [
  'packages/docs/src/',
  'packages/docs/index.html',
  'packages/docs/vite.config.ts',
  'packages/plot/src/',
  'packages/core/src/',
  'packages/mathlib/src/',
  'packages/mathlib-extended/src/',
  'packages/tex/src/',
  'packages/editor/src/',
  'packages/docs/test/image-test.ts',
  'packages/docs/test/image-cases.ts',
  'packages/docs/test/site.ts',
  'packages/plot/test/browser.ts',
  'packages/plot/test/sheets/shared-device.ts',
  'packages/docs/test/images/cases.json',
];
