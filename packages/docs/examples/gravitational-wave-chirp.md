---
tags: [parametric, drawings, points, tex, sliders, 2d]
order: 111
section: waves
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-0.33, 0.02], "y-range": [-3.6, 5] },
  "style": { "grid-major-visible": false, "axis-label-x": "$t$ (s)", "axis-label-y": "$h$ ($10^{-21}$), $f$ (100 Hz)" },
  "cells": [
    { "text": "# The chirp of two black holes\n\nTwo black holes in orbit lose energy to gravitational waves and spiral together ever faster. The blue curve is the wave that reaches the Earth in the last third of a second. Its height is the strain $h$, the fraction by which it stretches space, in units of $10^{-21}$. The dashed orange curve is its frequency in hundreds of hertz. Both rise together, and played as sound the wave is a chirp. Drag the two handles at the top to set the masses.\n\nThey start at 36 and 29 times the mass of the sun, the pair [LIGO heard](https://arxiv.org/abs/1602.03837) on 14 September 2015, GW150914. The source is 410 megaparsecs away and seen face on. The curve stops at the innermost stable orbit (ISCO), where this calculation stops being any good, so the merger is not drawn." },
    { "value": "m1 := 36", "slider": { "min": 5, "max": 80 } },
    { "value": "m2 := 29", "slider": { "min": 5, "max": 80 } },
    { "value": "X(m) := -0.315 + 0.0015 * (m - 5)" },
    { "value": "(X(m1), 4.5)", "display": { "point-color": "#2a9d8f" } },
    { "value": "(X(m2), 3.9)", "display": { "point-color": "#9b72b0" } },
    {
      "value": "[tex('m_1 = ${m1}\\,M_\\odot', (X(80) + 0.006, 4.5)), tex('m_2 = ${m2}\\,M_\\odot', (X(80) + 0.006, 3.9))]",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3 }
    },
    {
      "value": "{ (X(m), h) : m in 10..80..10, h in [4.5, 3.9] }",
      "display": { "point-size": 4, "point-color": "#8a8a8a", "point-draggable": false }
    },
    {
      "value": "{ (X(m), h) : 5 <= m <= 80, h in [4.5, 3.9] }",
      "display": { "line-color": "#8a8a8a", "line-width": 1 }
    },
    { "text": "Einstein's quadrupole formula gives the power the orbit radiates. To leading order, for two point masses on a circular orbit, the frequency $f$ of the wave is twice the orbital frequency and obeys\n\n$$\\frac{df}{dt} = \\frac{96}{5}\\,\\pi^{8/3} \\left(\\frac{G\\mathcal M}{c^3}\\right)^{5/3} f^{11/3}, \\qquad \\mathcal M = \\frac{(m_1 m_2)^{3/5}}{(m_1 + m_2)^{1/5}}.$$\n\nThe masses enter only through the chirp mass $\\mathcal M$, which is why it is the best-measured number of every detection. `Ms` is the chirp mass as a time, $G\\mathcal M / c^3$, and `sun` is the mass of the sun as a time, 4.93 μs." },
    { "value": "sun := 4.925491e-6" },
    { "value": "Ms := sun * (m1 * m2)^(3 / 5) / (m1 + m2)^(1 / 5)" },
    { "value": "fI := 1 / (6^(3 / 2) * pi * (m1 + m2) * sun)" },
    { "value": "qI := 6^(5 / 2) / 32 * (m1 + m2)^2 / (m1 * m2)" },
    { "value": "q0 := (0.33 / (5 * sun))^(5 / 8) * (m1 + m2)^(1 / 8) / (m1 * m2)^(3 / 8)" },
    { "text": "The equation has a solution in closed form ([the basic physics of GW150914](https://arxiv.org/abs/1608.01940)). With $\\tau$ the time left before the formal collision at $t = 0$, $q$ the orbital phase still to go, and $r$ the distance,\n\n$$\\tau = 5 M_s\\, q^{8/5}, \\qquad f = \\frac{1}{8\\pi M_s\\, q^{3/5}}, \\qquad h = \\frac{G\\mathcal M}{c^2\\, r\\, q^{2/5}} \\cos 2q.$$\n\nThe frequency grows like $\\tau^{-3/8}$, and the amplitude, the faint envelope, like $f^{2/3}$." },
    { "value": "T(q) := 5 * Ms * q^(8 / 5)" },
    { "value": "fq(q) := 1 / (8 * pi * Ms * q^(3 / 5))" },
    { "value": "Amp(q) := 1e21 * 299792458 * Ms / (1.265137e25 * q^(2 / 5))" },
    {
      "value": "tex('\\mathcal M = ${Ms / sun}\\,M_\\odot \\quad f_\\text{ISCO} = ${fI}\\text{ Hz}', (-0.135, 4.5))",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3 }
    },
    {
      "value": "tex('${((35 * 8 * pi * sun)^(-5 / 3) * (m1 + m2)^(1 / 3) / (m1 * m2) - qI) / pi}\\text{ cycles from 35 Hz}', (-0.135, 3.9))",
      "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3, "visible": "fI > 35" }
    },
    {
      "value": "(-T(qI), Amp(qI) * cos(2 * qI))",
      "display": { "point-size": 7, "point-color": "#3a86ff", "point-draggable": false }
    },
    { "value": "tex('\\text{ISCO}', (-T(qI), -Amp(qI) - 0.25))", "display": { "text-anchor": "top", "text-size": 16 } },
    {
      "value": "{ (-T(q), Amp(q) * cos(2 * q)) : qI <= q <= q0 }",
      "display": { "line-color": "#3a86ff", "line-width": 2 }
    },
    {
      "value": "{ (-T(q), fq(q) / 100) : qI <= q <= q0 }",
      "display": { "line-color": "#e76f51", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "value": "{ (-T(q), s * Amp(q)) : s in [1, -1], qI <= q <= q0 }",
      "display": { "line-color": "#3a86ff", "line-width": 1.25, "line-opacity": 0.5 }
    },
    { "text": "LIGO saw GW150914 sweep from 35 to 250 Hz with a peak strain of $1.0 \\times 10^{-21}$. This calculation gives a chirp mass of 28.1 and a strain of 1.25 at the ISCO, at 68 Hz. It has 7.1 cycles from 35 Hz to there, against about 8 observed up to the peak. The last cycles are off, because the black holes already move at about $0.41\\,c$. Real search templates carry the expansion to high order and add spin, and the merger, where the real signal peaks near 150 Hz, needs numerical relativity." }
  ]
}
```
