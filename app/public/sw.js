// Offline app shell. Keeps the page itself (the document, its script and styles, the icons) so
// Ovi opens with no signal and can show the emergency details kept on the device.
//
// Rules (docs/04, "Offline synchronization"): only the app shell is cached. Requests to /api
// and /health are never handled here, so no record, token or answer from the server is stored
// by this file. The document is fetched from the network first, so a new release is picked up
// the next time the page loads online; the stored copy is used only when the network fails or
// takes too long.
'use strict';

const SHELL = 'ovi-shell-v1';
const DOCUMENT = '/';
/** How long a page load waits for the network before the stored copy is shown. */
const NETWORK_WAIT_MS = 5000;
/** Un-hashed files at the root that belong to the shell (styles, icons). */
const ROOT_FILE = /^\/[^/]+\.(?:css|svg|png|ico)$/;
/** Shell files the app asks for itself, which the document does not name. */
const RUNTIME_FILES = ['/ovi-mark.svg'];

/** Same-origin paths the document refers to through src or href. */
function referenced(html) {
  const paths = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]*)"/g))
    if (!match[1].startsWith('//') && match[1] !== DOCUMENT) paths.add(match[1]);
  return [...paths];
}

/** Whether this worker answers a request itself; everything else goes to the network untouched. */
function handles(request, origin) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== origin) return false;
  if (request.mode === 'navigate') return url.pathname === DOCUMENT;
  return url.pathname.startsWith('/assets/') || ROOT_FILE.test(url.pathname);
}

/**
 * Stores a freshly fetched document together with every file it refers to. The document is
 * written last, and only if all of its files could be stored, so the stored document never
 * names a file that is missing. Hashed files the new document no longer names are dropped.
 *
 * Each file is stored as soon as it arrives. The server marks every response "no-store", so a
 * response that has not been read keeps its connection open; holding several unread ones uses up
 * the browser's connections to the site and the next request never starts.
 */
async function storeShell(response) {
  const cache = await caches.open(SHELL);
  const html = await response.clone().text();
  const stored = await cache.match(DOCUMENT);
  if (stored && (await stored.text()) === html) return;
  const wanted = [...new Set([...referenced(html), ...RUNTIME_FILES])];
  for (const path of wanted) {
    // A hashed file never changes; the others are fetched again with each new document.
    if (path.startsWith('/assets/') && (await cache.match(path))) continue;
    const file = await fetch(path, { cache: 'no-store' });
    if (!file.ok) throw new Error('Shell file unavailable: ' + path);
    await cache.put(path, file);
  }
  await cache.put(DOCUMENT, response);
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/assets/') && !wanted.includes(path)) await cache.delete(request);
  }
}

/**
 * The document: network first; the stored copy when the network fails, takes too long, or the
 * server answers with a failure of its own (502 while the host wakes up, for example).
 */
function loadDocument(event) {
  const network = fetch(event.request);
  // A fresh copy is stored even when the stored one was already shown.
  event.waitUntil(
    network
      .then((response) => {
        const html = (response.headers.get('content-type') || '').includes('text/html');
        return response.ok && html ? storeShell(response.clone()) : undefined;
      })
      .catch(() => undefined),
  );
  return answerDocument(network);
}
async function answerDocument(network) {
  const cache = await caches.open(SHELL);
  const stored = await cache.match(DOCUMENT);
  if (!stored) return network;
  let timer;
  const waited = new Promise((resolve) => {
    timer = setTimeout(() => resolve(stored), NETWORK_WAIT_MS);
  });
  try {
    const response = await Promise.race([network, waited]);
    return response.status >= 500 ? stored : response;
  } catch {
    return stored;
  } finally {
    clearTimeout(timer);
  }
}

/** A shell file: hashed files from the store first, the others from the network first. */
async function loadFile(request) {
  const cache = await caches.open(SHELL);
  const hashed = new URL(request.url).pathname.startsWith('/assets/');
  const stored = await cache.match(request);
  if (hashed && stored) return stored;
  try {
    const response = await fetch(request);
    if (hashed && response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    if (stored) return stored;
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(DOCUMENT, { cache: 'no-store', credentials: 'same-origin' })
      .then((response) => (response.ok ? storeShell(response) : undefined))
      // Installing must not fail because the first copy could not be stored; the next page load
      // online stores it.
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((name) => name.startsWith('ovi-shell-') && name !== SHELL)
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (!handles(event.request, self.location.origin)) return;
  event.respondWith(
    event.request.mode === 'navigate' ? loadDocument(event) : loadFile(event.request),
  );
});
