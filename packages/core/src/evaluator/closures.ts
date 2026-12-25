/**
 * Generated JavaScript run without making code from text (ticket 0857),
 * for a page whose content security policy has no `unsafe-eval`.
 *
 * `compileClosures(source, bindings)` gives the function that
 * `new Function(...names, source)` would, built from closures: one for
 * each operation, calling those of its operands. It reads only what the
 * code generator (`compiler/`) and the libraries' emits write: one arrow
 * function of `const`, `let`, `if`, `for` and assignments over arithmetic.
 * Anything else throws a `SyntaxError` here, before it runs.
 *
 * SECURITY: a name is a local, one of `bindings`, or one of `GLOBALS`; a
 * member is one of `MEMBERS` or a number. So no text reaches a
 * constructor, a prototype or the page.
 *
 * A function's variables, those of the functions within it too, are kept
 * in one array, the frame, made once: a kernel never runs within its own
 * run, and what a kernel passes a function to (`__flow`, `__orbit`)
 * calls it only during that run.
 */

type Frame = unknown[];
type Run = (f: Frame) => unknown;
type RunNumber = (f: Frame) => number;
/** How a statement ended: it went on, broke out of its loop, or returned (`frame[0]` has the value). */
type Step = 0 | 1 | 2;
type Exec = (f: Frame) => Step;

interface Expression {
  run: Run;
  /** The slot it reads, when it is a variable. */
  slot?: number;
  /** Its value, when it is known now. */
  value?: unknown;
  /** Its parts, when it is a member: what a call calls it on, and what an assignment writes. */
  member?: { object: Expression; name?: string; index?: Expression };
  /** What a `...` spreads. */
  spread?: true;
}

const GLOBALS: Readonly<Record<string, unknown>> = {
  Infinity,
  NaN,
  undefined,
  true: true,
  false: false,
  Number,
};
/** `Math` and `Number`, whose members are read when the source is compiled. */
const NAMESPACES: Readonly<Record<string, object>> = { Math, Number };
/** Members of a value: a complex number's parts, a step counter's, and an array's `push`. */
const MEMBERS: ReadonlySet<string> = new Set(['re', 'im', 'left', 'end', 'push']);

// --- Text to tokens -----------------------------------------------------------

interface Token {
  kind: 'number' | 'string' | 'name' | 'mark' | 'end';
  text: string;
  at: number;
}

const SPACE = /(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+/y;
const NUMBER = /0[xX][\da-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const NAME = /[A-Za-z_$][\w$]*/y;
const STRING = /'[^'\\\n]*'|"[^"\\\n]*"/y;
const MARK =
  /\.\.\.|===|!==|=>|\*\*|\+\+|--|\+=|-=|\*=|\/=|<=|>=|==|!=|&&|\|\||\?\?|[-+*/%<>=!?:;,.(){}[\]]/y;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  const read = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    return pattern.exec(source)?.[0];
  };
  for (;;) {
    at += read(SPACE)?.length ?? 0;
    if (at >= source.length) break;
    const kinds = [
      ['name', NAME],
      ['number', NUMBER],
      ['string', STRING],
      ['mark', MARK],
    ] as const;
    let token: Token | undefined;
    for (const [kind, pattern] of kinds) {
      const text = read(pattern);
      if (text === undefined) continue;
      token = { kind, text, at };
      break;
    }
    if (!token) throw new SyntaxError(`not in generated code: ${source.slice(at, at + 20)}`);
    tokens.push(token);
    at += token.text.length;
  }
  tokens.push({ kind: 'end', text: '', at });
  return tokens;
}

// --- Operations ---------------------------------------------------------------

const constant = (value: unknown): Expression => ({ run: () => value, value });
const isKnown = (e: Expression): boolean => 'value' in e;

/**
 * `a op b` on numbers, quicker where an operand is a variable or a known
 * number: most are, and each saves a call.
 */
function arithmetic(op: '+' | '-' | '*' | '/', l: Expression, r: Expression): Run {
  const a = l.run as RunNumber;
  const b = r.run as RunNumber;
  const i = l.slot;
  const j = r.slot;
  const c = isKnown(l) ? (l.value as number) : undefined;
  const d = isKnown(r) ? (r.value as number) : undefined;
  switch (op) {
    case '+':
      if (i !== undefined && j !== undefined) return f => (f[i] as number) + (f[j] as number);
      if (d !== undefined) return f => a(f) + d;
      if (c !== undefined) return f => c + b(f);
      if (i !== undefined) return f => (f[i] as number) + b(f);
      if (j !== undefined) return f => a(f) + (f[j] as number);
      return f => a(f) + b(f);
    case '-':
      if (i !== undefined && j !== undefined) return f => (f[i] as number) - (f[j] as number);
      if (d !== undefined) return f => a(f) - d;
      if (c !== undefined) return f => c - b(f);
      if (i !== undefined) return f => (f[i] as number) - b(f);
      if (j !== undefined) return f => a(f) - (f[j] as number);
      return f => a(f) - b(f);
    case '*':
      if (i !== undefined && j !== undefined) return f => (f[i] as number) * (f[j] as number);
      if (d !== undefined) return f => a(f) * d;
      if (c !== undefined) return f => c * b(f);
      if (i !== undefined) return f => (f[i] as number) * b(f);
      if (j !== undefined) return f => a(f) * (f[j] as number);
      return f => a(f) * b(f);
    case '/':
      if (i !== undefined && j !== undefined) return f => (f[i] as number) / (f[j] as number);
      if (d !== undefined) return f => a(f) / d;
      if (c !== undefined) return f => c / b(f);
      if (i !== undefined) return f => (f[i] as number) / b(f);
      if (j !== undefined) return f => a(f) / (f[j] as number);
      return f => a(f) / b(f);
  }
}

function binary(op: string, l: Expression, r: Expression): Run {
  const a = l.run as RunNumber;
  const b = r.run as RunNumber;
  switch (op) {
    case '+':
    case '-':
    case '*':
    case '/':
      return arithmetic(op, l, r);
    case '%':
      return f => a(f) % b(f);
    case '**':
      if (r.value === 2) {
        return f => {
          const x = a(f);
          return x ** 2;
        };
      }
      return f => a(f) ** b(f);
    case '<':
      return f => a(f) < b(f);
    case '<=':
      return f => a(f) <= b(f);
    case '>':
      return f => a(f) > b(f);
    case '>=':
      return f => a(f) >= b(f);
    // The generator compares numbers with `==`; between two of them it is `===`.
    case '==':
      return f => a(f) == b(f);
    case '!=':
      return f => a(f) != b(f);
    case '===':
      return f => a(f) === b(f);
    case '!==':
      return f => a(f) !== b(f);
    case '&&':
      return f => a(f) && b(f);
    case '||':
      return f => a(f) || b(f);
    case '??':
      return f => a(f) ?? b(f);
    default:
      throw new SyntaxError(`not in generated code: ${op}`);
  }
}

/** A long sum or product as one loop: nested, its closures would go as deep as it is long. */
function chain(op: '+' | '*', terms: readonly Expression[]): Run {
  const runs = terms.map(t => t.run as RunNumber);
  const n = runs.length;
  if (op === '+') {
    return f => {
      let acc = runs[0](f);
      for (let k = 1; k < n; k++) acc += runs[k](f);
      return acc;
    };
  }
  return f => {
    let acc = runs[0](f);
    for (let k = 1; k < n; k++) acc *= runs[k](f);
    return acc;
  };
}
/** Terms from which a sum or a product is a `chain`. */
const CHAIN = 8;

const LEVELS: Readonly<Record<string, number>> = {
  '??': 1,
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '===': 3,
  '!==': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
  '**': 7,
};

type AnyFunction = (...args: unknown[]) => unknown;

/** The value of a free name, or undefined for one there is not. */
export type Bindings = (name: string) => unknown;

/** An index into an array: a number, so that it never names a member. */
function indexed(i: unknown): number {
  if (typeof i !== 'number') throw new TypeError('an index is not a number');
  return i;
}

// --- Tokens to closures ---------------------------------------------------------

class Compiler {
  private at = 0;
  private readonly tokens: readonly Token[];
  private readonly scopes: Map<string, number>[] = [];
  /** Slot 0 holds a returned value. */
  private slots = 1;

  constructor(
    source: string,
    private readonly bindings: Bindings
  ) {
    this.tokens = tokenize(source);
  }

  /** The whole source: one function. */
  whole(): AnyFunction {
    const e = this.expression();
    if (this.peek().kind !== 'end') this.unexpected();
    const frame: Frame = new Array<unknown>(this.slots).fill(undefined);
    const fn = e.run(frame);
    if (typeof fn !== 'function') throw new SyntaxError('the source is not a function');
    return fn as AnyFunction;
  }

  private peek(ahead = 0): Token {
    return this.tokens[Math.min(this.at + ahead, this.tokens.length - 1)];
  }
  private next(): Token {
    return this.tokens[this.at++];
  }
  private unexpected(): never {
    const { text, at } = this.peek();
    throw new SyntaxError(`not in generated code: ${JSON.stringify(text)} at ${at}`);
  }
  /** Whether the next token is this mark or word, which is then read. */
  private take(text: string): boolean {
    const t = this.peek();
    if (t.text !== text || t.kind === 'string') return false;
    this.at++;
    return true;
  }
  private expect(text: string): void {
    if (!this.take(text)) this.unexpected();
  }
  private name(): string {
    if (this.peek().kind !== 'name') this.unexpected();
    return this.next().text;
  }

  private declare(name: string): number {
    const slot = this.slots++;
    this.scopes[this.scopes.length - 1].set(name, slot);
    return slot;
  }
  private slotOf(name: string): number | undefined {
    for (let k = this.scopes.length - 1; k >= 0; k--) {
      const slot = this.scopes[k].get(name);
      if (slot !== undefined) return slot;
    }
    return undefined;
  }
  private within<T>(read: () => T): T {
    this.scopes.push(new Map());
    const out = read();
    this.scopes.pop();
    return out;
  }

  // Statements.

  private block(): Exec {
    this.expect('{');
    return this.within(() => {
      const list: Exec[] = [];
      while (!this.take('}')) list.push(this.statement());
      return sequence(list);
    });
  }

  private statement(): Exec {
    const t = this.peek();
    if (t.text === '{') return this.block();
    if (this.take(';')) return () => 0;
    if (t.kind === 'name') {
      if (t.text === 'const' || t.text === 'let') {
        const run = this.declarations();
        this.expect(';');
        return run;
      }
      if (this.take('if')) return this.condition();
      if (this.take('for')) return this.loop();
      if (this.take('break')) {
        this.expect(';');
        return () => 1;
      }
      if (this.take('return')) {
        if (this.take(';')) {
          return f => {
            f[0] = undefined;
            return 2;
          };
        }
        const { run } = this.expression();
        this.expect(';');
        return f => {
          f[0] = run(f);
          return 2;
        };
      }
    }
    const { run } = this.expression();
    this.expect(';');
    return f => {
      run(f);
      return 0;
    };
  }

  private declarations(): Exec {
    this.next();
    const list: Exec[] = [];
    do {
      const name = this.name();
      // The value first: it may read an outer variable of the same name.
      const value = this.take('=') ? this.expression() : undefined;
      const slot = this.declare(name);
      const run = value?.run;
      list.push(
        run
          ? f => {
              f[slot] = run(f);
              return 0;
            }
          : f => {
              f[slot] = undefined;
              return 0;
            }
      );
    } while (this.take(','));
    return sequence(list);
  }

  private condition(): Exec {
    this.expect('(');
    const { run: test } = this.expression();
    this.expect(')');
    const yes = this.statement();
    const no = this.take('else') ? this.statement() : undefined;
    return no ? f => (test(f) ? yes(f) : no(f)) : f => (test(f) ? yes(f) : 0);
  }

  private loop(): Exec {
    return this.within(() => {
      this.expect('(');
      const start = this.statement();
      const { run: test } = this.expression();
      this.expect(';');
      const { run: after } = this.expression();
      this.expect(')');
      const body = this.statement();
      return f => {
        for (start(f); test(f); after(f)) {
          const step = body(f);
          if (step === 1) break;
          if (step === 2) return 2;
        }
        return 0;
      };
    });
  }

  // Expressions.

  private expression(): Expression {
    if (this.atFunction()) return this.arrow();
    const left = this.conditional();
    const op = this.peek();
    if (op.kind !== 'mark' || !['=', '+=', '-=', '*=', '/='].includes(op.text)) return left;
    this.at++;
    const right = this.expression();
    const value: Expression = op.text === '=' ? right : { run: binary(op.text[0], left, right) };
    return { run: this.assign(left, value.run) };
  }

  private assign(to: Expression, value: Run): Run {
    const { slot, member } = to;
    if (slot !== undefined) return f => (f[slot] = value(f));
    if (member?.index) {
      const object = member.object.run as (f: Frame) => unknown[];
      const { run: index, value: known } = member.index;
      if (typeof known === 'number') return f => (object(f)[known] = value(f));
      return f => (object(f)[indexed(index(f))] = value(f));
    }
    // The one member written is a step counter's.
    if (member?.name === 'left') {
      const object = member.object.run as (f: Frame) => { left: unknown };
      return f => (object(f).left = value(f));
    }
    return this.unexpected();
  }

  /** Whether an arrow function starts here: `v =>`, or a list of names in parentheses, then `=>`. */
  private atFunction(): boolean {
    if (this.peek().kind === 'name') return this.peek(1).text === '=>';
    if (this.peek().text !== '(') return false;
    let k = 1;
    while (this.peek(k).kind === 'name' || this.peek(k).text === ',') k++;
    return this.peek(k).text === ')' && this.peek(k + 1).text === '=>';
  }

  private arrow(): Expression {
    return this.within(() => {
      const slots: number[] = [];
      if (this.take('(')) {
        while (!this.take(')')) {
          slots.push(this.declare(this.name()));
          if (this.peek().text !== ')') this.expect(',');
        }
      } else slots.push(this.declare(this.name()));
      this.expect('=>');
      let body: Run;
      if (this.peek().text === '{') {
        const exec = this.block();
        body = f => (exec(f) === 2 ? f[0] : undefined);
      } else body = this.expression().run;
      return { run: f => entry(f, slots, body) };
    });
  }

  private conditional(): Expression {
    const test = this.operators(1);
    if (!this.take('?')) return test;
    const yes = this.expression().run;
    this.expect(':');
    const no = this.expression().run;
    const { run } = test;
    return { run: f => (run(f) ? yes(f) : no(f)) };
  }

  private operators(least: number): Expression {
    let left = this.unary();
    for (;;) {
      const op = this.peek();
      const level = op.kind === 'mark' ? LEVELS[op.text] : undefined;
      if (level === undefined || level < least) return left;
      // The terms of a sum or a product, as far as it goes on.
      const terms = [left];
      while (this.take(op.text)) {
        // `**` groups from the right.
        terms.push(this.operators(op.text === '**' ? level : level + 1));
        if (op.text !== '+' && op.text !== '*') break;
      }
      left =
        terms.length >= CHAIN
          ? { run: chain(op.text as '+' | '*', terms) }
          : terms.slice(1).reduce((l, r) => ({ run: binary(op.text, l, r) }), left);
    }
  }

  private unary(): Expression {
    if (this.take('-')) {
      const e = this.unary();
      if (typeof e.value === 'number') return constant(-e.value);
      const run = e.run as RunNumber;
      return { run: f => -run(f) };
    }
    if (this.take('+')) {
      const run = this.unary().run as RunNumber;
      return { run: f => +run(f) };
    }
    if (this.take('!')) {
      const { run } = this.unary();
      return { run: f => !run(f) };
    }
    if (this.take('typeof')) {
      const { run } = this.unary();
      return { run: f => typeof run(f) };
    }
    const e = this.postfix(this.primary());
    if (this.take('++')) {
      const { slot } = e;
      if (slot === undefined) this.unexpected();
      return { run: f => (f[slot!] as number)++ };
    }
    return e;
  }

  private postfix(start: Expression): Expression {
    let e = start;
    for (;;) {
      if (this.take('.')) e = this.memberOf(e, this.name());
      else if (this.take('[')) {
        const index = this.expression();
        this.expect(']');
        e = item(e, index);
      } else if (this.take('(')) e = call(e, this.list(')'));
      else return e;
    }
  }

  private memberOf(object: Expression, name: string): Expression {
    if (!MEMBERS.has(name)) throw new SyntaxError(`not in generated code: .${name}`);
    const run = object.run as (f: Frame) => Record<string, unknown>;
    const member = { object, name };
    // One closure a name: each then reads objects of one shape.
    if (name === 're') return { run: f => run(f).re, member };
    if (name === 'im') return { run: f => run(f).im, member };
    if (name === 'left') return { run: f => run(f).left, member };
    return { run: f => run(f)[name], member };
  }

  /** Expressions up to `end`, some of them spread. */
  private list(end: string): Expression[] {
    const out: Expression[] = [];
    while (!this.take(end)) {
      const spread = this.take('...');
      const e = this.expression();
      out.push(spread ? { run: e.run, spread } : e);
      if (this.peek().text !== end) this.expect(',');
    }
    return out;
  }

  private primary(): Expression {
    const t = this.next();
    if (t.kind === 'number') return constant(Number(t.text));
    if (t.kind === 'string') return constant(t.text.slice(1, -1));
    if (t.text === '(') {
      const e = this.expression();
      this.expect(')');
      // Not an operand of a chain outside the parentheses, and not a place to write.
      return e;
    }
    if (t.text === '[') return array(this.list(']'));
    if (t.text === '{') return this.object();
    if (t.kind === 'name') return this.variable(t.text);
    this.at--;
    return this.unexpected();
  }

  private object(): Expression {
    const parts = new Map<string, Run>();
    while (!this.take('}')) {
      const name = this.name();
      this.expect(':');
      parts.set(name, this.expression().run);
      if (this.peek().text !== '}') this.expect(',');
    }
    const re = parts.get('re');
    const im = parts.get('im');
    if (parts.size !== 2 || !re || !im) return this.unexpected();
    return { run: f => ({ re: re(f), im: im(f) }) };
  }

  private variable(name: string): Expression {
    const slot = this.slotOf(name);
    if (slot !== undefined) return { run: f => f[slot], slot };
    const bound = this.bindings(name);
    if (bound !== undefined) return constant(bound);
    if (Object.hasOwn(NAMESPACES, name) && this.take('.')) {
      const member = this.name();
      const space = NAMESPACES[name];
      if (!Object.hasOwn(space, member) || member === 'prototype') this.unexpected();
      return constant((space as Record<string, unknown>)[member]);
    }
    if (Object.hasOwn(GLOBALS, name)) return constant(GLOBALS[name]);
    throw new SyntaxError(`not in generated code: the name ${name}`);
  }
}

function sequence(list: readonly Exec[]): Exec {
  const n = list.length;
  if (n === 1) return list[0];
  return f => {
    for (let k = 0; k < n; k++) {
      const step = list[k](f);
      if (step !== 0) return step;
    }
    return 0;
  };
}

/** The function that puts its arguments in `slots` and runs `body`. */
function entry(f: Frame, slots: readonly number[], body: Run): AnyFunction {
  const [i, j, k, l] = slots;
  switch (slots.length) {
    case 0:
      return () => body(f);
    case 1:
      return a => {
        f[i] = a;
        return body(f);
      };
    case 2:
      return (a, b) => {
        f[i] = a;
        f[j] = b;
        return body(f);
      };
    case 3:
      return (a, b, c) => {
        f[i] = a;
        f[j] = b;
        f[k] = c;
        return body(f);
      };
    case 4:
      return (a, b, c, d) => {
        f[i] = a;
        f[j] = b;
        f[k] = c;
        f[l] = d;
        return body(f);
      };
    default:
      return (...args) => {
        slots.forEach((slot, n) => (f[slot] = args[n]));
        return body(f);
      };
  }
}

function item(object: Expression, index: Expression): Expression {
  const run = object.run as (f: Frame) => unknown[];
  const member = { object, index };
  const { value: known, run: at } = index;
  if (typeof known === 'number') {
    const { slot } = object;
    if (slot !== undefined) return { run: f => (f[slot] as unknown[])[known], member };
    return { run: f => run(f)[known], member };
  }
  return { run: f => run(f)[indexed(at(f))], member };
}

function array(items: readonly Expression[]): Expression {
  const runs = items.map(e => e.run);
  if (!items.some(e => e.spread)) return { run: f => runs.map(run => run(f)) };
  return { run: f => spreadOut(items, f) };
}

function spreadOut(items: readonly Expression[], f: Frame): unknown[] {
  const out: unknown[] = [];
  for (const e of items) {
    if (!e.spread) out.push(e.run(f));
    else for (const v of e.run(f) as Iterable<unknown>) out.push(v);
  }
  return out;
}

function call(callee: Expression, args: readonly Expression[]): Expression {
  const { member } = callee;
  if (member) {
    // `__steps.end(n)` and an array's `push(v)`.
    if (!member.name) throw new SyntaxError('not in generated code: a call of an item');
    const name = member.name;
    const object = member.object.run as (f: Frame) => Record<string, AnyFunction>;
    return { run: f => object(f)[name](...spreadOut(args, f)) };
  }
  if (args.some(a => a.spread)) {
    const fn = callee.run as (f: Frame) => AnyFunction;
    return { run: f => fn(f)(...spreadOut(args, f)) };
  }
  const [a, b, c, d] = args.map(e => e.run);
  if (isKnown(callee)) {
    const fn = callee.value as AnyFunction;
    if (typeof fn !== 'function') throw new SyntaxError('not in generated code: a call of a value');
    switch (args.length) {
      case 0:
        return { run: () => fn() };
      case 1:
        return { run: f => fn(a(f)) };
      case 2:
        return { run: f => fn(a(f), b(f)) };
      case 3:
        return { run: f => fn(a(f), b(f), c(f)) };
      case 4:
        return { run: f => fn(a(f), b(f), c(f), d(f)) };
    }
  }
  const runs = args.map(e => e.run);
  const fn = callee.run as (f: Frame) => AnyFunction;
  return { run: f => fn(f)(...runs.map(run => run(f))) };
}

/** The function `source` writes, whose free names are `bindings`. */
export function compileClosures(source: string, bindings: Bindings): AnyFunction {
  return new Compiler(source, bindings).whole();
}
