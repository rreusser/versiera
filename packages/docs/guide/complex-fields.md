---
title: Draw a complex field
kind: how-to
topic: color
label: Complex fields
summary: Draw a function of z as color, choose the color and the contour lines, and read zeros, poles and branch cuts from them
order: 30
---

Write an expression in `z`, the complex number at each point of the plane, and it draws as a
complex field. The color shows the phase of the value, and two families of contour lines
show its modulus and its phase.

```json id=complex-field-default size=large
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    { "value": "(z^2 - a) / (z^2 + 1)" },
    { "value": "a := 1", "slider": { "min": -0.5, "max": 2 } }
  ]
}
```

The two dark spots are zeros, where the value is 0. The two white ones are poles, where it
is infinite. Drag `a` through 0, and the zeros meet at the origin and part again along the
other axis.

## Choose the color

Write the color in `complex-field-color`. In the editor, click the cell's style button
:icon-style:, and click **ƒ** beside **Color**. There `@value` is a complex number, so read
its phase with `arg(@value)` or its size with `abs(@value)`. Below, the phase runs once
around the sinebow map, mixed with a little white.

```json id=complex-color-slider
{
  "view": { "x-range": [-2, 2], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    { "value": "a := 0", "slider": { "min": 0, "max": 1 } },
    {
      "value": "(z^2 - 1) / (z^2 + 1)",
      "display": {
        "complex-field-color": "interpolateOklab(colormap(fract(arg(@value) / (2 * pi) + a), 'sinebow'), color('white'), 0.3)"
      }
    }
  ]
}
```

Drag `a` to turn the colors. `"none"` draws only the contour lines.

To color by the modulus, take its logarithm first, because zeros and poles would otherwise
stretch the range.

```json id=complex-fitted-modulus
{
  "view": { "x-range": [-2, 2], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    { "value": "a := 1", "slider": { "min": -3, "max": 3 } },
    {
      "value": "z^3 - a * z",
      "display": { "complex-field-color": "colormap(normalize(log(abs(@value))), 'magma')" }
    }
  ]
}
```

The dark spots are the zeros of $z^3 - az$. Drag `a` through 0 and they meet at the
origin.

## Fill the plane with one part

Set `complex-field-color` to a color map of one part of the value. The default shading
adds bands, and fades to black at zeros and to white at poles. Turn these off for a flat
fill.

```text
"display": {
  "complex-field-color": "colormap(centered(re(@value)), @diverging)",
  "complex-field-shading-strength": 0,
  "complex-field-zero-fade-strength": 0,
  "complex-field-pole-fade-strength": 0
}
```

## Mark zeros and poles

The field fades to black around each zero and to white around each pole.
`complex-field-fade-extent` sets how far the fade reaches. The two strengths go from 0, for
no fade, to 1, for a hard edge. Set one of them to 0 to mark only the zeros or only the
poles.

```text
"display": { "complex-field-fade-extent": 0.3, "complex-field-pole-fade-strength": 0 }
```

Only a zero or a pole fades. A region where the function is merely small or large keeps
its color.

## Shade the plane

A complex field is shaded in bands, which lie between the contour lines. Drag `s` for
their strength and `k` for how sharp their edges are.

```json id=complex-part-shaded
{
  "view": { "x-range": [-2, 2], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    {
      "value": "z^2",
      "display": {
        "complex-field-color": "colormap(centered(re(@value)), @diverging)",
        "complex-field-shading-strength": "s",
        "complex-field-shading-exponent": "k"
      }
    },
    { "value": "s := 0.5", "slider": { "min": 0, "max": 3 } },
    { "value": "k := 2", "slider": { "min": 1, "max": 8 } }
  ]
}
```

## Draw Cartesian contours

By default the two families are lines of constant modulus, `mag`, and constant argument,
`phase`. Set `complex-field-coordinates` to `"cartesian"` for lines of constant real part,
`re`, and constant imaginary part, `im`. In the editor, click the cell's style button
:icon-style: and choose **Coordinates** under **Contours**.

```json id=conformal-grid-one-pass size=large
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    { "value": "F(z) := (z - a) / (z + 1)" },
    { "value": "a := 1", "slider": { "min": -0.5, "max": 2 } },
    {
      "value": "F(z)",
      "display": {
        "complex-field-coordinates": "cartesian",
        "complex-field-color": "withAlpha(colormap(normalize(im(@value), -2, 2), @diverging), 0.3 + 0.7 * min(1, max(0, (2 - sqrt(x^2 + y^2)) * 20)))",
        "complex-field-re-contour-opacity": 0.8,
        "complex-field-im-contour-opacity": 0.8,
        "complex-field-shading-strength": 0,
        "complex-field-zero-fade-strength": 0,
        "complex-field-pole-fade-strength": 0
      }
    }
  ]
}
```

Drag `a`. This is the map $\frac{z - a}{z + 1}$, filled by its imaginary part. The grid
lines always cross at right angles, because the map is conformal. The least you need to
write is

```text
"display": {
  "complex-field-coordinates": "cartesian",
  "complex-field-re-contour-color": "#b3261e",
  "complex-field-im-contour-color": "#1f3fb3"
}
```

To switch between the two with a checkbox `b := true`, write
`"complex-field-coordinates": "if(b, 'cartesian', 'polar')"`.

## Read a branch cut from the contours

Inverse functions such as `asin` jump across a **branch cut**, and the contours show
where. Below, red lines have a constant real part and blue ones a constant imaginary part.

```json id=inverse-trig-cuts size=large
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    {
      "value": "asin(z)",
      "display": {
        "complex-field-coordinates": "cartesian",
        "complex-field-re-contour-color": "#b3261e",
        "complex-field-re-contour-opacity": 0.4,
        "complex-field-re-contour-width": 1.5,
        "complex-field-im-contour-color": "#1f3fb3",
        "complex-field-im-contour-opacity": 0.4,
        "complex-field-im-contour-width": 1.5
      }
    }
  ]
}
```

The lines of $\arcsin z$ are ellipses and hyperbolas. Between $-1$ and $1$ the halves
above and below the axis meet smoothly. Outside, the color changes abruptly across the
axis, and those are the two cuts. Edit the cell to see the others. `acosh(z)` is cut along
the axis left of 1, and `atan(z)` on the imaginary axis outside $\pm i$.

On a cut, the value is the one from above.

## Style a family of lines

Each family has a color, a width, an opacity, a spacing and a halo, named
`complex-field-re-contour-color` and so on, with `mag`, `phase`, `re` or `im` in the
middle. The defaults are faint, so when you draw the lines alone, set a color and an
opacity.

```json id=complex-grid-style size=large
{
  "view": { "x-range": [-4, 4], "y-range": [-2.5, 2.5], "aspect": 1 },
  "cells": [
    {
      "value": "sin(z)",
      "display": {
        "complex-field-coordinates": "cartesian",
        "complex-field-color": "none",
        "complex-field-octave-steps": 10,
        "complex-field-octave-count": "n",
        "complex-field-re-contour-spacing": "s",
        "complex-field-re-contour-width": 1.5,
        "complex-field-re-contour-color": "#c2410c",
        "complex-field-re-contour-opacity": 1,
        "complex-field-im-contour-spacing": "s",
        "complex-field-im-contour-width": 1.5,
        "complex-field-im-contour-color": "#0f766e",
        "complex-field-im-contour-opacity": 1
      }
    },
    { "value": "s := 2", "slider": { "min": 1, "max": 40 } },
    { "value": "n := 4", "slider": { "min": 1, "max": 8, "step": 1 } }
  ]
}
```

Drag `s` to thin the lines out. It is the spacing in pixels: no two lines of a family are
drawn closer than that, and finer ones fade in as you zoom. Drag `n` to add coarser levels
over the finest. `complex-field-octave-steps` sets how much coarser each is, and here 10
gives decades.

## Draw one family, or a pair of your own

Set a family's opacity to 0 to turn it off. To pair lines that do not come together, such
as constant real part with constant argument, write two cells with the same value, and
turn off one family in each.

```text
"display": { "complex-field-mag-contour-opacity": 0 }
```

## Put a halo under the lines

Lines over another drawing can disappear where the colors are similar. Give them a halo,
in pixels on each side. Its color is the background's unless you set it.

```text
"display": {
  "complex-field-re-contour-halo-width": 1.5,
  "complex-field-re-contour-halo-color": "#ffffff"
}
```

## Draw the modulus as a heatmap

Set `"type": "scalar-field"` to draw the modulus as a [heatmap](/guide/color-fields) with
level lines, colored by the `scalar-field-` properties.

```json id=complex-heatmap
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    {
      "id": "field",
      "value": "(z - a) / (z + 1)",
      "display": {
        "type": "scalar-field",
        "scalar-field-color": "colormap(normalize(@value, @min(@value), 3))"
      }
    },
    { "value": "a := 1", "slider": { "min": -2, "max": 2 } }
  ]
}
```

Each line joins the points whose distances to `a` and to $-1$ have a fixed ratio. They
are the circles of Apollonius around the two points. Drag `a` and the circles follow.

For another part, write it in the cell. `re(1 / z)`, `im(1 / z)` and `arg(1 / z)` are real,
so each draws as a heatmap without a `type`. In the other direction,
`"type": "complex-field"` draws a real value as a complex field.

Reference: the [complex field properties](/display?drawing=complex-field), and `z`, `re`,
`im` and `arg` in [The complex variable](/language/complex). A field is computed on the
GPU, and [Where a drawing is computed](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field)
says how far to trust its picture. Next: see
[flow into a corner](/examples/corner-flow) in the gallery, or
[write a shader cell](/guide/shaders).
