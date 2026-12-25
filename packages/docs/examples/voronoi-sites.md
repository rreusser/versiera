---
tags: [scalar-field, implicit, lists, sets, points, editable, 2d]
order: 155.3
section: covers
see: [color-fields, points]
---

```json
{
  "view": { "x-range": [-5.3, 5.3], "y-range": [-6.3, 7.2], "aspect": 1 },
  "style": {
    "background": "#93a8e3",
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
    { "text": "# A Voronoi diagram\n\nEvery point of the plane is colored by which of the six sites is nearest to it. Drag the sites, and the cells of the diagram follow. Where three cells meet, a dashed circle passes through their three sites, and no site is ever inside one of those circles." },
    {
      "value": "tex('\\textsf{The Voronoi Diagram}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#93a8e3"
      }
    },
    {
      "value": "tex('d_j = \\left(|u - x_j|^{2} + |v - y_j|^{2}\\right)^{1/2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#93a8e3"
      }
    },
    { "text": "The distance from $(u, v)$ to site $j$ is\n\n$$d_j(u, v) = \\left(|u - x_j|^2 + |v - y_j|^2\\right)^{1/2}.$$\n\nWith points as complex numbers it is `abs(p - S[j])`, and `abs(p - S)` is the list of all six. `nearest` is the index of the site with the smallest of the six distances, and `M` is that distance." },
    { "value": "M(p) := min(abs(p - S))" },
    { "value": "nearest(p) := argmin(abs(p - S))" },
    { "value": "S", "display": { "point-color": "#1f1c2c" } },
    { "text": "Three sites that are not on one line have one circle through them, centered at the point equally far from all three. That center is a corner of the diagram exactly when the circle is *empty*, with no other site inside it. The cells below list the center `C[k]` of the circle through each of the twenty triples of sites. `R[k]` is its radius where the circle is empty, and 0 where it is not. Joining the three sites of each empty circle gives the Delaunay triangulation, in which two sites are joined when their cells share an edge." },
    { "value": "circumcenter(a, b, c) := a + i * ((b - a) * abs(c - a)^2 - (c - a) * abs(b - a)^2) / (2 * im(conj(b - a) * (c - a)))" },
    { "value": "C := [ circumcenter(S[a], S[b], S[c]) : a in 0..5, b in a + 1..5, c in b + 1..5 ]" },
    { "value": "R := [ if(M(m) > abs(m - S[a]) - 0.0001, M(m), 0) : a in 0..5, b in a + 1..5, c in b + 1..5, m := circumcenter(S[a], S[b], S[c]) ]" },
    { "value": "inside(p) := abs(re(p)) < 4.8 && abs(im(p) + 0.15) < 3.75" },
    {
      "value": "{ C[k] : k in 0..19, R[k] > 0, inside(C[k]) }",
      "display": {
        "point-size": 7,
        "point-color": "#1f1c2c",
        "point-halo-width": 1.5,
        "point-halo-color": "#ffffff99",
        "point-draggable": false
      }
    },
    { "text": "An edge is made of points equally far from their two nearest sites. The points equally far from two sites form a straight line, their perpendicular bisector, so every cell is a convex polygon. The edges are drawn where the gap between the smallest distance and the next one, `second - M`, is zero." },
    { "value": "second(p) := min([ max(abs(p - S[j]), abs(p - S[k])) : j in 0..5, k in j + 1..5 ])" },
    {
      "value": "if(inside(z), second(z) - M(z), 1)",
      "display": {
        "scalar-field-color": "none",
        "scalar-field-contour-step": 0,
        "scalar-field-contour-levels": [0],
        "scalar-field-contour-color": "#1f1c2c",
        "scalar-field-contour-opacity": 1,
        "scalar-field-contour-width": 3
      }
    },
    {
      "value": "{ circle(C[k], R[k]) : k in 0..19, R[k] > 0 }",
      "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 2, "circle-line-dash": "dashed" }
    },
    {
      "value": "polygon((-4.8, -3.9), (4.8, -3.9), (4.8, 3.6), (-4.8, 3.6))",
      "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#1f1c2c", "polygon-line-width": 3 }
    },
    { "text": "The diagram is colored by `paint[j]` in the cell of site `j`, and by the paler `paint[j + 6]` where an odd number of the circles cover it." },
    { "value": "covers(p) := sum(if(abs(p - C[k]) < R[k], 1, 0), k in 0..19)" },
    { "value": "paint := color(['#e0402a', '#f2a541', '#f6ea5c', '#9cc64b', '#5b4a9e', '#4f7fcf', '#eb8375', '#f7c584', '#f9f195', '#bfda8a', '#9489c0', '#8cace0', '#0000'])" },
    {
      "value": "if(inside(z), nearest(z) + 6 * mod(covers(z), 2), 12)",
      "display": {
        "scalar-field-color": "paint[@value]",
        "scalar-field-contour-opacity": 0,
        "scalar-field-legend": false
      }
    },
    { "value": "S := [-3.6 + 2.1i, 2.743 + 3.198i, 3.9 + 1.6i, -2.2 - 2.4i, 1.3 - 0.6i, 4.2 - 3i]", "editable": true }
  ]
}
```
