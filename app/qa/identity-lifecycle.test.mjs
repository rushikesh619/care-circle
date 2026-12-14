import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { baseUrl, fixture, qaDatabase } from './fixtures.mjs';
import { hash, keyedHash, resetCodeHash, totp, unseal } from '../server/identity.mts';
import { output } from '../server/contracts.mts';

let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, 'carecircle_qa_' + process.env.CARE_CIRCLE_QA_RUN);
});
after(async () => {
  await mongoose.disconnect();
});
const oid = () => new mongoose.Types.ObjectId();
const code = () => String(randomInt(0, 100000000)).padStart(8, '0');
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
    oldPassword = password(),
    newPassword = password();
  const registration = { name: 'Fictional identity', identifier, password: oldPassword };
  assert.equal((await request('/auth/register', { body: registration })).status, 202);
  const user = await db.collection('users').findOne({ emailNormalized: identifier });
  assert.ok(user && user.synthetic);
  assert.ok(!user.emailVerifiedAt);
  assert.equal(
    (await request('/auth/register', { body: { ...registration, password: newPassword } })).status,
    202,
  );
  assert.equal(await db.collection('users').countDocuments({ emailNormalized: identifier }), 1);
  assert.ok(
    (await db.collection('users').findOne({ _id: user._id })).passwordHash === user.passwordHash,
    'Duplicate registration changed credentials',
  );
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
    keyedHash(process.env.JWT_SECRET, identifier + ':' + expired),
    new Date(Date.now() - 60000),
  );
  deny(
    await request('/auth/verify', { body: { identifier, code: expired } }),
    401,
    'INVALID_CREDENTIALS',
  );
  await challenge(
    user._id,
    'SYNTHETIC_VERIFY',
    keyedHash(process.env.JWT_SECRET, identifier + ':' + valid),
    new Date(Date.now() + 600000),
  );
  const verified = session(await request('/auth/verify', { body: { identifier, code: valid } }));
  deny(
    await request('/auth/verify', { body: { identifier, code: valid } }),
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
    resetCodeHash(process.env.JWT_SECRET, identifier, reset),
    new Date(Date.now() + 600000),
  );
  const wrong = reset === '00000000' ? '00000001' : '00000000';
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
  const bytes = unseal(en.secretEncrypted, process.env.JWT_SECRET);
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
