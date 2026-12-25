import test from 'tape';
import { createTexTypesetter, isTexError, type Outline, type TypesetResult } from '../src/main.js';
import { chains } from './contours.js';

const tex = createTexTypesetter();

function outline(t: test.Test, r: TypesetResult): Outline {
  if (isTexError(r)) throw new Error(`expected an outline, got the error ${r.error}`);
  t.ok(r.width > 0 && r.ascent > 0 && r.descent >= 0, 'has positive metrics');
  for (const p of r.parts) {
    const c = chains(p.segments);
    t.ok(c.length > 0 && c.every(k => k.closed), 'every contour of the part is closed');
    const [x0, y0, x1, y1] = p.bbox;
    t.ok(x0 <= x1 && y0 <= y1, 'bbox is ordered');
    t.ok(x0 >= -0.05 && x1 <= r.width + 0.05, 'part lies within the advance width');
    t.ok(y0 >= -r.descent - 0.05 && y1 <= r.ascent + 0.05, 'part lies within ascent/descent');
  }
  return r;
}

/** A rule: one closed four-segment rectangle. */
const isRule = (p: Outline['parts'][number]) => p.segments.length === 16;

test('typeset \\frac{1}{2}: two glyphs and the fraction bar', async t => {
  const o = outline(t, await tex.typeset('\\frac{1}{2}'));
  t.equal(o.parts.length, 3);
  t.equal(o.parts.filter(isRule).length, 1, 'one rule');
  const bar = o.parts.find(isRule)!;
  // The bar sits on the math axis, above the baseline, between the numerals.
  t.ok(bar.bbox[1] > 0 && bar.bbox[3] < 0.4, 'the bar is on the axis');
});

test('typeset \\sqrt{x}: the x, and the surd with its overbar as one path', async t => {
  // KaTeX draws a surd and its vinculum as one SVG path (MathJax: a glyph and a rule).
  const o = outline(t, await tex.typeset('\\sqrt{x}'));
  t.equal(o.parts.length, 2);
  const surd = o.parts.reduce((a, p) => (p.bbox[2] - p.bbox[0] > a.bbox[2] - a.bbox[0] ? p : a));
  t.ok(surd.bbox[2] - surd.bbox[0] > 1, 'the surd path spans the x');
});

test('typeset \\int_0^1: the integral sign and two limits', async t => {
  const o = outline(t, await tex.typeset('\\int_0^1'));
  t.equal(o.parts.length, 3);
  t.equal(o.parts.filter(isRule).length, 0, 'no rule');
  const tallest = Math.max(...o.parts.map(p => p.bbox[3] - p.bbox[1]));
  t.ok(tallest > 1.5, 'the display-style integral sign is over 1.5 em tall');
});

test('a bad formula is an error value carrying KaTeX’s message', async t => {
  const r = await tex.typeset('\\frac{1}');
  t.ok(isTexError(r));
  t.ok(
    (r as { error: string }).error.startsWith('KaTeX parse error: Unexpected end of input'),
    (r as { error: string }).error
  );
  const u = await tex.svg('\\undefinedmacro');
  t.ok(isTexError(u) && u.error.includes('Undefined control sequence: \\undefinedmacro'));
  // The typesetter still works afterwards.
  t.ok(!isTexError(await tex.typeset('x')));
});

test('a command with no glyph in KaTeX’s fonts is an error naming it', async t => {
  for (const name of ['\\imageof', '\\origof']) {
    t.deepEqual(
      await tex.typeset(`a ${name} b`),
      {
        error: `\`${name}\` is not supported by the canvas typesetter (KaTeX's fonts have no glyph for it)`,
      },
      name
    );
  }
});

/** Parts that are rectangles (rules and borders), and the rest. */
const rules = (o: Outline) => o.parts.filter(isRule);

test('\\boxed and \\fbox: the content inside a frame of four rectangles', async t => {
  const x = outline(t, await tex.typeset('x'));
  const o = outline(t, await tex.typeset('\\boxed{x}'));
  t.equal(rules(o).length, 4, 'four sides');
  t.equal(o.parts.length, x.parts.length + 4);
  // boxpad: 0.3 em each side, inside the 0.04 em border.
  t.ok(Math.abs(o.width - (x.width + 0.6)) < 1e-3, `width ${o.width}`);
  const [left, right] = [0, 1].map(k => rules(o)[k + 2]);
  t.ok(
    Math.abs(left.bbox[0]) < 1e-6 && Math.abs(right.bbox[2] - o.width) < 1e-6,
    'sides at the edges'
  );
  t.ok(Math.abs(left.bbox[2] - left.bbox[0] - 0.04) < 1e-6, 'a 0.04 em border');
  const f = outline(t, await tex.typeset('\\fcolorbox{red}{blue}{x}'));
  t.equal(rules(f).length, 4, '\\fcolorbox: the frame, without its background');
  const c = outline(t, await tex.typeset('\\colorbox{red}{x}'));
  t.deepEqual(rules(c), [], '\\colorbox: no background');
  t.equal(c.parts.length, 1, 'only the x');
});

test('0731: the colors an outline does not draw are its warnings', async t => {
  const warnings = async (src: string) => {
    const o = await tex.typeset(src);
    if (isTexError(o)) throw new Error(o.error);
    return o.warnings ?? [];
  };
  t.deepEqual(await warnings('x + \\fbox{y} + \\boxed{z}'), [], 'no color, no warnings');
  t.notOk('warnings' in (await tex.typeset('x^2')), 'no warnings key when there are none');
  const c = await warnings('\\color{red}{x} + y');
  t.deepEqual(
    c.map(w => w.command),
    ['\\color'],
    '\\color'
  );
  t.match(c[0].message, /`\\color\{red\}` is drawn in the label's color/, c[0].message);
  const tc = await warnings('\\textcolor{#f00}{\\text{hi}} + \\textcolor{#f00}{y}');
  t.deepEqual(
    tc.map(w => w.command),
    ['\\textcolor'],
    '\\textcolor, listed once'
  );
  t.match(tc[0].message, /#f00/);
  const cb = await warnings('\\colorbox{yellow}{z}');
  t.deepEqual(
    cb.map(w => w.command),
    ['\\colorbox']
  );
  t.match(cb[0].message, /`\\colorbox\{yellow\}`'s background is not drawn/, cb[0].message);
  const fb = await warnings('\\fcolorbox{red}{yellow}{w}');
  t.deepEqual(
    fb.map(w => w.command),
    ['\\fcolorbox']
  );
  t.match(fb[0].message, /frame is drawn in the label's color and its background is not drawn/);
  t.deepEqual(
    (await warnings('\\textcolor{blue}{a} + \\colorbox{red}{b} + \\color{green} c')).map(
      w => w.command
    ),
    ['\\textcolor', '\\colorbox', '\\color'],
    'each, in source order'
  );
  t.deepEqual(await warnings('\\color{transparent}{x}'), [], 'transparent is drawn (hidden)');
  t.end();
});

test('\\cancel, \\bcancel, \\xcancel: one stroked quad per line', async t => {
  const r = async (src: string) => {
    const o = await tex.typeset(src);
    if (isTexError(o)) throw new Error(o.error);
    return o;
  };
  const quads = (o: Outline) => o.parts.find(p => p.bbox[1] < -0.1)!;
  const c = await r('\\cancel{x}');
  const b = await r('\\bcancel{x}');
  const xc = await r('\\xcancel{x}');
  t.equal(c.parts.length, 2);
  t.equal(xc.parts.length, 2, 'both lines in one part');
  t.deepEqual(
    chains(quads(c).segments).map(k => k.closed),
    [true],
    '\\cancel: one closed quad, clipped to its box'
  );
  t.deepEqual(
    chains(quads(xc).segments).map(k => k.closed),
    [true, true],
    '\\xcancel: two'
  );
  // \cancel rises to the right, \bcancel falls: compare the y at the left edge.
  const leftY = (s: Float32Array) => {
    let best = [Infinity, 0];
    for (let k = 0; k < s.length; k += 2) if (s[k] < best[0]) best = [s[k], s[k + 1]];
    return best[1];
  };
  t.ok(leftY(quads(c).segments) < leftY(quads(b).segments), 'opposite diagonals');
});

test('\\sout and \\angl: a strike and two borders', async t => {
  const s = outline(t, await tex.typeset('\\sout{abc}'));
  t.equal(rules(s).length, 1, 'one strike');
  const [, y0, , y1] = rules(s)[0].bbox;
  t.ok(Math.abs(y1 - y0 - 0.08) < 1e-6 && y0 > 0.1, 'a 0.08 em rule through the letters');
  const a = outline(t, await tex.typeset('\\angl{n}'));
  t.equal(rules(a).length, 2, 'top and right');
});

test('array rules: dashed lines are dash rectangles, separators have no width', async t => {
  const solid = outline(t, await tex.typeset('\\begin{array}{c|c}a&b\\\\\\hline c&d\\end{array}'));
  const dashed = outline(
    t,
    await tex.typeset('\\begin{array}{c:c}a&b\\\\\\hdashline c&d\\end{array}')
  );
  const none = outline(t, await tex.typeset('\\begin{array}{cc}a&b\\\\c&d\\end{array}'));
  t.equal(rules(solid).length, 2, 'one separator, one line');
  t.ok(rules(dashed).length > 10, `dashes: ${rules(dashed).length}`);
  t.ok(
    Math.abs(solid.width - none.width) < 1e-6,
    'the separator takes no width (margin: 0 -0.02em)'
  );
});

test('dashes(): Chromium’s pattern at 40 px/em, a dash at each end', async t => {
  const { dashes } = await import('../src/layout.js');
  const d = dashes(1, 0.04); // 1 px thick at 40 px/em: dashes 3 px, gaps near 2 px
  t.ok(Math.abs(d[0][1] - 0.075) < 1e-9, 'dash 3 px');
  t.equal(d[0][0], 0, 'starts with a dash');
  const last = d[d.length - 1];
  t.ok(Math.abs(last[0] + last[1] - 1) < 1e-9, 'ends with a dash');
  t.deepEqual(dashes(0.1, 0.04), [[0, 0.1]], 'too short: solid');
});

test('\\pmb: the content drawn twice, offset by its text-shadow', async t => {
  const x = outline(t, await tex.typeset('x'));
  const p = outline(t, await tex.typeset('\\pmb{x}'));
  t.equal(p.parts.length, 2);
  t.ok(Math.abs(p.width - x.width) < 1e-6, 'the shadow takes no width');
  // The shadow is drawn first, then the content.
  const dx = p.parts[0].bbox[0] - p.parts[1].bbox[0];
  const dy = p.parts[0].bbox[1] - p.parts[1].bbox[1];
  t.ok(Math.abs(dx - 0.02) < 1e-5 && Math.abs(dy + 0.01) < 1e-5, `offset (${dx}, ${dy})`);
});

test('\\tag and numbered environments: a tag column a quad after the formula', async t => {
  const a = outline(t, await tex.typeset('a'));
  const tagged = outline(t, await tex.typeset('a \\tag{1}'));
  const one = outline(t, await tex.typeset('\\text{(1)}'));
  t.ok(Math.abs(tagged.width - (a.width + 1 + one.width)) < 1e-3, `width ${tagged.width}`);
  const align = outline(t, await tex.typeset('\\begin{align}a&=b\\\\c&=d\\end{align}'));
  const star = outline(t, await tex.typeset('\\begin{align*}a&=b\\\\c&=d\\end{align*}'));
  t.ok(align.width > star.width + 1, 'align numbers its rows');
  // (1) and (2): six glyphs more than align*.
  t.equal(align.parts.length, star.parts.length + 6);
});

test('\\newline and \\\\: lines stacked, the first baseline at the origin', async t => {
  const one = outline(t, await tex.typeset('a'));
  const two = outline(t, await tex.typeset('a \\newline b'));
  t.ok(Math.abs(two.ascent - one.ascent) < 1e-6, 'the first line’s ascent');
  // KaTeX's line box: 0.35 em below a short line, 0.9 em above the next.
  t.ok(Math.abs(two.descent - 1.25) < 1e-6, `descent ${two.descent}`);
  const b = two.parts[1].bbox;
  t.ok(b[1] < -1.2 && b[3] < -0.5, 'b on the second line');
  const same = outline(t, await tex.typeset('a \\\\ b'));
  t.deepEqual(same.descent, two.descent, '\\\\ at the top level too');
  const centered = outline(t, await tex.typeset('abc \\newline x'));
  const xb = centered.parts[3].bbox;
  t.ok(xb[0] > 0.3, 'display lines are centered');
  const inline = await tex.typeset('abc \\newline x', { display: false });
  t.ok(!isTexError(inline) && inline.parts[3].bbox[0] < 0.1, 'inline lines start on the left');
});

test('display: false is text style and cached apart', async t => {
  const d = outline(t, await tex.typeset('\\int_0^1'));
  const i = outline(t, await tex.typeset('\\int_0^1', { display: false }));
  t.ok(i.ascent < d.ascent, 'the inline integral is shorter');
});

test('results are cached by source and options', async t => {
  const a = tex.typeset('a^2');
  t.equal(tex.typeset('a^2'), a, 'the same promise');
  t.notEqual(tex.typeset('a^2', { display: false }), a);
  await a;
  const small = createTexTypesetter({ cacheSize: 1 });
  const b = small.typeset('b');
  small.typeset('c'); // evicts b
  t.notEqual(small.typeset('b'), b, 'evicted beyond cacheSize');
});

test('svg(): the outline as an <svg>, one path per part', async t => {
  const o = outline(t, await tex.typeset('\\frac{1}{2}'));
  const svg = await tex.svg('\\frac{1}{2}');
  if (typeof svg !== 'string') throw new Error('expected an svg');
  t.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  t.equal(svg.match(/<path /g)?.length, o.parts.length);
  const [, y, w, h] = /viewBox="0 (\S+) (\S+) (\S+)"/.exec(svg)!.slice(0).map(Number);
  t.ok(Math.abs(-y / 1000 - o.ascent) < 1e-3 && Math.abs(w / 1000 - o.width) < 1e-3, 'em × 1000');
  t.ok(Math.abs(h / 1000 - (o.ascent + o.descent)) < 1e-3);
});

test('the docs formula (tex-label) lays out as KaTeX does', async t => {
  // Ticket 0616 measured KaTeX's own browser layout: 9.76 em wide.
  const o = outline(
    t,
    await tex.typeset('\\int_0^x e^{-t^2}\\,dt = \\tfrac{\\sqrt{\\pi}}{2}\\,\\operatorname{erf}(x)')
  );
  t.ok(Math.abs(o.width - 9.763) < 0.005, `width ${o.width}`);
  t.ok(Math.abs(o.ascent - 1.414) < 0.005 && Math.abs(o.descent - 0.912) < 0.005);
});

test('curveSteps changes the flattening', async t => {
  const coarse = createTexTypesetter({ curveSteps: 2 });
  const fine = outline(t, await tex.typeset('x'));
  const c = outline(t, await coarse.typeset('x'));
  t.ok(c.parts[0].segments.length < fine.parts[0].segments.length);
  t.deepEqual(c.parts.length, fine.parts.length);
});

test('isTexError', t => {
  t.ok(isTexError({ error: 'x' }));
  t.notOk(isTexError({ parts: [], width: 0, ascent: 0, descent: 0 }));
  t.notOk(isTexError(null));
  t.end();
});
