// Keeps the address bar and the app's open page in step (UI/UX step 19; rules in
// route-rules.mts). What is on screen stays the single source: this hook writes its address,
// and turns a move in the browser's history, or an address typed or followed from a link,
// into a request to show that page.
import { useEffect, useRef, useState } from 'react';
import { formatRoute, historySteps, parseRoute, type Route } from './route-rules.mts';
import { useLatestCallback } from './use-latest-callback';

/** The number this app writes on each history entry it makes, to know which way a move went. */
const entryNumber = (): unknown => {
  const state: unknown = window.history.state;
  return state && typeof state === 'object' && 'ovi' in state ? state.ovi : undefined;
};
const writeEntry = (how: 'pushState' | 'replaceState', number: number, hash: string) => {
  const kept: unknown = how === 'replaceState' ? window.history.state : null;
  window.history[how](
    { ...(kept && typeof kept === 'object' ? kept : {}), ovi: number },
    '',
    window.location.pathname + window.location.search + hash,
  );
};
/** The dialog, side panel or full-screen view on top of the page, if one is open. */
const openDialog = (): HTMLDialogElement | null => {
  const open = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  return open.length ? open[open.length - 1] : null;
};
/** An invitation link's fragment belongs to join-rules.mts, which takes it out of the address. */
const inviteLink = (hash: string) => hash.startsWith('#invite=');
const routeAt = (hash: string) => (inviteLink(hash) ? null : parseRoute(hash));

export function usePageAddress({
  route,
  signedOut,
  title,
  blocked,
  show,
}: {
  /** What is on screen; null while there is no care workspace (route-rules.mts, routeFor). */
  route: Route | null;
  /** Nobody is signed in, and that is known (not: still starting, or the server unreachable). */
  signedOut: boolean;
  /** The browser tab's title for what is on screen. */
  title: string;
  /** A save is running or a change is held: the page must not be left by Back or a link. */
  blocked: () => boolean;
  /**
   * Shows a route and says whether it did. It may decline (a circle this account is not in,
   * a view that needs a connection); the address then follows the page that is on screen.
   */
  show: (route: Route) => boolean;
}) {
  // The address the page was opened with, or that arrived while there was no workspace to show
  // it in (signed out, circles still loading). Shown once, when the workspace is there.
  const wanted = useRef<Route | null>(routeAt(window.location.hash));
  // Whether the next change of page makes a new history entry or rewrites the current one.
  const next = useRef<'pushState' | 'replaceState'>('replaceState');
  const number = useRef(0);
  // The address last written or taken from the browser, and whether a refused move is being undone.
  const shown = useRef('');
  const undoing = useRef(false);
  // The page came from the browser's history or a link: its heading takes focus.
  const arrived = useRef(false);
  const [round, setRound] = useState(0);
  const target = formatRoute(route),
    ready = route !== null;
  const showLatest = useLatestCallback(show),
    blockedLatest = useLatestCallback(blocked);

  useEffect(() => {
    document.title = title;
  }, [title]);

  // Whoever signs in after a sign-out starts on Overview, whichever way the session ended and
  // whatever page was open: an address this app wrote (its entry carries the app's number) does
  // not outlast the session. A link the person opened while signed out was written by the
  // browser, carries no number, and is kept for after sign-in. This effect stands before the
  // next one, which remembers whatever address is left.
  useEffect(() => {
    if (!signedOut || typeof entryNumber() !== 'number') return;
    wanted.current = null;
    if (window.location.hash && !inviteLink(window.location.hash))
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
  }, [signedOut]);

  useEffect(() => {
    if (!ready) {
      // No workspace: the address is left alone and remembered for when there is one.
      wanted.current = routeAt(window.location.hash);
      shown.current = '';
      next.current = 'replaceState';
      return;
    }
    const first = wanted.current;
    if (first) {
      wanted.current = null;
      next.current = 'replaceState';
      showLatest(first);
      setRound((n) => n + 1);
      return;
    }
    if (inviteLink(window.location.hash)) return;
    const stamped = entryNumber();
    if (typeof stamped === 'number') {
      // After a reload the entry still carries its number.
      if (shown.current === '') number.current = stamped;
    } else if (shown.current !== '') {
      // An entry the browser made itself (an address typed or followed from a link, an
      // invitation link): it comes after the one the app was on, and is taken over.
      number.current += 1;
      next.current = 'replaceState';
    }
    shown.current = target;
    if (window.location.hash !== target) {
      if (next.current === 'pushState') number.current += 1;
      writeEntry(next.current, number.current, target);
    } else if (stamped !== number.current) writeEntry('replaceState', number.current, target);
    next.current = 'pushState';
    if (arrived.current) {
      arrived.current = false;
      window.scrollTo(0, 0);
      document.querySelector<HTMLElement>('main h1[tabindex]')?.focus({ preventScroll: true });
    }
  }, [ready, target, round, showLatest]);

  /**
   * Moves the browser back to the entry the app is on, after a move that was refused. The
   * browser does it a moment later and reports it like any other move; should that report
   * never come, the address is put right after a second so that later moves are not ignored.
   */
  const undoTimer = useRef(0);
  const undo = (steps: number) => {
    undoing.current = true;
    window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => {
      if (!undoing.current) return;
      undoing.current = false;
      next.current = 'replaceState';
      setRound((n) => n + 1);
    }, 1000);
    window.history.go(-steps);
  };
  const moved = useLatestCallback(() => {
    const hash = window.location.hash;
    if (inviteLink(hash)) return;
    if (!ready) {
      wanted.current = parseRoute(hash);
      return;
    }
    if (undoing.current) {
      if (hash === shown.current) undoing.current = false;
      return;
    }
    // The second of the two events a browser sends for one move, or the app's own writing.
    if (hash === shown.current) return;
    const steps = historySteps(entryNumber(), number.current);
    const dialog = openDialog();
    if (dialog || blockedLatest()) {
      // The page stays. The browser has already moved, so it is moved back; an open dialog
      // takes the press as "close", the way Escape does (it asks first if something was typed).
      if (steps) undo(steps);
      else writeEntry('replaceState', number.current, shown.current);
      dialog?.dispatchEvent(new Event('cancel', { cancelable: true }));
      return;
    }
    const arrivedAt = entryNumber();
    const to = parseRoute(hash);
    if (to && showLatest(to)) arrived.current = true;
    else if (typeof arrivedAt !== 'number') {
      // An address that names nothing, typed or followed from a link: the entry the browser
      // made for it is left behind, so that Back still goes to the page before this one.
      undo(1);
      return;
    }
    // An entry of the history that can no longer be shown is rewritten to the page on screen:
    // moving it back would make Back impossible to get past.
    if (typeof arrivedAt === 'number') number.current = arrivedAt;
    shown.current = hash;
    next.current = 'replaceState';
    setRound((n) => n + 1);
  });
  useEffect(() => {
    window.addEventListener('popstate', moved);
    window.addEventListener('hashchange', moved);
    return () => {
      window.removeEventListener('popstate', moved);
      window.removeEventListener('hashchange', moved);
    };
  }, [moved]);

  return {
    /** The care circle of a link that is waiting to be shown; '' for none. */
    wantedCircle: () => (wanted.current?.view === 'page' ? wanted.current.circle : ''),
    /** Drops a waiting link (its circle is not this account's). */
    dropWanted: () => {
      wanted.current = null;
    },
    /** The next change of page rewrites the current history entry instead of adding one. */
    replaceNext: () => {
      next.current = 'replaceState';
    },
  };
}
