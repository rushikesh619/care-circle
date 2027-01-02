import { useSyncExternalStore } from 'react';

/** The width up to which the phone layout applies; the same figure as in styles.css. */
export const NARROW_SCREEN = '(max-width: 740px)';

const watch = (changed: () => void) => {
  const query = window.matchMedia(NARROW_SCREEN);
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};

/**
 * True on a phone-sized screen. For the few places where the page is built differently there
 * (controls that move into a sheet); everything else is laid out by the style sheet alone.
 */
export function useNarrowScreen(): boolean {
  return useSyncExternalStore(watch, () => window.matchMedia(NARROW_SCREEN).matches);
}
