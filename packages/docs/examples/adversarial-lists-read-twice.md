---
tags: [adversarial, lists, points, sliders]
order: 400
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-0.6,12.6], "y-range": [-0.4,8.6] },
  "cells": [
    { "text":"# Heron's rule on a whole list\n\nSix starting guesses for $\\sqrt c$, improved together: each column is the list before it put through Heron's rule, `(S + c / S) / 2`. However far off a guess starts, it roughly halves its distance for a few steps and then doubles its correct digits at each one, and every column from the sixth on sits on the line $y = \\sqrt c$. Drag `c`." },
    { "value":"c := 2","slider":{"min":0.5,"max":9} },
    { "value":"y = sqrt(c)","display":{"line-opacity":0.5} },
    {
      "folder": "The 13 columns of points",
      "collapsed": true,
      "cells": [
        { "value":"(0, S0)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(1, S1)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(2, S2)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(3, S3)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(4, S4)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(5, S5)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(6, S6)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(7, S7)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(8, S8)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(9, S9)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(10, S10)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(11, S11)","display":{"point-size":6,"point-draggable":false} },
        { "value":"(12, S12)","display":{"point-size":6,"point-draggable":false} }
      ]
    },
    {
      "folder": "The 12 steps",
      "collapsed": true,
      "cells": [
        { "value":"S0 := [0.25, 0.5, 1, 2, 4, 8]" },
        { "value":"S1 := (S0 + c / S0) / 2" },
        { "value":"S2 := (S1 + c / S1) / 2" },
        { "value":"S3 := (S2 + c / S2) / 2" },
        { "value":"S4 := (S3 + c / S3) / 2" },
        { "value":"S5 := (S4 + c / S4) / 2" },
        { "value":"S6 := (S5 + c / S5) / 2" },
        { "value":"S7 := (S6 + c / S6) / 2" },
        { "value":"S8 := (S7 + c / S7) / 2" },
        { "value":"S9 := (S8 + c / S8) / 2" },
        { "value":"S10 := (S9 + c / S9) / 2" },
        { "value":"S11 := (S10 + c / S10) / 2" },
        { "value":"S12 := (S11 + c / S11) / 2" }
      ]
    },
    { "text":"**What went wrong.** A definition that does arithmetic on a list is read once for each member wherever a list reads it, and it was built again at every read. Each step here reads the list before it twice, so a chain of $n$ steps built the first $2^n$ times: thirteen steps of a list of eight took 9.3 s. Each cell of the chain is also a list, and built every step under it again for each of its members. A step is now built once for each member it stands at. This plot took 6077 ms before and 15 ms now." }
  ]
}
```
