---
tags: [complex, 2d, domain-coloring]
order: 120
section: complex
see: [complex-fields]
---

```json
{
  "view": { "x-range": [-1, 1], "aspect": 1 },
  "cells": [
    { "text": "# Essential singularity\n\nThe function $e^{1/z}$ has an essential singularity at the origin. Near zero it takes every nonzero value infinitely often, so every hue crowds into the center. Zoom in on the origin and the pattern repeats, until the numbers run out of range." },
    {
      "value": "tex('e^{1/z}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-halo-width": 3 }
    },
    { "value": "exp(1 / z)" },
    { "text": "If you zoom in to about ±0.03, two discs appear beside the origin. In the right one $e^{1/z}$ grows past the largest 32-bit float, and the plot fades to white, the color of a pole. In the left one it shrinks below the smallest, and the plot fades to black, the color of a zero." }
  ]
}
```
