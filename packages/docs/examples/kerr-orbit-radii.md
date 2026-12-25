---
tags: [explicit, sets, points, tex, sliders, 2d]
order: 156.34
section: physics
see: [points, drawings]
draft: true
---

```json
{
  "view": {
    "x-range": [-0.00018104810393258428, 0.9998189518960674],
    "y-range": [-0.008699081131436314, 9.491300918868564],
    "axes": ["a", "r"]
  },
  "cells": [
    {
      "text": "# Circular orbits around a spinning black hole\n\nEach curve is the radius of a special circular orbit in the equatorial plane of a black hole, plotted against the hole's spin. Without spin there is one of each. With spin each splits in two: the lower branch, marked $+$, is for orbits that turn with the hole, and the upper one, marked $-$, for orbits that turn against it. Drag any orange point sideways to set the spin, and read the radii in the corner.\n\nThe plot follows Leo C. Stein's [Kerr Calculator V2](https://duetosymmetry.com/tool/kerr-calculator-v2/), which made Fig. 1 of [Bardeen, Press and Teukolsky (1972)](https://ui.adsabs.harvard.edu/abs/1972ApJ...178..347B) interactive. The formulas are from that paper."
    },
    { "value": "spin := 0.2", "slider": { "min": 0, "max": 1 } },
    {
      "text": "Lengths are in units of the hole's mass $M$, with $G = c = 1$, and $r$ is the Boyer–Lindquist radius. The spin $a$ runs from 0 to $M$, the fastest a black hole can spin. An orbit against the spin is an orbit with the spin around a hole turning the other way, so each function takes a signed spin, and its upper branch is its value at $-a$.\n\nThe lowest curve is the event horizon, $r_+ = M + \\sqrt{M^2 - a^2}$, and the heavy shading is inside it. The lighter band up to $r = 2M$ is the ergosphere, where nothing can stand still against the rotation."
    },
    { "value": "horizon(a) := 1 + sqrt(1 - a^2)" },
    {
      "text": "On the red curves light itself circles the hole:\n\n$$r_{\\mathrm{ph}} = 2M\\left(1 + \\cos\\left(\\tfrac{2}{3}\\arccos\\left(\\mp\\frac{a}{M}\\right)\\right)\\right).$$\n\nNo circular orbit exists inside it. [Light near a spinning black hole](/examples/kerr-photon-orbits) draws the rays that skim these two orbits."
    },
    { "value": "photon(a) := 2 * (1 + cos(2 / 3 * acos(-a)))" },
    {
      "text": "The dashed curves are the marginally bound orbits, $r_{\\mathrm{mb}} = 2M \\mp a + 2\\sqrt{M(M \\mp a)}$. A particle on one has exactly the energy of a particle at rest far away. One that falls from rest at a great distance and comes closer than this goes into the hole."
    },
    { "value": "bound(a) := 2 - a + 2 * sqrt(1 - a)" },
    {
      "text": "The blue curves are the innermost stable circular orbits, ISCO for short (the paper calls them marginally stable):\n\n$$r_{\\mathrm{ms}} = M\\left(3 + Z_2 \\mp \\sqrt{(3 - Z_1)(3 + Z_1 + 2Z_2)}\\right),$$\n\n$$Z_1 = 1 + \\sqrt[3]{1 - \\tfrac{a^2}{M^2}}\\left(\\sqrt[3]{1 + \\tfrac{a}{M}} + \\sqrt[3]{1 - \\tfrac{a}{M}}\\right), \\qquad Z_2 = \\sqrt{3\\tfrac{a^2}{M^2} + Z_1^2}.$$\n\nA circular orbit outside it is stable. Between it and the photon orbit a circular orbit exists, but the smallest push sends the particle in or out. A thin disk of gas ends at the ISCO. By then the gas has radiated $1 - \\sqrt{1 - 2M/3r_{\\mathrm{ms}}}$ of its rest energy: 5.7% without spin, and 42% around the fastest hole."
    },
    { "value": "Z1(a) := 1 + cbrt(1 - a^2) * (cbrt(1 + a) + cbrt(1 - a))" },
    { "value": "Z2(a) := sqrt(3 * a^2 + Z1(a)^2)" },
    { "value": "isco(a) := 3 + Z2(a) - sign(a) * sqrt((3 - Z1(a)) * (3 + Z1(a) + 2 * Z2(a)))" },
    {
      "value": "{ (spin, horizon(spin)), (spin, photon(spin)), (spin, photon(-spin)), (spin, bound(spin)), (spin, bound(-spin)), (spin, isco(spin)), (spin, isco(-spin)) }",
      "display": { "point-color": "#e76f51" }
    },
    {
      "value": "tex('\\begin{array}{lll} & + & - \\cr r_{\\mathrm{ms}} & ${isco(spin)} & ${isco(-spin)} \\cr r_{\\mathrm{mb}} & ${bound(spin)} & ${bound(-spin)} \\cr r_{\\mathrm{ph}} & ${photon(spin)} & ${photon(-spin)} \\cr r_+ & ${horizon(spin)} \\end{array}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 4
      }
    },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "text": "A curve that falls has its name above it, where it crosses `a = 0.5`. A curve that rises has its name below it at 0.75, and so does the horizon. The names stay clear of each other there."
        },
        {
          "value": "names := ['r_+', 'r_{\\mathrm{ph}+}', 'r_{\\mathrm{ph}-}', 'r_{\\mathrm{mb}+}', 'r_{\\mathrm{mb}-}', 'r_{\\mathrm{ms}+}', 'r_{\\mathrm{ms}-}']"
        },
        {
          "value": "radii(a) := [horizon(a), photon(a), photon(-a), bound(a), bound(-a), isco(a), isco(-a)]"
        },
        {
          "value": "{ tex(names[k], (0.5, radii(0.5)[k])) : k in [1, 3, 5] }",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [5, -3],
            "text-size": 24,
            "text-halo-width": 4
          }
        },
        {
          "value": "{ tex(names[k], (0.75, radii(0.75)[k])) : k in [0, 2, 4, 6] }",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [5, 4],
            "text-size": 24,
            "text-halo-width": 4
          }
        }
      ]
    },
    {
      "value": "r = [isco(a), isco(-a)]",
      "display": { "line-color": "#2563eb", "line-width": 2.5 }
    },
    {
      "value": "r = [bound(a), bound(-a)]",
      "display": {
        "line-color": "withAlpha(@foreground, 0.8)",
        "line-width": 2,
        "line-dash": "dashed"
      }
    },
    {
      "value": "r = [photon(a), photon(-a)]",
      "display": { "line-color": "#d62828", "line-width": 2.5 }
    },
    { "value": "r = horizon(a)", "display": { "line-color": "@foreground", "line-width": 2.5 } },
    {
      "value": "segment((spin, 0), (spin, isco(-spin)))",
      "display": { "line-color": "#999999", "line-width": 1 }
    },
    {
      "text": "At $a = M$ the three orbits that turn with the hole all reach $r = M$, the radius of the horizon. They are not at the same place. The Boyer–Lindquist radius stops telling points apart there, and the proper distance between the orbits does not go to zero. The paper's Fig. 2 shows this, and Ted Jacobson's [Where is the extremal Kerr ISCO?](https://arxiv.org/abs/1107.5081) explains it."
    },
    {
      "text": "The horizon is half of the circle $a^2 + (r - M)^2 = M^2$, so the two shaded regions go around its center by the angle `u`. That follows the curve where it turns vertical at $a = M$."
    },
    {
      "value": "{ (sin(u), q) : -pi / 2 <= u <= pi / 2, 1 + cos(u) <= q <= 2 }",
      "display": {
        "region-fill-color": "@foreground",
        "region-fill-opacity": 1,
        "region-opacity": 0.15,
        "region-line-width": 0
      }
    },
    {
      "value": "{ (sin(u), q) : -pi / 2 <= u <= pi / 2, 0 <= q <= 1 + cos(u) }",
      "display": {
        "region-fill-color": "@foreground",
        "region-fill-opacity": 1,
        "region-opacity": 0.4,
        "region-line-width": 0
      }
    }
  ],
  "style": { "axis-label-x": "spin $a/M$", "axis-label-y": "radius $r/M$" }
}
```
