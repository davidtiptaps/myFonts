// Appearance setting (System / Light / Dark). Stored in localStorage so the
// inline script in index.html can apply it before first paint (no flash).
// CSS reads <html data-appearance> and sets color-scheme; colors use light-dark().

export type Appearance = 'system' | 'light' | 'dark';
export const APPEARANCES: readonly Appearance[] = ['system', 'light', 'dark'];
const KEY = 'myfonts.appearance';

export function isAppearance(v: unknown): v is Appearance {
  return v === 'system' || v === 'light' || v === 'dark';
}

export function loadAppearance(): Appearance {
  try {
    const v = localStorage.getItem(KEY);
    return isAppearance(v) ? v : 'system';
  } catch {
    return 'system';
  }
}

export function saveAppearance(a: Appearance): void {
  try {
    localStorage.setItem(KEY, a);
  } catch {
    // Private mode or storage full: the choice still applies for this session.
  }
  applyAppearance(a);
}

const darkQuery = (): MediaQueryList => matchMedia('(prefers-color-scheme: dark)');

export function resolvedScheme(a: Appearance = loadAppearance()): 'light' | 'dark' {
  if (a === 'system') return darkQuery().matches ? 'dark' : 'light';
  return a;
}

export function applyAppearance(a: Appearance): void {
  document.documentElement.dataset.appearance = a;
  // theme-color tints Safari's chrome; match the grouped background.
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = resolvedScheme(a) === 'dark' ? '#000000' : '#f2f2f7';
}

/** Keep theme-color right when the system switches while "System" is selected. */
export function watchSystemAppearance(): void {
  darkQuery().addEventListener('change', () => applyAppearance(loadAppearance()));
}
