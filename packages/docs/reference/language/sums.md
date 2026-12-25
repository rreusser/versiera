# Sums and products

`sum` and `prod` over a range or a collection.

## Sum and product {#sum}

- **Form:** `sum(e, k in L), prod(e, k in L)`
- **In short:** Σ and Π over a range

`sum(e, k in C)` adds `e` as `k` takes each member of `C`, and `prod` multiplies; an empty sum is 0 and an empty product 1.

The body may be complex: `sum(z^k / k, k in 1..n)` is a field. `∈` may be written for `in`, and other clauses follow: `sum(k, k in 1..10, k % 2 == 0)` is 30.

```samples
source: y = sum(sin((2*k - 1)*x) / (2*k - 1), k in 1..n)
with: n := 8
reads as: y = sum(sin((2 * k - 1) * x) / (2 * k - 1), k in 1..n)
status: draws
note: The first `n` odd harmonics of a square wave.

source: y = x * prod(1 - x^2 / k^2, k in 1..20)
reads as: y = x * prod(1 - x ** 2 / k ** 2, k in 1..20)
status: draws
note: Euler's product for sin(πx)/π, to 20 factors.

source: y = x + sum(k, k in 0..10..2)
reads as: y = x + sum(k, k in 0..10..2)
status: draws
note: A stepped range: 0 + 2 + … + 10 = 30.
```

```samples hidden
source: sum(z^k / k, k in 1..12)
reads as: sum(z ** k / k, k in 1..12)
status: draws

source: e2 := sum(1 / k^2, k in 1..1000)
reads as: e2 := sum(1 / k ** 2, k in 1..1000)
status: defines

source: y = sum(sin(k*x) / k, k in 1..n..2)
with: n := 9
reads as: y = sum(sin(k * x) / k, k in 1..n..2)
status: draws

source: y = sum(k, k in 0..10..0)
reads as: y = sum(k, k in 0..10..0)
status: error
error: a range's step is 0, so it never reaches its end; write a step other than 0
```

See also: [Functions and constants](/functions)

## The index and the range {#sum-index}

- **Form:** `k in a..b`
- **In short:** bound in the body; ends fixed

The index is bound only in the body and is whole when the range’s start and step are; the range’s ends and step are real numbers, and may follow a slider or the point.

The index may not be `i`, nor the index of an enclosing sum; an inner range may read an outer index. A slider that moves a step to 0 makes the value `NaN`, with no message yet.

```samples
source: y = sum((-1)^k * x^(2*k), k in 0..10)
reads as: y = sum((-1) ** k * x ** (2 * k), k in 0..10)
status: draws
note: `k` is whole, so `(-1)^k` is real.

source: y = sum(sum(k, k in 1..2), k in 1..3)
reads as: y = sum(sum(k, k in 1..2), k in 1..3)
status: error
error: `k` is taken by the sum, product or set around this sum

source: y = sum(k, k in 1..x)
reads as: y = sum(k, k in 1..x)
status: draws
note: Each point sums its own number of terms: a staircase.

source: y = x * sum(1 / k^2, k in 1..1000000)
reads as: y = x * sum(1 / k ** 2, k in 1..1000000)
status: draws
note: A sum that does not read `x` is computed once, so it may be long.
```

```samples hidden
source: y = sum(sin(k * x), k in 1..100000)
reads as: y = sum(sin(k * x), k in 1..100000)
status: error
error: is not supported yet (this sum runs 100000 terms)
```

Limits:

- More than 65536 terms that read `x`, `y` or a curve’s parameter, or more than 1048576 in any sum: sum fewer, or find a closed form. ([Limits today](/language/limits?s=limit-long-sum))
