# Definitions and equations

`:=` defines a name or a function; `=` states an equation, which draws.

## Definition {#define}

- **Form:** `a := e`
- **In short:** name a value

`a := e` defines the name `a`, which any other cell can use, whatever the order of the cells; a definition draws nothing.

A name is defined once, in one cell. A definition whose right side is a literal is a constant and folds into what uses it; a slider is declared on the cell, not in the expression.

```samples
source: a := 2
reads as: a := 2
status: defines

source: y = a * f(x)
with: a := 2
with: f(t) := exp(-t * t)
reads as: y = a * f(x)
status: draws
note: Uses definitions from other cells.

source: a := b := 2
status: error
error: a cell makes one definition
note: One definition per statement.
```

## Function definition {#function}

- **Form:** `f(t) := e`
- **In short:** define a function

`f(t) := e` defines a function of the parameters `t`, …; it is called as written, `f(2)`. A parameter is a name, or a pattern that names the components of a tuple, `F((c, n)) := …`.

A pattern parameter reads its argument as `(u, v) := p` does: `F((c, n)) := c^2 + n` is `F(s) := s[0]^2 + s[1]`, and its argument must have two components. `(a,)` names the component of a 1-tuple. A complex number passed to a pattern of two is the point `(re, im)`.

```samples
source: f(t) := exp(-t * t)
reads as: f(t) := exp(-t * t)
status: defines

source: F((c, n)) := (c^2 + z, n + 1)
reads as: F((c, n)) := (c ** 2 + z, n + 1)
status: defines
note: One parameter, a 2-tuple: `c` is its first component and `n` its second.

source: F((1, 2, 3))
with: F((c, n)) := c - n
reads as: F((1, 2, 3))
status: error
error: `(c, n)` names 2 components, and F's argument is a 3-tuple

source: f(2) := 3
status: error
error: only a name goes on the left of `:=`
note: A parameter is a name or a pattern of names.
```

## Curve {#curve}

- **Form:** `y = e`
- **In short:** the curve of y over x

An equation with an axis alone on one side is a curve; an axis is not a name, so `:=` cannot define it.

```samples
source: y = sin(x)
reads as: y = sin(x)
status: draws
note: The curve of y over x.

source: y := sin(x)
reads as: y := sin(x)
status: error
error: `y` is an axis of the view, so a cell cannot define it; to draw the curve write `y = sin(x)`
```

```samples hidden
source: y(t) := t
reads as: y(t) := t
status: error
error: `y` is an axis of the view
```

## Implicit curve {#equation}

- **Form:** `e = e`
- **In short:** where two sides are equal

Any other equation is an implicit curve, drawn where its two sides are equal; only `:=` defines.

```samples
source: x^2 + y^2 = 1
reads as: x ** 2 + y ** 2 = 1
status: draws
note: The unit circle.

source: f(x, y) = x + y
with: f(a, b) := a * b
reads as: f(x, y) = x + y
status: draws
note: An equation whose left side calls `f`, not a definition.

source: (x^2 + y^2 - 1)^2 = 0
reads as: (x ** 2 + y ** 2 - 1) ** 2 = 0
status: draws
note: The unit circle, though the side only touches 0: a power or an `abs` against 0 is drawn from what is inside it, `x^2 + y^2 - 1 = 0`.

source: 1 - cos(x - y) = 0
reads as: 1 - cos(x - y) = 0
status: draws
note: The lines `x - y = 2 k pi`, where the side only touches 0: they are traced where it reaches 0, and take a dash and a halo like any line.
```

```json live
{
  "title": "Definitions in any order",
  "definition": {
    "view": {
      "x-range": [-4, 4],
      "y-range": [-0.7, 2.3]
    },
    "cells": [
      {
        "id": "curve",
        "value": "y = a * f(x - c) + f(x + c)"
      },
      {
        "id": "f",
        "value": "f(t) := exp(-t * t)"
      },
      {
        "id": "a",
        "value": "a := 2"
      },
      {
        "id": "c",
        "value": "c := 1.5"
      }
    ]
  }
}
```
