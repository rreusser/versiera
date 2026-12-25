---
tags: [scalar-field, sums, drawings, points, tex, sliders, 2d]
order: 156.345
section: physics
see: [color-fields, drawings, points]
---

```json
{
  "view": { "x-range": [-48, 48], "y-range": [-45, 27], "aspect": 1 },
  "style": {
    "grid-major-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false,
    "background": "black"
  },
  "cells": [
    { "text": "# A solar eclipse\n\nThis is the Sun in the sky, with the Moon crossing it. Drag the Moon, the gray handle, across. When it covers the Sun completely the daylight goes out and the corona appears. Then slide the Moon out to its farthest and drag again. Now its disk is too small, and a ring of Sun is left." },
    { "value": "distance := 360000", "slider": { "min": 356500, "max": 406700, "step": 100 } },
    { "value": "M", "display": { "point-color": "#9a9a9a", "point-drags": ["X"] } },
    {
      "folder": "Name of the eclipse",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\text{total eclipse}', view(0, 1))",
          "display": {
            "text-size": 20,
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-color": "#ffffff",
            "visible": "gap + sun <= moon"
          }
        },
        {
          "value": "tex('\\text{annular eclipse}', view(0, 1))",
          "display": {
            "text-size": 20,
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-color": "#ffffff",
            "visible": "gap + moon <= sun"
          }
        },
        {
          "value": "tex('\\text{partial eclipse}', view(0, 1))",
          "display": {
            "text-size": 20,
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-color": "#ffffff",
            "visible": "gap + sun > moon && gap + moon > sun && gap < sun + moon"
          }
        }
      ]
    },
    { "text": "The Sun is about 400 times wider than the Moon and about 400 times farther, so the two disks are nearly the same size in the sky. The Moon's orbit is an ellipse. At its nearest, 356,500 km, its disk is 33.5′ (arcminutes) across, and at its farthest, 406,700 km, 29.4′ ([Moon fact sheet](https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html)). The Sun's is 32.0′, which the Moon matches at 373,600 km. These are the sizes seen from the Earth's center, with the Sun at its mean distance." },
    { "value": "moon := asin(1737.4 / distance) * 10800 / pi" },
    { "value": "sun := asin(695700 / 149597871) * 10800 / pi" },
    {
      "value": "tex('\\text{Moon } ${2 * moon}^\\prime', (X, Y + moon / 2))",
      "display": { "text-size": 16, "text-digits": 3, "text-color": "#9a9a9a" }
    },
    {
      "value": "tex('\\text{Sun } ${2 * sun}^\\prime', (0, -sun))",
      "display": {
        "text-size": 16,
        "text-anchor": "top",
        "text-offset": [0, 6],
        "text-digits": 3,
        "text-color": "#ffd166",
        "visible": "gap + sun > moon"
      }
    },
    { "text": "The Sun is dimmer toward its edge, so the daylight is added up over 40 rings, each of one brightness, less the part of each ring under the Moon. [An exoplanet transit](/examples/exoplanet-transit) explains the sum." },
    { "value": "p := moon / sun" },
    { "value": "lit(mu) := 1 - 0.4 * (1 - mu) - 0.26 * (1 - mu)^2" },
    { "value": "ring(k) := sqrt(1.000001 - (1 - k / 40)^2)" },
    { "value": "A(r, d) := r^2 * acos(clamp((d^2 + r^2 - p^2) / (2 * d * r), -1, 1)) + p^2 * acos(clamp((d^2 + p^2 - r^2) / (2 * d * p), -1, 1)) - sqrt(max(0, (p + r - d) * (d + r - p) * (d - r + p) * (d + r + p))) / 2" },
    { "value": "rings(d) := sum(lit(1 - (k - 0.5) / 40) * (pi * (ring(k)^2 - ring(k - 1)^2) - A(ring(k), d) + A(ring(k - 1), d)), k in 1..40)" },
    { "value": "light(s) := max(0, rings(max(0.000001, abs((s, Y)) / sun)) / rings(4))" },
    { "text": "The yellow curve is that daylight as the Moon crosses, from all of it at the top to none at the gray line. It touches the line only in a total eclipse." },
    { "value": "L(f) := -42 + 16 * f" },
    {
      "value": "tex('${100 * light(X)}\\% \\text{ of daylight}', (X, L(light(X))))",
      "display": {
        "text-size": 16,
        "text-anchor": "bottom",
        "text-offset": [0, -10],
        "text-digits": 3,
        "text-halo-width": 4,
        "text-color": "#ffd166"
      }
    },
    { "value": "(X, L(light(X)))", "display": { "point-size": 9, "point-color": "#ffd166", "point-draggable": false } },
    { "value": "{ (s, L(light(s))) : -48 <= s <= 48 }", "display": { "line-color": "#ffd166", "line-width": 2.5 } },
    { "value": "segment((-48, L(0)), (48, L(0)))", "display": { "line-color": "#6a6a6a", "line-width": 1 } },
    { "text": "The corona is the Sun's thin outer atmosphere. It is far fainter than the disk, so it is drawn only when the Moon hides the whole Sun. Its shape here is a sketch and does not come from a model." },
    { "value": "M := (X, Y)" },
    { "value": "gap := abs(M)" },
    {
      "value": "circle(M, moon)",
      "display": {
        "circle-line-color": "#333333",
        "circle-line-width": 1,
        "circle-fill-color": "#000000",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "if(abs((x, y)) < sun, lit(sqrt(1 - (abs((x, y)) / sun)^2)))",
      "display": {
        "scalar-field-color": "interpolateOklab(color('#ff9a1f'), color('#fff3d0'), normalize(@value, 0.34, 1))",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    {
      "value": "if(abs((x, y)) >= sun, 0.55 * (sun / abs((x, y)))^6 + 0.4 * exp(-1.1 * log((x^2 + 2.5 * y^2) / sun^2)))",
      "display": {
        "scalar-field-color": "interpolateOklab(color('black'), color('#eef3ff'), @value * clamp((moon - sun - gap) / 0.15, 0, 1))",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "text": "Slide `distance` past 373,600 km and the best eclipse is a ring. [Laser ranging](https://www.nasa.gov/missions/lro/laser-beams-reflected-between-earth-and-moon-boost-science/) finds the Moon receding 3.8 cm a year, so in about 600 million years [the last total eclipse](https://www.space.com/37627-total-solar-eclipse-earth-moon-alignment-future.html) will have happened." },
    { "value": "X := 0", "slider": { "min": -46, "max": 46 } },
    { "value": "Y := 0", "slider": { "min": -30, "max": 30 } }
  ]
}
```
