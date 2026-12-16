import mongoose from 'mongoose';
import type { Router, Request, Response, CookieOptions } from 'express';
import type { Auth, SessionCheck, UserRow, SessionRow, Id, Session } from './http-types.mts';
import { isRecord } from './domain-types.mts';
import { SignJWT } from 'jose';
import type { AuthThrottle } from './redis.mts';
import { randomBytes } from 'node:crypto';
import { tx, oid, type Database } from './db.mts';
import { Fault, ensure } from './rules.mts';
import { input, output, dto } from './contracts.mts';
import {
  identifier,
  passwordHash,
  passwordMatches,
  secret,
  hash,
  keyedHash,
  challengeHash,
  base32,
  matchTotp,
  seal,
  unseal,
} from './identity.mts';
import { hostingConfig } from './hosting.mts';
import { includingDeleted } from './data-store.mts';
import { setActor } from './request-context.mts';
import { type ChallengeDelivery, inBackground } from './email.mts';
const id = () => new mongoose.Types.ObjectId(),
  days = 30 * 86400000;
const cookie = 'cc_refresh_token';
const hosting = hostingConfig();
const cookieOptions: CookieOptions = {
  httpOnly: true,
  sameSite: 'strict',
  secure: hosting.secureCookies, // false only for HTTP loopback staging.
  path: '/api/v2/auth',
};
const allowedOrigins = new Set(hosting.allowedOrigins);
type RefreshToken = {
  _id: Id;
  sessionId: Id;
  familyId: Id;
  userId: Id;
  tokenHash: string;
  expiresAt: Date;
  purgeAfter: Date;
  createdAt: Date;
  consumedAt?: Date | null;
  revokedAt?: Date | null;
  replacementId?: Id;
};
type Challenge = {
  _id: Id;
  userId: Id;
  purpose: string;
  secretHash: string;
  expiresAt: Date;
  consumedAt?: Date | null;
  purgeAfter: Date;
};
type Enrollment = { _id: Id; userId: Id; sessionId: Id; secretEncrypted: string; expiresAt: Date };
type Attempt = { _id: string; count: number; expiresAt: Date };
type AuthCollections = {
  users: UserRow;
  sessions: SessionRow;
  refresh_tokens: RefreshToken;
  identity_challenges: Challenge;
  mfa_enrollments: Enrollment;
  auth_attempts: Attempt;
};
type SessionResult = { user: UserRow; sid: Id; raw: string; expiresAt: Date };
type RefreshResult = SessionResult | { error: 'SESSION_REVOKED' | 'REFRESH_IN_PROGRESS' };
function field(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
  return value;
}
function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  ensure(isRecord(body), 400, 'INVALID_REQUEST');
  return body;
}
export function mountAuth(
  api: Router,
  db: Database,
  auth: Auth,
  sessionCheck: SessionCheck,
  distributedThrottle?: AuthThrottle,
  delivery: ChallengeDelivery | null = null,
) {
  const c = <K extends keyof AuthCollections>(n: K) => db.collection<AuthCollections[K]>(n),
    key = new TextEncoder().encode(process.env.JWT_SECRET);

  const origin = (req: Request) => {
    const value = req.get('Origin') ?? '';
    const qaOrigin =
      process.env.NODE_ENV === 'test' &&
      process.env.CARE_CIRCLE_STAGE === 'synthetic-qa' &&
      /^[1-9][0-9]{0,4}$/.test(process.env.PORT ?? '') &&
      value === 'http://127.0.0.1:' + process.env.PORT;
    ensure(allowedOrigins.has(value) || qaOrigin, 403, 'INVALID_ORIGIN');
  };
  const readCookie = (req: Request) => {
    const values = (req.get('Cookie') || '')
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(cookie + '='));
    return values.length === 1 ? values[0].slice(cookie.length + 1) : '';
  };
  const cookieClear = (res: Response) => res.clearCookie(cookie, cookieOptions);
  // Delivery runs after the generic response so timing does not reveal account state.
  const sendChallenge = (kind: 'verify' | 'reset', email: string) => {
    if (delivery)
      inBackground(
        () => delivery.deliver(kind, email),
        (event) => console.warn('Email delivery: ' + event),
      );
  };
  const limited = new Map<string | undefined, { count: number; until: number }>(); // local single process limiter; persistent counters below for identifier attempts.
  function throttle(req: Request) {
    const k = req.ip,
      now = Date.now();
    for (const [a, b] of limited) if (b.until <= now) limited.delete(a);
    const prev = limited.get(k) || { count: 0, until: now + 60000 };
    prev.count++;
    limited.set(k, prev);
    ensure(prev.count <= 30, 429, 'RATE_LIMITED');
  }
  async function limitIdentifier(purpose: string, email: string, max = 8) {
    const now = Date.now(),
      window = Math.floor(now / 600000),
      k = keyedHash(key, purpose + ':' + email + ':' + window);
    const r = await c('auth_attempts').findOneAndUpdate(
      { _id: k },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 600000) } },
      { upsert: true, returnDocument: 'after' },
    );
    ensure(r && r.count <= max, 429, 'RATE_LIMITED');
  }
  const common = async (req: Request, path?: string) => {
    origin(req);
    if (distributedThrottle) await distributedThrottle(req.ip);
    else throttle(req);
    if (path) input(path, 'post', req.body);
  };
  async function newSession(
    user: UserRow,
    s: Session,
    mfaAt: Date | null = null,
  ): Promise<SessionResult> {
    // No token yet: records written while signing in are attributed to the account itself.
    setActor(user._id);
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
  async function reply(res: Response, result: SessionResult) {
    const { user, sid, raw, expiresAt } = result;
    const accessToken = await new SignJWT({ sid: sid.toHexString(), epoch: user.sessionEpoch })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user._id.toHexString())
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
    await common(req, '/auth/register');
    const body = requestBody(req);
    const email = identifier(field(body, 'identifier'));
    await limitIdentifier('register', email, 4);
    const name = field(body, 'name').trim();
    ensure(name, 422, 'VALIDATION_FAILED');
    const encoded = await passwordHash(field(body, 'password'));
    // Verified identities are never overwritten. An unverified identity takes the latest
    // registration's name and password: verification then needs both the emailed code and that
    // password, so whoever registered first cannot pre-claim an address they do not control.
    // The generic response avoids enumeration.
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
      if (!isRecord(e) || e.code !== 11000) throw e;
      const now = new Date();
      await c('users').updateOne(
        { emailNormalized: email, synthetic: true, emailVerifiedAt: null, disabledAt: null },
        { $set: { name, passwordHash: encoded, updatedAt: now }, $inc: { version: 1 } },
      );
    }
    res.status(202).end();
    // New or still-unverified accounts receive a fresh code; verified accounts receive nothing.
    sendChallenge('verify', email);
  });
  api.post('/auth/verify/resend', async (req, res) => {
    await common(req, '/auth/verify/resend');
    const email = identifier(field(requestBody(req), 'identifier'));
    await limitIdentifier('verify-resend', email, 4);
    // Generic for unknown, verified and cooling-down accounts; delivery enforces the cooldown.
    res.status(202).end();
    sendChallenge('verify', email);
  });
  api.post('/auth/verify', async (req, res) => {
    await common(req, '/auth/verify');
    const body = requestBody(req);
    const email = identifier(field(body, 'identifier'));
    await limitIdentifier('verify', email);
    const pending = await c('users').findOne({
      emailNormalized: email,
      synthetic: true,
      emailVerifiedAt: null,
      disabledAt: null,
    });
    // Checked before the code is consumed; a mismatch leaves the emailed code usable.
    const ok = await passwordMatches(field(body, 'password'), pending?.passwordHash);
    ensure(ok && pending, 401, 'INVALID_CREDENTIALS');
    const result = await tx(async (s) => {
      const opt = { session: s },
        now = new Date();
      const u = await c('users').findOne(
        {
          _id: pending._id,
          passwordHash: pending.passwordHash,
          emailVerifiedAt: null,
          disabledAt: null,
        },
        opt,
      );
      if (!u) return null;
      const challenge = await c('identity_challenges').findOneAndUpdate(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_VERIFY',
          consumedAt: null,
          expiresAt: { $gt: now },
          secretHash: challengeHash('SYNTHETIC_VERIFY', key, email, field(body, 'code')),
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
    await common(req, '/auth/login');
    const body = requestBody(req);
    const email = identifier(field(body, 'identifier'));
    await limitIdentifier('login', email);
    const user = await c('users').findOne({
      emailNormalized: email,
      synthetic: true,
      disabledAt: null,
    });
    const ok = await passwordMatches(field(body, 'password'), user?.passwordHash);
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
      let mfaAt: Date | null = null;
      if (u.mfaEnabled) {
        ensure(u.mfaSecretEncrypted, 401, 'MFA_REQUIRED');
        const step = matchTotp(
          unseal(u.mfaSecretEncrypted, key),
          body.mfaCode,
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
  api.post('/auth/password-reset/request', async (req, res) => {
    await common(req, '/auth/password-reset/request');
    const email = identifier(field(requestBody(req), 'identifier'));
    await limitIdentifier('password-reset-request', email, 4);
    // Never reveal account existence. Without email delivery the local operator issues codes.
    res.status(204).end();
    sendChallenge('reset', email);
  });
  api.post('/auth/password-reset/confirm', async (req, res) => {
    await common(req, '/auth/password-reset/confirm');
    const body = requestBody(req),
      email = identifier(field(body, 'identifier'));
    await limitIdentifier('password-reset-confirm', email);
    const code = field(body, 'code');
    ensure(/^[0-9]{8}$/.test(code), 401, 'INVALID_CREDENTIALS');
    const encoded = await passwordHash(field(body, 'password'));
    const changed = await tx(async (s) => {
      const opt = { session: s },
        now = new Date();
      const u = await c('users').findOne(
        {
          emailNormalized: email,
          synthetic: true,
          disabledAt: null,
          emailVerifiedAt: { $type: 'date' },
        },
        opt,
      );
      if (!u) return false;
      const challenge = await c('identity_challenges').findOneAndUpdate(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_PASSWORD_RESET',
          consumedAt: null,
          expiresAt: { $gt: now },
          secretHash: challengeHash('SYNTHETIC_PASSWORD_RESET', key, email, code),
        },
        { $set: { consumedAt: now } },
        { ...opt, returnDocument: 'after' },
      );
      if (!challenge) return false;
      const updated = await c('users').updateOne(
        { _id: u._id, sessionEpoch: u.sessionEpoch, disabledAt: null },
        {
          $set: { passwordHash: encoded, updatedAt: now },
          $inc: { version: 1, sessionEpoch: 1, authFence: 1 },
        },
        opt,
      );
      ensure(updated.matchedCount === 1, 409, 'VERSION_CONFLICT');
      await c('sessions').updateMany({ userId: u._id }, { $set: { revokedAt: now } }, opt);
      await c('refresh_tokens').updateMany({ userId: u._id }, { $set: { revokedAt: now } }, opt);
      await c('identity_challenges').updateMany(
        { userId: u._id, purpose: 'SYNTHETIC_PASSWORD_RESET', consumedAt: null },
        { $set: { consumedAt: now } },
        opt,
      );
      await c('mfa_enrollments').deleteMany({ userId: u._id }, opt);
      return true;
    });
    ensure(changed, 401, 'INVALID_CREDENTIALS');
    cookieClear(res);
    res.status(204).end();
  });
  api.post('/auth/refresh', async (req, res) => {
    await common(req);
    const raw = readCookie(req);
    ensure(/^[A-Za-z0-9_-]{43}$/.test(raw), 401, 'INVALID_TOKEN');
    const result = await tx<RefreshResult>(async (s) => {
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
    if ('error' in result) {
      if (result.error !== 'REFRESH_IN_PROGRESS') cookieClear(res);
      throw new Fault(result.error === 'REFRESH_IN_PROGRESS' ? 409 : 401, result.error);
    }
    await reply(res, result);
  });
  for (const all of [false, true])
    api.post('/auth/' + (all ? 'logout-all' : 'logout'), async (req, res) => {
      await common(req);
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
    await common(req, '/auth/mfa/step-up');
    const body = requestBody(req);
    const a = await auth(req);
    await limitIdentifier('mfa-step-up', a.userId.toHexString());
    await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s };
      const u = await c('users').findOne(
        { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, mfaEnabled: true },
        opt,
      );
      ensure(u && u.mfaSecretEncrypted, 403, 'MFA_NOT_ENROLLED');
      const step = matchTotp(
        unseal(u.mfaSecretEncrypted, key),
        field(body, 'code'),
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
    await common(req);
    const a = await auth(req),
      bytes = randomBytes(20),
      encoded = base32(bytes);
    const { user, enrollmentId } = await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s },
        u = await c('users').findOne({ _id: a.userId }, opt);
      await c('users').updateOne({ _id: a.userId }, { $inc: { authFence: 1 } }, opt);
      ensure(u && !u.mfaEnabled && u.passwordHash && u.emailNormalized, 409, 'MFA_ALREADY_ENABLED');
      await c('mfa_enrollments').deleteMany({ userId: a.userId }, opt);
      const enrollment = {
        userId: a.userId,
        sessionId: a.sid,
        secretEncrypted: seal(bytes, key),
        expiresAt: new Date(Date.now() + 600000),
      };
      // userId is unique and deletes are soft, so a previous (now deleted) pending enrollment
      // still holds the key: revive and overwrite it instead of inserting a duplicate.
      const all = includingDeleted(c('mfa_enrollments'));
      const previous = await all.findOne({ userId: a.userId }, opt);
      if (previous) {
        await all.updateOne(
          { _id: previous._id },
          { $set: { ...enrollment, isDeleted: false } },
          opt,
        );
        return { user: u, enrollmentId: previous._id };
      }
      const fresh = id();
      await c('mfa_enrollments').insertOne({ _id: fresh, ...enrollment }, opt);
      return { user: u, enrollmentId: fresh };
    });
    res.json({
      enrollmentId: enrollmentId.toHexString(),
      secret: encoded,
      otpauthUri:
        'otpauth://totp/CareCircle:' +
        encodeURIComponent(user.emailNormalized ?? '') +
        '?secret=' +
        encoded +
        '&issuer=CareCircle',
    });
  });
  api.post('/auth/mfa/confirm', async (req, res) => {
    await common(req, '/auth/mfa/confirm');
    const body = requestBody(req);
    const a = await auth(req);
    await limitIdentifier('mfa', a.userId.toHexString());
    await tx(async (s) => {
      await sessionCheck(a, s);
      const opt = { session: s },
        now = new Date(),
        en = await c('mfa_enrollments').findOne(
          {
            _id: oid(field(body, 'enrollmentId')),
            userId: a.userId,
            sessionId: a.sid,
            expiresAt: { $gt: now },
          },
          opt,
        );
      ensure(en, 422, 'INVALID_REQUEST');
      const step = matchTotp(unseal(en.secretEncrypted, key), field(body, 'code'));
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
