---
tags: [explicit, drawings, tex, sliders, 2d]
order: 159
section: geometry
see: [drawings, display]
draft: true
---

```json
{
  "view": { "x-range": [-4, 4], "y-range": [-0.06, 0.56] },
  "cells": [
    {
      "text": "# The normal distribution\n\nThe curve is the density of the standard normal distribution, $f(x) = e^{-x^2/2}/\\sqrt{2\\pi}$, with the area between $-a$ and $a$ shaded and the two tails, which are the rest, in gray. The colored area is the probability that a standard normal variable lands within $a$ of its mean. Drag `a`, or either blue handle along the curve, and read the probability above it."
    },
    { "value": "a := 1", "slider": { "min": 0, "max": 3.5 } },
    { "value": "f(t) := exp(-t^2 / 2) / sqrt(2 * pi)" },
    { "value": "{ (-a, f(a)), (a, f(a)) }", "display": { "point-color": "#1f77b4" } },
    {
      "text": "The area has no closed form in elementary functions, so it is written with a function of its own, the error function:\n\n$$P(|X| < a) = \\int_{-a}^{a} f(x)\\,dx = \\operatorname{erf}\\!\\left(\\frac{a}{\\sqrt 2}\\right).$$"
    },
    {
      "value": "tex('P(|X| < a) = \\operatorname{erf}(a/\\sqrt{2}) = ${erf(a / sqrt(2))}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3
      }
    },
    {
      "value": "{ (x, y) : -a <= x <= a, 0 <= y <= f(x) }",
      "display": { "region-fill-opacity": 1, "region-opacity": 0.35, "region-line-width": 0 }
    },
    { "value": "y = f(x)", "display": { "line-width": 3 } },
    {
      "value": "abs(x) > a && 0 <= y <= f(x)",
      "display": {
        "region-fill-color": "#8a8a8a",
        "region-fill-opacity": 0.3,
        "region-line-width": 0
      }
    },
    {
      "text": "Three values are worth remembering, as the 68–95–99.7 rule. Within one standard deviation lies 68.3% of the probability, within two 95.4%, and within three 99.7%. The usual 95% confidence interval is $|x| < 1.96$. Beyond four standard deviations lies less than one part in ten thousand."
    }
  ]
}
```
