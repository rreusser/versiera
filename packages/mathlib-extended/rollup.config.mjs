import typescript from '@rollup/plugin-typescript';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';
import json from '@rollup/plugin-json';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { noticesPlugin } from '../../scripts/third-party-notices.mjs';

// The bundle holds stdlib-js (Apache-2.0, with code its sources credit
// to Cephes, FreeBSD msun, Boost and others) and Versiera's own ports.
// Ticket 1231: the notices plugin writes dist/THIRD_PARTY_NOTICES.txt
// from the modules bundled (their packages' LICENSE and NOTICE files,
// stdlib's per-file `## Notice` sections, and Versiera's `/*!` notices);
// and puts the banner below and Versiera's `/*!` notices at the top of
// dist/main.js, where terser keeps them (`comments: /^!/`).
// `scripts/notices-check.mjs` checks both.
const banner =
  '/*! @versiera/mathlib-extended | MIT (LICENSE) | bundles stdlib-js ' +
  '(Apache-2.0) and third-party code under other permissive licenses: ' +
  'see THIRD_PARTY_NOTICES.txt */';

const here = dirname(fileURLToPath(import.meta.url));

// stdlib's `ellipj` (and `polygamma`, `gammaincinv`) call `require('debug')`
// at module level for a warning nobody reads in a browser. The real package
// (`debug` with `ms`) would read `localStorage` and `process.env.DEBUG` and
// ship ~4 kB; this maps it to a no-op logger with the same shape
// (`debug(name)` returns a function that ignores its arguments). Ticket 1251.
const noDebug = {
  name: 'no-debug',
  resolveId(source) {
    return source === 'debug' ? join(here, 'src', 'no-debug.cjs') : null;
  },
};

export default {
  input: 'src/main.ts',
  // `@versiera/mathlib` is a peer dependency: the bundle imports it at run time
  // from the application's copy, so there is one copy of its module state
  // (the registry's classes, `instanceof` checks) and no duplicated bytes.
  // Ticket 1250.
  external: [/^@versiera\/mathlib(\/|$)/],
  output: {
    file: 'dist/main.js',
    format: 'module',
    sourcemap: true,
    name: 'TuiMathLib',
  },
  plugins: [
    noDebug,
    typescript({
      tsconfig: './tsconfig.json',
    }),
    resolve({
      browser: true,
    }),
    commonjs(),
    json(),
    terser({
      compress: true,
      mangle: true,
      output: {
        comments: /^!/,
      },
    }),
    noticesPlugin({
      name: '@versiera/mathlib-extended',
      banner,
      inline: true,
      self: here,
    }),
  ],
};
