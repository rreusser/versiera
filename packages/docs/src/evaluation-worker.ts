/**
 * The docs site's evaluation worker (D42 W4): the site passes the
 * standard library to every plot, so its worker serves it too. It
 * imports the library alone, not `libraries.ts`, which brings the plot
 * and TeX with it.
 */
import { serveEvaluation } from '@versiera/core/worker';
import { createExtendedLibrary } from '@versiera/mathlib-extended';

serveEvaluation({ libraries: [createExtendedLibrary()] });
