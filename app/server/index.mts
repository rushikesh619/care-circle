import express from 'express';
import { syntheticOnly, realFlow, appEnv, dataMode, testCodeActive } from './app-env.mts';
import type { Request, RequestHandler } from 'express';
import type { Document } from 'mongodb';
import type {
  Authenticated,
  Id,
  Session,
  SessionRow,
  UserRow,
  GroupRow,
  MemberRow,
} from './http-types.mts';
import { isRecord, idText, type TaskAccess } from './domain-types.mts';
import type { GroupResource, VersionedResource } from './care-service.mts';
import helmet from 'helmet';
import { browserSecurity } from './browser-security.mts';
import { jwtVerify } from 'jose';
import { randomUUID, createHash } from 'node:crypto';
import { DateTime } from 'luxon';
import { fileURLToPath } from 'node:url';
import { connect, oid, tx } from './db.mts';
import {
  Fault,
  ensure,
  roles,
  taskReadable,
  taskWritable,
  dosePatch,
  canonical,
} from './rules.mts';
import { dto, input, output } from './contracts.mts';
import { mountAuth } from './auth.mts';
import { mountAccount } from './account.mts';
import { hostingConfig } from './hosting.mts';
import {
  emailConfig,
  createMailer,
  createChallengeDelivery,
  createInvitationMail,
} from './email.mts';
import { notificationBudgetCap, reserveNotificationBudget } from './notification-email.mts';
import { applyChecklistBatch, checklistChanges } from './checklist-rules.mts';
import { relationShown } from './group-rules.mts';
import { TRIGGER_PATH, triggerEnabled, triggerHandler } from './reconcile-trigger.mts';
import { recipientAtCreation, groupWithHealthEntries } from './recipient-rules.mts';
import { noteCountsFromGroups, noteSummary } from './note-rules.mts';
import { sessionState } from './session-state.mts';
import { snapshotWindow } from './snapshot-window.mts';
import { consentTerms, consentInput, consentSummary, type ConsentRow } from './consent-rules.mts';
import { acceptedScanFilter, activeScanner } from './vault-scanner.mts';
import { runInRequest, setActor, setRequestId } from './request-context.mts';
import { issueChallenge, reserveEmailBudget } from './challenges.mts';
import { redisConfig, createRedisThrottle } from './redis.mts';
import { mountGroups } from './groups.mts';
import { mountHandovers } from './handovers.mts';
import { mountMedications } from './medications.mts';
import { mountHistory } from './history.mts';
import { mountNotifications } from './notifications.mts';
import { mountPrivacy } from './privacy.mts';
import { mountVault } from './vault.mts';
import { mountSwagger } from './swagger.mts';
import { mountPlaceSearch } from './places.mts';
import { mountPlaceFrame } from './place-frame.mts';
import { placeFeatures } from './place-features.mts';
import { mountSavedPlaces } from './saved-places.mts';
import { servedPlace, withServedHospital } from './place-rules.mts';
import { createPlaceSearch, serverKey } from './place-search.mts';
import { apiNotFound, notImplemented, errorHandler } from './http-errors.mts';
import { log } from './log.mts';
import { requestLog } from './request-log.mts';
import { mountClientLog } from './client-log.mts';
import { loadKeyring, accessTokenKey } from './keys.mts';
import type { SyncSignal } from './outbox.mts';
import mongoose from 'mongoose';
type Body = Record<string, unknown>;
type IdempotencyRow = {
  userId: Id;
  groupId: Id | null;
  operation: string;
  key: string;
  requestHash: string;
  responseRef: Id;
  responseVersion?: number;
  statusCode: number;
  expiresAt: Date;
};
type StoredTask = VersionedResource &
  TaskAccess & {
    executionStatus: string;
    assignmentVersion: number;
    scheduledAt: Date;
    checklist: (Record<string, unknown> & { id: Id; isDone: boolean })[];
  };
type StoredDose = VersionedResource & Parameters<typeof dosePatch>[0];
function record(value: unknown): Body {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}
function payload(req: Request): Body {
  const value: unknown = req.body;
  return record(value);
}
function text(value: unknown): string {
  ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
  return value;
}
function idList(value: unknown): Id[] {
  if (value === undefined || value === null) return [];
  ensure(Array.isArray(value), 503, 'DEPENDENCY_UNAVAILABLE');
  const items: unknown[] = value;
  return items.map((item) => {
    ensure(item instanceof mongoose.Types.ObjectId, 503, 'DEPENDENCY_UNAVAILABLE');
    return item;
  });
}
function taskRow(row: VersionedResource): StoredTask {
  ensure(
    typeof row.executionStatus === 'string' &&
      typeof row.assignmentStatus === 'string' &&
      typeof row.assignmentVersion === 'number' &&
      row.scheduledAt instanceof Date &&
      (row.assigneeId === null || row.assigneeId instanceof mongoose.Types.ObjectId) &&
      Array.isArray(row.checklist),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  const items: unknown[] = row.checklist;
  const checklist = items.map((item) => {
    ensure(
      isRecord(item) &&
        item.id instanceof mongoose.Types.ObjectId &&
        typeof item.isDone === 'boolean',
      503,
      'DEPENDENCY_UNAVAILABLE',
    );
    return { ...item, id: item.id, isDone: item.isDone };
  });
  return {
    ...row,
    executionStatus: row.executionStatus,
    assignmentStatus: row.assignmentStatus,
    assignmentVersion: row.assignmentVersion,
    scheduledAt: row.scheduledAt,
    assigneeId: row.assigneeId,
    checklist,
  };
}
function doseRow(row: VersionedResource): StoredDose {
  ensure(
    typeof row.doseType === 'string' &&
      typeof row.status === 'string' &&
      row.createdAt instanceof Date,
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  let claim: StoredDose['claim'] = null;
  if (row.claim) {
    ensure(
      isRecord(row.claim) &&
        row.claim.userId instanceof mongoose.Types.ObjectId &&
        row.claim.expiresAt instanceof Date,
      503,
      'DEPENDENCY_UNAVAILABLE',
    );
    claim = { userId: row.claim.userId, expiresAt: row.claim.expiresAt };
  }
  return { ...row, doseType: row.doseType, status: row.status, createdAt: row.createdAt, claim };
}
function acknowledgement(b: Body): Parameters<typeof dosePatch>[1] {
  return {
    status: text(b.status),
    actedAt: text(b.actedAt),
    skipReason: typeof b.skipReason === 'string' ? b.skipReason : undefined,
    lateReason: typeof b.lateReason === 'string' ? b.lateReason : undefined,
    claimConflictAcknowledged: b.claimConflictAcknowledged === true,
  };
}
const redisOptions = redisConfig();
const hosting = hostingConfig();
const emailSettings = emailConfig();
const vaultScanner = activeScanner();
const reconcileLink = triggerEnabled(hosting.hosted);
const startupWatchdog = setInterval(
  () => log.warn('startup', { step: 'still_initializing' }),
  60000,
);
startupWatchdog.unref();
const ring = loadKeyring(); // validates JWT_SECRET and JWT_SECRET_PREVIOUS before anything else
const redis = redisOptions
  ? createRedisThrottle({ ...redisOptions, secret: ring.current.key('throttle').toString('hex') })
  : null;
const db = await connect(),
  app = express(),
  api = express.Router();
const c = <T extends Document>(n: string) => db.collection<T>(n);
app.disable('x-powered-by');
if (hosting.trustProxyHops !== false) app.set('trust proxy', hosting.trustProxyHops);
app.use(helmet(browserSecurity(process.env)));
app.use((_req, res, next) => {
  // The place picker may ask where the device is ("Use where I am now"); nothing else may.
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self), payment=(), usb=()');
  next();
});
// Each request gets its own audit context; auth() records the token's user as the actor.
app.use((_req, _res, next) => runInRequest(next));
app.use((req, res, next) => {
  req.requestId = randomUUID();
  setRequestId(req.requestId);
  res.set('X-Request-Id', req.requestId);
  res.set('Cache-Control', 'no-store');
  next();
});
// One line per request once its answer has been sent (request-log.mts).
app.use(requestLog(log));
mountSwagger(app);
// The place picker's map, in a closed-off frame with a policy of its own (place-frame.mts).
const placeMap = mountPlaceFrame(app);
log.info('startup', { step: 'place_map', outcome: placeMap ? 'on' : 'off' });
// A profile picture is the one body larger than the general limit (picture-rules.mts).
app.use('/api/v2/account/picture', express.json({ limit: '128kb', strict: true }));
app.use(express.json({ limit: '32kb', strict: true }));
app.get('/health/live', (_req, res) => {
  if (process.env.CARE_CIRCLE_STAGE === 'synthetic-qa')
    res.set('X-CareCircle-QA-Run', process.env.CARE_CIRCLE_QA_RUN);
  // dataMode tells the client which flow to render: synthetic (APP_ENV=dev) or real.
  res.json({ status: 'ok', stage: process.env.CARE_CIRCLE_STAGE, dataMode: dataMode() });
});
app.get('/health/redis', async (_req, res) => {
  if (!redis) {
    res.json({ status: 'disabled' });
    return;
  }
  const ok = await redis.health();
  res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'unavailable' });
});
if (reconcileLink) app.get(TRIGGER_PATH, triggerHandler());
log.info('startup', { step: 'reconcile_trigger', outcome: reconcileLink ? 'open' : 'off' });
async function auth(req: Request): Promise<Authenticated> {
  let p;
  try {
    const header = req.get('Authorization');
    if (!header?.startsWith('Bearer ')) throw Error();
    p = (
      await jwtVerify(header.slice(7), accessTokenKey(ring), {
        algorithms: ['HS256'],
        issuer: 'carecircle-local',
        audience: 'carecircle-api',
        requiredClaims: ['sub', 'sid', 'exp', 'iat', 'epoch'],
        maxTokenAge: '15m',
      })
    ).payload;
  } catch {
    throw new Fault(401, 'INVALID_TOKEN');
  }
  ensure(typeof p.epoch === 'number' && Number.isInteger(p.epoch), 401, 'INVALID_TOKEN');
  const userId = oid(p.sub);
  setActor(userId);
  return { userId, sid: oid(p.sid), epoch: p.epoch };
}
async function sessionCheck(a: Authenticated, s: Session): Promise<SessionRow> {
  const opt = { session: s };
  const user = await c<UserRow>('users').findOne(
    { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, ...syntheticOnly() },
    opt,
  );
  const session = await c<SessionRow>('sessions').findOne({ _id: a.sid, userId: a.userId }, opt);
  const state = sessionState(session, new Date());
  ensure(
    user && session && state !== 'revoked' && (user.emailVerifiedAt || user.phoneVerifiedAt),
    401,
    'SESSION_REVOKED',
  );
  // Ran out, never withdrawn: the device keeps what it saved (session-state.mts).
  ensure(state === 'live', 401, 'SESSION_EXPIRED');
  return session;
}
const challengeDelivery = emailSettings.enabled
  ? createChallengeDelivery({
      mailer: createMailer(emailSettings),
      appOrigin: emailSettings.appOrigin,
      issue: (kind, address) =>
        issueChallenge(
          db,
          ring.current.key('challenge'),
          address,
          kind === 'verify' ? 'SYNTHETIC_VERIFY' : 'SYNTHETIC_PASSWORD_RESET',
        ),
      reserveBudget: () => reserveEmailBudget(db, emailSettings.dailyLimit),
    })
  : null;
log.info('startup', {
  step: 'identity_challenges',
  channel: emailSettings.enabled ? emailSettings.provider : 'operator_cli',
});
// Without a scanner, files are stored as NOT_SCANNED: a warning, so it stands out.
if (process.env.VAULT_ENABLED === 'true')
  log[vaultScanner === 'none' ? 'warn' : 'info']('startup', {
    step: 'vault',
    outcome: vaultScanner === 'none' ? 'no_virus_scan' : 'clamav_scan',
  });
// The fixed test code verifies e-mail, resets passwords and passes MFA (APP_ENV=dev only).
if (testCodeActive()) log.warn('startup', { step: 'fixed_test_code_active' });
mountAuth(api, db, auth, sessionCheck, redis?.throttle, challengeDelivery);
async function scope(a: Authenticated, g: Id, s: Session, write = false) {
  const session = await sessionCheck(a, s),
    opt = { session: s };
  const member = await c<MemberRow>('group_memberships').findOne(
    { groupId: g, userId: a.userId, removedAt: null },
    opt,
  );
  ensure(member && roles.includes(member.role), 403, 'NOT_GROUP_MEMBER');
  if (member.role === 'PRIMARY_ADMIN')
    ensure(session.mfaAt && Date.now() - +session.mfaAt < 43200000, 403, 'MFA_REQUIRED');
  const group = await c<GroupRow>('care_groups').findOne(
    { _id: g, status: 'ACTIVE', ...syntheticOnly() },
    opt,
  );
  ensure(group, 403, 'CONSENT_REQUIRED');
  const consent = await c<ConsentRow>('consent_records').findOne(
    { _id: group.consentId, groupId: g, withdrawnAt: null },
    opt,
  );
  ensure(consent, 403, 'CONSENT_REQUIRED');
  if (write) {
    const r = await c('care_groups').updateOne(
      { _id: g, status: 'ACTIVE', membershipVersion: group.membershipVersion },
      { $inc: { authFence: 1 } },
      opt,
    );
    ensure(r.matchedCount === 1, 409, 'VERSION_CONFLICT');
  }
  return { member, group, consent };
}
// Invitation emails draw on the notification share of the day's sending budget, so they can
// never use up the sends kept for verification and password reset codes.
mountGroups(api, db, auth, sessionCheck, scope, {
  mail: emailSettings.enabled
    ? createInvitationMail({
        mailer: createMailer(emailSettings),
        reserveBudget: () =>
          reserveNotificationBudget(db, notificationBudgetCap(emailSettings.dailyLimit)),
      })
    : null,
  appOrigin: emailSettings.enabled ? emailSettings.appOrigin : null,
});
const groupDto = (g: GroupRow, m: { role: string }) =>
  dto('Group', {
    ...withServedHospital(groupWithHealthEntries(g), new Date()),
    role: m.role,
    places: placeFeatures(),
  });
api.post('/groups', async (req, res) => {
  input('/groups', 'post', req.body);
  const a = await auth(req),
    b = payload(req),
    recipient = record(b.recipient),
    k = req.get('Idempotency-Key');
  ensure(
    k && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(k),
    400,
    'INVALID_REQUEST',
  );
  // Staging subset intentionally accepts fictional names and minimal medical fields only.
  ensure(
    text(b.name).trim() &&
      text(recipient.name).trim() &&
      DateTime.now().setZone(text(b.timezone)).isValid,
    422,
    'VALIDATION_FAILED',
  );
  const authorityType = consentInput(b.consent);
  // Contacts, hospital and insurance are added from the profile form after creation.
  ensure(
    (!Array.isArray(b.emergencyContacts) || b.emergencyContacts.length === 0) &&
      !b.preferredHospital &&
      !b.insurance,
    422,
    'SYNTHETIC_DATA_ONLY',
  );
  const today = DateTime.now().setZone(text(b.timezone)).toISODate();
  ensure(today, 422, 'VALIDATION_FAILED');
  // Optional health details; whatever the creator skipped is stored as unknown (AC-09).
  const recipientProfile = recipientAtCreation(b.recipient, today);
  const h = createHash('sha256')
    .update(JSON.stringify(canonical(b)))
    .digest('hex');
  const group = await tx(async (s) => {
    const opt = { session: s },
      session = await sessionCheck(a, s);
    ensure(session.mfaAt && Date.now() - +session.mfaAt < 600000, 403, 'MFA_REQUIRED');
    // Serialize onboarding against other account-level writes.
    const fenced = await c('users').updateOne(
      { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null, mfaEnabled: true },
      { $inc: { onboardingFence: 1 } },
      opt,
    );
    ensure(fenced.matchedCount === 1, 403, 'MFA_REQUIRED');
    const query = { userId: a.userId, groupId: null, operation: 'CREATE_GROUP', key: k };
    const prior = await c<IdempotencyRow>('idempotency_records').findOne(query, opt);
    if (prior) {
      ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
      const { group, member } = await scope(a, prior.responseRef, s);
      return groupDto(group, member);
    }
    const ms = await c<MemberRow>('group_memberships')
      .find({ userId: a.userId, removedAt: null }, opt)
      .limit(101)
      .toArray();
    ensure(
      ms.length < 100 &&
        (!ms.length || ms.some((m) => ['PRIMARY_ADMIN', 'FAMILY_MEMBER'].includes(m.role))),
      403,
      'INSUFFICIENT_GROUP_ROLE',
    );
    const now = new Date(),
      gid = new mongoose.Types.ObjectId(),
      cid = new mongoose.Types.ObjectId();
    const g = {
      _id: gid,
      synthetic: !realFlow(),
      name: text(b.name).trim(),
      timezone: text(b.timezone),
      recipient: recipientProfile,
      emergencyContacts: [],
      status: 'ACTIVE',
      consentId: cid,
      membershipVersion: 1,
      authFence: 0,
      activeAdminCount: 1,
      activeMemberCount: 1,
      version: 1,
      createdAt: now,
      updatedAt: now,
      createdBy: a.userId,
    };
    const member = {
      groupId: gid,
      userId: a.userId,
      role: 'PRIMARY_ADMIN',
      relationLabel: 'Creator',
      joinedAt: now,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await c('care_groups').insertOne(g, opt);
    await c('consent_records').insertOne(
      {
        _id: cid,
        groupId: gid,
        authorityType,
        ...consentTerms(),
        recordedBy: a.userId,
        recordedAt: now,
      },
      opt,
    );
    await c('group_memberships').insertOne(member, opt);
    await c('timeline_entries').insertOne(
      {
        groupId: gid,
        entryType: 'GROUP_CREATED',
        title: 'Care circle created',
        sourceType: 'GROUP',
        referenceId: gid,
        groupNameAtEvent: g.name,
        actorId: a.userId,
        occurredAt: now,
        createdAt: now,
      },
      opt,
    );
    await c('audit_logs').insertOne(
      {
        groupId: gid,
        actorType: 'USER',
        actorId: a.userId,
        action: 'GROUP_CREATED',
        entityType: 'GROUP',
        entityId: gid,
        requestId: req.requestId,
        metadata: { newVersion: 1 },
        occurredAt: now,
        createdAt: now,
      },
      opt,
    );
    await c('outbox_events').insertOne(
      {
        eventId: randomUUID(),
        groupId: gid,
        aggregateType: 'GROUP',
        aggregateId: gid,
        aggregateVersion: 1,
        eventType: 'GROUP_CREATED',
        actorType: 'USER',
        actorId: a.userId,
        correlationId: req.requestId,
        occurredAt: now,
        audiencePolicy: 'SOURCE_AUTHORIZED',
        state: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
      },
      opt,
    );
    await c('idempotency_records').insertOne(
      {
        ...query,
        requestHash: h,
        responseRef: gid,
        responseVersion: 1,
        statusCode: 201,
        expiresAt: new Date(+now + 30 * 86400000),
      },
      opt,
    );
    return groupDto(g, member);
  });
  res.status(201).json(group);
});
async function roster(g: Id, s: Session) {
  const members = await c<MemberRow>('group_memberships')
    .find({ groupId: g, removedAt: null }, { session: s })
    .limit(101)
    .toArray();
  ensure(members.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
  const users = await c<UserRow>('users')
    .find(
      { _id: { $in: members.map((m) => m.userId) }, ...syntheticOnly(), disabledAt: null },
      { session: s, projection: { name: 1, pictureVersion: 1 } },
    )
    .toArray();
  const people = new Map(users.map((u) => [idText(u._id), u]));
  return members
    .filter((m) => people.has(idText(m.userId)))
    .map((m) => {
      const person = people.get(idText(m.userId));
      return dto('Member', {
        ...m,
        relationLabel: relationShown(m),
        name: person?.name,
        // Set while the member has a profile picture; the picture itself is asked for apart.
        pictureVersion: person?.pictureVersion,
      });
    });
}
async function taskDto(t: GroupResource, role: string, s: Session) {
  const prerequisites = idList(t.prerequisiteDocIds);
  // An absent optional outcome may be stored as BSON null by older writers.
  // Omit it from the wire DTO; reject malformed non-null outcomes instead of hiding them.
  ensure(
    t.outcome === null || t.outcome === undefined || isRecord(t.outcome),
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  const outcome = isRecord(t.outcome) ? t.outcome : undefined;
  const evidence = idList(outcome?.uploadedDocIds);
  const ids = [...prerequisites, ...evidence];
  ensure(
    typeof t.executionStatus === 'string' && t.scheduledAt instanceof Date,
    503,
    'DEPENDENCY_UNAVAILABLE',
  );
  const filter = {
    _id: { $in: ids },
    groupId: t.groupId,
    isArchived: false,
    scanState: acceptedScanFilter(),
    purgedAt: null,
    purgingAt: null,
    ...(role === 'CAREGIVER' ? { sharedWithCaregivers: true } : {}),
  };
  const allowed = new Set(
    (
      await c<{ _id: Id }>('medical_documents')
        .find(filter, { session: s, projection: { _id: 1 } })
        .toArray()
    ).map((x) => idText(x._id)),
  );
  const visible = (x: Id[]) => x.filter((i) => allowed.has(idText(i)));
  // Tasks from before note counts were kept are counted from their notes.
  const counts = isRecord(t.noteCounts)
    ? t.noteCounts
    : noteCountsFromGroups(
        await c('task_notes')
          .aggregate<{ _id: unknown; n: number }>(
            [
              { $match: { groupId: t.groupId, taskId: t._id } },
              { $group: { _id: '$severity', n: { $sum: 1 } } },
            ],
            { session: s },
          )
          .toArray(),
      );
  return dto('Task', {
    ...t,
    // A pin that came from Google is served for 30 days (place-rules.mts).
    ...(isRecord(t.location) ? { location: servedPlace(t.location, new Date()) } : {}),
    isOverdue:
      !['COMPLETED', 'CANCELLED'].includes(t.executionStatus) &&
      Date.now() >= +t.scheduledAt + 7200000,
    prerequisiteDocIds: visible(prerequisites),
    outcome: outcome ? { ...outcome, uploadedDocIds: visible(evidence) } : undefined,
    noteSummary: noteSummary(counts),
  });
}
mountHandovers(api, db, auth, scope, taskDto);
mountMedications(api, db, auth, scope);
mountHistory(api, db, auth, scope);
mountNotifications(api, db, auth, scope, sessionCheck);
mountPrivacy(api, db, auth, scope, sessionCheck);
mountAccount(api, db, auth, sessionCheck, emailSettings.enabled);
mountVault(api, db, auth, scope);
mountSavedPlaces(api, db, auth, scope);
// Place search asks Google from here, with a key no browser sees (places.mts). Membership is
// checked in its own short transaction, which is closed before Google is asked.
const placeKey = serverKey();
mountPlaceSearch(
  api,
  async (req) => {
    const a = await auth(req);
    await tx(async (s) => {
      await scope(a, oid(req.params.groupId), s);
    });
    return idText(a.userId);
  },
  { search: placeKey ? createPlaceSearch(placeKey) : null, map: placeMap },
);
log.info('startup', { step: 'place_search', outcome: placeKey ? 'on' : 'off' });
const read =
  (fn: (req: Request, a: Authenticated, s: Session) => Promise<unknown>): RequestHandler =>
  async (req, res) => {
    const a = await auth(req);
    const result = await tx((s) => fn(req, a, s));
    res.json(result);
  };
api.get(
  '/groups',
  read(async (_req, a, s) => {
    await sessionCheck(a, s);
    const ms = await c<MemberRow>('group_memberships')
      .find({ userId: a.userId, removedAt: null }, { session: s })
      .limit(101)
      .toArray();
    ensure(ms.length <= 100, 503, 'DEPENDENCY_UNAVAILABLE');
    const items: unknown[] = [];
    let mfaBlocked = false;
    for (const m of ms) {
      try {
        const { group, member } = await scope(a, m.groupId, s);
        items.push(groupDto(group, member));
      } catch (e) {
        if (!(e instanceof Fault) || e.status !== 403) throw e;
        if (e.code === 'MFA_REQUIRED') mfaBlocked = true;
      }
    }
    if (!items.length && mfaBlocked) throw new Fault(403, 'MFA_REQUIRED');
    return output('GroupPage', { items, nextCursor: null });
  }),
);
api.get(
  '/groups/:groupId',
  read(async (req, a, s) => {
    const { group, member } = await scope(a, oid(req.params.groupId), s);
    return groupDto(group, member);
  }),
);
api.get(
  '/groups/:groupId/members',
  read(async (req, a, s) => {
    const g = oid(req.params.groupId);
    await scope(a, g, s);
    return output('MemberPage', { items: await roster(g, s), nextCursor: null });
  }),
);
api.get(
  '/groups/:groupId/sync-status',
  read(async (req, a, s) => {
    const g = oid(req.params.groupId);
    const { group } = await scope(a, g, s);
    const signal = await c<SyncSignal>('sync_signals').findOne(
      { userId: a.userId, groupId: g },
      { session: s },
    );
    return { revision: signal?.revision ?? null, membershipVersion: group.membershipVersion };
  }),
);
api.get(
  '/groups/:groupId/snapshot',
  read(async (req, a, s) => {
    const g = oid(req.params.groupId),
      { group, member, consent } = await scope(a, g, s);
    const local = DateTime.now().setZone(group.timezone);
    ensure(local.isValid, 503, 'DEPENDENCY_UNAVAILABLE');
    // Today's doses, and the open handovers of today and the six days after (snapshot-window.mts).
    const held = snapshotWindow(local);
    const tasks = await c<GroupResource>('tasks')
      .find(
        {
          groupId: g,
          executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
          scheduledAt: { $lt: held.handoversBefore },
          ...(member.role === 'CAREGIVER' ? { assigneeId: a.userId } : {}),
        },
        { session: s },
      )
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(501)
      .toArray();
    const meds = await c<GroupResource & { linkedPrescriptionDocId?: Id | null }>('medications')
      .find({ groupId: g, isActive: true }, { session: s })
      .limit(501)
      .toArray();
    const doses = await c<GroupResource>('medication_logs')
      .find(
        {
          groupId: g,
          $or: [
            { scheduledAt: { $gte: held.dayStart, $lt: held.dayEnd } },
            { doseType: 'PRN', actedAt: { $gte: held.dayStart, $lt: held.dayEnd } },
          ],
        },
        { session: s },
      )
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(1001)
      .toArray();
    const projected: unknown[] = [];
    for (const t of tasks.slice(0, 500)) projected.push(await taskDto(t, member.role, s));
    const visibleDocs = {
      groupId: g,
      isArchived: false,
      scanState: acceptedScanFilter(),
      purgedAt: null,
      purgingAt: null,
      ...(member.role === 'CAREGIVER' ? { sharedWithCaregivers: true } : {}),
    };
    const documentCount = await c('medical_documents').countDocuments(visibleDocs, { session: s });
    const medProjected: unknown[] = [];
    for (const m of meds.slice(0, 500)) {
      const d = m.linkedPrescriptionDocId
        ? await c('medical_documents').findOne(
            { _id: m.linkedPrescriptionDocId, ...visibleDocs },
            { session: s },
          )
        : null;
      medProjected.push(dto('Medication', { ...m, linkedPrescriptionDocId: d ? d._id : null }));
    }
    const consentShown = consentSummary(consent);
    return output('Snapshot', {
      documentCount,
      snapshotId: randomUUID(),
      serverTime: new Date().toISOString(),
      group: groupDto(group, member),
      ...(consentShown ? { consent: consentShown } : {}),
      members: await roster(g, s),
      tasks: projected,
      medications: medProjected,
      doseLogs: doses.slice(0, 1000).map((d) => dto('Dose', d)),
      truncated: tasks.length > 500 || meds.length > 500 || doses.length > 1000,
    });
  }),
);
api.get(
  '/tasks/:taskId',
  read(async (req, a, s) => {
    const t = await c<StoredTask>('tasks').findOne({ _id: oid(req.params.taskId) }, { session: s });
    ensure(t, 404, 'RESOURCE_NOT_FOUND');
    const { member } = await scope(a, t.groupId, s);
    ensure(taskReadable(member.role, a.userId, t), 404, 'RESOURCE_NOT_FOUND');
    return taskDto(t, member.role, s);
  }),
);
type MutationOptions<T extends VersionedResource> = {
  path: string;
  method: 'post' | 'patch';
  collection: 'tasks' | 'medication_logs';
  param: string;
  operation: string;
  event: string;
  aggregate: string;
  schema: 'Task' | 'Dose';
  parse: (row: VersionedResource) => T;
  authorize: (row: T, member: MemberRow, actor: Authenticated) => void;
  apply: (
    row: T,
    req: Request,
    actor: Authenticated,
    session: Session,
    now: Date,
  ) => Body | Promise<Body>;
};
function mutation<T extends VersionedResource>({
  path,
  method,
  collection,
  param,
  operation,
  event,
  aggregate,
  schema,
  parse,
  authorize,
  apply,
}: MutationOptions<T>): RequestHandler {
  return async (req, res) => {
    const body = payload(req);
    input(path, method, body);
    const a = await auth(req),
      target = oid(req.params[param]),
      idempotencyKey = req.get('Idempotency-Key'),
      match = req.get('If-Match');
    ensure(
      idempotencyKey &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          idempotencyKey,
        ) &&
        match &&
        /^"[1-9][0-9]{0,9}"$/.test(match),
      400,
      'INVALID_REQUEST',
    );
    const version = Number(match.slice(1, -1)),
      hash = createHash('sha256')
        .update(
          JSON.stringify(canonical({ target: idText(target), params: req.params, body, version })),
        )
        .digest('hex');
    const result = await tx(async (s) => {
      const opt = { session: s },
        row = await c<VersionedResource>(collection).findOne({ _id: target }, opt);
      ensure(row, 404, 'RESOURCE_NOT_FOUND');
      const r = parse(row);
      const { member } = await scope(a, r.groupId, s, true);
      authorize(r, member, a);
      const query = { userId: a.userId, groupId: r.groupId, operation, key: idempotencyKey };
      const prior = await c<IdempotencyRow>('idempotency_records').findOne(query, opt);
      if (prior) {
        ensure(prior.requestHash === hash, 409, 'IDEMPOTENCY_KEY_REUSED');
        return schema === 'Task' ? taskDto(r, member.role, s) : dto(schema, r);
      }
      ensure(r.version === version, 409, 'VERSION_CONFLICT');
      const now = new Date(),
        patch = await apply(r, req, a, s, now);
      const changed = await c<{ _id: Id; groupId: Id; version: number }>(
        collection,
      ).findOneAndUpdate(
        { _id: target, groupId: r.groupId, version },
        { $set: patch, $inc: { version: 1 } },
        { ...opt, returnDocument: 'after', includeResultMetadata: false },
      );
      ensure(changed, 409, 'VERSION_CONFLICT');
      await c('audit_logs').insertOne(
        {
          groupId: r.groupId,
          actorType: 'USER',
          actorId: a.userId,
          action: event,
          entityType: aggregate,
          entityId: target,
          requestId: req.requestId,
          metadata: { previousVersion: version, newVersion: changed.version },
          occurredAt: now,
          createdAt: now,
        },
        opt,
      );
      await c('outbox_events').insertOne(
        {
          eventId: randomUUID(),
          groupId: r.groupId,
          aggregateType: aggregate,
          aggregateId: target,
          aggregateVersion: changed.version,
          eventType: event,
          actorType: 'USER',
          actorId: a.userId,
          correlationId: req.requestId,
          occurredAt: now,
          audiencePolicy: 'SOURCE_AUTHORIZED',
          state: 'PENDING',
          attempts: 0,
          nextAttemptAt: now,
        },
        opt,
      );
      await c('idempotency_records').insertOne(
        {
          ...query,
          requestHash: hash,
          responseRef: target,
          responseVersion: changed.version,
          statusCode: 200,
          expiresAt: new Date(+now + 30 * 86400000),
        },
        opt,
      );
      return schema === 'Task' ? taskDto(changed, member.role, s) : dto(schema, changed);
    });
    res.json(result);
  };
}
api.post(
  '/medication-logs/:logId/ack',
  mutation({
    path: '/medication-logs/{logId}/ack',
    method: 'post',
    collection: 'medication_logs',
    param: 'logId',
    operation: 'LOG_MEDICATION_DOSE',
    event: 'DOSE_STATUS_CHANGED',
    aggregate: 'DOSE',
    schema: 'Dose',
    parse: doseRow,
    authorize: () => {},
    apply: async (r, req, a, s, now) => {
      const patch = dosePatch(r, acknowledgement(payload(req)), a.userId, now);
      await c('dose_history').insertOne(
        {
          groupId: r.groupId,
          logId: r._id,
          previousStatus: r.status,
          newStatus: patch.status,
          previousVersion: r.version,
          actorId: a.userId,
          reason: patch.skipReason || patch.lateReason,
          actedAt: patch.actedAt,
          recordedAt: now,
          requestId: req.requestId,
          createdAt: now,
        },
        { session: s },
      );
      await c('notifications').updateMany(
        {
          groupId: r.groupId,
          sourceId: r._id,
          type: 'DOSE_MISSED_ALERT',
          state: { $ne: 'RESOLVED' },
        },
        { $set: { state: 'RESOLVED', resolvedAt: now }, $inc: { version: 1 } },
        { session: s },
      );
      return patch;
    },
  }),
);
api.patch(
  '/tasks/:taskId/checklist/:itemId',
  mutation({
    path: '/tasks/{taskId}/checklist/{itemId}',
    method: 'patch',
    collection: 'tasks',
    param: 'taskId',
    operation: 'TOGGLE_CHECKLIST_ITEM',
    event: 'TASK_CHECKLIST_UPDATED',
    aggregate: 'TASK',
    schema: 'Task',
    parse: taskRow,
    authorize: (t, m, a) =>
      ensure(taskWritable(m.role, a.userId, t), 403, 'FORBIDDEN_RESOURCE_OWNER'),
    apply: (t, req, a, _s, now) => {
      const b = payload(req);
      ensure(typeof b.isDone === 'boolean', 400, 'INVALID_REQUEST');
      ensure(t.assignmentVersion === b.assignmentVersion, 409, 'ASSIGNMENT_CHANGED');
      const item = oid(req.params.itemId);
      ensure(
        t.checklist.some((x) => idText(x.id) === idText(item)),
        404,
        'RESOURCE_NOT_FOUND',
      );
      return {
        checklist: t.checklist.map((x) =>
          idText(x.id) === idText(item)
            ? {
                ...x,
                isDone: b.isDone,
                modifiedAt: now,
                modifiedBy: a.userId,
                ...(b.isDone ? { doneAt: now, doneBy: a.userId } : { doneAt: null, doneBy: null }),
              }
            : x,
        ),
        executionStatus: b.isDone ? 'IN_PROGRESS' : t.executionStatus,
        updatedAt: now,
        updatedBy: a.userId,
      };
    },
  }),
);
api.patch(
  '/tasks/:taskId/checklist',
  mutation({
    path: '/tasks/{taskId}/checklist',
    method: 'patch',
    collection: 'tasks',
    param: 'taskId',
    operation: 'SAVE_CHECKLIST',
    event: 'TASK_CHECKLIST_UPDATED',
    aggregate: 'TASK',
    schema: 'Task',
    parse: taskRow,
    authorize: (t, m, a) =>
      ensure(taskWritable(m.role, a.userId, t), 403, 'FORBIDDEN_RESOURCE_OWNER'),
    apply: (t, req, a, _s, now) => {
      const b = payload(req);
      ensure(t.assignmentVersion === b.assignmentVersion, 409, 'ASSIGNMENT_CHANGED');
      const next = applyChecklistBatch(t.checklist, checklistChanges(b.items), a.userId, now);
      return {
        checklist: next.checklist,
        executionStatus: next.anyDone ? 'IN_PROGRESS' : t.executionStatus,
        updatedAt: now,
        updatedBy: a.userId,
      };
    },
  }),
);
// Device push is in the contract but out of pilot scope; say so instead of faking an outage.
mountClientLog(api, log);
api.post('/devices', notImplemented);
api.delete('/devices/:deviceId', notImplemented);
api.use(apiNotFound);
app.use('/api/v2', api);
app.use(
  express.static(fileURLToPath(new URL('../dist', import.meta.url)), {
    index: 'index.html',
    dotfiles: 'deny',
  }),
);
app.use((_req, res) => {
  res.status(404).type('text').send('Not found');
});
app.use(errorHandler());
app.listen(hosting.port, hosting.host, () => {
  clearInterval(startupWatchdog);
  log.info('startup', {
    step: 'listening',
    env: appEnv(),
    flow: dataMode(),
    outcome: hosting.hosted ? 'hosted' : 'loopback',
  });
});
