---
tags: [drawings, sets, parametric, sliders, 2d]
order: 156.1
section: geometry
see: [drawings]
---

```json
{
  "view": { "x-range": [-1.3, 1.3], "y-range": [-1.33, 1.33], "aspect": 1 },
  "cells": [
    { "text": "# The coffee-cup caustic\n\nThere are `n` nails around a circle, and a string joins nail `k` to nail `m·k`. Every string touches the dashed curve, their *envelope*. Drag `m` up by one and the envelope gains a cusp.\n\nThe strings are also light rays. A ray from a lamp on the rim of a circular mirror strikes it at angle `θ` and leaves toward `2θ`, so the reflected rays are the strings for `m = 2`. Light is brightest where they crowd together, along a curve called a *caustic*. Parallel sunlight striking at `θ` leaves toward `3θ + π`, which gives the strings for `m = 3`, a quarter turn around. That is the bright two-cusped curve on a cup of coffee in the sun." },
    { "value": "m := 2", "slider": { "min": 2, "max": 8, "step": 1 } },
    { "value": "n := 83", "slider": { "min": 5, "max": 200, "step": 1 } },
    { "text": "The envelope is the epicycloid with `m − 1` cusps. Its points are a weighted average of the two ends of each string:\n\n$$E(t) = \\frac{m\\,\\mathrm{rim}(t) + \\mathrm{rim}(mt)}{m + 1}.$$\n\nWith `m = 2` it is a cardioid, and with `m = 3` a nephroid." },
    { "value": "rim(theta) := (cos(theta), sin(theta))" },
    {
      "value": "{ (m * rim(t) + rim(m * t)) / (m + 1) : 0 <= t <= 2*pi }",
      "display": { "line-color": "#e76f51", "line-dash": "dashed", "line-width": 4, "line-halo-width": 2 }
    },
    {
      "value": "{ segment(rim(2 * pi * k / n), rim(2 * pi * m * k / n)) : k in 0..n - 1 }",
      "display": { "line-opacity": 0.45, "line-width": 1 }
    },
    { "value": "circle((0, 0), 1)", "display": { "circle-line-color": "#8a8a8a" } },
    { "text": "The readout `L` is the total length of string. A chord across an angle `θ` is `2 sin(θ/2)` long, and string `k` spans `(m − 1)k` nails. David Richeson (*How much string to string a cardioid?*, 2023) noticed that when `m − 1` and `n` share no factor, these spans are the numbers `1` to `n − 1` in another order. The lengths then add up, by Lagrange's identity, to\n\n$$L = 2\\cot\\frac{\\pi}{2n},$$\n\nwhatever `m` is. A cardioid and a nephroid on the same nails take the same string. If `n` shares a factor with `m − 1`, the readout turns red. With many nails the sum is still close, but with few it is not. Try `m = 5` and `n = 8`, where it is a fifth short.\n\nWith `m = 2` and `n = 83` the string can run from nail to nail, 1, 2, 4, 8, …, as one piece. In a circle 5 cm across it is about 264 cm long." },
    { "value": "L := sum(2 * abs(sin(pi * (m - 1) * k / n)), k in 0..n - 1)" },
    { "value": "holds := gcd(m - 1, n) == 1" },
    {
      "value": "tex('L = ${L} = 2\\\\cot\\\\tfrac{\\\\pi}{2n}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 18,
        "text-digits": 5,
        "visible": "holds"
      }
    },
    {
      "value": "tex('L = ${L},\\\\quad 2\\\\cot\\\\tfrac{\\\\pi}{2n} = ${2 / tan(pi / (2 * n))}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 18,
        "text-digits": 5,
        "text-color": "#e76f51",
        "visible": "!holds"
      }
    }
  ]
}
```
