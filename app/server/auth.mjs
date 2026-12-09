import mongoose from 'mongoose';
import { SignJWT } from 'jose';
import { randomBytes } from 'node:crypto';
import { tx, oid } from './db.mjs';
import { Fault, ensure } from './rules.mjs';
import { input, output, dto } from './contracts.mjs';
import {
  identifier,
  passwordHash,
  passwordMatches,
  secret,
  hash,
  keyedHash,
  base32,
  matchTotp,
  seal,
  unseal,
} from './identity.mjs';
const id = () => new mongoose.Types.ObjectId(),
  days = 30 * 86400000;
const cookie = 'cc_refresh_token';
const cookieOptions = { httpOnly: true, sameSite: 'strict', secure: false, path: '/api/v2/auth' }; // HTTP loopback staging ONLY.
const allowedOrigins = new Set(['http://127.0.0.1:5173', 'http://127.0.0.1:8080']);
export function mountAuth(api, db, auth, sessionCheck) {
  const c = (n) => db.collection(n),
    key = new TextEncoder().encode(process.env.JWT_SECRET);
  const origin = (req) => ensure(allowedOrigins.has(req.get('Origin')), 403, 'INVALID_ORIGIN');
  const readCookie = (req) => {
    const values = (req.get('Cookie') || '')
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(cookie + '='));
    return values.length === 1 ? values[0].slice(cookie.length + 1) : '';
  };
  const cookieClear = (res) => res.clearCookie(cookie, cookieOptions);
  const limited = new Map(); // local single process limiter; persistent counters below for identifier attempts.
  function throttle(req) {
    const k = req.ip,
      now = Date.now();
    for (const [a, b] of limited) if (b.until <= now) limited.delete(a);
    const prev = limited.get(k) || { count: 0, until: now + 60000 };
    prev.count++;
    limited.set(k, prev);
    ensure(prev.count <= 30, 429, 'RATE_LIMITED');
  }
  async function limitIdentifier(purpose, email, max = 8) {
    const now = Date.now(),
      window = Math.floor(now / 600000),
      k = keyedHash(key, purpose + ':' + email + ':' + window);
    const r = await c('auth_attempts').findOneAndUpdate(
      { _id: k },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 600000) } },
      { upsert: true, returnDocument: 'after' },
    );
    ensure(r.count <= max, 429, 'RATE_LIMITED');
  }
  const common = (req, path) => {
    origin(req);
    throttle(req);
    if (path) input(path, 'post', req.body);
  };
  async function newSession(user, s, mfaAt = null) {
    const now = new Date(),
      sid = id(),
      familyId = id(),
      raw = secret(),
      expiresAt = new Date(+now + days);
    await c('sessions').insertOne(
      { _id: sid, userId: user._id, familyId, expiresAt, createdAt: now, mfaAt, revokedAt: null },
      { session: s },
    );
    await c('refresh_tokens').insertOne(
      {
        _id: id(),
        sessionId: sid,
        familyId,
        userId: user._id,
        tokenHash: hash(raw),
        expiresAt,
        purgeAfter: expiresAt,
        createdAt: now,
        consumedAt: null,
      },
      { session: s },
    );
    return { user, sid, raw, expiresAt };
  }
  async function reply(res, result) {
    const { user, sid, raw, expiresAt } = result;
    const accessToken = await new SignJWT({ sid: String(sid), epoch: user.sessionEpoch })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(user._id))
      .setIssuer('carecircle-local')
      .setAudience('carecircle-api')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(key);
    res.cookie(cookie, raw, { ...cookieOptions, maxAge: Math.max(0, +expiresAt - Date.now()) });
    res.json(
      output('Auth', {
        accessToken,
        user: dto('User', { ...user, mfaEnabled: !!user.mfaEnabled }),
        expiresIn: 900,
      }),
    );
  }
  api.post('/auth/register', async (req, res) => {
    common(req, '/auth/register');
    const email = identifier(req.body.identifier);
    await limitIdentifier('register', email, 4);
    const name = req.body.name.trim();
    ensure(name, 422, 'VALIDATION_FAILED');
    const encoded = await passwordHash(req.body.password);
    // Existing identities are never overwritten. Generic response avoids enumeration.
    try {
      await c('users').insertOne({
        _id: id(),
        synthetic: true,
        emailNormalized: email,
        name,
        timezone: 'Asia/Kolkata',
        passwordHash: encoded,
        sessionEpoch: 1,
        mfaEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        version: 1,
      });
    } catch (e) {
      if (e.code !== 11000) throw e;
    }
    res.status(202).end();
  });
  api.post('/auth/verify', async (req, res) => {
    common(req, '/auth/verify');
    const email = identifier(req.body.identifier);
    await limitIdentifier('verify', email);
    const result = await tx(async (s) => {
      const opt = { session: s },
        now = new Date();
      const u = await c('users').findOne(
        { emailNormalized: email, synthetic: true, emailVerifiedAt: null, disabledAt: null },
        opt,
      );
      if (!u) return null;
      const challenge = await c('identity_challenges').findOneAndUpdate(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_VERIFY',
          consumedAt: null,
          expiresAt: { $gt: now },
          secretHash: keyedHash(key, email + ':' + req.body.code),
        },
        { $set: { consumedAt: now } },
        { ...opt, returnDocument: 'after' },
      );
      if (!challenge) return null;
      const verified = await c('users').findOneAndUpdate(
        { _id: u._id, emailVerifiedAt: null },
        { $set: { emailVerifiedAt: now, updatedAt: now }, $inc: { version: 1 } },
        { ...opt, returnDocument: 'after' },
      );
      ensure(verified, 409, 'VERSION_CONFLICT');
      return newSession(verified, s);
    });
    ensure(result, 401, 'INVALID_CREDENTIALS');
    await reply(res, result);
  });
  api.post('/auth/login', async (req, res) => {
    common(req, '/auth/login');
    const email = identifier(req.body.identifier);
    await limitIdentifier('login', email);
    const user = await c('users').findOne({
      emailNormalized: email,
      synthetic: true,
      disabledAt: null,
    });
    const ok = await passwordMatches(req.body.password, user?.passwordHash);
    ensure(ok && user?.emailVerifiedAt, 401, 'INVALID_CREDENTIALS');
    const result = await tx(async (s) => {
      const opt = { session: s },
        u = await c('users').findOne(
          {
            _id: user._id,
            passwordHash: user.passwordHash,
            sessionEpoch: user.sessionEpoch,
            disabledAt: null,
          },
          opt,
        );
      ensure(u, 401, 'INVALID_CREDENTIALS');
      await c('users').updateOne(
        { _id: u._id, sessionEpoch: u.sessionEpoch },
        { $inc: { authFence: 1 } },
        opt,
      );
      let mfaAt = null;
      if (u.mfaEnabled) {
        const step = matchTotp(
          unseal(u.mfaSecretEncrypted, key),
          req.body.mfaCode,
          Date.now(),
          u.mfaLastStep,
        );
        ensure(step !== null, 401, 'MFA_REQUIRED');
        const r = await c('users').updateOne(
          { _id: u._id, mfaLastStep: { $lt: step } },
          { $set: { mfaLastStep: step } },
          opt,
        );
        ensure(r.matchedCount === 1, 401, 'MFA_REQUIRED');
        mfaAt = new Date();
      }
      return newSession(u, s, mfaAt);
    });
    await reply(res, result);
  });
  api.post('/auth/refresh', async (req, res) => {
    common(req);
    const raw = readCookie(req);
    ensure(/^[A-Za-z0-9_-]{43}$/.test(raw), 401, 'INVALID_TOKEN');
    const result = await tx(async (s) => {
      const opt = { session: s },
        now = new Date(),
        old = await c('refresh_tokens').findOne({ tokenHash: hash(raw) }, opt);
      if (!old || old.revokedAt || +old.expiresAt <= +now) return { error: 'SESSION_REVOKED' };
      const session = await c('sessions').findOne(
        { _id: old.sessionId, userId: old.userId, revokedAt: null, expiresAt: { $gt: now } },
        opt,
      );
      if (!session) return { error: 'SESSION_REVOKED' };
      if (old.consumedAt) {
        if (+now - +old.consumedAt <= 5000) return { error: 'REFRESH_IN_PROGRESS' };
        await c('sessions').updateOne({ _id: session._id }, { $set: { revokedAt: now } }, opt);
        await c('refresh_tokens').updateMany(
          { familyId: old.familyId },
          { $set: { revokedAt: now } },
          opt,
        );
        return { error: 'SESSION_REVOKED' };
      }
      const u = await c('users').findOne(
        { _id: old.userId, synthetic: true, disabledAt: null, emailVerifiedAt: { $type: 'date' } },
        opt,
      );
      if (!u) return { error: 'SESSION_REVOKED' };
      const next = secret(),
        replacementId = id();
      const claimed = await c('refresh_tokens').updateOne(
        { _id: old._id, consumedAt: null, revokedAt: null },
        { $set: { consumedAt: now, replacementId } },
        opt,
      );
      ensure(claimed.matchedCount === 1, 409, 'REFRESH_IN_PROGRESS');
      await c('sessions').updateOne(
        { _id: session._id, revokedAt: null },
        { $set: { lastUsedAt: now } },
        opt,
      );
      await c('refresh_tokens').insertOne(
        {
          _id: replacementId,
          sessionId: session._id,
          familyId: old.familyId,
          userId: u._id,
          tokenHash: hash(next),
          expiresAt: session.expiresAt,
          purgeAfter: session.expiresAt,
          createdAt: now,
          consumedAt: null,
        },
        opt,
      );
      return { user: u, sid: session._id, raw: next, expiresAt: session.expiresAt };
    });
    if (result.error) {
      if (result.error !== 'REFRESH_IN_PROGRESS') cookieClear(res);
      throw new Fault(result.error === 'REFRESH_IN_PROGRESS' ? 409 : 401, result.error);
    }
    await reply(res, result);
  });
  for (const all of [false, true])
    api.post('/auth/' + (all ? 'logout-all' : 'logout'), async (req, res) => {
      common(req);
      const a = await auth(req);
      await tx(async (s) => {
        await sessionCheck(a, s);
        const opt = { session: s },
          now = new Date(),
          filter = all ? { userId: a.userId } : { _id: a.sid, userId: a.userId };
        if (all)
          await c('users').updateOne(
            { _id: a.userId },
            { $inc: { sessionEpoch: 1, authFence: 1 } },
            opt,
          );
        await c('sessions').updateMany(filter, { $set: { revokedAt: now } }, opt);
        await c('refresh_tokens').updateMany(
          all ? { userId: a.userId } : { sessionId: a.sid },
          { $set: { revokedAt: now } },
          opt,
        );
      });
      cookieClear(res);
      res.status(204).end();
    });
  api.post('/auth/mfa/step-up', async (req, res) => {
    common(req, '/auth/mfa/step-up');
    const a = await auth(req);
    await limitIdentifier('mfa-step-up', String(a.userId));
    await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s };
      const u = await c('users').findOne(
        { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, mfaEnabled: true },
        opt,
      );
      ensure(u, 403, 'MFA_NOT_ENROLLED');
      const step = matchTotp(
        unseal(u.mfaSecretEncrypted, key),
        req.body.code,
        Date.now(),
        u.mfaLastStep,
      );
      ensure(step !== null, 422, 'MFA_CODE_INVALID_OR_REUSED');
      const r = await c('users').updateOne(
        { _id: u._id, mfaLastStep: { $lt: step }, sessionEpoch: a.epoch },
        { $set: { mfaLastStep: step } },
        opt,
      );
      ensure(r.matchedCount === 1, 422, 'MFA_CODE_INVALID_OR_REUSED');
      const updated = await c('sessions').updateOne(
        { _id: a.sid, userId: a.userId, revokedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { mfaAt: new Date() } },
        opt,
      );
      ensure(updated.matchedCount === 1, 401, 'SESSION_REVOKED');
    });
    res.status(204).end();
  });
  api.post('/auth/mfa/enroll', async (req, res) => {
    common(req);
    const a = await auth(req),
      bytes = randomBytes(20),
      encoded = base32(bytes),
      enrollmentId = id();
    const user = await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s },
        u = await c('users').findOne({ _id: a.userId }, opt);
      await c('users').updateOne({ _id: a.userId }, { $inc: { authFence: 1 } }, opt);
      ensure(!u.mfaEnabled && u.passwordHash, 409, 'MFA_ALREADY_ENABLED');
      await c('mfa_enrollments').deleteMany({ userId: a.userId }, opt);
      await c('mfa_enrollments').insertOne(
        {
          _id: enrollmentId,
          userId: a.userId,
          sessionId: a.sid,
          secretEncrypted: seal(bytes, key),
          expiresAt: new Date(Date.now() + 600000),
        },
        opt,
      );
      return u;
    });
    res.json({
      enrollmentId: String(enrollmentId),
      secret: encoded,
      otpauthUri:
        'otpauth://totp/CareCircle:' +
        encodeURIComponent(user.emailNormalized) +
        '?secret=' +
        encoded +
        '&issuer=CareCircle',
    });
  });
  api.post('/auth/mfa/confirm', async (req, res) => {
    common(req, '/auth/mfa/confirm');
    const a = await auth(req);
    await limitIdentifier('mfa', String(a.userId));
    await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s },
        now = new Date(),
        en = await c('mfa_enrollments').findOne(
          {
            _id: oid(req.body.enrollmentId),
            userId: a.userId,
            sessionId: a.sid,
            expiresAt: { $gt: now },
          },
          opt,
        );
      ensure(en, 422, 'INVALID_REQUEST');
      const step = matchTotp(unseal(en.secretEncrypted, key), req.body.code);
      ensure(step !== null, 401, 'MFA_REQUIRED');
      const updated = await c('users').updateOne(
        { _id: a.userId, mfaEnabled: false },
        { $set: { mfaEnabled: true, mfaSecretEncrypted: en.secretEncrypted, mfaLastStep: step } },
        opt,
      );
      ensure(updated.matchedCount === 1, 409, 'MFA_ALREADY_ENABLED');
      await c('sessions').updateOne({ _id: a.sid }, { $set: { mfaAt: now } }, opt);
      await c('sessions').updateMany(
        { userId: a.userId, _id: { $ne: a.sid } },
        { $set: { revokedAt: now } },
        opt,
      );
      await c('mfa_enrollments').deleteOne({ _id: en._id }, opt);
    });
    res.status(204).end();
  });
}
