# Real and complex numbers

Values are complex; a curve draws where its value is real.

## Drawn where real {#real-where-real}

- **Form:** `sqrt(-1)`
- **In short:** computed over ℂ, drawn where real

Values are complex, so `sqrt(-1)` is `i`, not an error; a line or a scalar field draws a point only where its value is real.

```samples
source: y = sqrt(x)
reads as: y = sqrt(x)
status: draws
note: Drawn for x ≥ 0; for x < 0 the value is imaginary.

source: y = sqrt(x)^2
reads as: y = sqrt(x) ** 2
status: draws
note: The whole line y = x: for x < 0, (i√|x|)² = x is real.
```
