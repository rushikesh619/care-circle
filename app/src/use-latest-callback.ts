import { useCallback, useLayoutEffect, useRef } from 'react';
// Effect triggers are explicit; call the latest committed callback without re-running on every render.
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
): (...args: Args) => Result {
  const ref = useRef(callback);
  useLayoutEffect(() => {
    ref.current = callback;
  }, [callback]);
  return useCallback((...args: Args) => ref.current(...args), []);
}
