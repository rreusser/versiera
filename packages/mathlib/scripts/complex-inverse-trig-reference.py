"""
Reference values for the complex inverse trigonometric and hyperbolic
functions (ticket 1098), from mpmath at 2048 bits
(mpmath, https://mpmath.org, BSD 3-clause license; used only to compute
the table, none of its code is copied).

Run once, from the repository root:

    python3 packages/core/scripts/complex-inverse-trig-reference.py

It writes packages/mathlib/src/numerics/reference/complex-inverse-trig.json,
which `src/numerics/complex-inverse-trig.test.ts` reads; the tests need no Python.

Every input is a double, so mpmath sees it exactly, and every output is
mpmath's value rounded to the nearest double. Points lie off the branch
cuts: on a cut, mpmath's side convention is not C99's (signed zeros pick
the side there, and the tests check those against hand values). Near a
cut the imaginary (or real) part is ±1e-12 or ±1e-300, so the table
pins both sides of each cut.

Regions:
- grid: Re and Im in [-4, 4], off the axes.
- cut: next to each function's branch cuts, both sides.
- branch: next to the branch points ±1 and ±i.
- small: |z| from 1e-300 to 1e-4.
- large: |z| from 1e4 to 1e300.
"""

import json
import os

import mpmath
from mpmath import mp, mpc, mpf

# mpmath's atanh is (log(1 + z) − log(1 − z)) / 2, which cancels for small
# z: at |z| = 1e-300 it needs 1000 bits more than the 53 kept.
mp.prec = 2048

NAMES = ['asin', 'acos', 'atan', 'asinh', 'acosh', 'atanh']
FN = {
    'asin': mp.asin,
    'acos': mp.acos,
    'atan': mp.atan,
    'asinh': mp.asinh,
    'acosh': mp.acosh,
    'atanh': mp.atanh,
}

# Which axis each function's cuts lie on, and where on it.
# 'real': the real axis with |x| > 1 (acosh: x < 1).
CUTS = {
    'asin': ('real', [1.0000001, 1.5, 2.0, 10.0, 1e5, -1.0000001, -1.5, -2.0, -10.0, -1e5]),
    'acos': ('real', [1.0000001, 1.5, 2.0, 10.0, 1e5, -1.0000001, -1.5, -2.0, -10.0, -1e5]),
    'atanh': ('real', [1.0000001, 1.5, 2.0, 10.0, 1e5, -1.0000001, -1.5, -2.0, -10.0, -1e5]),
    'acosh': ('real', [0.9999999, 0.5, 0.0, -0.5, -0.9999999, -1.0000001, -2.0, -10.0, -1e5]),
    'atan': ('imag', [1.0000001, 1.5, 2.0, 10.0, 1e5, -1.0000001, -1.5, -2.0, -10.0, -1e5]),
    'asinh': ('imag', [1.0000001, 1.5, 2.0, 10.0, 1e5, -1.0000001, -1.5, -2.0, -10.0, -1e5]),
}
OFFSETS = [1e-12, -1e-12, 1e-300, -1e-300]


def points(name):
    out = []
    steps = [-4.0, -2.75, -1.5, -1.0, -0.625, -0.25, 0.125, 0.5, 1.0, 1.25, 2.5, 3.75]
    for a in steps:
        for b in steps:
            out.append(('grid', a, b))
    axis, along = CUTS[name]
    for t in along:
        for e in OFFSETS:
            out.append(('cut', t, e) if axis == 'real' else ('cut', e, t))
    for bp in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)]:
        # No offset is zero: a point on an axis may be on a cut.
        for d in [(1e-8, 1e-8), (-1e-8, 1e-8), (1e-8, -1e-8), (-1e-8, -1e-8),
                  (1e-4, 1e-6), (-1e-4, -1e-6), (1e-6, 1e-4), (-1e-6, -1e-4)]:
            out.append(('branch', bp[0] + d[0], bp[1] + d[1]))
    for r in [1e-300, 1e-150, 1e-20, 1e-8, 1e-4]:
        for a, b in [(1, 0.5), (-0.5, 1), (-1, -0.25), (0.75, -1)]:
            out.append(('small', a * r, b * r))
    for r in [1e4, 1e10, 1e100, 1e300]:
        for a, b in [(1, 0.5), (-0.5, 1), (-1, -0.25), (0.75, -1)]:
            out.append(('large', a * r, b * r))
    return out


def main():
    rows = []
    for name in NAMES:
        for region, x, y in points(name):
            w = FN[name](mpc(mpf(x), mpf(y)))
            rows.append([name, region, x, y, float(w.real), float(w.imag)])
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, '..', 'src', 'numerics', 'reference', 'complex-inverse-trig.json')
    with open(path, 'w') as f:
        f.write('{\n')
        f.write('  "source": "packages/core/scripts/complex-inverse-trig-reference.py (mpmath %s, %d bits)",\n' % (mpmath.__version__, mp.prec))
        f.write('  "columns": ["name", "region", "re", "im", "f.re", "f.im"],\n')
        f.write('  "rows": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in rows))
        f.write('\n  ]\n}\n')
    print('wrote %d rows to %s' % (len(rows), os.path.normpath(path)))


if __name__ == '__main__':
    main()
