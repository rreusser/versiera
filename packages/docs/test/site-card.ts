/**
 * `npm run site-card`: the image a link to the site shows (ticket 2871),
 * `pages/preview.jpg`. The front page's hero, laid out for a card: the
 * witch of Agnesi to the edges and the plate with the name and a line,
 * larger, without its links. Run it after changing the words here or the
 * look of the hero.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { loadExample } from '../src/examples/load.js';
import { PREVIEW } from '../src/examples/thumbnails.js';
import {
  HERO_SLIDES,
  heroDefinition,
  heroView,
  slideDefinition,
} from '../src/pages/landing-slides.js';
import { UNPINNED_LAUNCH, buildSite, collectErrors, defineName, serve } from './site.js';

const NAME = 'Versiera';
const LINE = 'A WebGPU accelerated graphing calculator for the web';
const SLUG = 'witch-of-agnesi';

const { width, height } = PREVIEW;
/** A plot keeps this margin for its frame: it is drawn that much larger and cropped. */
const BLEED = 12;
const docs = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(docs, 'test-output', 'site');
const file = join(docs, 'examples', `${SLUG}.md`);
const { definition } = loadExample(file, readFileSync(file, 'utf8'), { prose: false });
const slide = HERO_SLIDES.find(d => d.slug === SLUG)!;
const cover = heroDefinition(
  slideDefinition(slide, definition),
  heroView(slide.focus, width + 2 * BLEED, height + 2 * BLEED)
);

await buildSite(site);
const { server, base } = await serve(site);
const browser = await chromium.launch(UNPINNED_LAUNCH);
try {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  await defineName(context);
  const page = await context.newPage();
  const errors: string[] = [];
  collectErrors(page, errors);
  await page.goto(`${base}examples/${SLUG}`);
  await page.waitForFunction(() => 'versieraExample' in window);
  const picture = await page.evaluate(
    async ({ cover, w, h }) => {
      interface P {
        set(definition: unknown): unknown;
        whenIdle(): Promise<void>;
      }
      const plot = await (window as unknown as { versieraExample: { plot: Promise<P> } })
        .versieraExample.plot;
      const canvas = document.querySelector<HTMLCanvasElement>('.viewer canvas')!;
      const box = canvas.parentElement!;
      box.style.cssText += `;position:fixed;inset:0 auto auto 0;width:${w}px;height:${h}px;max-width:none;max-height:none;aspect-ratio:auto`;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      plot.set(cover);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      await plot.whenIdle();
      return canvas.toDataURL('image/png');
    },
    { cover, w: width + 2 * BLEED, h: height + 2 * BLEED }
  );
  // On the front page, for its fonts and its hero's styles.
  await page.goto(base);
  await page.evaluate(
    async ({ picture, NAME, LINE, BLEED }) => {
      const hero = document.createElement('section');
      hero.className = 'hero';
      hero.style.cssText = 'position:fixed;inset:0;height:auto;z-index:9999';
      const img = new Image();
      img.src = picture;
      img.style.cssText = `position:absolute;left:-${BLEED}px;top:-${BLEED}px;width:calc(100% + ${2 * BLEED}px);max-width:none`;
      const paper = document.createElement('div');
      paper.className = 'hero-paper';
      const plate = document.createElement('div');
      plate.className = 'hero-plate';
      plate.style.cssText = 'left:56px;width:470px;box-sizing:border-box;padding:40px 40px 42px';
      const name = document.createElement('h1');
      name.className = 'hero-name';
      name.style.fontSize = '124px';
      name.textContent = NAME;
      const line = document.createElement('p');
      line.className = 'hero-tagline';
      line.style.cssText = 'margin:24px 0 0;font-size:41px;line-height:1.25';
      line.textContent = LINE;
      plate.append(name, line);
      hero.append(img, paper, plate);
      document.querySelector('.hero')!.parentElement!.append(hero);
      await img.decode();
      await document.fonts.load("124px 'CM Sans'");
    },
    { picture, NAME, LINE, BLEED }
  );
  const out = join(docs, 'pages', 'preview.jpg');
  writeFileSync(out, await page.screenshot({ type: 'jpeg', quality: 88, scale: 'css' }));
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('wrote pages/preview.jpg');
} finally {
  await browser.close();
  server.close();
}
