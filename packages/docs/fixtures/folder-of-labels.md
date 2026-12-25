---
title: A folder of labels
---

Kept for the editor layout check (`npm run test:editor-layout`) when its page left (ticket 2740).

```json
{
  "view": { "x-range": [-1, 5], "y-range": [-0.75, 3.75], "aspect": 1 },
  "cells": [
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "text('A', A)",
          "display": { "text-anchor": "top-right", "text-offset": [-8, 8] }
        },
        { "value": "text('B', B)", "display": { "text-anchor": "left", "text-offset": [10, 0] } },
        { "value": "text('C', C)", "display": { "text-anchor": "bottom", "text-offset": [0, -10] } }
      ]
    },
    { "value": "[A, B, C]" },
    { "value": "polygon([A, B, C])" },
    {
      "folder": "Corners",
      "cells": [
        { "value": "A := (0, 0)", "editable": true },
        { "value": "B := (4, 0.5)", "editable": true },
        { "value": "C := (1.5, 3)", "editable": true }
      ]
    }
  ]
}
```
