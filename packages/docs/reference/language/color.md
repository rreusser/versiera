# Color

Colors as values: CSS strings, channels, maps, functions of colors, fitted ranges.

## CSS color {#css-color}

- **Form:** `color('#f80')`
- **In short:** a color from a CSS string

`color(s)` is the color the CSS string `s` names; a color is a value like any other, so it can be named, passed to and returned by a function, and collected.

The string may be any CSS color notation: a hex (`#f80`, `#ff8800`, `#ff880080`), a name (`tomato`), `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, or `color()` in `srgb`, `srgb-linear` or `display-p3`. An alpha follows a `/`, as a number or a percentage: `hsl(0 0% 40% / 50%)`.

A placeholder `${h}` may be a whole channel, or the alpha, of `rgb()`, `hsl()`, `oklch()` or `color(srgb …)`, with a unit after it if you like (`${h}deg`, `${s}%`). It means what CSS means there: `rgb(${r} 0 0)` is out of 255, `${s}%` a percentage.

A color has no arithmetic: a sum of colors depends on the space it is taken in, so the function that mixes them names its space. A cell whose value is a color draws nothing; a display property reads it.

```samples
source: warm := color('#f80')
reads as: warm := color("#f80")
status: defines

source: veil := color('hsl(0 0% 40% / 50%)')
reads as: veil := color("hsl(0 0% 40% / 50%)")
status: defines
note: Gray at half opacity: the alpha follows the `/`.

source: c := color('hsl(${h} 50% 50%)')
with: h := 30
reads as: c := color("hsl(${h} 50% 50%)")
status: defines
note: A placeholder where `hsl()` takes its hue: this is `hsl(h, 0.5, 0.5)`.

source: palette := [color('tomato'), color('teal'), color('gold')]
reads as: palette := [color("tomato"), color("teal"), color("gold")]
status: defines
note: A list of 3 colors; `palette[1]` is teal.

source: color('red') + 1
reads as: color("red") + 1
status: error
error: is a color, where a number is needed
```

```samples hidden
source: c := color('hwb(30 10% 10%)')
reads as: c := color("hwb(30 10% 10%)")
status: defines

source: c := color('lab(60 40 60)')
reads as: c := color("lab(60 40 60)")
status: defines

source: c := color('lch(60 70 50)')
reads as: c := color("lch(60 70 50)")
status: defines

source: c := color('oklab(0.7 0.1 0.1)')
reads as: c := color("oklab(0.7 0.1 0.1)")
status: defines

source: c := color('oklch(0.65 0.15 30 / 0.5)')
reads as: c := color("oklch(0.65 0.15 30 / 0.5)")
status: defines

source: c := color('color(display-p3 1 0.5 0)')
reads as: c := color("color(display-p3 1 0.5 0)")
status: defines

source: c := color('tomatoe')
reads as: c := color("tomatoe")
status: error
error: tomato

source: c := color('#ff880080')
reads as: c := color("#ff880080")
status: defines
```

Limits:

- A placeholder anywhere else (in `hwb()`, a hex, a name): write the channels in `rgb()`, `hsl()` or `oklch()`, or call a channel function. ([Limits today](/language/limits?s=limit-color-string-placeholder))

See also: [Color a drawing](/guide/color) · [A color in a display property](/display?s=colors) · [Functions and constants](/functions)

## Color from channels {#channels}

- **Form:** `rgb(r, g, b), hsl(h, s, l), oklch(L, C, h)`
- **In short:** a color from numbers

`rgb`, `hsl` and `oklch` make a color from three numbers and an optional fourth, the alpha from 0 to 1; a channel may read a slider, and the color follows it with nothing rebuilt.

`rgb` takes sRGB channels from 0 to 1; `hsl` a hue in degrees, then saturation and lightness from 0 to 1; `oklch` a perceptual lightness from 0 to 1, a chroma of about 0 to 0.4 and a hue in degrees. A color outside sRGB is clipped when it is drawn.

```samples
source: rgb(1, 0.5, 0)
reads as: rgb(1, 0.5, 0)
status: not-drawn
note: A color is a value to read; it draws nothing.

source: hue := hsl(360 * a, 1, 0.5)
with: a := 0.5
reads as: hue := hsl(360 * a, 1, 0.5)
status: defines
note: Round the hue circle as the slider `a` goes from 0 to 1.

source: glass := oklch(0.7, 0.15, 250, 0.5)
reads as: glass := oklch(0.7, 0.15, 250, 0.5)
status: defines
note: A blue at half opacity.
```

See also: [Functions and constants](/functions)

## Color map {#map}

- **Form:** `colormap(t, 'viridis')`
- **In short:** a number from 0 to 1 to a color

A map takes a number `t` from 0 to 1 to a color and holds its end color outside 0 to 1; to color by a number, pass the number to a map. A real number alone, where a color is required, is a gray: `"scalar-field-color": "normalize(@value)"` is `colormap(normalize(@value), 'gray')`, black at 0 and white at 1.

Pick a map by what the number means. A **sequential** map (viridis, magma, inferno, plasma, cividis, turbo, cubehelix, gray, glacier) runs from low to high; glacier starts light, for a light page. A **cyclic** one (wheel, sinebow, rainbow, ember) has the same color at both ends, for an angle.

A **diverging** one (coolwarm, spectral, rdbu) has a neutral middle, for a value with a center.

Four more diverging maps (frostfire, redshift, lantern, iris) have a dark middle, which suits a dark page: zero sinks into the background and the extremes stand out. Each has a light twin (frostfireLight, redshiftLight, lanternLight, irisLight) with the same hues and a near-white middle, for a light page.

A cyclic map holds its ends too, and repeats with `fract`, the part after the whole number: `colormap(fract(arg(@value) / (2 * pi)), 'wheel')` goes once round per turn of the phase, a complex field's default fill. `1 - t` reverses any map.

A map does no scaling of its own; `normalize` and `centered` (below) turn a value into its `t`.

```samples
source: mid := colormap(0.5, 'viridis')
reads as: mid := colormap(0.5, "viridis")
status: defines
note: The color halfway along viridis, a teal.

source: mid := colormap(0.5, ['viridis', 'magma'][k])
with: k := 1
reads as: mid := colormap(0.5, ["viridis", "magma"][k])
status: defines
note: The map a slider `k` picks.

source: colormap(x, 'viridis')
reads as: colormap(x, "viridis")
status: error
error: is not supported yet
note: A color per point, as a cell: a limit today.

source: turn := colormap(fract(a), 'wheel')
with: a := 1.25
reads as: turn := colormap(fract(a), "wheel")
status: defines
note: A cyclic map, once round per unit of `a`.
```

Limits:

- A color that reads the axes, as a cell: name it, `c := colormap(x, 'viridis')`, and read it in a color property. ([Limits today](/language/limits?s=limit-color-picture))

See also: [Pick and reverse a color map](/guide/color?s=pick-and-reverse-a-color-map) · [Functions and constants](/functions)

## Functions of colors {#color-functions}

- **Form:** `interpolateOklab(a, b, t)`
- **In short:** mix, fade, shade, fall back

`interpolateOklab(a, b, t)` mixes two colors (`interpolateSRGB` and `interpolateLinear` in their spaces), `gradient('oklab', t, c0, c1, …)` runs through two or more, `withAlpha(c, a)` sets the alpha, `lighten(c, k)` and `darken(c, k)` shade, and `fallback(c, d)` is `d` where `c` is undefined.

A color argument may be written as a CSS string, the color it names: `interpolateOklab('black', 'white', t)` is `interpolateOklab(color('black'), color('white'), t)`, and a string that names no color is an error at the string. A real number there is a gray, `colormap(t, 'gray')`: black at 0, white at 1.

A string or a number is a color only where a color is required: `colormap('red', 'viridis')` is an error, since a map takes a number, and so is `color('red') + 1`, since colors have no arithmetic. A complex number is not a gray: write `abs(w)` or a phase coloring such as `phaseChrome(w)`.

Where a color is undefined (`colormap(sqrt(y), 'viridis')` below 0), a line or a set's element takes its inherited color, and a field's pixel is not drawn: no fill, no level or grid lines, nothing under it. A field whose one color is undefined draws nothing. `fallback(c, d)` names a color for there.

```samples
source: ink(t) := interpolateOklab('black', 'white', t)
reads as: ink(t) := interpolateOklab("black", "white", t)
status: defines
note: A CSS string where a color is required is that color.

source: dusk := interpolateOklab(0.2, 'tomato', 0.5)
reads as: dusk := interpolateOklab(0.2, "tomato", 0.5)
status: defines
note: A real number where a color is required is a gray: `0.2` is `colormap(0.2, 'gray')`.

source: shade(t) := interpolateOklab(warm, color('navy'), t)
with: warm := color('#f80')
reads as: shade(t) := interpolateOklab(warm, color("navy"), t)
status: defines
note: A function that returns a color.

source: soft := lighten(withAlpha(color('teal'), 0.5), 0.1)
reads as: soft := lighten(withAlpha(color("teal"), 0.5), 0.1)
status: defines

source: safe := fallback(colormap(sqrt(a), 'viridis'), color('gray'))
with: a := -1
reads as: safe := fallback(colormap(sqrt(a), "viridis"), color("gray"))
status: defines
note: Gray while `a` is below 0, where the map has no `t`.
```

See also: [Undefined values](/display?s=undefined-values) · [Functions and constants](/functions)

## Scale to a range {#normalize}

- **Form:** `normalize(v, lo, hi)`
- **In short:** v's place from lo to hi, as 0 to 1

`normalize(v, lo, hi)` is `(v - lo) / (hi - lo)`, and `normalize(v)` is `normalize(v, @min(v), @max(v))`: its range is measured over the samples the drawing shows.

| Call                   | t                                | The range                                           |
| ---------------------- | -------------------------------- | --------------------------------------------------- |
| `normalize(v)`         | `normalize(v, @min(v), @max(v))` | the least and greatest `v` over the samples shown   |
| `normalize(v, lo, hi)` | (v − lo) / (hi − lo)             | as written; `@min(v)` or `@max(v)` measures one end |

A fit leaves out where the argument is undefined. A fitted range is refitted when the data change (a slider the argument reads, `time`) and after a pan or zoom once the view settles; a refit writes two numbers and builds nothing. The same call twice on one drawing, in one property or in two, is one fit.

Neither `normalize` nor `centered` clamps; every map does. With both ends written the call is plain arithmetic and works anywhere. A fitted call works in a color property. In `omit`, or a field's opacity, which decide which samples are shown, it is an error: the fit would need those samples first.

A real field's legend is a bar when its color reads `value` through one `normalize` or `centered` of `value` itself: the bar spans that range, and the contour lines follow it. Any other color expression has no legend, and its lines follow the value's range in view.

```samples
source: y = normalize(x, 0, 2)
reads as: y = normalize(x, 0, 2)
status: draws
note: Both ends written: the line y = x / 2.

source: y = normalize(sin(x))
reads as: y = normalize(sin(x))
status: error
error: is not supported yet
note: A fitted range outside a display property: a limit today.

source: cool := colormap(1 - normalize(a, -1, 1), 'magma')
with: a := 0.5
reads as: cool := colormap(1 - normalize(a, -1, 1), "magma")
status: defines
note: A pinned range, and magma reversed.
```

Limits:

- A fitted range outside a display property: give the range, `normalize(v, lo, hi)`, or write the call in a color property. ([Limits today](/language/limits?s=limit-fit-outside-display))
- A fitted range in a property that takes a number, such as `line-width`: give the range. ([Limits today](/language/limits?s=limit-fit-in-number-property))
- More than four fitted calls on one drawing: give one of them its range. ([Limits today](/language/limits?s=limit-fit-count))
- A fitted call inside another's argument: give the inner one its range, or fit once. ([Limits today](/language/limits?s=limit-fit-nested))
- An end that varies from point to point: write the arithmetic, `(v - lo) / (hi - lo)`. ([Limits today](/language/limits?s=limit-fit-ends-per-sample))

See also: [Color by a number](/guide/color?s=color-by-a-number) · [How a drawing measures its range](/display?s=colors)

## Center on a value {#centered}

- **Form:** `centered(v, c)`
- **In short:** c at ½, the range fitted about it

`centered(v, c)` is ½ + (v − c) / (2m), where m is the greatest `abs(v - c)` over the samples shown, so `c` (0 when left out) falls on a diverging map's middle.

It is fitted as `normalize` is, and has its limits. `colormap(centered(a * cos(x)), 'rdbu')` on a curve is white where the value is 0, at every amplitude. A fitted call whose argument is the same everywhere on the drawing (`centered(a)` with a slider `a`) is ½.

```samples
source: y = centered(sin(x))
reads as: y = centered(sin(x))
status: error
error: is not supported yet
note: Fitted, so it works in a color property only.
```

See also: [Color by a number](/guide/color?s=color-by-a-number)
