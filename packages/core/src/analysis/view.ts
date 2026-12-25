/**
 * `view(u, v)` (D50, ticket 1301): the data point a fraction `u` across
 * and `v` up the visible window. It is a built-in function returning a
 * 2-tuple over four host values, the window's corners, whose names no
 * identifier can spell (an identifier has no dot), so `view` is the only
 * way to read them.
 */

export const VIEW_NAME = 'view';

/** How the docs and messages write a call. */
export const VIEW_USAGE = 'view(u, v)';

export function isViewName(name: string): boolean {
  return name === VIEW_NAME;
}

/** The window's corners, `[x₀, x₁, y₀, y₁]`, as host values. */
export const VIEW_HOSTS = ['view.x0', 'view.x1', 'view.y0', 'view.y1'] as const;

export const VIEW_MESSAGES = {
  arity: (n: number) =>
    `\`${VIEW_USAGE}\` takes 2 arguments, how far across and how far up the view from 0 to 1, not ${n}`,
  bare: `\`view\` is a function that returns a point; write \`${VIEW_USAGE}\``,
  notReal: (text: string) =>
    `view's arguments are fractions of the view, real numbers, and ${text} is complex`,
  notNumber: "view's arguments are fractions of the view, numbers, not true or false",
  unavailable: 'the view is not known here, so view(u, v) has no value',
};
