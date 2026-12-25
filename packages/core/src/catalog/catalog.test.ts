/** The catalog of names (ticket 1433). */
import test from 'tape';
import { compileProgram } from '../compiler/program.js';
import {
  COLLECTION_FUNCTIONS,
  SYSTEM_NAMES,
  type CellInput,
  type ProgramInput,
} from '../analysis/main.js';
import { VIEW_NAME } from '../analysis/view.js';
import { COLOR_FUNCTION_NAMES, FIT_FUNCTION_NAMES } from '../registry/color-names.js';
import {
  CONDITIONAL_NAME,
  DERIVATIVE_NAMES,
  DRAWING_NAMES,
  FLOW_NAME,
  ITERATE_NAMES,
  FORMAT_NAME,
} from '../registry/drawing-names.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { OTHER_NAMES } from '../registry/other-names.js';
import { EXTENDED_FUNCTION_NAMES } from '../registry/library-hints.js';
import { isCallExpressionNode, isReduceNode, parse, tokenize } from '../parser/main.js';
import { COLOR_MAPS } from '../color/main.js';
import { catalog as safeCatalog } from '../api/safe.js';
import { LANGUAGE_FORMS, catalog, descriptionOf, type CatalogEntry } from './main.js';

const registry = composeRegistry();
const named = (entries: readonly CatalogEntry[]) => new Map(entries.map(e => [e.name, e]));
const language = named(catalog(registry));

/** The catalog of a program of `cells`. */
function of(
  cells: readonly (string | Omit<CellInput, 'id'>)[],
  view: Partial<ProgramInput> = {}
): Map<string, CatalogEntry> {
  const inputs = cells.map((c, k) => ({
    id: `c${k}`,
    ...(typeof c === 'string' ? { source: c } : c),
  }));
  const { value } = compileProgram(
    { cells: inputs, axes: ['x', 'y'], complex: 'z', ...view },
    { registry }
  );
  const entries = catalog(registry, value.names);
  if (new Set(entries.map(e => e.name)).size !== entries.length) throw new Error('a name twice');
  return named(entries);
}

test('catalog: every operation and constant a cell can name, and nothing else', t => {
  const kinds = (kind: string) =>
    [...language.values()].filter(e => e.kind === kind && e.available).map(e => e.name);
  const operations = registry
    .getLibraries()
    .flatMap(l => l.operations.map(o => o.name))
    .filter(n => /^\w+$/.test(n));
  const forms = LANGUAGE_FORMS.map(f => f.name).filter(
    n => registry.hasOperation(n) || !EXTENDED_FUNCTION_NAMES.includes(n)
  );
  t.deepEqual(kinds('function').sort(), [...new Set([...operations, ...forms])].sort());
  t.deepEqual(
    kinds('constant').sort(),
    registry
      .getAllConstants()
      .map(c => c.name)
      .sort()
  );
  t.deepEqual(kinds('axis'), [], 'no axis without a program');
  t.deepEqual(kinds('host'), [], 'and no system value');
  t.end();
});

test('catalog: what an entry says', t => {
  t.equal(language.get('atan2')?.usage, 'atan2(y, x)');
  t.deepEqual(language.get('atan2')?.params, ['y', 'x']);
  t.equal(language.get('log')?.realDomain, '[0, ∞)');
  t.deepEqual(language.get('centered')?.calls, ['centered(v)', 'centered(v, c)'], 'every form');
  const sin = language.get('sin')!;
  t.equal(sin.notation, '\\sin(x)');
  t.equal(sin.realDomain, undefined, 'real at every real argument');
  t.equal(sin.gpu, true);
  t.deepEqual(sin.docs, { page: 'functions', id: 'fn-sin' });
  t.equal(language.get('inpolygon')?.variadic, true);
  t.deepEqual(language.get('gradient')?.params, ['space', 't', 'c0', 'c1']);
  t.equal(language.get('gradient')?.variadic, true);
  t.equal(language.get('pi')?.value, Math.PI);
  t.equal(language.get('text$same'), undefined, 'an internal operation is not a name');
  t.end();
});

test("catalog: a host's own library", t => {
  const real = (n: number) => ({
    argTypes: Array<string>(n).fill('real'),
    returnType: 'real',
    targets: { 'js-runtime': { evaluate: () => 0 } },
  });
  const own = composeRegistry([
    {
      name: 'mine',
      priority: 1,
      operations: [
        { name: 'bump', signatures: [real(1), real(3)], fullName: 'Bump', params: ['c', 'w', 'x'] },
      ],
      constants: [{ name: 'tau', value: 2 * Math.PI, fullName: 'Tau' }],
    },
  ]);
  const names = named(catalog(own));
  const bump = names.get('bump')!;
  t.equal(bump.usage, 'bump(c, w, x)', 'the longest of its calls');
  t.deepEqual(bump.calls, ['bump(x)', 'bump(c, w, x)']);
  t.deepEqual([bump.source, bump.gpu, bump.group], ['mine', false, 'other']);
  t.equal(bump.docs, undefined, 'the site documents only what Versiera ships');
  t.deepEqual([names.get('tau')?.source, names.get('tau')?.summary], ['mine', 'Tau']);
  t.end();
});

test('catalog: a function of a library that is not loaded has its name only', t => {
  t.deepEqual(language.get('besselj0'), {
    name: 'besselj0',
    kind: 'function',
    source: 'extended',
    available: false,
  });
  t.equal(
    language.get('zeros')?.available,
    false,
    'a list function of the extended math library too'
  );
  t.equal(language.get('roots')?.available, true, 'a list function of the core libraries');
  t.end();
});

test('catalog: a program adds its names', t => {
  const names = of([
    { source: 'a := 2', slider: { min: 0, max: 3 } },
    'f(t) := exp(-t * t)',
    'L := [1, 4, 9]',
    '(u, v) := (1, 2)',
    'w := a + 1',
    { source: 'h := true', checkbox: true },
    'g := x^2',
    'k := x * y',
    'bad := nothing + 1',
  ]);
  const about = (name: string) => {
    const e = names.get(name);
    return e && [e.kind, e.summary, e.cellId];
  };
  t.deepEqual(about('a'), ['definition', 'a slider', 'c0']);
  t.deepEqual(about('f'), ['definition', 'a function', 'c1']);
  t.equal(names.get('f')?.usage, 'f(t)');
  t.deepEqual(names.get('f')?.params, ['t']);
  t.deepEqual(about('L'), ['definition', 'a list of 3 numbers', 'c2']);
  t.deepEqual(about('u'), ['definition', 'part of a 2-tuple', 'c3']);
  t.deepEqual(about('w'), ['definition', 'a real number', 'c4']);
  t.deepEqual(about('h'), ['definition', 'a checkbox', 'c5']);
  t.deepEqual(about('g'), ['definition', 'a real number in x', 'c6']);
  t.deepEqual(about('k'), ['definition', 'a real field', 'c7']);
  t.deepEqual(
    about('bad'),
    ['definition', undefined, 'c8'],
    'a cell with an error still defines it'
  );
  t.equal(
    [...names.values()].filter(e => e.kind === 'definition').length,
    10,
    'and no name the user did not write'
  );
  t.deepEqual(about('x'), ['axis', 'Horizontal axis', undefined]);
  t.deepEqual(about('z'), ['axis', 'Complex variable, x + y*i', undefined]);
  for (const s of SYSTEM_NAMES) t.equal(names.get(s.name)?.kind, 'host', s.name);
  t.equal(names.get('@max')?.usage, '@max(v)');
  t.end();
});

test('catalog: a definition hides a name of the language, once', t => {
  const names = of(['gamma := 3', 'sin(t) := t', 'z := 1']);
  t.equal(names.get('gamma')?.kind, 'definition');
  t.equal(names.get('gamma')?.available, true);
  t.equal(names.get('sin')?.cellId, 'c1');
  t.equal(names.get('z')?.kind, 'definition', "the view's complex variable too");
  const polar = of(['1'], { axes: ['r', 'e'], complex: null });
  t.equal(polar.get('e')?.kind, 'axis', 'an axis hides a constant');
  t.equal(polar.get('z'), undefined, 'no complex variable');
  t.end();
});

test('catalog: the same without code generation', t => {
  t.deepEqual(safeCatalog(registry), catalog(registry));
  t.end();
});

test('catalog: the language functions are those elaborate handles', t => {
  t.deepEqual(
    LANGUAGE_FORMS.map(f => f.name).sort(),
    [
      ...COLLECTION_FUNCTIONS,
      ...DRAWING_NAMES,
      ...COLOR_FUNCTION_NAMES,
      ...FIT_FUNCTION_NAMES,
      ...ITERATE_NAMES,
      ...DERIVATIVE_NAMES,
      FLOW_NAME,
      VIEW_NAME,
      FORMAT_NAME,
      CONDITIONAL_NAME,
      // Registered, with an internal signature.
      ...['fft', 'ifft', 'roots', 'zeros', 'poles'],
    ].sort()
  );
  for (const form of LANGUAGE_FORMS) {
    t.ok(form.documentation.trim(), `${form.name} is documented`);
    for (const call of new Set([form.usage, ...(form.calls ?? [])])) {
      const ast = parse(tokenize(call.replace(/,\s*…/, '')));
      const node = ast.type === 'ExpressionStatement' ? ast.expression : ast;
      const callee = isReduceNode(node)
        ? node.operator
        : isCallExpressionNode(node)
          ? node.callee.name
          : undefined;
      t.equal(callee, form.name, `${call} is a call of ${form.name}`);
    }
    for (const [call] of form.rows ?? []) t.doesNotThrow(() => parse(tokenize(call)), call);
  }
  t.deepEqual(
    LANGUAGE_FORMS.find(f => f.name === 'colormap')
      ?.maps?.map(m => m.name)
      .sort(),
    COLOR_MAPS.map(m => m.name).sort(),
    'colormap lists every map'
  );
  t.end();
});

test('catalog: a description is the one written, else the first sentence', t => {
  t.equal(
    descriptionOf('Compute the cosine integral of a number.'),
    'The cosine integral of a number.'
  );
  t.equal(descriptionOf('The sign of x: -1, 0 or 1.'), 'The sign of x.');
  t.equal(descriptionOf('Anything.', 'As written.'), 'As written.');
  t.end();
});

test('catalog: every name from elsewhere that has one here points into it (ticket 1430)', t => {
  const all = catalog(composeRegistry([]));
  const here = new Set(all.filter(e => e.kind === 'function').map(e => e.name));
  for (const [name, row] of Object.entries(OTHER_NAMES)) {
    if (row.name !== undefined) t.ok(here.has(row.name), `${name} → ${row.name}`);
    t.notOk(here.has(name), `${name} is not a function here`);
  }
  t.end();
});
