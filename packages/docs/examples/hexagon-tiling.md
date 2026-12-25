---
tags: [polygon, color, complex, iterate, animation, sliders, 2d]
order: 156.205
section: geometry
see: [color, drawings]
draft: true
---

```json
{
  "view": {
    "x-range": [-10.49306625577812, 10.49306625577812],
    "y-range": [-10.181391020457976, 10.181391020457976],
    "aspect": 1,
    "time-range": [0, 5],
    "time-loop": true
  },
  "cells": [
    {
      "text": "# Hexagon tilings\n\nTwo kinds of hexagon cover the plane, and they go on doing so while their shapes change. At $A = 120^\\circ$ every tile is a regular hexagon."
    },
    { "value": "degrees := 128 - 24 * cos(2 * pi * @time / 5)" },
    {
      "value": "tex('A = ${round(degrees)}^\\circ', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [38, -12],
        "text-size": 20,
        "text-color": "#17296b",
        "text-halo-width": 0
      }
    },
    {
      "value": "polygon(view(0, 0), view(1, 0), view(1, 1), view(0, 1))",
      "display": {
        "polygon-fill-color": "print(z)",
        "polygon-fill-opacity": 1,
        "polygon-line-width": 0
      }
    },
    {
      "text": "**The tiles.** Five sides of each hexagon have length 1, and only the sixth is different. `B` and `O` list the angles of the pink and the blue one, starting next to the odd side. Three tiles meet at every corner, where their angles add up to a full turn. That leaves the angle `A` and two unknowns, `p` and `q`."
    },
    { "value": "A := degrees * pi / 180" },
    { "value": "B := [A, 2 * pi - 2 * A, q, (3 * A + p) / 2 - q, 2 * pi - (A + 3 * p) / 2, p]" },
    {
      "value": "O := [pi - B[4] / 2, 2 * pi - 2 * p, 2 * pi - B[4] - 2 * A + q, pi - q / 2, 2 * A - q, pi - B[3] / 2]"
    },
    {
      "text": "**Closing them up.** A walk around a hexagon has to end where it began. For the pink tile that gives `q` from `p`, and for the blue one it is the equation $\\mathrm{gap}(p) = 0$, solved by a few steps of Newton's method."
    },
    { "value": "Q(p) := A + asin(sin((A + p) / 2) + sin(p) - 2 * sin(A))" },
    {
      "value": "gap(p) := sin((A + 3 * p) / 4) + sin((5 * p - A) / 4) - sin((5 * A - p) / 4 - Q(p)) - sin((5 * A - p) / 4 - Q(p) / 2) - sin((3 * A + p) / 4 - Q(p) / 2)"
    },
    { "value": "newton(p) := p - 0.0001 * gap(p) / (gap(p + 0.0001) - gap(p))" },
    { "value": "p := iterate(newton, 2 * pi / 3 + max(0, 0.4 * A - 0.8 * pi / 3), 6)" },
    { "value": "q := Q(p)" },
    {
      "text": "**In pairs.** Two tiles that share an odd side are mirror images in it. So `inside(w, h, s)` folds the plane along that side, with `abs(re(w))`, and takes the distance to the nearest side of one hexagon `h`. It is positive in the right tile of the pair when `s` is 1, and in the left one when `s` is -1."
    },
    {
      "value": "walk(a, k) := sum(exp(i * ((n - 0.5) * pi - sum(a[j], j in 0..n - 1))), n in 1..k)"
    },
    { "value": "b := [walk(B, k) - walk(B, 5) / 2 : k in 0..5]" },
    { "value": "o := [walk(O, k) - walk(O, 5) / 2 : k in 0..5]" },
    {
      "value": "inside(w, h, s) := min(s * re(w), min([im(conj(h[k] - h[k - 1]) * (abs(re(w)) + i * im(w) - h[k - 1])) : k in 1..5]))"
    },
    {
      "text": "**Without end.** The pattern repeats in a rectangle of `W` by `H`. Half a turn about the origin leaves it alone, and so does `glide`, a reflection followed by a slide. Together they make every tile from one pink pair and one blue pair. No tile is listed: each pixel is moved into the one rectangle around a pair, and the question is only whether it lands inside."
    },
    { "value": "wrap(w) := w - W * round(re(w) / W) - i * H * round(im(w) / H)" },
    { "value": "glide(w) := conj(w) + (W + i * H) / 2" },
    {
      "value": "pink(w, s) := max([inside(wrap(t * v - cb) * conj(ub), b, s) : t in [-1, 1], v in [w, glide(w)]])"
    },
    {
      "value": "blue(w, s) := max([inside(wrap(t * v - co) * conj(uo), o, s) : t in [-1, 1], v in [w, glide(w)]])"
    },
    {
      "text": "**The print.** The picture is printed as a Risograph would, in three passes over cream paper: pink, blue, then navy for the outlines. The first two plates sit a little off, so a sliver of paper shows on one side of a tile and the inks overlap on the other. One tile of each pair is a screen of dots."
    },
    { "value": "slip := 1.6", "slider": { "min": 0, "max": 8 } },
    { "value": "plate(solid, dotted, w) := margin(w) * max(full(solid), full(dotted) * dots(w))" },
    { "value": "pinks(w) := plate(pink(place(w), -1), pink(place(w), 1), w)" },
    { "value": "blues(w) := plate(blue(place(w), -1), blue(place(w), 1), w)" },
    {
      "value": "outline(w) := margin(w) * clamp(1.25 - max([pink(place(w), 1), pink(place(w), -1), blue(place(w), 1), blue(place(w), -1)]) / pixel, 0, 1)"
    },
    {
      "value": "print(w) := passes(pinks(w + slip * px * (1 + 0.6i)) * worn(w), blues(w - slip * px * (1 + 0.6i)) * worn(w + 90 * px), outline(w) * (0.6 + 0.4 * worn(w)), w)"
    },
    {
      "value": "passes(P, B, L, w) := interpolateOklab(interpolateOklab(interpolateOklab(sheet(w), '#f95da6', P), interpolateOklab('#1b80b2', '#1d2a7a', P), B), '#17296b', L)"
    },
    {
      "folder": "Paper and ink",
      "cells": [
        {
          "text": "Everything here is measured in pixels of the screen, so the dots and the grain keep their size at any zoom."
        },
        { "value": "px := (view(1, 0)[0] - view(0, 0)[0]) / @width" },
        { "value": "pixel := px * abs(u)" },
        { "value": "full(d) := clamp(d / pixel + 0.5, 0, 1)" },
        { "value": "dots(w) := clamp(6 * abs(cell(w * exp(0.15i) / px / 5)) - 1.45, 0, 1)" },
        { "value": "cell(w) := fract(re(w)) - 0.5 + i * (fract(im(w)) - 0.5)" },
        { "value": "corner := view(1, 1)[0] + i * view(1, 1)[1]" },
        { "value": "middle := (corner + view(0, 0)[0] + i * view(0, 0)[1]) / 2" },
        {
          "value": "margin(w) := clamp(min(re(corner - middle) - abs(re(w - middle)), im(corner - middle) - abs(im(w - middle))) / px - 42, 0, 1)"
        },
        {
          "text": "`grain` is a random number for each small square, and `mottle` blends the numbers at the corners of larger ones into soft patches."
        },
        {
          "value": "random(m, n) := fract(43.7585 * sin(12.9898 * mod(m, 256) + 78.233 * mod(n, 256)) * 97.31)"
        },
        { "value": "grain(w) := random(floor(re(w) / px), floor(im(w) / px))" },
        { "value": "ease(t) := t^2 * (3 - 2 * t)" },
        { "value": "mix(a, b, t) := a + (b - a) * t" },
        {
          "value": "soft(m, n, s, t) := mix(mix(random(m, n), random(m + 1, n), s), mix(random(m, n + 1), random(m + 1, n + 1), s), t)"
        },
        {
          "value": "mottle(w) := soft(floor(re(w)), floor(im(w)), ease(fract(re(w))), ease(fract(im(w))))"
        },
        {
          "value": "worn(w) := 1 - 0.3 * grain(w)^3 * (0.4 + 1.2 * mottle(w * exp(0.7i) / px / 45)) - 0.12 * mottle(w * exp(1.1i) / px / 60)^2"
        },
        {
          "value": "sheet(w) := interpolateOklab('#f8f4e8', '#e9e3d2', 0.35 * mottle(w * exp(0.5i) / px / 47) * mottle(w * exp(1.3i) / px / 19) + 0.2 * grain(w))"
        }
      ]
    },
    {
      "folder": "Where the pairs go",
      "collapsed": true,
      "cells": [
        {
          "text": "`cb` and `co` are the middles of the odd sides, and `ub` and `uo` the directions the pairs are turned to. A pink side has its middle at the origin and a blue one at `W / 2`, because half a turn about either point leaves the tiling alone."
        },
        { "value": "ub := exp(-i * (q - A + p) / 4)" },
        { "value": "uo := -exp(-i * q / 4)" },
        { "value": "cb := conj(b[0] + b[1]) / 2 * ub" },
        { "value": "co := cb + b[2] * ub - o[3] * uo" },
        { "value": "W := 2 * re(co + (o[1] + o[2]) / 2 * uo)" },
        { "value": "H := -4 * im(co + i * im(o[3]) * uo)" },
        {
          "text": "`place` turns the picture so that a diagonal of the rectangle stays level, and scales it so that the rectangle keeps its area."
        },
        { "value": "u := sqrt(W * H / (24 * sqrt(3))) * (W + i * H) / abs(W + i * H)" },
        { "value": "place(w) := w * u" }
      ]
    }
  ],
  "style": {
    "frame-visible": false,
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  }
}
```
