import test from 'node:test';
import assert from 'node:assert/strict';
import { browserSecurity } from '../server/browser-security.mts';
import { reviewZap } from '../qa/zap-policy.mjs';

const url = 'http://127.0.0.1:37389';
const report = (alerts) => ({
  '@programName': 'ZAP',
  site: [{ '@name': url, alerts }],
});
const alert = (pluginid, riskcode, evidence, path = '/') => ({
  pluginid,
  riskcode,
  confidence: '1',
  name: 'Synthetic scanner finding',
  count: '1',
  instances: [{ uri: url + path, method: 'GET', evidence }],
});
const check = (alerts, status = 2) =>
  reviewZap(status, report(alerts), url, () => 'public static value 1633899596');

test('browser policy denies remote styles and only enables configured S3 upload endpoints', () => {
  const rules = browserSecurity({}).contentSecurityPolicy.directives;
  assert.deepEqual(rules.styleSrc, ["'self'"]);
  assert.deepEqual(rules.fontSrc, ["'self'"]);
  assert.deepEqual(rules.frameAncestors, ["'none'"]);
  // No frame at all, unless the place picker's map has its key: then the app's own map page.
  assert.deepEqual(rules.frameSrc, ["'none'"]);
  const mapped = browserSecurity({
    GOOGLE_MAPS_BROWSER_KEY: 'fictional-browser-key-for-tests-0123456789',
  }).contentSecurityPolicy.directives;
  assert.deepEqual(mapped.frameSrc, ["'self'"]);
  assert.deepEqual(mapped.scriptSrc, ["'self'"]);
  assert.deepEqual(mapped.connectSrc, ["'self'"]);
  assert.deepEqual(
    browserSecurity({ GOOGLE_MAPS_BROWSER_KEY: 'x' }).contentSecurityPolicy.directives.frameSrc,
    ["'none'"],
  );
  assert.deepEqual(rules.connectSrc, ["'self'"]);
  const vault = browserSecurity({
    VAULT_ENABLED: 'true',
    VAULT_BUCKET: 'fictional-private-vault',
    AWS_REGION: 'ap-south-1',
  }).contentSecurityPolicy.directives;
  assert.deepEqual(vault.connectSrc, [
    "'self'",
    'https://fictional-private-vault.s3.ap-south-1.amazonaws.com',
    'https://s3.ap-south-1.amazonaws.com',
  ]);
  assert.deepEqual(
    browserSecurity({
      VAULT_ENABLED: 'true',
      VAULT_BUCKET: 'evil.com;*',
      AWS_REGION: 'ap-south-1',
    }).contentSecurityPolicy.directives.connectSrc,
    ["'self'"],
  );
});

test('ZAP gate accepts only reviewed informational observations and static constants', () => {
  assert.equal(check([alert('10049', '0', 'no-store')]).ok, true);
  assert.equal(
    check([
      alert('10109', '0', '<script type="module" crossorigin src="/assets/index-Abc.js"></script>'),
    ]).ok,
    true,
  );
  assert.equal(check([alert('10096', '1', '1633899596', '/assets/index-Abc.js')]).ok, true);
  assert.equal(check([alert('10096', '1', '1633899596', '/api/v2/groups')]).ok, false);
  assert.equal(check([alert('10096', '1', '1234567890', '/assets/index-Abc.js')]).ok, false);
  assert.equal(check([alert('10055', '2', "style-src 'unsafe-inline'")]).ok, false);
  assert.equal(check([alert('10049', '1', 'no-store')]).ok, false);
  assert.equal(check([alert('10049', '0', 'no-store')], 1).ok, false);
  assert.equal(check([], 2).ok, false);
  assert.equal(reviewZap(0, {}, url, () => '').ok, false);
  assert.equal(
    reviewZap(
      2,
      report([alert('10096', '1', '1633899596', '/assets/index-Abc.js')]),
      url,
      () => 'different bundle',
    ).ok,
    false,
  );
});
