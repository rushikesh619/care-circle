import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import helmet from 'helmet';
import { browserSecurity } from '../server/browser-security.mts';
import {
  PLACE_FRAME_PATH,
  PLACE_FRAME_SANDBOX,
  browserKey,
  mountPlaceFrame,
  placeFramePage,
  placeFramePolicy,
} from '../server/place-frame.mts';

const KEY = 'fictional-browser-key-for-tests-0123456789';

async function withServer(env, run) {
  const app = express();
  app.use(helmet(browserSecurity(env)));
  const mounted = mountPlaceFrame(app, env);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    await run('http://127.0.0.1:' + server.address().port + PLACE_FRAME_PATH, mounted);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('the browser key is used only when it looks like a key', () => {
  assert.equal(browserKey({ GOOGLE_MAPS_BROWSER_KEY: ' ' + KEY + ' ' }), KEY);
  assert.equal(browserKey({}), null);
  assert.equal(browserKey({ GOOGLE_MAPS_BROWSER_KEY: 'short' }), null);
  assert.equal(browserKey({ GOOGLE_MAPS_BROWSER_KEY: KEY + '"><script>' }), null);
});

test("the frame's policy lets in Google, nothing of Ovi's, and closes the frame off", () => {
  const policy = placeFramePolicy('abc');
  assert.match(policy, /^default-src 'none'; /);
  assert.match(policy, /script-src 'nonce-abc' 'strict-dynamic'/);
  assert.match(policy, /frame-ancestors 'self'/);
  assert.ok(policy.endsWith('; sandbox ' + PLACE_FRAME_SANDBOX));
  assert.doesNotMatch(PLACE_FRAME_SANDBOX, /allow-same-origin|allow-top-navigation|allow-forms/);
  for (const rule of ['connect-src', 'img-src', 'script-src', 'style-src'])
    assert.doesNotMatch(
      policy.split('; ').find((x) => x.startsWith(rule + ' ')),
      /'self'/,
    );
});

test('the page carries the key and the nonce, and trusts only the page that holds it', () => {
  const page = placeFramePage(KEY, 'n0nce');
  assert.ok(page.includes('<script nonce="n0nce">'));
  assert.ok(page.includes('<style nonce="n0nce">'));
  assert.ok(page.includes(JSON.stringify(KEY)));
  assert.doesNotMatch(page, /style="|onclick=|onload=/);
  // A message counts only from the parent window at this site's own address.
  assert.ok(page.includes('event.source !== window.parent || event.origin !== home'));
  // Its own messages go to that address only, never to "*".
  assert.ok(
    page.includes("window.parent.postMessage({ ovi: 'place-frame', type, ...more }, home)"),
  );
  assert.doesNotMatch(page, /postMessage\([^)]*['"]\*['"]/);
  // No search and no request to Ovi from inside the frame.
  assert.doesNotMatch(page, /fetch\(|XMLHttpRequest|\/api\/v2/);
});

test('without a browser key there is no map page and the app allows no frame', async () => {
  await withServer({}, async (url, mounted) => {
    assert.equal(mounted, false);
    assert.equal((await fetch(url)).status, 404);
    assert.deepEqual(browserSecurity({}).contentSecurityPolicy.directives.frameSrc, ["'none'"]);
  });
});

test('the map page replaces the app headers that differ and keeps the rest', async () => {
  await withServer({ GOOGLE_MAPS_BROWSER_KEY: KEY }, async (url, mounted) => {
    assert.equal(mounted, true);
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /html/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const policy = response.headers.get('content-security-policy');
    assert.match(policy, /sandbox allow-scripts/);
    assert.match(policy, /frame-ancestors 'self'/);
    const nonce = /'nonce-([^']+)'/.exec(policy)[1];
    const page = await response.text();
    assert.ok(page.includes('<script nonce="' + nonce + '">'));
    assert.ok(page.includes(KEY));
    // A new nonce for every answer.
    const again = await fetch(url);
    assert.notEqual(/'nonce-([^']+)'/.exec(again.headers.get('content-security-policy'))[1], nonce);
  });
});
