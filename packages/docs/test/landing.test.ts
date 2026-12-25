/**
 * The landing page's plots (ticket 2625): every hero slide is a gallery
 * example that still plans once it is stripped for the hero, every value
 * its motion writes is one the definition holds live and stays in range,
 * and the sections' own definitions plan.
 */
import test from 'tape';
import { readFileSync } from 'node:fs';
import { composeRegistry, compileProgram } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { loadExample, type Example } from '../src/examples/load.js';
import {
  HERO_SLIDES,
  HERO_STACK_WIDTH,
  ease,
  heroDefinition,
  heroView,
  slideDefinition,
  styleColor,
  type LiveValue,
  type Motion,
  type Control,
} from '../src/pages/landing-slides.js';
import { programInputOf } from './corpus-program.js';
import { parseHome } from '../src/pages/home.js';

/** Same libraries as the docs site's plots. */
const CONTEXT = { registry: composeRegistry([createExtendedLibrary()]) };

/** The error diagnostics of `example`, planned as the plot plans it. */
function checkExample(example: Example): string[] {
  return compileProgram(programInputOf(example), CONTEXT)
    .diagnostics.filter(d => d.severity === 'error')
    .map(d => `${d.cellId}: ${d.message}`);
}

interface Cell {
  cells?: Cell[];
  value?: string;
  text?: string;
  slider?: { min?: number; max?: number };
  editable?: boolean;
}

function gallery(slug: string): Example {
  const file = `examples/${slug}.md`;
  return loadExample(file, readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), {
    prose: false,
  });
}

const asExample = (slug: string, definition: unknown): Example => ({
  slug,
  meta: { title: slug, tags: [] },
  prose: '',
  definition,
  definitionText: JSON.stringify(definition),
});

/** Every cell of a definition, those in its folders included. */
function flatCells(cells: readonly Cell[]): Cell[] {
  return cells.flatMap(c => (c.cells ? flatCells(c.cells) : [c]));
}

/** The live cells of a definition, by the name each defines. */
function liveCells(definition: unknown): Map<string, Cell> {
  const out = new Map<string, Cell>();
  for (const cell of flatCells((definition as { cells: Cell[] }).cells)) {
    const name = /^\s*([A-Za-z_]\w*)\s*:=/.exec(cell.value ?? '')?.[1];
    if (name && (cell.slider || cell.editable)) out.set(name, cell);
  }
  return out;
}

/** Control points a motion must cope with: its own path, and a pointer anywhere. */
function controlPoints(motion: Motion): Array<[Control, number]> {
  const points: Array<[Control, number]> = [];
  for (let t = 0; t <= 120; t += 0.37) points.push([motion.wander(t), t]);
  // A plot whose points are dragged is not led by the pointer.
  if (motion.hold) return points;
  for (const x of [-50, -1, 0, 0.001, 3, 50])
    for (const y of [-50, -1, 0, 0.001, 3, 50])
      points.push([[x, y, ...motion.wander(1).slice(2)], 1]);
  return points;
}

function motionProblems(motion: Motion, definition: unknown): string[] {
  const live = liveCells(definition);
  const problems = new Set<string>();
  for (const [c, t] of controlPoints(motion)) {
    for (const [name, value] of Object.entries(motion.values(c, t)) as Array<[string, LiveValue]>) {
      const cell = live.get(name);
      if (!cell) {
        problems.add(`${name} is not a slider or an editable cell`);
        continue;
      }
      if (!JSON.stringify(value).match(/^[-\d.,[\]e]+$/)) problems.add(`${name} is not finite`);
      if (typeof value === 'number' && cell.slider) {
        const { min = 0, max = 1 } = cell.slider;
        if (value < min || value > max) problems.add(`${name} = ${value} leaves [${min}, ${max}]`);
      }
    }
  }
  return [...problems];
}

for (const slide of HERO_SLIDES) {
  test(`landing: the hero slide ${slide.slug}`, t => {
    const example = gallery(slide.slug);
    const definition = heroDefinition(
      slideDefinition(slide, example.definition),
      heroView(slide.focus, 1440, 800)
    );
    t.doesNotThrow(() => parsePlotSpec(definition), 'its hero definition is valid');
    t.deepEqual(checkExample(asExample(slide.slug, definition)), [], 'and plans without an error');
    const cells = flatCells(definition.cells as Cell[]);
    t.notOk(
      cells.some(c => 'text' in c),
      'no note is left'
    );
    t.notOk(
      cells.some(c => /^tex\(.*\bview\(/.test(c.value ?? '')),
      'nor a title pinned to the view'
    );
    t.deepEqual(definition.interactions, [], 'the page scrolls under the pointer');
    const { wander, values } = slide;
    t.ok(wander && values, 'it moves');
    t.deepEqual(
      motionProblems({ ...slide, wander: wander!, values: values! }, definition),
      [],
      'its motion writes live values, in range'
    );
    t.ok(/^#/.test(styleColor(example.definition, 'background', '')), 'it names its background');
    t.end();
  });
}

test('landing: the slides are distinct gallery covers', t => {
  const slugs = HERO_SLIDES.map(s => s.slug);
  t.deepEqual(slugs, [
    'witch-of-agnesi',
    'poincare-disk',
    'hyperbolic-tiling',
    'voronoi-sites',
    'steiner-chain',
    'cubic-roots-triangle',
    'nine-point-circle',
    'elliptic-curve-addition',
  ]);
  t.end();
});

test('landing: the elliptic curve slide is its own cells, by parity, and the example is whole', t => {
  const slide = HERO_SLIDES.find(s => s.slug === 'elliptic-curve-addition')!;
  const example = gallery(slide.slug).definition as { cells: unknown[]; style: unknown };
  const own = slideDefinition(slide, example) as { cells: Cell[]; style: unknown };
  t.equal(own.cells, slide.cells, 'its own cells');
  t.equal(own.style, example.style, "in the example's style");
  const whole = JSON.stringify(example);
  t.ok(whole.includes('@time') && !whole.includes('chord(x, y) = 0'), 'not the other way');
  t.notOk(JSON.stringify(own.cells).includes('@time'), 'with no sequence to play');
  const Q = [-1.6, 0.35];
  const at = (x: number, y: number) => slide.values!([x, y, ...Q], 0);
  t.deepEqual(at(0.5, 1), { P: [0.5, 1], Q }, 'P is where the pointer is, and Q on its path');
  for (const x of [-1.7, -1.6, -1.5]) {
    const [xP] = at(x, 2).P as readonly number[];
    t.ok(Math.abs(xP - Q[0]) > 0.3, `over Q, at x = ${x}, P keeps to one side of it`);
  }
  // The points stay apart, so the curve through them is never steep to nothing.
  for (let time = 0; time < 600; time += 0.5) {
    const [xP, , xQ] = slide.wander!(time);
    if (xP - xQ < 1.5) t.fail(`at ${time} the points are ${xP - xQ} apart in x`);
  }
  t.end();
});

test("landing: a slide's `points` restyle its example's points, and nothing else (ticket 2761)", t => {
  const slide = HERO_SLIDES.find(s => s.slug === 'cubic-roots-triangle')!;
  const example = gallery(slide.slug).definition as {
    cells: Cell[];
    style: { background: string };
  };
  type Styled = Cell & { display?: Record<string, unknown> };
  const own = (slideDefinition(slide, example) as { cells: Styled[] }).cells;
  const changed = own.filter((c, i) => c !== example.cells[i]);
  t.equal(changed.length, 5, 'the five cells of points');
  t.ok(
    changed.every(c => c.display?.['point-color'] === example.style.background),
    'their centers are the background'
  );
  t.end();
});

test('landing: only the middle Voronoi site moves, and clear of the others', t => {
  const { values, where } = HERO_SLIDES.find(s => s.slug === 'voronoi-sites')!;
  const dragged = [
    [-3, 2],
    [2, 3],
    [3, 1],
    [-2, -2],
    [1, 0],
    [4, -2],
  ] as const;
  const get = (name: string) => (name === 'S' ? dragged : undefined);
  const others = (s: unknown) => (s as number[][]).filter((_, i) => i !== 4);
  const free = values!([0, 0.5], 0, get).S as readonly (readonly number[])[];
  t.deepEqual(free[4], [0, 0.5], 'it is at the control point');
  t.deepEqual(others(free), others(dragged), 'a dragged site stays where it was left');
  t.deepEqual(where!(get), [1, 0], 'and the motion goes on from its own site');
  for (const c of [
    [3, 1],
    [3.1, 1],
  ]) {
    const s = values!(c, 0, get).S as readonly (readonly number[])[];
    t.ok(Math.hypot(s[4][0] - 3, s[4][1] - 1) > 0.44, `over another site (${c}), it keeps clear`);
  }
  const written = gallery('voronoi-sites').definitionText.match(/S := \[(.*?)\]/)![1];
  const initial = written.split(',').map(site => {
    const [, re, sign, im] = site.match(/(-?[\d.]+) ([+-]) ([\d.]+)i/)!;
    return [Number(re), Number(sign + im)];
  });
  t.deepEqual(
    others(values!([0, 0.5], 0).S),
    others(initial),
    'and without a plot to read, they are the sites the example writes'
  );
  t.end();
});

test('landing: a slide goes on from where a drag left its values', t => {
  for (const slide of HERO_SLIDES) {
    if (!slide.wander || !slide.values) continue;
    t.ok(slide.where, `${slide.slug} reads its control point back`);
    for (const time of [0, 3.1, 17]) {
      const c = slide.wander(time);
      const values = slide.values(c, time);
      const back = slide.where?.(name => values[name]);
      const again = back ? slide.values(back, time) : {};
      for (const [name, value] of Object.entries(values)) {
        const a = [value].flat(2) as number[];
        const b = [again[name]].flat(2);
        t.ok(
          a.every((v, i) => Math.abs(v - (b[i] as number)) < 1e-9),
          `${slide.slug}: ${name} at t = ${time}`
        );
      }
    }
  }
  t.end();
});

test('landing: the hero view puts the focus beside the words, or under them', t => {
  const focus = { x: 1, y: 2, r: 3 };
  for (const [width, height, cx, cy] of [
    [1440, 800, 0.69, 0.5],
    [HERO_STACK_WIDTH - 1, 700, 0.5, 0.66],
  ]) {
    const view = heroView(focus, width, height);
    const [x0, x1] = view['x-range'];
    const [y0, y1] = view['y-range'];
    t.ok(Math.abs((focus.x - x0) / (x1 - x0) - cx) < 1e-9, `${width}: across`);
    t.ok(Math.abs((y1 - focus.y) / (y1 - y0) - cy) < 1e-9, `${width}: down`);
    t.ok(Math.abs((x1 - x0) / width - (y1 - y0) / height) < 1e-9, `${width}: square units`);
    const span = (2 * focus.r * width) / (x1 - x0);
    t.ok(span <= width && span <= height, `${width}: the picture fits`);
  }
  t.end();
});

test("landing: the pointer moves the x of the witch's N", t => {
  const witch = HERO_SLIDES[0];
  for (const x of [-6, -1, 0, 2.5, 6]) {
    const { theta } = witch.values!([x, -3], 0) as { theta: number };
    // N = (2a cot(theta / 2), 2a), with a = 2.
    t.ok(
      Math.abs(4 / Math.tan(theta / 2) - x) < 1e-9,
      `N is at x = ${x}, wherever the pointer's y`
    );
  }
  t.end();
});

test('landing: easing', t => {
  t.equal(ease(0, 0.1), 0);
  t.ok(ease(10, 0.1) > 0.999);
  t.ok(Math.abs(ease(0.1, 0.1) - (1 - 1 / Math.E)) < 1e-12);
  t.end();
});

test('landing: pages/home.md gives the name, the tagline and the text under the hero (ticket 2743)', t => {
  const home = parseHome(readFileSync(new URL('../pages/home.md', import.meta.url), 'utf8'));
  t.equal(home.name, 'Versiera', 'the header names the site the same');
  t.ok(home.tagline.length > 20 && !home.tagline.includes('\n'), 'a one-line tagline');
  t.ok(home.body.startsWith('## '), 'the text under the hero starts at its heading');
  t.throws(
    () => parseHome('Versiera\n\nno heading'),
    /expected "# name"/,
    'a file out of shape says so'
  );
  t.end();
});
