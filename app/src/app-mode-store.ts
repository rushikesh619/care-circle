// The flow this page is rendering, shared by every component. Set once at start from the
// server's /health/live answer and remembered for the next visit so the right wording shows
// immediately; the server remains the authority on every rule.
import { useSyncExternalStore } from 'react';
import { parseDataMode, wording, type DataMode, type Wording } from './app-mode.mts';

const STORAGE_KEY = 'ovi.dataMode';
const listeners = new Set<() => void>();

function remembered(): DataMode | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'real' || value === 'synthetic' ? value : null;
  } catch {
    // Storage can be unavailable (private mode, blocked): nothing is remembered.
    return null;
  }
}

let current: DataMode | null = remembered();

function set(mode: DataMode) {
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {
    // Not remembered; the next visit asks the server again before rendering.
  }
  if (current === mode) return;
  current = mode;
  for (const notify of listeners) notify();
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
};

/**
 * Asks the server which flow it runs. If it cannot be reached and no earlier answer is
 * remembered, the synthetic wording is shown: it is the more cautious one, and the server
 * still enforces its own flow.
 */
export async function loadDataMode(): Promise<void> {
  try {
    const response = await fetch('/health/live', {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    const body: unknown = response.ok ? await response.json().catch(() => null) : null;
    const mode = parseDataMode(body);
    if (mode) return set(mode);
  } catch {
    // Unreachable: fall through to the remembered or cautious default.
  }
  if (current === null) set('synthetic');
}

/** The flow in use, or null until the first answer (or its timeout) arrives. */
export const useDataMode = (): DataMode | null => useSyncExternalStore(subscribe, () => current);

/** Flow-specific wording; synthetic until the flow is known. */
export const useWording = (): Wording => wording(useDataMode() ?? 'synthetic');
