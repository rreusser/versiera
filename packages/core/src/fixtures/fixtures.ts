import { fileURLToPath } from 'url';
import { readdirSync, readFileSync } from 'fs';
import { dirname } from 'path';
import { join } from 'path';
import type { Token } from '../parser/token.js';
import type { AST } from '../parser/ast.js';

interface Fixture {
  skip?: boolean;
  filename: string;
  input: string;
  tokens: Token[];
  ast: AST;
  output: string;
  simplified_ast?: AST;
  simplified_output?: string;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesPath = join(__dirname, './data');

const fixtures = readdirSync(fixturesPath)
  .filter(f => f.endsWith('.json'))
  .map(filename => {
    const fixture = {
      filename,
      ...JSON.parse(readFileSync(join(fixturesPath, filename), 'utf8')),
    } as Fixture;
    return fixture;
  });

export default fixtures;
export type { Fixture };
