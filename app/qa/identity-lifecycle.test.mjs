import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { baseUrl, fixture, qaDatabase, expectedDatabase } from './fixtures.mjs';
import { challengeHash, hash, totp, unseal } from '../server/identity.mts';
import { loadKeyring } from '../server/keys.mts';
import { output } from '../server/contracts.mts';
import { issueChallenge, reserveEmailBudget } from '../server/challenges.mts';

let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, expectedDatabase());
});
after(async () => {
  await mongoose.disconnect();
});
const oid = () => new mongoose.Types.ObjectId();
const code = () => String(randomInt(0, 1000000)).padStart(6, '0');
const challengeKey = () => loadKeyring().current.key('challenge');
const password = () => randomBytes(24).toString('hex');
async function request(
  path,
  { method = 'POST', body, token, cookie, origin = baseUrl(), key = randomUUID() } = {},
) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Origin: origin,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method !== 'GET' ? { 'Idempotency-Key': key } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : null;
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data, headers: response.headers };
}
function deny(r, status, expected) {
  assert.equal(r.status, status);
  assert.equal(r.data.error.code, expected);
}
function session(r) {
  assert.equal(r.status, 200);
  const a = output('Auth', r.data);
  const header = r.headers.get('set-cookie') ?? '';
  assert.ok(/(?:^|;\s*)HttpOnly(?:;|$)/i.test(header), 'Refresh cookie must be HttpOnly');
  assert.ok(/SameSite=Strict/i.test(header), 'Refresh cookie must be SameSite=Strict');
  assert.ok(/Path=\/api\/v2\/auth(?:;|$)/i.test(header), 'Refresh cookie must be auth-scoped');
  const cookie = header.match(/^cc_refresh_token=[A-Za-z0-9_-]{43}(?=;|$)/)?.[0];
  assert.ok(cookie, 'Missing valid refresh cookie');
  assert.equal(Object.hasOwn(a, 'refreshToken'), false);
  return { token: a.accessToken, cookie, user: a.user };
}
async function challenge(user, purpose, secretHash, expiresAt) {
  await db.collection('identity_challenges').insertOne({
    _id: oid(),
    userId: user,
    purpose,
    secretHash,
    expiresAt,
    purgeAfter: new Date(Date.now() + 86400000),
    consumedAt: null,
  });
}
test('QA-ID-01 real registration, verification, reset and logout revoke old access', async () => {
  const identifier = 'qa-' + oid() + '@example.test',
    claimPassword = password(),
    oldPassword = password(),
    newPassword = password();
  // A first registrant who does not control the mailbox must not keep the account.
  const claim = { name: 'Fictional claimant', identifier, password: claimPassword };
  assert.equal((await request('/auth/register', { body: claim })).status, 202);
  const user = await db.collection('users').findOne({ emailNormalized: identifier });
  assert.ok(user && user.synthetic);
  assert.ok(!user.emailVerifiedAt);
  const registration = { name: 'Fictional identity', identifier, password: oldPassword };
  assert.equal((await request('/auth/register', { body: registration })).status, 202);
  assert.equal(await db.collection('users').countDocuments({ emailNormalized: identifier }), 1);
  const pending = await db.collection('users').findOne({ _id: user._id });
  assert.notEqual(
    pending.passwordHash,
    user.passwordHash,
    'Latest unverified registration ignored',
  );
  assert.equal(pending.name, 'Fictional identity');
  deny(
    await request('/auth/login', { body: { identifier, password: oldPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  const expired = code(),
    valid = code();
  await challenge(
    user._id,
    'SYNTHETIC_VERIFY',
    challengeHash('SYNTHETIC_VERIFY', challengeKey(), identifier, expired),
    new Date(Date.now() - 60000),
  );
  deny(
    await request('/auth/verify', { body: { identifier, code: expired, password: oldPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  await challenge(
    user._id,
    'SYNTHETIC_VERIFY',
    challengeHash('SYNTHETIC_VERIFY', challengeKey(), identifier, valid),
    new Date(Date.now() + 600000),
  );
  deny(
    await request('/auth/verify', { body: { identifier, code: valid, password: claimPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  const verified = session(
    await request('/auth/verify', { body: { identifier, code: valid, password: oldPassword } }),
  );
  deny(
    await request('/auth/verify', { body: { identifier, code: valid, password: oldPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  assert.equal((await request('/groups', { method: 'GET', token: verified.token })).status, 200);
  for (const email of [identifier, 'qa-' + oid() + '@example.test'])
    assert.equal(
      (await request('/auth/password-reset/request', { body: { identifier: email } })).status,
      204,
    );
  const reset = code();
  await challenge(
    user._id,
    'SYNTHETIC_PASSWORD_RESET',
    challengeHash('SYNTHETIC_PASSWORD_RESET', challengeKey(), identifier, reset),
    new Date(Date.now() + 600000),
  );
  const wrong = reset === '000000' ? '000001' : '000000';
  deny(
    await request('/auth/password-reset/confirm', {
      body: { identifier, code: wrong, password: newPassword },
    }),
    401,
    'INVALID_CREDENTIALS',
  );
  assert.equal(
    (
      await request('/auth/password-reset/confirm', {
        body: { identifier, code: reset, password: newPassword },
      })
    ).status,
    204,
  );
  deny(await request('/groups', { method: 'GET', token: verified.token }), 401, 'SESSION_REVOKED');
  deny(await request('/auth/refresh', { cookie: verified.cookie }), 401, 'SESSION_REVOKED');
  deny(
    await request('/auth/password-reset/confirm', {
      body: { identifier, code: reset, password: oldPassword },
    }),
    401,
    'INVALID_CREDENTIALS',
  );
  deny(
    await request('/auth/login', { body: { identifier, password: oldPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  deny(
    await request('/auth/login', { body: { identifier, password: claimPassword } }),
    401,
    'INVALID_CREDENTIALS',
  );
  const verifiedName = (await db.collection('users').findOne({ _id: user._id })).name;
  assert.equal(
    (await request('/auth/register', { body: { ...claim, password: password() } })).status,
    202,
  );
  assert.equal((await db.collection('users').findOne({ _id: user._id })).name, verifiedName);
  const current = session(
    await request('/auth/login', { body: { identifier, password: newPassword } }),
  );
  assert.equal((await request('/auth/logout', { token: current.token })).status, 204);
  deny(await request('/groups', { method: 'GET', token: current.token }), 401, 'SESSION_REVOKED');
});
test('QA-ID-02 concurrent refresh, rotation grace, reuse revocation and independent session', async () => {
  const f = await fixture(db),
    a = f.actors.caregiver;
  const body = { identifier: a.email, password: a.password };
  const first = session(await request('/auth/login', { body }));
  const independent = session(await request('/auth/login', { body }));
  const results = await Promise.all([
    request('/auth/refresh', { cookie: first.cookie }),
    request('/auth/refresh', { cookie: first.cookie }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const rotated = session(results.find((r) => r.status === 200));
  const rejected = results.find((r) => r.status === 409);
  deny(rejected, 409, 'REFRESH_IN_PROGRESS');
  assert.equal(rejected.headers.has('set-cookie'), false);
  assert.ok(first.cookie !== rotated.cookie, 'Refresh secret did not rotate');
  const old = await db
    .collection('refresh_tokens')
    .findOne({ tokenHash: hash(first.cookie.split('=')[1]) });
  assert.ok(old.consumedAt && old.replacementId);
  assert.equal(await db.collection('refresh_tokens').countDocuments({ familyId: old.familyId }), 2);
  await delay(5200);
  deny(await request('/auth/refresh', { cookie: first.cookie }), 401, 'SESSION_REVOKED');
  deny(await request('/groups', { method: 'GET', token: rotated.token }), 401, 'SESSION_REVOKED');
  deny(await request('/auth/refresh', { cookie: rotated.cookie }), 401, 'SESSION_REVOKED');
  assert.equal((await request('/groups', { method: 'GET', token: independent.token })).status, 200);
  assert.equal((await request('/auth/logout', { token: independent.token })).status, 204);
  deny(
    await request('/groups', { method: 'GET', token: independent.token }),
    401,
    'SESSION_REVOKED',
  );
});
test('QA-ID-03 MFA enrollment, consent-bound creator-only group, and code replay denial', async () => {
  const f = await fixture(db),
    a = f.actors.outsider;
  const current = session(
    await request('/auth/login', { body: { identifier: a.email, password: a.password } }),
  );
  const body = {
    name: 'Synthetic new circle',
    timezone: 'Asia/Kolkata',
    recipient: { name: 'Fictional recipient' },
    consent: { authorityType: 'SELF', noticeVersion: 'synthetic-v1', scope: 'SYNTHETIC_TEST_ONLY' },
  };
  deny(
    await request('/groups', {
      token: current.token,
      body: { ...body, consent: { ...body.consent, scope: 'UNACCEPTED' } },
    }),
    422,
    'CONSENT_REQUIRED',
  );
  deny(await request('/groups', { token: current.token, body }), 403, 'MFA_REQUIRED');
  const enrollment = await request('/auth/mfa/enroll', { token: current.token });
  assert.equal(enrollment.status, 200);
  assert.match(enrollment.data.enrollmentId, /^[a-f0-9]{24}$/);
  const en = await db
    .collection('mfa_enrollments')
    .findOne({ _id: new mongoose.Types.ObjectId(enrollment.data.enrollmentId), userId: a.userId });
  assert.ok(en);
  const bytes = unseal(en.secretEncrypted, loadKeyring());
  const mfaCode = totp(bytes, Math.floor(Date.now() / 30000));
  assert.equal(
    (
      await request('/auth/mfa/confirm', {
        token: current.token,
        body: { enrollmentId: enrollment.data.enrollmentId, code: mfaCode },
      })
    ).status,
    204,
  );
  const key = randomUUID();
  const created = await request('/groups', { token: current.token, body, key });
  assert.equal(created.status, 201);
  const group = output('Group', created.data);
  assert.equal(group.role, 'PRIMARY_ADMIN');
  assert.equal(group.recipient.gender, 'UNKNOWN');
  assert.equal(group.recipient.bloodGroup, 'UNKNOWN');
  assert.equal(group.recipient.allergies, null);
  assert.equal(group.recipient.chronicConditions, null);
  assert.deepEqual(group.emergencyContacts, []);
  assert.equal((await request('/groups', { token: current.token, body, key })).data.id, group.id);
  assert.equal(
    await db
      .collection('group_memberships')
      .countDocuments({ groupId: new mongoose.Types.ObjectId(group.id), removedAt: null }),
    1,
  );
  deny(
    await request('/groups/' + group.id + '/snapshot', {
      method: 'GET',
      token: f.actors.family.token,
    }),
    403,
    'NOT_GROUP_MEMBER',
  );
  const timeline = await request('/groups/' + group.id + '/timeline?entryType=GROUP_CREATED', {
    method: 'GET',
    token: current.token,
  });
  assert.equal(timeline.status, 200);
  assert.equal(output('TimelinePage', timeline.data).items.length, 1);
  deny(
    await request('/auth/login', { body: { identifier: a.email, password: a.password, mfaCode } }),
    401,
    'MFA_REQUIRED',
  );
});

test('QA-ID-04 issued email challenges replace open codes, honor the resend cooldown and the send budget', async () => {
  // Earlier tests in this file use the per-IP auth allowance (30 per minute); start a new window.
  await delay(61000);
  const identifier = 'qa-' + oid() + '@example.test',
    secret = challengeKey(),
    chosen = password();
  const registration = { name: 'Fictional email identity', identifier, password: chosen };
  assert.equal((await request('/auth/register', { body: registration })).status, 202);
  assert.equal(await issueChallenge(db, secret, identifier, 'SYNTHETIC_PASSWORD_RESET'), null);
  assert.equal(
    await issueChallenge(db, secret, 'qa-' + oid() + '@example.test', 'SYNTHETIC_VERIFY'),
    null,
  );
  const issuedAt = new Date();
  const first = await issueChallenge(db, secret, identifier, 'SYNTHETIC_VERIFY', issuedAt);
  assert.match(first, /^[0-9]{6}$/);
  // Resend cooldown: no new code within 60 seconds, from the service or the public endpoint.
  assert.equal(
    await issueChallenge(db, secret, identifier, 'SYNTHETIC_VERIFY', new Date(+issuedAt + 59000)),
    null,
  );
  for (const email of [identifier, 'qa-' + oid() + '@example.test'])
    assert.equal(
      (await request('/auth/verify/resend', { body: { identifier: email } })).status,
      202,
    );
  deny(
    await request('/auth/verify/resend', { body: { identifier: 'someone@gmail.com' } }),
    422,
    'SYNTHETIC_IDENTIFIER_REQUIRED',
  );
  const second = await issueChallenge(
    db,
    secret,
    identifier,
    'SYNTHETIC_VERIFY',
    new Date(+issuedAt + 61000),
  );
  assert.match(second, /^[0-9]{6}$/);
  const user = await db.collection('users').findOne({ emailNormalized: identifier });
  assert.equal(
    await db
      .collection('identity_challenges')
      .countDocuments({ userId: user._id, purpose: 'SYNTHETIC_VERIFY', consumedAt: null }),
    1,
  );
  if (first !== second)
    deny(
      await request('/auth/verify', { body: { identifier, code: first, password: chosen } }),
      401,
      'INVALID_CREDENTIALS',
    );
  session(await request('/auth/verify', { body: { identifier, code: second, password: chosen } }));
  assert.equal(await issueChallenge(db, secret, identifier, 'SYNTHETIC_VERIFY'), null);
  assert.match(
    await issueChallenge(db, secret, identifier, 'SYNTHETIC_PASSWORD_RESET'),
    /^[0-9]{6}$/,
  );

  // A far-future UTC day isolates this counter from real sends and from the TTL monitor.
  const day = new Date(Date.UTC(2200 + randomInt(0, 700), randomInt(0, 12), randomInt(1, 28)));
  const budgetId = 'email-budget:' + day.toISOString().slice(0, 10);
  try {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => reserveEmailBudget(db, 3, day)),
    );
    assert.equal(results.filter(Boolean).length, 3);
    assert.equal(await reserveEmailBudget(db, 3, day), false);
    assert.equal((await db.collection('auth_attempts').findOne({ _id: budgetId })).count, 6);
  } finally {
    await db.collection('auth_attempts').deleteOne({ _id: budgetId });
  }
});
test('QA-ID-05 a session that ran out answers SESSION_EXPIRED and keeps its cookie; a later withdrawal still reaches it', async () => {
  // Earlier tests in this file use the per-IP auth allowance (30 per minute); start a new window.
  await delay(61000);
  const day = 86400000,
    memory = 365 * day;
  const f = await fixture(db),
    a = f.actors.caregiver;
  const body = { identifier: a.email, password: a.password };
  const tokens = db.collection('refresh_tokens');
  const rowFor = (s) => tokens.findOne({ tokenHash: hash(s.cookie.split('=')[1]) });

  // The cookie and the newest renewal token outlive the 30-day session by the memory period.
  const login = await request('/auth/login', { body });
  const first = session(login);
  const maxAge = Number(/Max-Age=(\d+)/i.exec(login.headers.get('set-cookie'))?.[1]);
  assert.ok(maxAge > 394 * 86400 && maxAge <= 395 * 86400, 'Cookie lifetime: ' + maxAge);
  const issued = await rowFor(first);
  const live = await db.collection('sessions').findOne({ _id: issued.sessionId });
  assert.equal(+issued.purgeAfter - +live.expiresAt, memory);
  // A replaced token goes when the session ends; its replacement is the one remembered.
  const rotated = session(await request('/auth/refresh', { cookie: first.cookie }));
  assert.equal(+(await rowFor(first)).purgeAfter, +live.expiresAt);
  assert.equal(+(await rowFor(rotated)).purgeAfter - +live.expiresAt, memory);

  // The session reaches the end of its time. Nobody withdrew it.
  const past = new Date(Date.now() - 60000);
  await db.collection('sessions').updateOne({ _id: live._id }, { $set: { expiresAt: past } });
  await tokens.updateMany({ sessionId: live._id }, { $set: { expiresAt: past } });
  deny(await request('/groups', { method: 'GET', token: rotated.token }), 401, 'SESSION_EXPIRED');
  const expired = await request('/auth/refresh', { cookie: rotated.cookie });
  deny(expired, 401, 'SESSION_EXPIRED');
  assert.equal(expired.headers.has('set-cookie'), false, 'An expired session keeps its cookie');
  // A token that was already replaced proves nothing about an ended session, and asking with it
  // does not turn the expiry into a withdrawal.
  deny(await request('/auth/refresh', { cookie: first.cookie }), 401, 'SESSION_REVOKED');
  deny(await request('/auth/refresh', { cookie: rotated.cookie }), 401, 'SESSION_EXPIRED');
  assert.equal((await db.collection('sessions').findOne({ _id: live._id })).revokedAt, null);

  // "Sign out of all devices" on another device reaches the session that had already run out.
  const other = session(await request('/auth/login', { body }));
  assert.equal((await request('/auth/logout-all', { token: other.token })).status, 204);
  const withdrawn = await request('/auth/refresh', { cookie: rotated.cookie });
  deny(withdrawn, 401, 'SESSION_REVOKED');
  assert.match(withdrawn.headers.get('set-cookie') ?? '', /^cc_refresh_token=;/);
  deny(await request('/groups', { method: 'GET', token: rotated.token }), 401, 'SESSION_REVOKED');

  // What the server does not know is refused as withdrawn; no cookie at all is not a session.
  const unknown = 'cc_refresh_token=' + randomBytes(32).toString('base64url');
  deny(await request('/auth/refresh', { cookie: unknown }), 401, 'SESSION_REVOKED');
  deny(await request('/auth/refresh'), 401, 'INVALID_TOKEN');
});
