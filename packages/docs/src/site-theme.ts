/**
 * The site's light/dark theme (ticket 0311). It follows the system
 * (`prefers-color-scheme`) until the reader picks one with the header
 * toggle; the pick is kept in `localStorage`. The theme in effect is
 * `<html data-theme>`, which the stylesheet reads, and plots follow it
 * as their color scheme, `plot.setColorScheme` (wired in `viewer.ts`).
 *
 * `index.html` sets `data-theme` with an inline script before first
 * paint, from the same key and rule, so a dark page never flashes white.
 */

export type Preference = 'system' | 'light' | 'dark';
export type SiteTheme = 'light' | 'dark';

export const STORAGE_KEY = 'versiera-docs-theme';

const listeners = new Set<(theme: SiteTheme) => void>();
let preference: Preference = 'system';
let media: MediaQueryList | null = null;

function storedPreference(): Preference {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

/** The theme in effect: the reader's pick, else the system's. */
export function siteTheme(): SiteTheme {
  if (preference !== 'system') return preference;
  return media?.matches ? 'dark' : 'light';
}

export function sitePreference(): Preference {
  return preference;
}

/** Subscribe to theme changes; returns an unsubscribe function. */
export function onSiteTheme(listener: (theme: SiteTheme) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function apply(): void {
  const theme = siteTheme();
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  for (const l of listeners) l(theme);
}

/** Set and keep the reader's pick; `system` forgets it. */
export function setPreference(next: Preference): void {
  preference = next;
  try {
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Storage can be unavailable (private mode); the pick lasts the visit.
  }
  apply();
}

/** Read the stored pick and start following the system. Browser only. */
export function initSiteTheme(): void {
  if (typeof document === 'undefined' || media) return;
  preference = storedPreference();
  media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  media?.addEventListener('change', () => {
    if (preference === 'system') apply();
  });
  // Another tab changed the pick.
  window.addEventListener('storage', e => {
    if (e.key !== STORAGE_KEY) return;
    preference = storedPreference();
    apply();
  });
  apply();
}

const NEXT: Record<Preference, Preference> = { system: 'light', light: 'dark', dark: 'system' };
const LABEL: Record<Preference, string> = {
  system: 'Theme: follows the system',
  light: 'Theme: light',
  dark: 'Theme: dark',
};
const ICON: Record<Preference, string> = {
  // Half-filled circle, sun, moon: drawn as inline SVG, no icon font.
  system:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" fill="currentColor"/></svg>',
};

/**
 * The header toggle: cycles system → light → dark → system. Its label
 * says what is in effect; its title, what a click does.
 */
export function mountThemeToggle(button: HTMLButtonElement): void {
  const show = (): void => {
    button.innerHTML = ICON[preference];
    button.setAttribute('aria-label', LABEL[preference]);
    button.title = `${LABEL[preference]}. Click for ${NEXT[preference] === 'system' ? 'the system theme' : NEXT[preference]}.`;
  };
  button.addEventListener('click', () => setPreference(NEXT[preference]));
  onSiteTheme(show);
  show();
}
