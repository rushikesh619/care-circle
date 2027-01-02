// Registers the offline app shell (public/sw.js) so the page opens with no signal. Only in a
// built app: the development server reloads modules itself and must not be cached. A browser
// that has no service workers, or blocks them, simply keeps working online-only.
export function registerOfflineShell(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Registration refused (private mode, a policy, an unsupported browser): nothing to do.
    });
  };
  // After the page has loaded, so storing the shell never competes with showing it.
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
