/**
 * A small interpreter for the WGSL subset `compileProgram` writes for a
 * field (ticket 0211): `fn` helpers with `let`, `var`, assignment, `if` /
 * `else`, `for` (a `sum`'s loop, ticket 1010; `break`, an `iterate`'s, ticket 2160), `switch` (a `pick`'s) and `return`; module-level
 * `const`; `f32`, `bool`, `vec2<f32>`, `vec3f` and `vec4f` values (ticket
 * 1981: a color), an `array<T, N>(…)` read by index, and `mat3x3f` times a
 * `vec3f`; the arithmetic, comparison and logical operators, component by
 * component on vectors; member access (`.x`, `.rgb`, `U.u_a`); and the
 * built-ins the compiler, the registry's helpers and the color maps call.
 * Structs and resource declarations are skipped, and `U` is given. A
 * `texture_2d<f32>` the caller supplies as a function (`textures`, ticket
 * 2061) is read by `textureLoad(name, vec2<u32>(x, y), 0)`; nothing else
 * of textures is read.
 *
 * A vector is a plain object: `{ x, y }`, `{ x, y, z }` or `{ x, y, z, w }`,
 * its components numbers (or booleans, from a comparison). Anything the
 * interpreter cannot read throws `wgsl: …`; it never guesses a value.
 *
 * WebGPU is not available to the tests, so this is how they run a field's
 * shader. It computes in f64 and is not a conformance test of WGSL.
 *
 * WGSL gives an out-of-domain built-in an indeterminate value, and may
 * assume NaN never occurs (D30 §6). So by default `sqrt`, `log`, `log2`,
 * `pow`, `asin`, `acos` return a finite garbage value off their domain,
 * never NaN: a shader that is correct only because NaN propagates shows up
 * as a wrong value. The rule holds per component of a vector.
 */

type Scalar = number | boolean;
type Vec = { x: Scalar; y: Scalar; z?: Scalar; w?: Scalar };

/** `array<T, N>(…)`: read by index only. */
class WgslArray {
  constructor(readonly items: readonly Value[]) {}
}

/** `mat3x3f(c0, c1, c2)`, by columns: only `m * v` for a `vec3f` `v`. */
class Mat3 {
  constructor(readonly cols: readonly [Vec, Vec, Vec]) {}
}

/** A module-scope `texture_2d<f32>` the caller supplies: only `textureLoad` reads it. */
class Texture2d {
  constructor(readonly load: (x: number, y: number) => readonly number[]) {}
}

type Value = Scalar | Vec | WgslArray | Mat3 | Texture2d;

interface Token {
  kind: 'num' | 'id' | 'op';
  text: string;
}

/** The finite values an out-of-domain built-in returns here. */
export const INDETERMINATE = {
  sqrt: 7.25,
  log: -2.5,
  pow: 4.75,
  asin: 0.375,
} as const;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const re =
    /\s+|\/\/[^\n]*|(\d+\.?\d*(?:[eE][-+]?\d+)?[uif]?|\.\d+(?:[eE][-+]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(->|==|!=|<=|>=|&&|\|\||[-+*/%<>=!&|(){},;:.@[\]])/y;
  let m: RegExpExecArray | null;
  re.lastIndex = 0;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] !== undefined) out.push({ kind: 'num', text: m[1].replace(/[uif]$/, '') });
    else if (m[2] !== undefined) out.push({ kind: 'id', text: m[2] });
    else if (m[3] !== undefined) out.push({ kind: 'op', text: m[3] });
  }
  if (re.lastIndex < src.length)
    throw new Error(`wgsl: cannot read ${src.slice(re.lastIndex, re.lastIndex + 20)}`);
  return out;
}

type Expr =
  | { k: 'num'; v: number }
  | { k: 'bool'; v: boolean }
  | { k: 'id'; name: string }
  | { k: 'member'; of: Expr; name: string }
  | { k: 'index'; of: Expr; index: Expr }
  | { k: 'call'; fn: string; args: Expr[] }
  | { k: 'unary'; op: string; arg: Expr }
  | { k: 'binary'; op: string; l: Expr; r: Expr };

type Stmt =
  | { k: 'let'; name: string; e: Expr }
  | { k: 'assign'; name: string; e: Expr }
  | { k: 'if'; cond: Expr; then: Stmt[]; else?: Stmt[] }
  | { k: 'for'; init: Stmt; cond: Expr; update: Stmt; body: Stmt[] }
  | { k: 'break' }
  | { k: 'return'; e?: Expr };

interface Fn {
  params: string[];
  body: Stmt[];
}

class Parser {
  private i = 0;
  constructor(private readonly t: Token[]) {}

  private peek(o = 0): Token | undefined {
    return this.t[this.i + o];
  }
  private next(): Token {
    const tok = this.t[this.i++];
    if (!tok) throw new Error('wgsl: unexpected end');
    return tok;
  }
  private is(text: string): boolean {
    return this.peek()?.text === text;
  }
  private eat(text: string): void {
    const tok = this.next();
    if (tok.text !== text) throw new Error(`wgsl: expected ${text}, got ${tok.text}`);
  }
  /** Skip a `<…>` template list after a type name. */
  private template(): void {
    if (!this.is('<')) return;
    let depth = 0;
    do {
      const tok = this.next().text;
      if (tok === '<') depth++;
      if (tok === '>') depth--;
    } while (depth > 0);
  }

  /** Module-level `const NAME = …;`, in source order. */
  readonly consts: { name: string; e: Expr }[] = [];
  /** Module-level `var NAME: texture_2d<f32>;`, by name. */
  readonly textures = new Set<string>();

  module(): Map<string, Fn> {
    const fns = new Map<string, Fn>();
    while (this.peek()) {
      const tok = this.next();
      if (tok.text === '@') {
        this.next();
        if (this.is('(')) this.skipParens();
      } else if (tok.text === 'struct') {
        while (!this.is('}')) this.next();
        this.eat('}');
        if (this.is(';')) this.next();
      } else if (tok.text === 'var') {
        const decl: string[] = [];
        while (!this.is(';')) decl.push(this.next().text);
        this.eat(';');
        if (decl[1] === ':' && decl[2] === 'texture_2d') this.textures.add(decl[0]);
      } else if (tok.text === 'const') {
        const name = this.next().text;
        if (this.is(':')) {
          this.next();
          this.type();
        }
        this.eat('=');
        this.consts.push({ name, e: this.expr() });
        this.eat(';');
      } else if (tok.text === 'fn') {
        const name = this.next().text;
        this.eat('(');
        const params: string[] = [];
        while (!this.is(')')) {
          params.push(this.next().text);
          this.eat(':');
          this.type();
          if (this.is(',')) this.next();
        }
        this.eat(')');
        if (this.is('->')) {
          this.next();
          this.type();
        }
        fns.set(name, { params, body: this.block() });
      } else {
        throw new Error(`wgsl: unexpected ${tok.text}`);
      }
    }
    return fns;
  }

  private skipParens(): void {
    let depth = 0;
    do {
      const tok = this.next().text;
      if (tok === '(') depth++;
      if (tok === ')') depth--;
    } while (depth > 0);
  }

  private type(): void {
    this.next();
    this.template();
  }

  private block(): Stmt[] {
    this.eat('{');
    const out: Stmt[] = [];
    while (!this.is('}')) out.push(this.stmt());
    this.eat('}');
    return out;
  }

  private stmt(): Stmt {
    const tok = this.next();
    if (tok.text === 'let' || tok.text === 'var') {
      const name = this.next().text;
      if (this.is(':')) {
        this.next();
        this.type();
      }
      this.eat('=');
      const e = this.expr();
      this.eat(';');
      return { k: 'let', name, e };
    }
    // `break;`, an `iterate` loop's stop (ticket 2160).
    if (tok.text === 'break') {
      this.eat(';');
      return { k: 'break' };
    }
    if (tok.text === 'return') {
      if (this.is(';')) {
        this.next();
        return { k: 'return' };
      }
      const e = this.expr();
      this.eat(';');
      return { k: 'return', e };
    }
    if (tok.text === 'if') {
      const cond = this.expr();
      const then = this.block();
      if (this.is('else')) {
        this.next();
        if (this.is('if')) return { k: 'if', cond, then, else: [this.stmt()] };
        return { k: 'if', cond, then, else: this.block() };
      }
      return { k: 'if', cond, then };
    }
    // `for (init; cond; name = e) { … }`, the loop a `sum` writes (ticket 1010).
    if (tok.text === 'for') {
      this.eat('(');
      const init = this.stmt();
      const cond = this.expr();
      this.eat(';');
      const name = this.next().text;
      this.eat('=');
      const update: Stmt = { k: 'assign', name, e: this.expr() };
      this.eat(')');
      return { k: 'for', init, cond, update, body: this.block() };
    }
    // `switch (e) { case k: { … } … default: { … } }`, a `pick`'s (ticket
    // 1372), read as `if (e == k) { … } else …`.
    if (tok.text === 'switch') {
      const subject = this.expr();
      this.eat('{');
      const cases: { value?: Expr; body: Stmt[] }[] = [];
      while (!this.is('}')) {
        const head = this.next().text;
        const value = head === 'case' ? this.expr() : undefined;
        if (this.is(':')) this.next();
        cases.push({ value, body: this.block() });
      }
      this.eat('}');
      let out: Stmt[] = cases.find(c => c.value === undefined)?.body ?? [];
      for (const c of cases.filter(c => c.value !== undefined).reverse()) {
        const cond: Expr = { k: 'binary', op: '==', l: subject, r: c.value as Expr };
        out = [{ k: 'if', cond, then: c.body, else: out }];
      }
      return out[0] ?? { k: 'if', cond: { k: 'bool', v: false }, then: [] };
    }
    if (tok.kind === 'id' && this.is('=')) {
      this.next();
      const e = this.expr();
      this.eat(';');
      return { k: 'assign', name: tok.text, e };
    }
    throw new Error(`wgsl: unexpected statement at ${tok.text}`);
  }

  expr(): Expr {
    return this.binary(0);
  }

  private static readonly LEVELS: readonly (readonly string[])[] = [
    ['||'],
    ['&&'],
    ['|'],
    ['&'],
    ['==', '!=', '<', '>', '<=', '>='],
    ['+', '-'],
    ['*', '/', '%'],
  ];

  private binary(level: number): Expr {
    if (level === Parser.LEVELS.length) return this.unary();
    let l = this.binary(level + 1);
    while (this.peek()?.kind === 'op' && Parser.LEVELS[level].includes(this.peek()!.text)) {
      const op = this.next().text;
      const r = this.binary(level + 1);
      l = { k: 'binary', op, l, r };
    }
    return l;
  }

  private unary(): Expr {
    if (this.is('-') || this.is('!')) {
      const op = this.next().text;
      return { k: 'unary', op, arg: this.unary() };
    }
    return this.postfix();
  }

  private postfix(): Expr {
    let e = this.primary();
    while (this.is('.') || this.is('[')) {
      if (this.next().text === '[') {
        e = { k: 'index', of: e, index: this.expr() };
        this.eat(']');
      } else {
        e = { k: 'member', of: e, name: this.next().text };
      }
    }
    return e;
  }

  private primary(): Expr {
    const tok = this.next();
    if (tok.kind === 'num') return { k: 'num', v: Number(tok.text.replace(/[uif]$/, '')) };
    if (tok.text === '(') {
      const e = this.expr();
      this.eat(')');
      return e;
    }
    if (tok.kind === 'id') {
      if (tok.text === 'true' || tok.text === 'false') return { k: 'bool', v: tok.text === 'true' };
      // `vec3f`, `vec3<f32>` and `vec3` are one constructor, `vec3`.
      const short = /^(vec[234]|mat3x3)f$/.exec(tok.text);
      const fn = short ? short[1] : tok.text;
      if (/^(vec[234]|array|mat3x3)$/.test(tok.text)) this.template();
      if (this.is('(')) {
        this.next();
        const args: Expr[] = [];
        while (!this.is(')')) {
          args.push(this.expr());
          if (this.is(',')) this.next();
        }
        this.eat(')');
        return { k: 'call', fn, args };
      }
      return { k: 'id', name: tok.text };
    }
    throw new Error(`wgsl: unexpected ${tok.text}`);
  }
}

const isVec = (v: Value): v is Vec =>
  typeof v === 'object' &&
  !(v instanceof WgslArray) &&
  !(v instanceof Mat3) &&
  !(v instanceof Texture2d) &&
  'x' in v &&
  'y' in v;

/** A vector's components, in order. */
const parts = (v: Vec): Scalar[] =>
  v.w !== undefined ? [v.x, v.y, v.z!, v.w] : v.z !== undefined ? [v.x, v.y, v.z] : [v.x, v.y];

/** A vector of 2 to 4 components; one component is that scalar. */
function vecOf(c: readonly Scalar[]): Scalar | Vec {
  if (c.length === 1) return c[0];
  if (c.length > 4) throw new Error(`wgsl: cannot read a vector of ${c.length} components`);
  const out: Vec = { x: c[0], y: c[1] };
  if (c.length > 2) out.z = c[2];
  if (c.length > 3) out.w = c[3];
  return out;
}

/**
 * Apply `f` component by component: a scalar argument is repeated over
 * every component. Vectors of different sizes, an array or a matrix throw.
 */
function perComponent(args: readonly Value[], f: (...a: Scalar[]) => Scalar): Value {
  let n = 0;
  for (const a of args) {
    if (a instanceof WgslArray || a instanceof Mat3 || a instanceof Texture2d)
      throw new Error('wgsl: cannot read an array, matrix or texture here');
    if (isVec(a)) {
      const m = parts(a).length;
      if (n && n !== m) throw new Error(`wgsl: cannot read vectors of ${n} and ${m} components`);
      n = m;
    }
  }
  if (!n) return f(...(args as Scalar[]));
  const out: Scalar[] = [];
  for (let i = 0; i < n; i++)
    out.push(f(...args.map(a => (isVec(a) ? parts(a)[i] : (a as Scalar)))));
  return vecOf(out);
}

function lift(f: (...a: number[]) => number) {
  return (...args: Value[]): Value => perComponent(args, f as (...a: Scalar[]) => Scalar);
}

/** `vecN(…)`: no argument is zero, one scalar is repeated, else the components add up to N. */
function construct(n: number, args: readonly Value[]): Value {
  if (args.length === 0) return vecOf(Array<number>(n).fill(0));
  if (args.length === 1 && !isVec(args[0])) {
    if (typeof args[0] !== 'number' && typeof args[0] !== 'boolean')
      throw new Error(`wgsl: cannot read vec${n} of an array or matrix`);
    return vecOf(Array<Scalar>(n).fill(args[0]));
  }
  const c: Scalar[] = [];
  for (const a of args) {
    if (isVec(a)) c.push(...parts(a));
    else if (typeof a === 'number' || typeof a === 'boolean') c.push(a);
    else throw new Error(`wgsl: cannot read vec${n} of an array or matrix`);
  }
  if (c.length !== n) throw new Error(`wgsl: cannot read vec${n} of ${c.length} components`);
  return vecOf(c);
}

/** `.x`, `.rgb`, `.zw`…: a component or a smaller vector; undefined for another name. */
function swizzle(v: Vec, name: string): Value | undefined {
  const set = /^[xyzw]{1,4}$/.test(name) ? 'xyzw' : /^[rgba]{1,4}$/.test(name) ? 'rgba' : null;
  if (!set) return undefined;
  const c = parts(v);
  return vecOf(
    [...name].map(ch => {
      const i = set.indexOf(ch);
      if (i >= c.length) throw new Error(`wgsl: no member ${name} of a vec${c.length}`);
      return c[i];
    })
  );
}

const asVector = (v: Value, what: string): Vec => {
  if (!isVec(v)) throw new Error(`wgsl: cannot read ${what} of a non-vector`);
  return v;
};

function dotOf(a: Value, b: Value): number {
  const [u, v] = [parts(asVector(a, 'dot')), parts(asVector(b, 'dot'))];
  if (u.length !== v.length) throw new Error('wgsl: cannot read dot of vectors of two sizes');
  return u.reduce((s: number, x, i) => s + (x as number) * (v[i] as number), 0);
}

function builtins(faithful: boolean): Record<string, (...a: Value[]) => Value> {
  const off = (bad: boolean, value: number, garbage: number) =>
    bad && !faithful ? garbage : value;
  return {
    sqrt: lift(x => off(x < 0, Math.sqrt(x), INDETERMINATE.sqrt)),
    log: lift(x => off(x < 0, Math.log(x), INDETERMINATE.log)),
    log2: lift(x => off(x < 0, Math.log2(x), INDETERMINATE.log)),
    pow: lift((x, y) => off(x < 0, Math.pow(x, y), INDETERMINATE.pow)),
    asin: lift(x => off(Math.abs(x) > 1, Math.asin(x), INDETERMINATE.asin)),
    acos: lift(x => off(Math.abs(x) > 1, Math.acos(x), INDETERMINATE.asin)),
    exp: lift(Math.exp),
    exp2: lift(x => 2 ** x),
    sin: lift(Math.sin),
    cos: lift(Math.cos),
    tan: lift(Math.tan),
    sinh: lift(Math.sinh),
    cosh: lift(Math.cosh),
    tanh: lift(Math.tanh),
    atan: lift(Math.atan),
    atan2: lift(Math.atan2),
    abs: lift(Math.abs),
    floor: lift(Math.floor),
    ceil: lift(Math.ceil),
    round: lift(Math.round),
    trunc: lift(Math.trunc),
    fract: lift(x => x - Math.floor(x)),
    sign: lift(Math.sign),
    min: lift(Math.min),
    max: lift(Math.max),
    clamp: lift((x, lo, hi) => Math.min(Math.max(x, lo), hi)),
    mix: lift((a, b, t) => a + (b - a) * t),
    fma: lift((a, b, c) => a * b + c),
    ldexp: lift((m, e) => m * 2 ** e),
    i32: lift(Math.trunc),
    u32: lift(Math.trunc),
    f32: lift(x => x),
    step: lift((edge, x) => (edge <= x ? 1 : 0)),
    smoothstep: lift((lo, hi, x) => {
      const t = Math.min(Math.max((x - lo) / (hi - lo), 0), 1);
      return t * t * (3 - 2 * t);
    }),
    vec2: (...a) => construct(2, a),
    vec3: (...a) => construct(3, a),
    vec4: (...a) => construct(4, a),
    array: (...a) => new WgslArray(a),
    mat3x3: (...a) => {
      if (a.length !== 3 || !a.every(c => isVec(c) && parts(c).length === 3))
        throw new Error('wgsl: cannot read mat3x3f except from three vec3f columns');
      return new Mat3(a as [Vec, Vec, Vec]);
    },
    dot: dotOf,
    length: v => (isVec(v) ? Math.sqrt(dotOf(v, v)) : Math.abs(v as number)),
    // A vector condition chooses per component; a boolean chooses whole values.
    select: (f, t, c) =>
      isVec(c) ? perComponent([f, t, c], (fi, ti, ci) => (ci ? ti : fi)) : c ? t : f,
    all: v => (isVec(v) ? parts(v).every(Boolean) : Boolean(v)),
    // `textureLoad(t, vec2<u32>(x, y), 0)` on a supplied `texture_2d<f32>` (ticket 2061).
    textureLoad: (tex, at, level) => {
      if (!(tex instanceof Texture2d)) throw new Error('wgsl: cannot read textureLoad of this');
      const xy = isVec(at) ? parts(at) : [];
      if (xy.length !== 2 || level !== 0)
        throw new Error('wgsl: cannot read textureLoad except at vec2 and level 0');
      const [x, y] = xy as number[];
      const texel = tex.load(x, y);
      if (texel.length !== 4) throw new Error('wgsl: a texel is four numbers');
      return vecOf([...texel]);
    },
    any: v => (isVec(v) ? parts(v).some(Boolean) : Boolean(v)),
  };
}

function arith(op: string, a: Value, b: Value): Value {
  // `m * v`: the columns weighted by `v`'s components.
  if (a instanceof Mat3 && op === '*' && isVec(b) && parts(b).length === 3) {
    const [c0, c1, c2] = a.cols;
    const [x, y, z] = parts(b);
    return arith('+', arith('+', arith('*', c0, x), arith('*', c1, y)), arith('*', c2, z));
  }
  if (isVec(a) || isVec(b)) return perComponent([a, b], (x, y) => arith(op, x, y) as Scalar);
  if (typeof a === 'object' || typeof b === 'object')
    throw new Error(`wgsl: cannot read operator ${op} on an array or matrix`);
  const x = a as number;
  const y = b as number;
  switch (op) {
    case '+':
      return x + y;
    case '-':
      return x - y;
    case '*':
      return x * y;
    case '/':
      return x / y;
    case '%':
      return x % y;
    case '==':
      return x === y;
    case '!=':
      return x !== y;
    case '<':
      return x < y;
    case '>':
      return x > y;
    case '<=':
      return x <= y;
    case '>=':
      return x >= y;
  }
  throw new Error(`wgsl: operator ${op}`);
}

class Return {
  constructor(readonly value: Value | undefined) {}
}

/** `break;` leaving the innermost `for` (ticket 2160). */
class Break {}

/** A parsed module: call its functions. */
export interface WgslModule {
  call(name: string, args: readonly Value[], uniforms?: Record<string, Value>): Value;
}

/**
 * Parse `source`. With `faithful`, out-of-domain built-ins give what
 * JavaScript gives (NaN); by default they give the `INDETERMINATE` values.
 * `textures` (ticket 2061): a module-scope `var <name>: texture_2d<f32>`
 * named here is that function of the texel's column and row, returning
 * its four channels.
 */
export function parseWgsl(
  source: string,
  options: {
    faithful?: boolean;
    textures?: Record<string, (x: number, y: number) => readonly number[]>;
  } = {}
): WgslModule {
  const parser = new Parser(tokenize(source));
  const fns = parser.module();
  const lib = builtins(options.faithful ?? false);
  const consts = new Map<string, Value>();
  for (const name of parser.textures) {
    const load = options.textures?.[name];
    if (load) consts.set(name, new Texture2d(load));
  }
  const call = (name: string, args: readonly Value[], uniforms: Record<string, Value>): Value => {
    const fn = fns.get(name);
    if (!fn) {
      const b = lib[name];
      if (!b) throw new Error(`wgsl: no function ${name}`);
      return b(...args);
    }
    const scope = new Map<string, Value>(fn.params.map((p, i) => [p, args[i]]));
    return runIn(fn.body, scope, uniforms, name);
  };
  const runIn = (
    body: readonly Stmt[] | undefined,
    scope: Map<string, Value>,
    uniforms: Record<string, Value>,
    name: string,
    only?: Expr
  ): Value => {
    const evaluate = (e: Expr): Value => {
      switch (e.k) {
        case 'num':
        case 'bool':
          return e.v;
        case 'id': {
          if (e.name === 'U') return uniforms as Value;
          const v = scope.get(e.name) ?? consts.get(e.name);
          if (v === undefined) throw new Error(`wgsl: unknown ${e.name}`);
          return v;
        }
        case 'index': {
          const of = evaluate(e.of);
          const i = evaluate(e.index);
          if (!(of instanceof WgslArray))
            throw new Error('wgsl: cannot read an index of a non-array');
          if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= of.items.length)
            throw new Error(
              `wgsl: cannot read index ${String(i)} of an array of ${of.items.length}`
            );
          return of.items[i];
        }
        case 'member': {
          const value = evaluate(e.of);
          if (isVec(value)) {
            const v = swizzle(value, e.name);
            if (v !== undefined) return v;
          }
          const of = value as unknown as Record<string, Value>;
          const v = of[e.name];
          if (v === undefined) throw new Error(`wgsl: no member ${e.name}`);
          return v;
        }
        case 'call':
          return call(e.fn, e.args.map(evaluate), uniforms);
        case 'unary': {
          const v = evaluate(e.arg);
          return perComponent([v], x => (e.op === '!' ? !x : -(x as number)));
        }
        case 'binary': {
          if (e.op === '&&') return Boolean(evaluate(e.l)) && Boolean(evaluate(e.r));
          if (e.op === '||') return Boolean(evaluate(e.l)) || Boolean(evaluate(e.r));
          // On booleans only: both sides are always computed.
          if (e.op === '&' || e.op === '|') {
            const [a, b] = [evaluate(e.l), evaluate(e.r)];
            if (typeof a !== 'boolean' || typeof b !== 'boolean')
              throw new Error(`wgsl: \`${e.op}\` reads booleans only`);
            return e.op === '&' ? a && b : a || b;
          }
          return arith(e.op, evaluate(e.l), evaluate(e.r));
        }
      }
    };
    const run = (stmts: readonly Stmt[]): void => {
      for (const s of stmts) {
        switch (s.k) {
          case 'let':
          case 'assign':
            scope.set(s.name, evaluate(s.e));
            break;
          case 'if':
            if (evaluate(s.cond)) run(s.then);
            else if (s.else) run(s.else);
            break;
          case 'for':
            try {
              for (run([s.init]); evaluate(s.cond); run([s.update])) run(s.body);
            } catch (b) {
              if (!(b instanceof Break)) throw b;
            }
            break;
          case 'break':
            throw new Break();
          case 'return':
            throw new Return(s.e ? evaluate(s.e) : undefined);
        }
      }
    };
    if (only) return evaluate(only);
    try {
      run(body ?? []);
    } catch (r) {
      if (r instanceof Return) return r.value as Value;
      throw r;
    }
    throw new Error(`wgsl: ${name} returned nothing`);
  };
  for (const c of parser.consts) consts.set(c.name, runIn(undefined, new Map(), {}, c.name, c.e));
  return { call: (name, args, uniforms = {}) => call(name, args, uniforms) };
}
