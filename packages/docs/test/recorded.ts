/**
 * Recorded expectations (ticket 0060). The equivalence tests compared
 * the analysis pipeline against the old planner on every docs example.
 * The planner is deleted. What these tests read from it was recorded
 * into `recorded/*.json` from the last commit that had it. The tests
 * now compare against those files.
 *
 * Change a file only for an intended change. Name the ticket that
 * changes the behavior in that commit. The files are plain JSON: edit
 * the entries by hand.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'recorded');

/** A number as JSON keeps it: `NaN` and the infinities as strings, anything else not a number as null. */
export type RecordedNumber = number | 'NaN' | 'Infinity' | '-Infinity' | null;

export function encodeNumber(v: unknown): RecordedNumber {
  if (typeof v !== 'number') return null;
  if (Number.isNaN(v)) return 'NaN';
  if (v === Infinity) return 'Infinity';
  if (v === -Infinity) return '-Infinity';
  return v;
}

export function decodeNumber(v: RecordedNumber): number | undefined {
  if (v === null) return undefined;
  if (typeof v === 'number') return v;
  return Number(v);
}

/**
 * A fingerprint of a sampled curve: FNV-1a over the bytes of its numbers.
 * Two curves with the same fingerprint are the same point for point.
 */
export function curveFingerprint(...arrays: ArrayLike<number>[]): string {
  const f64 = new Float64Array(1);
  const bytes = new Uint8Array(f64.buffer);
  let h = 0x811c9dc5;
  for (const a of arrays) {
    f64[0] = a.length;
    for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    for (let i = 0; i < a.length; i++) {
      f64[0] = a[i];
      for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
    }
  }
  return h.toString(16).padStart(8, '0');
}

/** One recorded file: example slug → key → value. */
export function loadRecorded<T>(name: string): Record<string, Record<string, T>> {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as Record<
    string,
    Record<string, T>
  >;
}
