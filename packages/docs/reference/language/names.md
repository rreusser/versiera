# Names

What a name may be, and what it refers to.

## Name {#name}

- **Form:** `k, x1, theta`
- **In short:** a letter, then letters and digits

A name starts with a letter or `_` and goes on with letters, digits and `_`; `true`, `false`, `in` and `return` are reserved, and `i` alone is the imaginary unit.

```samples
source: { (i, j) : i in 1..10..1, j in 1..10..1 }
status: error
error: `i` is the imaginary unit
note: Name the parameter something else; `i2` is an ordinary name.
```

## What a name refers to {#scope}

- **Form:** `y = k * x`
- **In short:** parameter, cell, axis, host, library

A name is, first found: a parameter of the function it is in, a definition in any cell, an axis or `z`, a host value, or a library function or constant; anything else is an error.

A cell may not define an axis. A cell that defines `z` or a library name replaces it, with a warning for a library name. No cell can define a name that starts with `@`. Two definitions that use each other are an error.

The message about an undefined name says what was probably meant: the closest name (`sin` for `Sin`), or the name used here (`log` for `ln`). For a value it also offers a slider: `a := 1`.

```samples
source: y = k * x
reads as: y = k * x
status: error
error: `k` is not defined
note: Only the axes are free variables.

source: f(x) := x^2
reads as: f(x) := x ** 2
status: defines
note: Inside `f`, `x` is the parameter, not the axis.

source: y = pi * x
reads as: y = pi * x
status: draws
note: `pi` comes from the library.

source: a := b
with: b := a
reads as: a := b
status: error
error: is defined in terms of itself
```

```samples hidden
source: y = sin(x) / x
reads as: y = sin(x) / x
status: draws
```

See also: [Functions and constants](/functions)
