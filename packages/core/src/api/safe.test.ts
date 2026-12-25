import test from 'tape';
import { readFileSync, existsSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { serialize } from '../parser/serialize.js';
import { createMath } from './safe.js';
import { createMath as createJitMath } from './math.js';

test('createMath (safe) - evaluates without codegen', t => {
  const m = createMath();
  t.equal(m.evaluate('4 + 5 * 7'), 39, 'arithmetic');
  t.equal(m.evaluate('a + 7 * b', { a: 2, b: 3 }), 23, 'with variables');
  t.equal(m.evaluate('sin(pi/2) + sqrt(16)'), 5, 'functions + constants');
  t.equal(m.evaluate('pi', { pi: 4 }), 4, 'scope chain (var shadows constant)');
  t.equal(serialize(m.simplify(m.parse('(1 + 2i) + (3 + 4i)'))), '4 + 6i', 'simplify (no codegen)');
  const f = m.compile('a + 7 * b');
  t.equal(f({ a: 2, b: 3 }), 23, 'compile is reusable');
  t.end();
});

test('createMath (safe) - deferred, order-independent', t => {
  t.deepEqual(createMath().evaluateAll(['pi * 2', 'pi := 4']), [8, 4], 'either order');
  t.deepEqual(createMath().evaluateAll(['pi := 4', 'pi * 2']), [4, 8], 'either order');
  t.throws(
    () => createMath().evaluate('(1 + 2i) + (3 + 4i)'),
    /complex/,
    'a complex result is reported, not silently wrong'
  );
  t.end();
});

test('createMath (safe) - ℂ-correct, read as a curve draws, as the JIT facade (0498)', t => {
  const m = createMath();
  t.equal(m.evaluate('sqrt(x)**2', { x: -4 }), -4, 'sqrt(x)^2 is x for x < 0');
  t.ok(Number.isNaN(m.evaluate('sqrt(x)', { x: -4 })), 'sqrt(-4) is 2i, not real: NaN');
  t.equal(m.evaluate('im(sqrt(x))', { x: -4 }), 2, 'im(sqrt(-4)) is 2');
  t.equal(m.compile('re(sqrt(x))')({ x: -4 }), 0, 'compile agrees');
  t.end();
});

test('createMath (safe) - a comparison evaluates as on the JIT facade (0575)', t => {
  const safe = createMath();
  const jit = createJitMath();
  const cases: [string, Record<string, number>][] = [
    ['x > 1', { x: 2 }],
    ['x > 1', { x: 0 }],
    ['x <= 2', { x: 2 }],
    ['x == 2', { x: 2 }],
    ['x != 2', { x: 2 }],
    ['sqrt(x) > 1', { x: -4 }],
    ['sqrt(x) < 1', { x: -4 }],
    ['sqrt(x) != 1', { x: -4 }],
    ['x >= 2 && x < 3', { x: 2 }],
    ['!(x > 1)', { x: 2 }],
  ];
  for (const [src, vars] of cases) {
    t.equal(safe.compile(src)(vars), jit.compile(src)(vars), `${src} at ${JSON.stringify(vars)}`);
  }
  t.equal(safe.compile('x > 1')({ x: 2 }), 1, 'true is 1');
  t.equal(
    safe.compile('sqrt(x) > 1')({ x: -4 }),
    0,
    'an ordering with a side not real is 0 (D36 M5)'
  );
  t.equal(serialize(safe.simplify(safe.parse('sqrt(x)^2 > 1'))), 'x > 1', 'simplifies inside');
  t.equal(serialize(jit.simplify(jit.parse('sqrt(x)^2 > 1'))), 'x > 1', 'as the JIT facade');
  t.equal(
    serialize(safe.simplify(safe.parse('y = 2 > 1'))),
    'y = true',
    'folds a literal comparison'
  );
  t.end();
});

test('createMath (safe) - untrusted allowlist', t => {
  const s = createMath({ trust: 'untrusted' });
  t.equal(s.evaluate('cos(x)', { x: 0 }), 1, 'allows registered fns');
  t.throws(() => s.evaluate('fetch("/x")'), /disallowed call/, 'blocks fetch()');
  t.throws(() => s.evaluate('secret'), /disallowed name/, 'blocks unknown names');
  t.end();
});

test('createMath - loops that take too many steps say so, on both entries (2599, 2827)', t => {
  for (const m of [createMath(), createJitMath()]) {
    t.throws(
      () => m.evaluate('sum(sum(sin(j * k * x), j in 1..60000), k in 1..60000)', { x: 0 }),
      /loops take this many steps is not supported yet/
    );
  }
  t.end();
});

// The security guarantee is structural: the @versiera/core/safe import
// graph must never reach a module with `new Function`/`eval`
// (evaluator/kernels.ts), nor a JavaScript or shader
// generator. This walks runtime (non-type) relative imports and re-exports
// from safe.ts and fails if the capability becomes reachable — so a
// future refactor that contaminates the safe tree breaks CI here.
test('createMath (safe) - import graph lacks the new Function capability', t => {
  const here = dirname(fileURLToPath(import.meta.url));
  const entry = resolve(here, 'safe.ts');
  const seen = new Set<string>();
  const offenders: string[] = [];
  const importRe =
    /^\s*(?:import\s+(?!type\s)(?:[^'"]*?\sfrom\s+)?|export\s+(?!type\s)(?:\*|\{)[^'"]*?\sfrom\s+)['"]([^'"]+)['"]/gm;

  const visit = (file: string): void => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    // Ignore the `FunctionDefinition` AST identifier (not JS's Function).
    const stripped = src.replace(/FunctionDefinition/g, '');
    if (/\bnew Function\s*\(|[^.\w]eval\s*\(/.test(stripped)) {
      offenders.push(file);
    }
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(src))) {
      const spec = m[1];
      if (!spec.startsWith('.')) continue; // external packages vetted separately
      let p = resolve(dirname(file), spec).replace(/\.js$/, '.ts');
      if (!existsSync(p) && existsSync(p.replace(/\.ts$/, '/main.ts'))) {
        p = p.replace(/\.ts$/, '/main.ts');
      }
      visit(p);
    }
  };
  visit(entry);

  const generators = [...seen].filter(f =>
    /\/(compiler\/(codegen|stage-codegen|program)|evaluator\/kernels)\.ts$/.test(f)
  );
  t.deepEqual(generators, [], 'never imports a code generator');
  t.ok(
    [...seen].some(f => f.endsWith('/evaluator/interpret.ts')),
    'it does reach the interpreter'
  );
  t.deepEqual(offenders, [], 'no module in the graph contains new Function/eval');
  t.end();
});

// Ticket 0215: definitions are single-assignment (D18 rule 2).
test('createMath (safe) - defining a name twice throws', t => {
  const DUP = /a is already defined; definitions are single-assignment/;
  const m = createMath();
  m.define('a := 1');
  t.throws(() => m.define('a := 2'), DUP, 'define, define');
  t.equal(m.evaluate('a'), 1, 'the first definition stands');
  t.throws(() => m.evaluate('a := 3'), DUP, 'define, then := through evaluate');
  t.throws(() => m.define('a(x) := x'), DUP, 'a function of the same name');
  t.throws(
    () => createMath().evaluateAll(['a := 1', 'a + 1', 'a := 2']),
    DUP,
    'twice in one evaluateAll'
  );

  const n = createMath();
  t.throws(() => n.evaluateAll(['b := 1', 'a := 1', 'a := 2']), DUP, 'a failed batch');
  t.doesNotThrow(() => n.define('b := 5'), 'defines nothing (all or none)');
  t.equal(createMath().define('pi := 4').evaluate('pi'), 4, 'a library name may be shadowed');
  t.end();
});

test('SafeMath - a drawing is not an expression to compile (D34, ticket 0536)', t => {
  const m = createMath();
  t.throws(
    () => m.compile('circle(0, 1)')({}),
    /is not supported yet \(circle\(c, r\) is a drawing\); draw it as a plot cell$/,
    'compile: circle'
  );
  t.throws(() => m.evaluate("text('hi', (0, 1))"), /text\(s, p\) is a drawing/, 'evaluate: text');
  const shadowed = createMath();
  shadowed.define('circle(r) := r^2');
  t.equal(shadowed.evaluate('circle(3)'), 9, 'a defined circle(r) shadows the constructor');
  t.end();
});
