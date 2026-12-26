import test from 'node:test';
import assert from 'node:assert/strict';
import { hostingConfig } from '../server/hosting.mjs';

test('defaults to loopback staging with insecure-cookie-only HTTP origins', () => {
  const config = hostingConfig({});
  assert.deepEqual(config, {
    hosted: false,
    host: '127.0.0.1',
    port: 8080,
    trustProxyHops: false,
    secureCookies: false,
    allowedOrigins: ['http://127.0.0.1:5173', 'http://127.0.0.1:8080'],
  });
  assert.equal(hostingConfig({ CARE_CIRCLE_PUBLIC_ORIGIN: '' }).hosted, false);
});

test('hosted mode binds publicly, trusts one proxy and requires secure cookies', () => {
  const config = hostingConfig({
    CARE_CIRCLE_PUBLIC_ORIGIN: 'https://care-circle-pilot.onrender.com',
    PORT: '10000',
  });
  assert.deepEqual(config, {
    hosted: true,
    host: '0.0.0.0',
    port: 10000,
    trustProxyHops: 1,
    secureCookies: true,
    allowedOrigins: ['https://care-circle-pilot.onrender.com'],
  });
  assert.equal(
    hostingConfig({ CARE_CIRCLE_PUBLIC_ORIGIN: 'https://a.example.com', TRUST_PROXY_HOPS: '2' })
      .trustProxyHops,
    2,
  );
});

test('rejects unsafe public origins', () => {
  for (const value of [
    'http://app.example.com',
    'https://app.example.com/',
    'https://app.example.com/path',
    'https://app.example.com?x=1',
    'https://user:pw@app.example.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://intranet',
    'https://App.Example.com',
    'not a url',
    '*',
  ])
    assert.throws(
      () => hostingConfig({ CARE_CIRCLE_PUBLIC_ORIGIN: value }),
      /bare https origin/,
      value,
    );
});

test('rejects invalid ports, proxy hops and hosted test mode', () => {
  for (const PORT of ['0', '65536', 'abc', '80.5', '-1'])
    assert.throws(() => hostingConfig({ PORT }), /PORT/, PORT);
  for (const TRUST_PROXY_HOPS of ['0', '4', 'x'])
    assert.throws(
      () => hostingConfig({ CARE_CIRCLE_PUBLIC_ORIGIN: 'https://a.example.com', TRUST_PROXY_HOPS }),
      /TRUST_PROXY_HOPS/,
      TRUST_PROXY_HOPS,
    );
  assert.throws(
    () => hostingConfig({ CARE_CIRCLE_PUBLIC_ORIGIN: 'https://a.example.com', NODE_ENV: 'test' }),
    /NODE_ENV=test/,
  );
});
