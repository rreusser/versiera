---
tags: [parametric, complex, drawings, points, tex, sliders, animation, 2d]
order: 155.72
section: physics
see: [points, drawings, iterate]
---

```json
{
  "view": { "x-range": [-21, 36], "y-range": [-21, 21.75], "aspect": 1 },
  "style": {
    "background": "black",
    "grid-major-visible": false,
    "axis-label-x": "along Jupiter's orbit ($10^5$ km)",
    "axis-label-y": "toward the Sun ($10^5$ km)"
  },
  "cells": [
    { "text": "# A gravity assist\n\nThis is Voyager 1 passing Jupiter on 5 March 1979, seen from the Sun. Jupiter moves right at 12.8 km/s. The craft swings behind it and leaves almost twice as fast, with no fuel burned. Drag the yellow aim point to pass closer, wider, or ahead of the planet. The clock `hours` loops through the sixty hours round closest approach. Dots are 3 hours apart." },
    { "value": "aim := 9.4", "slider": { "min": -20, "max": 20 } },
    { "value": "hours := mod(6 * @time, 60) - 30" },
    { "text": "The readouts are speeds seen from the Sun: long before the flyby, long after, and now. With Voyager 1's aim they match [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/): 12.6 km/s in, 23.3 out, and 36 at closest approach, 349,000 km from Jupiter's center." },
    { "value": "aim * behind", "display": { "point-color": "#ffd166", "point-drags": ["aim"] } },
    {
      "folder": "Readouts",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\text{aim point}', aim * behind)",
          "display": {
            "text-anchor": "bottom",
            "text-offset": [0, -11],
            "text-size": 15,
            "text-color": "#ffd166",
            "text-halo-width": 3
          }
        },
        {
          "value": "tex('\\text{speed gained: } ${vout - vin} \\text{ km/s}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [14, 12],
            "text-size": 20,
            "text-digits": 3,
            "text-color": "#ffd166",
            "visible": "!hit"
          }
        },
        {
          "value": "tex('\\text{hits Jupiter}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [14, 12],
            "text-size": 20,
            "text-color": "#e63946",
            "visible": "hit"
          }
        },
        {
          "value": "tex('\\text{in: } ${vin} \\text{ km/s}', craft(Hof(-30)))",
          "display": {
            "text-anchor": "left",
            "text-offset": [12, 0],
            "text-size": 15,
            "text-digits": 3,
            "text-color": "#7fdcff",
            "text-halo-width": 3
          }
        },
        {
          "value": "tex('\\text{out: } ${vout} \\text{ km/s}', craft(Hof(30)))",
          "display": {
            "text-anchor": "top-right",
            "text-offset": [-4, 12],
            "text-size": 15,
            "text-digits": 3,
            "text-color": "#7fdcff",
            "text-halo-width": 3,
            "visible": "!hit"
          }
        },
        {
          "value": "tex('${abs(vel(Hof(hours)))} \\text{ km/s}', craft(Hof(hours)))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [10, 8],
            "text-size": 15,
            "text-digits": 3,
            "text-color": "#ffffff",
            "text-halo-width": 3,
            "visible": "!hit || hours < 0"
          }
        },
        {
          "value": "tex('\\text{Jupiter, 12.8 km/s}', (0.036 * V * 30, 0))",
          "display": {
            "text-anchor": "bottom-right",
            "text-offset": [0, -10],
            "text-size": 15,
            "text-color": "#d9a066",
            "text-halo-width": 3
          }
        }
      ]
    },
    { "text": "Seen from Jupiter, nothing is gained. The craft comes in at `vinf` on a hyperbola and leaves at the same speed, turned through an angle $\\delta$ that grows as it passes closer:\n\n$$\\sin\\frac{\\delta}{2} = \\frac{1}{e}, \\qquad e = \\sqrt{1 + b^2/a^2}, \\qquad a = \\frac{GM}{v_\\infty^2}.$$\n\n`aim` is $b$, the distance by which the craft would miss Jupiter's center if its path did not bend, positive behind the planet. Lengths are in $10^5$ km and speeds in km/s." },
    { "value": "V := 12.85" },
    { "value": "vinf := 10.76" },
    { "value": "GM := 1266.87" },
    { "value": "d := exp(-2.027i)" },
    { "value": "behind := -i * d" },
    { "value": "a := GM / vinf^2" },
    { "value": "ecc := sqrt(1 + aim^2 / a^2)" },
    { "value": "hyp(H) := d * (a - i * aim) / (a * ecc) * (a * (ecc - cosh(H)) + i * aim * sinh(H))" },
    { "text": "Seen from the Sun, Jupiter's velocity is added, and the craft's speed is the length of the sum. Turning the craft toward Jupiter's motion makes the sum longer, by up to twice Jupiter's speed. [Voyager 2](https://science.nasa.gov/mission/voyager/planetary-voyage) took such a boost at four planets in a row, a line-up that comes about every 175 years, and reached Neptune in 12 years instead of 30. The plot leaves out the Sun's pull and the curve of Jupiter's orbit, which change little over 60 hours." },
    { "value": "hrs(H) := a * (ecc * sinh(H) - H) / (0.036 * vinf)" },
    { "value": "craft(H) := hyp(H) + 0.036 * V * hrs(H)" },
    { "value": "vel(H) := V + vinf * d * (a - i * aim) / (a * ecc) * (i * aim * cosh(H) - a * sinh(H)) / (a * (ecc * cosh(H) - 1))" },
    { "value": "dout := -d * (a - i * aim)^2 / (a^2 + aim^2)" },
    { "value": "vin := abs(V + vinf * d)" },
    { "value": "vout := abs(V + vinf * dout)" },
    { "value": "hit := a * (ecc - 1) < 0.715" },
    { "text": "The path is brighter where the craft is faster." },
    { "value": "newton((H, M)) := (H - (ecc * sinh(H) - H - M) / (ecc * cosh(H) - 1), M)" },
    { "value": "Hof(t) := iterate(newton, (asinh(0.036 * vinf * t / (a * ecc)), 0.036 * vinf * t / a), 6)[0]" },
    {
      "value": "craft(Hof(hours))",
      "display": { "point-size": 9, "point-color": "#ffffff", "point-draggable": false, "visible": "!hit || hours < 0" }
    },
    {
      "value": "circle((0.036 * V * hours, 0), 0.715)",
      "display": {
        "circle-line-color": "#f0c9a0",
        "circle-line-width": 1,
        "circle-fill-color": "#d9a066",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "{ craft(Hof(t)) : t in -30..30..3 }",
      "display": { "point-size": 5, "point-color": "#7fdcff", "point-draggable": false, "omit": "hit && t >= 0" }
    },
    {
      "value": "{ craft(H) : Hof(-30) <= H <= Hof(30) }",
      "display": {
        "line-color": "gradient('oklab', normalize(abs(vel(H)), 5, 37), color('#1d4e89'), color('#4cc9f0'), color('#ffffff'))",
        "line-width": 3,
        "line-head": "end",
        "line-head-size": 12,
        "omit": "hit && (H > 0 || abs(hyp(H)) < 0.715)"
      }
    },
    {
      "value": "{ (0.036 * V * t, 0) : t in -30..27..3 }",
      "display": { "point-size": 5, "point-color": "#d9a066", "point-draggable": false }
    },
    {
      "value": "segment((-0.036 * V * 30, 0), (0.036 * V * 30, 0))",
      "display": { "line-color": "#d9a066", "line-width": 2, "line-head": "end", "line-head-size": 12 }
    },
    {
      "value": "segment(0, aim * behind)",
      "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-dash": "dashed" }
    },
    { "text": "The arrows at the lower left show where the speed comes from. The craft's velocity (blue) is Jupiter's (tan) plus its velocity relative to Jupiter (gray), which keeps its length and only turns, along the dashed circle:\n\n$$\\mathbf v_\\text{out} = \\mathbf V + \\mathbf v_{\\infty,\\text{out}}.$$" },
    {
      "folder": "Velocity arrows",
      "collapsed": true,
      "cells": [
        { "value": "O := -19.5 - 13.5i" },
        {
          "value": "{ tex('\\text{in}', O + 0.5 * (V + vinf * d)), tex('\\text{out}', O + 0.5 * (V + vinf * dout)) }",
          "display": {
            "text-anchor": "left",
            "text-offset": [8, 0],
            "text-size": 15,
            "text-color": "#7fdcff",
            "text-halo-width": 3
          }
        },
        {
          "value": "{ segment(O, O + 0.5 * (V + vinf * d)), segment(O, O + 0.5 * (V + vinf * dout)) }",
          "display": { "line-color": "#4cc9f0", "line-width": 2.5, "line-head": "end", "line-head-size": 10 }
        },
        {
          "value": "segment(O, O + 0.5 * V)",
          "display": { "line-color": "#d9a066", "line-width": 2.5, "line-head": "end", "line-head-size": 10 }
        },
        {
          "value": "{ segment(O + 0.5 * V, O + 0.5 * (V + vinf * d)), segment(O + 0.5 * V, O + 0.5 * (V + vinf * dout)) }",
          "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-head": "end", "line-head-size": 8 }
        },
        {
          "value": "tex('\\text{velocities}', O + 0.5 * V + 6.6i)",
          "display": { "text-size": 15, "text-color": "#bdbdbd" }
        },
        {
          "value": "circle(O + 0.5 * V, 0.5 * vinf)",
          "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 1, "circle-line-dash": "dashed" }
        }
      ]
    },
    { "text": "At the upper right is the same flyby seen from Jupiter, at 0.4 of the scale. It is a symmetric hyperbola, and the dashed line of approach passes `aim` from the center." },
    {
      "folder": "Seen from Jupiter",
      "collapsed": true,
      "cells": [
        { "value": "J := 23 + 11i" },
        {
          "value": "tex('\\text{seen from Jupiter: } ${vinf} \\text{ in, } ${vinf} \\text{ out}', J + 10.4i)",
          "display": { "text-size": 15, "text-digits": 3, "text-color": "#bdbdbd" }
        },
        {
          "value": "J + 0.4 * hyp(Hof(hours))",
          "display": {
            "point-size": 7,
            "point-color": "#ffffff",
            "point-draggable": false,
            "visible": "!hit || hours < 0"
          }
        },
        { "value": "J", "display": { "point-size": 8, "point-color": "#d9a066", "point-draggable": false } },
        {
          "value": "{ J + 0.4 * hyp(H) : Hof(-30) <= H <= Hof(30) }",
          "display": {
            "line-color": "#4cc9f0",
            "line-width": 2,
            "line-head": "end",
            "line-head-size": 10,
            "omit": "hit && H > 0"
          }
        },
        {
          "value": "{ J + 0.4 * (aim * behind + s * d) : -24 <= s <= 12 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-dash": "dashed" }
        }
      ]
    },
    { "text": "If the craft passes well ahead of Jupiter, it leaves slower. BepiColombo and Parker Solar Probe shed speed this way at Venus, to fall toward Mercury and the Sun ([ESA on gravity assists](https://www.esa.int/Enabling_Support/Operations/What_are_gravity_assists))." }
  ]
}
```
