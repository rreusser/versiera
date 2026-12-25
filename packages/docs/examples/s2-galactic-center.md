---
tags: [parametric, iterate, drawings, points, tex, sliders, 2d]
order: 156.32
section: physics
see: [iterate, points, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-292, 126], "y-range": [-105, 218], "aspect": 1 },
  "style": { "grid-major-visible": false, "tick-visible": false, "label-visible": false },
  "cells": [
    {
      "text": "# A star around the black hole at the center of the galaxy\n\nThe star S2 circles Sagittarius A*, the black hole at the center of our galaxy, once every 16 years. The right side shows its orbit on the sky, with a dot on 1 January of each year. The left side shows its velocity along our line of sight. Drag the star around its orbit and watch it whip past the black hole in May 2018 at 7700 km/s, 2.6% of the speed of light.\n\nThe orbit does not quite close. General relativity turns it by a fifth of a degree each time around. Raise `boost` to multiply that, and the next three orbits open into a rosette."
    },
    { "value": "T := 2018.38", "slider": { "min": 1992, "max": 2030 } },
    { "value": "boost := 1", "slider": { "min": 0, "max": 60 } },
    {
      "text": "Two groups have followed S2 since 1992, and Genzel and Ghez shared the 2020 Nobel Prize for this work. The orbit is the one that the GRAVITY collaboration fitted in 2020 ([Table E.1](https://arxiv.org/abs/2004.07187)). It is given by the semi-major axis `amas` in thousandths of a second of arc, the eccentricity `ecc`, the period `P` in years, the date `tp` of closest approach, the distance `R0` in parsecs, and three angles that set the orbit's plane."
    },
    { "value": "amas := 125.058" },
    { "value": "ecc := 0.884649" },
    { "value": "P := 16.0455" },
    { "value": "tp := 2018.379" },
    { "value": "R0 := 8246.7" },
    { "value": "(inc, w0, Om) := (134.567, 66.263, 228.171) * pi / 180" },
    { "value": "aAU := amas * R0 / 1000" },
    {
      "text": "The star's place at a date comes from Kepler's equation, $E - e \\sin E = M$, where $M$ grows steadily with time. [Kepler's orbit](/examples/kepler-orbit) explains it."
    },
    { "value": "wr(m) := m - 2 * pi * round(m / (2 * pi))" },
    { "value": "step((E, M)) := (E - (E - ecc * sin(E) - M) / (1 - ecc * cos(E)), M)" },
    { "value": "Mof(t) := 2 * pi * (t - tp) / P" },
    {
      "value": "Eof(t) := sign(wr(Mof(t))) * iterate(step, (pi, abs(wr(Mof(t)))), 8)[0] + Mof(t) - wr(Mof(t))"
    },
    { "value": "Es := Eof(T)" },
    {
      "text": "The curves are drawn over $E$. `nu` is the angle from the closest point and `tOf` is the date."
    },
    {
      "value": "nu(s) := 2 * atan2(sqrt(1 + ecc) * sin(wr(s) / 2), sqrt(1 - ecc) * cos(wr(s) / 2)) + s - wr(s)"
    },
    { "value": "tOf(s) := tp + P * (s - ecc * sin(s)) / (2 * pi)" },
    {
      "text": "We see the orbit projected on the sky, with north up and east to the left. The projection hides how long the ellipse is. In space, the far point is sixteen times as far from the black hole as the near one, 1944 AU against 119. `pos` is the star, and the dashed `kep` is the Kepler orbit that would close."
    },
    { "value": "argw(v) := w0 + boost * dphi * (v + pi) / (2 * pi)" },
    {
      "value": "skyAt(u, r) := (-r * (cos(u) * sin(Om) + sin(u) * cos(Om) * cos(inc)), r * (cos(u) * cos(Om) - sin(u) * sin(Om) * cos(inc)))"
    },
    { "value": "pos(s) := skyAt(argw(nu(s)) + nu(s), amas * (1 - ecc * cos(s)))" },
    { "value": "kep(s) := skyAt(w0 + nu(s), amas * (1 - ecc * cos(s)))" },
    {
      "value": "(px(T), py(vr(Es)))",
      "display": { "point-color": "#e76f51", "point-drags": ["T"] }
    },
    { "value": "pos(Es)", "display": { "point-color": "#4c8cd9", "point-drags": ["T"] } },
    {
      "value": "tex('\\text{S2}', pos(Es))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [8, -6],
        "text-size": 16,
        "text-halo-width": 4
      }
    },
    {
      "value": "(0, 0)",
      "display": {
        "point-size": 11,
        "point-shape": "cross",
        "point-color": "#f4a261",
        "point-draggable": false
      }
    },
    {
      "value": "tex('\\text{Sgr A*}', (0, 0))",
      "display": {
        "text-anchor": "top-right",
        "text-offset": [-9, 5],
        "text-size": 16,
        "text-halo-width": 4,
        "text-color": "#f4a261"
      }
    },
    {
      "value": "{ text('${t}', pos(Eof(t))) : t in [2012, 2014, 2016, 2017, 2018] }",
      "display": {
        "text-anchor": "left",
        "text-offset": [9, 0],
        "text-size": 13,
        "text-opacity": 0.75,
        "text-halo-width": 3
      }
    },
    {
      "value": "{ text('${t}', pos(Eof(t))) : t in [2019, 2020, 2022, 2024] }",
      "display": {
        "text-anchor": "right",
        "text-offset": [-9, 0],
        "text-size": 13,
        "text-opacity": 0.75,
        "text-halo-width": 3
      }
    },
    {
      "value": "{ pos(Eof(t)) : t in 2011..2026 }",
      "display": {
        "point-size": 6,
        "point-color": "#ffffff",
        "point-line-color": "#4c8cd9",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "folder": "Compass and scale",
      "collapsed": true,
      "cells": [
        {
          "value": "{ segment((112, -92), (112, -68)), segment((112, -92), (88, -92)) }",
          "display": {
            "line-head": "end",
            "line-color": "#8a8a8a",
            "line-width": 1.5,
            "line-head-size": 8
          }
        },
        {
          "value": "text('N', (112, -68))",
          "display": {
            "text-anchor": "bottom",
            "text-offset": [0, -3],
            "text-size": 13,
            "text-color": "#8a8a8a"
          }
        },
        {
          "value": "text('E', (88, -92))",
          "display": {
            "text-anchor": "top",
            "text-offset": [0, 5],
            "text-size": 13,
            "text-color": "#8a8a8a"
          }
        },
        {
          "value": "segment((10, -88), (60, -88))",
          "display": { "line-color": "#8a8a8a", "line-width": 2 }
        },
        {
          "value": "tex('50\\text{ mas} = ${50 * R0 / 1000}\\text{ AU}', (35, -88))",
          "display": {
            "text-anchor": "bottom",
            "text-offset": [0, -5],
            "text-size": 13,
            "text-digits": 3,
            "text-color": "#8a8a8a"
          }
        }
      ]
    },
    {
      "value": "{ pos(s) : Eof(1992) <= s <= Eof(2030) }",
      "display": { "line-color": "#4c8cd9", "line-width": 2.5 }
    },
    {
      "value": "{ pos(s + 2 * pi * k) : k in 1..3, -pi <= s <= pi }",
      "display": { "line-color": "#4c8cd9", "line-width": 1.25, "line-opacity": "0.62 - 0.14 * k" }
    },
    {
      "value": "{ kep(s) : -pi <= s <= pi }",
      "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-dash": "dashed" }
    },
    {
      "text": "Kepler's third law weighs the black hole. With $a$ in AU and $P$ in years, the mass comes out in suns:\n\n$$M = \\frac{a^3}{P^2} = \\frac{1031^3}{16.05^2} = 4.26 \\times 10^6\\ M_\\odot.$$\n\nAll of that lies inside the star's closest approach, in a volume no bigger than the solar system. No known object but a black hole fits."
    },
    { "value": "Msun := aAU^3 / P^2" },
    { "value": "ckm := 299792.458" },
    { "value": "v0 := 4.74047 * 2 * pi * aAU / P" },
    { "value": "RS := 8 * pi^2 * aAU^3 * 4.74047^2 / (P^2 * ckm^2)" },
    { "value": "speed(s) := v0 * sqrt((1 + ecc * cos(s)) / (1 - ecc * cos(s)))" },
    {
      "value": "tex('\\text{date } ${T}', (-262, 48))",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 6 }
    },
    {
      "value": "tex('\\text{speed } ${speed(Es)}\\text{ km/s} = ${100 * speed(Es) / ckm}\\%\\text{ of } c', (-262, 33))",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3 }
    },
    {
      "value": "tex('\\text{distance } ${aAU * (1 - ecc * cos(Es))}\\text{ AU} = ${aAU * (1 - ecc * cos(Es)) / RS}\\,R_S', (-262, 18))",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3 }
    },
    {
      "value": "tex('M = \\frac{a^3}{P^2} = \\frac{(${aAU}\\text{ AU})^3}{(${P}\\text{ yr})^2} = ${Msun / 1000000} \\times 10^6\\,M_\\odot', (-262, -17))",
      "display": {
        "text-anchor": "left",
        "text-size": 16,
        "text-digits": 4,
        "text-color": "#f4a261"
      }
    },
    {
      "text": "In Einstein's gravity, the ellipse turns in its own plane by\n\n$$\\Delta\\varphi = \\frac{6\\pi G M}{c^2\\,a\\,(1 - e^2)}$$\n\neach orbit. The same effect turns Mercury's orbit by 43″ a century. For S2 it is 12′ an orbit, and GRAVITY measured $1.10 \\pm 0.19$ times Einstein's value. Almost all of the turning happens in the few months of the close passage, so with a large `boost` the blue path leaves the dashed ellipse at the black hole."
    },
    { "value": "dphi := 24 * pi^3 * aAU^2 * 4.74047^2 / (ckm^2 * P^2 * (1 - ecc^2))" },
    {
      "value": "tex('\\Delta\\varphi = \\frac{6\\pi GM}{c^2 a (1 - e^2)} = ${dphi * 10800 / pi}^\\prime \\text{ per orbit}', (-262, -42))",
      "display": {
        "text-anchor": "left",
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#4c8cd9"
      }
    },
    {
      "value": "tex('\\text{drawn} \\times ${boost}: ${boost * dphi * 180 / pi}^\\circ \\text{ per orbit}', (-262, -62))",
      "display": {
        "text-anchor": "left",
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#4c8cd9",
        "visible": "boost != 1"
      }
    },
    {
      "text": "A spectrum gives the velocity along the line of sight, positive away from us. It climbs to nearly 4000 km/s six weeks before the closest approach and falls to −1900 km/s four months after, as the star swings behind the black hole and comes back toward us. Set `T` to 2018.27 and to 2018.73 to see the two extremes.\n\nLight from a fast star near a black hole also arrives redder, by up to 206 km/s here. The orange curve includes this and the thin dashed one leaves it out. The gap between them near the peak is what [GRAVITY detected in 2018](https://arxiv.org/abs/1807.09409)."
    },
    { "value": "K := v0 * sin(inc) / sqrt(1 - ecc^2)" },
    { "value": "vz(s) := K * (cos(argw(nu(s)) + nu(s)) + ecc * cos(argw(nu(s))))" },
    { "value": "zrel(s) := v0^2 * ((1 + ecc * cos(s)) / 2 + 1) / ((1 - ecc * cos(s)) * ckm)" },
    { "value": "vr(s) := vz(s) + zrel(s)" },
    {
      "value": "tex('v_z = ${vr(Es)}\\text{ km/s, } ${zrel(Es)} \\text{ of it relativistic}', (-262, 3))",
      "display": {
        "text-anchor": "left",
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#e76f51"
      }
    },
    { "value": "px(t) := -262 + 4 * (t - 1992)" },
    { "value": "py(v) := 115 + 0.022 * v" },
    {
      "folder": "Axes of the graph",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('v_z\\text{, the velocity along the line of sight (km/s)}', (px(1992), 212))",
          "display": { "text-anchor": "top-left", "text-size": 13, "text-color": "#8a8a8a" }
        },
        {
          "value": "{ text('${v}', (px(1992), py(v))) : v in -2000..4000..2000 }",
          "display": {
            "text-anchor": "right",
            "text-offset": [-6, 0],
            "text-size": 13,
            "text-color": "#8a8a8a"
          }
        },
        {
          "value": "{ text('${t}', (px(t), py(-2000))) : t in 2000..2030..10 }",
          "display": {
            "text-anchor": "top",
            "text-offset": [0, 5],
            "text-size": 13,
            "text-color": "#8a8a8a"
          }
        }
      ]
    },
    {
      "value": "segment((px(T), py(-2000)), (px(T), py(4000)))",
      "display": { "line-color": "#e76f51", "line-width": 1, "line-opacity": 0.6 }
    },
    {
      "value": "{ (px(tOf(s)), py(vr(s))) : Eof(1992) <= s <= Eof(2030) }",
      "display": { "line-color": "#e76f51", "line-width": 2 }
    },
    {
      "value": "{ (px(tOf(s)), py(vz(s))) : Eof(1992) <= s <= Eof(2030) }",
      "display": { "line-color": "#b0b0b0", "line-width": 1, "line-dash": "dashed" }
    },
    {
      "folder": "Frame of the graph",
      "collapsed": true,
      "cells": [
        {
          "value": "segment((px(1992), py(0)), (px(2030), py(0)))",
          "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.6 }
        },
        {
          "value": "{ segment((px(1992), py(-2000)), (px(2030), py(-2000))), segment((px(1992), py(-2000)), (px(1992), py(4000))) }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "{ segment((px(t), py(-2000)), (px(t), py(-2000) + 2.5)) : t in 1995..2030..5 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        }
      ]
    },
    {
      "text": "The model turns a Kepler ellipse slowly, where the fit integrates the relativistic equations. The two agree to first order. It leaves out the time light takes to cross the orbit, about eight days. For light a thousand times closer in, see [light near a spinning black hole](/examples/kerr-photon-orbits)."
    }
  ]
}
```
