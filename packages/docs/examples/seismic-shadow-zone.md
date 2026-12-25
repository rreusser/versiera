---
tags: [complex, drawings, sets, points, tex, sliders, 2d]
order: 134
section: waves
see: [drawings]
---

```json
{
  "view": {
    "x-range": [-12.484687083888149, 12.484687083888149],
    "y-range": [-8, 8],
    "aspect": 1,
    "time-range": [0, 11],
    "time-loop": true
  },
  "cells": [
    { "text": "# The shadow of the Earth's core\n\nAn earthquake at the red handle sends P waves, the fast compressional ones, through the Earth. Rays that stay in the mantle (gold) curve back up to the surface. Rays that enter the liquid core (blue) are bent steeply down, because sound is much slower there. No direct P wave reaches the red bands between them, which are the shadow of the core.\n\nSlide `vc`, the speed at the top of the core, up from the Earth's 8.06 km/s to the 13.72 km/s of the rock above it, and watch the shadow close. Drag the handle to move the earthquake." },
    { "value": "vc := 8.06", "slider": { "min": 8.06, "max": 13.72 } },
    { "value": "T := mod(@time * 2, 22)" },
    { "text": "This is how the core was found. Seismographs record the P wave out to about 100° from an earthquake, then almost nothing, then strong arrivals again from about 140° ([Oldham, 1906](https://doi.org/10.1144/GSL.JGS.1906.062.01-04.21); Gutenberg, 1913).\n\nThe model has two layers, with lengths in thousands of kilometers. In each, the speed falls with radius as $v(r) = b\\,(R^2 - r^2)$. The speeds at the boundary are those of [PREM](https://doi.org/10.1016/0031-9201(81)90046-7), the Preliminary Reference Earth Model." },
    { "value": "rE := 6.371" },
    { "value": "rc := 3.48" },
    { "value": "ri := 1.2215" },
    { "value": "v0 := 10.5" },
    { "value": "vb := 13.72" },
    { "text": "`bm` and `Rm` are the mantle's $b$ and $R$, and `bc` and `Rc` are the core's." },
    { "value": "bm := (vb - v0) / (rE^2 - rc^2)" },
    { "value": "Rm := sqrt(vb / bm + rc^2)" },
    { "value": "bc := (10.36 - 8.06) / (rc^2 - ri^2)" },
    { "value": "Rc := sqrt(vc / bc + rc^2)" },
    { "text": "With this law, every ray is an arc of a circle. A ray is a path of least time, and distance divided by $b\\,(R^2 - r^2)$ is length in [Poincaré's disk](/examples/poincare-disk), up to a constant. So the rays are the straight lines of that geometry. The Möbius map\n\n$$m_f(w) = \\frac{w + f}{1 + \\bar f\\,w}$$\n\nmoves the center to $f$ and keeps lengths and angles, so the ray that leaves the focus $F$ in the direction $d$ is $R\\,m_{F/R}(t\\,d)$ for $0 \\le t < 1$. The time it has taken is $\\operatorname{artanh}(t) / (bR)$." },
    { "value": "F := rE * exp(i * quake)" },
    { "value": "mob(f, w) := (w + f) / (1 + conj(f) * w)" },
    { "value": "d(a) := -exp(i * (quake - a))" },
    { "value": "Z1(a, t) := Rm * mob(F / Rm, t * d(a))" },
    { "text": "`t1` is where a ray meets the core, or the surface when it misses the core. `a` is the angle at which the ray leaves, measured from straight down. At `ag`, which is 24.7°, it just grazes the core." },
    { "value": "pE := rE / Rm" },
    { "value": "pc := rc / Rm" },
    { "value": "p2 := rc / Rc" },
    { "value": "A1 := 1 - pc^2 * pE^2" },
    { "value": "C1 := pE^2 - pc^2" },
    { "value": "B1(a) := -2 * pE * cos(a) * (1 - pc^2)" },
    { "value": "ag := acos(sqrt(A1 * C1) / ((1 - pc^2) * pE))" },
    { "value": "t1(a) := if(abs(a) < ag, (-B1(a) - sqrt(max(0, B1(a)^2 - 4 * A1 * C1))) / (2 * A1), 2 * pE * cos(a) / (1 + pE^2))" },
    { "text": "At the boundary the ray obeys Snell's law. On a sphere, this means that $r \\sin(\\theta) / v$ keeps its value along the whole ray, where $\\theta$ is the angle between the ray and the radius. In the Earth, $\\sin\\theta$ drops to 0.59 of its value as the ray enters the core. `Q` is where it enters and `Q2` where it leaves." },
    { "value": "b(a) := rE * sin(a) * vb / (v0 * rc)" },
    { "value": "b2(a) := b(a) * vc / vb" },
    { "value": "Q(a) := Z1(a, t1(a))" },
    { "value": "u2(a) := Q(a) / rc * (-sqrt(max(0, 1 - b2(a)^2)) + i * b2(a))" },
    { "value": "t2(a) := 2 * p2 * sqrt(max(0, 1 - b2(a)^2)) / (1 + p2^2)" },
    { "value": "Z2(a, t) := Rc * mob(Q(a) / Rc, t * u2(a))" },
    { "value": "Q2(a) := Z2(a, t2(a))" },
    { "text": "At `Q2` the same law bends the ray back, and a third arc takes it up to the surface." },
    { "value": "u3(a) := Q2(a) / rc * (sqrt(max(0, 1 - b(a)^2)) + i * b(a))" },
    { "value": "B3(a) := 2 * pc * sqrt(max(0, 1 - b(a)^2)) * (1 - pE^2)" },
    { "value": "t3(a) := (-B3(a) + sqrt(B3(a)^2 + 4 * A1 * C1)) / (2 * A1)" },
    { "value": "Z3(a, t) := Rm * mob(Q2(a) / Rm, t * u3(a))" },
    { "text": "`D1` is where the grazing ray comes up, in degrees from the earthquake. `D(a)` is where a ray through the core comes up. A ray that only just enters the core surfaces almost at the far side of the Earth. Steeper rays surface nearer, down to a least distance `D2`, and then farther again. Neighboring rays surface together at `D2`, so the arrival there is strong. This is [a fold caustic](/examples/fold-caustic)." },
    { "value": "deg := 180 / pi" },
    { "value": "D1 := 2 * arg(Z1(ag, pE * cos(ag) * (1 - pc^2) / A1) / F) * deg" },
    { "value": "D(a) := (arg(Q(a) / F) + arg(Q2(a) / Q(a)) + arg(Z3(a, t3(a)) / Q2(a))) * deg" },
    { "value": "D2 := min([ D(ag * (j - 0.5) / 120) : j in 1..120 ])" },
    { "value": "F", "display": { "point-color": "#e63946" } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        { "value": "mantleInk := if(@colorScheme == 'dark', color('#e9c46a'), color('#a87b00'))" },
        { "value": "coreInk := if(@colorScheme == 'dark', color('#4cc9f0'), color('#0b7fa5'))" },
        {
          "value": "tex('\\text{P shadow: } ${D1}^\\circ \\text{ to } ${D2}^\\circ', view(0, 1))",
          "display": {
            "text-size": 20,
            "text-halo-width": 5,
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-digits": 3,
            "text-color": "#e63946",
            "visible": "D2 > D1 + 0.5"
          }
        },
        {
          "value": "tex('\\text{no shadow}', view(0, 1))",
          "display": {
            "text-size": 20,
            "text-halo-width": 5,
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-color": "#e63946",
            "visible": "D2 <= D1 + 0.5"
          }
        },
        {
          "value": "tex('${T} \\text{ min after the quake}', view(1, 1))",
          "display": {
            "text-size": 20,
            "text-halo-width": 5,
            "text-anchor": "top-right",
            "text-offset": [-12, 12],
            "text-digits": 3
          }
        },
        {
          "value": "{ tex('${D}^\\circ', 1.09 * F * exp(i * g * D / deg)) : g in [-1, 1], D in [D1, D2] }",
          "display": {
            "text-size": 16,
            "text-halo-width": 5,
            "text-digits": 3,
            "text-color": "#e63946",
            "visible": "D2 > D1 + 0.5"
          }
        },
        {
          "value": "tex('\\text{no direct P}', 1.25 * F * exp(-i * (D1 + D2) / (2 * deg)))",
          "display": { "text-size": 16, "text-halo-width": 5, "text-color": "#e63946", "visible": "D2 > D1 + 12" }
        },
        {
          "value": "{ tex('\\text{P}', 1.07 * F * exp(i * g * 0.9)) : g in [-1, 1] }",
          "display": { "text-size": 16, "text-halo-width": 5, "text-color": "mantleInk" }
        },
        {
          "value": "tex('\\text{PKP}', -1.08 * F)",
          "display": { "text-size": 16, "text-halo-width": 5, "text-color": "coreInk" }
        },
        {
          "value": "tex('\\text{mantle}', 5.3 * exp(i * (quake + 1.92)))",
          "display": { "text-size": 16, "text-halo-width": 0, "text-color": "#d9c7b8" }
        },
        {
          "value": "tex('\\text{core}', 2.75 * exp(i * (quake + 1.9)))",
          "display": { "text-size": 16, "text-halo-width": 0, "text-color": "#2b1608" }
        }
      ]
    },
    {
      "value": "{ F * exp(i * g * (D1 + u * (D2 - D1)) / deg) : g in [-1, 1], 0 <= u <= 1 }",
      "display": { "line-color": "#e63946", "line-width": 7, "visible": "D2 > D1" }
    },
    { "text": "The white wavefront cuts the same rays at the time `T`. It falls behind inside the core, and turns flat and then hollow." },
    { "value": "k1 := 0.06 * bm * Rm" },
    { "value": "k2 := 0.06 * bc * Rc" },
    { "value": "T1(a) := atanh(t1(a)) / k1" },
    { "value": "T2(a) := T1(a) + atanh(t2(a)) / k2" },
    { "value": "T3(a) := T2(a) + atanh(t3(a)) / k1" },
    {
      "value": "{ if(T < T1(a), Z1(a, tanh(k1 * T))) : -pi / 2 <= a <= pi / 2 }",
      "display": { "line-color": "#ffffff", "line-width": 2.5 }
    },
    {
      "value": "{ if(T > T1(a) && T < T2(a), Z2(a, tanh(k2 * (T - T1(a))))) : -ag <= a <= ag }",
      "display": { "line-color": "#ffffff", "line-width": 2.5 }
    },
    {
      "value": "{ if(T > T2(a) && T < T3(a), Z3(a, tanh(k1 * (T - T2(a))))) : -ag <= a <= ag }",
      "display": { "line-color": "#ffffff", "line-width": 2.5 }
    },
    { "value": "mantleRays := [ g * (ag + 0.004 + 0.062 * k) : g in [-1, 1], k in 0..18 ]" },
    { "value": "coreRays := [ g * (ag - 0.004 - 0.041 * k) : g in [-1, 1], k in 0..10 ]" },
    {
      "value": "{ Z1(a, u * t1(a)) : a in mantleRays, 0 <= u <= 1 }",
      "display": { "line-color": "#e9c46a", "line-width": 1.25, "line-opacity": 0.75 }
    },
    {
      "value": "{ Z1(a, u * t1(a)) : a in coreRays, 0 <= u <= 1 }",
      "display": { "line-color": "#4cc9f0", "line-width": 1.25, "line-opacity": 0.75 }
    },
    {
      "value": "{ Z2(a, u * t2(a)) : a in coreRays, 0 <= u <= 1 }",
      "display": { "line-color": "#4cc9f0", "line-width": 1.25, "line-opacity": 0.75 }
    },
    {
      "value": "{ Z3(a, u * t3(a)) : a in coreRays, 0 <= u <= 1 }",
      "display": { "line-color": "#4cc9f0", "line-width": 1.25, "line-opacity": 0.75 }
    },
    {
      "value": "circle((0, 0), ri)",
      "display": {
        "circle-line-color": "#fff3c4",
        "circle-line-width": 1,
        "circle-fill-color": "#ffd166",
        "circle-fill-opacity": 0.25
      }
    },
    {
      "value": "circle((0, 0), rc)",
      "display": {
        "circle-line-color": "#f4a261",
        "circle-line-width": 1.5,
        "circle-fill-color": "#b5541c",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "circle((0, 0), rE)",
      "display": {
        "circle-line-color": "#b9a79a",
        "circle-line-width": 1.5,
        "circle-fill-color": "#3b2a25",
        "circle-fill-opacity": 1
      }
    },
    { "text": "With the Earth's values, the model's shadow runs from 98.4° to 146°. Tracing rays through PREM itself, as the [TauP toolkit](https://taup.readthedocs.io/) does, gives 98.3° and 145.0°. As you slide `vc` up, the near edge stays where it is, since it depends only on the mantle. The far edge comes in to 134° at 10 km/s and 118° at 12.\n\nFaint arrivals inside the shadow led Inge Lehmann to the solid inner core in 1936. It is drawn here but bends nothing. [Snell's law by least time](/examples/snell-fermat) shows the bend at a flat boundary." },
    { "value": "quake := 1.5708", "slider": { "min": -3.1416, "max": 3.1416 } }
  ],
  "style": { "grid-major-visible": false }
}
```
