/**
 * A small evaluator for the subset of WGSL the extended shader emits use,
 * so tests run the exact text a shader gets instead of a hand port.
 *
 * Supported: module-scope `fn` and `const` declarations; `let`, `var`,
 * `const`, assignment (`=`, `+=`, `-=`, `*=`, `/=`), `++`/`--`, `if` /
 * `else`, `for`, `while`, `break`, `continue`, `return`; the usual
 * operators; scalar built-ins; `f32(...)`/`i32(...)` conversions; and
 * `vec2<f32>` (ticket 0297): the constructor, `.x`/`.y`, component-wise
 * and scalar-broadcast arithmetic, `dot`. Other vector sizes, swizzles
 * and member assignment are not supported.
 *
 * Arithmetic is rounded by `round` after every operation, literal and
 * built-in call. Pass `Math.fround` to model f32 with correctly rounded
 * built-ins, or the identity to measure the approximation itself in f64.
 * Real GPUs' built-ins are not correctly rounded (WGSL only bounds their
 * error), so f32 mode is a model of the formula, not of a device.
 */

/** A `vec2<f32>` value. */
export class Vec2 {
  constructor(
    readonly x: number,
    readonly y: number
  ) {}
}

type Value = number | boolean | Vec2;
type Round = (x: number) => number;

/** `a op b` for scalars and `vec2`s, component-wise, rounded. */
function arith(op: (a: number, b: number) => number, a: Value, b: Value, r: Round): Value {
  if (a instanceof Vec2 || b instanceof Vec2) {
    const ax = a instanceof Vec2 ? a.x : (a as number);
    const ay = a instanceof Vec2 ? a.y : (a as number);
    const bx = b instanceof Vec2 ? b.x : (b as number);
    const by = b instanceof Vec2 ? b.y : (b as number);
    return new Vec2(r(op(ax, bx)), r(op(ay, by)));
  }
  return r(op(a as number, b as number));
}

const ADD = (a: number, b: number): number => a + b;
const SUB = (a: number, b: number): number => a - b;
const MUL = (a: number, b: number): number => a * b;
const DIV = (a: number, b: number): number => a / b;

// ── Tokens ──────────────────────────────────────────────────────────

interface Token {
  kind: 'num' | 'ident' | 'punct' | 'eof';
  text: string;
}

const PUNCT = [
  '->',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '(',
  ')',
  '{',
  '}',
  '<',
  '>',
  ',',
  ';',
  ':',
  '=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '!',
  '.',
];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    const num = /^(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fiu]?/.exec(src.slice(i));
    if (num) {
      out.push({ kind: 'num', text: num[0] });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      out.push({ kind: 'ident', text: id[0] });
      i += id[0].length;
      continue;
    }
    const p = PUNCT.find(q => src.startsWith(q, i));
    if (!p) throw new Error(`wgsl-eval: unexpected '${c}' at ${i}`);
    out.push({ kind: 'punct', text: p });
    i += p.length;
  }
  out.push({ kind: 'eof', text: '' });
  return out;
}

// ── Compiled closures ───────────────────────────────────────────────

type Env = Map<string, Value>;
type Expr = (env: Env) => Value;
/** A statement returns a control signal, or undefined to continue. */
type Signal = { kind: 'return'; value: Value } | { kind: 'break' } | { kind: 'continue' };
type Stmt = (env: Env) => Signal | undefined;

interface Fn {
  params: string[];
  body: Stmt;
}

export interface WgslModule {
  /** Call the module-scope function `name`. */
  call(name: string, ...args: number[]): number;
  /** Call a function taking and returning `vec2<f32>`s, as `[x, y]` pairs. */
  call2(name: string, ...args: (number | [number, number])[]): [number, number];
}

class Parser {
  private pos = 0;
  readonly fns = new Map<string, Fn>();
  readonly consts = new Map<string, Value>();

  constructor(
    private readonly toks: Token[],
    private readonly round: Round
  ) {}

  private peek(offset = 0): Token {
    return this.toks[this.pos + offset];
  }
  private next(): Token {
    return this.toks[this.pos++];
  }
  private is(text: string): boolean {
    return this.peek().text === text && this.peek().kind !== 'num';
  }
  private eat(text: string): boolean {
    if (this.is(text)) {
      this.pos++;
      return true;
    }
    return false;
  }
  private expect(text: string): void {
    const t = this.next();
    if (t.text !== text) throw new Error(`wgsl-eval: expected '${text}', got '${t.text}'`);
  }
  private ident(): string {
    const t = this.next();
    if (t.kind !== 'ident') throw new Error(`wgsl-eval: expected a name, got '${t.text}'`);
    return t.text;
  }

  /** Skip a type such as `f32` or `array<f32, 4>`. */
  private type(): void {
    this.ident();
    if (this.eat('<')) {
      let depth = 1;
      while (depth > 0) {
        const t = this.next();
        if (t.text === '<') depth++;
        if (t.text === '>') depth--;
        if (t.kind === 'eof') throw new Error('wgsl-eval: unterminated type');
      }
    }
  }

  module(): void {
    while (this.peek().kind !== 'eof') {
      if (this.eat('fn')) {
        const name = this.ident();
        this.expect('(');
        const params: string[] = [];
        while (!this.eat(')')) {
          params.push(this.ident());
          this.expect(':');
          this.type();
          this.eat(',');
        }
        if (this.eat('->')) this.type();
        this.fns.set(name, { params, body: this.block() });
      } else if (this.eat('const')) {
        const name = this.ident();
        if (this.eat(':')) this.type();
        this.expect('=');
        const e = this.expr();
        this.expect(';');
        this.consts.set(name, e(new Map()));
      } else {
        throw new Error(`wgsl-eval: unexpected '${this.peek().text}' at module scope`);
      }
    }
  }

  private block(): Stmt {
    this.expect('{');
    const stmts: Stmt[] = [];
    while (!this.eat('}')) stmts.push(this.statement());
    return env => {
      for (const s of stmts) {
        const sig = s(env);
        if (sig) return sig;
      }
      return undefined;
    };
  }

  private statement(): Stmt {
    if (this.is('let') || this.is('var') || this.is('const')) {
      this.next();
      const name = this.ident();
      if (this.eat(':')) this.type();
      this.expect('=');
      const e = this.expr();
      this.expect(';');
      return env => {
        env.set(name, e(env));
        return undefined;
      };
    }
    if (this.eat('return')) {
      const e = this.expr();
      this.expect(';');
      return env => ({ kind: 'return', value: e(env) });
    }
    if (this.eat('break')) {
      this.expect(';');
      return () => ({ kind: 'break' });
    }
    if (this.eat('continue')) {
      this.expect(';');
      return () => ({ kind: 'continue' });
    }
    if (this.eat('if')) return this.ifRest();
    if (this.eat('while')) {
      const cond = this.expr();
      const body = this.block();
      return env => {
        while (cond(env)) {
          const sig = body(env);
          if (sig?.kind === 'return') return sig;
          if (sig?.kind === 'break') break;
        }
        return undefined;
      };
    }
    if (this.eat('for')) {
      this.expect('(');
      const init = this.statement(); // consumes its ';'
      const cond = this.expr();
      this.expect(';');
      const update = this.simple();
      this.expect(')');
      const body = this.block();
      return env => {
        init(env);
        for (let guard = 0; cond(env); guard++) {
          if (guard > 1e6) throw new Error('wgsl-eval: runaway loop');
          const sig = body(env);
          if (sig?.kind === 'return') return sig;
          if (sig?.kind === 'break') break;
          update(env);
        }
        return undefined;
      };
    }
    const s = this.simple();
    this.expect(';');
    return s;
  }

  private ifRest(): Stmt {
    const cond = this.expr();
    const then = this.block();
    let otherwise: Stmt | undefined;
    if (this.eat('else')) otherwise = this.eat('if') ? this.ifRest() : this.block();
    return env => (cond(env) ? then(env) : otherwise ? otherwise(env) : undefined);
  }

  /** Assignment or increment, without the trailing `;`. */
  private simple(): Stmt {
    const name = this.ident();
    const r = this.round;
    if (this.eat('++')) return env => void env.set(name, (env.get(name) as number) + 1);
    if (this.eat('--')) return env => void env.set(name, (env.get(name) as number) - 1);
    const op = this.next().text;
    const e = this.expr();
    const ops: Record<string, (a: Value, b: Value) => Value> = {
      '=': (_a, b) => b,
      '+=': (a, b) => arith(ADD, a, b, r),
      '-=': (a, b) => arith(SUB, a, b, r),
      '*=': (a, b) => arith(MUL, a, b, r),
      '/=': (a, b) => arith(DIV, a, b, r),
    };
    const f = ops[op];
    if (!f) throw new Error(`wgsl-eval: unknown assignment '${op}'`);
    return env => {
      if (!env.has(name)) throw new Error(`wgsl-eval: assignment to undeclared '${name}'`);
      env.set(name, f(env.get(name) as Value, e(env)));
      return undefined;
    };
  }

  // ── Expressions, lowest precedence first ──

  expr(): Expr {
    return this.binary(0);
  }

  private static readonly LEVELS: string[][] = [
    ['||'],
    ['&&'],
    ['==', '!='],
    ['<', '<=', '>', '>='],
    ['+', '-'],
    ['*', '/', '%'],
  ];

  private binary(level: number): Expr {
    if (level === Parser.LEVELS.length) return this.unary();
    let left = this.binary(level + 1);
    for (;;) {
      const op = Parser.LEVELS[level].find(o => this.is(o));
      if (!op) return left;
      this.next();
      const right = this.binary(level + 1);
      left = this.combine(op, left, right);
    }
  }

  private combine(op: string, a: Expr, b: Expr): Expr {
    const r = this.round;
    switch (op) {
      case '||':
        return env => (a(env) as boolean) || (b(env) as boolean);
      case '&&':
        return env => (a(env) as boolean) && (b(env) as boolean);
      case '==':
        return env => a(env) === b(env);
      case '!=':
        return env => a(env) !== b(env);
      case '<':
        return env => (a(env) as number) < (b(env) as number);
      case '<=':
        return env => (a(env) as number) <= (b(env) as number);
      case '>':
        return env => (a(env) as number) > (b(env) as number);
      case '>=':
        return env => (a(env) as number) >= (b(env) as number);
      case '+':
        return env => arith(ADD, a(env), b(env), r);
      case '-':
        return env => arith(SUB, a(env), b(env), r);
      case '*':
        return env => arith(MUL, a(env), b(env), r);
      case '/':
        return env => arith(DIV, a(env), b(env), r);
      case '%':
        return env => r((a(env) as number) % (b(env) as number));
    }
    throw new Error(`wgsl-eval: unknown operator '${op}'`);
  }

  private unary(): Expr {
    if (this.eat('-')) {
      const e = this.unary();
      return env => {
        const v = e(env);
        return v instanceof Vec2 ? new Vec2(-v.x, -v.y) : -(v as number);
      };
    }
    if (this.eat('!')) {
      const e = this.unary();
      return env => !e(env);
    }
    return this.postfix();
  }

  /** A primary followed by `.x` / `.y` member accesses. */
  private postfix(): Expr {
    let e = this.primary();
    while (this.eat('.')) {
      const member = this.ident();
      if (member !== 'x' && member !== 'y') {
        throw new Error(`wgsl-eval: unsupported member '.${member}'`);
      }
      const inner = e;
      e = env => {
        const v = inner(env);
        if (!(v instanceof Vec2)) throw new Error(`wgsl-eval: '.${member}' of a scalar`);
        return v[member];
      };
    }
    return e;
  }

  private primary(): Expr {
    const t = this.next();
    if (t.kind === 'num') {
      const v = this.round(parseFloat(t.text.replace(/[fiu]$/, '')));
      return () => v;
    }
    if (t.text === '(') {
      const e = this.expr();
      this.expect(')');
      return e;
    }
    if (t.text === 'true') return () => true;
    if (t.text === 'false') return () => false;
    if (t.kind !== 'ident') throw new Error(`wgsl-eval: unexpected '${t.text}'`);
    if ((t.text === 'vec2' && this.is('<')) || t.text === 'vec2f') {
      if (t.text === 'vec2') {
        this.expect('<');
        this.type();
        this.expect('>');
      }
      this.expect('(');
      const parts: Expr[] = [];
      while (!this.eat(')')) {
        parts.push(this.expr());
        this.eat(',');
      }
      if (parts.length !== 2) throw new Error('wgsl-eval: vec2 takes two components');
      const [ex, ey] = parts;
      return env => new Vec2(ex(env) as number, ey(env) as number);
    }
    if (this.eat('(')) {
      const args: Expr[] = [];
      while (!this.eat(')')) {
        args.push(this.expr());
        this.eat(',');
      }
      return this.call(t.text, args);
    }
    const name = t.text;
    return env => {
      const v = env.has(name) ? env.get(name) : this.consts.get(name);
      if (v === undefined) throw new Error(`wgsl-eval: unknown name '${name}'`);
      return v;
    };
  }

  private call(name: string, args: Expr[]): Expr {
    const r = this.round;
    if (name === 'dot') {
      return env => {
        const [a, b] = args.map(x => x(env)) as Vec2[];
        return r(r(a.x * b.x) + r(a.y * b.y));
      };
    }
    const builtin = BUILTINS[name];
    if (builtin) {
      return env => {
        const vals = args.map(a => a(env));
        return name === 'select'
          ? builtin(...(vals as number[]))
          : r(builtin(...(vals as number[])));
      };
    }
    return env => {
      const fn = this.fns.get(name);
      if (!fn) throw new Error(`wgsl-eval: unknown function '${name}'`);
      const local: Env = new Map();
      fn.params.forEach((p, i) => local.set(p, args[i](env)));
      const sig = fn.body(local);
      if (sig?.kind !== 'return') throw new Error(`wgsl-eval: '${name}' did not return`);
      return sig.value;
    };
  }
}

const BUILTINS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  atan2: Math.atan2,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  asinh: Math.asinh,
  acosh: Math.acosh,
  atanh: Math.atanh,
  exp: Math.exp,
  exp2: x => Math.pow(2, x),
  log: Math.log,
  log2: Math.log2,
  sqrt: Math.sqrt,
  inverseSqrt: x => 1 / Math.sqrt(x),
  pow: Math.pow,
  abs: Math.abs,
  sign: Math.sign,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  fract: x => x - Math.floor(x),
  min: Math.min,
  max: Math.max,
  clamp: (x, lo, hi) => Math.min(Math.max(x, lo), hi),
  // WGSL select(f, t, cond): t when cond holds.
  select: (f, t, c) => ((c as unknown as boolean) ? t : f),
  // ldexp(x, e) = x · 2^e, exact (a power-of-two scaling).
  ldexp: (x, e) => x * Math.pow(2, e),
  // fma(a, b, c) = a·b + c, rounded once. For f32 a and b the product is
  // exact in f64, so only the f64 sum rounds before the f32 rounding.
  fma: (a, b, c) => a * b + c,
  f32: x => x,
  i32: Math.trunc,
};

/** Parse a WGSL module. `round` is applied after every operation. */
export function parseWgsl(src: string, round: Round = x => x): WgslModule {
  const p = new Parser(tokenize(src), round);
  p.module();
  return {
    call(name, ...args) {
      const fn = p.fns.get(name);
      if (!fn) throw new Error(`wgsl-eval: no function '${name}'`);
      const env: Env = new Map();
      fn.params.forEach((q, i) => env.set(q, round(args[i])));
      const sig = fn.body(env);
      if (sig?.kind !== 'return') throw new Error(`wgsl-eval: '${name}' did not return`);
      return sig.value as number;
    },
    call2(name, ...args) {
      const fn = p.fns.get(name);
      if (!fn) throw new Error(`wgsl-eval: no function '${name}'`);
      const env: Env = new Map();
      fn.params.forEach((q, i) => {
        const a = args[i];
        env.set(q, typeof a === 'number' ? round(a) : new Vec2(round(a[0]), round(a[1])));
      });
      const sig = fn.body(env);
      if (sig?.kind !== 'return') throw new Error(`wgsl-eval: '${name}' did not return`);
      if (!(sig.value instanceof Vec2)) throw new Error(`wgsl-eval: '${name}' returned a scalar`);
      return [sig.value.x, sig.value.y];
    },
  };
}
