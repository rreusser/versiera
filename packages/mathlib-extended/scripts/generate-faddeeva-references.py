"""
Reference values for the complex error-function family (ticket 1100;
the kernels are `src/numerics/faddeeva.ts`):
the Faddeeva function w(z) = exp(-z^2) erfc(-iz), erf, erfc and the
Fresnel integrals C, S (the pi/2 convention, as stdlib and mpmath), and
erfi and Dawson's F(z) = (sqrt(pi)/2) exp(-z^2) erfi(z) (ticket 1130), at
points over a wide region of the complex plane, computed with mpmath at
40 digits (60 for F, a product of a large and a small factor).

Run once, from the repository root, and commit the output; the tests
read the table and never run Python:

    python3 packages/mathlib-extended/scripts/generate-faddeeva-references.py

Points whose value is outside f64's range (|f| > 1e300 or < 1e-300, the
erf family's exp(-z^2) growth) are left out.
"""

import json
import os

import mpmath

mpmath.mp.dps = 40

FUNCTIONS = {
    'faddeeva': lambda z: mpmath.exp(-z * z) * mpmath.erfc(-1j * z),
    'erf': mpmath.erf,
    'erfc': mpmath.erfc,
    'fresnelc': mpmath.fresnelc,
    'fresnels': mpmath.fresnels,
    'erfi': mpmath.erfi,
    'dawson': lambda z: dawson(z),
}


def dawson(z):
    with mpmath.workdps(60):
        return mpmath.sqrt(mpmath.pi) / 2 * mpmath.exp(-z * z) * mpmath.erfi(z)


# Regions only some functions have: the real kernels of erfi and F
# (ticket 1130) are checked on a dense real line, far out included.
ONLY = {'real line': ['erfi', 'dawson']}


def frange(a, b, step):
    n = int(round((b - a) / step))
    return [a + i * step for i in range(n + 1)]


def regions():
    """Named point sets. Grid points are offset off the axes' lattice."""
    out = {}
    # Near the origin, where erf and the Fresnel integrals cancel.
    out['tiny'] = [
        complex(r * mpmath.cos(t), r * mpmath.sin(t))
        for r in [1e-12, 1e-8, 1e-5, 1e-3, 0.03]
        for t in [0.1, 0.9, 1.7, 2.6, 3.3, 4.4, 5.2, 6.0]
    ]
    out['|z| ≤ 3'] = [complex(x, y) for x in frange(-3, 3, 0.4) for y in frange(-3, 3, 0.4)]
    out['|z| ≤ 12'] = [
        complex(x + 0.013, y - 0.007) for x in frange(-12, 12, 1.6) for y in frange(-12, 12, 1.6)
    ]
    # Out to |z| = 1e4 along rays (both half planes); erf's values
    # overflow along most of them and are dropped there.
    out['|z| ≤ 1e4'] = [
        complex(r * mpmath.cos(t), r * mpmath.sin(t))
        for r in [15, 25, 40, 70, 120, 300, 1e3, 1e4]
        for t in [k * mpmath.pi / 8 + 0.01 for k in range(16)]
    ]
    out['real axis'] = [complex(x, 0) for x in frange(-30, 30, 1.03)]
    out['imaginary axis'] = [complex(0, y) for y in frange(-30, 30, 1.03)]
    # The Fresnel integrals' real-axis path in erf: the diagonals.
    out['diagonals'] = [
        complex(s * r, r) for s in [1, -1] for r in frange(-20, 20, 0.83)
    ]
    # Just off the axes (ticket 1130): w's and F's reflection and
    # cancellation, erfi's rotation onto them.
    out['near axes'] = [
        p
        for t in frange(-9, 9, 0.6)
        for e in [1e-12, 1e-6, 1e-2]
        for s in [1, -1]
        for p in [complex(t, s * e), complex(s * e, t)]
    ]
    out['real line'] = [complex(x, 0) for x in frange(-30, 30, 0.1031)] + [
        complex(s * x, 0)
        for s in [1, -1]
        for x in [1e-300, 1e-20, 1e-8, 1e-3, 40, 100, 1e3, 1e5, 1e10, 1e100, 1e300]
    ]
    return out


def fmt(v):
    return float(mpmath.nstr(v, 17))


def main():
    table = {}
    for name, f in FUNCTIONS.items():
        table[name] = {}
        for region, pts in regions().items():
            if name not in ONLY.get(region, [name]):
                continue
            rows = []
            for z in pts:
                z = complex(float(z.real), float(z.imag))
                v = f(mpmath.mpc(z.real, z.imag))
                m = abs(v)
                if m > 1e300 or (m < 1e-300 and m != 0):
                    continue
                rows.append([z.real, z.imag, fmt(v.real), fmt(v.imag)])
            table[name][region] = rows
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, '..', 'src', 'numerics', 'faddeeva.reference.json')
    with open(path, 'w') as fh:
        fh.write('{\n')
        names = list(table)
        for i, name in enumerate(names):
            fh.write(f'  {json.dumps(name)}: {{\n')
            regs = list(table[name])
            for j, reg in enumerate(regs):
                rows = ',\n      '.join(json.dumps(r) for r in table[name][reg])
                fh.write(f'    {json.dumps(reg, ensure_ascii=False)}: [\n      {rows}\n    ]')
                fh.write(',\n' if j < len(regs) - 1 else '\n')
            fh.write('  }' + (',\n' if i < len(names) - 1 else '\n'))
        fh.write('}\n')


main()
