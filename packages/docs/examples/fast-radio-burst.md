---
tags: [scalar-field, sums, points, tex, sliders, 2d]
order: 139
section: waves
see: [points, color-fields]
draft: true
---

```json
{
  "view": { "x-range": [-225, 480], "y-range": [0.925, 1.71] },
  "style": {
    "grid-major-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false
  },
  "cells": [
    {
      "text": "# A fast radio burst, dedispersed\n\nA radio flash a few milliseconds long reaches a telescope as a curved streak, because thin gas in space delays the low frequencies more than the high ones. Drag the teal handle to guess how much gas it crossed, its dispersion measure (DM). Each frequency is shifted back by the delay that the guess predicts. As the guess nears the truth, the streak straightens and the gold curve, the sum of all channels, rises to a sharp spike.\n\nThe teal curve shows the height of that spike for every guess. Surveys find bursts and measure their DM by looking for its peak."
    },
    { "value": "trial := 0", "slider": { "min": 0, "max": 600, "step": 1 } },
    {
      "text": "`DM` is the true value, in parsecs per cubic centimeter. It starts at 375, the first fast radio burst ever found, which [Lorimer's group discovered in 2007](https://arxiv.org/abs/0709.4301) in data recorded in 2001."
    },
    { "value": "DM := 375", "slider": { "min": 100, "max": 500, "step": 1 } },
    {
      "text": "The time that a radio wave of frequency $\\nu$ loses on the way is\n\n$$t(\\nu) = 4.149\\ \\text{ms} \\times \\mathrm{DM} \\times \\Big(\\frac{\\nu}{\\text{GHz}}\\Big)^{-2}, \\qquad \\mathrm{DM} = \\int_0^d n_e\\,dl.$$\n\nDM is the number of electrons in a column from us to the source, so the sweep counts them. `late(f)` is the delay per unit of DM, measured from the top of the band."
    },
    { "value": "K := 4.148808" },
    { "value": "fB := 1.2285" },
    { "value": "fT := 1.5165" },
    { "value": "late(f) := K * (f^(-2) - fT^(-2))" },
    {
      "text": "The receiver has 96 channels, each 3 MHz wide, as the one that caught the burst did. The flash is a Gaussian in time, 4.6 ms wide at half its height. `P` is the mean of the 96 channels, the gold curve."
    },
    { "value": "w := 1.95" },
    { "value": "fc(c) := fB + 0.003 * (c - 0.5)" },
    { "value": "G(u) := exp(-u^2 / (2 * w^2))" },
    { "value": "P(t) := sum(G(t - (DM - trial) * late(fc(c))), c in 1..96) / 96" },
    { "text": "`peak(d)` is the top of the summed pulse when the guess is off by `d`." },
    {
      "value": "peak(d) := max([ sum(G(clamp(d * late(fB), -12, 12) * m / 12 - d * late(fc(c))), c in 1..96) : m in 0..12 ]) / 96"
    },
    { "value": "Xd(D) := D - 140" },
    { "value": "Ys(p) := 0.99 + 0.14 * p" },
    { "value": "Yp(p) := 1.54 + 0.14 * p" },
    { "value": "pulse := if(@colorScheme == 'dark', color('#e9c46a'), color('#b07d00'))" },
    {
      "value": "(Xd(trial), Ys(peak(DM - trial)))",
      "display": { "point-color": "#2a9d8f", "point-drags": ["trial"] }
    },
    {
      "value": "tex('\\text{trial DM} = ${trial}', (Xd(trial), Ys(peak(DM - trial))))",
      "display": {
        "text-anchor": "bottom",
        "text-offset": [0, -12],
        "text-size": 15,
        "text-digits": 3,
        "text-color": "#2a9d8f",
        "text-halo-width": 3
      }
    },
    {
      "value": "[tex('\\text{all 96 channels added}', (455, Yp(0.85))), tex('\\text{peak} = ${100 * peak(DM - trial)}\\%\\text{ of the flash}', (455, Yp(0.55)))]",
      "display": {
        "text-anchor": "right",
        "text-size": 15,
        "text-digits": 3,
        "text-color": "pulse"
      }
    },
    {
      "value": "tex('\\text{still }${abs(DM - trial) * late(fB)}\\text{ ms of sweep across the band}', (450, 1.497))",
      "display": {
        "text-anchor": "right",
        "text-size": 15,
        "text-digits": 3,
        "text-color": "#ffffff",
        "text-halo-width": 2,
        "text-halo-color": "#000000"
      }
    },
    {
      "folder": "Axis labels",
      "collapsed": true,
      "cells": [
        {
          "value": "{ tex('${f}\\text{ GHz}', (-148, f)) : f in [1.3, 1.4, 1.5] }",
          "display": { "text-anchor": "right", "text-size": 13, "text-digits": 2 }
        },
        {
          "value": "{ tex('${t}\\text{ ms}', (t, 1.222)) : t in -100..400..100 }",
          "display": { "text-anchor": "top", "text-size": 13 }
        },
        {
          "value": "{ tex('${D}', (Xd(D), 0.98)) : D in 0..600..100 }",
          "display": { "text-anchor": "top", "text-size": 13 }
        },
        {
          "value": "tex('\\text{trial DM (pc cm}^{-3}\\text{)}', (160, 0.953))",
          "display": { "text-anchor": "top", "text-size": 13 }
        }
      ]
    },
    {
      "text": "The dashed line marks 25 pc cm$^{-3}$, all the electrons that a model of the Milky Way puts along this line of sight. The burst showed fifteen times that, so it came from far outside the galaxy. For bursts traced to a host galaxy, DM grows with distance, which [counts the ordinary matter](https://arxiv.org/abs/2005.13161) between galaxies."
    },
    {
      "value": "tex('\\text{the Milky Way: 25}', (Xd(25), Ys(0.5)))",
      "display": {
        "text-anchor": "bottom-left",
        "text-size": 13,
        "text-offset": [-4, -2],
        "text-opacity": 0.8
      }
    },
    {
      "value": "segment((Xd(25), Ys(0)), (Xd(25), Ys(0.5)))",
      "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-dash": "dashed" }
    },
    {
      "value": "{ segment((Xd(D), 0.99), (Xd(D), 0.984)) : D in 0..600..100 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1 }
    },
    {
      "value": "segment((Xd(0), 0.99), (Xd(600), 0.99))",
      "display": { "line-color": "#8a8a8a", "line-width": 1 }
    },
    {
      "value": "line([ (Xd(D), Ys(peak(DM - D))) : j in -70..70, D := clamp(DM + 3 * sinh(j / 12), 0, 600) ])",
      "display": { "line-color": "#2a9d8f", "line-width": 2 }
    },
    {
      "value": "y = if(abs(x - 160) <= 300, Yp(P(x)))",
      "display": { "line-color": "pulse", "line-width": 2 }
    },
    {
      "value": "if(abs(x - 160) <= 300 && abs(y - 1.3725) <= 0.144, G(x - (DM - trial) * late(fc(floor((y - fB) / 0.003) + 1))))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 1), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    {
      "text": "The spike is narrow. A guess that is 5 units off keeps 80% of the peak, and one that is 12 off keeps less than half. So a search has to step through closely spaced guesses, and a detection measures DM precisely. Lorimer's burst is $375 \\pm 1$.\n\nThis plot has no noise. In real data, adding 96 lined-up channels lifts a faint flash out of the noise by about $\\sqrt{96} \\approx 10$. [The chirp of two black holes](/examples/gravitational-wave-chirp) is also found by matching trial shapes."
    }
  ]
}
```
