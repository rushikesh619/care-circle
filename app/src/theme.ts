// Applies the light or dark colours to the page and keeps them in step with the choice in
// Settings → Appearance, the device's own setting and other open tabs. The rules are in
// theme-rules.mts; the colours themselves are the tokens in styles.css.
import { useSyncExternalStore } from 'react';
import {
  barColour,
  readChoice,
  resolveTheme,
  THEME_KEY,
  type Theme,
  type ThemeChoice,
} from './theme-rules.mts';

const DEVICE_DARK = '(prefers-color-scheme: dark)';

export type ThemeState = { choice: ThemeChoice; theme: Theme };

let state: ThemeState = { choice: 'device', theme: 'light' };
let started = false;
const listeners = new Set<() => void>();

function stored(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    // Storage can be refused (private windows, blocked site data): the device's setting applies.
    return null;
  }
}

function apply(choice: ThemeChoice) {
  const theme = resolveTheme(choice, window.matchMedia(DEVICE_DARK).matches);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', barColour[theme]);
  if (state.choice === choice && state.theme === theme) return;
  state = { choice, theme };
  for (const changed of listeners) changed();
}

/** Called once before the app is drawn, so its first frame already has the right colours. */
export function startTheme() {
  if (started) return;
  started = true;
  apply(readChoice(stored()));
  // "Same as device" follows the device when it switches, for example at sunset.
  window.matchMedia(DEVICE_DARK).addEventListener('change', () => apply(state.choice));
  // A choice made in another tab of this browser applies here too.
  window.addEventListener('storage', (event) => {
    if (event.key === THEME_KEY || event.key === null) apply(readChoice(stored()));
  });
}

/** Applies a choice at once. Resolves false when the browser would not keep it for next time. */
export function chooseTheme(choice: ThemeChoice): boolean {
  let kept = true;
  try {
    window.localStorage.setItem(THEME_KEY, choice);
  } catch {
    kept = false;
  }
  apply(choice);
  return kept;
}

const subscribe = (changed: () => void) => {
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
};

/** The choice and the colours in use now. */
export function useTheme(): ThemeState {
  return useSyncExternalStore(subscribe, () => state);
}
