---
tags: [adversarial, lists, fft, points, sliders]
order: 360
section: adversarial
draft: true
---

```json
{
  "view": { "x-range": [-6,262], "y-range": [-10,150] },
  "cells": [
    { "text":"# The spectrum of 256 samples\n\n256 samples of two sine waves, one at three times the frequency of the other and half its height, and the size of each term of their discrete Fourier transform. Drag `a` and the two peaks move apart, with their mirror images coming in from the right." },
    { "value":"a := 0.35","slider":{"min":0.1,"max":1} },
    { "value":"{ (k, abs(F[k])) : k in 0..255 }","display":{"point-size":4,"point-draggable":false} },
    { "value":"L := [ sin(k * a) + sin(3 * k * a) / 2 : k in 1..256 ]" },
    { "value":"F := fft(L)" },
    { "text":"**What went wrong.** The $n$ results of a transform of $n$ values are $n$ different nodes, and each held all $n$ inputs: $n^2$ references between them, 66,822 for these 256 values. Every node in the compiler was a single number, so nothing could stand between $n$ readers and $n$ values. There is now a node that is a whole list, which each result refers to once: 1799 references. This plot's transform took 449 ms to compile and takes 19 ms, and 1024 samples take 70 ms where they would have taken about 2.5 s." }
  ]
}
```
