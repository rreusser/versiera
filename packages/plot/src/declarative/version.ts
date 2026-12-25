/**
 * The definition's format version (D66, ticket 2633).
 *
 * A definition may say which format it was written in, as a top-level
 * integer `version`; absent means the current one. The number goes up
 * only on a breaking change, and each step ships a migration here, so a
 * saved plot written in an older format still opens: `Plot.set` runs
 * `migrateDefinition` first and reports what each migration changed.
 */

import { joinPointsWithLine } from './migrate-line.js';
import { keepPolygonOutlines } from './migrate-polygon.js';

/** One change a migration made: where, and what it did, for an `info` diagnostic. */
export interface MigrationNote {
  path: (string | number)[];
  message: string;
  /** `warning` where the step could not keep the picture, or could not tell. */
  severity?: 'warning';
}

/**
 * One step: a version-`n` definition, as plain JSON, to version `n + 1`.
 * Pure: it returns a new object and leaves its input alone.
 */
export type Migration = (definition: Record<string, unknown>) => {
  definition: Record<string, unknown>;
  notes: MigrationNote[];
};

/**
 * The steps, in order: entry `n - 1` takes version `n` to `n + 1`, so
 * there are `DEFINITION_VERSION - 1` of them. A breaking change adds
 * its step here (which moves `DEFINITION_VERSION` on by one) and a test
 * that runs the step on a definition written in the old version (D66 V3).
 */
export const MIGRATIONS: readonly Migration[] = [
  // 1 → 2 (D68 L2, ticket 2782): `"type": "line"` on a list of points is `line(…)`.
  joinPointsWithLine,
  // 2 → 3 (D68 L4, ticket 2784): a polygon starts filled, its outline in the foreground color.
  keepPolygonOutlines,
];

/** The format this library reads and `snapshot()` writes: one past the last migration. */
export const DEFINITION_VERSION: number = MIGRATIONS.length + 1;

/** A problem with `version` itself, reported as a `schema` error at `['version']`. */
export interface VersionProblem {
  path: ['version'];
  message: string;
}

/**
 * `input` brought to the current format (D66 V3, V5).
 *
 * - No `version`, or the current one: `input` itself, untouched.
 * - An older one: each step from there applied in order; the result
 *   says the current version, and each change is a note.
 * - Not a positive integer, or newer than this library reads: a
 *   problem, and the definition without its `version`, to be read as
 *   the current format (D28: the rest still draws).
 *
 * Anything that is not an object is returned as it is: `set` reports it.
 * `migrations` is for tests; it defaults to `MIGRATIONS`.
 */
export function migrateDefinition(
  input: unknown,
  migrations: readonly Migration[] = MIGRATIONS
): { definition: unknown; notes: MigrationNote[]; problems: VersionProblem[] } {
  const current = migrations.length + 1;
  if (typeof input !== 'object' || input === null || Array.isArray(input) || !('version' in input))
    return { definition: input, notes: [], problems: [] };
  const raw = input as Record<string, unknown>;
  const version = raw.version;
  const without = (): Record<string, unknown> => {
    const rest = { ...raw };
    delete rest.version;
    return rest;
  };
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return {
      definition: without(),
      notes: [],
      problems: [
        {
          path: ['version'],
          message: `\`version\` is the format the definition was written in: a whole number from 1, not ${JSON.stringify(version)}. It is read as the current format, ${current}.`,
        },
      ],
    };
  }
  if (version > current) {
    return {
      definition: without(),
      notes: [],
      problems: [
        {
          path: ['version'],
          message: `written for a newer format (${version}) than this version of Versiera reads (${current}); it is read as format ${current}, so some of it may not draw.`,
        },
      ],
    };
  }
  if (version === current) return { definition: input, notes: [], problems: [] };
  let definition = raw;
  const notes: MigrationNote[] = [];
  for (let from = version; from < current; from++) {
    const step = migrations[from - 1](definition);
    definition = step.definition;
    for (const note of step.notes)
      notes.push({ ...note, message: `written in format ${from}: ${note.message}` });
  }
  return { definition: { ...definition, version: current }, notes, problems: [] };
}
