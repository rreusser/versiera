/**
 * Asking before an edited example is left (ticket 2524 §4). The page
 * shown sets a guard while it has something to lose; the router asks it
 * before following a link within the site or a move back or forward,
 * and goes on only if it answers yes. A closed or reloaded tab is the
 * page's own `beforeunload`.
 */

/** Answers whether to leave: at once when there is nothing to lose, else once the reader chose. */
export type LeaveGuard = () => Promise<boolean>;

let guard: LeaveGuard | null = null;

/** Set the guard of the page shown; returns what removes it. */
export function setLeaveGuard(next: LeaveGuard): () => void {
  guard = next;
  return () => {
    if (guard === next) guard = null;
  };
}

/** Whether the page shown may be left: yes when it set no guard. */
export function mayLeave(): Promise<boolean> {
  return guard ? guard() : Promise.resolve(true);
}

/** Whether a page has set a guard (it may still have nothing to lose). */
export function hasLeaveGuard(): boolean {
  return guard !== null;
}
