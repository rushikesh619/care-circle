import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import helmet from 'helmet';
import { browserSecurity } from '../server/browser-security.mts';
import {
  PROOF_CASES,
  PROOF_PATH,
  allowOwnFrames,
  framePage,
  framePolicy,
  hostPage,
  mapsKey,
  mountMapsProof,
  proofCase,
  proofEnabled,
} from '../server/maps-proof.mts';

const KEY = 'fictional-browser-key-for-tests-0123456789';
const on = { MAPS_PROOF_ENABLED: 'true', GOOGLE_MAPS_BROWSER_KEY: KEY };

async function withServer(env, run) {
  const app = express();
  app.use(helmet(browserSecurity({})));
  const mounted = mountMapsProof(app, env);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    await run('http://127.0.0.1:' + server.address().port + PROOF_PATH, mounted);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('the test pages need the switch and a usable key, and never open in production', () => {
  assert.equal(mapsKey({ GOOGLE_MAPS_BROWSER_KEY: ' ' + KEY + ' ' }), KEY);
  assert.equal(mapsKey({}), null);
  assert.equal(mapsKey({ GOOGLE_MAPS_BROWSER_KEY: 'short' }), null);
  assert.equal(mapsKey({ GOOGLE_MAPS_BROWSER_KEY: KEY + '"><script>' }), null);
  assert.equal(proofEnabled(on), true);
  assert.equal(proofEnabled({ ...on, APP_ENV: 'stage' }), true);
  assert.equal(proofEnabled({ ...on, APP_ENV: 'production' }), false);
  assert.equal(proofEnabled({ ...on, MAPS_PROOF_ENABLED: 'yes' }), false);
  assert.equal(proofEnabled({ MAPS_PROOF_ENABLED: 'true' }), false);
});

test("the page around the frame keeps Ovi's policy and only gains its own frames", () => {
  assert.equal(
    allowOwnFrames("default-src 'self';frame-src 'none';script-src 'self'"),
    "default-src 'self';frame-src 'self';script-src 'self'",
  );
  assert.equal(allowOwnFrames("default-src 'self'"), "default-src 'self';frame-src 'self'");
  // frame-ancestors is another rule and stays as it is.
  assert.equal(
    allowOwnFrames("frame-ancestors 'none'; frame-src 'none'"),
    "frame-ancestors 'none';frame-src 'self'",
  );
});

test("the frame's policy lets in Google, nothing of Ovi's, and closes the frame off", () => {
  const closed = framePolicy('abc', true);
  assert.match(closed, /^default-src 'none'; /);
  assert.match(closed, /script-src 'nonce-abc' 'strict-dynamic'/);
  assert.match(closed, /frame-ancestors 'self'/);
  assert.match(closed, /; sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox$/);
  assert.doesNotMatch(closed, /allow-same-origin/);
  for (const rule of ['connect-src', 'img-src', 'script-src', 'style-src'])
    assert.doesNotMatch(
      closed.split('; ').find((x) => x.startsWith(rule + ' ')),
      /'self'/,
    );
  assert.doesNotMatch(framePolicy('abc', false), /sandbox/);
});

test('an unknown case falls back to the plan, and each page names its case', () => {
  assert.equal(proofCase('2').frameEmbedder, 'credentialless');
  assert.equal(proofCase('nine').id, '1');
  assert.equal(proofCase(['2']).id, '1');
  assert.deepEqual(
    PROOF_CASES.map((x) => x.closed),
    [true, true, true, false],
  );
  const host = hostPage(proofCase('4'));
  assert.match(host, /data-case="4" data-closed="false"/);
  assert.doesNotMatch(host, /<script>|<style|style="/);
  const frame = framePage(KEY, 'n0nce');
  assert.match(frame, /<script nonce="n0nce">/);
  assert.match(frame, /<style nonce="n0nce">/);
  assert.ok(frame.includes(JSON.stringify(KEY)));
});

test('nothing is mounted without the switch', async () => {
  await withServer({ GOOGLE_MAPS_BROWSER_KEY: KEY }, async (url, mounted) => {
    assert.equal(mounted, false);
    assert.equal((await fetch(url)).status, 404);
    assert.equal((await fetch(url + '/frame')).status, 404);
  });
});

test('the pages start from the app headers and change only what their case says', async () => {
  await withServer(on, async (url, mounted) => {
    assert.equal(mounted, true);
    const host = await fetch(url);
    assert.equal(host.status, 200);
    assert.equal(host.headers.get('cache-control'), 'no-store');
    assert.equal(host.headers.get('cross-origin-embedder-policy'), 'require-corp');
    const own = host.headers.get('content-security-policy');
    assert.match(own, /script-src 'self'/);
    assert.match(own, /frame-src 'self'/);
    assert.doesNotMatch(own, /unsafe|https:|google/);
    assert.doesNotMatch(await host.text(), new RegExp(KEY));

    const control = await fetch(url + '?case=3');
    assert.equal(control.headers.get('cross-origin-embedder-policy'), null);

    const frame = await fetch(url + '/frame');
    assert.equal(frame.status, 200);
    assert.equal(frame.headers.get('cross-origin-embedder-policy'), 'require-corp');
    assert.equal(frame.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    const policy = frame.headers.get('content-security-policy');
    const nonce = /'nonce-([^']+)'/.exec(policy)[1];
    assert.match(policy, /sandbox allow-scripts/);
    const text = await frame.text();
    assert.ok(text.includes('<script nonce="' + nonce + '">'));
    assert.ok(text.includes(KEY));

    const second = await fetch(url + '/frame?case=2');
    assert.equal(second.headers.get('cross-origin-embedder-policy'), 'credentialless');
    assert.notEqual(
      /'nonce-([^']+)'/.exec(second.headers.get('content-security-policy'))[1],
      nonce,
    );

    const open = await fetch(url + '/frame?case=4');
    assert.equal(open.headers.get('cross-origin-embedder-policy'), null);
    assert.doesNotMatch(open.headers.get('content-security-policy'), /sandbox/);

    const script = await fetch(url + '/host.js');
    assert.match(script.headers.get('content-type'), /javascript/);
    assert.match(await script.text(), /event\.source !== frame\.contentWindow/);
    assert.match((await fetch(url + '/host.css')).headers.get('content-type'), /css/);
  });
});
