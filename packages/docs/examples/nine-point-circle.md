---
tags: [implicit, drawings, points, editable, 2d]
order: 154.95
section: covers
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-0.43, 3.73], "y-range": [-0.86, 3.41], "aspect": 1 },
  "style": {
    "background": "#9db3e6",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#1f1c2c",
    "frame-width": 3,
    "axis-color": "#1f1c2c",
    "axis-width": 3,
    "tick-color": "#1f1c2c",
    "label-color": "#1f1c2c"
  },
  "cells": [
    { "text": "# The nine-point circle\n\nEvery triangle has a circle through nine special points. They are the midpoints of its three sides (green), the feet of its three altitudes (orange), and the midpoints of the three segments from the orthocenter $H$ to the corners (violet). Drag the corners. The nine points slide around, and none of them leaves the circle. The circle's center $N$ stays on one line with the circumcenter $O$, the centroid $G$ and the orthocenter $H$." },
    { "text": "Two lines, each through a point along a direction, meet at `meet`. The foot of an altitude is the projection of a corner onto the opposite side." },
    { "value": "unit(p) := p / abs(p)" },
    { "value": "dot(p, q) := p[0] * q[0] + p[1] * q[1]" },
    { "value": "cross(p, q) := p[0] * q[1] - p[1] * q[0]" },
    { "value": "perp(p) := (-p[1], p[0])" },
    { "value": "meet(P, d, Q, f) := P + cross(Q - P, f) / cross(d, f) * d" },
    { "value": "foot(P, Q, S) := Q + dot(P - Q, S - Q) / dot(S - Q, S - Q) * (S - Q)" },
    { "text": "The circumcenter $O$ is where the perpendicular bisectors of two sides meet, and the orthocenter $H$ is where two altitudes do. `T` is the list of corners, so `(T + H) / 2` is the three violet points." },
    { "value": "O := meet((A + B) / 2, perp(B - A), (B + C) / 2, perp(C - B))" },
    { "value": "H := meet(A, perp(C - B), B, perp(A - C))" },
    { "value": "G := (A + B + C) / 3" },
    { "value": "N := (O + H) / 2" },
    { "value": "R := abs(A - O)" },
    { "value": "T := [A, B, C]" },
    { "value": "F := [foot(A, B, C), foot(B, C, A), foot(C, A, B)]" },
    { "value": "M := (T + [B, C, A]) / 2" },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        { "value": "out(P, U, W) := P + 0.14 * unit(unit(P - U) + unit(P - W))" },
        { "value": "along := (H - O) / max(abs(H - O), 1e-9)" },
        { "value": "beside(P) := P + 0.14 * if(along[0] >= 0, 1, -1) * perp(along)" },
        {
          "value": "tex('\\textsf{The Nine-Point Circle}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [16, 14],
            "text-size": 23,
            "text-color": "#1f1c2c",
            "text-halo-width": 4,
            "text-halo-color": "#9db3e6"
          }
        },
        {
          "value": "{ tex('A', out(A, B, C)), tex('B', out(B, C, A)), tex('C', out(C, A, B)) }",
          "display": { "text-size": 24, "text-color": "#1f1c2c", "text-halo-width": 3, "text-halo-color": "#f6ecc2b3" }
        },
        {
          "value": "{ tex('O', beside(O)), tex('G', beside(G)), tex('H', beside(H)), tex('N', beside(N)) }",
          "display": { "text-size": 21, "text-color": "#1f1c2c", "text-halo-width": 3, "text-halo-color": "#f6ecc2b3" }
        }
      ]
    },
    { "value": "{ A, B, C }", "display": { "point-color": "#1f1c2c" } },
    { "value": "{ O, G, H, N }", "display": { "point-size": 8, "point-color": "#1f1c2c", "point-draggable": false } },
    {
      "value": "M",
      "display": {
        "point-size": 10,
        "point-color": "#3f9a4a",
        "point-halo-width": 1.5,
        "point-halo-color": "#1f1c2c",
        "point-draggable": false
      }
    },
    {
      "value": "F",
      "display": {
        "point-size": 10,
        "point-color": "#f08a24",
        "point-halo-width": 1.5,
        "point-halo-color": "#1f1c2c",
        "point-draggable": false
      }
    },
    {
      "value": "(T + H) / 2",
      "display": {
        "point-size": 10,
        "point-color": "#8a5cc8",
        "point-halo-width": 1.5,
        "point-halo-color": "#1f1c2c",
        "point-draggable": false
      }
    },
    { "text": "The line through $O$ and $H$ is the Euler line. The centroid $G$ is on it, a third of the way from $O$ to $H$.\n\nOne map explains this. The dilation about $G$ by $-1/2$ sends each corner to the midpoint of the opposite side. The altitudes of the small triangle of midpoints are the perpendicular bisectors of the large one, so the map sends $H$ to $O$. It sends the circumcircle to a circle of half the radius through the three midpoints, which is the nine-point circle. The dilation about $H$ by $1/2$ sends the circumcircle to the same circle, so the three violet points lie on it too, and its center $N$ is midway between $O$ and $H$. Each foot sees a midpoint and a violet point at a right angle across a diameter, so it is also on the circle." },
    {
      "value": "(x - O[0]) * (H[1] - O[1]) - (y - O[1]) * (H[0] - O[0]) = 0",
      "display": { "line-color": "#1f1c2c", "line-width": 3, "omit": "abs(H - O) < 1e-6 * R" }
    },
    { "value": "circle(N, R / 2)", "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 3 } },
    { "value": "polygon(T)", "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#1f1c2c", "polygon-line-width": 3 } },
    { "text": "The altitudes are dashed. Drag a corner until one angle is obtuse. $H$ and $O$ leave the triangle on opposite sides and two feet land on the extensions of the sides, but the nine points stay on their circle. At a right angle $H$ is the corner itself and $O$ is the midpoint of the hypotenuse. In an equilateral triangle $O$, $G$, $H$ and $N$ coincide and the nine points collapse to six. [Poncelet's porism](/examples/poncelet-porism) is another theorem about a triangle and a circle." },
    { "value": "segment(T, H)", "display": { "line-color": "#1f1c2c", "line-width": 2, "line-dash": "dashed" } },
    { "value": "segment(T, F)", "display": { "line-color": "#1f1c2c", "line-width": 2, "line-dash": "dashed" } },
    { "value": "polygon(M)", "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#1f1c2c", "polygon-line-width": 3 } },
    { "value": "circle(O, R)", "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 3 } },
    { "text": "The shading numbers each region by adding 1 inside the nine-point circle, 2 inside the circumcircle, 4 inside the triangle and 8 inside the triangle of midpoints. The number picks a color from `paint`." },
    { "value": "side(U, V, P) := cross(V - U, P - U)" },
    { "value": "inside(P, U, V, W) := if(side(U, V, P) * side(V, W, P) > 0 && side(V, W, P) * side(W, U, P) > 0, 1, 0)" },
    { "value": "disk(P, Q, r) := if(abs(P - Q) < r, 1, 0)" },
    { "value": "paint := color(['#0000', '#e8836b', '#f6ecc2', '#f4b77a', '#f5b82e', '#f5b82e', '#f5b82e', '#e0482b', '#5fb7d9'])" },
    {
      "value": "disk((x, y), N, R / 2) + 2 * disk((x, y), O, R) + 4 * inside((x, y), T[0], T[1], T[2]) + 8 * inside((x, y), M[0], M[1], M[2])",
      "display": { "scalar-field-color": "paint[min(@value, 8)]", "scalar-field-contour-opacity": 0 }
    },
    { "value": "A := (1.728, -0.561)", "editable": true },
    { "value": "B := (2.837, 2.888)", "editable": true },
    { "value": "C := (-0.078, 1.367)", "editable": true }
  ]
}
```
