---
tags: [parametric, drawings, tex, sliders, 2d]
order: 159.5
section: geometry
see: [piecewise, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-4.2, 4.2], "y-range": [-0.09, 0.56] },
  "cells": [
    {
      "text": "# Sums of uniform numbers\n\nAdd up `n` random numbers, each drawn evenly from 0 to 1, and the sum has the blue density. The dashed orange curve is the normal density with the same mean, $n/2$, and the same variance, $n/12$. The shading shows where they differ. Drag `n` up from 1. The density is a box, then a triangle, then three pieces of parabola, and by 6 it is hard to tell from the normal curve, as the central limit theorem predicts."
    },
    { "value": "n := 3", "slider": { "min": 1, "max": 12, "step": 1 } },
    { "value": "(c, 0)", "display": { "point-color": "#e63946" } },
    {
      "text": "The density of the sum, the Irwin–Hall distribution, is a polynomial of degree $n - 1$ on each interval between whole numbers:\n\n$$f_n(s) = \\frac{1}{(n-1)!} \\sum_{k=0}^{\\lfloor s \\rfloor} (-1)^k \\binom{n}{k} (s - k)^{n-1}, \\qquad 0 \\le s \\le n.$$"
    },
    { "value": "sd := sqrt(n / 12)" },
    {
      "value": "IH(s) := if(s < n, sum(if(s > k, (-1)^k * binomial(n, k) * (s - k)^(n - 1), 0), k in 0..n) / factorial(n - 1), 0)"
    },
    { "value": "G(s) := exp(-(s - n / 2)^2 / (2 * sd^2)) / (sd * sqrt(2 * pi))" },
    {
      "text": "Both curves are drawn in standard deviations from the mean, so that every `n` fits the same axes."
    },
    { "value": "ih(q) := sd * IH(n / 2 + sd * q)" },
    { "value": "g(q) := sd * G(n / 2 + sd * q)" },
    {
      "value": "{ (q, ih(q)) : -4.2 <= q <= 4.2 }",
      "display": { "line-color": "#4ea8de", "line-width": 3 }
    },
    {
      "value": "{ (q, g(q)) : -4.2 <= q <= 4.2 }",
      "display": { "line-color": "#ff9f1c", "line-dash": "dashed" }
    },
    {
      "value": "segment((c, 0), (c, 0.5))",
      "display": { "line-color": "#e63946", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "text": "Drag the red handle along the axis to compare the probability beyond it. For the sum it comes from the distribution function $F_n(s) = \\frac{1}{n!}\\sum_{k \\le s} (-1)^k \\binom{n}{k}(s - k)^n$, and for the normal curve it is $\\tfrac12 \\operatorname{erfc}(c/\\sqrt 2)$.\n\nNear the middle the two soon agree closely, but far out they do not. A sum of `n` numbers can never pass `n`, so beyond $\\sqrt{3n}$ standard deviations its probability is exactly zero."
    },
    {
      "value": "F(s) := sum(if(s > k, (-1)^k * binomial(n, k) * (s - k)^n, 0), k in 0..n) / factorial(n)"
    },
    { "value": "D := max([ abs(ih(q) - g(q)) : q in -4..4..0.02 ])" },
    {
      "value": "tex('P(\\text{sum} > c) = ${F(n / 2 - sd * c)}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "if(@colorScheme == 'dark', color('#4ea8de'), color('#1f6fa8'))"
      }
    },
    {
      "value": "tex('P(\\text{normal} > c) = ${erfc(c / sqrt(2)) / 2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 44],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "if(@colorScheme == 'dark', color('#ff9f1c'), color('#b85f00'))"
      }
    },
    {
      "value": "tex('\\text{largest difference} = ${D}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 76],
        "text-size": 20,
        "text-digits": 3
      }
    },
    {
      "value": "{ (q, y) : -4 <= q <= 4, min(ih(q), g(q)) <= y <= max(ih(q), g(q)) }",
      "display": {
        "region-fill-color": "#e63946",
        "region-fill-opacity": 1,
        "region-opacity": 0.45,
        "region-line-width": 0
      }
    },
    {
      "text": "A classic way to make normal random numbers was to add 12 uniform ones and subtract 6. At `n` = 12 the variance is exactly 1, and the largest difference in density is about 0.005, at the peak. The result never passes $\\pm 6$, though, as a normal number can. [The normal distribution](/examples/normal-distribution) shows the curve the sums approach."
    },
    { "value": "c := 1.5", "slider": { "min": -4, "max": 4 } }
  ]
}
```
