---
tags: [drawings, polygons, points, sliders, 2d]
order: 133.05
section: physics
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-3.4, 3.4], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# A candle, a lens, and an upside-down flame\n\nDrag the flame of the candle on the left. Its light passes through the lens and comes together again on the other side, where a sheet of paper would show a second candle, upside down. Bring the candle closer and the picture grows and moves away. Bring it inside the focus (the dot) and the picture jumps to your side of the lens: you are using a magnifying glass."
    },
    { "value": "O", "display": { "point-color": "#e76f51" } },
    { "value": "O := (-3.6, 1)", "editable": true },
    { "value": "f := 1.6", "slider": { "min": 0.8, "max": 3 } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\\\text{image}', (I[0], I[1] - 0.45 * sign(I[1]) * -1))",
          "display": { "text-size": 17, "text-halo-width": 4, "visible": "seen" }
        },
        {
          "value": "{ tex('\\\\text{focus}', (s * f, -0.35)) : s in [-1, 1] }",
          "display": { "text-size": 15, "text-halo-width": 4 }
        }
      ]
    },
    {
      "value": "{ (-f, 0), (f, 0) }",
      "display": { "point-color": "#264653", "point-size": 8, "point-draggable": false }
    },
    {
      "text": "Light leaves the flame in every direction. The lens bends each ray by an amount that grows with the height $h$ where it crosses: its slope drops by $h/f$. That is just enough to send all of them through one point again, wherever they crossed. The ray through the middle of the lens is not bent at all."
    },
    { "value": "u := max(0.01, -O[0])" },
    { "value": "slope(h) := (h - O[1]) / u - h / f" },
    {
      "value": "{ line(O, (0, h), (12, h + 12 * slope(h))) : h in rays }",
      "display": { "line-color": "#f4a100", "line-width": 2, "line-opacity": 0.8 }
    },
    { "value": "rays := [ 0.4 * j : j in -3..3 ]" },
    {
      "text": "The image of a point is that point times $m = f/(f - u)$, where $u$ is the distance from the candle to the lens. When $u > f$, $m$ is negative and the image is upside down on the far side. When $u < f$, the rays never meet. They spread out as if they came from a bigger candle farther back (dashed), and that is the one your eye sees."
    },
    { "value": "m := f / (f - u)" },
    { "value": "I := (m * O[0], m * O[1])" },
    { "value": "seen := abs(m) < 12" },
    {
      "value": "{ segment((0, h), I) : h in rays }",
      "display": {
        "line-color": "#f4a100",
        "line-width": 1.5,
        "line-dash": "dashed",
        "line-opacity": "if(u < f, 0.6, 0)"
      }
    },
    {
      "folder": "Drawing the candles",
      "collapsed": true,
      "cells": [
        {
          "value": "wax(x, y, k) := polygon((x - 0.13 * k, 0), (x + 0.13 * k, 0), (x + 0.13 * k, 0.62 * y), (x - 0.13 * k, 0.62 * y))"
        },
        {
          "value": "flame(x, y, k) := polygon([ (x + 0.17 * k * sin(t * pi / 12) * (1 - cos(t * pi / 12)) / 1.3, y * (0.86 + 0.2 * cos(t * pi / 12))) : t in 0..23 ])"
        },
        {
          "value": "flame(O[0], O[1], 1)",
          "display": {
            "polygon-fill-color": "#ffb703",
            "polygon-fill-opacity": 1,
            "polygon-line-width": 0
          }
        },
        {
          "value": "wax(O[0], O[1], 1)",
          "display": {
            "polygon-fill-color": "#8ecae6",
            "polygon-fill-opacity": 1,
            "polygon-line-color": "#264653",
            "polygon-line-width": 2
          }
        },
        {
          "value": "flame(I[0], I[1], m)",
          "display": {
            "polygon-fill-color": "#ffb703",
            "polygon-fill-opacity": "if(seen, 0.55, 0)",
            "polygon-line-width": 0
          }
        },
        {
          "value": "wax(I[0], I[1], m)",
          "display": {
            "polygon-fill-color": "#8ecae6",
            "polygon-fill-opacity": "if(seen, 0.45, 0)",
            "polygon-line-color": "#264653",
            "polygon-line-width": "if(seen, 1.5, 0)"
          }
        },
        { "value": "bulge := 0.45 / f" },
        {
          "value": "polygon([ (bulge * cos(t * pi / 30) * abs(cos(t * pi / 30)), 1.5 * sin(t * pi / 30)) : t in 0..59 ])",
          "display": {
            "polygon-fill-color": "#a8dadc",
            "polygon-fill-opacity": 0.55,
            "polygon-line-color": "#457b9d",
            "polygon-line-width": 2
          }
        },
        {
          "value": "segment((-20, 0), (20, 0))",
          "display": { "line-color": "#8d99a6", "line-width": 1.5 }
        }
      ]
    },
    {
      "text": "A camera and an eye work like this. The eye keeps its screen, the retina, at a fixed distance and changes `f` instead: its lens gets fatter to look at something close. Move the slider to see how that pulls the image in. All of this is for a thin lens and rays that stay close to the axis."
    }
  ]
}
```
