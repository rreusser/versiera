---
tags: [drawings, polygons, points, sliders, 2d]
order: 155.14
section: physics
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-1.9, 3.1], "y-range": [-1.1, 2.6], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# How far can a stack of books lean?\n\nDrag the top book out past the edge of the table. How far will the stack go before it falls? With one book the answer is half a book. With four, the top one can hang out completely, with no part of it over the table. With enough books, there is no limit."
    },
    { "value": "books := 6", "slider": { "min": 1, "max": 40, "step": 1 } },
    { "value": "reach := 0.8", "slider": { "min": 0, "max": 1.15 } },
    {
      "value": "(edge(1), thick * (books - 0.5))",
      "display": { "point-color": "#e76f51", "point-drags": ["reach"] }
    },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('${round(100 * edge(1)) / 100}\\\\text{ books past the edge}', view(0.03, 0.95))",
          "display": { "text-anchor": "top-left", "text-size": 22, "text-halo-width": 5 }
        },
        {
          "value": "tex('\\\\text{it falls!}', view(0.97, 0.95))",
          "display": {
            "text-anchor": "top-right",
            "text-size": 24,
            "text-color": "#e63946",
            "text-halo-width": 5,
            "visible": "reach > 1"
          }
        }
      ]
    },
    {
      "value": "segment((0, -0.55), (0, thick * books + 0.15))",
      "display": { "line-color": "#8d99a6", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "(center, thick * books / 2)",
      "display": {
        "point-color": "if(reach > 1, color('#e63946'), color('#1d3557'))",
        "point-size": 15,
        "point-draggable": false
      }
    },
    {
      "text": "The dark dot is the balance point of the whole stack. The table holds the stack up only while that dot is over the table. The same goes for each book: the balance point of everything above it must be over the book. So place the books from the top down, each time with the edge under the balance point."
    },
    {
      "value": "{ polygon((edge(k) - 1, thick * (books - k)), (edge(k), thick * (books - k)), (edge(k), thick * (books - k + 1)), (edge(k) - 1, thick * (books - k + 1))) : k in 1..books }",
      "display": {
        "polygon-fill-color": "color(['#e76f51', '#f4a261', '#e9c46a', '#2a9d8f', '#4aa8e0', '#8b6fd6'])[k % 6]",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 1.5
      }
    },
    {
      "text": "Under the top book that leaves $\\tfrac12$ of a book, under the next $\\tfrac14$, then $\\tfrac16$, $\\tfrac18$ and so on. The whole stack reaches\n\n$$\\frac12\\left(1 + \\frac12 + \\frac13 + \\cdots + \\frac1n\\right).$$\n\nThis sum grows forever, but terribly slowly. Reaching two books past the edge takes 31 books, and three takes 227."
    },
    {
      "folder": "Stack",
      "collapsed": true,
      "cells": [
        { "value": "thick := min(0.22, 2 / books)" },
        { "value": "edge(k) := reach / 2 * sum([ if(j >= k, 1 / j, 0) : j in 1..books ])" },
        { "value": "center := sum([ edge(k) - 0.5 : k in 1..books ]) / books" }
      ]
    },
    {
      "text": "`reach` moves every book by the same share of its limit. At 1 the balance point is right at the edge, for every book at once, and one breath would bring them all down."
    },
    {
      "value": "polygon((-4, -0.16), (0, -0.16), (0, 0), (-4, 0))",
      "display": {
        "polygon-fill-color": "#a47148",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2
      }
    },
    {
      "value": "polygon((-0.5, -3), (-0.32, -3), (-0.32, -0.16), (-0.5, -0.16))",
      "display": {
        "polygon-fill-color": "#8a5a36",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#264653",
        "polygon-line-width": 2
      }
    }
  ]
}
```
