import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultPreferences,
  emailReachable,
  notificationBudgetCap,
  notificationDigest,
  readPreferences,
  wantsEmail,
} from '../server/notification-email.mts';
import { parsePilotAllowlist } from '../server/pilot-identifiers.mts';

test('preferences default to off and tolerate malformed stored values', () => {
  assert.deepEqual(readPreferences(undefined), defaultPreferences);
  assert.deepEqual(readPreferences({ emailEnabled: 'yes' }), defaultPreferences);
  assert.deepEqual(readPreferences({ emailEnabled: true, emailScope: 'BOGUS' }), {
    emailEnabled: true,
    emailScope: 'ALL',
  });
  assert.deepEqual(readPreferences({ emailEnabled: true, emailScope: 'HIGH_PRIORITY' }), {
    emailEnabled: true,
    emailScope: 'HIGH_PRIORITY',
  });
});

test('scope decides which priorities are emailed', () => {
  const all = { emailEnabled: true, emailScope: 'ALL' };
  const high = { emailEnabled: true, emailScope: 'HIGH_PRIORITY' };
  assert.equal(wantsEmail(all, 'NORMAL'), true);
  assert.equal(wantsEmail(high, 'NORMAL'), false);
  assert.equal(wantsEmail(high, 'HIGH'), true);
  assert.equal(wantsEmail({ ...all, emailEnabled: false }, 'HIGH'), false);
});

test('only verified, invited, real and active addresses are reachable', () => {
  const policy = parsePilotAllowlist('alex@gmail.com,@family.example');
  const verified = new Date('2030-01-01T00:00:00Z');
  const ok = (emailNormalized, extra = {}) =>
    emailReachable(
      { emailNormalized, emailVerifiedAt: verified, disabledAt: null, ...extra },
      policy,
    );
  assert.equal(ok('alex@gmail.com'), true);
  assert.equal(ok('sam@family.example'), true);
  assert.equal(ok('stranger@gmail.com'), false);
  assert.equal(ok('qa@example.test'), false);
  assert.equal(ok('alex@gmail.com', { emailVerifiedAt: null }), false);
  assert.equal(ok('alex@gmail.com', { disabledAt: verified }), false);
  assert.equal(ok(undefined), false);
});

test('a quarter of the daily budget stays reserved for account codes', () => {
  assert.equal(notificationBudgetCap(80), 60);
  assert.equal(notificationBudgetCap(100), 75);
  assert.equal(notificationBudgetCap(3), 2);
  assert.equal(notificationBudgetCap(1), 0);
});

test('digest lists event kinds only, high priority first, with counts and a link', () => {
  const m = notificationDigest(
    'alex@gmail.com',
    [
      { type: 'DOSE_REMINDER', priority: 'NORMAL' },
      { type: 'DOSE_REMINDER', priority: 'NORMAL' },
      { type: 'TASK_OVERDUE', priority: 'HIGH' },
    ],
    'https://pilot.example.com/',
  );
  assert.equal(m.to, 'alex@gmail.com');
  assert.equal(m.subject, 'Action needed: 3 new CareCircle notifications');
  const lines = m.text.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(lines, [
    '- High priority: Handover overdue',
    '- Scheduled dose awaiting confirmation (2)',
  ]);
  assert.match(m.text, /https:\/\/pilot\.example\.com\//);
  assert.match(m.html, /<a href="https:\/\/pilot\.example\.com\/">Open CareCircle<\/a>/);
  assert.match(m.text, /turn email notifications off/);
  const single = notificationDigest(
    'a@b.co',
    [{ type: 'TASK_REMINDER_2H', priority: 'NORMAL' }],
    null,
  );
  assert.equal(single.subject, 'Handover reminder: two-hour window');
  assert.doesNotMatch(single.text, /http/);
  assert.throws(() => notificationDigest('a@b.co', [], null));
});

test('unknown types are labelled safely and HTML is escaped', () => {
  const m = notificationDigest('a@b.co', [{ type: 'NEW_<b>_KIND', priority: 'NORMAL' }], null);
  assert.match(m.text, /New <b> kind/);
  assert.doesNotMatch(m.html, /<b> kind/);
  assert.match(m.html, /&lt;b&gt;/);
});
