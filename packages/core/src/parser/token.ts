export type TokenRange = [number, number];

export type Token = {
  type: 'Numeric' | 'Imaginary' | 'Identifier' | 'String' | 'Punctuator' | 'Boolean' | 'Keyword';
  value: string;
  range: TokenRange;
};
