---
tags: [points, sets, drawings, sliders, editable, 2d]
order: 155.35
section: geometry
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-2.6, 7.3], "y-range": [-2.6, 2.4], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Persistent homology of a point cloud\n\nEach of the seven points has a disk of radius `r` around it. Drag `r` up and the disks merge, first into clusters, then into a ring around a hole, and finally into one blob. The panel on the right has a bar for each component, which ends at the radius where it merges into another. The bars that cross the dashed line are the components at the present `r`.\n\nPersistent homology keeps track of every radius at once. A component or a hole that lasts over a long range of `r` is part of the shape of the cloud, and one that vanishes quickly is noise."
    },
    { "value": "r := 0.6", "slider": { "min": 0, "max": 1.8 } },
    { "value": "P", "display": { "point-color": "#1f77b4" } },
    {
      "text": "The computation replaces the disks with a network called the Vietoris–Rips complex. It has an edge where two points are closer than $2r$, so that their disks overlap, and a triangle where three points are pairwise that close. Edges are gray and triangles gold. A hole is a ring of edges that triangles do not fill."
    },
    {
      "value": "{ segment(P[u], P[v]) : u in 0..6, v in u + 1..6, gap(u, v) <= 2 * r }",
      "display": { "line-color": "#6b6b6b", "line-width": 2 }
    },
    {
      "value": "{ polygon(P[u], P[v], P[w]) : u in 0..6, v in u + 1..6, w in v + 1..6, max([gap(u, v), gap(v, w), gap(u, w)]) <= 2 * r }",
      "display": {
        "polygon-fill-color": "#e9c46a",
        "polygon-line-width": 0,
        "polygon-opacity": 0.35
      }
    },
    {
      "value": "circle(P, r)",
      "display": {
        "circle-line-color": "#1f77b4",
        "circle-fill-color": "#1f77b4",
        "circle-fill-opacity": 1,
        "circle-line-width": 1,
        "circle-opacity": 0.15
      }
    },
    { "text": "The panel has its own axis, on which the radius `t` is at `across(t)`." },
    { "value": "across(t) := 3.6 + 1.8 * t" },
    { "value": "(across(r), -2.0)", "display": { "point-color": "#8a8a8a" } },
    {
      "value": "segment((across(r), -2.0), (across(r), 2.3))",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "{ segment((across(0), row), (across(merge[e]), row)) : e in 0..20, merge[e] < 9, row := 1.9 - 0.25 * rank(e) }",
      "display": { "line-color": "#1f77b4", "line-width": 6, "line-cap": "butt" }
    },
    {
      "value": "segment((across(0), 0.4), (7.1, 0.4))",
      "display": {
        "line-head": "end",
        "line-color": "#1f77b4",
        "line-width": 6,
        "line-cap": "butt"
      }
    },
    {
      "folder": "Panel labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('H_0', (3.4, 1.15))",
          "display": { "text-anchor": "right", "text-color": "#3a86ff", "text-size": 16 }
        },
        {
          "value": "{ text('${t}', (across(t), -2.3)) : t in 0..1.5..0.5 }",
          "display": { "text-size": 13 }
        },
        { "value": "text('r', (7.0, -2.3))", "display": { "text-size": 13 } }
      ]
    },
    {
      "text": "Two clusters merge when the shortest gap between them closes, at half that gap. So the bars end at half the lengths of the edges of the minimum spanning tree.\n\nAn edge is in the tree when no path of shorter edges joins its ends. To test this, find for every pair of points the path whose longest step is shortest. `direct` holds the gap between each pair, and `twice` joins two paths into one with twice as many steps. Done three times it reaches eight steps, which is enough for seven points. `merge` holds the radius at which each edge joins two clusters, and 9 marks an edge that is not in the tree."
    },
    { "value": "gap(u, v) := abs(P[u] - P[v])" },
    { "value": "direct := [ gap(u, v) : u in 0..6, v in 0..6 ]" },
    {
      "value": "twice(U) := [ min([ max(U[7 * u + k], U[7 * k + v]) : k in 0..6 ]) : u in 0..6, v in 0..6 ]"
    },
    { "value": "easiest := iterate(twice, direct, 3)" },
    {
      "value": "merge := [ if(direct[7 * u + v] <= easiest[7 * u + v], gap(u, v) / 2, 9) : u in 0..6, v in u + 1..6 ]"
    },
    { "value": "rank(e) := sum(if(merge[f] < merge[e], 1, 0), f in 0..20)" },
    {
      "text": "At the start, $r = 0.6$, three bars have ended and four clusters remain. At 0.76 the last two merge. At 0.82 the last gap in the ring closes and the hole appears. It survives until 1.32, when the triangles reach across it. Drag a point into the middle, and the hole appears later or not at all. Moving the points a little moves the ends of the bars by no more than that.\n\nA full barcode has bars for the holes too, and here it would have one, from 0.82 to 1.32. It is not drawn. Robert Ghrist's [Barcodes: the persistent topology of data](https://www.ams.org/journals/bull/2008-45-01/S0273-0979-07-01191-3/) is a short introduction."
    },
    {
      "value": "P := [(1.32, 0.12), (0.78, 1.42), (-0.82, 1.02), (-1.44, 0.16), (-1.29, -0.78), (0.06, -1.46), (1.27, -0.88)]",
      "editable": true
    }
  ]
}
```
