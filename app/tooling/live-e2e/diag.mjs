// DIAGNOSTIC ONLY (branch qa/diag-lost-confirmation, not for merge): records what the page and
// the route handler did around the lost-confirmation step, so a failure explains itself in the
// CI log.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const SUMMARY = '/tmp/ovi-diag-summary.jsonl';
const PACE = '/tmp/ovi-diag-pace.txt';

/** Starts recording requests, console errors and marks, with offsets from now. */
export function recorder(page) {
  const start = Date.now(),
    events = [];
  const at = () => Date.now() - start;
  const short = (url) => {
    const u = new URL(url);
    return (
      u.pathname.replace('/api/v2', '').replace(/[a-f0-9]{24}/g, ':id') + (u.search ? '?…' : '')
    );
  };
  const onRequest = (r) => events.push([at(), 'req', r.method(), short(r.url())]);
  const onResponse = (r) => events.push([at(), 'res', r.status(), short(r.url())]);
  const onFailed = (r) => events.push([at(), 'fail', r.failure()?.errorText ?? '', short(r.url())]);
  const onConsole = (m) => {
    if (m.type() === 'error' || m.type() === 'warning')
      events.push([at(), 'console', m.type(), m.text().slice(0, 160)]);
  };
  const onPageError = (e) => events.push([at(), 'pageerror', String(e).slice(0, 200)]);
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfailed', onFailed);
  page.on('console', onConsole);
  page.on('pageerror', onPageError);
  return {
    mark: (name, extra) =>
      events.push([at(), 'mark', name, ...(extra === undefined ? [] : [extra])]),
    at,
    events,
    stop() {
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfailed', onFailed);
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
  };
}

/** What the screen shows right now, in a few fields. */
export const screenState = (page) =>
  page.evaluate(() => {
    const text = (selector) =>
      [...globalThis.document.querySelectorAll(selector)].map((el) =>
        el.textContent.trim().slice(0, 140),
      );
    const box = globalThis.document.querySelector('.handover-card input[type=checkbox]');
    return {
      h1: text('h1'),
      toasts: text('.toast p'),
      dialogs: text('dialog[open] h2'),
      header: text('.app-header strong').slice(0, 2),
      banner: text('.offline-banner strong'),
      savebar: text('.checklist-savebar .pending-count'),
      status: text('.handover-card [role=status]'),
      buttons: [...globalThis.document.querySelectorAll('.handover-card button')].map(
        (b) => b.textContent.trim().slice(0, 20) + (b.disabled ? '(disabled)' : ''),
      ),
      checkbox: box ? { checked: box.checked, disabled: box.disabled } : null,
      onLine: globalThis.navigator.onLine,
      drafts: Object.keys(globalThis.localStorage)
        .filter((k) => k.startsWith('carecircle.checklist-drafts'))
        .map((k) => globalThis.localStorage.getItem(k).slice(0, 120)),
    };
  });

export function saveSummary(row) {
  appendFileSync(SUMMARY, JSON.stringify(row) + '\n');
}
export function readSummary() {
  return existsSync(SUMMARY)
    ? readFileSync(SUMMARY, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
}

/** Keeps sign-ins under the API's 30 auth requests a minute for one address. */
export async function pace(ms) {
  const last = existsSync(PACE) ? Number(readFileSync(PACE, 'utf8')) : 0;
  const wait = last + ms - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  writeFileSync(PACE, String(Date.now()));
}

/** Whether the retry journal on the device still holds a saved request. */
export const journalHeld = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = globalThis.indexedDB.open('carecircle-retry-journal-v1', 1);
        // Same store the app creates, so looking never leaves a database the app cannot use.
        open.onupgradeneeded = () => open.result.createObjectStore('journal');
        open.onerror = () => resolve('error');
        open.onsuccess = () => {
          const db = open.result,
            get = db.transaction('journal', 'readonly').objectStore('journal').get('pending');
          get.onerror = () => resolve('error');
          get.onsuccess = () => {
            db.close();
            resolve(get.result ? 'held' : 'empty');
          };
        };
      }),
  );
