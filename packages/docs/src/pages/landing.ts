/**
 * The landing page, `/` (tickets 2625, 2740, 2743): a hero that cycles
 * live cover art with a crossfade, then a short hello that says in plain
 * words what this is, and the editor as the call to action. The words are
 * `pages/home.md`; the build draws the page without its plots
 * (`live: false`, `src/prerender.ts`) into `index.html`.
 *
 * **The crossfade.** The hero stacks plots as layers. The next slide is
 * mounted on top, transparent, and draws its first frame there; then its
 * opacity runs to 1 (the browser's compositor blends the two canvases),
 * and the slide underneath is destroyed. At most two plots are alive.
 *
 * **The motion.** Each plot has a control point (`landing-slides.ts`).
 * A driver moves it every frame: along the slide's own path while the
 * pointer is away, toward the pointer while it is over the plot, eased
 * both ways, and not at all while a button is down, so a point can be
 * dragged.
 */
import type { Plot } from '@versiera/plot';
import type { Example } from '../examples/load.js';
import { mountViewer, type Viewer } from '../viewer.js';
import { EDITOR_STATE_KEY } from './editor-state.js';
import { save, storage } from './full-bleed.js';
import {
  HERO_SLIDES,
  ease,
  heroDefinition,
  heroView,
  slideDefinition,
  styleColor,
  type HeroSlide,
  type LiveValue,
  type Motion,
  type Control,
} from './landing-slides.js';
import { editorHref, exampleHref, galleryHref } from './routes.js';
import { parseHome } from './home.js';
import { renderMarkdown } from '../markdown.js';
import homeText from '../../pages/home.md?raw';

const HOME = parseHome(homeText);
/** The site's name, as its header has it (ticket 2661), and its tagline: `pages/home.md`. */
export const NAME = HOME.name;
export const TAGLINE = HOME.tagline;

/** How long a slide stays. The fade to the next one is the layer's CSS transition (style.css). */
const SLIDE_MS = 9000;
/** The longest the hero waits for a slide's first frame before showing it anyway. */
const FIRST_FRAME_MS = 4000;
/** The control point's time constant, in seconds, on the way back to its own path. The pointer it follows at once. */
/** How far the pointer moves, in pixels, after a drag before the plot follows it again. */
const LET_GO_PX = 48;
const RETURN_TAU = 0.7;

type Attrs = Record<string, string>;
function h<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
  text?: string,
  attrs: Attrs = {}
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** A link that opens `text` (a definition) in the editor, replacing what it has stored. */
function editorLink(doc: Document, label: string, text: () => string): HTMLAnchorElement {
  const a = h(doc, 'a', 'landing-open', label, { href: editorHref() });
  a.dataset.leave = 'free';
  const send = () =>
    save(
      storage(doc.defaultView),
      EDITOR_STATE_KEY,
      JSON.stringify({ mode: 'cells', text: text() })
    );
  a.addEventListener('click', send);
  a.addEventListener('auxclick', send);
  return a;
}

function sameValue(a: LiveValue | undefined, b: LiveValue): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A plot of the page, run only while it is on screen. */
interface Runner {
  /** On screen or not: off, its clock is held and nothing writes its values, so it draws no frame. */
  run(on: boolean): void;
}

/**
 * Runs `plot` while told it is on screen: its clock, and its control
 * point by `motion` (none: the plot only plays). `still` holds the
 * clock and the point where the definition has them until the pointer
 * comes (reduced motion).
 */
function runner(plot: Plot, motion: Motion | null, still: boolean, win: Window): Runner {
  let raf: number | null = null;
  let last: number | null = null;
  let t = 0;
  let c: Control | null = null;
  const sent = new Map<string, LiveValue>();
  let held = false;
  // The pointer on the page, and where it was when a drag ended.
  let mouse: [number, number] | null = null;
  let letGo: [number, number] | null = null;
  const moved = (e: PointerEvent) => void (mouse = [e.clientX, e.clientY]);
  const get = (name: string) => plot.getValue(name) as LiveValue | undefined;
  const write = (at: Control) => {
    for (const [name, value] of Object.entries(motion!.values(at, t, get))) {
      if (sameValue(sent.get(name), value)) continue;
      sent.set(name, value);
      try {
        plot.setValue(name, value as Parameters<Plot['setValue']>[1]);
      } catch {
        // A name the definition no longer has: the plot stays as written.
      }
    }
  };
  // Its first frame is already on its path, and is drawn before the clock starts.
  plot.pause();
  if (motion && !still) write((c = motion.wander(0)));
  const frame = (now: number) => {
    if (!motion) return;
    raf = win.requestAnimationFrame(frame);
    const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.1);
    last = now;
    const system = plot.systemValues();
    const pointer = system['@pointer'];
    const over = system['@pointerOver'] === true && Array.isArray(pointer);
    if (system['@pressed'] === true || (over && motion.hold)) {
      // A drag is the reader's.
      held = true;
      letGo = null;
      return;
    }
    if (held) {
      // What they dragged stays where they left it until the pointer
      // moves off; then the motion goes on from it.
      letGo ??= mouse;
      const away = mouse && letGo ? Math.hypot(mouse[0] - letGo[0], mouse[1] - letGo[1]) : Infinity;
      if (over && away < LET_GO_PX) return;
      c = motion.where?.(get) ?? c;
      sent.clear();
      held = false;
    }
    if (!still) t += dt;
    if (!over && still) return;
    // Held still, it starts from the plot as drawn, which need not be on its path.
    if (still) c ??= motion.where?.(get) ?? null;
    const w = motion.wander(t);
    const k = ease(dt, RETURN_TAU);
    const path = c ? w.map((target, i) => c![i] + (target - c![i]) * k) : w;
    // The pointer has it, at once: its first two numbers, where there are more.
    c = over ? [...(pointer as unknown as Control), ...(still && c ? c : path).slice(2)] : path;
    write(c);
  };
  return {
    run(on) {
      if (raf !== null) win.cancelAnimationFrame(raf);
      win.removeEventListener('pointermove', moved);
      if (on && motion) win.addEventListener('pointermove', moved, { passive: true });
      raf = null;
      last = null;
      if (on && !still) plot.play();
      else plot.pause();
      if (on && motion) raf = win.requestAnimationFrame(frame);
    },
  };
}

interface Layer {
  el: HTMLElement;
  viewer: Viewer;
  /** Its runner, once its plot exists. */
  runner: Runner | null;
  index: number;
}

/** The hero: returns its teardown. Not `live`, it is the words and the first slide's colors, with no plot. */
function mountHero(
  root: HTMLElement,
  examples: readonly Example[],
  win: Window,
  live: boolean
): () => void {
  const doc = root.ownerDocument;
  const slides = HERO_SLIDES.flatMap(slide => {
    const example = examples.find(e => e.slug === slide.slug);
    return example ? [{ slide, example }] : [];
  });
  const still = !live || win.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hero = h(doc, 'section', 'hero');
  const stage = h(doc, 'div', 'hero-stage');
  const paper = h(doc, 'div', 'hero-paper', undefined, { 'aria-hidden': 'true' });
  const plate = h(doc, 'div', 'hero-plate');
  const title = h(doc, 'h1', 'hero-name', NAME);
  const tagline = h(doc, 'p', 'hero-tagline', TAGLINE);
  const actions = h(doc, 'p', 'hero-actions');
  const start = h(doc, 'a', 'hero-cta', 'Open the editor', { href: editorHref() });
  start.dataset.leave = 'free';
  actions.append(start, h(doc, 'a', 'hero-link', 'Browse the examples', { href: galleryHref() }));
  plate.append(title, tagline, actions);

  const caption = h(doc, 'div', 'hero-caption');
  const what = h(doc, 'a', 'hero-what');
  let shown = 0;
  const open = editorLink(
    doc,
    'Open in editor ↗',
    () => slides[shown]?.example.definitionText ?? '{}'
  );
  const dots = h(doc, 'div', 'hero-dots', undefined, { role: 'group', 'aria-label': 'Cover' });
  caption.append(what, open, dots);
  hero.append(stage, paper, plate, caption);
  root.append(hero);
  if (!live) {
    // What the build writes: the words, and the first slide's colors.
    const first = slides[0]?.example;
    if (first) {
      hero.style.setProperty('--hero-bg', styleColor(first.definition, 'background', '#f3e2a9'));
      hero.style.setProperty('--hero-ink', styleColor(first.definition, 'label-color', '#33281f'));
      what.textContent = first.meta.title;
      what.href = exampleHref(first.slug);
    }
    return () => {};
  }

  let current: Layer | null = null;
  let coming: Layer | null = null;
  let timer = 0;
  let dead = false;
  let visible = true;

  const view = (slide: HeroSlide) => heroView(slide.focus, stage.clientWidth, stage.clientHeight);

  const dotButtons = slides.map(({ example }, i) => {
    const b = h(doc, 'button', 'hero-dot', undefined, {
      type: 'button',
      'aria-label': example.meta.title,
      title: example.meta.title,
    });
    b.addEventListener('click', () => go(i));
    dots.append(b);
    return b;
  });

  /** The words and the page take the slide's colors. */
  const dress = (i: number) => {
    const { example } = slides[i];
    shown = i;
    hero.style.setProperty('--hero-bg', styleColor(example.definition, 'background', '#f3e2a9'));
    hero.style.setProperty('--hero-ink', styleColor(example.definition, 'label-color', '#33281f'));
    what.textContent = example.meta.title;
    what.href = exampleHref(example.slug);
    dotButtons.forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
  };

  const schedule = () => {
    win.clearTimeout(timer);
    if (still || slides.length < 2 || !visible) return;
    timer = win.setTimeout(() => {
      // A reader with the pointer on the plot is using it: wait.
      if (current?.el.matches(':hover') || doc.hidden) schedule();
      else go((shown + 1) % slides.length);
    }, SLIDE_MS);
  };

  const drop = (layer: Layer | null) => {
    if (!layer) return;
    layer.runner?.run(false);
    layer.viewer.destroy();
    layer.el.remove();
  };

  function go(i: number): void {
    if (dead || !slides[i] || coming?.index === i || (!coming && current?.index === i)) return;
    win.clearTimeout(timer);
    drop(coming);
    const { slide, example } = slides[i];
    const el = h(doc, 'div', 'hero-layer');
    stage.append(el);
    const viewer = mountViewer(el, { onError: e => console.error(e) });
    viewer.set(heroDefinition(slideDefinition(slide, example.definition), view(slide)));
    const layer: Layer = { el, viewer, runner: null, index: i };
    coming = layer;
    void viewer.ready.then(async plot => {
      if (plot) {
        const { wander, values } = slide;
        layer.runner = runner(
          plot,
          wander && values ? { ...slide, wander, values } : null,
          still,
          win
        );
        // Its first frame, drawn while still transparent; a slow shader is not waited on for ever.
        await Promise.race([
          plot.whenIdle(),
          new Promise(resolve => win.setTimeout(resolve, FIRST_FRAME_MS)),
        ]);
      }
      if (dead || coming !== layer) return;
      layer.runner?.run(visible);
      const old = current;
      current = layer;
      coming = null;
      dress(i);
      el.classList.add('shown');
      // The slide underneath goes once the new one covers it.
      const seconds = parseFloat(win.getComputedStyle(el).transitionDuration) || 0;
      win.setTimeout(() => drop(old), old ? seconds * 1000 + 60 : 0);
      schedule();
    });
  }

  // The view follows the hero's size: the picture stays beside (or under) the words.
  let resizeTimer = 0;
  const resized = new ResizeObserver(() => {
    win.clearTimeout(resizeTimer);
    resizeTimer = win.setTimeout(() => {
      for (const layer of [current, coming]) {
        if (!layer) continue;
        const { slide, example } = slides[layer.index];
        // The live values stay: the snapshot is the slide as it is now.
        const live: unknown =
          layer.viewer.plot?.snapshot() ?? slideDefinition(slide, example.definition);
        layer.viewer.set(heroDefinition(live, view(slide)));
      }
    }, 120);
  });
  resized.observe(stage);

  // Out of sight, the hero stops: no clock, no motion, no cycling.
  const seen = new IntersectionObserver(entries => {
    visible = entries.some(e => e.isIntersecting);
    current?.runner?.run(visible);
    schedule();
  });
  seen.observe(hero);

  if (slides.length > 0) {
    dress(0);
    go(0);
  }

  return () => {
    dead = true;
    win.clearTimeout(timer);
    win.clearTimeout(resizeTimer);
    resized.disconnect();
    seen.disconnect();
    drop(current);
    drop(coming);
  };
}

export interface RenderLandingOptions {
  /** False: no plots, for the build's static page (ticket 2743). Default true. */
  live?: boolean;
}

/** Render the landing page into `el`; returns a teardown function. */
export function renderLanding(
  el: HTMLElement,
  examples: readonly Example[],
  { live = true }: RenderLandingOptions = {}
): () => void {
  const doc = el.ownerDocument;
  const win = doc.defaultView!;
  const teardowns: Array<() => void> = [];
  doc.body.classList.add('is-landing');
  teardowns.push(() => doc.body.classList.remove('is-landing'));

  const page = h(doc, 'div', 'landing');
  el.replaceChildren(page);
  teardowns.push(mountHero(page, examples, win, live));

  // --- Hello: what this is, in a few plain words (tickets 2740, 2743: pages/home.md) ---
  const hello = h(doc, 'section', 'landing-hello');
  hello.innerHTML = renderMarkdown(HOME.body);
  const cta = h(doc, 'a', 'hero-cta', 'Open the editor', { href: editorHref() });
  cta.dataset.leave = 'free';
  hello.append(cta);
  page.append(hello);

  return () => {
    for (const t of teardowns.splice(0)) t();
    el.replaceChildren();
  };
}
