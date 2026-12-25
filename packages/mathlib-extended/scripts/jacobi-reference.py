"""Reference values of the Jacobi elliptic functions (ticket 1102).

Writes test/numerics/jacobi-reference.json: sn, cn, dn of complex z at real
m in [0, 1] (`rows`) and of real u at any real m (`real`), from mpmath's `ellipfun` at 40 digits, rounded to f64;
and the amplitude (`am`, ticket 1143) as the inverse of mpmath's `ellipf`: rows
[m, u, phi] with u = F(phi | m), so am(u | m) = phi.
`test/numerics/jacobi.test.ts` reads the table; the tests never run Python.

    python3 packages/mathlib-extended/scripts/jacobi-reference.py

Needs mpmath (1.4.1 was used). The points are fixed by a seeded
generator, so a rerun writes the same file.
"""

import json
import os
import random

import mpmath

mpmath.mp.dps = 40

REAL_MS = [-20, -3, -0.5, 0, 1e-9, 0.3, 0.9, 1 - 1e-6, 1 - 1e-8, 1 - 1e-12, 1, 1 + 1e-9, 1.5, 4, 30]

MS = [0, 1e-300, 1e-12, 1e-6, 0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99, 0.999999, 1 - 1e-12, 1]


def periods(m):
    """K and K' at m (inf where one diverges)."""
    m = mpmath.mpf(m)
    k = mpmath.ellipk(m) if m < 1 else mpmath.inf
    kp = mpmath.ellipk(1 - m) if m > 0 else mpmath.inf
    return k, kp


def main():
    rng = random.Random(1102)
    rows = []
    for m in MS:
        k, kp = periods(m)
        # Spans of a few periods, capped where a period is infinite.
        sx = float(min(3 * k, 12)) if k != mpmath.inf else 12.0
        sy = float(min(3 * kp, 12)) if kp != mpmath.inf else 12.0
        pts = [(0.3, 0.0), (0.0, 0.4), (1.1, -0.7), (-2.5, 0.9)]
        pts += [(rng.uniform(-sx, sx), rng.uniform(-sy, sy)) for _ in range(28)]
        # A few far out, for the period reduction.
        pts += [(rng.uniform(-60, 60), rng.uniform(-60, 60)) for _ in range(4)]
        for x, y in pts:
            z = mpmath.mpc(x, y)
            vals = []
            for name in ('sn', 'cn', 'dn'):
                v = mpmath.ellipfun(name, z, m=mpmath.mpf(m))
                vals.append(v)
            if any(abs(v) > 1e8 for v in vals):
                continue  # next to a pole
            rows.append(
                {
                    'm': m,
                    'z': [x, y],
                    'sn': [float(vals[0].real), float(vals[0].imag)],
                    'cn': [float(vals[1].real), float(vals[1].imag)],
                    'dn': [float(vals[2].real), float(vals[2].imag)],
                }
            )
    real = []
    for m in REAL_MS:
        for u in [-37.3, -21.1, -9.7, -4.4, -2.05, -0.6, 0.6, 2.05, 4.4, 9.7, 21.1, 37.3] + [
            rng.uniform(-40, 40) for _ in range(12)
        ]:
            vals = [mpmath.ellipfun(name, mpmath.mpf(u), m=mpmath.mpf(m)) for name in ('sn', 'cn', 'dn')]
            real.append({'m': m, 'u': u, 'sncndn': [float(mpmath.re(v)) for v in vals]})
    am = []
    for m in REAL_MS:
        mm = mpmath.mpf(m)
        if m > 1:
            # am oscillates in [-asin(1/sqrt(m)), asin(1/sqrt(m))]; F is its inverse there.
            top = float(mpmath.asin(1 / mpmath.sqrt(mm)))
            phis = [top * f for f in (-0.999, -0.9, -0.6, -0.3, -0.05, 0.05, 0.3, 0.6, 0.9, 0.999)]
        elif m == 1:
            # am(u | 1) = gd(u), in (-pi/2, pi/2).
            phis = [f * 1.5707963 for f in (-0.9999, -0.99, -0.8, -0.4, -0.1, 0.1, 0.4, 0.8, 0.99, 0.9999)]
        else:
            phis = [-20.3, -9.42, -5.0, -1.6, -0.7, 0.7, 1.6, 5.0, 9.42, 20.3]
        for phi in phis:
            u = mpmath.ellipf(mpmath.mpf(phi), mm)
            am.append([m, float(u), phi])
    out = os.path.join(os.path.dirname(__file__), '..', 'test', 'numerics', 'jacobi-reference.json')
    with open(out, 'w') as f:
        f.write('{\n  "source": "mpmath ' + mpmath.__version__ + ' ellipfun, 40 digits; scripts/jacobi-reference.py",\n')
        f.write('  "rows": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in rows))
        f.write('\n  ],\n  "real": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in real))
        f.write('\n  ],\n  "am": [\n')
        f.write(',\n'.join('    ' + json.dumps(r) for r in am))
        f.write('\n  ]\n}\n')
    print(f'{len(rows)} rows -> {os.path.normpath(out)}')


if __name__ == '__main__':
    main()
