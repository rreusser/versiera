/**
 * A plot-level color folds once, from constants, to one color (D16 "A
 * plot-level color is closed too", D40; ticket 2068): every row of the
 * ticket's table.
 */

import test from 'tape';
import type { Rgba } from '../color/css.js';
import { parseCssColor } from '../color/css.js';
import { mapColor } from '../color/maps.js';
import { interpolateOklab, lighten, oklch, withAlpha } from '../color/operations.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { COLOR_MESSAGES } from './color.js';
import { foldConstantColor, type ConstantColor } from './constant-color.js';

const ctx = { registry: composeRegistry([]) };

const css = (text: string): Rgba => {
  const c = parseCssColor(text);
  if (!c.ok) throw new Error(text);
  return c.rgba;
};

const near = (t: test.Test, got: ConstantColor, want: Rgba | null, label: string) => {
  if (!got.ok) {
    t.fail(`${label}: ${JSON.stringify(got)}`);
    return;
  }
  if (want === null) throw new Error(label);
  const close = got.rgba.every((v, k) => Math.abs(v - want[k]) < 1e-9);
  t.ok(close, `${label}: ${got.rgba.join(', ')}`);
};

const clamp = (c: Rgba): Rgba => c.map(v => Math.min(1, Math.max(0, v))) as unknown as Rgba;

test('constant color: the folding rows fold to the library functions', t => {
  near(t, foldConstantColor('oklch(0.7, 0.15, 30)', ctx), clamp(oklch(0.7, 0.15, 30)), 'oklch');
  near(t, foldConstantColor("colormap(0.3, 'viridis')", ctx), mapColor('viridis', 0.3), 'viridis');
  near(
    t,
    foldConstantColor("lighten(color('tomato'), 0.2)", ctx),
    clamp(lighten(css('tomato'), 0.2)),
    'lighten'
  );
  near(
    t,
    foldConstantColor("interpolateOklab(color('navy'), color('gold'), 1 / 3)", ctx),
    clamp(interpolateOklab(css('navy'), css('gold'), 1 / 3)),
    'interpolateOklab'
  );
  const wheel = mapColor('wheel', (2 * Math.PI) / 7);
  near(
    t,
    foldConstantColor("withAlpha(colormap(2 * pi / 7, 'wheel'), 0.5)", ctx),
    wheel && clamp(withAlpha(wheel, 0.5)),
    'withAlpha'
  );
  // With both ends written there is nothing to fit (the ends are pinned
  // to slots, ticket 2060, and read here as their numbers).
  near(
    t,
    foldConstantColor("colormap(normalize(2, 0, 8), 'viridis')", ctx),
    mapColor('viridis', 0.25),
    'normalize with both ends'
  );
  near(
    t,
    foldConstantColor("colormap(normalize(2, -2, 2), 'viridis')", ctx),
    mapColor('viridis', 1),
    'normalize with a negative end'
  );
  t.end();
});

test('constant color: a name the closed scope does not define is free', t => {
  const free = (src: string) => foldConstantColor(src, ctx);
  for (const [src, names] of [
    ['themeColor(1)', ['themeColor']],
    ['themeColor(@cell)', ['themeColor', '@cell']],
  ] as const) {
    t.deepEqual(free(src), { ok: false, why: 'free', names }, `${src}: read on each cell`);
  }
  for (const [src, names] of [
    ["colormap(a, 'viridis')", ['a']],
    ["colormap(x, 'viridis')", ['x']],
    ["colormap(normalize(y, 0, 1), 'viridis')", ['y']],
    ["colormap(re(z), 'viridis')", ['z']],
    ["colormap(@time / 10, 'viridis')", ['@time']],
    ["colormap(@width, 'viridis')", ['@width']],
    ["colormap(nowhere, 'viridis')", ['nowhere']],
    ["colormap(b + a * b, 'viridis')", ['b', 'a']],
    ['accent', ['accent']],
    ['x > 0', ['x']],
    // Each drawing's own (ticket 2430): read on each cell.
    ['interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(selected, 1, 0))', ['selected']],
    ['interpolateSRGB(rgb(0, 0, 1), rgb(1, 0, 0), if(draggable, 1, 0))', ['draggable']],
  ] as const) {
    t.deepEqual(free(src), { ok: false, why: 'free', names }, src);
  }
  t.end();
});

test('constant color: `value` is its own refusal', t => {
  t.deepEqual(foldConstantColor("colormap(@value, 'viridis')", ctx), { ok: false, why: 'value' });
  t.deepEqual(foldConstantColor("colormap(normalize(@value), 'viridis')", ctx), {
    ok: false,
    why: 'value',
  });
  // `value` comes first, before a free name.
  t.deepEqual(foldConstantColor("colormap(a + @value, 'viridis')", ctx), {
    ok: false,
    why: 'value',
  });
  t.end();
});

test('constant color: a fitted call with something to fit', t => {
  for (const [src, call] of [
    ["colormap(normalize(0.5), 'viridis')", 'normalize(0.5)'],
    ["colormap(centered(0.2), 'viridis')", 'centered(0.2)'],
    ["colormap(centered(0.2, 0.1), 'viridis')", 'centered(0.2, 0.1)'],
    ["colormap(normalize(0.5, @min(0.5), 1), 'viridis')", '@min(0.5)'],
  ] as const) {
    t.deepEqual(foldConstantColor(src, ctx), { ok: false, why: 'fit', call }, src);
  }
  t.end();
});

test("constant color: math's own errors, unchanged", t => {
  t.deepEqual(foldConstantColor('2 * i', ctx), {
    ok: false,
    why: 'error',
    message: COLOR_MESSAGES.notColorProperty('color', '2 * i', false),
  });
  t.deepEqual(foldConstantColor('1 > 0', ctx), {
    ok: false,
    why: 'error',
    message: COLOR_MESSAGES.notColorProperty('color', '1 > 0', true),
  });
  // The property named is the one written.
  t.deepEqual(foldConstantColor('2 * i', ctx, 'fill'), {
    ok: false,
    why: 'error',
    message: COLOR_MESSAGES.notColorProperty('fill', '2 * i', false),
  });
  // A real number is a gray (ticket 2476): black at 0, white at 1, held there.
  const gray = (src: string) => {
    const r = foldConstantColor(src, ctx);
    return r.ok ? r.rgba.map(c => Math.round(c * 1000) / 1000) : r;
  };
  t.deepEqual(gray('0'), [0, 0, 0, 1], '0 is black');
  t.deepEqual(gray('1'), [1, 1, 1, 1], '1 is white');
  t.deepEqual(gray('2 * pi'), [1, 1, 1, 1], 'above 1 is white');
  t.deepEqual(gray('-1'), [0, 0, 0, 1], 'below 0 is black');
  t.deepEqual(gray('0.5'), [0.5, 0.5, 0.5, 1], "0.5 is #808080, as colormap(0.5, 'gray')");
  for (const src of ["colormap(1, 2, 'viridis')", "colormap(1 + i, 'viridis')"]) {
    const r = foldConstantColor(src, ctx);
    t.ok(!r.ok && r.why === 'error' && r.message.length > 0, `${src}: ${JSON.stringify(r)}`);
  }
  t.end();
});

test('constant color: an undefined color (D40 C7)', t => {
  t.deepEqual(foldConstantColor('rgb(0 / 0, 0, 0)', ctx), { ok: false, why: 'undefined' });
  t.deepEqual(foldConstantColor("colormap(log(-1 - 0 * i) * 0 / 0, 'viridis')", ctx).ok, false);
  t.end();
});

test('constant color: never throws on text that is not an expression', t => {
  for (const src of ['', '   ', 'interpolateViridis(', '(((', ')', 'a = 3', 'f(x) = 2', 'a := 3']) {
    let r: ConstantColor | undefined;
    t.doesNotThrow(() => {
      r = foldConstantColor(src, ctx);
    }, JSON.stringify(src));
    t.ok(r && !r.ok, `${JSON.stringify(src)}: ${JSON.stringify(r)}`);
  }
  t.end();
});

test('2526: a style color folds a colorScheme conditional to one color', t => {
  const text = "if(@colorScheme == 'dark', '#16181d', '#ffffff')";
  near(t, foldConstantColor(text, ctx, 'background', 'light'), css('#ffffff'), 'light');
  near(t, foldConstantColor(text, ctx, 'background', 'dark'), css('#16181d'), 'dark');
  t.deepEqual(
    foldConstantColor(text, ctx, 'background'),
    { ok: false, why: 'free', names: ['@colorScheme'] },
    'without a scheme, colorScheme is not in scope'
  );
  t.deepEqual(
    foldConstantColor('rgb(@time, 0, 0)', ctx, 'background', 'dark'),
    { ok: false, why: 'free', names: ['@time'] },
    'the other host values stay out of scope'
  );
  t.end();
});
