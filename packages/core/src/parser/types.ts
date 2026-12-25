/* Shared type definitions used by both syntactic and normalized ASTs */

export type { Token, TokenRange } from './token.js';

/* Binary Operators */
export type ExponentiationOperator = '**';
export type MultiplicativeOperator = '*' | '/' | '%';
export type AdditiveOperator = '+' | '-';
export type RangeOperator = '..';
export type RelationalOperator = '<' | '>' | '<=' | '>=';
export type LogicalOperator = '&&' | '||';
export type EqualityOperator = '=' | '==' | '!=' | '===' | '!==';

export type BinaryOperator =
  | ExponentiationOperator
  | MultiplicativeOperator
  | AdditiveOperator
  | RangeOperator
  | RelationalOperator
  | EqualityOperator
  | LogicalOperator;

export type UnaryOperator = '-' | '+' | '!';
export type SeriesOperator = '+' | '*' | '**';

export type AST_NODE_TYPES =
  | 'Identifier'
  | 'Value' // Unified value node for all literal types
  | 'Sum'
  | 'Product'
  | 'Power'
  | 'LogicalNot'
  | 'LogicalAnd'
  | 'LogicalOr'
  | 'Comparison'
  | 'Range'
  | 'ArrayExpression'
  | 'CallExpression'
  | 'ExpressionStatement'
  | 'AssignmentExpression'
  | 'FunctionDefinition'
  | 'Tuple'
  | 'Index'
  | 'Destructure'
  | 'SetBuilder'
  | 'Binding'
  | 'FiniteSet'
  | 'Reduce'
  | 'Template';
