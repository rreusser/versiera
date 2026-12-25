/**
 * Names people bring from elsewhere, and what is written here instead
 * (tickets 1430, 2781). A row is a hint, not a synonym: the name stays
 * undefined, and the message about it says what to write. A name that
 * differs from ours only in case (`Re`, `Gamma`) needs no row.
 *
 * Plain data. The catalog's test checks that every `name` is in it, and
 * `other-names.test.ts` that every example draws.
 */

export interface OtherName {
  /** Where the name comes from. */
  readonly from: 'mathematics' | 'programming' | 'Mathematica' | 'Desmos' | 'drawing';
  /** The function here that is the same, called with the same arguments. */
  readonly name?: string;
  /** What to write, when it is no function of the same arguments. */
  readonly say?: string;
  /** What `say` shows, as a cell of its own. */
  readonly example?: string;
  /** The name is used as a value, not called. */
  readonly value?: true;
}

const same = (from: OtherName['from'], names: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(names).map(([k, name]) => [k, { from, name }]));

const saying = (
  from: OtherName['from'],
  names: readonly string[],
  row: Omit<OtherName, 'from' | 'name'>
) => Object.fromEntries(names.map(k => [k, { from, ...row }]));

export const OTHER_NAMES: Readonly<Record<string, OtherName>> = {
  ...same('mathematics', {
    ln: 'log',
    arcsin: 'asin',
    arccos: 'acos',
    arctan: 'atan',
    arccot: 'acot',
    arcsec: 'asec',
    arccsc: 'acsc',
    arcsinh: 'asinh',
    arccosh: 'acosh',
    arctanh: 'atanh',
    sgn: 'sign',
    signum: 'sign',
    tg: 'tan',
    ctg: 'cot',
    cosec: 'csc',
    zeta: 'riemannZeta',
    J0: 'besselj0',
    J1: 'besselj1',
    Y0: 'bessely0',
    Y1: 'bessely1',
    real: 're',
    imag: 'im',
    norm: 'abs',
    magnitude: 'abs',
  }),
  ...same('Mathematica', { ceiling: 'ceil', conjugate: 'conj' }),
  ...same('programming', { len: 'length', size: 'length', count: 'length' }),
  ...saying('Desmos', ['nthroot', 'root'], {
    say: 'the n-th root of `x` is written `x^(1/n)`, as in `y = x^(1/3)`',
    example: 'y = x^(1/3)',
  }),
  ...saying('programming', ['range'], {
    say: 'a range is written `a..b`, or `a..b..step`, as in `L := 1..5`',
    example: 'L := 1..5',
  }),
  ...saying('mathematics', ['infinity', 'inf', 'oo'], {
    say: 'infinity has no name here, so write a large number, as in `10^6`',
    value: true,
  }),
  // D68: what a newcomer calls the drawings.
  ...same('drawing', { polyline: 'line' }),
  ...saying('drawing', ['rectangle', 'rect', 'square'], {
    say: 'write its four corners, as in `polygon((0, 0), (2, 0), (2, 1), (0, 1))`',
    example: 'polygon((0, 0), (2, 0), (2, 1), (0, 1))',
  }),
  ...saying('drawing', ['ellipse'], {
    say: 'an ellipse is a curve, as in `{ (2*cos(t), sin(t)) : 0 <= t <= 2*pi }`',
    example: '{ (2*cos(t), sin(t)) : 0 <= t <= 2*pi }',
  }),
  ...saying('drawing', ['arc'], {
    say: 'an arc is a curve, as in `{ (cos(t), sin(t)) : 0 <= t <= 1 }`',
    example: '{ (cos(t), sin(t)) : 0 <= t <= 1 }',
  }),
  ...saying('drawing', ['disk', 'disc'], {
    say: 'a disk is `circle(c, r)` with `"circle-fill-opacity": 1` in its display',
    example: 'circle((0, 0), 1)',
  }),
  ...saying('drawing', ['vector'], {
    say: 'an arrow is `segment(p, q)` with `"line-head": "end"` in its display',
    example: 'segment((0, 0), (1, 1))',
  }),
  ...saying('drawing', ['label'], {
    say: "a label is written `text(s, p)`, as in `text('A', (1, 2))`",
    example: "text('A', (1, 2))",
  }),
  ...saying('drawing', ['shader'], {
    say: 'a shader is a cell of its own, with `shader` in place of `value`',
  }),
};
