# Versiera

Versiera plots mathematics in the browser. **A plot is a small program**: plain
JSON that holds a list of cells, each written in one expression language. The
library works out what each cell means and draws it with WebGPU.

```json
{
  "view": { "x-range": [-6.5, 6.5], "y-range": [-1.5, 1.5] },
  "cells": [
    { "value": "k := 2", "slider": { "min": 1, "max": 5 } },
    { "value": "y = sin(k * x)" },
    { "value": "(pi / k, 0)" }
  ]
}
```

It is an early preview, and names may change. An experimental browser build is on
npm as [`versiera`](https://www.npmjs.com/package/versiera).

## Draw a first plot

You need Node 22 or later and a browser with WebGPU, such as a recent Chrome,
Edge or Safari.

```bash
git clone https://github.com/rreusser/versiera.git
cd versiera
npm run setup:npm   # the npm version this repository pins
npm install
npm run dev         # builds the libraries, then serves the site
```

Open <http://localhost:5176/examples>, pick a plot, and edit its cells beside
it. To draw the one above, choose **Edit as JSON** in the page's ⋯ menu and paste it. The guide starts at
<http://localhost:5176/guide/first-plot>.

On a page of your own, a plot is an element and a definition:

```js
import { Plot } from '@versiera/plot';

const plot = await Plot.create(document.getElementById('plot'));
plot.set({
  cells: [{ value: 'k := 2', slider: { min: 1, max: 5 } }, { value: 'y = sin(k * x)' }],
});
plot.setValue('k', 3);
```

[Embed a plot](./packages/docs/guide/embed.md) has a whole page to copy.

## Without a plot

`@versiera/core` parses, simplifies, compiles and evaluates the same language:

```js
import { createMath, serialize } from '@versiera/core';

const math = createMath();
serialize(math.simplify(math.parse('3*x - x'))); // '2 * x'
math.evaluate('re((-8)^(1/3))'); // 1, up to rounding
```

More in [`packages/core/examples/`](./packages/core/examples/).

## Packages

| Package | What it is |
|---|---|
| [`packages/plot`](./packages/plot) | The `Plot` class and its WebGPU renderers |
| [`packages/core`](./packages/core) | The language: parser, algebra, compiler and evaluator |
| [`packages/mathlib`](./packages/mathlib) | The core functions, real and complex, and the interface a library implements |
| [`packages/mathlib-extended`](./packages/mathlib-extended) | Special functions: Bessel, Airy, gamma, elliptic and more |
| [`packages/tex`](./packages/tex) | TeX formulas as outlines a plot can draw |
| [`packages/editor`](./packages/editor) | The editor beside a plot |
| [`packages/docs`](./packages/docs) | The site: gallery, guide and references |

## Working on it

The public repository, `rreusser/versiera`, is a mirror: development happens in
a private one, and each release arrives here as one commit and one tag. Report
problems and ideas in its [issues](https://github.com/rreusser/versiera/issues).
Comments in the code cite tickets by number and decisions as `D51`; those
documents are in the private repository.

`npm test` runs the lint, type and unit checks, and `npm run check:merge` the
browser suites as well.

MIT licensed: see [`LICENSE`](./LICENSE).
