---
title: Notes among cells
---

Kept for the headless equivalence tests (recorded/) when its page left (ticket 2740).

```json
{
  "view": { "x-range": [-6, 6], "y-range": [-1.25, 1.25] },
  "cells": [
    {
      "text": "A **wave packet**: a sine wave inside a bell-shaped envelope,\n\n$$y = e^{-(x/w)^2} \\sin 6x$$"
    },
    { "text": "`width` ($w$ above) sets how far the envelope reaches. Larger is wider." },
    { "value": "width := 1.5" },
    {
      "text": "The wave, then the envelope on its own. The first is drawn on top, so the wave is in front."
    },
    { "value": "y = exp(-(x / width)^2) * sin(6 * x)" },
    { "value": "y = exp(-(x / width)^2)", "display": { "line-color": "#aaaaaa" } }
  ]
}
```
