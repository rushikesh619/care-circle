import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTHENTICATOR_APPS,
  ENROLLMENT_LIFETIME_MS,
  ENROLLMENT_REUSE_MS,
  MAX_AUTHENTICATOR_LINK_LENGTH,
  SETUP_EXPIRED,
  authenticatorLink,
  confirmProblem,
  deviceStores,
  enrollmentExpired,
  guidedStepIndex,
  guidedSteps,
  isHandheld,
  needsNewEnrollment,
  storeLinks,
} from '../src/authenticator-setup-rules.mts';
import { otpauthUri } from '../server/identity.mts';

const agents = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  // An iPad asking for desktop sites, and a Mac: both call themselves Macintosh.
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0',
};
const secret = 'JBSWY3DPEHPK3PXPJBSWY3DP';

test('phones and tablets are told apart from computers', () => {
  for (const name of ['iphone', 'ipad', 'android', 'androidTablet'])
    assert.equal(isHandheld({ userAgent: agents[name], maxTouchPoints: 5 }), true, name);
  for (const name of ['mac', 'windows', 'linux'])
    assert.equal(isHandheld({ userAgent: agents[name], maxTouchPoints: 0 }), false, name);
  // A touch-screen Windows laptop is still a computer: its authenticator is on a phone.
  assert.equal(isHandheld({ userAgent: agents.windows, maxTouchPoints: 10 }), false);
  // With no user-agent text nothing is assumed, whatever the touch screen says.
  assert.equal(isHandheld({ userAgent: '', maxTouchPoints: 5 }), false);
});

test('an iPad that asks for desktop sites is recognised by its touch screen', () => {
  assert.equal(isHandheld({ userAgent: agents.mac, maxTouchPoints: 5 }), true);
  assert.equal(isHandheld({ userAgent: agents.mac, maxTouchPoints: 1 }), false);
});

test('the address the server issues becomes a link, unchanged', () => {
  for (const email of [
    'asha@example.test',
    'asha+care@gmail.com',
    'a.b-c_d@sub.example.co.in',
    '',
  ]) {
    const uri = otpauthUri(email, secret);
    assert.equal(authenticatorLink(uri), uri, email);
  }
  const mocked = 'otpauth://totp/Ovi:qa?secret=' + secret + '&issuer=Ovi';
  assert.equal(authenticatorLink(mocked), mocked);
  // The secret need not come first.
  const reordered = 'otpauth://totp/Ovi:qa?issuer=Ovi&secret=' + secret;
  assert.equal(authenticatorLink(reordered), reordered);
});

test('anything that is not a time-based one-time-password address is never a link', () => {
  for (const uri of [
    '',
    'https://example.com/?secret=' + secret,
    'javascript:alert(1)//otpauth://totp/Ovi:qa?secret=' + secret,
    ' otpauth://totp/Ovi:qa?secret=' + secret,
    'OTPAUTH://totp/Ovi:qa?secret=' + secret,
    'otpauth://hotp/Ovi:qa?secret=' + secret + '&counter=1',
    'otpauth://totp/?secret=' + secret,
    'otpauth://totp/Ovi:qa',
    'otpauth://totp/Ovi:qa?issuer=Ovi',
    'otpauth://totp/Ovi:qa?secret=short',
    'otpauth://totp/Ovi:qa?secret=' + secret.toLowerCase(),
    'otpauth://totp/Ovi:qa?notsecret=' + secret,
    'otpauth://totp/Ovi:qa?secret=' + secret + '#fragment',
    'otpauth://totp/Ovi qa?secret=' + secret,
    'otpauth://totp/Ovi:qa?secret=' + secret + '\nhttps://example.com',
    'otpauth://totp/Ovi:qa?secret=' + secret + '\n',
  ])
    assert.equal(authenticatorLink(uri), null, JSON.stringify(uri));
});

test('an over-long address is refused', () => {
  const base = 'otpauth://totp/Ovi:qa?secret=' + secret + '&issuer=';
  const fits = base + 'x'.repeat(MAX_AUTHENTICATOR_LINK_LENGTH - base.length);
  assert.equal(fits.length, MAX_AUTHENTICATOR_LINK_LENGTH);
  assert.equal(authenticatorLink(fits), fits);
  assert.equal(authenticatorLink(fits + 'x'), null);
});

const android = {
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131 Mobile',
    maxTouchPoints: 5,
  },
  iphone = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
    maxTouchPoints: 5,
  },
  ipadAsMac = {
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605',
    maxTouchPoints: 5,
  },
  mac = { ...ipadAsMac, maxTouchPoints: 0 },
  windows = {
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131',
    maxTouchPoints: 0,
  };

test('the guided path has four named steps and each screen knows its place', () => {
  assert.deepEqual(guidedSteps('Ovi'), ['Get an app', 'Add Ovi', 'Type the code', 'Save codes']);
  assert.deepEqual(
    ['app', 'add', 'code', 'codes'].map((stage) => guidedStepIndex(stage)),
    [0, 1, 2, 3],
  );
});

test('a setup key is asked for only by the screens that show it', () => {
  const now = 1_000_000_000;
  // The opening screen and "Get an app" never start the ten minutes.
  for (const to of ['choose', 'app', 'code'])
    for (const from of ['choose', 'quick', 'app', 'add', 'code'])
      assert.equal(needsNewEnrollment(to, from, null, now), false, from + ' → ' + to);
  // The two screens that show the key ask when there is none yet.
  assert.equal(needsNewEnrollment('quick', 'choose', null, now), true);
  assert.equal(needsNewEnrollment('add', 'app', null, now), true);
});

test('a recent key is kept when going back and forth; an old one is replaced', () => {
  const now = 1_000_000_000,
    minutes = (n) => now - n * 60_000;
  // Switching paths, or stepping back to "Get an app" and forward again, keeps a recent key:
  // it may already be in the person's app.
  assert.equal(needsNewEnrollment('add', 'app', minutes(1), now), false);
  assert.equal(needsNewEnrollment('add', 'quick', minutes(4.9), now), false);
  assert.equal(needsNewEnrollment('quick', 'app', minutes(4.9), now), false);
  // After five minutes too little time is left to add it and type its code.
  assert.equal(ENROLLMENT_REUSE_MS, 5 * 60_000);
  assert.equal(needsNewEnrollment('add', 'app', minutes(5), now), true);
  assert.equal(needsNewEnrollment('quick', 'choose', minutes(7), now), true);
  // Back from the code step: the key in the app stays for as long as the server accepts it.
  assert.equal(needsNewEnrollment('add', 'code', minutes(9.9), now), false);
  assert.equal(needsNewEnrollment('add', 'code', minutes(10), now), true);
});

test('a key expires when the server stops accepting it, ten minutes after it was issued', () => {
  assert.equal(ENROLLMENT_LIFETIME_MS, 600_000);
  assert.equal(enrollmentExpired(0, 599_999), false);
  assert.equal(enrollmentExpired(0, 600_000), true);
  assert.equal(enrollmentExpired(5_000, 5_000), false);
});

test('a refused confirmation is explained where the person can act on it', () => {
  // A wrong code: at the code field, with what to try.
  const wrong = confirmProblem('MFA_REQUIRED');
  assert.equal(wrong.at, 'code');
  assert.match(wrong.text, /^That code was not accepted\./);
  assert.match(wrong.text, /date and time automatically\.$/);
  // A setup the server no longer holds: start again, and say that the old key is dead.
  assert.equal(confirmProblem('INVALID_REQUEST'), SETUP_EXPIRED);
  assert.equal(SETUP_EXPIRED.at, 'expired');
  assert.match(SETUP_EXPIRED.text, /10 minutes/);
  assert.match(SETUP_EXPIRED.text, /earlier one no longer works/);
  assert.equal(confirmProblem('RATE_LIMITED').at, 'form');
  assert.equal(confirmProblem('MFA_ALREADY_ENABLED').at, 'form');
  // Anything else is not the person's to fix: the caller reports it with its reference.
  for (const other of ['DEPENDENCY_UNAVAILABLE', 'SESSION_REVOKED', '', null, undefined, 7])
    assert.equal(confirmProblem(other), null);
});

test('no setup wording says "MFA"', () => {
  for (const code of ['MFA_REQUIRED', 'INVALID_REQUEST', 'RATE_LIMITED', 'MFA_ALREADY_ENABLED'])
    assert.doesNotMatch(confirmProblem(code).text, /MFA|2FA|TOTP|enrol/i);
  assert.doesNotMatch(guidedSteps('Ovi').join(' '), /MFA|2FA|TOTP|enrol/i);
});

test('a phone is offered its own store and a computer both', () => {
  assert.deepEqual(deviceStores(android), ['play']);
  assert.deepEqual(deviceStores(iphone), ['app-store']);
  assert.deepEqual(deviceStores(ipadAsMac), ['app-store']);
  assert.deepEqual(deviceStores(mac), ['play', 'app-store']);
  assert.deepEqual(deviceStores(windows), ['play', 'app-store']);
  assert.deepEqual(
    storeLinks(android).map((link) => link.label),
    ['Google Authenticator on Google Play', 'Microsoft Authenticator on Google Play'],
  );
  assert.deepEqual(
    storeLinks(iphone).map((link) => link.label),
    ['Google Authenticator on the App Store', 'Microsoft Authenticator on the App Store'],
  );
  assert.equal(storeLinks(windows).length, 4);
});

test('every store link is the store’s own https page for a named app', () => {
  assert.deepEqual(
    AUTHENTICATOR_APPS.map((app) => app.name),
    ['Google Authenticator', 'Microsoft Authenticator'],
  );
  for (const app of AUTHENTICATOR_APPS) {
    const play = new URL(app.pages.play),
      apple = new URL(app.pages['app-store']);
    assert.equal(play.origin, 'https://play.google.com');
    assert.equal(play.pathname, '/store/apps/details');
    assert.match(play.searchParams.get('id'), /^[a-z0-9.]+$/);
    assert.equal(apple.origin, 'https://apps.apple.com');
    assert.match(apple.pathname, /^\/app\/[a-z-]+\/id\d+$/);
    assert.equal(apple.search, '');
  }
  assert.equal(
    new URL(AUTHENTICATOR_APPS[0].pages.play).searchParams.get('id'),
    'com.google.android.apps.authenticator2',
  );
  assert.equal(
    new URL(AUTHENTICATOR_APPS[1].pages.play).searchParams.get('id'),
    'com.azure.authenticator',
  );
  assert.match(AUTHENTICATOR_APPS[0].pages['app-store'], /\/id388497605$/);
  assert.match(AUTHENTICATOR_APPS[1].pages['app-store'], /\/id983156458$/);
});
