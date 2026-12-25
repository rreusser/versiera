/**
 * The defined names closest to one that is not (ticket 1430;
 * `docs/messages.md` R7). The candidates are what the cell could have
 * written there: the names in scope, then the language's and the
 * libraries', and last the extended math library's when it is not loaded.
 */
import { EXTENDED_FUNCTION_NAMES } from '../registry/library-hints.js';
import type { OperationRegistry } from '@versiera/mathlib';
import { nameDistance } from '../values/closest-name.js';
import { LANGUAGE_FORMS } from './language-forms.js';
import type { Symbol } from './symbols.js';

export interface NamedThing {
  name: string;
  symbol?: Symbol;
}

/** One name, or two that tie, or none. */
export interface NearNames {
  names: readonly string[];
  /** They are in the extended math library, which is not loaded. */
  unavailable: boolean;
}

/** What is written in place of the name: a call of some arguments, a function by name, or a value. */
export interface Wanted {
  args?: number;
  function: boolean;
}

interface Candidate {
  name: string;
  unavailable?: true;
  /** Whether a call of `count` arguments is one of its. */
  takes?(count: number): boolean;
}

/** A name a person can type: not a hidden definition or a system value. */
const TYPED = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const functions = new WeakMap<OperationRegistry, readonly Candidate[]>();

/** The functions every cell can call. */
function functionsOf(registry: OperationRegistry): readonly Candidate[] {
  let all = functions.get(registry);
  if (all) return all;
  const out = new Map<string, Candidate>();
  for (const { name, usage, calls } of LANGUAGE_FORMS) {
    const takes = [usage, ...(calls ?? [])].map(argumentCount);
    out.set(name, {
      name,
      takes: count => takes.some(t => (t.more ? count >= t.count : count === t.count)),
    });
  }
  for (const library of registry.getLibraries()) {
    for (const { name } of library.operations) {
      out.set(name, { name, takes: count => registry.acceptsArity(name, count) });
    }
  }
  for (const name of EXTENDED_FUNCTION_NAMES) {
    if (!out.has(name)) out.set(name, { name, unavailable: true });
  }
  functions.set(registry, (all = [...out.values()].filter(c => TYPED.test(c.name))));
  return all;
}

/** How many arguments `polygon(p, q, …)` is written with: 2, or more. */
function argumentCount(usage: string): { count: number; more: boolean } {
  const inside = usage.slice(usage.indexOf('(') + 1, usage.lastIndexOf(')'));
  let depth = 0;
  let count = 1;
  for (const c of inside) {
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) count++;
  }
  const more = inside.endsWith('…');
  return { count: more ? count - 1 : count, more };
}

/** The candidates that fit what is wanted, those in scope first. */
function* candidates(
  scope: Iterable<NamedThing>,
  registry: OperationRegistry,
  wanted: Wanted
): Iterable<Candidate> {
  for (const { name, symbol } of scope) {
    if (!symbol || !TYPED.test(name)) continue;
    const fn = symbol.kind === 'function-definition';
    // A parameter may be a function (ticket 2696).
    if (wanted.function ? !fn && symbol.kind !== 'parameter' : fn) continue;
    yield { name, ...(fn ? { takes: (n: number) => n === symbol.params.length } : {}) };
  }
  if (wanted.function) return yield* functionsOf(registry);
  for (const { name } of registry.getAllConstants()) yield { name };
  for (const name of ['i', 'true', 'false']) yield { name };
}

export function closestDefined(
  word: string,
  scope: Iterable<NamedThing>,
  registry: OperationRegistry,
  wanted: Wanted
): NearNames {
  let near: { c: Candidate; d: number }[] = [];
  const seen = new Set<string>([word]);
  for (const c of candidates(scope, registry, wanted)) {
    if (seen.has(c.name)) continue;
    const d = nameDistance(word, c.name);
    if (d === undefined) continue;
    seen.add(c.name);
    near.push({ c, d });
  }
  const keep = (fits: (n: { c: Candidate; d: number }) => boolean) => {
    const some = near.filter(fits);
    if (some.length > 0) near = some;
  };
  const { args } = wanted;
  if (args !== undefined) keep(n => n.c.takes?.(args) ?? true);
  const best = Math.min(...near.map(n => n.d));
  keep(n => n.d === best);
  keep(n => !n.c.unavailable);
  return near.length > 2
    ? { names: [], unavailable: false }
    : { names: near.map(n => n.c.name), unavailable: near.some(n => n.c.unavailable) };
}
