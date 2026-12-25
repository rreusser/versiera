# The complex variable

`z`, the point `x + i*y`: an expression in it draws as a complex field.

## The complex variable {#z}

- **Form:** `z`
- **In short:** x + i\*y

`z` is `x + i*y`, so a complex expression in `z` needs no setup and draws as a complex field, a domain coloring; `view.complex` renames it.

On its branch cut a function takes the value the C standard library gives, which for a number on the real axis is the one just above it. So `asin(z)` at z = 3 is 1.571 + 1.763i, and `acos` and `atanh` beyond 1 follow the same rule. Mathematica gives the conjugate, 1.571 - 1.763i.

```samples
source: (z - 1) / (z + 1)
reads as: (z - 1) / (z + 1)
status: draws
note: A Möbius map, as a complex field.
```

See also: [Color a complex field](/guide/color?s=color-a-complex-field)

```json live
{
  "title": "A Möbius map in z",
  "definition": {
    "view": {
      "x-range": [-3, 3],
      "aspect": 1
    },
    "cells": [
      {
        "id": "field",
        "value": "(z - 1) / (z + 1)"
      }
    ]
  }
}
```
