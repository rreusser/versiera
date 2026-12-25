---
tags: [complex, domain-coloring, polygon, circle, color, functions, sum, points, editable, sliders, 2d]
order: 10
section: mad-science
see: [color, complex-fields, drawings]
---

```json
{
  "view": { "x-range": [-7, 11.3], "y-range": [-11.6, 9.7], "aspect": 1 },
  "cells": [
    { "text": "# Domain coloring by hand\n\nThis heptagon is an ordinary polygon, and its fill color is a formula that computes a domain coloring at every pixel. It colors the Möbius transformation $F$ that sends $A$ to 0, $B$ to ∞ and $M$ to 1, in the style of the built-in complex field. The hue is the argument of the value. The curved grid follows its modulus and argument, it keeps its spacing on the screen as you zoom, and the colors fade to black at the zero and to white at the pole. Drag $A$, $B$ or $M$. Zoom in on a point to watch finer lines fade in.\n\nThe formula is a function, `domain`, that takes the function to color as an argument. The disc is filled by the same formula with `T` passed instead, the tangent about the disc's center: drag it, and it always shows $\\tan$ around a zero." },
    { "value": "A := -1.77 + 3.27i", "editable": true },
    { "value": "B := 7.52 - 2.99i", "editable": true },
    { "value": "M := 2.99 + 1.34i", "editable": true },
    { "text": "With $A \\mapsto 0$, $B \\mapsto \\infty$ and $M \\mapsto 1$ the map is\n\n$$F(z) = \\frac{z - A}{z - B} \\cdot \\frac{M - B}{M - A},$$\n\nand the plot colors $iF$, a quarter turn of hue from $F$, as the Möbius example does." },
    { "value": "F(w) := (w - A) / (w - B) * (M - B) / (M - A)" },
    { "value": "G(w) := i * F(w)" },
    { "value": "c := -3.5 - 7i", "editable": true },
    { "value": "T(w) := tan(w - c)" },
    { "text": "The hue is the argument of the value, as a fraction of a turn, looked up in the theme's cyclic color map." },
    { "value": "hue(w) := colormap(fract(arg(w) / (2 * pi)), @cyclic)" },
    { "text": "A grid drawn at fixed values of $\\log_2 |f|$ and $\\arg f$ would crowd together near a zero and thin out far from one. To space the lines evenly on the screen, each pixel needs to know how fast those two quantities change across it. Both change by $|g'/g|$ for each unit of distance, and `px` is the width of a pixel in the plot's units, so `rate` is their change over one pixel. Here `g` is the function that was passed: `g(w)` calls it, and `diff(g)` is its derivative, a function too, which `at` calls." },
    { "value": "at(h, w) := h(w)" },
    { "value": "px := (view(1, 0)[0] - view(0, 0)[0]) / @width" },
    { "value": "rate(g, w) := abs(at(diff(g), w) / g(w)) * px" },
    { "text": "A quantity that changes by $g$ per pixel gets lines at the multiples of a step $h = 6^k$, each octave six times as coarse as the one before. The lines of one step are $h/g$ pixels apart, and `octave` is the exponent that puts them 40 pixels apart. That exponent changes from place to place, and rounding it would make the grid jump. So the picture is a sum over `N` octaves, with steps $6^{\\lfloor s \\rfloor}, 6^{\\lfloor s \\rfloor + 1}, \\ldots$. The finest is weighted by how far $s$ is below the next whole number and the coarsest by how far it is above the last one. As you zoom, the finest lines fade in about 7 pixels apart while the coarsest fade out, and nothing jumps." },
    { "value": "N := 5", "slider": { "min": 2, "max": 8, "step": 1 } },
    { "value": "octave(g) := log(40 * g) / log(6)" },
    { "value": "weight(k, r) := if(k == 0, 1 - r, if(k == N - 1, r, 1)) / (N - 1)" },
    { "text": "Each octave contributes two things. Its line is a pixel wide, centered on a multiple of $h$. Its band is a ramp that climbs from one line to the next and drops back at the line, which is what gives the picture its relief." },
    { "value": "off(t) := abs(fract(t - 0.5) - 0.5)" },
    { "value": "stripe(v, g, h) := clamp(2 * off(v / h) * h / g - 0.5, 0, 1)" },
    { "value": "ramp(t) := 0.5 + 0.5 * (2 * t - 1)^2 * sign(2 * t - 1)" },
    { "value": "band(v, g, h) := 0.5 + (ramp(fract(v / h)) - 0.5) * min(1, 1.5 * off(v / h) * h / g)" },
    { "value": "lines(v, g, s) := sum(weight(k, s - floor(s)) * stripe(v, g, 6^(floor(s) + k)), k in 0..N-1)" },
    { "value": "bands(v, g, s) := sum(weight(k, s - floor(s)) * band(v, g, 6^(floor(s) + k)), k in 0..N-1)" },
    { "text": "The two quantities are $\\log_2 |f|$ and $\\arg f$ in turns. The argument jumps by a whole turn across its branch cut, so its coarsest step is capped at one turn, where the jump lands on a line. The bands move the hue's lightness up and down in Oklab, which leaves the hue alone, and each family's lines darken it by a tenth." },
    { "value": "mag(w) := log2(abs(w))" },
    { "value": "turns(w) := arg(w) / (2 * pi)" },
    { "value": "relief(w, g) := bands(-mag(w), g / log(2), octave(g / log(2))) - bands(turns(w), g / (2 * pi), min(octave(g / (2 * pi)), 1 - N))" },
    { "value": "ink(w, g) := (0.9 + 0.1 * lines(mag(w), g / log(2), octave(g / log(2)))) * (0.9 + 0.1 * lines(turns(w), g / (2 * pi), min(octave(g / (2 * pi)), 1 - N)))" },
    { "text": "Near a simple zero or pole, $|g/g'|$ is the distance to it, so `near` counts the octaves between that distance and a twentieth of the view's diagonal. The color fades toward black at a zero, where $|g| < 1$, and toward white at a pole." },
    { "value": "R := 0.05 * sqrt((view(1, 0)[0] - view(0, 0)[0])^2 + (view(0, 1)[1] - view(0, 0)[1])^2)" },
    { "value": "near(g) := log2(R * g / px)" },
    { "value": "fade(m) := atan((max(m, 0) / 3)^2) / pi" },
    { "value": "shaded(w, g) := lighten(hue(w), 0.08 * relief(w, g))" },
    { "value": "faded(w, g) := interpolateOklab(shaded(w, g), if(abs(w) < 1, 'black', 'white'), fade(near(g)))" },
    { "value": "paint(w, g) := interpolateOklab('black', faded(w, g), ink(w, g))" },
    { "text": "`domain` puts it together for any function `g` of a complex number. A fill reads `z`, the point of the plane under each pixel, so the formula is computed once for every pixel inside the shape: the polygon passes `G`, and the disc passes `T`." },
    { "value": "domain(g, w) := paint(g(w), rate(g, w))" },
    { "value": "[A, B, M]", "display": { "point-color": "#1f77b4" } },
    {
      "value": "tex(['A \\mapsto 0', 'B \\mapsto \\infty', 'M \\mapsto 1'], [A, B, M])",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -12],
        "text-size": 24,
        "text-halo-width": 2,
        "text-halo-color": "#00000099",
        "text-color": "white"
      }
    },
    { "value": "c", "display": { "point-color": "#8a8f99" } },
    {
      "value": "polygon([ (2.9, -0.8) + 8.5 * (sin(2 * pi * k / 7), cos(2 * pi * k / 7)) : k in 1..7 ])",
      "display": {
        "polygon-fill-color": "domain(G, z)",
        "polygon-line-width": 2,
        "polygon-line-color": "#8a8f99"
      }
    },
    {
      "value": "circle(c, 2.5)",
      "display": {
        "circle-fill-color": "domain(T, z)",
        "circle-fill-opacity": 1,
        "circle-line-width": 2,
        "circle-line-color": "#8a8f99"
      }
    }
  ]
}
```
