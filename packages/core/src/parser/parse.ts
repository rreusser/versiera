import { TokenizerError } from './error.js';
import {
  definitionInside,
  endsEarly,
  iTaken,
  inNeedsName,
  inOutsideSum,
  internal,
  leftover,
  missingIn,
  missingValue,
  misplacedNot,
  mixedComparison,
  oneIndex,
  returnKeyword,
  rangeAmongMembers,
  setOneElement,
  sumForm,
  systemName,
  unclosed,
  tooDeep,
} from './messages.js';
import type { Token, UnaryOperator, BinaryOperator } from './types.js';
import type { AST } from './ast.js';
import {
  isSumNode,
  isRangeNode,
  isProductNode,
  isLogicalAndNode,
  isLogicalOrNode,
  IdentifierNode as Identifier,
  IndexNode,
  createRealNode,
  createComplexNode,
  createStringNode,
  createBooleanNode,
  SumNode as Sum,
  ProductNode as Product,
  PowerNode as Power,
  LogicalNotNode as LogicalNot,
  LogicalAndNode as LogicalAnd,
  LogicalOrNode as LogicalOr,
  ComparisonNode as Comparison,
  RangeNode as Range,
  CallExpressionNode as CallExpression,
  ExpressionStatementNode as ExpressionStatement,
  AssignmentExpressionNode as AssignmentExpression,
  ArrayExpressionNode as ArrayExpression,
  FunctionDefinitionNode as FunctionDefinition,
  DestructureNode as Destructure,
  TupleNode as Tuple,
  BindingNode as Binding,
  SetBuilderNode as SetBuilder,
  FiniteSetNode as FiniteSet,
  TemplateNode,
  ReduceNode as Reduce,
  type ReduceOperator,
  isBindingNode,
  isTupleNode,
  isAssignmentExpressionNode,
  isFunctionDefinitionNode,
  isExpressionStatementNode,
  isComparisonNode,
  isValueNode,
  isIdentifierNode,
  isDestructureNode,
  patternNames,
  setRange,
} from './ast.js';
import type { ParserError, SourceRange } from './error.js';
import { isComplexValue } from '../values/main.js';
import { NESTING_MAX } from './codes.js';
import { mapChildren } from './map-children.js';
import { tokenize } from './tokenize.js';
import { splitStringLiteral, type Placeholder } from './string-literal.js';
import { readPatternParameters } from './parameter-patterns.js';
import { serialize } from './serialize.js';

function getOperatorPrecedence(operator: UnaryOperator | BinaryOperator): number {
  // Define operator precedence levels based on ECMAScript specifications.
  // See: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_precedence#table
  switch (operator) {
    case '!': // Prefix operators
      return 14;

    case '**': // Exponentiation (right-associative)
      return 13;

    case '%': // Multiplicative operators
    case '*':
    case '/':
      return 12;

    case '+': // Additive operators
    case '-':
      return 11;

    case '..': // Range operator (between additive and relational/equality so
      return 10; //  `1+2..3+4` is `(1+2)..(3+4)` and `n = 1..10` is `n = (1..10)`)

    case '>': // Relational operators
    case '<':
    case '>=':
    case '<=':
      return 9;

    case '=': // Mathematical equality and comparison operators
    case '==':
    case '!=':
      return 8;

    case '&&': // Logical AND
      return 4;

    case '||': // Logical OR
      return 3;

    default:
      return 0;
  }
}

/** The precedence an exponent is read at: one below `**`, so `a ** b ** c` nests to the right. */
const EXPONENT = getOperatorPrecedence('**') - 1;

/** Levels of `ast`, counted without recursion and only until they pass `max`. */
function astDepth(ast: AST, max: number): number {
  let depth = 0;
  for (let level: AST[] = [ast]; level.length > 0 && depth <= max; depth++) {
    const next = new Set<AST>();
    for (const node of level) mapChildren(node, c => (next.add(c), c));
    level = [...next];
  }
  return depth;
}

/** An expression as a message writes it, with the `^` of the reference. */
const written = (ast: AST): string => serialize(ast).replaceAll(' ** ', '^');

/** What the parser may be told of the program a text belongs to. */
export interface ParseOptions {
  /** Whether a name is a function of a loaded library, so `sin x` can say what to write. */
  isFunction?: (name: string) => boolean;
  /** How many levels deep an expression may nest; `NESTING_MAX` when absent. */
  maxNesting?: number;
}

class ParserState {
  tokens: Token[];
  currentIndex: number = 0;
  previousToken?: Token;
  /** Offset just past the last token: where "end of input" errors point. */
  endOffset: number;
  /**
   * Absolute-value bars open in the current bracket (ticket 0546). A `|` in
   * operator position closes the innermost one; `(`, `[`, `{` and a call's
   * argument list start a fresh count, so a bar never closes across them.
   */
  barDepth: number = 0;
  /** Expressions being read, each inside the one before (ticket 2604). */
  nesting: number = 0;

  constructor(
    tokens: Token[],
    private readonly options: ParseOptions = {}
  ) {
    // A copy: `splitBars` rewrites `||` into two `|` tokens in place.
    this.tokens = tokens.slice();
    this.endOffset = tokens.length > 0 ? tokens[tokens.length - 1].range[1] : 0;
  }

  /** Start offset of the next token, or the end of input. */
  startOffset(): number {
    return this.peek()?.range[0] ?? this.endOffset;
  }

  /** Range from `start` to the end of the last consumed token. */
  span(start: number): SourceRange {
    return [start, this.previousToken ? this.previousToken.range[1] : start];
  }

  /** Zero-width range at the end of input. */
  endRange(): SourceRange {
    return [this.endOffset, this.endOffset];
  }

  peek(ahead = 0): Token | undefined {
    return this.tokens[this.currentIndex + ahead];
  }

  consume(): Token {
    const token = this.tokens[this.currentIndex];
    if (!token) {
      throw this.ends();
    }
    this.previousToken = token;
    this.currentIndex++;
    return token;
  }

  /** The text stops where a value is needed. */
  ends(): ParserError {
    return endsEarly(this.previousToken, this.endRange());
  }

  /**
   * What is wrong where a value is complete and the next token neither
   * continues it nor closes `open`, or the text stops with `open` open.
   */
  stray(open?: Token): ParserError {
    const token = this.peek();
    if (!token) return open ? unclosed(open) : this.ends();
    return leftover({
      previous: this.previousToken,
      token,
      tokens: this.tokens,
      ...(open ? { open } : {}),
      isFunction: this.options.isFunction ?? (() => false),
    });
  }

  isAtEnd(): boolean {
    return this.currentIndex >= this.tokens.length;
  }

  /** Go one level deeper, or stop at the limit, before the call stack does. */
  enter(): void {
    const max = this.options.maxNesting ?? NESTING_MAX;
    if (++this.nesting <= max) return;
    const at = this.startOffset();
    throw tooDeep(max, [at, this.peek()?.range[1] ?? at]);
  }

  /** Rewrite a `||` at the cursor as two `|` bars (ticket 0546). */
  splitBars(): void {
    const token = this.tokens[this.currentIndex];
    if (!token || token.type !== 'Punctuator' || token.value !== '||') return;
    const [a, b] = token.range;
    this.tokens.splice(
      this.currentIndex,
      1,
      { type: 'Punctuator', value: '|', range: [a, a + 1] },
      { type: 'Punctuator', value: '|', range: [a + 1, b] }
    );
  }

  /** Run `body` inside a bracket: no bar opened outside it can close inside. */
  bracketed<T>(body: () => T): T {
    const saved = this.barDepth;
    this.barDepth = 0;
    try {
      return body();
    } finally {
      this.barDepth = saved;
    }
  }
}

/**
 * Parse tokens into an AST
 *
 * @param tokens - Array of tokens from tokenization
 * @param options - What is known of the program, for its messages
 * @returns Parsed AST
 */
function parse(tokens: Token[], options?: ParseOptions): AST {
  const state = new ParserState(tokens, options);
  const ast = parseStatement(state);
  // What nests without brackets, such as `p[0][0]…` or `a % b % c …`. No
  // tree is deeper than its text is long, so few texts are measured.
  const max = options?.maxNesting ?? NESTING_MAX;
  if (tokens.length > max && astDepth(ast, max) > max) {
    throw tooDeep(max, [tokens[0].range[0], state.endOffset]);
  }
  // Every token must be consumed. Returning early would silently truncate
  // malformed input (e.g. `y := 2 3` → `y := 2`), so leftovers are an error.
  if (!state.isAtEnd()) throw state.stray();
  return ast;
}

/**
 * Create a parser function that parses strings into ASTs
 *
 * @returns Parser function that accepts a string and returns an AST
 *
 * @example
 * ```typescript
 * import { createParser } from '@versiera/core';
 *
 * const parse = createParser();
 *
 * const ast = parse('2 + 3 * x');
 * ```
 */
function createParser(): (input: string) => AST {
  return (input: string): AST => {
    const tokens = tokenize(input);
    return parse(tokens);
  };
}

/** Copy of a token's range, so nodes never alias the token array. */
function tokenRange(token: Token): SourceRange {
  return [token.range[0], token.range[1]];
}

/**
 * One `${…}` placeholder's expression (ticket 0469), parsed on its own
 * with its ranges in the whole input: a tokenizer or parser error inside
 * it points into the placeholder.
 */
function parsePlaceholder(p: Placeholder): AST {
  let tokens: Token[];
  try {
    tokens = tokenize(p.source).map(t => ({
      ...t,
      range: [t.range[0] + p.offset, t.range[1] + p.offset] as SourceRange,
    }));
  } catch (e) {
    if (!(e instanceof TokenizerError)) throw e;
    throw e.moved(p.offset);
  }
  const ast = parse(tokens);
  const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
  if (isAssignmentExpressionNode(inner) || isFunctionDefinitionNode(inner)) {
    throw definitionInside('a placeholder', inner.range ?? [p.offset, p.offset + p.source.length]);
  }
  return inner;
}

/**
 * The value a literal token stands for (D21: real, complex, boolean; plus
 * the string literal the grammar accepts). The tokenizer has already
 * classified the token, so this is a fixed function of its type and text.
 */
function parseLiteral(token: Token): AST {
  switch (token.type) {
    case 'Numeric': {
      const n = parseFloat(token.value);
      if (Number.isNaN(n)) break;
      return createRealNode(n);
    }
    case 'Imaginary': {
      if (token.value === 'i') return createComplexNode(0, 1);
      const n = parseFloat(token.value.slice(0, -1));
      if (Number.isNaN(n)) break;
      return createComplexNode(0, n);
    }
    case 'Boolean':
      return createBooleanNode(token.value === 'true');
    case 'String': {
      // D34 §4 (ticket 0469): `${expr}` placeholders make a template.
      const { parts, placeholders } = splitStringLiteral(token.value, token.range[0]);
      if (placeholders.length === 0) return createStringNode(parts[0]);
      return new TemplateNode(parts, placeholders.map(parsePlaceholder));
    }
  }
  throw internal(`the literal ${token.value}`, tokenRange(token));
}

/**
 * A name being defined or bound (D63 S1): an `@` name is the system's, so
 * a definition, a parameter or a binding cannot take one.
 */
function refuseSystemName<T extends AST>(node: T): T {
  if (isIdentifierNode(node) && node.name.startsWith('@')) {
    throw systemName(node.name, node.range ? [node.range[0], node.range[1]] : [0, 0]);
  }
  if (isTupleNode(node)) node.elements.forEach(refuseSystemName);
  return node;
}

/**
 * A function's parameter: a name, or `(pattern, pattern, …)` (D52 §3,
 * ticket 2477), a `TupleNode` of patterns. A parenthesized single
 * pattern is that pattern, and `(a,)` a pattern of one. `null` when the tokens are not a pattern,
 * so the caller backtracks.
 */
function parseParameterPattern(state: ParserState): AST | null {
  const token = state.peek();
  if (token?.type === 'Identifier') {
    state.consume();
    return setRange(new Identifier(token.value), tokenRange(token));
  }
  if (token?.type !== 'Punctuator' || token.value !== '(') return null;
  const start = state.startOffset();
  state.consume();
  const elements: AST[] = [];
  let comma = false;
  while (!(comma && state.peek()?.value === ')')) {
    const element = parseParameterPattern(state);
    if (!element) return null;
    elements.push(element);
    comma = state.peek()?.value === ',';
    if (comma) state.consume();
    else if (state.peek()?.value === ')') break;
    else return null;
  }
  state.consume(); // ')'
  // `(a)` is `a`; `(a,)` reads a 1-tuple, as `(u,) := p` does.
  return elements.length === 1 && !comma
    ? elements[0]
    : setRange(new Tuple(elements), state.span(start));
}

function parseStatement(state: ParserState): AST {
  const start = state.startOffset();

  // `return` went with blocks (D52 §5, ticket 1337); the word stays
  // reserved so an old program gets this message, not a puzzling one.
  const head = state.peek();
  if (head?.type === 'Keyword' && head.value === 'return') {
    throw returnKeyword(tokenRange(head), state.peek(1)?.range[0] ?? head.range[1]);
  }

  // Try to parse function definition: f(x, y) := expr
  // We need to look ahead to distinguish between:
  // - f(x, y) := expr  (function definition)
  // - f(x, y) = expr   (function call equality, not assignment)
  // - x := expr        (variable assignment)
  const checkpoint = state.currentIndex;

  // `(u, v) := p` defines one name per component (D52 §3, ticket 1341).
  if (state.peek()?.type === 'Punctuator' && state.peek()?.value === '(') {
    const pattern = parseNamePattern(state);
    if (pattern && state.peek()?.value === ':=') {
      state.consume(); // ':='
      patternNames(pattern).forEach(n => refuseSystemName(n.name));
      const right = parseArray(state);
      const destructure = setRange(new Destructure(pattern, right), state.span(start));
      return setRange(new ExpressionStatement(destructure), state.span(start));
    }
    state.currentIndex = checkpoint;
  }

  // Try parsing as identifier
  if (state.peek()?.type === 'Identifier') {
    const nameToken = state.consume();
    const name = setRange(new Identifier(nameToken.value), tokenRange(nameToken));

    // Check for function definition: name(params) := body
    if (state.peek()?.type === 'Punctuator' && state.peek()?.value === '(') {
      state.consume(); // Consume '('
      // A parameter is a name or a pattern, `F((c, n)) := …` (D52 §3, ticket 2477).
      const params: AST[] = [];

      while (!state.isAtEnd() && state.peek()?.value !== ')') {
        const param = parseParameterPattern(state);
        if (!param) {
          // Not a valid function definition, backtrack
          state.currentIndex = checkpoint;
          const left = parseArray(state);
          return setRange(new ExpressionStatement(left), state.span(start));
        }
        params.push(param);

        if (state.peek()?.value === ',') {
          state.consume(); // Consume ','
        } else if (state.peek()?.value !== ')') {
          break; // no comma (ticket 2636): read as a call, which says so
        }
      }

      if (!state.peek() || state.peek()?.value !== ')') {
        // Not a valid function definition, backtrack
        state.currentIndex = checkpoint;
        const left = parseArray(state);
        return setRange(new ExpressionStatement(left), state.span(start));
      }
      state.consume(); // Consume ')'

      // Check for :=
      if (state.peek()?.type === 'Punctuator' && state.peek()?.value === ':=') {
        state.consume(); // Consume ':='
        refuseSystemName(name);
        params.forEach(refuseSystemName);
        const body = parseArray(state);
        const read = readPatternParameters(params, body);
        const def = read
          ? new FunctionDefinition(name, read.params, read.body, { params, body })
          : new FunctionDefinition(name, params as Identifier[], body);
        return setRange(def, state.span(start));
      }

      // Not a function definition, backtrack
      state.currentIndex = checkpoint;
    } else if (state.peek()?.type === 'Punctuator' && state.peek()?.value === ':=') {
      // Variable assignment: x := expr
      state.consume(); // Consume ':='
      refuseSystemName(name);
      const right = parseArray(state);
      const assignment = setRange(new AssignmentExpression(name, right, ':='), state.span(start));
      return setRange(new ExpressionStatement(assignment), state.span(start));
    } else {
      // Not an assignment or function def, backtrack
      state.currentIndex = checkpoint;
    }
  }

  // Fall back to regular expression
  const left = parseArray(state);
  return setRange(new ExpressionStatement(left), state.span(start));
}

/** A statement's right side: any expression (a list `[…]` is an atom, ticket 1342). */
function parseArray(state: ParserState): AST {
  return parseExpression(state);
}

/**
 * `[ ]`, `[ e, … ]` or `[ e : clause, … ]` (D53 §1, §3, ticket 1342): a
 * list literal (an `ArrayExpression`) or a list comprehension (a
 * `SetBuilder` marked `ordered`). A trailing comma means nothing.
 */
function parseBracket(state: ParserState): AST {
  const open = state.consume(); // Consume '['
  const start = open.range[0];
  if (isPunctuator(state.peek(), ']')) {
    state.consume();
    return setRange(new ArrayExpression([]), state.span(start));
  }
  const first = parseExpression(state);
  if (isPunctuator(state.peek(), ':')) {
    return parseSetBuilderRest(state, open, first, ']');
  }
  const elements: AST[] = [first];
  while (isPunctuator(state.peek(), ',')) {
    state.consume(); // Consume ','
    if (isPunctuator(state.peek(), ']')) break;
    elements.push(parseExpression(state));
  }
  closeElements(state, open, elements);
  return setRange(new ArrayExpression(elements), state.span(start));
}

type ComparisonOperator = '=' | '>' | '<' | '>=' | '<=' | '==' | '!=';

interface Chain {
  operators: ComparisonOperator[];
  operands: AST[];
  /**
   * From the second operator on: a comparison for each operator so far, and
   * the source they span. Their node is built once, where the chain ends
   * (`chainNode`), so a long chain takes time linear in its operands
   * (ticket 2745): built again at each operator, 3200 took three seconds.
   */
  terms?: AST[];
  range?: SourceRange;
}

/**
 * Which comparisons chain with which (D53 §3): `<` with `<=`, `>` with
 * `>=`, `==` with `==`. `=` (an equation) and `!=` never chain.
 */
function chainFamily(op: ComparisonOperator): 'up' | 'down' | 'equal' | undefined {
  if (op === '<' || op === '<=') return 'up';
  if (op === '>' || op === '>=') return 'down';
  if (op === '==') return 'equal';
  return undefined;
}

/** The comparison at the chain's operator `k`: `o(k) op o(k+1)`. */
function chainTerm(chain: Chain, k: number): AST {
  const l = chain.operands[k];
  const r = chain.operands[k + 1];
  const cmp = new Comparison(chain.operators[k], l, r);
  return l.range && r.range ? setRange(cmp, [l.range[0], r.range[1]]) : cmp;
}

/** `o0 op1 o1 op2 o2 …` as `o0 op1 o1 && o1 op2 o2 && …`, sharing each middle node. */
function chainNode(chain: Chain): AST {
  return setRange(new LogicalAnd(chain.terms!, true), chain.range!);
}

/** Operators in a row that make one n-ary node, and the operands read so far. */
interface Run {
  node: 'Sum' | 'Product' | 'LogicalAnd' | 'LogicalOr';
  operands: AST[];
  range: SourceRange;
}

const RUN_OF: Partial<Record<BinaryOperator, Run['node']>> = {
  '+': 'Sum',
  '-': 'Sum',
  '*': 'Product',
  '/': 'Product',
  '&&': 'LogicalAnd',
  '||': 'LogicalOr',
};

function runNode({ node, operands, range }: Run): AST {
  switch (node) {
    case 'Sum':
      return setRange(new Sum(operands), range);
    case 'Product':
      return setRange(new Product(operands), range);
    case 'LogicalAnd':
      return setRange(new LogicalAnd(operands), range);
    case 'LogicalOr':
      return setRange(new LogicalOr(operands), range);
  }
}

/**
 * Parse expressions with operator precedence.
 * This function handles binary operators and builds series nodes (Sum, Product, Power)
 * or comparison/logical nodes directly during parsing.
 */
function parseExpression(state: ParserState, precedenceLimit: number = 0): AST {
  // Every node built at this level covers [start, end of last consumed
  // token], so an n-ary node spans all its operands, parentheses included.
  const start = state.startOffset();
  // One more level inside a bracket or an exponent; an operand of `+` or
  // `*` is at the level of its expression.
  const deeper = precedenceLimit === 0 || precedenceLimit === EXPONENT;
  if (deeper) state.enter();
  let left = parseUnary(state);
  // A chained comparison being built at this level (D53 §3, ticket 1338):
  // its operators and operands so far. Any other operator ends it.
  let chain: Chain | null = null;
  // A run of `+` and `-` (or `*` and `/`, or `&&`, or `||`) at this level:
  // its operands so far. Its node is built once, at its end, so a long sum
  // takes time linear in its terms (ticket 2609).
  let run: Run | null = null;

  while (!state.isAtEnd()) {
    const token = state.peek();

    if (!token || token.type !== 'Punctuator') break;
    // Inside `|…|`, a `||` in operator position is two closing bars
    // (`|x - |y||`), never a logical or (ticket 0546).
    if (state.barDepth > 0 && token.value === '||') break;
    // `^` is a single-character alias for `**` — normalize before any operator
    // logic so the rest of the parser only sees `**`.
    const operatorValue = token.value === '^' ? '**' : token.value;
    const operator = operatorValue as BinaryOperator;

    const precedence = getOperatorPrecedence(operator);
    if (precedence <= precedenceLimit) break;

    const operatorToken = state.consume(); // Consume the operator
    if (operatorToken.value === '!') throw misplacedNot(tokenRange(operatorToken));
    const previous: Chain | null = chain;
    chain = null;
    // A chain of three or more operands that this operator does not go on
    // with ends here: `left` is its node.
    if (
      previous?.terms &&
      chainFamily(operator as ComparisonOperator) !== chainFamily(previous.operators[0])
    ) {
      left = chainNode(previous);
    }
    if (run && RUN_OF[operator] !== run.node) {
      left = runNode(run);
      run = null;
    }

    // Range: build a RangeNode and optionally consume a step `..step`.
    // Sub-expressions for the range bounds are parsed at this precedence so
    // the next `..` (if any) is consumed by *this* level as the step, not as
    // a nested range.
    if (operator === '..') {
      const end = parseExpression(state, precedence);
      let step: AST | undefined;
      if (state.peek()?.type === 'Punctuator' && state.peek()?.value === '..') {
        state.consume();
        step = parseExpression(state, precedence);
      }
      left = setRange(new Range(left, end, step), state.span(start));
      continue;
    }

    // For right-associative operators like '**', use precedence - 1
    const right = parseExpression(state, operator === '**' ? EXPONENT : precedence);
    // Nodes the parser synthesizes for `a - b` (`-1 * b`), `a / b` (`b ** -1`)
    // and `a % b` (`mod(...)`) point at the operator, or run from the
    // operator through the right operand.
    const fromOperator = state.span(operatorToken.range[0]);

    // Build series nodes for associative operators
    if (operator === '+' || operator === '-') {
      // Addition/Subtraction -> Sum with possible Negation
      // Unwrap left if it's already a Sum
      const terms: AST[] = run?.operands ?? (isSumNode(left) ? [...left.terms] : [left]);

      // Handle subtraction by multiplying right by -1
      // If right is already a Product, prepend -1 to flatten the structure
      if (operator === '-') {
        const minusOne = setRange(createRealNode(-1), tokenRange(operatorToken));
        if (isProductNode(right)) {
          terms.push(setRange(new Product([minusOne, ...right.factors]), fromOperator));
        } else {
          terms.push(setRange(new Product([minusOne, right]), fromOperator));
        }
      } else {
        // Unwrap right if it's a Sum
        if (isSumNode(right)) {
          terms.push(...right.terms);
        } else {
          terms.push(right);
        }
      }

      run = { node: 'Sum', operands: terms, range: state.span(start) };
    } else if (operator === '*' || operator === '/') {
      // Multiplication/Division -> Product with possible Reciprocal
      // Unwrap left if it's already a Product
      const factors: AST[] = run?.operands ?? (isProductNode(left) ? [...left.factors] : [left]);

      // Handle division by raising right to power -1
      if (operator === '/') {
        const minusOne = setRange(createRealNode(-1), tokenRange(operatorToken));
        factors.push(setRange(new Power([right, minusOne]), fromOperator));
      } else {
        // Unwrap right if it's a Product
        if (isProductNode(right)) {
          factors.push(...right.factors);
        } else {
          factors.push(right);
        }
      }

      run = { node: 'Product', operands: factors, range: state.span(start) };
    } else if (operator === '**') {
      // Exponentiation -> Power. Right-associativity comes from parsing the
      // right operand at `precedence - 1`, so `a ** b ** c` arrives here as
      // `a ** Power([b, c])`. A left operand that is already a Power can only
      // be parenthesized, `(a ** b) ** c`: it stays nested as the base, since
      // flattening it into `Power([a, b, c])` would mean `a ** (b ** c)`
      // (ticket 0204).
      left = setRange(new Power([left, right]), state.span(start));
    } else if (operator === '&&') {
      // Logical AND -> LogicalAnd
      // A chained comparison stays one term, so it still reads as written.
      const terms: AST[] =
        run?.operands ?? (isLogicalAndNode(left) && !left.chain ? [...left.terms] : [left]);

      if (isLogicalAndNode(right) && !right.chain) {
        terms.push(...right.terms);
      } else {
        terms.push(right);
      }

      run = { node: 'LogicalAnd', operands: terms, range: state.span(start) };
    } else if (operator === '||') {
      // Logical OR -> LogicalOr
      const terms: AST[] = run?.operands ?? (isLogicalOrNode(left) ? [...left.terms] : [left]);

      if (isLogicalOrNode(right)) {
        terms.push(...right.terms);
      } else {
        terms.push(right);
      }

      run = { node: 'LogicalOr', operands: terms, range: state.span(start) };
    } else if (
      operator === '=' ||
      operator === '>' ||
      operator === '<' ||
      operator === '>=' ||
      operator === '<=' ||
      operator === '==' ||
      operator === '!='
    ) {
      // Comparison operators (= is mathematical equality). Two in a row
      // that point the same way chain (D53 §3, ticket 1338): `a < b <= c`
      // is `a < b && b <= c`, the middle operand one shared node.
      const op = operator as ComparisonOperator;
      const family = chainFamily(op);
      if (previous && family !== undefined) {
        const before = chainFamily(previous.operators[0]);
        if (before === family) {
          previous.operators.push(op);
          previous.operands.push(right);
          previous.terms ??= [chainTerm(previous, 0)];
          previous.terms.push(chainTerm(previous, previous.operators.length - 1));
          previous.range = state.span(start);
          chain = previous;
          continue;
        }
        if (before !== undefined && before !== 'equal' && family !== 'equal') {
          const [a, b] = previous.operands.slice(-2).map(written);
          throw mixedComparison(
            a,
            previous.operators.at(-1)!,
            b,
            op,
            written(right),
            tokenRange(operatorToken)
          );
        }
      }
      left = setRange(new Comparison(op, left, right), state.span(start));
      if (family !== undefined) chain = { operators: [op], operands: [left.left, right] };
    } else if (operator === '%') {
      // Modulo - treat as a function call mod(left, right)
      const modFunction = setRange(new Identifier('mod'), tokenRange(operatorToken));
      left = setRange(new CallExpression(modFunction, [left, right]), state.span(start));
    } else {
      throw internal(`the operator ${operator}`, tokenRange(operatorToken));
    }
  }

  if (run) left = runNode(run);
  if (chain?.terms) left = chainNode(chain);
  // An error ends the parse, so only a level that was read is left.
  if (deeper) state.nesting--;
  return left;
}

function parseUnary(state: ParserState): AST {
  const start = state.startOffset();
  let token = state.peek();
  let operatorChain = '';
  // The synthesized `-1` of a negation points at the first `-` sign.
  let firstMinus: Token | undefined;

  // Collect all consecutive unary operators (-, +, !)
  while (
    token &&
    token.type === 'Punctuator' &&
    (token.value === '-' || token.value === '+' || token.value === '!')
  ) {
    operatorChain += token.value;
    if (token.value === '-' && !firstMinus) firstMinus = token;
    state.consume(); // Consume the unary operator
    token = state.peek();
  }

  const operandStart = state.startOffset();
  const operand = parsePrimary(state); // Parse the operand

  // Python-style precedence: a prefix sign binds *looser* than `**`, so
  // `-2**2` parses as `-(2**2)` (= -4), not `(-2)**2` (= 4). When a prefix
  // chain is present and the operand is immediately followed by `**`/`^`,
  // bind the power here — right-associatively, mirroring the precedence-1
  // trick the binary loop uses — so the chain applies to the whole power.
  // The exponent still parses through parseExpression→parseUnary, so a
  // sign on the *exponent* (`2**-3`) is unaffected. Parenthesize as
  // `(-2)**2` to negate the base. Only triggers when a sign chain exists,
  // so the ordinary `a**b` path is byte-for-byte unchanged.
  let base = operand;
  if (operatorChain.length > 0) {
    const next = state.peek();
    if (next && next.type === 'Punctuator' && (next.value === '**' || next.value === '^')) {
      state.consume(); // Consume the '**' / '^'
      const exponent = parseExpression(state, EXPONENT);
      base = setRange(new Power([operand, exponent]), state.span(operandStart));
    }
  }

  // Process the operator chain from right to left
  let result = base;

  // Split and reverse to apply operators from right to left
  const operators = operatorChain.split('');

  // First handle all the +/- operators
  let effectiveSign = '+';
  const logicalNots: string[] = [];

  for (const op of operators) {
    if (op === '-') {
      effectiveSign = effectiveSign === '+' ? '-' : '+';
    } else if (op === '!') {
      logicalNots.push(op);
    }
    // '+' doesn't change anything
  }

  // Apply negation if needed (multiply by -1)
  // If result is already a Product, prepend -1 to flatten the structure
  // Wrapper nodes from the prefix chain all cover the whole unary
  // expression, sign chain included.
  if (effectiveSign === '-') {
    const minusOne = setRange(createRealNode(-1), tokenRange(firstMinus!));
    if (isProductNode(result)) {
      result = setRange(new Product([minusOne, ...result.factors]), state.span(start));
    } else {
      result = setRange(new Product([minusOne, result]), state.span(start));
    }
  }

  // Apply logical not operators (from innermost to outermost, so reverse)
  for (let i = logicalNots.length - 1; i >= 0; i--) {
    result = setRange(new LogicalNot(result), state.span(start));
  }

  return result;
}

/**
 * A primary followed by any number of indexes, `p[0]`, `f(t)[1]`
 * (D52 §3, ticket 1341). An index binds tighter than every operator.
 */
function parsePrimary(state: ParserState): AST {
  const start = state.startOffset();
  let result = parseAtom(state);
  while (isPunctuator(state.peek(), '[')) {
    const open = state.consume(); // Consume the '['
    const index = state.bracketed(() => parseExpression(state));
    const closing = state.peek();
    if (!isPunctuator(closing, ']')) {
      throw isPunctuator(closing, ',')
        ? oneIndex(tokenRange(closing!), state.peek(1)?.range[0] ?? closing!.range[1])
        : state.stray(open);
    }
    state.consume(); // Consume the ']'
    result = setRange(new IndexNode(result, index), state.span(start));
  }
  return result;
}

function parseAtom(state: ParserState): AST {
  const token = state.peek();

  if (!token) throw state.ends();

  // Braces: a set, finite or set-builder (D53 §1, ticket 1337).
  if (token.type === 'Punctuator' && token.value === '{') {
    return state.bracketed(() => parseBrace(state));
  }

  // Brackets: a list, literal or comprehension (D53 §1, §3, ticket 1342).
  if (token.type === 'Punctuator' && token.value === '[') {
    return state.bracketed(() => parseBracket(state));
  }

  // A bar in operand position opens an absolute value (ticket 0546).
  if (isPunctuator(token, '|') || isPunctuator(token, '||')) {
    return parseBars(state);
  }

  // Consume token for other cases
  const before = state.previousToken;
  state.consume();

  if (
    token.type === 'Numeric' ||
    token.type === 'Imaginary' ||
    token.type === 'Boolean' ||
    token.type === 'String'
  ) {
    return setRange(parseLiteral(token), tokenRange(token));
  }

  if (token.type === 'Identifier') {
    if (state.peek()?.type === 'Punctuator' && state.peek()?.value === '(') {
      const open = state.consume(); // Consume the '('
      const args: AST[] = [];
      const clauses: Clause[] = [];
      state.bracketed(() => {
        while (!state.isAtEnd() && state.peek()?.value !== ')') {
          // `k in a..b` (D53 §6): a binding, which only `sum` and `prod`
          // take. After it come a comprehension's clauses (D53 §6, ticket 1344).
          if (clauses.length > 0 || startsBinding(state)) {
            const clause = parseClause(state);
            clauses.push(clause);
            args.push('binding' in clause ? clause.binding : clauseAst(clause));
          } else args.push(parseExpression(state));
          if (state.peek()?.value === ',') {
            state.consume(); // Consume the ','
          } else if (!state.isAtEnd() && state.peek()?.value !== ')') {
            // `sin(2x)`: no comma (ticket 2636); `sin(x]`: closed by another bracket.
            throw state.stray(open);
          }
        }
      });
      // The arguments end at `)` or at the end of the text: after a value
      // the `(` is open, and after `(`, `,` or an operator a value is missing.
      if (state.isAtEnd()) {
        throw state.previousToken === open || state.previousToken?.value === ','
          ? state.ends()
          : unclosed(open);
      }
      state.consume(); // Consume the ')'
      const calleeNode = setRange(new Identifier(token.value), tokenRange(token));
      const span = state.span(token.range[0]);
      if (args.some(a => isBindingNode(a)))
        return setRange(reduceCall(calleeNode, args, span, clauses), span);
      return setRange(new CallExpression(calleeNode, args), span);
    }
    return setRange(new Identifier(token.value), tokenRange(token));
  }

  if (token.type === 'Punctuator' && token.value === '(') {
    return state.bracketed(() => parseGroupRest(state, token));
  }

  throw missingValue(before, token);
}

/** After `(`: a parenthesized expression or a tuple, through `)`. */
function parseGroupRest(state: ParserState, token: Token): AST {
  {
    const expression = parseExpression(state);
    // A comma after the first expression makes a tuple (D52 §3): `(a, b)`,
    // with an optional trailing comma, so `(a,)` is a one-tuple.
    if (isPunctuator(state.peek(), ',')) {
      const elements: AST[] = [expression];
      while (isPunctuator(state.peek(), ',')) {
        state.consume(); // Consume the ','
        if (isPunctuator(state.peek(), ')')) break;
        elements.push(parseExpression(state));
      }
      closeElements(state, token, elements);
      return setRange(new Tuple(elements), state.span(token.range[0]));
    }
    if (!isPunctuator(state.peek(), ')')) throw state.stray(token);
    state.consume();
    // A parenthesized expression keeps its own (inner) range; enclosing
    // nodes start at the `(` because they take their start from the token
    // stream, not from their children.
    return expression;
  }
}

/**
 * `|e|` → `abs(e)` (ticket 0546). The rule: a bar in operand position
 * opens, a bar in operator position closes the innermost bar open in the
 * same bracket. `||` splits into two bars where it opens (`||x||`) or
 * closes (`|x - |y||`); elsewhere it is still the logical or. There is no
 * implicit multiplication, so `2|x|` and `|x||y|` stay errors: write
 * `2 * |x|`, `|x| * |y|`.
 */
function parseBars(state: ParserState): AST {
  state.splitBars();
  const open = state.consume(); // Consume the opening '|'
  const inner = withBarDepth(state, () => parseExpression(state));
  state.splitBars();
  if (!isPunctuator(state.peek(), '|')) throw state.stray(open);
  state.consume();
  const callee = setRange(new Identifier('abs'), tokenRange(open));
  return setRange(new CallExpression(callee, [inner]), state.span(open.range[0]));
}

function withBarDepth<T>(state: ParserState, body: () => T): T {
  state.barDepth++;
  try {
    return body();
  } finally {
    state.barDepth--;
  }
}

/**
 * The bracket that closes `open` after its elements, consumed. A `:`
 * there follows more than one element, which a comprehension has not.
 */
function closeElements(state: ParserState, open: Token, elements: readonly AST[]): void {
  const next = state.peek();
  const closer = open.value === '(' ? ')' : open.value === '[' ? ']' : '}';
  if (isPunctuator(next, ':') && closer !== ')' && elements.length > 1) {
    throw setOneElement(tokenRange(next!), [
      state.tokens[state.tokens.indexOf(open) + 1].range[0],
      state.previousToken!.range[1],
    ]);
  }
  if (!isPunctuator(next, closer)) throw state.stray(open);
  state.consume();
  if (closer !== ')' && elements.length > 1) rangesAlone(open, state.previousToken!, elements);
}

/**
 * A range spreads only as a list's or set's one member (D53 §2 as
 * amended 2026-12-21, ticket 2732); beside other members it is an error
 * whose fix joins them. Runs of other members become lists.
 */
function rangesAlone(open: Token, close: Token, elements: readonly AST[]): void {
  const first = elements.find(isRangeNode);
  if (!first?.range || elements.some(e => !e.range)) return;
  const pieces: { range: SourceRange; range_: boolean }[] = [];
  for (const e of elements) {
    const r = e.range!;
    const last = pieces.at(-1);
    if (isRangeNode(e)) pieces.push({ range: r, range_: true });
    else if (last && !last.range_) last.range = [last.range[0], r[1]];
    else pieces.push({ range: r, range_: false });
  }
  throw rangeAmongMembers(first.range, open.value === '{', open.range, close.range, pieces);
}

function isPunctuator(token: Token | undefined, value: string): boolean {
  return token?.type === 'Punctuator' && token.value === value;
}

/**
 * Parse `{ … }`: a brace is always a set (D53 §1; blocks were removed,
 * D52 §5, ticket 1337). After `{` the parser reads one element, and the
 * next token decides:
 *
 *   `}`  → FiniteSet of that one element; `{}` is the empty set
 *   `,`  → FiniteSet `{ e1, e2, … }` (a trailing comma means nothing)
 *   `:`  → SetBuilder `{ element : t in a..b, … }`
 */
function parseBrace(state: ParserState): AST {
  const open = state.consume(); // Consume '{'
  const start = open.range[0];

  if (isPunctuator(state.peek(), '}')) {
    state.consume();
    return setRange(new FiniteSet([]), state.span(start));
  }

  const first = parseStatement(state);
  const next = state.peek();
  const element = setElement(first);
  return isPunctuator(next, ':')
    ? parseSetBuilderRest(state, open, element)
    : parseFiniteSetRest(state, open, element);
}

/**
 * The first statement of a set, unwrapped to its expression. A definition
 * (`{ a := 1 : … }`, `{ s := 2; s * x }`) there is an error: blocks were
 * removed (D52 §5), and braces make a set.
 */
function setElement(statement: AST): AST {
  if (isExpressionStatementNode(statement)) {
    const expression = statement.expression;
    if (expression.type !== 'AssignmentExpression') return expression;
  }
  throw definitionInside('a set', statement.range ?? [0, 0]);
}

/** `: binding { , binding } }` (or `]` for a list) after a comprehension's element. */
function parseSetBuilderRest(
  state: ParserState,
  open: Token,
  element: AST,
  closer: '}' | ']' = '}'
): AST {
  state.consume(); // Consume ':'
  const clauses: Clause[] = [parseClause(state)];
  while (isPunctuator(state.peek(), ',')) {
    state.consume(); // Consume ','
    clauses.push(parseClause(state));
  }
  if (!isPunctuator(state.peek(), closer)) throw state.stray(open);
  state.consume();
  const ordered = closer === ']';
  const { bindings, rest } = clauseBindings(clauses);
  const node = setRange(
    new SetBuilder(element, bindings, ordered, rest),
    state.span(open.range[0])
  );
  // Clauses joined by `&&` print as written.
  if (bindings.length > clauseBindings(clauses, false).bindings.length) {
    const as = clauseBindings(clauses, false);
    const written = new SetBuilder(element, as.bindings, ordered, as.rest);
    Object.defineProperty(node, 'written', { value: written, enumerable: false });
  }
  return node;
}

/**
 * A set-builder's clause as read: a membership binding (with the names its
 * pattern defines, if it has one), a definition, or an expression.
 */
type Clause =
  | { binding: Binding; pattern?: Destructure }
  | { definition: AST }
  | { expression: AST };

/** One clause: `IDENT in range`, a definition, or any expression (an interval or a condition). */
function parseClause(state: ParserState): Clause {
  if (startsBinding(state)) return parseBinding(state);
  const definition = parseDefinitionClause(state);
  if (definition) return { definition };
  const at = state.startOffset();
  const expression = parseExpression(state);
  const next = state.peek();
  // `2 in 0..1`: a membership clause whose left side is not a name.
  if ((next?.type === 'Keyword' && next.value === 'in') || isPunctuator(next, '\u2208')) {
    throw inNeedsName(state.span(at));
  }
  // `t 0..1`: a name, then something other than `,` or `}`.
  if (
    isIdentifierNode(expression) &&
    next &&
    !isPunctuator(next, ',') &&
    !isPunctuator(next, '}') &&
    !isPunctuator(next, ']') &&
    !isPunctuator(next, ')')
  ) {
    throw missingIn(expression.name, next);
  }
  return { expression: expression.range ? expression : setRange(expression, state.span(at)) };
}

/**
 * `(a, b, …)`, a pattern (D52 §3): names, and patterns of names
 * (ticket 1911), left of `:=` in a cell or a clause and left of `in`;
 * undefined, with nothing consumed, for anything else.
 */
function parseNamePattern(state: ParserState): Tuple | undefined {
  const checkpoint = state.currentIndex;
  const start = state.startOffset();
  const pattern = parseParameterPattern(state);
  if (pattern && isTupleNode(pattern)) return pattern;
  // `(u) := p` names the component of a 1-tuple here, as `(u,)` does.
  if (pattern) return setRange(new Tuple([pattern]), state.span(start));
  state.currentIndex = checkpoint;
  return undefined;
}

/**
 * `name := expr` or `(a, b) := expr` as a comprehension's clause (D53 §3,
 * ticket 1344), or undefined (nothing consumed) when the clause is not one.
 */
function parseDefinitionClause(state: ParserState): AST | undefined {
  const start = state.startOffset();
  const first = state.peek();
  if (first?.type === 'Identifier' && state.peek(1)?.value === ':=') {
    state.consume();
    state.consume(); // ':='
    const name = refuseSystemName(setRange(new Identifier(first.value), tokenRange(first)));
    const right = parseExpression(state);
    return setRange(new AssignmentExpression(name, right, ':='), state.span(start));
  }
  if (!isPunctuator(first, '(')) return undefined;
  const checkpoint = state.currentIndex;
  const pattern = parseNamePattern(state);
  if (pattern && state.peek()?.value === ':=') {
    state.consume(); // ':='
    patternNames(pattern).forEach(n => refuseSystemName(n.name));
    const right = parseExpression(state);
    return setRange(new Destructure(pattern, right), state.span(start));
  }
  state.currentIndex = checkpoint;
  return undefined;
}

/**
 * The clauses' bindings (D53 §3, "Which clauses bind"). A membership
 * clause binds its name. A chained comparison `lo OP name OP hi`, `OP`
 * `<` or `<=`, whose middle is a bare name binds that name over the
 * interval, unless another clause binds or defines it already: then it is
 * a condition on it. Every other clause is a definition or a condition
 * (ticket 1344), kept in `rest` in the order written.
 *
 * With `split`, a clause `a && b` with such an interval among its terms is
 * its terms, each a clause of its own (D68 L5). An interval in two parts,
 * `0 <= t, t <= 1`, binds only a name nothing else defines, which
 * `resolve` knows (`analysis/interval-halves.ts`).
 */
function clauseBindings(
  clauses: readonly Clause[],
  split = true
): { bindings: Binding[]; rest: AST[] } {
  const bound = new Set<string>();
  for (const c of clauses) {
    if ('binding' in c) bound.add(c.binding.variable.name);
    const names = 'binding' in c ? c.pattern : 'definition' in c ? c.definition : undefined;
    if (names && isDestructureNode(names)) {
      for (const n of patternNames(names.pattern)) bound.add(n.name.name);
    } else if (names && isAssignmentExpressionNode(names)) bound.add(names.left.name);
  }
  const bindings: Binding[] = [];
  const rest: AST[] = [];
  const intervalOf = (e: AST) => {
    const interval = intervalClause(e);
    return interval && !bound.has(interval.variable.name) ? interval : undefined;
  };
  const single = clauses.flatMap((c): Clause[] => {
    const e = 'expression' in c ? c.expression : undefined;
    return split && e && isLogicalAndNode(e) && !e.chain && e.terms.some(intervalOf)
      ? e.terms.map(expression => ({ expression }))
      : [c];
  });
  for (const c of single) {
    if ('binding' in c) {
      bindings.push(c.binding);
      if (c.pattern) rest.push(c.pattern);
      continue;
    }
    if ('definition' in c) {
      rest.push(c.definition);
      continue;
    }
    const interval = intervalOf(c.expression);
    if (interval) {
      bound.add(interval.variable.name);
      bindings.push(interval);
      continue;
    }
    rest.push(c.expression);
  }
  return { bindings, rest };
}

/** `lo <= t <= hi` (`<` on either side), or `hi >= t >= lo`, as an interval binding, or undefined. */
function intervalClause(e: AST): Binding | undefined {
  if (!isLogicalAndNode(e) || !e.chain || e.terms.length !== 2) return undefined;
  const [a, b] = e.terms;
  if (!isComparisonNode(a) || !isComparisonNode(b)) return undefined;
  const up = (op: string) => op === '<' || op === '<=';
  const down = (op: string) => op === '>' || op === '>=';
  const descending = down(a.operator) && down(b.operator);
  if (!descending && !(up(a.operator) && up(b.operator))) return undefined;
  const name = a.right;
  if (isValueNode(name) && isComplexValue(name.value) && name.range) {
    // `i` is always the imaginary unit, so it never names a parameter (D53 §3).
    throw iTaken(name.range);
  }
  // `0 <= @time <= 1` reads a system value: a condition, never a binding.
  if (!isIdentifierNode(name) || name.name.startsWith('@')) return undefined;
  const domain = descending ? new Range(b.right, a.left) : new Range(a.left, b.right);
  const span: SourceRange | undefined =
    a.left.range && b.right.range ? [a.left.range[0], b.right.range[1]] : undefined;
  // The interval clause is the continuous parameter (D53 §3); `t in a..b`
  // is the list of whole steps from a (ticket 1340).
  const binding = new Binding(name, span ? setRange(domain, span) : domain, {
    openStart: descending ? b.operator === '>' : a.operator === '<',
    openEnd: descending ? a.operator === '>' : b.operator === '<',
    ...(descending ? { descending } : {}),
  });
  return e.range ? setRange(binding, e.range) : binding;
}

/** `IDENT ( in | ∈ ) range`, or a pattern of names before it: one parameter of a set-builder. */
function parseBinding(state: ParserState): { binding: Binding; pattern?: Destructure } {
  if (isPunctuator(state.peek(), '(')) return parsePatternBinding(state);
  const nameToken = state.consume();
  // `i` is always the imaginary unit, so it never names a parameter (D53 §3).
  if (nameToken.type !== 'Identifier') throw iTaken(tokenRange(nameToken));
  const variable = refuseSystemName(
    setRange(new Identifier(nameToken.value), tokenRange(nameToken))
  );

  // 'in' / '∈', which `startsBinding` saw (the alias leaves no trace in the tree)
  state.consume();

  // Any finite collection: a range, a list, a set or a name (D53 §3).
  const domain = parseExpression(state);
  return { binding: setRange(new Binding(variable, domain), state.span(nameToken.range[0])) };
}

/** `(u, v) in P` as `e in P, (u, v) := e` (D53 §3, ticket 1910; `isPatternClause`). */
function parsePatternBinding(state: ParserState): { binding: Binding; pattern: Destructure } {
  const start = state.startOffset();
  const pattern = parseNamePattern(state);
  if (!pattern) throw notAPattern(state);
  patternNames(pattern).forEach(n => refuseSystemName(n.name));
  const written = state.span(start);
  const text = serialize(pattern);
  const member = () => setRange(new Identifier(text), written);
  state.consume(); // 'in' / '∈', which `startsBinding` saw
  const domain = parseExpression(state);
  const span = state.span(start);
  return {
    binding: setRange(new Binding(member(), domain), span),
    pattern: setRange(new Destructure(pattern, member()), span),
  };
}

/** The first `i` written as a name in a pattern. */
function units(e: AST): AST | undefined {
  if (isTupleNode(e)) return e.elements.map(units).find(u => u !== undefined);
  return isValueNode(e) && isComplexValue(e.value) ? e : undefined;
}

/** Why the `(…)` before `in` is not a pattern of names. */
function notAPattern(state: ParserState): ParserError {
  const start = state.startOffset();
  const written = parseExpression(state);
  if (isTupleNode(written)) {
    const unit = units(written);
    if (unit?.range) return iTaken(unit.range);
  }
  return inNeedsName(state.span(start));
}

/** The next tokens are `IDENT in`, `IDENT ∈` or `( … ) in`: a binding, not an expression. */
function startsBinding(state: ParserState): boolean {
  const name = state.peek();
  // `i in …` too, so `parseBinding` can say why `i` can't be an index.
  const named = name?.type === 'Identifier' || (name?.type === 'Imaginary' && name.value === 'i');
  let after = 1;
  if (isPunctuator(name, '(')) {
    for (let depth = 1; depth > 0; after++) {
      const t = state.peek(after);
      if (!t) return false;
      if (isPunctuator(t, '(')) depth++;
      else if (isPunctuator(t, ')')) depth--;
    }
  } else if (!named) return false;
  const next = state.peek(after);
  return (next?.type === 'Keyword' && next.value === 'in') || isPunctuator(next, '\u2208');
}

const REDUCERS: ReadonlySet<string> = new Set(['sum', 'prod']);
const LIST_EXTREMES: ReadonlySet<string> = new Set(['min', 'max']);

/**
 * A call with a binding among its arguments (D53 §6, ticket 1010): only
 * `sum(body, k in a..b)` and `prod(body, k in a..b)`, the binding last.
 */
function reduceCall(
  callee: Identifier,
  args: AST[],
  span: SourceRange,
  clauses: readonly Clause[]
): AST {
  const binding = args.find(isBindingNode)!;
  const body = args[0];
  if (!REDUCERS.has(callee.name)) {
    // `min` and `max` take the list itself (ticket 2186).
    const { name } = callee;
    const term = args.length === 2 && body !== binding ? written(body) : undefined;
    const range = written(binding);
    const alone = args.length === 1 ? binding.variable.name : undefined;
    const list = LIST_EXTREMES.has(name)
      ? (term ?? alone) && `${name}([${term ?? alone} : ${range}])`
      : alone && `[${name}(${alone}) : ${range}]`;
    throw inOutsideSum(callee.name, binding.variable.name, list, binding.range ?? span, span);
  }
  if (args.length < 2 || isBindingNode(body) || !isBindingNode(args[1])) {
    const swapped =
      args.length === 2 && isBindingNode(body) && !isBindingNode(args[1])
        ? `${callee.name}(${written(args[1])}, ${written(body)})`
        : args.length === 1
          ? `${callee.name}(${binding.variable.name}, ${written(binding)})`
          : undefined;
    throw sumForm(callee.name, swapped, span);
  }
  // The clauses after the first, as a comprehension's (D53 §6): an
  // interval or membership clause binds, anything else defines or keeps.
  const { bindings, rest } = clauseBindings(clauses);
  const [first, ...more] = bindings;
  return new Reduce(callee.name as ReduceOperator, body, first, [...more, ...rest]);
}

/** A clause that is not a membership binding, as its tree. */
function clauseAst(clause: Clause): AST {
  return 'definition' in clause
    ? clause.definition
    : 'expression' in clause
      ? clause.expression
      : clause.binding;
}

/** `, [ expr { , expr } [ , ] ] }` after a finite set's first element. */
function parseFiniteSetRest(state: ParserState, open: Token, first: AST): AST {
  const elements: AST[] = [first];
  while (isPunctuator(state.peek(), ',')) {
    state.consume(); // Consume ','
    if (isPunctuator(state.peek(), '}')) break;
    elements.push(parseExpression(state));
  }
  closeElements(state, open, elements);
  return setRange(new FiniteSet(elements), state.span(open.range[0]));
}

export { parse, createParser, getOperatorPrecedence };
