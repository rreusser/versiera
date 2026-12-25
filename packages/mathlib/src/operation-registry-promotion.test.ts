/**
 * Tests for the promotion machinery in OperationRegistry (Stage 1).
 *
 * Verifies the SignatureMatch algorithm:
 *   - Exact match wins with cost 0 (no coercions)
 *   - Real → complex promotion when only a complex overload exists
 *   - Imaginary → complex promotion (priority delta is smaller than real → complex)
 *   - Lower-cost match preferred when multiple are compatible
 *   - No-match returns null
 */

import test from 'tape';
import { OperationRegistry } from './operation-registry.js';
import type { MultiTargetOperation, OperationSignature } from './operation.js';

/** Build a stub signature for tests — no real implementation needed */
function makeSig(argTypes: string[], returnType: string): OperationSignature {
  return {
    argTypes,
    returnType,
    targets: {
      'js-runtime': { evaluate: () => 0 },
    },
  };
}

function makeOp(name: string, signatures: OperationSignature[]): MultiTargetOperation {
  return { name, signatures };
}

test('OperationRegistry - exact match wins with cost 0 and no coercions', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(
    makeOp('sin', [
      makeSig(['real'], 'real'),
      makeSig(['imaginary'], 'imaginary'),
      makeSig(['complex'], 'complex'),
    ])
  );

  const match = reg.findSignatureMatch('sin', ['real']);
  t.ok(match, 'real arg finds a match');
  t.equal(match?.signature.argTypes[0], 'real', 'picks the real overload');
  t.equal(match?.cost, 0, 'cost is 0 for an exact match');
  t.deepEqual(match?.coercions, [null], 'no coercion for exact match');
  t.end();
});

test('OperationRegistry - real arg promoted to complex when no real overload', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('csin', [makeSig(['complex'], 'complex')]));

  const match = reg.findSignatureMatch('csin', ['real']);
  t.ok(match, 'real arg promotes to complex');
  t.equal(match?.signature.argTypes[0], 'complex', 'picks the complex overload');
  t.deepEqual(match?.coercions, ['complex'], 'arg should be coerced TO complex');
  t.equal(match?.cost, 2, 'cost = priority delta (real:0 → complex:2 = 2)');
  t.end();
});

test('OperationRegistry - imaginary → complex has lower cost than real → complex', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('csin', [makeSig(['complex'], 'complex')]));

  const realMatch = reg.findSignatureMatch('csin', ['real']);
  const imagMatch = reg.findSignatureMatch('csin', ['imaginary']);

  t.equal(realMatch?.cost, 2, 'real → complex costs 2');
  t.equal(imagMatch?.cost, 1, 'imaginary → complex costs 1 (closer in priority)');
  t.ok((imagMatch?.cost ?? Infinity) < (realMatch?.cost ?? Infinity), 'imaginary path is cheaper');
  t.end();
});

test('OperationRegistry - complex → real is rejected (no narrowing)', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('rsin', [makeSig(['real'], 'real')]));

  const match = reg.findSignatureMatch('rsin', ['complex']);
  t.equal(match, null, 'complex cannot narrow to real — no match');
  t.end();
});

test('OperationRegistry - prefers exact match over compatible promotion', t => {
  const reg = new OperationRegistry();
  // Both overloads available
  reg.registerOperation(
    makeOp('sin', [makeSig(['real'], 'real'), makeSig(['complex'], 'complex')])
  );

  const match = reg.findSignatureMatch('sin', ['real']);
  t.ok(match, 'finds a match');
  t.equal(match?.signature.argTypes[0], 'real', 'real overload wins (cost 0)');
  t.equal(match?.cost, 0, 'no promotion charged');
  t.end();
});

test('OperationRegistry - multi-arg: each coercion tracked independently', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('cmul', [makeSig(['complex', 'complex'], 'complex')]));

  // First arg already complex, second is real → only second needs coercion
  const match = reg.findSignatureMatch('cmul', ['complex', 'real']);
  t.ok(match, 'mixed-type call finds a match');
  t.deepEqual(
    match?.coercions,
    [null, 'complex'],
    'first arg has no coercion, second is coerced to complex'
  );
  t.equal(match?.cost, 2, 'cumulative cost is sum of per-arg deltas (0 + 2 = 2)');
  t.end();
});

test('OperationRegistry - no signatures returns null', t => {
  const reg = new OperationRegistry();
  const match = reg.findSignatureMatch('nonexistent', ['real']);
  t.equal(match, null, 'unknown op returns null');
  t.end();
});

test('OperationRegistry - arity mismatch returns null', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('sin', [makeSig(['real'], 'real')]));

  const match = reg.findSignatureMatch('sin', ['real', 'real']);
  t.equal(match, null, '2-arg call to 1-arg op returns null');
  t.end();
});

test('OperationRegistry - findSignature returns the signature only (back-compat)', t => {
  const reg = new OperationRegistry();
  reg.registerOperation(makeOp('csin', [makeSig(['complex'], 'complex')]));

  const sig = reg.findSignature('csin', ['real']);
  t.ok(sig, 'real arg finds the complex overload via promotion');
  t.equal(sig?.argTypes[0], 'complex', 'returns the complex signature');
  t.end();
});
