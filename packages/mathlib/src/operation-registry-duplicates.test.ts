/**
 * Ticket 0124 / ADR D12: the registry rejects a duplicate
 * `(name, argTypes)` unless the new signature is marked `override`.
 */

import test from 'tape';
import { OperationRegistry, type MultiTargetLibrary } from './operation-registry.js';
import type { OperationSignature } from './operation.js';
import { createBuiltinRealLibrary } from './builtin-real.js';
import { createComplexLibrary } from './builtin-complex.js';
import { createCoreLibraries } from './core-libraries.js';

function sig(argTypes: string[], value: number, override?: boolean): OperationSignature {
  return {
    argTypes,
    returnType: 'real',
    targets: { 'js-runtime': { evaluate: () => value } },
    ...(override ? { override } : {}),
  };
}

function lib(name: string, priority: number, signatures: OperationSignature[]): MultiTargetLibrary {
  return { name, priority, operations: [{ name: 'f', signatures }] };
}

test('registry: a duplicate signature throws, naming operation, types and libraries', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(lib('first', 10, [sig(['real', 'real'], 1)]));
  t.throws(
    () => reg.registerLibrary(lib('second', 100, [sig(['real', 'real'], 2)])),
    (err: Error) =>
      err.message.includes('f(real, real)') &&
      err.message.includes('"first"') &&
      err.message.includes('"second"'),
    'message names f(real, real), "first" and "second"'
  );
  t.equal(reg.findOperation('f', ['real', 'real'])?.evaluate(), 1, 'first is still registered');
  t.equal(reg.getLibraries().length, 1, 'the rejected library is not registered');
  t.end();
});

test('registry: the lower priority number does not excuse a duplicate', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(lib('late', 100, [sig(['real'], 1)]));
  t.throws(() => reg.registerLibrary(lib('early', 1, [sig(['real'], 2)])), /Duplicate operation/);
  t.end();
});

test('registry: a duplicate within one library throws', t => {
  const reg = new OperationRegistry();
  t.throws(
    () => reg.registerLibrary(lib('twice', 10, [sig(['real'], 1), sig(['real'], 2)])),
    /f\(real\)/
  );
  t.notOk(reg.hasOperation('f'), 'nothing from the rejected library is registered');
  t.end();
});

test('registry: a rejected library leaves no partial registration', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(lib('first', 10, [sig(['real'], 1)]));
  const bad: MultiTargetLibrary = {
    name: 'bad',
    priority: 5,
    operations: [
      { name: 'g', signatures: [sig(['real'], 7)] },
      { name: 'f', signatures: [sig(['real'], 2)] },
    ],
  };
  t.throws(() => reg.registerLibrary(bad));
  t.notOk(reg.hasOperation('g'), 'g from the rejected library is not registered');
  t.end();
});

test('registry: override: true replaces the earlier signature', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(lib('base', 10, [sig(['real'], 1), sig(['complex'], 3)]));
  reg.registerLibrary(lib('patch', 100, [sig(['real'], 2, true)]));
  t.equal(reg.findOperation('f', ['real'])?.evaluate(), 2, 'f(real) is the override');
  t.equal(reg.getAllSignatures('f').length, 2, 'the replaced signature is gone');
  t.equal(reg.findOperation('f', ['complex'])?.evaluate(), 3, 'other signatures stay');
  t.equal(
    (reg.runtimeBindings()['f$real'] as () => number)(),
    2,
    'the f$real runtime binding is the override'
  );
  t.end();
});

test('registry: override with no earlier entry just registers', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(lib('patch', 100, [sig(['real'], 2, true)]));
  t.equal(reg.findOperation('f', ['real'])?.evaluate(), 2);
  t.end();
});

test('registry: priority still breaks ties between equal-cost matches', t => {
  const reg = new OperationRegistry();
  // Two signatures a real argument promotes to at the same cost: the
  // one from the lower priority number is listed, and picked, first.
  reg.registerLibrary({
    name: 'late',
    priority: 100,
    operations: [{ name: 'h', signatures: [sig(['complex', 'real'], 1)] }],
  });
  reg.registerLibrary({
    name: 'early',
    priority: 1,
    operations: [{ name: 'h', signatures: [sig(['real', 'complex'], 2)] }],
  });
  t.equal(reg.findOperation('h', ['real', 'real'])?.evaluate(), 2);
  t.end();
});

test('registry: builtin-real and builtin-complex compose without duplicates', t => {
  const reg = new OperationRegistry();
  reg.registerLibrary(createBuiltinRealLibrary());
  t.doesNotThrow(() => reg.registerLibrary(createComplexLibrary()));
  t.end();
});

test('runtimeBindings: a kernel is bound to the operation’s own function, with no closure around it (ticket 2642)', t => {
  const core = new OperationRegistry();
  for (const l of createCoreLibraries()) core.registerLibrary(l);
  const bindings = core.runtimeBindings();
  t.equal(bindings.floor, Math.floor, 'one argument');
  t.equal(bindings.max, Math.max, 'two');
  t.equal(bindings.floor$real, Math.floor, "by its signature's name");
  const own = (x: unknown) => x;
  const reg = new OperationRegistry();
  reg.registerOperation({
    name: 'own',
    signatures: [
      { argTypes: ['real'], returnType: 'real', targets: { 'js-runtime': { evaluate: own } } },
    ],
  });
  t.equal(reg.runtimeBindings().own, own, "a library's own function");
  t.end();
});
