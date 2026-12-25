---
tags: [adversarial, lists, points, sliders, sum]
order: 350
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-5,205], "y-range": [-2.5,9] },
  "cells": [
    { "text":"# A running sum\n\nThe small points are 200 samples of a sine wave, `sin(k * a)`, and the large ones are their running sum: point $k$ is the sum of the first $k + 1$ samples. Drag `a` to change the frequency. The sum swings between zero and about $1 / \\sin(a / 2)$, more slowly the lower the frequency." },
    { "value":"a := 0.3","slider":{"min":0.2,"max":1} },
    { "value":"{ (k, P[k]) : k in 0..199 }","display":{"point-size":5,"point-draggable":false} },
    { "value":"{ (k, L[k]) : k in 0..199 }","display":{"point-size":2.5,"point-opacity":0.6,"point-draggable":false} },
    { "value":"L := [ sin(k * a) : k in 1..200 ]" },
    { "value":"P := [ sum(L[j], j in 0..k) : k in 0..199 ]" },
    { "text":"**What went wrong.** `L[j]` with an index known only when the plot runs is one node that holds all $n$ members of `L`. That node was built again for each of the $n$ sums, the same each time, so the program held $n^2$ references where $n$ would do. With the node shared, four later steps turned out to repeat their work for each sum. A running sum of 400 values took 500 ms and takes 43 ms; twice the list is now twice the time, where it was four times." }
  ]
}
```
