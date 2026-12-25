---
tags: [flow, drawings, sets, points, tex, sliders, 2d]
order: 156.2
section: physics
see: [trajectories, points, drawings]
---

```json
{
  "view": { "x-range": [-200, 200], "y-range": [-161, 161], "aspect": 1 },
  "style": { "grid-major-visible": false, "background": "black", "axis-label-x": "fm", "axis-label-y": "fm" },
  "cells": [
    { "text": "# How the atomic nucleus was found\n\nAlpha particles fly in from the left past one gold nucleus, drawn to scale, and its charge pushes each one aside. A path's color is how far it ends up turned: blue for hardly at all, red for straight back. Slide `R` to spread the same charge over a bigger ball, and drag the orange point to aim one alpha." },
    { "value": "R := 7.3", "slider": { "min": 7.3, "max": 120 } },
    { "value": "(R, 0)" },
    { "text": "In 1909 [Geiger and Marsden](https://doi.org/10.1098/rspa.1909.0054), in Rutherford's laboratory, saw about 1 alpha in 8000 bounce back off a metal foil. Rutherford said later it was as if \"you fired a 15-inch shell at a piece of tissue paper\" and it came back and hit you ([the experiments](https://en.wikipedia.org/wiki/Rutherford_scattering_experiments)). In Thomson's atom the charge fills the whole atom, a ball 144,000 fm in radius, far beyond this slider. Such a ball turns no alpha by more than about 0.01°.\n\nThe readouts compare the aimed alpha's turn with the turn a point charge would give. At `R` = 7.3 they agree. No alpha gets within 29.5 fm, so the experiment says only that the charge is smaller than that. Past `R` = 44 even a head-on alpha goes straight through." },
    { "value": "(-190, b)", "display": { "point-drags": ["b"], "point-color": "#ef9b4d" } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\text{turned } ${turn}^\\circ', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-size": 20,
            "text-halo-width": 5,
            "text-halo-color": "#000000",
            "text-digits": 3,
            "text-color": "#ffffff"
          }
        },
        {
          "value": "tex('\\text{a point charge would give } ${2 * atan(d / (2 * abs(b))) * 180 / pi}^\\circ', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [12, 42],
            "text-size": 20,
            "text-halo-width": 5,
            "text-halo-color": "#000000",
            "text-digits": 3,
            "text-color": "#9a9a9a"
          }
        },
        {
          "value": "tex('\\text{gold nucleus, } 7.3\\text{ fm}', (0, -R))",
          "display": {
            "text-anchor": "top",
            "text-offset": [0, 8],
            "text-size": 16,
            "text-halo-width": 5,
            "text-halo-color": "#000000",
            "text-color": "#e9c46a",
            "visible": "R < 7.5"
          }
        },
        {
          "value": "tex('\\text{the same charge in a ball of } ${R}\\text{ fm}', (0, -R))",
          "display": {
            "text-anchor": "top",
            "text-offset": [0, 8],
            "text-size": 16,
            "text-halo-width": 5,
            "text-halo-color": "#000000",
            "text-digits": 3,
            "text-color": "#e9c46a",
            "visible": "R >= 7.5"
          }
        },
        {
          "value": "tex('\\alpha\\text{ particles, 7.7 MeV}', view(0, 0))",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [12, -12],
            "text-size": 16,
            "text-halo-width": 5,
            "text-halo-color": "#000000",
            "text-color": "#9a9a9a"
          }
        }
      ]
    },
    { "text": "Outside the charge the push falls as $1/r^2$. Inside a uniform ball it falls in proportion to $r$, to nothing at the center. `flow` follows each alpha through that force. Around a point charge the path is a hyperbola, turned by [Rutherford's](https://doi.org/10.1080/14786440508637080) angle\n\n$$\\tan\\frac{\\theta}{2} = \\frac{d}{2b},$$\n\nwhere $b$ is how far off center the alpha is aimed and $d$ is where a head-on one stops, 29.5 fm at 7.7 MeV. Electrons and the nucleus's recoil are left out." },
    { "value": "d := 2 * 79 * 1.44 / 7.7" },
    { "value": "push(X, Y) := d / (2 * max(abs((X, Y)), R)^3)" },
    { "value": "F(X, Y, U, V) := (U, V, X * push(X, Y), Y * push(X, Y))" },
    { "text": "Each alpha starts 3000 fm to the left, where the charge has already slowed it a little. Its speed far away is 1." },
    { "value": "v0(c) := sqrt(1 - d / sqrt(3000^2 + c^2))" },
    { "value": "start(c) := (-3000, c / v0(c), v0(c), 0)" },
    { "value": "heading(s) := abs(atan2(s[3], s[2])) / pi" },
    { "value": "bend(c) := heading(flow(F, start(c), 6600))" },
    { "value": "turn := 180 * bend(b)" },
    { "value": "bends := [ bend(10 * k) : k in -14..14 ]" },
    {
      "value": "{ (s[0], s[1]) : 0 <= t <= 6600, s := flow(F, start(b), t) }",
      "display": { "line-color": "#ffffff", "line-width": 3 }
    },
    {
      "value": "circle((0, 0), R)",
      "display": {
        "circle-line-color": "#e9c46a",
        "circle-line-width": 1.5,
        "circle-fill-color": "#e9c46a",
        "circle-fill-opacity": "0.12 + 0.88 * (7.3 / R)^2"
      }
    },
    {
      "value": "{ (s[0], s[1]) : k in -14..14, 0 <= t <= 6600, s := flow(F, start(10 * k), t) }",
      "display": {
        "line-color": "oklch(0.7, 0.1 + 0.16 * sqrt(bends[k + 14]), 245 + 145 * bends[k + 14]^0.75)",
        "line-width": 1.5
      }
    },
    { "value": "b := 12", "slider": { "min": -140, "max": 140 } }
  ]
}
```
