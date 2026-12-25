import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import js from '@eslint/js';
import typescript from '@typescript-eslint/eslint-plugin';
import typescriptParser from '@typescript-eslint/parser';
import prettier from 'eslint-plugin-prettier';
import prettierConfig from 'eslint-config-prettier';
import importX from 'eslint-plugin-import-x';
import globals from 'globals';

// Layer-rule paths are resolved from the eslint.config.js location, so
// they work whether lint is invoked from the repo root or from inside a
// workspace (e.g. `npm run test:lint --workspace=packages/core`).
const repoRoot = dirname(fileURLToPath(import.meta.url));
const mathSrc = resolve(repoRoot, 'packages/core/src');
const plotSrc = resolve(repoRoot, 'packages/plot/src');

/**
 * Layer boundary rules for packages/core/src.
 *
 * The engine is organized as a phase-DAG (docs/compiler.md §9). Each
 * layer's "except" list is what it's allowed to import. Rules targeting a
 * directory that doesn't exist are inert. Any layer may import
 * `@versiera/mathlib`, the package below the engine (D69 P1); what each
 * package may import is checked by scripts/deps-check.mjs.
 *
 *   Level 0:  values/                           (leaf — depends on nothing)
 *   Level 0:  color/                            (leaf — the CSS color parser and color-space conversions)
 *   Level 1:  registry/                         (depends only on values/, color/; over @versiera/mathlib)
 *   Level 2:  parser/                           (depends on values/, registry/)
 *   Level 3:  cas/                              (depends on parser/, registry/, values/)
 *   Level 4:  analysis/                         (depends on parser/, cas/, registry/, values/, color/)
 *   Level 4:  compiler/                         (depends on analysis/, cas/, parser/, registry/, values/, color/)
 *   Level 5:  evaluator/                        (depends on analysis/, compiler/, registry/, values/, sampling/, color/)
 *   Level 6:  worker/                           (depends on evaluator/, compiler/, registry/, analysis/)
 *   Level 5:  api/                              (top — may import anything)
 *
 * The old planner (planner/, a level above compiler/ that compiler/ also
 * imported from) was deleted by ticket 0060, with its lint exemption
 * (known-issue A4).
 */
const mathLayerRules = {
  zones: [
    // Level 0
    {
      target: `${mathSrc}/values`,
      from: mathSrc,
      except: ['./values'],
      message: 'values/ is the foundation layer; cannot depend on any other subsystem.',
    },
    // Level 0 — color (ticket 1980, D40 C10): the CSS color parser and the
    // color-space conversions. A leaf: it imports nothing outside color/.
    {
      target: `${mathSrc}/color`,
      from: mathSrc,
      // closest-name.ts (ticket 1430): "did you mean", which imports nothing.
      except: ['./color', './values/closest-name.ts'],
      message: 'color/ is a leaf; it may only import from color/ and values/closest-name.ts.',
    },
    // Level 1
    {
      target: `${mathSrc}/registry`,
      from: mathSrc,
      // color/ (ticket 1311): the color functions' names come from COLOR_MAPS.
      except: ['./registry', './values', './color'],
      message: 'registry/ may only depend on values/, color/.',
    },
    // Level 2
    {
      target: `${mathSrc}/parser`,
      from: mathSrc,
      except: ['./parser', './registry', './values'],
      message: 'parser/ may only depend on registry/, values/.',
    },
    // Level 3
    {
      target: `${mathSrc}/cas`,
      from: mathSrc,
      except: ['./cas', './parser', './registry', './values'],
      message: 'cas/ may only depend on parser/, registry/, values/.',
    },
    // Level 4 — the analysis layer (docs/compiler.md §9, ticket 0048).
    // Nothing below it may import it; the rules above already forbid that,
    // because no lower layer lists ./analysis in its `except`.
    {
      target: `${mathSrc}/analysis`,
      from: mathSrc,
      except: ['./analysis', './parser', './registry', './values', './cas', './color'],
      message: 'analysis/ may only depend on parser/, cas/, registry/, values/, color/.',
    },
    // Level 4 — the compiler: codegen and compileProgram.
    {
      target: `${mathSrc}/compiler`,
      from: mathSrc,
      except: [
        './compiler',
        './analysis',
        './cas',
        './parser',
        './registry',
        './values',
        './color',
      ],
      message: 'compiler/ may only depend on analysis/, cas/, parser/, registry/, values/, color/.',
    },
    // Level 5 — the evaluator (docs/compiler.md §6, §9, ticket 0056).
    // Nothing in the core imports it; api/ may.
    {
      target: `${mathSrc}/evaluator`,
      from: mathSrc,
      except: [
        './evaluator',
        './analysis',
        './compiler',
        './registry',
        './values',
        './sampling',
        './color',
      ],
      message:
        'evaluator/ may only depend on analysis/, compiler/, registry/, values/, sampling/, color/.',
    },
    // Level 6 — evaluation in a worker (D42 W2, W8; ticket 0850): the
    // protocol and serveEvaluation, over the evaluator. Nothing but tests
    // imports it.
    {
      target: `${mathSrc}/worker`,
      from: mathSrc,
      except: ['./worker', './evaluator', './compiler', './registry', './analysis'],
      message: 'worker/ may only depend on evaluator/, compiler/, registry/, analysis/.',
    },
    // Beside the facade — the catalog of names (ticket 1433): it gathers
    // what the layers up to the compiler's LaTeX printer know. It may not
    // reach the code generators, since `@versiera/core/safe` exports it.
    {
      target: `${mathSrc}/catalog`,
      from: mathSrc,
      except: [
        './catalog',
        './compiler/latex.ts',
        './analysis',
        './parser',
        './registry',
        './color',
      ],
      message:
        'catalog/ may only depend on compiler/latex.ts, analysis/, parser/, registry/, color/.',
    },
    // Level 5 — api/ is unrestricted (top-level facade)
  ],
};

/**
 * The render boundary in packages/plot/src (vision goal 3, ticket 0079).
 *
 * `render/` is the renderer on its own, exported as `@versiera/plot/render`:
 * WebGPU renderers, viewport transforms, ticks, the View, interactions and
 * the layer contract. It knows no math, so it may not import
 * `@versiera/core` (or a math library), and it may not import the rest of
 * plot (declarative/, plot-types/), which does. `vendor/` (the MSDF text
 * code) is the one outside directory it may use.
 */
const plotRenderMathBan = {
  patterns: [
    {
      group: ['@versiera/core', '@versiera/core/*', '@versiera/mathlib*'],
      message:
        'plot/src/render/ knows no math (vision goal 3, ticket 0079): take the value as a parameter, or move the code to declarative/ or plot-types/.',
    },
  ],
};
const plotRenderZone = {
  zones: [
    {
      target: `${plotSrc}/render`,
      from: plotSrc,
      except: ['./render', './vendor'],
      message:
        'plot/src/render/ may only import render/ and vendor/ (ticket 0079): the declarative side imports math.',
    },
  ],
};

export default [
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: typescriptParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
      globals: {
        ...globals.node,
      },
    },
    plugins: {
      '@typescript-eslint': typescript,
      prettier: prettier,
    },
    rules: {
      ...typescript.configs.recommended.rules,
      ...prettierConfig.rules,
      'prettier/prettier': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      'no-case-declarations': 'off',
      'no-undef': 'off',
      // TypeScript lets a type and a value share a name (the zod-style
      // `const Cell = …; type Cell = Infer<typeof Cell>` pattern in plot's
      // spec.ts). Both the base rule and @typescript-eslint/no-redeclare flag
      // it; `tsc` already reports real redeclarations, which is why
      // typescript-eslint's own eslint-recommended config turns this off.
      'no-redeclare': 'off',
    },
  },
  // Layer boundaries for packages/core/src — production code only.
  {
    files: ['packages/core/src/**/*.ts'],
    ignores: ['packages/core/src/**/*.test.ts'],
    plugins: {
      'import-x': importX,
    },
    settings: {
      'import-x/resolver-next': [
        (await import('eslint-import-resolver-typescript')).createTypeScriptImportResolver({
          alwaysTryTypes: true,
          project: 'packages/core/tsconfig.json',
        }),
      ],
    },
    rules: {
      'import-x/no-restricted-paths': ['error', mathLayerRules],
    },
  },
  // The render boundary for packages/plot/src/render (ticket 0079).
  {
    files: ['packages/plot/src/render/**/*.ts'],
    plugins: {
      'import-x': importX,
    },
    settings: {
      'import-x/resolver-next': [
        (await import('eslint-import-resolver-typescript')).createTypeScriptImportResolver({
          alwaysTryTypes: true,
          project: 'packages/plot/tsconfig.json',
        }),
      ],
    },
    rules: {
      'no-restricted-imports': ['error', plotRenderMathBan],
      'import-x/no-restricted-paths': ['error', plotRenderZone],
    },
  },
  // Tests exempt from layer boundaries — integration-style by nature.
  {
    files: ['packages/core/src/**/*.test.ts', 'packages/core/test/**/*.ts'],
    plugins: {
      'import-x': importX,
    },
    rules: {
      'import-x/no-restricted-paths': 'off',
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/*.js', '!eslint.config.js'],
  },
];
