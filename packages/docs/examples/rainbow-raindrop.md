---
tags: [drawings, sets, points, tex, sliders, checkbox, 2d]
order: 156.05
section: physics
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-4, 1.4], "y-range": [-3.7, 1.5], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false,
    "background": "#10141f"
  },
  "cells": [
    { "text": "# The rainbow in a raindrop\n\nSunlight comes in from the left and meets a round raindrop. Each ray bends as it enters, reflects off the back, and bends again as it leaves. Drag the blue handle away from the middle of the drop. The outgoing ray swings down, slows, stops at about 42° and turns back. Rays pile up where it stops, and that crowded edge is the rainbow.\n\nTurn on `second` for the second rainbow, the fainter one outside the first. The first fades back while it is on." },
    { "value": "h := 0.86", "slider": { "min": 0, "max": 0.99 } },
    { "value": "second := false", "checkbox": true },
    { "text": "Water bends violet light more than red, so one white ray leaves as a fan. `n(j)` is the refractive index of water for color `j`, from red to violet." },
    { "value": "hue := color(['#ff3b30', '#ff9500', '#ffe14d', '#3ddc68', '#3aa0ff', '#a45cff'])" },
    { "value": "n(j) := 1.331 + 0.0026 * j" },
    { "text": "A ray at height $h$ meets the drop at the angle $\\alpha = \\arcsin h$ and goes on inside at $\\beta = \\arcsin(h/n)$. Every point it touches is on the circle, and each crossing of the drop moves it around by $\\pi - 2\\beta$. `hit(k, h, n)` is the point after `k` crossings." },
    { "value": "beta(h, n) := asin(h / n)" },
    { "value": "hit(k, h, n) := exp(i * (pi - asin(h) - k * (pi - 2 * beta(h, n))))" },
    { "text": "The ray leaves at the angle $D = 4\\beta - 2\\alpha$ below the line back to the Sun." },
    { "value": "D(h, n) := 4 * beta(h, n) - 2 * asin(h)" },
    { "value": "away(h, n, s) := hit(2, h, n) - s * exp(i * D(h, n))" },
    {
      "value": "(-2.6, h)",
      "display": { "point-color": "#3aa0ff", "point-drags": ["h"], "point-opacity": "if(second, 0.35, 1)" }
    },
    { "value": "(-2.6, -h2)", "display": { "point-color": "#ff9500", "point-drags": ["h2"], "visible": "second" } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('D = ${D(h, n(0)) * 180 / pi}^\\\\circ \\\\text{ for red, } ${D(h, n(5)) * 180 / pi}^\\\\circ \\\\text{ for violet}', view(1, 0))",
          "display": {
            "text-anchor": "bottom-right",
            "text-offset": [-16, -14],
            "text-size": 18,
            "text-digits": 3,
            "text-color": "#8ecbff",
            "text-opacity": "if(second, 0.35, 1)",
            "text-halo-width": 5,
            "text-halo-color": "#10141f"
          }
        },
        {
          "value": "tex('D_2 = ${D2(h2, n(0)) * 180 / pi}^\\\\circ \\\\text{ for red, } ${D2(h2, n(5)) * 180 / pi}^\\\\circ \\\\text{ for violet}', view(1, 0))",
          "display": {
            "text-anchor": "bottom-right",
            "text-offset": [-16, -42],
            "text-size": 18,
            "text-digits": 3,
            "text-color": "#ffb347",
            "visible": "second",
            "text-halo-width": 5,
            "text-halo-color": "#10141f"
          }
        },
        {
          "value": "tex('\\\\text{sunlight}', (-3.85, 1.12))",
          "display": { "text-anchor": "left", "text-size": 16, "text-color": "#d8d2bd", "text-halo-width": 0 }
        },
        {
          "value": "tex('\\\\text{first bow}', away(hb, n(2), 3) + 0.25)",
          "display": {
            "text-anchor": "left",
            "text-size": 16,
            "text-color": "#d8d2bd",
            "text-opacity": "if(second, 0.35, 1)",
            "text-halo-width": 5,
            "text-halo-color": "#10141f"
          }
        },
        {
          "value": "tex('\\\\text{second bow}', away2(hb2, n(2), 2.6) - 0.25)",
          "display": {
            "text-anchor": "right",
            "text-size": 16,
            "text-color": "#d8d2bd",
            "visible": "second",
            "text-halo-width": 5,
            "text-halo-color": "#10141f"
          }
        }
      ]
    },
    {
      "value": "{ away(h, n(0), 0) - 0.8 * exp(i * u * D(h, n(0))) : 0 <= u <= 1 }",
      "display": { "line-color": "#ff6b61", "line-width": 1.5, "line-opacity": "fade" }
    },
    {
      "value": "segment(away(h, n(0), 0), away(h, n(0), 0) - 1.4)",
      "display": { "line-color": "#d8d2bd", "line-width": 1.5, "line-dash": "dashed", "line-opacity": "fade" }
    },
    {
      "value": "{ segment(away(h, n(j), 0), away(h, n(j), 7)) : j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 2.5, "line-opacity": "fade" }
    },
    {
      "value": "{ segment(hit(k, h, n(j)), hit(k + 1, h, n(j))) : k in 0..1, j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 2, "line-opacity": "fade" }
    },
    {
      "value": "{ segment(away2(h2, n(j), 0), away2(h2, n(j), 7)) : j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 2, "visible": "second" }
    },
    {
      "value": "{ segment(low(k, h2, n(j)), low(k + 1, h2, n(j))) : k in 0..2, j in 0..5 }",
      "display": { "line-color": "hue[j]", "line-width": 1.5, "visible": "second" }
    },
    {
      "value": "segment((-5, h), hit(0, h, 1.33))",
      "display": { "line-color": "#ffffff", "line-width": 3, "line-opacity": "fade" }
    },
    {
      "value": "segment((-5, -h2), low(0, h2, 1.33))",
      "display": { "line-color": "#ffffff", "line-width": 3, "visible": "second" }
    },
    { "text": "The pale rays are evenly spaced as they arrive. The angle $D$ is greatest where $\\cos\\alpha = \\sqrt{(n^2 - 1)/3}$, at the height `hb`. Near a greatest value $D$ hardly changes, so a wide band of incoming rays leaves in almost one direction." },
    { "value": "hb := sqrt((4 - n(2)^2) / 3)" },
    { "value": "M := 50" },
    { "value": "fade := if(second, 0.12, 1)" },
    {
      "value": "{ segment(away((k - 0.5) / M, n(2), 0), away((k - 0.5) / M, n(2), 7)) : k in 1..M }",
      "display": { "line-color": "#ffe9a8", "line-width": 1, "line-opacity": "0.6 * fade" }
    },
    {
      "value": "{ segment(hit(q, (k - 0.5) / M, n(2)), hit(q + 1, (k - 0.5) / M, n(2))) : q in 0..1, k in 1..M }",
      "display": { "line-color": "#ffe9a8", "line-width": 1, "line-opacity": "0.3 * fade" }
    },
    {
      "value": "{ segment((-5, (k - 0.5) / M), hit(0, (k - 0.5) / M, 1.33)) : k in 1..M }",
      "display": { "line-color": "#ffe9a8", "line-width": 1, "line-opacity": "0.35 * fade" }
    },
    {
      "value": "{ segment(away2((k - 0.5) / M, n(2), 0), away2((k - 0.5) / M, n(2), 7)) : k in 26..M }",
      "display": { "line-color": "#ffb347", "line-width": 1, "line-opacity": 0.6, "visible": "second" }
    },
    {
      "value": "{ segment((-5, -(k - 0.5) / M), low(0, (k - 0.5) / M, 1.33)) : k in 26..M }",
      "display": { "line-color": "#ffb347", "line-width": 1, "line-opacity": 0.35, "visible": "second" }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "#8ecbff",
        "circle-line-width": 2,
        "circle-fill-color": "#2f6da8",
        "circle-fill-opacity": 0.35
      }
    },
    { "text": "The limit is 42.4° for red and 40.5° for violet. A drop shows you its red light when it stands 42.4° from the point opposite the Sun, and all such drops lie on a circle around that point. Red is the outer edge." },
    { "text": "The second rainbow is light that bounces twice before it leaves. To reach you it enters the lower half of the drop, crosses it three times and comes out on the side facing the Sun, above the middle. `low` is `hit` upside down, and the angle is now $D_2 = \\pi + 2\\alpha - 6\\beta$. Drag the orange handle to move this ray." },
    { "value": "h2 := 0.95", "slider": { "min": 0.5, "max": 0.99 } },
    { "value": "low(k, h, n) := conj(hit(k, h, n))" },
    { "value": "D2(h, n) := pi + 2 * asin(h) - 6 * beta(h, n)" },
    { "value": "away2(h, n, s) := low(3, h, n) - s * exp(i * D2(h, n))" },
    { "value": "hb2 := sqrt((9 - n(2)^2) / 8)" },
    { "text": "This angle has a least value, 50.4° for red and 53.7° for violet. So the second bow is higher in the sky, and its colors run the other way, with red inside. It is fainter, because light escapes at every bounce. Neither path sends light between 42.4° and 50.4°, and the sky between the bows is darker there. This is *Alexander's band*. Descartes traced both bows by hand in 1637." }
  ]
}
```
