/**
 * The functions and constants of the cell editor's completion list
 * (ticket 2537): what the plot package's catalog gives, each linked to
 * its entry on the function reference.
 */
import { catalogItems, type CompletionItem } from '@versiera/editor';
import { editorSupport } from '@versiera/plot/editor-support';
import { allDocsLibraries, docsLibraries } from '../libraries.js';
import { buildFunctionReference, type FunctionReference } from './functions.js';
import { functionsHref, sectionHref } from './routes.js';

let reference: FunctionReference | null = null;
/** The reference of every function a docs cell can call, built once. */
export function functionReference(): FunctionReference {
  return (reference ??= buildFunctionReference(allDocsLibraries()));
}

/** The functions and constants of a plot with `libraries`. */
export function libraryItems(libraries: ReturnType<typeof docsLibraries>): CompletionItem[] {
  return catalogItems(editorSupport(() => null, { libraries }).catalog(), e =>
    sectionHref(functionsHref(), `fn-${e.name}`)
  );
}

let items: CompletionItem[] | null = null;
/** The functions and constants of every docs plot. */
export function docsLibraryItems(): CompletionItem[] {
  return (items ??= libraryItems(docsLibraries()));
}
