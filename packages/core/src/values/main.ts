/**
 * @versiera/core/values
 *
 * The literal value classes (D21: real, complex, boolean; plus the string
 * literal the grammar accepts)
 */

export type { Value } from './base.js';
export {
  RealValue,
  ComplexValue,
  StringValue,
  BooleanValue,
  isRealValue,
  isComplexValue,
  isStringValue,
  isBooleanValue,
  real,
  complex,
  string,
  boolean,
} from './base.js';

export { closestNames, editDistance, nameDistance } from './closest-name.js';
