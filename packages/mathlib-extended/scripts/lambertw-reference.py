"""
Reference values of the Lambert W function for `src/numerics/lambertw.test.ts`
(ticket 1104), from mpmath at 40 significant digits, rounded to f64.

Run once from the repository root; the output is committed, and the tests
read it without running Python:

    python3 packages/mathlib-extended/scripts/lambertw-reference.py

Every input is an f64 number, and the value is W at that exact input. On the
branch cuts (Im z = 0, Re z < -1/e for W0, Re z < 0 for W-1) mpmath gives the
value approached from above, as `lambertw.ts` does. Points where W is infinite
(W-1 at 0) are left out: JSON has no infinity.
"""

import json
import math
import os

from mpmath import mp, mpf, mpc, lambertw, e

mp.dps = 40

EINV = float(1 / e)  # f64 nearest to 1/e, slightly above it

# -EINV itself is just below -1/e, where W is complex by about 1e-8i; the
# tests check separately that the kernels give -1 there.
real_w0 = [0.0]
real_wm1 = []
for k in range(1, 17):
    for m in (1.0, 2.5, 6.0):
        d = m * 10.0 ** -k
        if d < EINV:
            real_w0.append(-EINV + d)
            real_wm1.append(-EINV + d)
            real_w0.append(-d)
        real_w0.append(d)
for i in range(1, 400):
    x = -EINV + i * EINV / 400
    real_w0.append(x)
    real_wm1.append(x)
for i in range(0, 401):
    real_w0.append(i * 0.05)
for k in range(-300, 301, 7):
    real_w0.append(10.0 ** k)
    real_w0.append(3.7 * 10.0 ** k)
for k in range(17, 308, 7):
    real_wm1.append(-(10.0 ** -k))
    real_wm1.append(-(3.7 * 10.0 ** -k))
real_w0.append(1.7976931348623157e308)

complex_pts = []
for i in range(-16, 17):
    for j in range(-16, 17):
        complex_pts.append((i * 0.5 + 0.01, j * 0.5 + 0.003))
for i in range(0, 81):
    x = -8 + i * 0.1 + 0.0007
    for y in (0.0, 1e-9, -1e-9, 1e-4, -1e-4):
        complex_pts.append((x, y))
for r in (1e-12, 1e-7, 1e-4, 1e-2, 0.05, 0.2, 0.5):
    for a in range(24):
        t = 2 * math.pi * (a + 0.37) / 24
        complex_pts.append((-EINV + r * math.cos(t), r * math.sin(t)))
for r in (1e-300, 1e-30, 1e-8, 1e-3, 0.3, 1.0, 3.0, 30.0, 1e3, 1e8, 1e30, 1e100, 1e300):
    for a in range(24):
        t = 2 * math.pi * (a + 0.37) / 24
        complex_pts.append((r * math.cos(t), r * math.sin(t)))


def f64(x):
    return float(x)


def table_real(xs, k):
    out = []
    for x in sorted(set(xs)):
        w = lambertw(mpf(x), k)
        if isinstance(w, mpc):
            if w.imag != 0:
                raise ValueError(f'W_{k}({x!r}) is not real: {w}')
            w = w.real
        if not mp.isfinite(w):
            continue
        out.append([x, f64(w)])
    return out


def table_complex(pts, k):
    out = []
    for (x, y) in pts:
        w = lambertw(mpc(x, y), k)
        if not (mp.isfinite(w.real) and mp.isfinite(w.imag)):
            continue
        out.append([x, y, f64(w.real), f64(w.imag)])
    return out


data = {
    'source': 'mpmath ' + __import__('mpmath').__version__ + ', mp.dps = 40',
    'real': {'w0': table_real(real_w0, 0), 'wm1': table_real(real_wm1, -1)},
    'complex': {'w0': table_complex(complex_pts, 0), 'wm1': table_complex(complex_pts, -1)},
}

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, '..', 'src', 'numerics', 'lambertw-reference.json')
with open(path, 'w') as f:
    json.dump(data, f, separators=(',', ':'))
    f.write('\n')
print(path, {k: len(v) for k, v in data['real'].items()}, {k: len(v) for k, v in data['complex'].items()})
