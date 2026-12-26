import mongoose from 'mongoose';
import { syntheticOnly, realFlow, acceptsTestCode } from './app-env.mts';
import { CODE_ATTEMPTS_PER_DAY, DAY_MS, isChallengeCode } from './challenge-policy.mts';
import type { Router, Request, Response, CookieOptions } from 'express';
import type { Auth, SessionCheck, UserRow, SessionRow, Id, Session } from './http-types.mts';
import { isRecord } from './domain-types.mts';
import { loadKeyring, signAccessToken } from './keys.mts';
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
  otpauthUri,
  seal,
  unseal,
} from './identity.mts';
import { hostingConfig } from './hosting.mts';
import { RECOVERY_CODE_COUNT, recoveryCodes, recoveryHash } from './recovery-codes.mts';
import { setActor } from './request-context.mts';
import { type ChallengeDelivery, inBackground } from './email.mts';
import { emailReachable } from './notification-email.mts';
import { environmentPolicy } from './pilot-identifiers.mts';
import {
  renewalCookieMaxAge,
  renewalTokenPurgeAfter,
  sessionRefusal,
  sessionState,
} from './session-state.mts';
const id = () => new mongoose.Types.ObjectId(),
  days = 30 * 86400000;
const cookie = 'cc_refresh_token';
/** An authenticator (or recovery-code) confirmation in the last 10 minutes. */
const recent = (s: SessionRow) => !!s.mfaAt && Date.now() - +s.mfaAt < 600000;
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
type RefreshRefusal = 'SESSION_REVOKED' | 'SESSION_EXPIRED' | 'REFRESH_IN_PROGRESS';
type RefreshResult = SessionResult | { error: RefreshRefusal };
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
    ring = () => loadKeyring(),
    challengeKey = () => ring().current.key('challenge');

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
  async function limitIdentifier(purpose: string, email: string, max = 8, windowMs = 600000) {
    const now = Date.now(),
      window = Math.floor(now / windowMs),
      k = keyedHash(ring().current.key('attempts'), purpose + ':' + email + ':' + window);
    const r = await c('auth_attempts').findOneAndUpdate(
      { _id: k },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * windowMs) } },
      { upsert: true, returnDocument: 'after' },
    );
    ensure(r && r.count <= max, 429, 'RATE_LIMITED');
  }
  /** Limits entries of an emailed code, both in the short window and over the UTC day. */
  async function limitCodeEntry(purpose: string, email: string) {
    await limitIdentifier(purpose, email);
    await limitIdentifier(purpose + '-day', email, CODE_ATTEMPTS_PER_DAY, DAY_MS);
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
        purgeAfter: renewalTokenPurgeAfter(expiresAt),
        createdAt: now,
        consumedAt: null,
      },
      { session: s },
    );
    return { user, sid, raw, expiresAt };
  }
  /**
   * Uses up one recovery code (at sign-in or for an in-app confirmation). False when the value is
   * not an unused code of this account under `epoch`; otherwise the code is removed and audited.
   */
  async function spendRecoveryCode(
    s: Session,
    req: Request,
    u: { _id: Id; mfaRecoveryHashes?: string[] | null },
    epoch: number,
    value: unknown,
    purpose: 'SIGN_IN' | 'STEP_UP',
  ): Promise<boolean> {
    const used = recoveryHash(value);
    if (!used) return false;
    const r = await c('users').updateOne(
      { _id: u._id, sessionEpoch: epoch, mfaEnabled: true, mfaRecoveryHashes: used },
      { $pull: { mfaRecoveryHashes: used } },
      { session: s },
    );
    if (r.matchedCount !== 1) return false;
    await accountEvent(s, req, u._id, 'MFA_RECOVERY_CODE_USED', {
      purpose,
      remaining: Math.max(0, (u.mfaRecoveryHashes?.length ?? 1) - 1),
    });
    return true;
  }
  /** Account-level audit row (no circle); the actor is the account itself. */
  async function accountEvent(
    s: Session,
    req: Request,
    user: Id,
    action: string,
    metadata: Record<string, unknown> = {},
  ) {
    const now = new Date();
    await db.collection('audit_logs').insertOne(
      {
        groupId: null,
        actorType: 'USER',
        actorId: user,
        action,
        entityType: 'USER',
        entityId: user,
        requestId: req.requestId,
        metadata,
        occurredAt: now,
        createdAt: now,
      },
      { session: s },
    );
  }
  async function reply(res: Response, result: SessionResult) {
    const { user, sid, raw, expiresAt } = result;
    const accessToken = await signAccessToken(ring(), {
      sub: user._id.toHexString(),
      sid: sid.toHexString(),
      epoch: user.sessionEpoch,
    });
    // The cookie outlives the session, so that a session which ran out can still be told from
    // one that was withdrawn (session-state.mts). It renews nothing once the session has ended.
    res.cookie(cookie, raw, {
      ...cookieOptions,
      maxAge: renewalCookieMaxAge(expiresAt, Date.now()),
    });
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
        synthetic: !realFlow(),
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
        { emailNormalized: email, ...syntheticOnly(), emailVerifiedAt: null, disabledAt: null },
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
    await limitCodeEntry('verify', email);
    const pending = await c('users').findOne({
      emailNormalized: email,
      ...syntheticOnly(),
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
      // The test code (dev only) satisfies any issued, unexpired challenge; otherwise the
      // emailed code must hash to the stored secret.
      const verifyMatch = acceptsTestCode(field(body, 'code'))
        ? {}
        : {
            secretHash: challengeHash(
              'SYNTHETIC_VERIFY',
              challengeKey(),
              email,
              field(body, 'code'),
            ),
          };
      const challenge = await c('identity_challenges').findOneAndUpdate(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_VERIFY',
          consumedAt: null,
          expiresAt: { $gt: now },
          ...verifyMatch,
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
      ...syntheticOnly(),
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
      if (u.mfaEnabled && body.mfaCode === undefined && body.recoveryCode !== undefined) {
        // A recovery code replaces the authenticator code once; it is removed as it is used.
        ensure(
          await spendRecoveryCode(s, req, u, u.sessionEpoch, body.recoveryCode, 'SIGN_IN'),
          401,
          'MFA_REQUIRED',
        );
        mfaAt = new Date();
      } else if (u.mfaEnabled && acceptsTestCode(body.mfaCode)) {
        // The test code (dev only) stands in for the authenticator code.
        mfaAt = new Date();
      } else if (u.mfaEnabled) {
        ensure(u.mfaSecretEncrypted, 401, 'MFA_REQUIRED');
        const step = matchTotp(
          unseal(u.mfaSecretEncrypted, ring()),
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
    await limitCodeEntry('password-reset-confirm', email);
    const code = field(body, 'code');
    ensure(isChallengeCode(code), 401, 'INVALID_CREDENTIALS');
    const encoded = await passwordHash(field(body, 'password'));
    const changed = await tx(async (s) => {
      const opt = { session: s },
        now = new Date();
      const u = await c('users').findOne(
        {
          emailNormalized: email,
          ...syntheticOnly(),
          disabledAt: null,
          emailVerifiedAt: { $type: 'date' },
        },
        opt,
      );
      if (!u) return false;
      const resetMatch = acceptsTestCode(code)
        ? {}
        : { secretHash: challengeHash('SYNTHETIC_PASSWORD_RESET', challengeKey(), email, code) };
      const challenge = await c('identity_challenges').findOneAndUpdate(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_PASSWORD_RESET',
          consumedAt: null,
          expiresAt: { $gt: now },
          ...resetMatch,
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
      if (!old) return { error: 'SESSION_REVOKED' };
      const session = await c('sessions').findOne({ _id: old.sessionId, userId: old.userId }, opt);
      const state = sessionState(session, now, old);
      if (!session || state === 'revoked') return { error: 'SESSION_REVOKED' };
      if (old.consumedAt) {
        // A token that was already replaced proves nothing about a session that has ended.
        if (state === 'expired') return { error: 'SESSION_REVOKED' };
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
        {
          _id: old.userId,
          ...syntheticOnly(),
          disabledAt: null,
          emailVerifiedAt: { $type: 'date' },
        },
        opt,
      );
      if (!u) return { error: 'SESSION_REVOKED' };
      // Ran out and never withdrawn, for an account that is still open: the device may keep
      // what it saved. The cookie is left in place so a later withdrawal still reaches it.
      if (state === 'expired') return { error: sessionRefusal(state) };
      const next = secret(),
        replacementId = id();
      // A replaced token is needed only for the reuse check, so it goes when the session ends.
      const claimed = await c('refresh_tokens').updateOne(
        { _id: old._id, consumedAt: null, revokedAt: null },
        { $set: { consumedAt: now, replacementId, purgeAfter: session.expiresAt } },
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
          purgeAfter: renewalTokenPurgeAfter(session.expiresAt),
          createdAt: now,
          consumedAt: null,
        },
        opt,
      );
      return { user: u, sid: session._id, raw: next, expiresAt: session.expiresAt };
    });
    if ('error' in result) {
      if (result.error === 'SESSION_REVOKED') cookieClear(res);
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
      if (body.recoveryCode !== undefined) {
        // Without the authenticator, one recovery code confirms the session, as at sign-in.
        ensure(
          await spendRecoveryCode(s, req, u, a.epoch, body.recoveryCode, 'STEP_UP'),
          422,
          'MFA_CODE_INVALID_OR_REUSED',
        );
      } else if (acceptsTestCode(field(body, 'code'))) {
        // The test code (dev only) confirms the session without the authenticator.
      } else {
        const step = matchTotp(
          unseal(u.mfaSecretEncrypted, ring()),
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
      }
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
      const session = await sessionCheck(a, s);
      const opt = { session: s },
        u = await c('users').findOne({ _id: a.userId }, opt);
      await c('users').updateOne({ _id: a.userId }, { $inc: { authFence: 1 } }, opt);
      ensure(u && u.passwordHash && u.emailNormalized, 409, 'MFA_ALREADY_ENABLED');
      // Replacing an enrolled authenticator needs a recent authenticator or recovery-code sign-in.
      if (u.mfaEnabled) ensure(recent(session), 403, 'MFA_REQUIRED');
      // Deleted enrollments are outside the unique userId index, so a fresh one can be inserted.
      await c('mfa_enrollments').deleteMany({ userId: a.userId }, opt);
      const fresh = id();
      await c('mfa_enrollments').insertOne(
        {
          _id: fresh,
          userId: a.userId,
          sessionId: a.sid,
          secretEncrypted: seal(bytes, ring()),
          expiresAt: new Date(Date.now() + 600000),
        },
        opt,
      );
      return { user: u, enrollmentId: fresh };
    });
    res.json({
      enrollmentId: enrollmentId.toHexString(),
      secret: encoded,
      otpauthUri: otpauthUri(user.emailNormalized ?? '', encoded),
    });
  });
  api.post('/auth/mfa/confirm', async (req, res) => {
    await common(req, '/auth/mfa/confirm');
    const body = requestBody(req);
    const a = await auth(req);
    await limitIdentifier('mfa', a.userId.toHexString());
    await tx(async (s) => {
      const session = await sessionCheck(a, s);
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
      const step = matchTotp(unseal(en.secretEncrypted, ring()), field(body, 'code'));
      ensure(step !== null, 401, 'MFA_REQUIRED');
      const u = await c('users').findOne({ _id: a.userId, sessionEpoch: a.epoch }, opt);
      ensure(u, 401, 'SESSION_REVOKED');
      const replacing = !!u.mfaEnabled;
      if (replacing) ensure(recent(session), 403, 'MFA_REQUIRED');
      const updated = await c('users').updateOne(
        { _id: a.userId, mfaEnabled: u.mfaEnabled ?? false, sessionEpoch: a.epoch },
        { $set: { mfaEnabled: true, mfaSecretEncrypted: en.secretEncrypted, mfaLastStep: step } },
        opt,
      );
      ensure(
        updated.matchedCount === 1,
        409,
        replacing ? 'VERSION_CONFLICT' : 'MFA_ALREADY_ENABLED',
      );
      if (replacing) await accountEvent(s, req, a.userId, 'MFA_REPLACED');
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
  api.get('/auth/mfa/recovery-codes', async (req, res) => {
    const a = await auth(req);
    const status = await tx(async (s) => {
      await sessionCheck(a, s);
      const u = await c('users').findOne({ _id: a.userId, sessionEpoch: a.epoch }, { session: s });
      ensure(u, 401, 'SESSION_REVOKED');
      return {
        remaining: u.mfaEnabled ? (u.mfaRecoveryHashes?.length ?? 0) : 0,
        createdAt:
          u.mfaEnabled && u.mfaRecoveryCreatedAt ? u.mfaRecoveryCreatedAt.toISOString() : null,
      };
    });
    res.json(output('MfaRecoveryStatus', status));
  });
  api.post('/auth/mfa/recovery-codes', async (req, res) => {
    await common(req);
    const a = await auth(req);
    await limitIdentifier('mfa-recovery', a.userId.toHexString(), 5);
    const codes = recoveryCodes(RECOVERY_CODE_COUNT);
    const createdAt = await tx(async (s) => {
      const session = await sessionCheck(a, s),
        opt = { session: s },
        now = new Date();
      const u = await c('users').findOne(
        { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null },
        opt,
      );
      ensure(u && u.mfaEnabled, 403, 'MFA_NOT_ENROLLED');
      ensure(recent(session), 403, 'MFA_REQUIRED');
      const r = await c('users').updateOne(
        { _id: a.userId, sessionEpoch: a.epoch, mfaEnabled: true },
        {
          $set: {
            mfaRecoveryHashes: codes.map((code) => recoveryHash(code) ?? ''),
            mfaRecoveryCreatedAt: now,
          },
          $inc: { authFence: 1 },
        },
        opt,
      );
      ensure(r.matchedCount === 1, 409, 'VERSION_CONFLICT');
      await accountEvent(s, req, a.userId, 'MFA_RECOVERY_CODES_GENERATED');
      return now;
    });
    // Shown once: never cache the response.
    res.set('Cache-Control', 'no-store');
    res.json(output('MfaRecoveryCodes', { codes, createdAt: createdAt.toISOString() }));
  });
  // "Email me a copy": only on request, only to the account's own verified address, and only
  // codes the caller already holds, so this cannot send arbitrary text or anyone else's codes
  // (owner decision, 24 Dec 2026).
  api.post('/auth/mfa/recovery-codes/email', async (req, res) => {
    await common(req, '/auth/mfa/recovery-codes/email');
    const body = requestBody(req);
    const a = await auth(req);
    await limitIdentifier('mfa-recovery-email', a.userId.toHexString(), 3);
    const codes = body.codes;
    ensure(
      Array.isArray(codes) && codes.every((x) => typeof x === 'string'),
      400,
      'INVALID_REQUEST',
    );
    const { address, createdAt } = await tx(async (s) => {
      await sessionCheck(a, s);
      const u = await c('users').findOne(
        { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null },
        { session: s },
      );
      ensure(u && u.mfaEnabled, 403, 'MFA_NOT_ENROLLED');
      const held = new Set(u.mfaRecoveryHashes ?? []);
      ensure(
        codes.every((code) => {
          const h = recoveryHash(code);
          return h !== null && held.has(h);
        }),
        422,
        'RECOVERY_CODES_MISMATCH',
      );
      ensure(delivery && emailReachable(u, environmentPolicy()), 503, 'EMAIL_UNAVAILABLE');
      await accountEvent(s, req, a.userId, 'MFA_RECOVERY_CODES_EMAILED', {
        count: codes.length,
      });
      return {
        address: u.emailNormalized,
        createdAt: u.mfaRecoveryCreatedAt ?? new Date(),
      };
    });
    const queued = await delivery!.recoveryCodes(address, codes, createdAt);
    ensure(queued, 503, 'EMAIL_UNAVAILABLE');
    res.status(204).end();
  });
  api.post('/auth/password', async (req, res) => {
    await common(req, '/auth/password');
    const body = requestBody(req);
    const a = await auth(req);
    await limitIdentifier('password-change', a.userId.toHexString(), 5);
    const current = field(body, 'currentPassword'),
      next = field(body, 'newPassword');
    ensure(current !== next, 422, 'VALIDATION_FAILED');
    const encoded = await passwordHash(next);
    const user = await c('users').findOne({
      _id: a.userId,
      sessionEpoch: a.epoch,
      ...syntheticOnly(),
      disabledAt: null,
    });
    ensure(user, 401, 'SESSION_REVOKED');
    ensure(await passwordMatches(current, user.passwordHash), 422, 'CURRENT_PASSWORD_INCORRECT');
    const result = await tx(async (s): Promise<SessionResult> => {
      const session = await sessionCheck(a, s),
        opt = { session: s },
        now = new Date();
      if (user.mfaEnabled) ensure(recent(session), 403, 'MFA_REQUIRED');
      const updated = await c('users').findOneAndUpdate(
        {
          _id: a.userId,
          sessionEpoch: a.epoch,
          passwordHash: user.passwordHash,
          disabledAt: null,
        },
        {
          $set: { passwordHash: encoded, updatedAt: now },
          $inc: { version: 1, sessionEpoch: 1, authFence: 1 },
        },
        { ...opt, returnDocument: 'after' },
      );
      ensure(updated, 409, 'VERSION_CONFLICT');
      // Every other session ends; this one continues under a new epoch and refresh token, so
      // the browser keeps its session identity.
      await c('sessions').updateMany(
        { userId: a.userId, _id: { $ne: a.sid }, revokedAt: null },
        { $set: { revokedAt: now } },
        opt,
      );
      await c('refresh_tokens').updateMany(
        { userId: a.userId, revokedAt: null },
        { $set: { revokedAt: now } },
        opt,
      );
      await c('identity_challenges').updateMany(
        { userId: a.userId, purpose: 'SYNTHETIC_PASSWORD_RESET', consumedAt: null },
        { $set: { consumedAt: now } },
        opt,
      );
      const raw = secret();
      await c('refresh_tokens').insertOne(
        {
          _id: id(),
          sessionId: a.sid,
          familyId: session.familyId ?? id(),
          userId: a.userId,
          tokenHash: hash(raw),
          expiresAt: session.expiresAt,
          purgeAfter: renewalTokenPurgeAfter(session.expiresAt),
          createdAt: now,
          consumedAt: null,
        },
        opt,
      );
      await accountEvent(s, req, a.userId, 'PASSWORD_CHANGED');
      return { user: updated, sid: a.sid, raw, expiresAt: session.expiresAt };
    });
    await reply(res, result);
  });
}
