/**
 * The `latex` target (ticket 0320): a statement as a reader would write
 * it, for typesetting with KaTeX or LaTeX.
 *
 * It prints the parsed AST directly. It never simplifies, and it undoes the parser's normal form where that form is
 * not how people write math: `a + (-1)·b` prints `a - b`, `x·y^{-1}`
 * prints `\frac{x}{y}`, and the complex literal `0 + 1i` prints `i`. An
 * equation keeps both sides and a definition keeps `:=` (as `\coloneqq`).
 *
 * A call prints through the operation's `latex` emit in the registry
 * (D12, ticket 0262) when it has one; otherwise as `\operatorname{name}`,
 * or plainly for a one-letter name such as `f(t)`. The language's `if`
 * prints as one `cases` block, however deep it nests (D45 B5, tickets
 * 2058, 2534).
 */

import type { AST, CallExpressionNode, ValueNode } from '../parser/ast.js';
import {
  SumNode,
  createRealNode,
  isDefinitionClause,
  isPatternClause,
  isRangeNode,
} from '../parser/ast.js';
import { type OperationRegistry, type LaTeXImpl, latexParens } from '@versiera/mathlib';
import { serialize } from '../parser/serialize.js';
import { escapeStringText } from '../parser/string-literal.js';
import { conditionalArguments, isConditionalCall } from '../analysis/conditional.js';

/** Binding strength, loosest first. */
const enum Prec {
  Statement = 0,
  Logic = 1,
  Compare = 2,
  Sum = 3,
  /** A leading minus: `-x` binds like a product. */
  Negation = 4,
  Product = 5,
  Power = 6,
  Atom = 7,
}

interface Printed {
  tex: string;
  prec: Prec;
}

const GREEK = new Set([
  'alpha',
  'beta',
  'gamma',
  'delta',
  'epsilon',
  'varepsilon',
  'zeta',
  'eta',
  'theta',
  'vartheta',
  'iota',
  'kappa',
  'lambda',
  'mu',
  'nu',
  'xi',
  'pi',
  'rho',
  'sigma',
  'tau',
  'upsilon',
  'phi',
  'varphi',
  'chi',
  'psi',
  'omega',
  'Gamma',
  'Delta',
  'Theta',
  'Lambda',
  'Xi',
  'Pi',
  'Sigma',
  'Phi',
  'Psi',
  'Omega',
]);

/**
 * A name as LaTeX: Greek letters as symbols, `x_1` subscripted, and any
 * other name of more than one letter in monospace (`\mathtt{zz}`), so a
 * name never reads as a product of letters (`z z`, ticket 1397).
 */
export function latexName(name: string): string {
  // A pattern's hidden name is its text (ticket 1910).
  if (name.startsWith('(')) {
    return name
      .replace(/,\)/g, ')')
      .replace(/[()]|[^(), ]+/g, t =>
        t === '(' ? '\\left(' : t === ')' ? '\\right)' : latexName(t)
      );
  }
  const under = /^([A-Za-z]+)_([A-Za-z0-9]+)$/.exec(name);
  if (under)
    return `${latexName(under[1])}_{${/^\d+$/.test(under[2]) ? under[2] : latexName(under[2])}}`;
  const digits = /^([A-Za-z]|[a-z]+)(\d+)$/.exec(name);
  if (digits && (digits[1].length === 1 || GREEK.has(digits[1])))
    return `${latexName(digits[1])}_{${digits[2]}}`;
  if (GREEK.has(name)) return `\\${name}`;
  if (name.length === 1) return name;
  return `\\mathtt{${name}}`;
}

/** A finite real as LaTeX: `1.5`, `2.5 \times 10^{-7}`. */
function latexNumber(n: number): string {
  if (Number.isNaN(n)) return '\\mathrm{NaN}';
  if (!Number.isFinite(n)) return n > 0 ? '\\infty' : '-\\infty';
  const text = String(n);
  const m = /^(-?[\d.]+)e([+-]\d+)$/.exec(text);
  if (!m) return text;
  const exponent = String(Number(m[2]));
  return m[1] === '1' ? `10^{${exponent}}` : `${m[1]} \\times 10^{${exponent}}`;
}

/** An exact rational; `fraction` when it was written with a `/`. */
interface Rational {
  num: bigint;
  den: bigint;
  fraction: boolean;
}

/** A finite real literal as an exact rational, from its shortest decimal text. */
function decimalRational(n: number): Rational | null {
  if (!Number.isFinite(n)) return null;
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(n));
  if (!m) return null;
  const digits = m[2] + (m[3] ?? '');
  const scale = (m[3]?.length ?? 0) - Number(m[4] ?? 0);
  let num = BigInt(digits) * (scale < 0 ? 10n ** BigInt(-scale) : 1n);
  if (m[1]) num = -num;
  return { num, den: scale > 0 ? 10n ** BigInt(scale) : 1n, fraction: false };
}

/**
 * A node that is a real number written with literals only (`3`, `-0.5`,
 * `1/4`, `-2/3`), as an exact rational; else null. The parser writes
 * `-x` as `(-1)·x` and `x/y` as `x·y^{-1}`.
 */
function literalRational(node: AST): Rational | null {
  if (isReal(node)) return decimalRational(node.value.value);
  if (node.type === 'Product') {
    let acc: Rational = { num: 1n, den: 1n, fraction: false };
    for (const f of node.factors) {
      const inverse =
        f.type === 'Power' &&
        f.terms.length === 2 &&
        isReal(f.terms[1]) &&
        f.terms[1].value.value === -1;
      const r = literalRational(inverse ? f.terms[0] : f);
      if (!r || (inverse && r.num === 0n)) return null;
      acc = inverse
        ? { num: acc.num * r.den, den: acc.den * r.num, fraction: true }
        : { num: acc.num * r.num, den: acc.den * r.den, fraction: acc.fraction || r.fraction };
    }
    if (acc.den < 0n) acc = { ...acc, num: -acc.num, den: -acc.den };
    return acc;
  }
  return null;
}

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * The second term `a + h` of a stepped range when `a` and `h` are both
 * literals (ticket 0790), folded exactly: `0.1 + 0.2` is `0.3`, and a
 * sum with a fraction stays a fraction, `\frac{2}{3}`. A zero start
 * gives the step as written. Null otherwise.
 */
function rangeSecondTerm(start: AST, step: AST, print: (node: AST) => Printed): Printed | null {
  const a = literalRational(start);
  // `0 + h` is `h`, whatever `h` is: `0, \frac{\pi}{3}, …`.
  if (a?.num === 0n) return print(step);
  const h = literalRational(step);
  if (!a || !h) return null;
  let num = a.num * h.den + h.num * a.den;
  let den = a.den * h.den;
  const g = gcd(num, den) || 1n;
  num /= g;
  den /= g;
  const prec = num < 0n ? Prec.Negation : Prec.Atom;
  if (den === 1n) return { tex: latexNumber(Number(num)), prec };
  const sign = num < 0n ? '-' : '';
  const abs = num < 0n ? -num : num;
  if (!a.fraction && !h.fraction) {
    // Both decimals, so `den` divides a power of ten.
    let places = 0;
    let pow = 1n;
    while (pow % den !== 0n) {
      pow *= 10n;
      places++;
    }
    const scaled = ((abs * pow) / den).toString().padStart(places + 1, '0');
    const text = `${scaled.slice(0, -places)}.${scaled.slice(-places)}`;
    return { tex: latexNumber(Number(`${sign}${text}`)), prec };
  }
  return { tex: `${sign}\\frac{${abs}}{${den}}`, prec };
}

function isReal(node: AST): node is ValueNode & { value: { value: number } } {
  return node.type === 'Value' && typeof (node.value as { value?: unknown }).value === 'number';
}

function complexParts(node: AST): { re: number; im: number } | null {
  if (node.type !== 'Value') return null;
  const v = node.value as { re?: unknown; im?: unknown };
  return typeof v.re === 'number' && typeof v.im === 'number' ? { re: v.re, im: v.im } : null;
}

/** `k i` for a pure imaginary `k`, with `1` and `-1` dropped. Sign separate. */
function imaginary(im: number): string {
  const k = Math.abs(im);
  return k === 1 ? 'i' : `${latexNumber(k)}i`;
}

function wrap(p: Printed, min: Prec): string {
  return p.prec < min ? `\\left(${p.tex}\\right)` : p.tex;
}

/**
 * A term with its sign split off, so a sum can print `a - b` and a
 * product `-x`. `body` is printed without the sign.
 */
interface Signed {
  negative: boolean;
  body: Printed;
}

export interface LatexOptions {
  /** Emits for calls; without one every call prints as `\operatorname{name}(…)`. */
  registry?: OperationRegistry;
}

/** Render `ast` as LaTeX the way a reader would write it. */
export function toLatex(ast: AST, options: LatexOptions = {}): string {
  const registry = options.registry;

  const emitFor = (name: string): LaTeXImpl | null => {
    if (!registry) return null;
    return (registry.getAnyTargetImpl(name, 'latex') as LaTeXImpl | null) ?? null;
  };

  const signed = (node: AST): Signed => {
    if (isReal(node) && node.value.value < 0) {
      return { negative: true, body: { tex: latexNumber(-node.value.value), prec: Prec.Atom } };
    }
    const c = complexParts(node);
    if (c && c.re === 0 && c.im < 0) {
      return { negative: true, body: { tex: imaginary(c.im), prec: Prec.Product } };
    }
    if (node.type === 'Product') return product(node.factors);
    return { negative: false, body: print(node) };
  };

  const product = (factors: readonly AST[]): Signed => {
    let negative = false;
    const numerator: Printed[] = [];
    const denominator: Printed[] = [];
    for (const f of factors) {
      if (isReal(f) && f.value.value === -1) {
        negative = !negative;
        continue;
      }
      if (
        f.type === 'Power' &&
        f.terms.length === 2 &&
        isReal(f.terms[1]) &&
        f.terms[1].value.value < 0
      ) {
        const k = -f.terms[1].value.value;
        const base = print(f.terms[0]);
        denominator.push(
          k === 1 ? base : { tex: `${wrap(base, Prec.Atom)}^{${latexNumber(k)}}`, prec: Prec.Power }
        );
        continue;
      }
      const s = signed(f);
      if (s.negative) negative = !negative;
      numerator.push(s.body);
    }
    const join = (parts: Printed[]): Printed => {
      if (parts.length === 0) return { tex: '1', prec: Prec.Atom };
      if (parts.length === 1) return parts[0];
      let tex = '';
      let prev = '';
      const word = (x: string) => x.startsWith('\\mathtt{');
      parts.forEach((p, i) => {
        const t = wrap(p, Prec.Product);
        if (i === 0) tex = t;
        // A number after anything needs a dot (`2 \cdot 3`, `x \cdot 2`),
        // and so does a multi-letter name on either side (`decay \cdot x`);
        // otherwise juxtapose, with a thin space after a call or bracket.
        else if (/^[\d.]/.test(t) || word(t) || word(prev)) tex += ` \\cdot ${t}`;
        else if (/(\)|\\right\)|\\right\||\})$/.test(tex)) tex += `\\,${t}`;
        else tex += ` ${t}`;
        prev = t;
      });
      return { tex, prec: Prec.Product };
    };
    if (denominator.length === 0) return { negative, body: join(numerator) };
    const num = join(numerator);
    const den = join(denominator);
    return { negative, body: { tex: `\\frac{${num.tex}}{${den.tex}}`, prec: Prec.Atom } };
  };

  const fromSigned = (s: Signed): Printed =>
    s.negative ? { tex: `-${wrap(s.body, Prec.Product)}`, prec: Prec.Negation } : s.body;

  const call = (name: string, args: readonly AST[]): Printed => {
    const printedArgs = listed(args);
    const emit = emitFor(name);
    if (emit) return { tex: emit.codegen(...printedArgs), prec: Prec.Atom };
    // A Greek name or a subscript reads as the definition's head does
    // (`\\rho`, `x_{1}`); any other name of several letters is an operator.
    const named = latexName(name);
    const head =
      name.length === 1 || !named.startsWith('\\mathtt')
        ? named
        : `\\operatorname{${name.replace(/_/g, '\\_')}}`;
    return { tex: `${head}${latexParens(printedArgs.join(', '))}`, prec: Prec.Atom };
  };

  /** A line of an `if`'s block: a value beside its condition, or a heading over the rows below it. */
  type Row =
    | { depth: number; value: string; condition: string }
    | { depth: number; heading: string };

  /**
   * The rows of `if(c1, a1, …[, b])` (D45 B5, ticket 2534). An `if` in the
   * last position goes on with its parent's rows, which is what it means,
   * unless a block comes right before it. One that is another row's value,
   * or follows a block, is a step further in under its condition
   * (`otherwise:`), so that the condition is read first.
   */
  const rowsOf = (args: readonly AST[], depth: number, rows: Row[] = []): Row[] => {
    const { conditions, values, last } = conditionalArguments(args);
    const add = (value: AST, condition: string) => {
      if (isCases(value)) {
        rows.push({ depth, heading: `${condition}\\text{:}` });
        rowsOf((value as CallExpressionNode).args, depth + 1, rows);
      } else rows.push({ depth, value: print(value).tex, condition });
    };
    conditions.forEach((c, k) => add(values[k], `\\text{if } ${print(c).tex}`));
    const joins = !isCases(values[values.length - 1]);
    if (last && joins && isCases(last)) rowsOf((last as CallExpressionNode).args, depth, rows);
    else if (last) add(last, '\\text{otherwise}');
    return rows;
  };

  /**
   * `lines` one under another from one left edge, as tall as they are and
   * as wide as the widest: of `held`, only the width counts.
   */
  const stack = (lines: readonly string[], held: readonly string[] = []): string =>
    `{\\def\\arraystretch{0.01}\\begin{matrix*}[l] ${[
      ...lines,
      ...held.map(h => `\\hphantom{${h}}`),
    ].join(' \\\\ ')} \\end{matrix*}}`;

  /**
   * An `if` as a block of rows with one brace. With one condition and no
   * last value it has no brace of its own (ticket 2534): `a for c`, or the
   * condition as a heading over a value that has rows itself.
   */
  const cases = (args: readonly AST[]): Printed => {
    if (args.length === 2) {
      const [c, value] = args;
      const condition = print(c).tex;
      const { tex } = print(value);
      return {
        tex: isCases(value)
          ? stack([`\\text{if } ${condition}\\text{:} \\\\[0.4em] ${tex}`])
          : `${tex} \\quad \\text{for } ${condition}`,
        prec: Prec.Statement,
      };
    }
    const indent = (depth: number) => (depth > 0 ? `\\hspace{${depth}em}` : '');
    const rows = rowsOf(args, 0);
    const lines = rows.map(r =>
      'heading' in r
        ? `\\mathrlap{${indent(r.depth)}${r.heading}}`
        : `${indent(r.depth)}${r.value} & ${r.condition}`
    );
    const block = `\\begin{cases} ${lines.join(' \\\\ ')} \\end{cases}`;
    // A heading lies over both columns and takes no width in them, so the
    // block is held as wide as the widest, its brace (1em) included.
    const held = rows.flatMap(r =>
      'heading' in r ? [`\\hspace{${r.depth + 1}em}${r.heading}`] : []
    );
    return { tex: held.length === 0 ? block : stack([block], held), prec: Prec.Atom };
  };

  /** The parts of a list, with commas: `a for c` in parentheses, unless it is the only one. */
  const listed = (parts: readonly AST[]): string[] =>
    parts.map(a => (parts.length > 1 && isCases(a) ? wrap(print(a), Prec.Logic) : print(a).tex));

  /** A comprehension's definitions and conditions, in the order written, two bounds as a chain. */
  const clausesOf = (clauses: readonly AST[] = []): string[] => {
    const out: string[] = [];
    let conditions: AST[] = [];
    const flush = () => {
      out.push(...conjuncts(conditions).map(c => c.tex));
      conditions = [];
    };
    for (const c of clauses) {
      if (isPatternClause(c)) continue;
      if (!isDefinitionClause(c)) conditions.push(c);
      else {
        flush();
        out.push(print(c).tex);
      }
    }
    flush();
    return out;
  };

  /**
   * The terms of a conjunction, two bounds on one quantity as a chain
   * (ticket 2534): `x >= a && x < b` is `a \le x < b`, where the first of
   * the two stands. A number is no quantity: `x < 0 && 0 < y` stays.
   */
  const conjuncts = (terms: readonly AST[]): Printed[] => {
    const bound = (t: AST) => {
      if (t.type !== 'Comparison') return undefined;
      if (t.operator === '<' || t.operator === '<=')
        return { lo: t.left, op: t.operator, hi: t.right };
      if (t.operator === '>' || t.operator === '>=')
        return { lo: t.right, op: t.operator === '>' ? '<' : '<=', hi: t.left };
      return undefined;
    };
    const same = (a: AST, b: AST) => a.hash === b.hash && a.type !== 'Value';
    const out: Printed[] = [];
    const used = new Set<number>();
    terms.forEach((term, i) => {
      if (used.has(i)) return;
      const p = bound(term);
      for (let j = i + 1; p && j < terms.length; j++) {
        const q = used.has(j) ? undefined : bound(terms[j]);
        if (!q) continue;
        const pair = same(p.hi, q.lo) ? [p, q] : same(q.hi, p.lo) ? [q, p] : undefined;
        if (!pair) continue;
        used.add(j);
        const [low, high] = pair;
        const side = (n: AST) => wrap(print(n), Prec.Sum);
        const tex = `${side(low.lo)} ${COMPARE[low.op]} ${side(low.hi)} ${COMPARE[high.op]} ${side(high.hi)}`;
        out.push({ tex, prec: Prec.Compare });
        return;
      }
      out.push(print(term));
    });
    return out;
  };

  const power = (terms: readonly AST[]): Printed => {
    // Right-associative: a^b^c is a^(b^c).
    const [base, ...rest] = terms;
    const exponent = rest.length === 1 ? print(rest[0]) : power(rest);
    const b = print(base);
    // A name, a component (s_{0}^{2}), a non-negative number or a call
    // (\sin(x)^{2}, |z|^{2}) takes the exponent as is; anything else, a
    // fraction included, is wrapped.
    const bare =
      b.prec === Prec.Atom &&
      !isNegativeAtom(base) &&
      !isCases(base) &&
      (base.type === 'Identifier' ||
        base.type === 'Index' ||
        base.type === 'Value' ||
        base.type === 'CallExpression');
    const baseTex = bare ? b.tex : `\\left(${b.tex}\\right)`;
    return { tex: `${baseTex}^{${exponent.tex}}`, prec: Prec.Power };
  };

  /** A call to the language's `if` that prints as `cases`: one with a value, and no emit of its own. */
  const isCases = (node: AST): boolean =>
    isConditionalCall(node) && node.args.length >= 2 && !emitFor(node.callee.name);

  const isNegativeAtom = (node: AST): boolean => {
    if (isReal(node)) return node.value.value < 0;
    const c = complexParts(node);
    return c !== null && (c.re !== 0 || c.im < 0);
  };

  const COMPARE: Record<string, string> = {
    '=': '=',
    '==': '=',
    '!=': '\\ne',
    '<': '<',
    '<=': '\\le',
    '>': '>',
    '>=': '\\ge',
  };

  // A binding's range (D53 §2): `a..b..h` is the list {a, a + h, …, b},
  // and `a..b` the same with step 1 (ticket 1340).
  const print = (node: AST): Printed => {
    switch (node.type) {
      case 'ExpressionStatement':
        return print(node.expression);
      case 'Identifier':
        return { tex: latexName(node.name), prec: Prec.Atom };
      case 'Value': {
        const c = complexParts(node);
        if (c) {
          // A complex literal with no imaginary part keeps its `0i`, as
          // `serialize` does: `sqrt(q + 0i)` is computed over ℂ, and
          // `1 + 0` would not say so.
          if (c.im === 0) {
            return c.re === 0
              ? { tex: '0i', prec: Prec.Product }
              : { tex: `${latexNumber(c.re)} + 0i`, prec: Prec.Sum };
          }
          if (c.re === 0) {
            return {
              tex: `${c.im < 0 ? '-' : ''}${imaginary(c.im)}`,
              prec: c.im < 0 ? Prec.Negation : Prec.Product,
            };
          }
          const sign = c.im < 0 ? '-' : '+';
          return { tex: `${latexNumber(c.re)} ${sign} ${imaginary(c.im)}`, prec: Prec.Sum };
        }
        const v = (node.value as { value: unknown }).value;
        if (typeof v === 'number')
          return { tex: latexNumber(v), prec: v < 0 ? Prec.Negation : Prec.Atom };
        if (typeof v === 'boolean') return { tex: `\\mathrm{${v}}`, prec: Prec.Atom };
        return { tex: `\\texttt{"${latexText(escapeStringText(String(v)))}"}`, prec: Prec.Atom };
      }
      case 'Sum': {
        let tex = '';
        node.terms.forEach((term, i) => {
          const s = signed(term);
          const body = wrap(s.body, s.negative ? Prec.Product : Prec.Sum + 1);
          if (i === 0) tex = s.negative ? `-${body}` : body;
          else tex += s.negative ? ` - ${body}` : ` + ${body}`;
        });
        return { tex, prec: Prec.Sum };
      }
      case 'Product':
        return fromSigned(product(node.factors));
      case 'Power':
        return power(node.terms);
      case 'CallExpression':
        if (isCases(node)) return cases(node.args);
        return call(node.callee.name, node.args);
      case 'Comparison': {
        const left = wrap(print(node.left), Prec.Sum);
        const right = wrap(print(node.right), Prec.Sum);
        return {
          tex: `${left} ${COMPARE[node.operator] ?? node.operator} ${right}`,
          prec: Prec.Compare,
        };
      }
      case 'AssignmentExpression': {
        const op = node.operator === ':=' ? '\\coloneqq' : '=';
        return {
          tex: `${latexName(node.left.name)} ${op} ${print(node.right).tex}`,
          prec: Prec.Statement,
        };
      }
      case 'Destructure':
        return {
          tex: `${latexName(serialize(node.pattern))} \\coloneqq ${print(node.right).tex}`,
          prec: Prec.Statement,
        };
      case 'FunctionDefinition': {
        const head = node.name.name.length === 1 ? node.name.name : latexName(node.name.name);
        // A pattern parameter prints as written (ticket 2477).
        const def = node.written ?? node;
        const params = def.params.map(p => print(p).tex).join(', ');
        return {
          tex: `${head}(${params}) \\coloneqq ${print(def.body).tex}`,
          prec: Prec.Statement,
        };
      }
      case 'LogicalNot':
        return { tex: `\\lnot ${wrap(print(node.arg), Prec.Atom)}`, prec: Prec.Negation };
      case 'LogicalAnd': {
        const terms = conjuncts(node.terms);
        if (terms.length === 1) return terms[0];
        return { tex: terms.map(t => wrap(t, Prec.Compare)).join(' \\land '), prec: Prec.Logic };
      }
      case 'LogicalOr':
        return {
          tex: node.terms.map(t => wrap(print(t), Prec.Compare)).join(' \\lor '),
          prec: Prec.Logic,
        };
      case 'ArrayExpression':
        // A list prints in its brackets, `[1, 2, 3]`: in parentheses it
        // would read as a tuple, which is another value.
        return {
          tex: `\\left[${listed(node.elements).join(', ')}\\right]`,
          prec: Prec.Atom,
        };
      case 'Range': {
        // `[a, a + h, …, b]` (ticket 0295): a range is a list (D53 §2), in
        // a list's brackets (ticket 2541). With literal `a` and `h` the
        // second term is one number, `1, 2, …, 5`, not `1, 1 + 1`
        // (ticket 0790); otherwise it prints as the sum `a + h`, so a
        // negative step reads `a - h`.
        const step = node.step ?? createRealNode(1);
        const second =
          rangeSecondTerm(node.start, step, print) ?? print(new SumNode([node.start, step]));
        return {
          tex: `\\left[${print(node.start).tex}, ${second.tex}, \\ldots, ${print(node.end).tex}\\right]`,
          prec: Prec.Atom,
        };
      }
      // A string with placeholders (ticket 0469), as written: each
      // placeholder's expression typeset in math mode, inside the text,
      // between `${` and `}`. Like any string, in monospace between
      // straight double quotes, escaped as source (ticket 2081).
      case 'Template': {
        let tex = '\\texttt{"';
        node.parts.forEach((part, i) => {
          const last = i === node.parts.length - 1;
          tex += latexText(escapeStringText(part, '"', last ? '' : '$'));
          if (i < node.holes.length) tex += `\\$\\{$${print(node.holes[i]).tex}$\\}`;
        });
        return { tex: `${tex}"}`, prec: Prec.Atom };
      }
      // D32 forms: a point, a set in set-builder notation, a finite set.
      case 'Index': {
        // `L1[k]` and `P[k][0]`: an object that already carries a
        // subscript is braced, `{L_{1}}_{k}`, as `L_{1}_{k}` is a double
        // subscript (ticket 2172); one that is not an atom is parenthesized.
        const object = print(node.object);
        const base =
          object.prec < Prec.Atom
            ? `\\left(${object.tex}\\right)`
            : /[_^]/.test(object.tex)
              ? `{${object.tex}}`
              : object.tex;
        return { tex: `${base}_{${print(node.index).tex}}`, prec: Prec.Atom };
      }
      case 'Tuple':
        return {
          tex: `\\left(${listed(node.elements).join(', ')}\\right)`,
          prec: Prec.Atom,
        };
      case 'FiniteSet':
        return {
          tex: `\\left\\{ ${listed(node.elements).join(', ')} \\right\\}`,
          prec: Prec.Atom,
        };
      case 'SetBuilder': {
        // A list comprehension in a list's brackets, a set's in braces
        // (D53 §3, ticket 2541).
        if (node.written?.type === 'SetBuilder') return print(node.written);
        const body = `${print(node.element).tex} : ${[
          ...node.bindings.map(b => print(b).tex),
          ...clausesOf(node.clauses),
        ].join(', ')}`;
        return {
          tex: node.ordered ? `\\left[ ${body} \\right]` : `\\left\\{ ${body} \\right\\}`,
          prec: Prec.Atom,
        };
      }
      case 'Binding':
        // An interval (D53 §3) prints as `a \le t \le b`, `<` at an
        // open end (ticket 1339); a range as membership of its list.
        if (node.interval && isRangeNode(node.domain)) {
          const lo = node.interval.openStart ? '<' : '\\le';
          const hi = node.interval.openEnd ? '<' : '\\le';
          if (node.interval.descending) {
            const from = node.interval.openEnd ? '>' : '\\ge';
            const to = node.interval.openStart ? '>' : '\\ge';
            return {
              tex: `${print(node.domain.end).tex} ${from} ${latexName(node.variable.name)} ${to} ${print(node.domain.start).tex}`,
              prec: Prec.Statement,
            };
          }
          return {
            tex: `${print(node.domain.start).tex} ${lo} ${latexName(node.variable.name)} ${hi} ${print(node.domain.end).tex}`,
            prec: Prec.Statement,
          };
        }
        return {
          tex: `${latexName(node.variable.name)} \\in ${print(node.domain).tex}`,
          prec: Prec.Statement,
        }; // D41 H4: `\sum_{k=a}^{b} body`. A sum or a negation in the body is
      // parenthesized; the whole is a sum, so a factor of a product is too.
      case 'Reduce': {
        const op = node.operator === 'sum' ? '\\sum' : '\\prod';
        const d = node.binding.domain;
        const k = latexName(node.binding.variable.name);
        // What a sum keeps is written under it, after its index.
        const also = clausesOf(node.clauses)
          .map(c => `,\\, ${c}`)
          .join('');
        if (!isRangeNode(d)) {
          return {
            tex: `${op}_{${k} \\in ${print(d).tex}${also}} ${wrap(print(node.body), Prec.Product)}`,
            prec: Prec.Sum,
          };
        }
        // A step other than 1 (D53 §2, ticket 1369): the members written
        // out, `\sum_{k \in [0, 2, \ldots, 10]}`.
        const h = d.step && literalRational(d.step);
        if (also || (d.step && !(h && h.num === 1n && h.den === 1n))) {
          return {
            tex: `${op}_{${k} \\in ${print(d).tex}${also}} ${wrap(print(node.body), Prec.Product)}`,
            prec: Prec.Sum,
          };
        }
        return {
          tex: `${op}_{${k}=${print(d.start).tex}}^{${print(d.end).tex}} ${wrap(print(node.body), Prec.Product)}`,
          prec: Prec.Sum,
        };
      }
    }
  };

  // `y = if(c, a)`: the side of a whole equation needs no parentheses.
  const whole = ast.type === 'ExpressionStatement' ? ast.expression : ast;
  if (whole.type === 'Comparison' && whole.operator === '=' && isCases(whole.right)) {
    return `${wrap(print(whole.left), Prec.Sum)} = ${print(whole.right).tex}`;
  }
  return print(ast).tex;
}

/**
 * TeX's text-mode escapes (ticket 0534): `\$`, `\_`, `\{` … for the
 * characters TeX gives a meaning, and a control word for the three that
 * have no escape (`\`, `^`, `~`), so a string literal (D34 E4) prints as
 * written and KaTeX renders it strictly.
 */
const TEXT_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '^': '\\textasciicircum{}',
  '~': '\\textasciitilde{}',
  $: '\\$',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '%': '\\%',
  '#': '\\#',
  '&': '\\&',
};

/**
 * Characters past ASCII that KaTeX's text mode has no metrics for but its
 * math mode draws as they are (ticket 0602): written `$ω$` inside the text.
 */
const TEXT_IN_MATH: ReadonlySet<string> = new Set([
  ...'§¬±¶×÷ℓ∂∏∑−∞∫≈≠≤≥ϑϖϕϵ∓∇∈∉∋∀∃∝∠∧∨∩∪∴∵∼≃≅≡≪≫⊂⊃⊆⊇⊕⊗⋅∘∙⌈⌉⌊⌋⟨⟩ℏℕℚℝℤℂ←↑→↓↔⇒⇔',
  ...Array.from({ length: 0x3a9 - 0x391 + 1 }, (_, k) => String.fromCodePoint(0x391 + k)),
  ...Array.from({ length: 0x3c9 - 0x3b1 + 1 }, (_, k) => String.fromCodePoint(0x3b1 + k)),
]);

/** Characters KaTeX draws in neither mode as they are, and the math they read as. */
const TEXT_AS_MATH: Readonly<Record<string, string>> = {
  '¹': '^1',
  '²': '^2',
  '³': '^3',
  '⁴': '^4',
  ⁿ: '^n',
  // The rest of the superscript and subscript blocks (ticket 2232).
  ...Object.fromEntries(
    [
      ['⁰⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁱ', '056789+-=()i', '^'],
      ['₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜ', '0123456789+-=()aeoxhklmnpst', '_'],
    ].flatMap(([marks, plain, op]) => [...marks].map((m, k) => [m, `${op}${plain[k]}`]))
  ),
  µ: '\\mu',
  '∆': '\\Delta',
  '√': '\\surd',
  '•': '\\bullet',
  '′': "'",
  '″': "''",
  '∅': '\\emptyset',
  '⊥': '\\perp',
  '¼': '\\frac{1}{4}',
  '½': '\\frac{1}{2}',
  '¾': '\\frac{3}{4}',
  '⅛': '\\frac{1}{8}',
  '⅜': '\\frac{3}{8}',
  '⅝': '\\frac{5}{8}',
  '⅞': '\\frac{7}{8}',
};

/**
 * A string literal's characters, escaped for TeX's text mode (ticket
 * 0534). A Greek letter or math symbol, which KaTeX's text mode has no
 * metrics for, is set in math mode inside the text (`$ω$`), and the few
 * it reads only as math (`²`, `√`, `½`) as that math (ticket 0602).
 * Latin-1 letters stay as written, and so does any other character, which
 * KaTeX then draws only when it is not strict.
 */
function latexText(s: string): string {
  let out = '';
  for (const c of s) {
    if (Object.hasOwn(TEXT_ESCAPES, c)) out += TEXT_ESCAPES[c];
    else if (TEXT_IN_MATH.has(c)) out += `$${c}$`;
    else if (Object.hasOwn(TEXT_AS_MATH, c)) out += `$${TEXT_AS_MATH[c]}$`;
    else out += c;
  }
  return out;
}
