/**
 * Turn `plot.diagnostics()` (ADR D28) into lines for the error panel
 * (ticket 0024). Structural types so this stays independent of
 * `@versiera/plot`. `info` entries (inference notes) are left out.
 *
 * A line names its cell the way the reader sees it (ticket 0418): the
 * name the cell defines, or `cell 3` by position, never its id; the
 * `Diagnostic` keeps `cellId` and `path` unchanged.
 */
import {
  diagnosticPlace,
  severityPrefix,
  type DiagnosticLike,
  type DocsLike,
} from '@versiera/editor';

export type { DiagnosticLike };

/** One problem, for one line of the panel. */
export interface DiagnosticLine {
  severity: DiagnosticLike['severity'];
  /** Where: `k`, `cell 2 display.line-width at 6`, `view.x-range`, `definition`. */
  place: string;
  /** The message, with `warning: ` in front of a warning's. */
  message: string;
  /** Both as one string: `place: message`. */
  text: string;
  /** The reference section that explains the rule (ticket 1431). */
  docs?: DocsLike;
}

/**
 * The panel's lines for `diagnostics`, one per problem. `definition` is
 * what was set, so a cell can be called by what it defines or its
 * position; without it a cell is `a cell`.
 */
export function diagnosticLines(
  diagnostics: readonly DiagnosticLike[],
  definition?: unknown
): DiagnosticLine[] {
  const cells =
    typeof definition === 'object' &&
    definition !== null &&
    Array.isArray((definition as { cells?: unknown }).cells)
      ? ((definition as { cells: unknown[] }).cells as readonly unknown[])
      : [];
  return diagnostics
    .filter(d => d.severity !== 'info')
    .map(d => {
      const place = diagnosticPlace(d, cells);
      const message = `${severityPrefix(d)}${d.message}`;
      return {
        severity: d.severity,
        place,
        message,
        text: `${place}: ${message}`,
        ...(d.docs ? { docs: d.docs } : {}),
      };
    });
}
