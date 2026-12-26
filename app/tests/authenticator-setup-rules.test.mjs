import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_AUTHENTICATOR_LINK_LENGTH,
  authenticatorLink,
  isHandheld,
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
