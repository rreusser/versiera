import test from 'tape';
import {
  promoteTypes,
  inferBinaryOpType,
  inferFunctionType,
  isCompatible,
  coercionCost,
} from './numeric-types.js';

test('promoteTypes - single type', t => {
  t.equal(promoteTypes(['real']), 'real', 'single real type');
  t.equal(promoteTypes(['imaginary']), 'imaginary', 'single imaginary type');
  t.equal(promoteTypes(['complex']), 'complex', 'single complex type');
  t.equal(promoteTypes(['unknown']), 'unknown', 'single unknown type');
  t.end();
});

test('promoteTypes - same types', t => {
  t.equal(promoteTypes(['real', 'real']), 'real', 'real + real = real');
  t.equal(
    promoteTypes(['imaginary', 'imaginary']),
    'imaginary',
    'imaginary + imaginary = imaginary'
  );
  t.equal(promoteTypes(['complex', 'complex']), 'complex', 'complex + complex = complex');
  t.end();
});

test('promoteTypes - real + imaginary = complex', t => {
  t.equal(promoteTypes(['real', 'imaginary']), 'complex', 'real + imaginary = complex');
  t.equal(promoteTypes(['imaginary', 'real']), 'complex', 'imaginary + real = complex');
  t.end();
});

test('promoteTypes - unknown dominates', t => {
  t.equal(promoteTypes(['real', 'unknown']), 'unknown', 'real + unknown = unknown');
  t.equal(promoteTypes(['imaginary', 'unknown']), 'unknown', 'imaginary + unknown = unknown');
  t.equal(promoteTypes(['complex', 'unknown']), 'unknown', 'complex + unknown = unknown');
  t.end();
});

test('promoteTypes - complex is more general than real', t => {
  t.equal(promoteTypes(['real', 'complex']), 'complex', 'real + complex = complex');
  t.equal(promoteTypes(['complex', 'real']), 'complex', 'complex + real = complex');
  t.end();
});

test('promoteTypes - empty array', t => {
  t.equal(promoteTypes([]), 'unknown', 'empty array returns unknown');
  t.end();
});

test('inferBinaryOpType - addition', t => {
  t.equal(inferBinaryOpType('add', 'real', 'real'), 'real', 'real + real = real');
  t.equal(inferBinaryOpType('add', 'real', 'imaginary'), 'complex', 'real + imaginary = complex');
  t.equal(inferBinaryOpType('add', 'imaginary', 'real'), 'complex', 'imaginary + real = complex');
  t.equal(
    inferBinaryOpType('add', 'imaginary', 'imaginary'),
    'imaginary',
    'imaginary + imaginary = imaginary'
  );
  t.equal(inferBinaryOpType('add', 'complex', 'real'), 'complex', 'complex + real = complex');
  t.end();
});

test('inferBinaryOpType - subtraction', t => {
  t.equal(inferBinaryOpType('subtract', 'real', 'real'), 'real', 'real - real = real');
  t.equal(
    inferBinaryOpType('subtract', 'real', 'imaginary'),
    'complex',
    'real - imaginary = complex'
  );
  t.equal(
    inferBinaryOpType('subtract', 'imaginary', 'imaginary'),
    'imaginary',
    'imaginary - imaginary = imaginary'
  );
  t.end();
});

test('inferBinaryOpType - multiplication', t => {
  t.equal(inferBinaryOpType('multiply', 'real', 'real'), 'real', 'real * real = real');
  t.equal(
    inferBinaryOpType('multiply', 'real', 'imaginary'),
    'imaginary',
    'real * imaginary = imaginary'
  );
  t.equal(
    inferBinaryOpType('multiply', 'imaginary', 'real'),
    'imaginary',
    'imaginary * real = imaginary'
  );
  t.equal(
    inferBinaryOpType('multiply', 'imaginary', 'imaginary'),
    'real',
    'imaginary * imaginary = real (i*i=-1)'
  );
  t.equal(inferBinaryOpType('multiply', 'complex', 'real'), 'complex', 'complex * real = complex');
  t.end();
});

test('inferBinaryOpType - division', t => {
  t.equal(inferBinaryOpType('divide', 'real', 'real'), 'real', 'real / real = real');
  t.equal(
    inferBinaryOpType('divide', 'real', 'imaginary'),
    'imaginary',
    'real / imaginary = imaginary'
  );
  t.equal(
    inferBinaryOpType('divide', 'imaginary', 'imaginary'),
    'real',
    'imaginary / imaginary = real'
  );
  t.equal(inferBinaryOpType('divide', 'complex', 'real'), 'complex', 'complex / real = complex');
  t.end();
});

test('inferBinaryOpType - power', t => {
  t.equal(
    inferBinaryOpType('pow', 'real', 'real'),
    'complex',
    'real^real = complex (conservative)'
  );
  t.equal(inferBinaryOpType('pow', 'complex', 'real'), 'complex', 'complex^real = complex');
  t.equal(inferBinaryOpType('pow', 'real', 'complex'), 'complex', 'real^complex = complex');
  t.end();
});

test('inferBinaryOpType - modulo', t => {
  t.equal(inferBinaryOpType('mod', 'real', 'real'), 'real', 'real % real = real');
  t.equal(
    inferBinaryOpType('mod', 'imaginary', 'real'),
    'imaginary',
    'imaginary % real = imaginary'
  );
  t.end();
});

test('inferBinaryOpType - unknown operands', t => {
  t.equal(inferBinaryOpType('add', 'unknown', 'real'), 'unknown', 'unknown + real = unknown');
  t.equal(inferBinaryOpType('add', 'real', 'unknown'), 'unknown', 'real + unknown = unknown');
  t.equal(
    inferBinaryOpType('multiply', 'unknown', 'unknown'),
    'unknown',
    'unknown * unknown = unknown'
  );
  t.end();
});

test('inferFunctionType - conservative fallback', t => {
  t.equal(inferFunctionType('anyFunc', ['real']), 'real', 'anyFunc(real) = real (conservative)');
  t.equal(inferFunctionType('anyFunc', ['real', 'real']), 'real', 'anyFunc(real, real) = real');
  t.equal(inferFunctionType('anyFunc', ['complex']), 'complex', 'anyFunc(complex) = complex');
  t.equal(
    inferFunctionType('anyFunc', ['imaginary']),
    'complex',
    'anyFunc(imaginary) = complex (conservative)'
  );
  t.equal(
    inferFunctionType('anyFunc', ['real', 'complex']),
    'complex',
    'anyFunc(real, complex) = complex'
  );
  t.equal(inferFunctionType('anyFunc', ['unknown']), 'unknown', 'anyFunc(unknown) = unknown');
  t.end();
});

test('isCompatible - same types', t => {
  t.equal(isCompatible('real', 'real'), true, 'real is compatible with real');
  t.equal(isCompatible('imaginary', 'imaginary'), true, 'imaginary is compatible with imaginary');
  t.equal(isCompatible('complex', 'complex'), true, 'complex is compatible with complex');
  t.equal(isCompatible('unknown', 'unknown'), true, 'unknown is compatible with unknown');
  t.end();
});

test('isCompatible - real with complex', t => {
  t.equal(isCompatible('real', 'complex'), true, 'real is compatible with complex');
  t.equal(isCompatible('complex', 'real'), false, 'complex is not compatible with real');
  t.end();
});

test('isCompatible - imaginary with complex', t => {
  t.equal(isCompatible('imaginary', 'complex'), true, 'imaginary is compatible with complex');
  t.equal(isCompatible('complex', 'imaginary'), false, 'complex is not compatible with imaginary');
  t.end();
});

test('isCompatible - real and imaginary', t => {
  t.equal(isCompatible('real', 'imaginary'), false, 'real is not compatible with imaginary');
  t.equal(isCompatible('imaginary', 'real'), false, 'imaginary is not compatible with real');
  t.end();
});

test('isCompatible - unknown', t => {
  t.equal(isCompatible('unknown', 'real'), false, 'unknown is not compatible with real');
  t.equal(isCompatible('real', 'unknown'), false, 'real is not compatible with unknown');
  t.equal(isCompatible('unknown', 'complex'), false, 'unknown is not compatible with complex');
  t.end();
});

test('coercionCost - the fixed promotion table (ticket 0364)', t => {
  t.equal(coercionCost('real', 'complex'), 2, 'real → complex costs 2');
  t.equal(coercionCost('imaginary', 'complex'), 1, 'imaginary → complex costs 1');
  t.equal(coercionCost('real', 'real'), 0, 'no promotion costs nothing');
  t.end();
});
