# Ranges

`a..b`: a finite list of numbers, with an optional step.

## Range {#range}

- **Form:** `a..b`
- **In short:** a, a + 1, … up to b

`a..b` is the list `a, a + 1, …` up to and including `b`; the ends need not be whole, and a range that cannot reach its end is empty.

A range is never an interval: `t in 0..2*pi` is the seven whole steps 0 to 6. For every value between two ends, write `0 <= t <= 2*pi`.

A list or set written as exactly one range holds its members: `{1..3}` is `{1, 2, 3}` and `[1..3]` is `[1, 2, 3]`. A range beside other members, as in `{1..2, 5..6}`, is an error: join them, `set(join(1..2, 5..6))`. For one list in a set, write `{[1..3]}`.

```samples
source: { (k, 0) : k in 1..5 }
reads as: { (k, 0) : k in 1..5 }
status: draws
note: Five points, at 1, 2, 3, 4, 5.

source: { (k, 0) : k in 3..1 }
reads as: { (k, 0) : k in 3..1 }
status: draws
note: Empty: nothing is drawn, and nothing is wrong.

source: x*y = {1..4}
reads as: x * y = { 1..4 }
status: draws
note: A set written as one range holds its members: four curves, as `x*y = {1, 2, 3, 4}`.

source: x*y = {1..2, 5..6}
status: error
error: a range is a set's only member or none
```

## Stepped range {#range-step}

- **Form:** `a..b..h`
- **In short:** from a to b by h

`a..b..h` steps by `h`: member `i` is `a + i*h`, the last counts when it lands within rounding of `b`, and a negative step counts down.

A step of 0 is an error, written or computed; a slider that moves a step to 0 draws nothing until it moves off.

```samples
source: { (t, 0) : t in 0..1..0.25 }
reads as: { (t, 0) : t in 0..1..0.25 }
status: draws
note: Five points, the last exactly at 1.

source: { (k, 0) : k in 10..1..-3 }
reads as: { (k, 0) : k in 10..1..-3 }
status: draws
note: A countdown: 10, 7, 4, 1.

source: { (k, 0) : k in 1..3..0 }
reads as: { (k, 0) : k in 1..3..0 }
status: error
error: a range's step is 0
```

```samples hidden
source: { (k, 0) : k in 1..3..(1 - 1) }
reads as: { (k, 0) : k in 1..3..1 - 1 }
status: error
error: a range's step is 0
```
