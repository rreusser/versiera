---
tags: [scalar-field, complex, implicit, flow, points, sliders, editable, 2d]
order: 156.3
section: physics
see: [trajectories, points]
---

```json
{
  "view": { "x-range": [-2.6, 2.6], "y-range": [-2.19, 2.19], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# Gravitational lensing\n\nA mass bends the light that passes it, so a galaxy far behind it can appear in several places at once. Two masses, the gray handles, lie between us and a small elliptical galaxy. The blue handle and the dashed outline show where the galaxy really is, and the bright shapes are what we see. Drag the galaxy across a gold curve, and two of its images appear or vanish on a teal curve. Set `q` to 0 for a single mass." },
    { "value": "q := 1", "slider": { "min": 0, "max": 1.5 } },
    { "value": "masses := [-0.61 - 0.283i, 0.486 + 0.437i]", "editable": true },
    { "value": "source := -0.056 + 0.11i", "editable": true },
    { "value": "source", "display": { "point-color": "#1f77b4" } },
    { "value": "masses", "display": { "point-color": "#9a9a9a" } },
    { "text": "Angles on the sky are written as complex numbers, in units of the Einstein radius of the first mass. A point mass $m_j$ at $z_j$ deflects a ray that passes at $\\theta$ by $m_j / \\overline{(\\theta - z_j)}$, so a ray seen at $\\theta$ comes from\n\n$$\\beta(\\theta) = \\theta - \\overline{g(\\theta)}, \\qquad g(\\theta) = \\frac{1}{\\theta - z_1} + \\frac{q}{\\theta - z_2}.$$\n\nThis is the lens equation in Witt's complex form (1990). Finding the images of a galaxy from it means solving a polynomial of degree five. Drawing them is easier, because each pixel $\\theta$ takes the galaxy's brightness at $\\beta(\\theta)$. Every image is as bright as the galaxy and differs only in shape and size.\n\nWith $q = 0$, a galaxy right behind the mass is stretched into the Einstein ring, the unit circle." },
    { "value": "z1 := masses[0]" },
    { "value": "z2 := masses[1]" },
    { "value": "g(w) := 1 / (w - z1) + q / (w - z2)" },
    { "value": "lens(w) := w - conj(g(w))" },
    { "value": "tilt := exp(0.5 * i)" },
    { "value": "galaxy(b) := exp(-(re((b - source) / tilt) / 0.16)^2 - (im((b - source) / tilt) / 0.09)^2)" },
    {
      "value": "{ source + tilt * (0.16 * cos(s) + 0.09 * i * sin(s)) : 0 <= s <= 2 * pi }",
      "display": { "line-color": "#6fa8dc", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "text": "A small patch of sky at $\\theta$ comes from a patch at $\\beta$ whose area is smaller by the factor $1 - |h|^2$, where\n\n$$h(\\theta) = -g'(\\theta) = \\frac{1}{(\\theta - z_1)^2} + \\frac{q}{(\\theta - z_2)^2}.$$\n\nThe magnification is the inverse of that factor. It is infinite where $|h| = 1$, on the teal *critical curves*. The gold *caustics* are the critical curves carried through the lens map to the plane of the galaxy. When the galaxy crosses one, two images meet on the critical curve, as at [a fold](/examples/fold-caustic). Two point masses (Schneider and Weiß, 1986) give three images when the galaxy is outside the caustics and five inside." },
    { "value": "h(w) := 1 / (w - z1)^2 + q / (w - z2)^2" },
    { "value": "dh := diff(h)" },
    { "value": "abs(h(z)) = 1", "display": { "line-color": "#1a655d", "line-width": 2 } },
    { "text": "To draw a caustic, `flow` walks along the critical curve. Where $h(\\theta) = e^{i\\varphi}$, moving $\\theta$ at the rate $i h / h'$ turns $\\varphi$ at unit speed and keeps $|h| = 1$. The equation $h(\\theta) = e^{i\\varphi}$ has four roots, so four trajectories cover the whole curve. Each starts beside a lens and first moves at the rate $-h/h'$, which shrinks $h$ until it reaches $|h| = 1$." },
    { "value": "pair(w) := (re(w), im(w))" },
    { "value": "inward(u, v) := pair(-h(u + v * i) / dh(u + v * i))" },
    { "value": "along(u, v) := pair(i * h(u + v * i) / dh(u + v * i))" },
    { "value": "step := (z2 - z1) / abs(z2 - z1) * (1 + i) / sqrt(2) / 100" },
    { "value": "beside := [z1 + step, z1 - step, z2 + sqrt(q + 0.0001) * step, z2 - sqrt(q + 0.0001) * step]" },
    { "value": "starts := [ flow(inward, pair(w), log(abs(h(w)))) : w in beside ]" },
    {
      "value": "{ lens(u + v * i) : 0 <= t <= 2 * pi, (u, v) := flow(along, starts, t) }",
      "display": { "line-color": "#69572b", "line-width": 2 }
    },
    {
      "value": "galaxy(lens(z))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 1), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "text": "With two equal masses 1.3 apart, one critical curve wraps both, and the caustic is one curve with six cusps. The galaxy starts inside it and has five images.\n\n- Move it out across the gold curve, and two images meet on the teal curve and vanish.\n- Put it on a cusp, and three images merge into one long arc, like the giant arcs seen in galaxy clusters.\n- Pull the masses more than $2\\sqrt2$ apart, and the critical curve splits into a loop around each.\n\nThe same thing happens when a star with a planet passes in front of a distant star. The planet is then the small second mass." }
  ]
}
```
