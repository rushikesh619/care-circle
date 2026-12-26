// The offline app shell (public/sw.js), run in a sandbox with a fake cache store and network.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const origin = 'https://ovi.example';
const page = (script) =>
  '<!doctype html><html><head><link rel="icon" href="/favicon.svg" />' +
  '<link rel="stylesheet" href="/boot.css" /><link rel="stylesheet" href="/assets/index-' +
  script +
  '.css"></head><body><script type="module" src="/assets/index-' +
  script +
  '.js"></script><a href="https://elsewhere.example/x">x</a><a href="//other.example/y">y</a>' +
  '</body></html>';
const html = (body, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

/** A worker in a sandbox. `routes` maps a path to a function returning a Response (or throwing). */
function worker(routes) {
  const stores = new Map();
  const requests = [];
  // Responses fetched and neither stored nor handed to the page yet. The real server marks
  // everything "no-store", so each of these holds a connection; a browser has six per site, this
  // fake allows three.
  const unread = new Set();
  const listeners = {};
  const pathOf = (key) => new URL(typeof key === 'string' ? key : key.url, origin).pathname;
  const cacheFor = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      match: (key) => Promise.resolve(entries.get(pathOf(key))?.clone()),
      put: (key, response) => {
        unread.delete(response);
        entries.set(pathOf(key), response);
        return Promise.resolve();
      },
      delete: (key) => Promise.resolve(entries.delete(pathOf(key))),
      keys: () => Promise.resolve([...entries.keys()].map((path) => new Request(origin + path))),
    };
  };
  const sandbox = {
    URL,
    Promise,
    Set,
    Error,
    setTimeout,
    clearTimeout,
    self: {
      location: { origin },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
      addEventListener: (type, fn) => {
        listeners[type] = fn;
      },
    },
    caches: {
      open: (name) => Promise.resolve(cacheFor(name)),
      keys: () => Promise.resolve([...stores.keys()]),
      delete: (name) => Promise.resolve(stores.delete(name)),
    },
    fetch: (input) => {
      const path = pathOf(input);
      requests.push(path);
      const route = routes[path];
      if (!route) return Promise.reject(new TypeError('Failed to fetch'));
      if (unread.size >= 3) return Promise.reject(new Error('No connection left: ' + path));
      try {
        return Promise.resolve(route()).then((response) => {
          unread.add(response);
          return response;
        });
      } catch (e) {
        return Promise.reject(e);
      }
    },
  };
  vm.runInNewContext(source, sandbox);
  /** Dispatches an event and waits for everything it started. */
  async function dispatch(type, init = {}) {
    const pending = [];
    let answer;
    listeners[type]({
      ...init,
      waitUntil: (p) => pending.push(p),
      respondWith: (p) => {
        answer = Promise.resolve(p);
      },
    });
    const settled = answer
      ? await answer.then(
          (r) => r,
          (e) => e,
        )
      : undefined;
    // The page reads what it is given.
    unread.delete(settled);
    await Promise.all(pending);
    return { handled: !!answer, response: settled };
  }
  const request = (path, mode = 'no-cors', method = 'GET') => ({
    request: { url: path.startsWith('https://') ? path : origin + path, mode, method },
  });
  return {
    routes,
    requests,
    stored: (name = 'ovi-shell-v1') => [...(stores.get(name)?.keys() ?? [])].sort(),
    stores,
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    navigate: (path = '/') => dispatch('fetch', request(path, 'navigate')),
    get: (path, method) => dispatch('fetch', request(path, 'no-cors', method)),
  };
}
const file = (body) => () => new Response(body, { status: 200 });
const release = (name) => ({
  '/': () => html(page(name)),
  ['/assets/index-' + name + '.js']: file('js ' + name),
  ['/assets/index-' + name + '.css']: file('css ' + name),
  '/boot.css': file('boot'),
  '/favicon.svg': file('icon'),
  '/ovi-mark.svg': file('mark'),
});

test('install stores the document and every file it names, plus the logo the app loads', async () => {
  const w = worker(release('aaa'));
  await w.install();
  assert.deepEqual(w.stored(), [
    '/',
    '/assets/index-aaa.css',
    '/assets/index-aaa.js',
    '/boot.css',
    '/favicon.svg',
    '/ovi-mark.svg',
  ]);
  // Links to other sites are never fetched.
  assert.equal(
    w.requests.some((p) => p === '/x' || p === '/y'),
    false,
  );
});

test('files are stored one at a time, so unread responses never use up the connections', async () => {
  const w = worker(release('aaa'));
  await w.install();
  // With three connections in this fake, an install that fetched everything first would stop
  // partway through the files and store no document.
  assert.ok(w.stored().includes('/'));
  assert.equal(w.stored().length, 6);
});

test('install survives an unreachable server and stores nothing incomplete', async () => {
  const offline = worker({});
  await offline.install();
  assert.deepEqual(offline.stored(), []);
  // One file missing: the document is not stored, so no half shell is ever served.
  const routes = release('aaa');
  routes['/assets/index-aaa.js'] = () => new Response('missing', { status: 404 });
  const partial = worker(routes);
  await partial.install();
  assert.equal(partial.stored().includes('/'), false);
});

test('offline, the stored document and its files are served', async () => {
  const w = worker(release('aaa'));
  await w.install();
  for (const path of Object.keys(w.routes)) delete w.routes[path];
  const doc = await w.navigate();
  assert.equal(doc.handled, true);
  assert.match(await doc.response.text(), /index-aaa\.js/);
  assert.equal(await (await w.get('/assets/index-aaa.js')).response.text(), 'js aaa');
  assert.equal(await (await w.get('/boot.css')).response.text(), 'boot');
  assert.equal(await (await w.get('/ovi-mark.svg')).response.text(), 'mark');
  // A file that was never stored fails like any offline request.
  assert.ok((await w.get('/assets/other-zzz.js')).response instanceof TypeError);
});

test('online, the document comes from the network and a new release replaces the old one', async () => {
  const w = worker(release('aaa'));
  await w.install();
  Object.assign(w.routes, release('bbb'));
  delete w.routes['/assets/index-aaa.js'];
  delete w.routes['/assets/index-aaa.css'];
  const doc = await w.navigate();
  assert.match(await doc.response.text(), /index-bbb\.js/);
  assert.deepEqual(w.stored(), [
    '/',
    '/assets/index-bbb.css',
    '/assets/index-bbb.js',
    '/boot.css',
    '/favicon.svg',
    '/ovi-mark.svg',
  ]);
  // Offline afterwards, the new release opens.
  for (const path of Object.keys(w.routes)) delete w.routes[path];
  assert.match(await (await w.navigate()).response.text(), /index-bbb\.js/);
});

test('a new release whose files cannot all be fetched leaves the old shell in place', async () => {
  const w = worker(release('aaa'));
  await w.install();
  w.routes['/'] = () => html(page('ccc'));
  const doc = await w.navigate();
  // The page gets what the server sent; the stored shell is still the complete old one.
  assert.match(await doc.response.text(), /index-ccc\.js/);
  for (const path of Object.keys(w.routes)) delete w.routes[path];
  assert.match(await (await w.navigate()).response.text(), /index-aaa\.js/);
  assert.equal(await (await w.get('/assets/index-aaa.js')).response.text(), 'js aaa');
});

test('a server failure (5xx) shows the stored document; without one the failure passes through', async () => {
  const w = worker(release('aaa'));
  await w.install();
  w.routes['/'] = () => html('Bad gateway', 502);
  assert.match(await (await w.navigate()).response.text(), /index-aaa\.js/);
  // The failure page is never stored.
  for (const path of Object.keys(w.routes)) delete w.routes[path];
  assert.match(await (await w.navigate()).response.text(), /index-aaa\.js/);
  const fresh = worker({ '/': () => html('Bad gateway', 502) });
  assert.equal((await fresh.navigate()).response.status, 502);
});

test('a slow network gives way to the stored document after five seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = worker(release('aaa'));
  await w.install();
  let answerLate;
  w.routes['/'] = () =>
    new Promise((resolve) => {
      answerLate = () => resolve(html(page('ddd')));
    });
  const pending = w.navigate();
  // Let the worker reach its timer, then pass five seconds.
  for (let i = 0; i < 10; i++) await Promise.resolve();
  t.mock.timers.tick(5000);
  for (let i = 0; i < 10; i++) await Promise.resolve();
  answerLate();
  const doc = await pending;
  assert.match(await doc.response.text(), /index-aaa\.js/);
});

test('requests to the API, health checks, other sites and writes are never handled', async () => {
  const w = worker(release('aaa'));
  await w.install();
  const before = w.stored();
  for (const path of [
    '/api/v2/groups',
    '/api/v2/auth/refresh',
    '/health/live',
    '/sw.js',
    '/assets/../api/v2/groups',
  ])
    assert.equal((await w.get(path)).handled, false, path);
  assert.equal((await w.get('/assets/index-aaa.js', 'POST')).handled, false);
  assert.equal((await w.navigate('/api/v2/groups')).handled, false);
  assert.equal((await w.navigate('/unknown-page')).handled, false);
  assert.equal((await w.get('https://maps.example/assets/a.js')).handled, false);
  assert.deepEqual(w.stored(), before);
});

test('activate removes shells of earlier versions and nothing else', async () => {
  const w = worker(release('aaa'));
  await w.install();
  w.stores.set('ovi-shell-v0', new Map([['/', html('old')]]));
  w.stores.set('another-cache', new Map());
  await w.activate();
  assert.deepEqual([...w.stores.keys()].sort(), ['another-cache', 'ovi-shell-v1']);
});

test('every file the app loads by a fixed path is part of the stored shell', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const named = new Set([...index.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]));
  const runtime = /const RUNTIME_FILES = \[([^\]]*)\]/.exec(source)[1];
  for (const m of runtime.matchAll(/'([^']+)'/g)) named.add(m[1]);
  const src = new URL('../src/', import.meta.url);
  for (const name of readdirSync(src).filter((f) => f.endsWith('.tsx')))
    for (const m of readFileSync(new URL(name, src), 'utf8').matchAll(/src="(\/[^"]+)"/g))
      assert.ok(
        named.has(m[1]),
        name + ' loads ' + m[1] + ', which the offline shell does not store',
      );
});
