// Whether the simple view is on for the person and circle on screen (UI/UX step 28). The choice of
// the full app is kept in localStorage per person, circle and device; rules in simple-view-rules.mts.
import { useEffect, useState } from 'react';
import { choseFullApp, simpleViewFor, simpleViewKey } from './simple-view-rules.mts';

function stored(key: string): boolean {
  if (!key) return false;
  try {
    return choseFullApp(window.localStorage.getItem(key));
  } catch {
    // Storage can be refused (private windows): the simple view stays, as for a first visit.
    return false;
  }
}

export type SimpleView = {
  /** The person is a care recipient in this circle, so the simple view is theirs to use. */
  eligible: boolean;
  /** The simple view is on now. */
  on: boolean;
  /** Switches to the full app (`true`) or back to the simple view (`false`). */
  showFullApp: (full: boolean) => void;
};

export function useSimpleView(user: string, circle: string, role: string): SimpleView {
  const key = simpleViewKey(user, circle);
  const [full, setFull] = useState(() => stored(key));
  // Another person or circle has its own choice.
  useEffect(() => setFull(stored(key)), [key]);
  const eligible = simpleViewFor(role);
  return {
    eligible,
    on: eligible && !full,
    showFullApp: (next) => {
      setFull(next);
      if (!key) return;
      try {
        if (next) window.localStorage.setItem(key, 'full');
        else window.localStorage.removeItem(key);
      } catch {
        // Not kept for next time; the choice still applies until the page is closed.
      }
    },
  };
}
