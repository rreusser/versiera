/**
 * Running an example's `js` block (ticket 0069).
 *
 * The block is a short program against the public `@versiera/plot` API:
 *
 *     import { ZOrder } from '@versiera/plot';
 *
 *     const layer = plot.attachLayer({ zOrder: ZOrder.Data - 10, frame(f) { … } });
 *     ui.button('Animate', () => layer.setRenderMode('continuous'));
 *     return () => { … }; // optional cleanup
 *
 * Its body runs as an async function with these names in scope:
 *
 * - `plot` — the page's `Plot`, already created and showing the `json`
 *   definition;
 * - `ui` — `ExampleUI`, a few controls placed under the plot;
 * - each name it imported, bound from the `@versiera/plot` namespace.
 *
 * It may return a function; the page calls it on navigation, before
 * destroying the plot (which detaches any layers the script attached).
 *
 * `compileScript` is pure (no DOM, no GPU), so the headless corpus test
 * uses it to check every block: it compiles, every import exists, and
 * it runs against a fake plot.
 */
import { SCRIPT_MODULE, type ExampleScript } from './load.js';

/** A button the script put under the plot. */
export interface ExampleButton {
  setLabel(text: string): void;
}

/** Controls a script can place under the plot. */
export interface ExampleUI {
  button(label: string, onClick: () => void): ExampleButton;
  /** A one-line status text. */
  status(text: string): void;
}

/** What a script body receives. `plot` is a `Plot` on the page. */
export interface ScriptScope<P = unknown> {
  plot: P;
  ui: ExampleUI;
}

export type Cleanup = () => void;

/** A compiled script: call it to run it. */
export type CompiledScript<P> = (scope: ScriptScope<P>) => Promise<Cleanup | null>;

/** A `js` block that cannot run: a syntax error or a missing import. */
export class ExampleScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExampleScriptError';
  }
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

/**
 * Compile `script` against `module` (the `@versiera/plot` namespace).
 * Throws `ExampleScriptError` naming `file` when the body does not
 * parse or imports a name `module` does not export.
 */
export function compileScript<P>(
  file: string,
  script: ExampleScript,
  module: Record<string, unknown>
): CompiledScript<P> {
  const missing = script.imports.filter(([name]) => !(name in module));
  if (missing.length > 0) {
    throw new ExampleScriptError(
      `${file}:${script.line}: \`${SCRIPT_MODULE}\` does not export ${missing
        .map(([n]) => `\`${n}\``)
        .join(', ')}`
    );
  }
  let fn: (...args: unknown[]) => Promise<unknown>;
  try {
    fn = new AsyncFunction('plot', 'ui', ...script.imports.map(([, local]) => local), script.body);
  } catch (e) {
    throw new ExampleScriptError(
      `${file}:${script.line}: the \`js\` block does not compile: ${(e as Error).message}`
    );
  }
  return async ({ plot, ui }) => {
    const result = await fn(plot, ui, ...script.imports.map(([name]) => module[name]));
    return typeof result === 'function' ? (result as Cleanup) : null;
  };
}
