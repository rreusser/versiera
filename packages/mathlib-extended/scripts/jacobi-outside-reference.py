"""Reference values of complex sn, cn, dn at real m outside [0, 1] (ticket 1140).

Writes test/numerics/jacobi-outside-reference.json. Needs Python alone: the
functions are integrated from their definition,

    s' = c d,  c' = -s d,  d' = -m s c,  (s, c, d)(0) = (0, 1, 1),

along a straight path from 0 to z, by Taylor series in fixed-point integers
of 160 bits (48 digits). It uses no transformation of the parameter or of the
argument, so it checks the kernel's independently. Before it writes, it
recomputes rows of `jacobi-reference.json`, which are mpmath's.

    python3 packages/mathlib-extended/scripts/jacobi-outside-reference.py
"""

import json
import os
import random
from fractions import Fraction

BITS = 160
ONE = 1 << BITS
TERMS = 40

HERE = os.path.join(os.path.dirname(__file__), '..', 'test', 'numerics')
MS = [-20, -3, -1, -0.5, -0.01, -1e-9, 1 + 1e-12, 1 + 1e-9, 1 + 1e-6, 1.01, 1.5, 4, 30]


def fix(x):
    return round(Fraction(x) * ONE)


def mul(a, b):
    return ((a[0] * b[0] - a[1] * b[1]) >> BITS, (a[0] * b[1] + a[1] * b[0]) >> BITS)


def size(a):
    return max(abs(a[0]), abs(a[1])) / ONE


def conv(a, b, n):
    re = im = 0
    for k in range(n + 1):
        p, q = a[k], b[n - k]
        re += p[0] * q[0] - p[1] * q[1]
        im += p[0] * q[1] + p[1] * q[0]
    return re >> BITS, im >> BITS


def integrate(points, m):
    """(s, c, d) at the last of `points`, along the lines between them; and the largest |s| met."""
    m = fix(m)
    s, c, d = (0, 0), (ONE, 0), (ONE, 0)
    worst = 1.0
    at = (0, 0)
    for target in points:
        end = (fix(target[0]), fix(target[1]))
        while at != end:
            S, C, D = [s], [c], [d]
            for n in range(TERMS):
                cd, sd, sc = conv(C, D, n), conv(S, D, n), conv(S, C, n)
                S.append((cd[0] // (n + 1), cd[1] // (n + 1)))
                C.append((-sd[0] // (n + 1), -sd[1] // (n + 1)))
                D.append((-((m * sc[0]) >> BITS) // (n + 1), -((m * sc[1]) >> BITS) // (n + 1)))
            # The step whose last terms are below 2^-150.
            rho = min(
                (2.0**-150 / max(size(X[n]), 1e-300)) ** (1 / n)
                for X in (S, C, D)
                for n in (TERMS - 1, TERMS)
            )
            left = (end[0] - at[0], end[1] - at[1])
            far = (left[0] / ONE) ** 2 + (left[1] / ONE) ** 2
            if far <= rho * rho:
                h, at = left, end
            else:
                f = fix(rho / far**0.5)
                h = ((left[0] * f) >> BITS, (left[1] * f) >> BITS)
                at = (at[0] + h[0], at[1] + h[1])

            def value(X):
                v = X[-1]
                for a in reversed(X[:-1]):
                    v = mul(v, h)
                    v = (v[0] + a[0], v[1] + a[1])
                return v

            s, c, d = value(S), value(C), value(D)
            worst = max(worst, size(s), size(c), size(d))
            if worst > 1e6:
                return None, worst
    return (s, c, d), worst


def functions(z, m):
    """sn, cn, dn as pairs of floats; None beside a pole."""
    x, y = z
    for path in ([z], [(x / 2 + 0.31, y / 2 - 0.23), z], [(x / 2 - 0.37, y / 2 + 0.29), z]):
        values, worst = integrate(path, m)
        # Rounding grows as the square of what the path meets, at most 1e12 of 1e48.
        if values is not None:
            return [[float(Fraction(p, ONE)) for p in v] for v in values]
    return None


def main():
    with open(os.path.join(HERE, 'jacobi-reference.json')) as f:
        known = json.load(f)['rows']
    rng = random.Random(1140)
    worst = 0.0
    compared = 0
    tried = [r for r in known if abs(complex(*r['z'])) < 8]
    for row in rng.sample(tried, 60):
        got = functions(row['z'], row['m'])
        if got is None:
            continue
        compared += 1
        for name, v in zip(('sn', 'cn', 'dn'), got):
            want = complex(*row[name])
            worst = max(worst, abs(complex(*v) - want) / max(1, abs(want)))
    print(f'against mpmath, {compared} rows with m in [0, 1]: {worst:.2e}')
    assert compared > 50 and worst < 1e-15

    rows = []
    for m in MS:
        # The periods shrink as 1/sqrt(|m|): a few of them each way.
        r = 8 / max(1, abs(m)) ** 0.5
        points = [(0.3, 0.0), (0.0, 0.4), (0.21, -0.17)]
        points += [(rng.uniform(-r, r), rng.uniform(-r, r)) for _ in range(21)]
        for z in points:
            v = functions(z, m)
            if v is None or max(abs(complex(*p)) for p in v) > 1e5:
                continue
            rows.append({'m': m, 'z': list(z), 'sn': v[0], 'cn': v[1], 'dn': v[2]})
    with open(os.path.join(HERE, 'jacobi-outside-reference.json'), 'w') as f:
        f.write('{\n  "source": "Taylor integration of the defining equations, 48 digits; ')
        f.write('scripts/jacobi-outside-reference.py",\n  "rows": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in rows))
        f.write('\n  ]\n}\n')
    print(f'{len(rows)} rows')


if __name__ == '__main__':
    main()
