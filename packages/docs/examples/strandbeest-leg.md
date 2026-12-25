---
tags: [complex, drawings, points, polygons, animation, sliders, 2d]
order: 156.17
section: geometry
see: [animate, drawings]
---

```json
{
  "view": { "x-range": [-108, 108], "y-range": [-104, 48], "aspect": 1, "time-range": [0, 12], "time-loop": true },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    { "text": "# A leg that walks from a turning crank\n\nTheo Jansen's beach animals, the Strandbeests, walk in the wind on legs like these. The orange crank turns at a steady rate, and rigid rods do the rest. Each foot follows the red path: flat along the ground, then up and forward for the next step. Drag `crank` down from 15 and the steps get short and low. Drag it up to 16 and the foot flies up in a spike. Much longer, and the rods could not reach." },
    { "value": "crank := 15", "slider": { "min": 8, "max": 16 } },
    { "text": "Each joint is held by two rods, so it is where two circles cross. `meet(p, q, r, s)` is the point at the distance $r$ from $p$ and $s$ from $q$, to the left on the way from $p$ to $q$." },
    { "value": "along(l, r, s) := (l^2 + r^2 - s^2) / (2 * l)" },
    { "value": "meet(p, q, r, s) := p + (q - p) / abs(q - p) * (along(abs(q - p), r, s) + i * sqrt(r^2 - along(abs(q - p), r, s)^2))" },
    { "text": "The crank's axle is at 0, and the leg hangs from the fixed hip `B`. The joints follow one after another from the crank pin `P(a)`. The rod lengths are the eleven numbers that Jansen found in the early 1990s with an evolutionary search on a computer." },
    { "value": "B := -38 - 7.8i" },
    { "value": "P(a) := crank * exp(i * a)" },
    { "value": "top(a) := meet(B, P(a), 41.5, 50)" },
    { "value": "knee(a) := meet(P(a), B, 61.9, 39.3)" },
    { "value": "back(a) := meet(B, top(a), 40.1, 55.8)" },
    { "value": "heel(a) := meet(knee(a), back(a), 36.7, 39.4)" },
    { "value": "foot(a) := meet(knee(a), heel(a), 49, 65.7)" },
    { "text": "The other side is the same leg in a mirror, on the same crank pin. `side(g, z)` is the mirror when $g = -1$, and `turn(g, a)` is the crank angle that the leg sees." },
    { "value": "side(g, z) := g * re(z) + i * im(z)" },
    { "value": "turn(g, a) := if(g > 0, a, pi - a)" },
    { "text": "The crank turns once every four seconds. Pause the plot and drag a foot or the crank pin: the drag sets `turned`, the seconds added to the clock, so it turns the crank and pulls the ground along. The handle at the top of the crank's circle does not turn. Drag it to change the crank's length." },
    { "value": "turned := 0", "editable": true },
    { "value": "T := @time + turned" },
    { "value": "A := -2 * pi * T / 4 + 0.6" },
    {
      "value": "{ side(g, foot(turn(g, A))) : g in [1, -1] }",
      "display": {
        "point-size": 11,
        "point-color": "#e63946",
        "point-draggable": "!@playing",
        "point-drags": ["turned"]
      }
    },
    {
      "value": "{ side(g, B) : g in [1, -1] }",
      "display": { "point-size": 9, "point-color": "#264653", "point-draggable": false }
    },
    { "value": "(0, 0)", "display": { "point-size": 9, "point-color": "#e76f51", "point-draggable": false } },
    {
      "value": "P(A)",
      "display": {
        "point-size": 9,
        "point-color": "#e76f51",
        "point-draggable": "!@playing",
        "point-drags": ["turned"]
      }
    },
    { "value": "(0, crank)", "display": { "point-color": "#e76f51" } },
    { "value": "segment(0, P(A))", "display": { "line-color": "#e76f51", "line-width": 6 } },
    {
      "value": "circle((0, 0), crank)",
      "display": { "circle-line-color": "#e76f51", "circle-line-width": 1.5, "circle-fill-opacity": 0 }
    },
    {
      "value": "{ line(side(g, top(turn(g, A))), P(A), side(g, knee(turn(g, A))), side(g, B)) : g in [1, -1] }",
      "display": { "line-color": "#2a7f9e", "line-width": 4 }
    },
    {
      "value": "{ segment(side(g, back(turn(g, A))), side(g, heel(turn(g, A)))) : g in [1, -1] }",
      "display": { "line-color": "#2a7f9e", "line-width": 4 }
    },
    {
      "value": "{ polygon(side(g, B), side(g, top(turn(g, A))), side(g, back(turn(g, A)))) : g in [1, -1] }",
      "display": {
        "polygon-line-color": "#2a7f9e",
        "polygon-line-width": 4,
        "polygon-fill-color": "#8ecae6",
        "polygon-fill-opacity": 0.6
      }
    },
    {
      "value": "{ polygon(side(g, knee(turn(g, A))), side(g, heel(turn(g, A))), side(g, foot(turn(g, A)))) : g in [1, -1] }",
      "display": {
        "polygon-line-color": "#2a7f9e",
        "polygon-line-width": 4,
        "polygon-fill-color": "#8ecae6",
        "polygon-fill-opacity": 0.6
      }
    },
    {
      "value": "{ side(g, foot(u)) : g in [1, -1], 0 <= u <= 2 * pi }",
      "display": { "line-color": "#e63946", "line-width": 2.5 }
    },
    { "text": "One pair of legs would fall over, so a Strandbeest has many on one crankshaft. The gray legs are two more pairs, a third of a turn apart. At every moment some foot is on the flat part of its path, and the axle stays almost level." },
    { "value": "A2(j) := A + 2 * pi * j / 3" },
    {
      "value": "{ line(side(g, top(turn(g, A2(j)))), P(A2(j)), side(g, knee(turn(g, A2(j)))), side(g, B), side(g, top(turn(g, A2(j)))), side(g, back(turn(g, A2(j)))), side(g, heel(turn(g, A2(j)))), side(g, foot(turn(g, A2(j)))), side(g, knee(turn(g, A2(j)))), side(g, heel(turn(g, A2(j))))) : g in [1, -1], j in 1..2 }",
      "display": { "line-color": "#8a8a8a", "line-width": 2, "line-opacity": 0.55 }
    },
    { "text": "The view moves with the animal, so the ground slides past under it." },
    { "value": "floor0 := min([ im(foot(2 * pi * k / 90)) : k in 1..90 ])" },
    { "value": "slide := -16 * 26 / 12" },
    {
      "value": "{ segment(16 * k + mod(slide * T, 16) + i * floor0, 16 * k - 8 + mod(slide * T, 16) + i * (floor0 - 8)) : k in -10..10 }",
      "display": { "line-color": "#b08968", "line-width": 2 }
    },
    { "value": "y = floor0", "display": { "line-color": "#b08968", "line-width": 3 } }
  ]
}
```
