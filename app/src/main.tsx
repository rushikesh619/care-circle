import { safeHandler } from './safe-handler';
import { loadDataMode, useDataMode, useWording } from './app-mode-store';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { parseAuthSession, type AuthSession, type User } from './auth-types';
import './styles.css';
import { REFERENCE_WINDOW_MS, shortReference } from './client-log-rules.mts';
import { installCrashCapture, setReportedView } from './logger';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { Vault } from './Vault';
import { Inbox } from './CareModules';
import { CareTimeline } from './Timeline';
import type { EntryTarget } from './timeline-rules.mts';
import { Medications, OfflineDoses } from './Medications';
import type { CareCommand } from './care-common';
import { Handovers } from './Handovers';
import { Privacy } from './Privacy';
import { clearAllDrafts } from './checklist-drafts.mts';
import { Identity } from './Identity';
import { CreateCircle } from './CreateCircle';
import { StartChecklist } from './StartChecklist';
import { Today, TodayLinks } from './Today';
import { todayLine, type TodayTarget } from './today-rules.mts';
import { startFacts, type StartItemId } from './first-run-rules.mts';
import { Settings } from './Settings';
import { SavedPlaces } from './SavedPlaces';
import { AppHeader } from './AppHeader';
import { NotificationBell } from './NotificationBell';
import { EmergencyView, type EmergencySource } from './EmergencyView';
import { EmergencySummary } from './EmergencySummary';
import {
  cardFromSnapshot,
  detailsFromSnapshot,
  formatSynced,
  signedOutNotice,
  type EmergencyDetails,
} from './emergency-card-rules.mts';
import { useEmergencyCards } from './use-emergency-cards';
import { registerOfflineShell } from './offline-shell';
import { clearPictures, setPictureLoader } from './picture-store';
import { startTheme } from './theme';
import { MyDay } from './MyDay';
import { pageHeading, simpleLabels, simplePages } from './simple-view-rules.mts';
import { useSimpleView } from './use-simple-view';
import { useConfirm } from './ui/Dialog';
import { routeError } from './ui/error-sink.mts';
import { Icon } from './ui/Icon';
import { headerBlocked, type SettingsSection } from './shell-rules.mts';
import { pageTitle, routeFor, type Route } from './route-rules.mts';
import { usePageAddress } from './use-page-address';
import { WorkspaceNav } from './WorkspaceNav';
import { WAITING_LIMIT } from './nav-rules.mts';
import { SyncChip, SyncDrawer } from './SyncStatus';
import { describeChange, HELD_TITLE, syncState } from './sync-rules.mts';
import { enumLabel } from './list-query.mts';
import { RedeemInvite, GroupProfile, OfflineTeam } from './Groups';
import { Team } from './Team';
import {
  connectionFailure,
  isConnectionFailure,
  isHealthy,
  offlineSnapshotUsable,
  offlineTab,
  SlowServerError,
  syncAge,
} from './offline-rules.mts';
import { Toasts, StepUp, type Toast } from './Feedback';
import { AuthLayout } from './AuthLayout';
import { Brand, Loader } from './Brand';
import { GetStarted, WaitingForApproval } from './GetStarted';
import { loadJoinWaiting, saveJoinWaiting, saveLinkInvite, takeLinkInvite } from './join-rules.mts';
import {
  sessionIdentity,
  selectGroup,
  isRevokedGroup,
  isSessionError,
  isSessionExpiry,
} from './session-rules.mjs';
import type { Dose, Group, Notification, Snapshot } from './api-types';
import {
  announceSynced,
  countOtherAccounts,
  enqueueDose,
  listQueued,
  onQueueMessage,
  removeOtherAccounts,
  removeQueued,
  updateQueued,
  withReplayLock,
} from './dose-queue.mts';
import {
  doseCommand,
  expiredEntry,
  otherAccountQuestion,
  replayFailure,
  replayOrder,
  revokedNotice,
  type DoseAck,
  type QueuedDose,
} from './dose-queue-rules.mts';
import { human, isRecord, parseResponse, tokenClaims } from './api-response';
import type { NotificationTarget } from './notification-text.mts';
import { RECOVERY_WARNING_AT } from './account-rules.mts';
import { useLatestCallback } from './use-latest-callback';
import { syncRevision } from './sync-status.mts';
import { todayIn } from './sos-rules.mts';
import { consentLine } from './onboarding-rules.mts';
import { checklistCommand, journalIdentity } from './retry-journal-rules.mts';
import { recoverRetry, saveRetry, removeRetry, markRetryReview } from './retry-journal.mts';
class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    /** The id the server gave the failed request; its log line carries the same id. */
    public requestId = '',
  ) {
    super(code);
    this.name = 'ApiError';
  }
}
// The last request the server failed (5xx). The error message shown right after it carries the
// request's short reference, so the person can quote it and its log line can be found.
let lastServerFailure = { requestId: '', at: 0 };
function takeFailureReference(): string {
  const { requestId, at } = lastServerFailure;
  lastServerFailure = { requestId: '', at: 0 };
  return Date.now() - at <= REFERENCE_WINDOW_MS ? shortReference(requestId) : '';
}
/** Whether the server's own health check answers within 5 seconds. */
async function serverAnswers(): Promise<boolean> {
  try {
    const r = await fetch('/health/live', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    return r.ok && isHealthy(await r.json().catch(() => null));
  } catch {
    return false;
  }
}
async function api(token: string, path: string, options: RequestInit = {}): Promise<unknown> {
  const res = await fetch('/api/v2' + path, {
    ...options,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
    cache: 'no-store',
    credentials: 'same-origin',
    signal: options.signal ?? AbortSignal.timeout(15000),
  }).catch((e: unknown) => {
    throw connectionFailure(e);
  });
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => ({}));
    const code =
      isRecord(body) && isRecord(body.error) && typeof body.error.code === 'string'
        ? body.error.code
        : 'REQUEST_FAILED';
    const requestId =
      isRecord(body) && isRecord(body.error) && typeof body.error.requestId === 'string'
        ? body.error.requestId
        : (res.headers.get('X-Request-Id') ?? '');
    if (res.status >= 500) lastServerFailure = { requestId, at: Date.now() };
    throw new ApiError(res.status, code, requestId);
  }
  if (res.status === 204) return null;
  if (path.endsWith('/content') && path.startsWith('/documents/')) return res.blob();
  const raw = await res.text();
  const value: unknown = raw ? JSON.parse(raw) : null;
  return value;
}
const name = human;
/** Said when an address names a care circle this account is not in (any more). */
const CIRCLE_NOT_AVAILABLE = 'That care circle is not available to this account.';
/** Changes made on the Team page: members, invitations, join requests, admin transfer, leaving. */
const teamChange = /^\/groups\/[^/]+\/(members|invites|redemptions|transfer-admin|leave)(\/|$)/;
/**
 * The invitation code waiting in this tab: taken out of the address if the page was opened
 * from an invitation link, otherwise whatever an earlier link left (join-rules.mts).
 */
const readLinkInvite = () =>
  takeLinkInvite({
    hash: window.location.hash,
    clearHash: () =>
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      ),
  });
function App() {
  const copy = useWording();
  const [token, setToken] = useState(''),
    [account, setAccount] = useState<User | null>(null),
    [restoring, setRestoring] = useState(true),
    [onboard, setOnboard] = useState(false),
    [joining, setJoining] = useState(false),
    // The Settings page and the section it shows.
    [settings, setSettings] = useState(false),
    [section, setSection] = useState<SettingsSection>('Profile'),
    // After a recovery-code sign-in, Account security opens with the replacement started.
    [replaceFirst, setReplaceFirst] = useState(false),
    // Id of the care circle whose Emergency view is open ('' when closed), and a request from
    // that view to open the profile editor.
    [emergency, setEmergency] = useState(''),
    [profileRequest, setProfileRequest] = useState(false),
    // "Getting started" asked for a new medicine or handover: its screen opens on the form.
    [startCreate, setStartCreate] = useState<'' | 'medicine' | 'handover' | 'invite'>(''),
    // The page started without a session because the server could not be reached.
    [startedOffline, setStartedOffline] = useState(false),
    // The server said the last session ran out (and was not withdrawn): saved details stay.
    [sessionRanOut, setSessionRanOut] = useState(false),
    [restoreAttempt, setRestoreAttempt] = useState(0),
    [privacyRevision, setPrivacyRevision] = useState(0),
    [firstChoice, setFirstChoice] = useState<'create' | 'join' | null>(null),
    // A join request sent from this tab is waiting for an administrator's answer.
    [joinWaiting, setJoinWaiting] = useState(false),
    // The code of an invitation link opened in this tab and not used yet (join-rules.mts).
    [linkInvite, setLinkInvite] = useState(readLinkInvite),
    // Counts links as they arrive, so the join form starts afresh for each one.
    [linkSeq, setLinkSeq] = useState(0),
    [linkOffered, setLinkOffered] = useState(''),
    [groups, setGroups] = useState<Group[]>([]),
    [gid, setGid] = useState(''),
    [snap, setSnap] = useState<Snapshot | null>(null),
    [tab, setTab] = useState('Overview'),
    // Unread notifications for the header bell, and a handover opened from a notification.
    [unread, setUnread] = useState(0),
    // Join requests waiting for this administrator's answer, for the count on Team in the menu.
    [waitingRequests, setWaitingRequests] = useState(0),
    [focusRecord, setFocusRecord] = useState(''),
    // That handover was opened by its address (a link, Back or a reload), not from the bell.
    [focusFromLink, setFocusFromLink] = useState(false),
    [toasts, setToasts] = useState<Toast[]>([]),
    [stepUpOpen, setStepUpOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [online, setOnline] = useState(navigator.onLine);
  const offlineRef = useRef(!navigator.onLine);
  // Offline dose actions of the signed-in account (Phase 4b), and a guard against two replays.
  const [queue, setQueue] = useState<QueuedDose[]>([]);
  const replaying = useRef(false);
  const [pending, setPending] = useState<CareCommand | null>(null);
  const [needsReview, setNeedsReview] = useState(false);
  // Sync is a chip in the header that opens a drawer. `held` is set when a change could not be
  // confirmed (or was refused): the page is paused and the drawer opens by itself.
  const [syncOpen, setSyncOpen] = useState(false),
    [held, setHeld] = useState(false);
  function holdForSync() {
    setHeld(true);
    setSyncOpen(true);
  }
  const generation = useRef(0),
    lock = useRef(false),
    current = useRef({ token: '', gid: '' }),
    refreshFlight = useRef<Promise<AuthSession> | null>(null),
    stepFlight = useRef<{
      promise: Promise<void>;
      resolve: () => void;
      reject: (e: Error) => void;
    } | null>(null),
    fixtureMode = useRef(false),
    // A checklist request saved before the page closed is looked up when a session starts. The
    // look-up stays due until a circle load has applied its result: a load that overtakes the
    // first one (the window gains focus, another tab signals a change) must not skip it, or the
    // unconfirmed request would stay on the device with nothing on screen about it.
    retryLookupDue = useRef(false);
  // The open page has an address: a reload, Back and a link come back to it (route-rules.mts).
  const route = routeFor({
    signedIn: !!token,
    circle: gid,
    settings,
    section,
    creating: onboard,
    joining,
    page: tab,
    record: focusRecord,
  });
  const address = usePageAddress({
    route,
    // Signed out for certain: not while the session is still being looked for, and not when
    // the server could not be asked at start (the session may still stand).
    signedOut: !token && !restoring && !startedOffline,
    title: pageTitle(route, copy.documentTitle),
    blocked: () => lock.current || busy || !!pending,
    show: showRoute,
  });
  // Emergency details kept on this device (docs/04, "Emergency details kept on this device").
  // If another tab erased them all, this tab asks the server whether its own session still
  // stands: a refusal ends it here too, and a session that stands stores its copy again.
  const deviceCards = useEmergencyCards(
    useLatestCallback(() => {
      if (current.current.token && !fixtureMode.current && navigator.onLine)
        void reloadGroups('', false);
    }),
  );
  const fmt = (v: unknown) =>
    typeof v === 'string' || typeof v === 'number' || v instanceof Date
      ? new Date(v).toLocaleString('en-IN', {
          timeZone: snap?.group.timezone || 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : 'Unknown';
  // A problem report says which view was open; the name of a tab, never anything in it.
  const reportedView = !token ? 'sign_in' : settings ? 'settings' : tab;
  useEffect(() => setReportedView(reportedView), [reportedView]);
  const dismiss = useCallback((id: string) => setToasts((x) => x.filter((t) => t.id !== id)), []);
  const { confirm, dialog: confirmDialog } = useConfirm();
  function toast(kind: Toast['kind'], message: string) {
    if (!message) return;
    // While a form dialog is open the page is inert under it: the dialog shows the error.
    if (kind === 'error' && routeError(message)) return;
    const reference = kind === 'error' ? takeFailureReference() : '';
    const next: Toast = { id: crypto.randomUUID(), kind, message };
    if (reference) next.reference = reference;
    setToasts((x) => [...x.filter((t) => t.message !== message), next].slice(-4));
  }
  const setError = (s: string) => {
    if (s) toast('error', s);
  };
  function cancelStepUp() {
    const pending = stepFlight.current;
    stepFlight.current = null;
    setStepUpOpen(false);
    pending?.reject(new ApiError(403, 'MFA_CONFIRMATION_CANCELLED'));
  }
  /**
   * Ends the session on this device. `ranOut`: the server said the session expired and was not
   * withdrawn, so the saved emergency details stay for the sign-in screen. In every other case
   * (signed out, withdrawn, unknown to the server) nothing stays on this device.
   */
  function clear(ranOut = false) {
    setQueue([]);
    if (!ranOut) void deviceCards.eraseAll();
    setSessionRanOut(ranOut);
    const identity = sessionIdentity(current.current.token);
    if (journalIdentity(identity) && !fixtureMode.current)
      void removeRetry(identity).catch(() => {});
    generation.current++;
    cancelStepUp();
    current.current = { token: '', gid: '' };
    fixtureMode.current = false;
    retryLookupDue.current = false;
    setToken('');
    setGroups([]);
    setGid('');
    setSnap(null);
    setPending(null);
    setNeedsReview(false);
    setUnread(0);
    setFocusRecord('');
    // Whoever signs in next starts on Overview, whatever page was open (owner decision,
    // 27 Dec 2026); use-page-address.ts takes the page's address out of the address bar.
    setTab('Overview');
    setAccount(null);
    setOnboard(false);
    setJoining(false);
    setSettings(false);
    setReplaceFirst(false);
    setProfileRequest(false);
    setFirstChoice(null);
  }
  function authRefresh(): Promise<AuthSession> {
    if (refreshFlight.current) return refreshFlight.current;
    const run = async () => {
      try {
        return parseAuthSession(await api('', '/auth/refresh', { method: 'POST' }));
      } catch (e) {
        if (e instanceof ApiError && e.code === 'REFRESH_IN_PROGRESS') {
          await new Promise((r) => setTimeout(r, 1000));
          return parseAuthSession(await api('', '/auth/refresh', { method: 'POST' }));
        }
        throw e;
      }
    };
    const flight = navigator.locks
      ? navigator.locks.request('carecircle-auth-refresh', run).then(parseAuthSession)
      : run();
    refreshFlight.current = flight;
    void flight
      .finally(() => {
        if (refreshFlight.current === flight) refreshFlight.current = null;
      })
      .catch(() => {});
    return flight;
  }
  async function renewSession(original: string) {
    const identity = sessionIdentity(original);
    if (!identity || fixtureMode.current) {
      clear();
      toast('error', 'Your session has expired. Sign in again.');
      throw new ApiError(401, 'SESSION_REVOKED');
    }
    try {
      const a = await authRefresh();
      if (sessionIdentity(current.current.token) !== identity)
        throw new Error('Session changed. Please sign in again.');
      if (sessionIdentity(a.accessToken) !== identity) {
        clear();
        toast('error', 'Session changed in another browser tab. Sign in again.');
        throw new ApiError(401, 'SESSION_REVOKED');
      }
      current.current = { ...current.current, token: a.accessToken };
      setToken(a.accessToken);
      setAccount(a.user);
      return a.accessToken;
    } catch (e) {
      if (isSessionError(e) && sessionIdentity(current.current.token) === identity) {
        clear(isSessionExpiry(e));
        toast('error', 'Your session has expired. Please sign in again.');
      }
      throw e;
    }
  }
  async function authenticated(path: string, options: RequestInit = {}) {
    let t = current.current.token;
    const identity = sessionIdentity(t);
    if (!identity) throw new ApiError(401, 'SESSION_REVOKED');
    try {
      return await api(t, path, options);
    } catch (e) {
      if (!isSessionError(e)) throw e;
      if (sessionIdentity(current.current.token) !== identity) throw e;
      t = current.current.token !== t ? current.current.token : await renewSession(t);
      try {
        return await api(t, path, options);
      } catch (second) {
        if (isSessionError(second) && sessionIdentity(current.current.token) === identity) {
          clear(isSessionExpiry(second));
          toast('error', 'Your session has expired. Please sign in again.');
        }
        throw second;
      }
    }
  }
  function requireStepUp() {
    if (stepFlight.current) return stepFlight.current.promise;
    let resolve!: () => void, reject!: (e: Error) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    stepFlight.current = { promise, resolve, reject };
    setStepUpOpen(true);
    return promise;
  }
  async function verifyStepUp(code: string, recovery: boolean) {
    await authenticated('/auth/mfa/step-up', {
      method: 'POST',
      body: JSON.stringify(recovery ? { recoveryCode: code } : { code }),
    });
    const step = stepFlight.current;
    stepFlight.current = null;
    setStepUpOpen(false);
    step?.resolve();
    toast(
      'success',
      recovery
        ? 'Confirmed with a recovery code; it cannot be used again. Replace your authenticator in Settings under Account security.'
        : 'Authenticator confirmed.',
    );
  }
  async function request(path: string, o: RequestInit = {}, interactive = true) {
    const identity = sessionIdentity(current.current.token),
      originalGroup = current.current.gid;
    let result: unknown;
    try {
      result = await authenticated(path, o);
    } catch (e) {
      if (isConnectionFailure(e)) {
        // A slow answer is not a lost connection: go offline only if the server is unreachable.
        if (await serverAnswers()) throw new SlowServerError();
        goOffline();
      }
      if (
        !(
          interactive &&
          e instanceof ApiError &&
          e.status === 403 &&
          e.code === 'MFA_REQUIRED' &&
          (path.startsWith('/groups') ||
            path.startsWith('/documents/') ||
            path.startsWith('/upload-sessions/') ||
            path === '/auth/password' ||
            path === '/auth/mfa/recovery-codes' ||
            path === '/auth/mfa/enroll' ||
            path === '/auth/mfa/confirm')
        )
      )
        throw e;
      await requireStepUp();
      if (sessionIdentity(current.current.token) !== identity)
        throw new ApiError(401, 'SESSION_REVOKED');
      result = await authenticated(path, o);
    }
    if (
      path.startsWith('/documents/') &&
      path.endsWith('/content') &&
      (sessionIdentity(current.current.token) !== identity || current.current.gid !== originalGroup)
    )
      throw new ApiError(403, 'DOCUMENT_CONTEXT_CHANGED');
    if (
      o.method &&
      o.method !== 'GET' &&
      !path.startsWith('/auth/refresh') &&
      !path.endsWith('/mfa/enroll') &&
      !path.endsWith('/presign-upload') &&
      !path.endsWith('/validate') &&
      // Searching for a place saves nothing.
      !path.includes('/place-search/') &&
      // Marking one notification, or one handover's updates, as read needs no message.
      !(path.startsWith('/notifications/') && path !== '/notifications/read-all') &&
      // The Team page says what happened itself, naming the person.
      !teamChange.test(path)
    ) {
      // A saved place says what happened to it.
      const placeNote = path.endsWith('/saved-places')
        ? 'Place saved for the circle.'
        : !path.startsWith('/saved-places/')
          ? ''
          : path.endsWith('/remove')
            ? 'Saved place removed.'
            : 'Saved place changed.';
      const msg = path.endsWith('/documents')
        ? 'Document saved successfully.'
        : path.endsWith('/sharing')
          ? 'Document sharing updated.'
          : path.endsWith('/restore')
            ? 'Document restored.'
            : path.endsWith('/confirm') && path.includes('/emergency-contacts/')
              ? 'Test contact confirmed.'
              : path === '/invites/accept'
                ? (isRecord(result) && result.status) === 'APPROVED'
                  ? 'Invitation accepted.'
                  : (isRecord(result) && result.status) === 'PENDING_APPROVAL'
                    ? 'Join request submitted.'
                    : 'Join request reviewed.'
                : path === '/groups'
                  ? 'Care circle created.'
                  : path.endsWith('/mfa/confirm')
                    ? 'Authenticator confirmed.'
                    : path === '/auth/password'
                      ? 'Password changed.'
                      : path === '/account/profile'
                        ? 'Name updated.'
                        : path === '/account/picture'
                          ? o.method === 'DELETE'
                            ? 'Profile picture removed.'
                            : 'Profile picture saved.'
                          : path === '/auth/mfa/recovery-codes'
                            ? 'New recovery codes generated. Save them now.'
                            : path === '/auth/mfa/recovery-codes/email'
                              ? 'Recovery codes sent to your email.'
                              : o.method === 'DELETE'
                                ? 'Removed successfully.'
                                : 'Changes saved successfully.';
      toast(
        'success',
        path === '/notifications/read-all' ? 'All notifications marked as read.' : placeNote || msg,
      );
    }
    return result;
  }
  async function loadSnapshot(g: string, allowRecovery = true, interactive = false) {
    const identity = sessionIdentity(current.current.token);
    if (!g || !identity || !navigator.onLine || current.current.gid !== g) return;
    const seq = ++generation.current;
    try {
      const next = parseResponse(
        'Snapshot',
        await request('/groups/' + g + '/snapshot', {}, interactive),
      );
      if (
        seq === generation.current &&
        sessionIdentity(current.current.token) === identity &&
        current.current.gid === g &&
        navigator.onLine
      )
        setSnap(next);
    } catch (e) {
      if (
        seq !== generation.current ||
        sessionIdentity(current.current.token) !== identity ||
        current.current.gid !== g ||
        !navigator.onLine ||
        // Unreachable server: keep the snapshot for the offline view (goOffline already ran).
        isConnectionFailure(e)
      )
        return;
      if (e instanceof SlowServerError) {
        // Reachable but slow: keep the records on screen; say so only when the user asked.
        if (interactive) setError('Snapshot not refreshed. ' + e.message);
        return;
      }
      setSnap(null);
      if (allowRecovery && (isRevokedGroup(e) || (e instanceof ApiError && e.status === 404))) {
        setGroups((xs) => xs.filter((x) => x.id !== g));
        current.current = { ...current.current, gid: '' };
        setGid('');
        if (journalIdentity(identity) && !fixtureMode.current)
          await removeRetry(identity).catch(() => {});
        setPending(null);
        setNeedsReview(false);
        toast('info', 'Access to this care circle changed. Selecting another authorized circle.');
        await reloadGroups(g, false);
      } else if (e instanceof ApiError && e.code === 'MFA_REQUIRED') {
        setError('Authenticator confirmation is required. Select Refresh to continue.');
      } else if (!isSessionError(e))
        setError(
          'Snapshot unavailable. ' +
            (e instanceof Error
              ? e.message.replaceAll('_', ' ')
              : 'Reconnect before recording actions.'),
        );
    }
  }
  async function refresh(_t = token, g = gid) {
    return loadSnapshot(g, true, true);
  }
  /**
   * Reads the account's care circles and opens one. `prefer`: a circle to open if it is among
   * them (one just joined), in place of the one that is open.
   */
  async function reloadGroups(excluded = '', interactive = true, prefer = '') {
    const identity = sessionIdentity(current.current.token);
    if (!identity || !navigator.onLine) return;
    const seq = ++generation.current;
    try {
      const list = parseResponse('GroupPage', await request('/groups', {}, interactive));
      if (
        seq !== generation.current ||
        sessionIdentity(current.current.token) !== identity ||
        !navigator.onLine
      )
        return;
      const items = list.items.filter((x) => x.id !== excluded);
      const old = current.current.gid;
      let restored: CareCommand | null = null,
        expired = false;
      if (retryLookupDue.current && journalIdentity(identity) && !fixtureMode.current) {
        try {
          const result = await recoverRetry(identity);
          if (
            seq !== generation.current ||
            sessionIdentity(current.current.token) !== identity ||
            !navigator.onLine
          )
            return;
          if (result.discardedOther)
            toast('info', 'A previous session request was removed. Review authoritative records.');
          if (result.saved) {
            if (items.some((x) => x.id === result.saved?.command.group)) {
              restored = result.saved.command;
              expired = result.saved.expired || result.saved.review;
            } else {
              await removeRetry(identity, result.saved.command.key);
              toast(
                'info',
                'A saved request lost access. Review authorized records; it was not replayed.',
              );
            }
          }
        } catch {
          setError(
            'Saved retry storage unavailable. Review current records before recording another checklist action.',
          );
        }
      }
      if (
        seq !== generation.current ||
        sessionIdentity(current.current.token) !== identity ||
        !navigator.onLine
      )
        return;
      // This load shows the saved request, if there is one: later loads have nothing to look up.
      retryLookupDue.current = false;
      // The address the app was opened with names a circle: that one opens first.
      const linked = address.wantedCircle();
      if (linked && !items.some((x) => x.id === linked)) {
        address.dropWanted();
        toast('info', CIRCLE_NOT_AVAILABLE);
      }
      const preferred = items.some((x) => x.id === prefer) ? prefer : '';
      const g = selectGroup(items, restored?.group ?? (preferred || old || linked));
      setGroups(items);
      // Emergency details of circles this account no longer belongs to leave the device. Only
      // when the whole list is known: a longer list must not erase the circles of its later pages.
      if (!fixtureMode.current && !list.nextCursor)
        void deviceCards.keepOnly(
          identity.split(':')[0],
          items.map((x) => x.id),
        );
      if (g !== old) {
        setSnap(null);
        setPending(null);
        setGid(g);
        current.current = { ...current.current, gid: g };
        setJoining(false);
        setOnboard(!g);
        setSettings(false);
        setFirstChoice(null);
      }
      if (restored) {
        setPending(restored);
        setNeedsReview(expired);
        holdForSync();
      }
      if (g) await loadSnapshot(g, false, interactive);
      else {
        setOnboard(true);
        setJoining(false);
        setSnap(null);
      }
    } catch (e) {
      if (seq === generation.current && sessionIdentity(current.current.token) === identity)
        setError(
          e instanceof Error ? e.message.replaceAll('_', ' ') : 'Unable to reload care circles',
        );
    }
  }
  async function openSession(t: string, user: User | null) {
    // Fixture input is not trusted until the backend accepts it.
    if (!user) await api(t, '/groups');
    generation.current++;
    fixtureMode.current = !user;
    current.current = { token: t, gid: '' };
    setToken(t);
    setAccount(user);
    setGroups([]);
    setGid('');
    setSnap(null);
    setOnboard(false);
    setJoining(false);
    setSettings(false);
    setReplaceFirst(false);
    setFirstChoice(null);
    setStartedOffline(false);
    setSessionRanOut(false);
    // Emergency details another account left on this device are erased before anything loads.
    void (user ? deviceCards.keepOnly(user.id) : deviceCards.eraseAll());
    if (!(await settleOtherAccounts())) return;
    retryLookupDue.current = true;
    await reloadGroups('', true);
    await loadQueue();
    void replayQueue();
  }
  /**
   * Account switch: offline actions another account left on this device are never sent by this
   * one. This account's user either deletes them or signs out so the other account can send them.
   * Returns false when the user chose to sign out.
   */
  async function settleOtherAccounts() {
    const owner = queueOwner();
    if (!owner) return true;
    const others = await countOtherAccounts(owner).catch(() => 0);
    if (!others) return true;
    if (window.confirm(otherAccountQuestion(others))) {
      await removeOtherAccounts(owner).catch(() =>
        setError('Offline actions of another account could not be removed from this device.'),
      );
      return true;
    }
    try {
      await authenticated('/auth/logout', { method: 'POST' });
    } catch {
      // The session ends locally either way; the server session expires on its own.
    }
    clear();
    toast('info', 'Signed out. The other account can now sign in and send its offline actions.');
    return false;
  }
  const restoreSession = useLatestCallback(async () => {
    const a = await authRefresh();
    return a;
  });
  const openLatestSession = useLatestCallback(openSession);
  /**
   * The page started and no session could be restored. If the server said the session ran out,
   * or could not be asked, the saved emergency details stay and are offered on the sign-in
   * screen. Any other refusal erases whatever an earlier session kept on this device.
   */
  const startWithoutSession = useLatestCallback(async (e: unknown) => {
    const ranOut = isSessionExpiry(e);
    setSessionRanOut(ranOut);
    if (isSessionError(e) && !ranOut) {
      setStartedOffline(false);
      await deviceCards.eraseAll();
      return;
    }
    setStartedOffline(!ranOut && isConnectionFailure(e));
    await deviceCards.reload();
  });
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        let a: AuthSession;
        try {
          a = await restoreSession();
        } catch (e) {
          // No active refresh session: show the sign-in screen.
          if (active) await startWithoutSession(e);
          return;
        }
        if (active) await openLatestSession(a.accessToken, a.user);
      } catch {
        // The session is open; whatever failed to load reports itself on the page.
      } finally {
        if (active) setRestoring(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [restoreSession, openLatestSession, startWithoutSession, restoreAttempt]);
  // Started with no connection: once the server answers again, the session is restored without
  // a reload (a page opened from the offline shell would otherwise stay on the sign-in screen).
  useEffect(() => {
    if (!startedOffline || token) return;
    let active = true;
    const check = () => {
      if (!navigator.onLine) return;
      void serverAnswers().then((ok) => {
        if (active && ok) setRestoreAttempt((n) => n + 1);
      });
    };
    const timer = window.setInterval(check, 10000);
    window.addEventListener('online', check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('online', check);
    };
  }, [startedOffline, token]);
  async function signOut(all = false) {
    if (lock.current || pending) return;
    const owner = queueOwner(),
      unsynced = queue.length;
    if (all) {
      const agreed = await confirm({
        title: 'Sign out of all devices?',
        message:
          'Every phone, tablet and computer signed in to this account will be signed out, including this one.',
        confirmLabel: 'Sign out everywhere',
        tone: 'danger',
      });
      if (!agreed) return;
    }
    if (unsynced) {
      const agreed = await confirm({
        title: 'Sign out and delete unsent actions?',
        message:
          (unsynced === 1
            ? '1 offline dose action has not been sent.'
            : unsynced + ' offline dose actions have not been sent.') +
          ' Signing out deletes them from this device.',
        confirmLabel: 'Sign out anyway',
        tone: 'danger',
      });
      if (!agreed) return;
    }
    // Something else may have started while the question was open.
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await authenticated(all ? '/auth/logout-all' : '/auth/logout', { method: 'POST' });
      if (owner)
        for (const q of await listQueued(owner).catch(() => [])) await removeQueued(owner, q.key);
      clearAllDrafts();
      clear();
      toast('success', all ? 'All sessions signed out.' : 'Signed out successfully.');
    } catch (e) {
      if (!isSessionError(e)) setError('Server logout was not confirmed. Reconnect and retry.');
      else {
        // The session had already ended. Signing out still leaves nothing on this device, even
        // when the server would have let the saved emergency details stay.
        setSessionRanOut(false);
        await deviceCards.eraseAll();
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  /** Makes `g` the open care circle and loads its records. Callers decide whether they may. */
  function enterGroup(g: string) {
    generation.current++;
    setSnap(null);
    setGid(g);
    current.current = { ...current.current, gid: g };
    setFocusRecord('');
    setOnboard(false);
    setJoining(false);
    setSettings(false);
    void loadSnapshot(g, true, true);
  }
  function switchGroup(g: string) {
    if (pending || busy) return;
    enterGroup(g);
    setTab('Overview');
  }
  function navigate(t: string) {
    if (busy || pending || !token) return;
    if (!gid) return;
    closePanels();
    setFocusRecord('');
    setTab(t);
  }
  /**
   * Shows the page an address names: the one the app was opened with, a link, or an entry of
   * the browser's history. It declines what cannot be shown now; the address then follows the
   * page that is on screen.
   */
  function showRoute(to: Route): boolean {
    if (!current.current.token) return false;
    // While a change is held only its own circle can be shown (after a reload, the page the
    // change was made on); the browser's Back and links are refused before they get here.
    if (pending && (to.view !== 'page' || to.circle !== current.current.gid)) return false;
    if (to.view !== 'page') {
      // Settings and the create and join views need a connection and a signed-in account.
      if (!online || !account) return false;
      openPanel(to.view);
      if (to.view === 'settings') setSection(to.section);
      return true;
    }
    if (to.circle !== current.current.gid) {
      // Another circle's records cannot be fetched offline.
      if (!online) return false;
      if (!groups.some((g) => g.id === to.circle)) {
        toast('info', CIRCLE_NOT_AVAILABLE);
        return false;
      }
      enterGroup(to.circle);
    } else closePanels();
    setFocusRecord(to.record ?? '');
    setFocusFromLink(!!to.record);
    setTab(to.page);
    return true;
  }
  /** Leaves Settings and the create or join views and shows the care workspace again. */
  function closePanels() {
    setJoining(false);
    setOnboard(false);
    setSettings(false);
    setReplaceFirst(false);
  }
  /** Shows one full-page view in place of the workspace tabs. */
  function openPanel(kind: 'create' | 'join' | 'settings') {
    setOnboard(kind === 'create');
    setJoining(kind === 'join');
    setSettings(kind === 'settings');
    setReplaceFirst(false);
    if (kind === 'settings') setSection('Profile');
  }
  /**
   * "Add now" in the Emergency view: closes it and opens the profile editor on Overview. Like
   * SOS itself it only changes what is on screen, so it is not held back by a running save.
   */
  function addEmergencyDetails() {
    setEmergency('');
    closePanels();
    setFocusRecord('');
    setTab('Overview');
    setProfileRequest(true);
  }
  /** Goes to the page, or the one handover, that a line of the Today page is about. */
  function openFromToday(target: TodayTarget) {
    if (busy || pending || !token) return;
    const task = target.page === 'Handovers' ? (target.taskId ?? '') : '';
    setFocusRecord(task);
    setFocusFromLink(!!task);
    setTab(target.page);
  }
  /** Goes from a timeline entry to the record it is about, or to that record's page. */
  function openFromTimeline(target: EntryTarget) {
    if (busy || pending || !token) return;
    setFocusRecord(target.record ?? '');
    setFocusFromLink(!!target.record);
    setTab(target.page);
  }
  /** Puts away the record shown on its own on Handovers, Medications or the Vault. */
  function closeFocus(gone?: boolean) {
    // A record that cannot be read is not left in the browser's history: going back would
    // only land on it again.
    if (gone) address.replaceNext();
    setFocusRecord('');
  }
  /** Goes to where an item of the "Getting started" list is done. */
  function startAct(item: StartItemId) {
    if (item === 'contacts') return setProfileRequest(true);
    setFocusRecord('');
    setStartCreate(item);
    if (item === 'invite') return setTab('Team');
    setTab(item === 'medicine' ? 'Medications' : 'Handovers');
  }
  /**
   * Goes to the record a notification is about, in another care circle if need be. The inbox
   * calls this right after marking the notification read, before this component has rendered
   * again, so it checks the live lock and session and not the busy state of an older render.
   */
  function openNotification(n: Notification, target: NotificationTarget) {
    if (lock.current || !current.current.token) return;
    if (n.groupId !== current.current.gid) {
      if (!groups.some((g) => g.id === n.groupId)) {
        toast('info', 'That care circle is no longer available to you.');
        return;
      }
      enterGroup(n.groupId);
    }
    setJoining(false);
    setOnboard(false);
    setSettings(false);
    setFocusRecord(target.taskId ?? '');
    setFocusFromLink(false);
    setTab(target.tab);
  }
  // Unread notifications for the header bell. Best effort: on failure the last count stays.
  const loadUnread = useLatestCallback(async () => {
    const identity = sessionIdentity(current.current.token);
    if (!identity || offlineRef.current || !navigator.onLine) return;
    try {
      const counted = parseResponse(
        'NotificationUnreadCount',
        await request('/notifications/unread-count', {}, false),
      );
      if (sessionIdentity(current.current.token) === identity) setUnread(counted.count);
    } catch {
      // The inbox itself still shows what is unread.
    }
  });
  // Counted again whenever a fresh snapshot arrives, which also follows other people's changes.
  const snapshotTime = snap?.serverTime;
  useEffect(() => {
    if (token && online && snapshotTime) void loadUnread();
  }, [token, online, snapshotTime, loadUnread]);
  // Profile pictures are asked for by the person signed in and forgotten when they sign out.
  const loadPicture = useLatestCallback(async (userId: string) => {
    if (offlineRef.current || !navigator.onLine) throw new Error('OFFLINE');
    return parseResponse(
      'ProfilePicture',
      await request('/users/' + userId + '/picture', {}, false),
    );
  });
  const pictureViewer = token ? (account?.id ?? '') : '';
  useEffect(() => {
    if (!pictureViewer) return;
    setPictureLoader(loadPicture);
    return () => {
      setPictureLoader(null);
      clearPictures();
    };
  }, [pictureViewer, loadPicture]);
  // Join requests waiting in the open circle, for its administrator. Best effort, like the
  // unread count: on failure the menu shows no count and Team itself still lists them.
  const loadWaitingRequests = useLatestCallback(async (group: string) => {
    const identity = sessionIdentity(current.current.token);
    if (!identity || offlineRef.current || !navigator.onLine) return;
    try {
      const page = parseResponse(
        'AdminRedemptionPage',
        await request(
          '/groups/' + group + '/redemptions?limit=' + WAITING_LIMIT + '&status=PENDING_APPROVAL',
          {},
          false,
        ),
      );
      if (sessionIdentity(current.current.token) === identity && current.current.gid === group)
        setWaitingRequests(page.items.length);
    } catch {
      if (current.current.gid === group) setWaitingRequests(0);
    }
  });
  // Counted with every fresh snapshot and whenever the unread count moves: a new request
  // arrives as a notification, and an answer given on Team reloads the circle.
  const administers = snap?.group.id === gid && snap?.group.role === 'PRIMARY_ADMIN';
  useEffect(() => {
    if (token && online && gid && administers && snapshotTime) void loadWaitingRequests(gid);
    else setWaitingRequests(0);
  }, [token, online, gid, administers, snapshotTime, unread, loadWaitingRequests]);
  const reloadLatest = useLatestCallback(reloadGroups);
  const snapshotLatest = useLatestCallback(loadSnapshot);
  const errorLatest = useLatestCallback(setError);
  const clearLatest = useLatestCallback(clear);
  const renewLatest = useLatestCallback(renewSession);
  // Offline is entered from the browser's offline event or from a request that could not reach
  // the server (the browser often still reports "online" when Wi-Fi stays up without internet).
  const goOffline = useLatestCallback(() => {
    if (offlineRef.current) return;
    offlineRef.current = true;
    setOnline(false);
    // Drop in-flight loads; keep the last authorized snapshot for the read-only offline view.
    generation.current++;
    toast(
      'info',
      'You are offline. Showing the last synced records, read-only. Reconnect to record actions.',
    );
  });
  const goOnline = useLatestCallback(() => {
    if (!offlineRef.current) return;
    offlineRef.current = false;
    setOnline(true);
    const c = current.current;
    if (c.token) void reloadGroups('', false).then(() => replayQueue());
  });
  useEffect(() => {
    const offline = () => goOffline();
    const reconnect = () => goOnline();
    window.addEventListener('offline', offline);
    window.addEventListener('online', reconnect);
    return () => {
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', reconnect);
    };
  }, [goOffline, goOnline]);
  // While offline, a light unauthenticated health check notices when the server is reachable again.
  useEffect(() => {
    if (online) return;
    let active = true;
    const timer = window.setInterval(() => {
      if (!navigator.onLine) return;
      void serverAnswers().then((ok) => {
        if (active && ok) goOnline();
      });
    }, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [online, goOnline]);
  useEffect(() => {
    if (!token || !online) return;
    const tick = () => {
      if (!lock.current && !busy && !stepFlight.current && !pending) {
        const c = current.current;
        if (c.token && c.gid) void snapshotLatest(c.gid, true, false);
        else if (c.token) void reloadLatest('', false);
      }
    };
    const timer = window.setInterval(tick, 30000);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [token, gid, online, busy, pending, snapshotLatest, reloadLatest]);
  const pollSync = useLatestCallback(async (g: string, signal: AbortSignal) => {
    if (!snap || busy || pending || lock.current || stepFlight.current) return undefined;
    const identity = sessionIdentity(current.current.token),
      seq = generation.current;
    try {
      const value = await request(
        '/groups/' + g + '/sync-status',
        { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) },
        false,
      );
      if (
        signal.aborted ||
        current.current.gid !== g ||
        sessionIdentity(current.current.token) !== identity ||
        generation.current !== seq ||
        lock.current ||
        stepFlight.current
      )
        return undefined;
      return syncRevision(value);
    } catch (e) {
      if (
        !signal.aborted &&
        navigator.onLine &&
        current.current.gid === g &&
        sessionIdentity(current.current.token) === identity &&
        generation.current === seq &&
        isRevokedGroup(e)
      )
        await snapshotLatest(g, true, false);
      // Older servers and temporary failures retain the existing snapshot fallback.
      return undefined;
    }
  });
  useEffect(() => {
    if (!token || !gid || !online) return;
    const controller = new AbortController();
    let timer: number | undefined, seen: string | undefined;
    const tick = async () => {
      try {
        const revision = await pollSync(gid, controller.signal);
        if (!controller.signal.aborted && revision !== undefined && revision !== seen) {
          seen = revision;
          await reloadLatest('', false);
        }
      } catch {
        // The existing periodic snapshot recovers from unavailable synchronization.
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => void tick(), 5000);
      }
    };
    timer = window.setTimeout(() => void tick(), 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [token, gid, online, pollSync, reloadLatest]);
  useEffect(() => {
    if (!token) return;
    let active = true;
    let retry: number | undefined;
    try {
      const p = tokenClaims(token);
      const renew = async () => {
        if (!active || sessionIdentity(current.current.token) !== sessionIdentity(token)) return;
        if (lock.current || busy || stepFlight.current) {
          retry = window.setTimeout(safeHandler(errorLatest, renew), 500);
          return;
        }
        if (fixtureMode.current) {
          clearLatest();
          errorLatest('Fixture session expired. Sign in again.');
          return;
        }
        try {
          await renewLatest(current.current.token);
        } catch (e) {
          if (!active || isSessionError(e)) return;
          if (isConnectionFailure(e)) {
            // No answer is not a refusal: the records stay on screen, read-only if the server
            // is unreachable, and the renewal is tried again.
            const reachable = await serverAnswers();
            if (!active) return;
            if (!reachable) goOffline();
          } else {
            setSnap(null);
            errorLatest('Unable to refresh your session. Reconnect and retry.');
          }
          retry = window.setTimeout(safeHandler(errorLatest, renew), 10000);
        }
      };
      const timer = window.setTimeout(
        safeHandler(errorLatest, renew),
        Math.max(0, p.exp * 1000 - Date.now() - (account ? 60000 : 0)),
      );
      return () => {
        active = false;
        clearTimeout(timer);
        clearTimeout(retry);
      };
    } catch {
      clearLatest();
    }
  }, [token, account, busy, clearLatest, renewLatest, errorLatest, goOffline]);
  async function send(command: CareCommand): Promise<boolean> {
    if (
      lock.current ||
      !online ||
      !navigator.onLine ||
      !snap ||
      command.group !== gid ||
      needsReview
    )
      return false;
    const identity = sessionIdentity(current.current.token);
    const durable =
      journalIdentity(identity) && !fixtureMode.current && !!checklistCommand(command);
    lock.current = true;
    setBusy(true);
    try {
      if (durable) {
        try {
          await saveRetry(identity, command, !!pending);
        } catch {
          setError(
            'Saved retry could not be prepared. Reload and review Sync before recording again.',
          );
          if (pending) setNeedsReview(true);
          return false;
        }
        if (
          sessionIdentity(current.current.token) !== identity ||
          current.current.gid !== command.group
        ) {
          await removeRetry(identity, command.key).catch(() => {});
          return false;
        }
        if (!navigator.onLine) {
          setPending(command);
          holdForSync();
          return false;
        }
      }
      setPending(command);
      await request(command.path, {
        method: command.method,
        headers: {
          'Idempotency-Key': command.key,
          ...(command.version !== undefined ? { 'If-Match': '"' + command.version + '"' } : {}),
        },
        ...(command.body !== undefined ? { body: JSON.stringify(command.body) } : {}),
      });
      if (durable) await removeRetry(identity, command.key);
      setPending(null);
      setNeedsReview(false);
      // The action is confirmed: unlock the screen now and refresh the records in the
      // background, instead of keeping everything disabled until the snapshot arrives.
      loadSnapshot(command.group).catch(() =>
        setError('Saved. The records could not be refreshed; select Refresh to update them.'),
      );
      return true;
    } catch (e) {
      if (isSessionError(e)) {
        if (durable) await removeRetry(identity, command.key).catch(() => {});
        setPending(null);
        setNeedsReview(false);
        setError('Session ended. Review the previous action after signing in.');
      } else if (isRevokedGroup(e)) {
        if (durable) await removeRetry(identity, command.key).catch(() => {});
        setPending(null);
        setNeedsReview(false);
        await loadSnapshot(command.group);
      } else if (e instanceof ApiError && [400, 403, 404, 409, 410, 422].includes(e.status)) {
        if (durable) {
          await markRetryReview(identity, command.key).catch(() => {
            setError('Unable to persist review state. Do not retry after closing this tab.');
          });
          setNeedsReview(true);
          holdForSync();
        } else setPending(null);
        setError('Action not accepted: ' + name(e.code) + '. Review the current record.');
        await loadSnapshot(command.group);
      } else {
        holdForSync();
        setError(
          'No confirmation received. Retry the same action from Sync; do not record it again.',
        );
        await loadSnapshot(command.group);
      }
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  /** Account that owns the offline queue; empty for fixture sessions or without a session. */
  function queueOwner() {
    if (fixtureMode.current) return '';
    try {
      const sub = tokenClaims(current.current.token).sub;
      return /^[a-f0-9]{24}$/i.test(sub) ? sub : '';
    } catch {
      return '';
    }
  }
  async function loadQueue() {
    const owner = queueOwner();
    if (!owner) return setQueue([]);
    try {
      const items = await listQueued(owner);
      if (queueOwner() === owner) setQueue(items);
    } catch {
      setQueue([]);
    }
  }
  /** Offline Taken/Skipped: shown as pending only after the encrypted record is committed. */
  /** Saves a dose action on this device for later sending; false when it could not be stored. */
  async function recordOffline(d: Dose, ack: DoseAck): Promise<boolean> {
    const owner = queueOwner(),
      g = current.current.gid;
    if (!owner || !g || d.groupId !== g || (d.status !== 'SCHEDULED' && d.status !== 'MISSED')) {
      setError('This action cannot be saved for offline use. Nothing was recorded.');
      return false;
    }
    try {
      await enqueueDose(owner, {
        key: crypto.randomUUID(),
        group: g,
        doseId: d.id,
        version: d.version,
        body: ack,
        confirmedStatus: d.status,
        createdAt: Date.now(),
        state: 'PENDING',
      });
    } catch (e) {
      setError(
        'Not saved on this device: ' +
          (e instanceof Error ? e.message : 'offline storage failed.') +
          ' Nothing was recorded.',
      );
      await loadQueue();
      return false;
    }
    await loadQueue();
    toast('success', 'Saved on this device. It will be sent when you reconnect.');
    return true;
  }
  /**
   * Sends waiting dose actions oldest first, each with its original key, version and payload.
   * One tab replays at a time. The server reauthorizes every action: a circle the account lost
   * access to has all its entries removed unsent and its cached records dropped (AC-05).
   * `interactive` (Send now) lets an authenticator confirmation prompt appear.
   */
  const replayQueue = useLatestCallback(async (interactive: boolean = false) => {
    const owner = queueOwner();
    if (!owner || replaying.current || offlineRef.current || !navigator.onLine) return;
    replaying.current = true;
    let sent = 0,
      review = 0,
      removed = 0;
    const revoked = new Set<string>();
    try {
      await withReplayLock(async () => {
        for (const q of replayOrder(await listQueued(owner))) {
          if (queueOwner() !== owner || offlineRef.current) break;
          if (revoked.has(q.group)) {
            await removeQueued(owner, q.key);
            removed++;
            continue;
          }
          if (expiredEntry(q)) {
            await updateQueued(owner, { ...q, state: 'NEEDS_REVIEW', reason: 'EXPIRED' });
            review++;
            continue;
          }
          await updateQueued(owner, { ...q, state: 'SENDING' });
          const c = doseCommand(q);
          try {
            await request(
              c.path,
              {
                method: c.method,
                headers: { 'Idempotency-Key': c.key, 'If-Match': '"' + c.version + '"' },
                body: JSON.stringify(c.body),
              },
              interactive,
            );
            await removeQueued(owner, q.key);
            sent++;
          } catch (e) {
            const status = e instanceof ApiError ? e.status : null,
              code = e instanceof ApiError && /^[A-Z_]{1,64}$/.test(e.code) ? e.code : undefined,
              outcome = replayFailure(status, code);
            if (outcome === 'stop') {
              await updateQueued(owner, { ...q, state: 'PENDING' });
              break;
            }
            if (outcome === 'revoked') {
              // No details are kept for a circle this account can no longer read.
              revoked.add(q.group);
              await removeQueued(owner, q.key);
              removed++;
              continue;
            }
            await updateQueued(owner, { ...q, state: 'NEEDS_REVIEW', reason: code });
            review++;
          }
        }
        // Entries under review for a revoked circle are removed too.
        if (revoked.size && queueOwner() === owner)
          for (const q of await listQueued(owner))
            if (revoked.has(q.group)) {
              await removeQueued(owner, q.key);
              removed++;
            }
      });
    } catch {
      // Offline storage unavailable: the queue stays as it is and is retried later.
    } finally {
      replaying.current = false;
    }
    await loadQueue();
    if (sent) {
      toast(
        'success',
        sent === 1 ? '1 offline dose action synced.' : sent + ' offline dose actions synced.',
      );
      announceSynced();
    }
    if (removed) toast('info', revokedNotice(removed));
    if (review)
      toast(
        'error',
        (review === 1 ? '1 offline dose action needs' : review + ' offline dose actions need') +
          ' review in Sync.',
      );
    if (queueOwner() !== owner) return;
    // Lost access: reload the authorized circles, which drops the revoked circle's records.
    if (revoked.size) await reloadGroups('', false);
    else if ((sent || review) && current.current.gid)
      // Show the canonical state next to sent and refused actions.
      await loadSnapshot(current.current.gid, true, false);
  });
  // Retry waiting actions every 30 seconds while online (after a 503 or a rate limit).
  const waiting = queue.some((q) => q.state !== 'NEEDS_REVIEW');
  useEffect(() => {
    if (!token || !online || !waiting) return;
    const timer = window.setInterval(() => void replayQueue(), 30000);
    return () => clearInterval(timer);
  }, [token, online, waiting, replayQueue]);
  // Another tab changed the queue or sent actions: show the same queue and the canonical records.
  const queueLatest = useLatestCallback(loadQueue);
  useEffect(() => {
    if (!token) return;
    return onQueueMessage((kind) => {
      void queueLatest();
      const g = current.current.gid;
      if (kind === 'synced' && g && !offlineRef.current) void snapshotLatest(g, true, false);
    });
  }, [token, queueLatest, snapshotLatest]);
  async function discardQueued(q: QueuedDose) {
    const owner = queueOwner();
    if (!owner) return;
    await removeQueued(owner, q.key).catch(() =>
      setError('The offline action could not be removed.'),
    );
    await loadQueue();
  }
  async function discardPending() {
    if (!pending || busy || lock.current) return;
    const identity = sessionIdentity(current.current.token);
    lock.current = true;
    setBusy(true);
    try {
      if (journalIdentity(identity) && !fixtureMode.current && checklistCommand(pending))
        await removeRetry(identity, pending.key);
      setPending(null);
      setNeedsReview(false);
      await loadSnapshot(gid);
    } catch {
      setError('Unable to discard saved request. Reconnect and review Sync.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  // Offline, the last snapshot is shown read-only for at most 24 hours (the session lock is sooner).
  const view = snap && (online || offlineSnapshotUsable(snap.serverTime)) ? snap : null;
  // Keep the open circle's emergency details on this device while the setting is on.
  const cardOwner = account?.id ?? '',
    cardsEnabled = deviceCards.enabled,
    storeCard = deviceCards.store;
  useEffect(() => {
    if (!snap || !cardOwner || !online || !cardsEnabled || fixtureMode.current) return;
    const card = cardFromSnapshot(cardOwner, snap);
    if (card) void storeCard(card);
  }, [snap, cardOwner, online, cardsEnabled, storeCard]);
  // What the Emergency view can show now: the records on screen; without them (still loading,
  // or offline past the 24-hour limit) this account's copy on the device; with no session, the
  // saved copy that was picked on the sign-in screen.
  const liveDetails = useMemo(() => (view ? detailsFromSnapshot(view) : null), [view]);
  const savedCard = view
    ? undefined
    : token
      ? deviceCards.cards.find((c) => c.userId === cardOwner && c.groupId === gid)
      : deviceCards.cards.find((c) => c.groupId === emergency);
  const emergencyShown: { id: string; details: EmergencyDetails; source: EmergencySource } | null =
    view && liveDetails
      ? { id: view.group.id, details: liveDetails, source: online ? 'live' : 'offline' }
      : savedCard
        ? { id: savedCard.groupId, details: savedCard, source: 'device' }
        : null;
  // The Emergency view belongs to the circle it was opened for. If those details leave the
  // screen (another circle, sign-out, the card erased) it closes and stays closed.
  const emergencyOpen = !!emergencyShown && emergency === emergencyShown.id;
  useEffect(() => {
    if (emergency && !emergencyOpen) setEmergency('');
  }, [emergency, emergencyOpen]);
  const consentShown = snap ? consentLine(snap.consent, snap.members, snap.group.timezone) : '';
  const role = snap?.group.role ?? '',
    me = (() => {
      try {
        return tokenClaims(token).sub;
      } catch {
        return '';
      }
    })();
  const disabled = busy || !!pending || !online;
  // A care recipient's simple view (UI/UX step 28): three pages, My day, larger type.
  const simple = useSimpleView(me, gid, role);
  // While a change is held the open page is not drawn, so no form can send it a second time.
  const paused = held && !!pending,
    page = paused ? '' : tab;
  useEffect(() => {
    if (!pending) setHeld(false);
  }, [pending]);
  // The drawer belongs to a signed-in workspace; it does not come back open after sign-out.
  useEffect(() => {
    if (!token) setSyncOpen(false);
  }, [token]);
  const sync = syncState({ online, held: paused, queue });
  // The waiting screen comes back after a reload, for the account that sent the request.
  useEffect(() => {
    setJoinWaiting(loadJoinWaiting(me));
  }, [me]);
  // A circle arrived: whatever was waiting has been answered.
  useEffect(() => {
    if (!gid || !joinWaiting) return;
    setJoinWaiting(false);
    saveJoinWaiting('');
  }, [gid, joinWaiting]);
  // An invitation link pasted into the address bar of the open app arrives as a new fragment.
  useEffect(() => {
    const arrived = () => {
      if (!window.location.hash.startsWith('#invite=')) return;
      const code = readLinkInvite();
      if (!code) return;
      setLinkInvite(code);
      setLinkOffered('');
      setLinkSeq((n) => n + 1);
    };
    window.addEventListener('hashchange', arrived);
    return () => window.removeEventListener('hashchange', arrived);
  }, []);
  // An invitation link was opened while a circle is on screen: go to the join view, once.
  const workspaceReady = !!gid && !!account && online;
  useEffect(() => {
    if (!linkInvite || linkOffered === linkInvite || !workspaceReady) return;
    setLinkOffered(linkInvite);
    setOnboard(false);
    setSettings(false);
    setReplaceFirst(false);
    setJoining(true);
  }, [linkInvite, linkOffered, workspaceReady]);
  /** The link's code was used or set aside: it is not offered again. */
  function dropLinkInvite() {
    setLinkInvite('');
    saveLinkInvite('');
  }
  /** Shows the waiting screen, or leaves it; remembered for this account in this tab. */
  function waitForApproval(waiting: boolean) {
    setJoinWaiting(waiting);
    saveJoinWaiting(waiting ? me : '');
  }
  const groupProps = {
    request,
    busy: disabled,
    setBusy,
    onError: setError,
    onChanged: () => reloadGroups(),
  };
  async function publicRequest(path: string, o: RequestInit = {}) {
    const r = await api('', path, o);
    // Registering shows its own notice on the next screen, where the code is typed.
    if (path === '/auth/verify') toast('success', 'Account verified.');
    else if (path === '/auth/login') toast('success', 'Signed in successfully.');
    return r;
  }
  // Two-step sign-in without recovery codes: one lost phone locks the account.
  async function recoveryCodeReminder() {
    try {
      const status = parseResponse(
        'MfaRecoveryStatus',
        await request('/auth/mfa/recovery-codes', {}, false),
      );
      if (status.remaining === 0)
        toast(
          'info',
          'You have no recovery codes. Generate them in Settings under Account security so a lost phone does not lock you out.',
        );
      else if (status.remaining <= RECOVERY_WARNING_AT)
        toast(
          'info',
          `Only ${status.remaining} recovery code${status.remaining === 1 ? '' : 's'} left. Generate a new set in Settings under Account security.`,
        );
    } catch {
      // A reminder only; signing in already succeeded.
    }
  }
  const mfaConfirmed = (recoveryCodesSaved?: boolean) => {
    setAccount((a) => (a ? { ...a, mfaEnabled: true } : a));
    if (recoveryCodesSaved === false)
      toast(
        'info',
        'Generate recovery codes in Settings under Account security in case you lose this device.',
      );
  };
  // A password change keeps this browser's session (same session id) under a new token.
  const sessionRenewed = (a: { accessToken: string; user: User }) => {
    if (sessionIdentity(a.accessToken) !== sessionIdentity(current.current.token)) return;
    current.current = { ...current.current, token: a.accessToken };
    setToken(a.accessToken);
    setAccount(a.user);
  };
  /**
   * An invitation was accepted and the person is a member at once: the circle they joined opens,
   * on Overview, also when another of their circles was open (owner decision, 27 Dec 2026).
   */
  const circleJoined = async (joined: string) => {
    const identity = sessionIdentity(current.current.token);
    await reloadGroups('', true, joined);
    if (!identity || sessionIdentity(current.current.token) !== identity) return;
    if (current.current.gid !== joined) {
      // A change that is waiting to be settled keeps its own circle open.
      toast('info', 'The care circle you joined is in your list of care circles.');
      return;
    }
    closePanels();
    setFirstChoice(null);
    setFocusRecord('');
    setTab('Overview');
  };
  const groupCreated = async (g: { id: string }) => {
    const identity = sessionIdentity(current.current.token);
    await reloadGroups();
    if (identity && sessionIdentity(current.current.token) === identity) {
      generation.current++;
      setSnap(null);
      setGid(g.id);
      current.current = { ...current.current, gid: g.id };
      setOnboard(false);
      setJoining(false);
      setFirstChoice(null);
      setTab('Overview');
      await loadSnapshot(g.id, true, true);
    }
  };
  // Public authentication screens are a separate render branch: no workspace navigation or recipient data is mounted.
  if (restoring || !token)
    return (
      <AuthLayout
        overlays={
          <>
            <Toasts items={toasts} dismiss={dismiss} />
            {emergencyOpen && emergencyShown && (
              <EmergencyView
                details={emergencyShown.details}
                source={emergencyShown.source}
                canEdit={false}
                onClose={() => setEmergency('')}
                onAddDetails={() => setEmergency('')}
              />
            )}
            {token && stepUpOpen && <StepUp verify={verifyStepUp} cancel={cancelStepUp} />}
          </>
        }
      >
        {!restoring && deviceCards.cards.length > 0 && (
          <section className="card saved-emergency" aria-labelledby="saved-emergency-title">
            <h2 id="saved-emergency-title">Emergency details saved on this device</h2>
            <p>{signedOutNotice(startedOffline, sessionRanOut)}</p>
            <ul className="saved-emergency-list">
              {deviceCards.cards.map((card) => (
                <li key={card.groupId}>
                  <button
                    type="button"
                    className="sos-button"
                    aria-label={'SOS: emergency details for ' + card.group.recipient.name}
                    onClick={() => setEmergency(card.groupId)}
                  >
                    SOS
                  </button>
                  <span>
                    <strong>{card.group.recipient.name}</strong>
                    <small>Last synced {formatSynced(card.syncedAt, card.group.timezone)}</small>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!restoring && linkInvite && (
          <p className="notice invite-waiting" role="status">
            <Icon name="mail" size={20} />
            <span>
              You have an invitation to a care circle. Sign in or create an account, and you can
              join with nothing to type. If the invitation came by email, use that email address.
            </span>
          </p>
        )}
        {restoring ? (
          <Loader label="Checking your session…" />
        ) : (
          <Identity
            request={publicRequest}
            onAuthenticated={async (a, usedRecoveryCode) => {
              const identity = sessionIdentity(a.accessToken);
              await openSession(a.accessToken, a.user);
              if (!usedRecoveryCode) {
                if (a.user.mfaEnabled) void recoveryCodeReminder();
                return;
              }
              // Account security lives in the workspace shell, which needs a circle.
              if (
                current.current.gid &&
                sessionIdentity(current.current.token) === identity &&
                navigator.onLine
              ) {
                setSection('Account security');
                setReplaceFirst(true);
                setSettings(true);
                toast(
                  'info',
                  'You signed in with a recovery code; it cannot be used again. Replace your authenticator now, while this sign-in counts as confirmed (10 minutes).',
                );
              } else
                toast(
                  'info',
                  'You signed in with a recovery code; it cannot be used again. In Settings under Account security, replace your authenticator and check how many codes are left.',
                );
            }}
            busy={busy}
            setBusy={setBusy}
            onError={setError}
            onFixture={(t) => openSession(t, null)}
          />
        )}
      </AuthLayout>
    );
  // A verified account with no authorized circle stays in guided onboarding, not the workspace shell.
  if (!gid)
    return (
      <div className="auth-shell">
        <header className="auth-header">
          <Brand />
          <button disabled={disabled} onClick={safeHandler(setError, () => signOut())}>
            Sign out
          </button>
        </header>
        <main className="auth-main onboarding-main">
          <div className="notice">{copy.authNotice}</div>
          {!onboard ? (
            <article className="card login">
              <Loader label="Opening your care workspace…" />
              <button disabled={disabled} onClick={safeHandler(setError, () => reloadGroups())}>
                Refresh
              </button>
            </article>
          ) : joinWaiting ? (
            <WaitingForApproval
              disabled={disabled}
              onCheck={safeHandler(setError, () => reloadGroups())}
              onAnotherCode={() => {
                waitForApproval(false);
                setFirstChoice('join');
              }}
            />
          ) : !firstChoice && !linkInvite ? (
            <GetStarted
              disabled={disabled}
              onJoin={() => setFirstChoice('join')}
              onCreate={() => setFirstChoice('create')}
              onCheck={safeHandler(setError, () => reloadGroups())}
            />
          ) : (
            <>
              <button
                type="button"
                className="back-link"
                disabled={disabled}
                onClick={() => {
                  setFirstChoice(null);
                  dropLinkInvite();
                }}
              >
                <Icon name="back" size={18} />
                Back to options
              </button>
              {firstChoice !== 'create' ? (
                <RedeemInvite
                  key={'join' + linkSeq}
                  {...groupProps}
                  linkCode={linkInvite || undefined}
                  onLinkDone={() => {
                    // Stays on this form, for another code or for what happens next.
                    setFirstChoice('join');
                    dropLinkInvite();
                  }}
                  onWaiting={() => waitForApproval(true)}
                  onJoined={circleJoined}
                />
              ) : (
                <CreateCircle
                  request={request}
                  busy={disabled}
                  setBusy={setBusy}
                  onError={setError}
                  mfaEnabled={account?.mfaEnabled === true}
                  onMfaConfirmed={mfaConfirmed}
                  onGroup={groupCreated}
                />
              )}
            </>
          )}
          {account && onboard && !firstChoice && !joinWaiting && (
            // Not part of getting started, so kept out of the way; still reachable before a
            // first circle exists, so an account can be exported or deleted without one.
            <details className="onboarding-privacy">
              <summary>Privacy and your data</summary>
              <Privacy
                key={me}
                request={request}
                groups={groups}
                disabled={disabled}
                onError={setError}
              />
            </details>
          )}
          <footer>{copy.footer}</footer>
        </main>
        <Toasts items={toasts} dismiss={dismiss} />
        {confirmDialog}
        {stepUpOpen && <StepUp verify={verifyStepUp} cancel={cancelStepUp} />}
      </div>
    );
  const backToWorkspace = (
    <button type="button" className="back-link" disabled={disabled} onClick={closePanels}>
      <Icon name="back" size={18} />
      Back to workspace
    </button>
  );
  return (
    <div className="shell">
      <AppHeader
        groups={groups}
        gid={gid}
        roleName={enumLabel}
        online={online}
        offlineName={view ? view.group.recipient.name : ''}
        account={account}
        disabled={disabled}
        blocked={headerBlocked({ online, busy, pending: !!pending })}
        sosAvailable={!!emergencyShown}
        onSwitch={switchGroup}
        onCreate={() => openPanel('create')}
        onJoin={() => openPanel('join')}
        onSettings={() => openPanel('settings')}
        onSignOut={safeHandler<void>(setError, () => signOut())}
        onEmergency={() => setEmergency(emergencyShown ? emergencyShown.id : '')}
        sync={<SyncChip state={sync} onOpen={() => setSyncOpen(true)} />}
        bell={
          <NotificationBell
            unread={unread}
            active={tab === 'Notifications' && !settings && !joining && !onboard}
            disabled={disabled}
            blocked={headerBlocked({ online, busy, pending: !!pending })}
            reader={{ request, submit: send, group: gid }}
            groups={groups}
            me={me}
            fmt={fmt}
            onOpen={openNotification}
            onSeeAll={() => navigate('Notifications')}
            onRead={() => void loadUnread()}
            onError={setError}
          />
        }
      />
      <SyncDrawer
        state={sync}
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        online={online}
        busy={busy}
        held={
          paused && pending
            ? describeChange(pending, snap ?? { tasks: [], medications: [], doseLogs: [] })
            : ''
        }
        refused={needsReview}
        queue={queue}
        doses={snap?.doseLogs ?? []}
        group={gid}
        nameOf={(id) => snap?.members.find((m) => m.userId === id)?.name}
        fmt={fmt}
        updated={view ? fmt(view.serverTime) : ''}
        partial={!!view?.truncated}
        onRetry={async () => {
          if (pending && (await send(pending))) setSyncOpen(false);
        }}
        onDiscardHeld={discardPending}
        onDiscardQueued={discardQueued}
        onSendNow={() => replayQueue(true)}
        onRefresh={() => (gid ? refresh() : reloadGroups())}
        onError={setError}
      />
      <aside>
        <Brand />
        <WorkspaceNav
          // Settings and the create and join views stand in front of the pages: none is marked.
          current={settings || joining || onboard ? '' : tab}
          disabled={busy || !!pending || !token || !gid}
          counts={{ Team: waitingRequests }}
          onGo={navigate}
          pages={simple.on ? simplePages : undefined}
          labels={simple.on ? simpleLabels : undefined}
        />
        <p className="muted">
          Private care workspace
          <br />
          {copy.sidebarNote}
        </p>
      </aside>
      <main>
        <section className={simple.on ? 'content simple-view' : 'content'}>
          <div className="notice">{copy.workspaceNotice}</div>
          {online && settings && account ? (
            <Settings
              key={'settings:' + me}
              section={section}
              onSection={(next) => {
                setSection(next);
                // The replacement is offered once, on arrival; not again on returning here.
                setReplaceFirst(false);
              }}
              onBack={closePanels}
              groups={groups}
              privacyRevision={privacyRevision}
              onSignOutEverywhere={() => signOut(true)}
              deviceCards={{
                enabled: deviceCards.enabled,
                saved: deviceCards.cards.filter((c) => c.userId === account.id).length,
                onChange: deviceCards.setEnabled,
              }}
              request={request}
              account={account}
              busy={disabled}
              setBusy={setBusy}
              onError={setError}
              onAccount={(user) => {
                setAccount(user);
                // The list of members carries each person's picture version: read it again.
                if (user.pictureVersion !== account?.pictureVersion) void loadSnapshot(gid);
              }}
              onSession={sessionRenewed}
              onMfaConfirmed={mfaConfirmed}
              onPrivacyChanged={() => setPrivacyRevision((n) => n + 1)}
              startReplacing={replaceFirst}
            />
          ) : online && joining && account ? (
            <>
              <button
                type="button"
                className="back-link"
                disabled={disabled}
                onClick={() => {
                  closePanels();
                  dropLinkInvite();
                }}
              >
                <Icon name="back" size={18} />
                Back to workspace
              </button>
              <RedeemInvite
                key={'join' + linkSeq}
                {...groupProps}
                linkCode={linkInvite || undefined}
                onLinkDone={dropLinkInvite}
                onJoined={circleJoined}
              />
            </>
          ) : online && onboard && account ? (
            <>
              {backToWorkspace}
              <CreateCircle
                request={request}
                busy={disabled}
                setBusy={setBusy}
                onError={setError}
                mfaEnabled={account?.mfaEnabled === true}
                onMfaConfirmed={mfaConfirmed}
                onGroup={groupCreated}
              />
            </>
          ) : (!view || !snap) && busy ? (
            <Loader label="Loading your care workspace…" />
          ) : !view || !snap ? (
            <article className="card">
              <h1>Workspace unavailable</h1>
              <p>
                {online
                  ? 'Select an authorized group or refresh.'
                  : 'Reconnect to retrieve authoritative records.'}
              </p>
              {!online && savedCard && (
                <p>The emergency details saved on this device still open from the SOS button.</p>
              )}
              <button
                disabled={!online || busy}
                onClick={safeHandler(setError, () => (gid ? refresh() : reloadGroups()))}
              >
                Refresh
              </button>
            </article>
          ) : (
            <>
              <small>
                {name(role)} ACCESS · {snap.group.timezone}
              </small>
              <h1 tabIndex={-1}>{pageHeading(tab, simple.on)}</h1>
              {tab === 'Overview' && <p className="today-date">{todayLine(snap.group.timezone)}</p>}
              {tab === 'Overview' && simple.eligible && !simple.on && (
                <p className="simple-switch">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => simple.showFullApp(false)}
                  >
                    Back to the simple view
                  </button>
                </p>
              )}
              {!online && (
                <div className="offline-banner" role="status">
                  <strong>Offline · read-only</strong>
                  <span>
                    Last synced {syncAge(snap.serverTime)} ({fmt(snap.serverTime)}). Records may
                    have changed since then.
                  </span>
                </div>
              )}
              {paused && (
                <article className="card sync-paused" role="status">
                  <h2>{HELD_TITLE}</h2>
                  <p>
                    This page is paused until that change is settled, so that nothing is done twice.
                    Open Sync to try it again or to discard it.
                  </p>
                  <button type="button" className="primary" onClick={() => setSyncOpen(true)}>
                    Open Sync
                  </button>
                </article>
              )}
              {!online && page && !offlineTab(page) && (
                <article className="card">
                  <h2>Needs a connection</h2>
                  <p>
                    {page} is not kept for offline use. Overview, Medications and Team show the last
                    synced records until you reconnect.
                  </p>
                </article>
              )}
              {page === 'Overview' && simple.on && (
                <MyDay
                  p={{
                    group: snap.group,
                    members: snap.members,
                    me,
                    stamp: snap.serverTime,
                    disabled,
                    request,
                    submit: send,
                    onError: setError,
                    fmt,
                  }}
                  name={account?.name ?? snap.members.find((m) => m.userId === me)?.name ?? ''}
                  tasks={snap.tasks}
                  doses={snap.doseLogs}
                  online={online}
                  queue={queue}
                  onEmergency={() => setEmergency(emergencyShown ? emergencyShown.id : '')}
                />
              )}
              {page === 'Overview' && !simple.on && (
                <>
                  <StartChecklist
                    key={me + ':' + gid}
                    user={me}
                    group={gid}
                    role={role}
                    online={online}
                    facts={startFacts(snap)}
                    disabled={disabled}
                    onAct={startAct}
                  />
                  <Today
                    p={{
                      group: snap.group,
                      members: snap.members,
                      me,
                      stamp: snap.serverTime,
                      disabled,
                      request,
                      submit: send,
                      onError: setError,
                      fmt,
                    }}
                    tasks={snap.tasks}
                    doses={snap.doseLogs}
                    waitingRequests={waitingRequests}
                    online={online}
                    locked={busy || !!pending}
                    queue={queue}
                    onOpen={openFromToday}
                    onNewHandover={() => startAct('handover')}
                  />
                  <EmergencySummary
                    group={snap.group}
                    today={todayIn(snap.group.timezone)}
                    consent={consentShown}
                    canEdit={online && ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(role)}
                    onOpen={() => setEmergency(emergencyShown ? emergencyShown.id : '')}
                    onEdit={() => setProfileRequest(true)}
                  />
                  <TodayLinks
                    documentCount={snap.documentCount ?? 0}
                    memberCount={snap.members.length}
                    locked={busy || !!pending}
                    onOpen={openFromToday}
                  />
                </>
              )}
              {online &&
                page === 'Overview' &&
                ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(role) && (
                  <GroupProfile
                    key={snap.group.id}
                    {...groupProps}
                    group={snap.group}
                    openRequest={profileRequest}
                    onOpened={() => setProfileRequest(false)}
                  />
                )}
              {online &&
                page === 'Overview' &&
                ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(role) &&
                (snap.group.places?.search || snap.group.places?.map) && (
                  <SavedPlaces
                    key={'places:' + snap.group.id}
                    request={request}
                    group={snap.group}
                    busy={busy}
                    onError={setError}
                  />
                )}
              {online && page === 'Handovers' && (
                <Handovers
                  key={gid + ':' + role}
                  group={snap.group}
                  members={snap.members}
                  me={me}
                  stamp={snap.serverTime}
                  disabled={disabled}
                  request={request}
                  submit={send}
                  onError={setError}
                  fmt={fmt}
                  setTransferBusy={setBusy}
                  focusTaskId={focusRecord || undefined}
                  focusFromLink={focusFromLink}
                  onFocusClosed={closeFocus}
                  startCreate={startCreate === 'handover'}
                  onStarted={() => setStartCreate('')}
                />
              )}
              {!online && page === 'Medications' && (
                <OfflineDoses
                  doses={snap.doseLogs}
                  members={snap.members}
                  zone={snap.group.timezone}
                  fmt={fmt}
                  syncedAt={fmt(snap.serverTime)}
                  me={me}
                  queue={queue}
                  canRecord={!fixtureMode.current && !busy}
                  onRecord={recordOffline}
                  onReview={() => setSyncOpen(true)}
                  onError={setError}
                />
              )}
              {online && page === 'Medications' && (
                <Medications
                  queue={queue}
                  onReview={() => setSyncOpen(true)}
                  key={gid + ':' + role}
                  group={snap.group}
                  members={snap.members}
                  me={me}
                  stamp={snap.serverTime}
                  disabled={disabled}
                  request={request}
                  submit={send}
                  onError={setError}
                  fmt={fmt}
                  setTransferBusy={setBusy}
                  startCreate={startCreate === 'medicine'}
                  onStarted={() => setStartCreate('')}
                  focusMedicineId={focusRecord || undefined}
                  onFocusClosed={closeFocus}
                />
              )}
              {!online && page === 'Team' && (
                <OfflineTeam members={snap.members} me={me} syncedAt={fmt(snap.serverTime)} />
              )}
              {online && page === 'Team' && (
                <Team
                  key={snap.group.id + ':' + snap.group.role}
                  {...groupProps}
                  group={snap.group}
                  members={snap.members}
                  me={me}
                  consent={snap.consent}
                  fmt={fmt}
                  onNotice={(message) => toast('success', message)}
                  startInvite={startCreate === 'invite'}
                  onStarted={() => setStartCreate('')}
                />
              )}
              {online && page === 'Notifications' && (
                <Inbox
                  key={gid + ':' + role}
                  group={snap.group}
                  groups={groups}
                  members={snap.members}
                  me={me}
                  stamp={snap.serverTime}
                  disabled={disabled}
                  request={request}
                  submit={send}
                  onError={setError}
                  fmt={fmt}
                  onOpen={openNotification}
                  onRead={() => void loadUnread()}
                />
              )}
              {online && page === 'Timeline' && (
                <CareTimeline
                  key={gid + ':' + role}
                  group={snap.group}
                  members={snap.members}
                  me={me}
                  stamp={snap.serverTime}
                  disabled={disabled}
                  request={request}
                  submit={send}
                  onError={setError}
                  fmt={fmt}
                  onOpen={openFromTimeline}
                />
              )}
              {online && page === 'Vault' && (
                <Vault
                  key={gid + ':' + role}
                  group={snap.group}
                  members={snap.members}
                  tasks={snap.tasks}
                  me={me}
                  stamp={snap.serverTime}
                  disabled={disabled}
                  request={request}
                  submit={send}
                  onError={setError}
                  fmt={fmt}
                  setTransferBusy={setBusy}
                  focusDocumentId={focusRecord || undefined}
                  onFocusClosed={closeFocus}
                />
              )}
              {simple.on && (
                <p className="simple-switch">
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => simple.showFullApp(true)}
                  >
                    Show the full app
                  </button>
                </p>
              )}
            </>
          )}
          <footer>{copy.footer}</footer>
        </section>
      </main>
      <Toasts items={toasts} dismiss={dismiss} />
      {emergencyOpen && emergencyShown && (
        <EmergencyView
          details={emergencyShown.details}
          source={emergencyShown.source}
          canEdit={!!view && online && ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(role)}
          onClose={() => setEmergency('')}
          onAddDetails={addEmergencyDetails}
        />
      )}
      {confirmDialog}
      {stepUpOpen && <StepUp verify={verifyStepUp} cancel={cancelStepUp} />}
    </div>
  );
}
/** Finds out which flow the server runs before anything flow-specific is shown. */
function Root() {
  const mode = useDataMode();
  useEffect(() => {
    void loadDataMode();
    // A tab left open across a deployment would keep the old flow (and send its consent terms);
    // ask again whenever the page comes back into view.
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadDataMode();
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);
  if (!mode)
    return (
      <main className="auth-main">
        <Loader label="Loading Ovi…" />
      </main>
    );
  return <App />;
}
installCrashCapture();
startTheme();
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <Root />
  </ErrorBoundary>,
);
registerOfflineShell();
