import mongoose from 'mongoose';
import { realFlow, syntheticOnly } from './app-env.mts';
import type { Router, Request } from 'express';
import type { Filter } from 'mongodb';
import type {
  Auth,
  Authenticated,
  Id,
  Session,
  SessionCheck,
  Scope,
  SessionRow,
  GroupRow,
  MemberRow,
  UserRow,
} from './http-types.mts';
import { sameId, idText, isRecord } from './domain-types.mts';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DateTime } from 'luxon';
import { tx, oid, type Database } from './db.mts';
import { Fault, ensure, canonical } from './rules.mts';
import { input, dto, output } from './contracts.mts';
import { handoverRecipients } from './notification-recipients.mts';
import { secret, hash, identifier, keyedHash } from './identity.mts';
import {
  admin,
  family,
  recipient,
  eligible,
  inviteStatus,
  membershipChange,
  contactsInput,
  retainContactConfirmation,
  relationFor,
  relationShown,
} from './group-rules.mts';
import {
  protectInvite,
  recoverInvite,
  bindIdentifier,
  boundIdentifierMatches,
  protectInviteEmail,
  recoverInviteEmail,
} from './invite-crypto.mts';
import {
  DAILY_INVITE_ADDRESSES,
  distinctAddresses,
  ensureCareReceiverOpen,
  invitationPlan,
  joinsDirectly,
  pendingRoom,
  type InvitationDelivery,
} from './invitation-rules.mts';
import { invitationEmail, type InvitationMail } from './email.mts';
import {
  environmentPolicy,
  isMailbox,
  policyAllows,
  SYNTHETIC_IDENTIFIER,
} from './pilot-identifiers.mts';
import { loadKeyring, macSign, macValid, type Keyring } from './keys.mts';
import {
  recipientPatch,
  hospitalInput,
  insuranceInput,
  groupWithHealthEntries,
} from './recipient-rules.mts';
import {
  dateOrders,
  enumParam,
  inviteStatuses,
  inviteStatusFilter,
  listOrder,
  queryFingerprint,
  redemptionStatuses,
} from './list-order.mts';
const id = () => new mongoose.Types.ObjectId(),
  day = 86400000;
const same = sameId;
const recent = (s: SessionRow) => s.mfaAt && Date.now() - +s.mfaAt < 600000;
const key = (): Keyring => loadKeyring();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type InviteRow = {
  _id: Id;
  groupId: Id;
  tokenHash: string;
  role: string;
  relationLabel: string | null;
  maxUses: number;
  usedCount: number;
  status: string;
  expiresAt: Date;
  purgeAfter: Date;
  invitedBy: Id;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  intendedIdentifierHash?: string;
  bindingKeyId?: string;
  tokenEncrypted?: string | null;
  /** The invited address of an invitation by email, encrypted (invite-crypto.mts). */
  intendedEmailEncrypted?: string | null;
};
/** One invitation email waiting for its transaction to commit. */
type OutgoingInvitation = { id: Id; to: string; token: string; role: string; expiresAt: Date };
type Outgoing = { inviterName: string; circleName: string; invitations: OutgoingInvitation[] };
/** How the groups routes send invitation emails; `mail` is null without an email provider. */
export type InvitationSending = { mail: InvitationMail | null; appOrigin: string | null };
type RedemptionRow = {
  _id: Id;
  inviteId: Id;
  groupId: Id;
  userId: Id;
  status: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
  decidedAt?: Date;
  decidedBy?: Id;
};
type TaskRow = {
  _id: Id;
  groupId: Id;
  assigneeId: Id | null;
  assignmentStatus: string;
  executionStatus: string;
  assignmentVersion: number;
  version: number;
  createdBy?: Id;
  type?: string;
  assignedAt?: Date;
  updatedAt?: Date;
  updatedBy?: Id;
};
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
type Collections = {
  users: UserRow;
  care_groups: GroupRow;
  group_memberships: MemberRow;
  group_invites: InviteRow;
  invite_redemptions: RedemptionRow;
  tasks: TaskRow;
  auth_attempts: { _id: string; count: number; expiresAt: Date };
  idempotency_records: IdempotencyRow;
  consent_records: {
    _id: Id;
    groupId: Id;
    withdrawnAt?: Date | null;
    authorityType?: unknown;
    recordedBy?: Id | null;
  };
  audit_logs: Record<string, unknown>;
  outbox_events: Record<string, unknown>;
  timeline_entries: Record<string, unknown>;
  task_assignment_history: Record<string, unknown>;
  job_execution_records: Record<string, unknown>;
  notifications: Record<string, unknown>;
};
type Scoped = Awaited<ReturnType<Scope>>;
type MutationResult = { ref?: Id; version?: number; body?: unknown };
type GroupMutation = {
  route: string;
  method?: 'post' | 'patch' | 'put' | 'delete';
  contract?: string;
  operation: string;
  status?: number;
  adminOnly?: boolean;
  body?: boolean;
  replay?: (
    prior: IdempotencyRow,
    scope: Scoped,
    actor: Authenticated,
    session: Session,
    request: Request,
  ) => unknown;
  apply: (
    scope: Scoped,
    actor: Authenticated,
    session: Session,
    request: Request,
  ) => Promise<MutationResult>;
  /** Runs once the change is committed and may complete the answer (never on a replay). */
  after?: (body: unknown, request: Request) => Promise<unknown>;
};
function record(value: unknown): Record<string, unknown> {
  ensure(isRecord(value), 400, 'INVALID_REQUEST');
  return value;
}
function payload(req: Request): Record<string, unknown> {
  const raw: unknown = req.body;
  return record(raw);
}
function text(value: unknown): string {
  ensure(typeof value === 'string', 400, 'INVALID_REQUEST');
  return value;
}
function number(value: unknown): number {
  ensure(typeof value === 'number' && Number.isFinite(value), 400, 'INVALID_REQUEST');
  return value;
}
function contactInput(value: unknown): Parameters<typeof contactsInput>[0] {
  ensure(Array.isArray(value), 400, 'INVALID_REQUEST');
  const list: unknown[] = value;
  return list.map((item) => {
    const { otherPhones: rawOther, ...r } = record(item);
    ensure(rawOther === undefined || Array.isArray(rawOther), 400, 'INVALID_REQUEST');
    const otherPhones = ((rawOther as unknown[] | undefined) ?? []).map(text);
    return {
      ...r,
      name: text(r.name),
      category: text(r.category),
      phone: text(r.phone),
      priority: number(r.priority),
      // An empty list is stored as no list, so an unchanged contact compares equal.
      ...(otherPhones.length ? { otherPhones } : {}),
      ...(r.id === undefined ? {} : { id: text(r.id) }),
      ...(r.verifiedAt === undefined
        ? {}
        : { verifiedAt: r.verifiedAt === null ? null : text(r.verifiedAt) }),
    };
  });
}
export function mountGroups(
  api: Router,
  db: Database,
  auth: Auth,
  sessionCheck: SessionCheck,
  scope: Scope,
  sending: InvitationSending = { mail: null, appOrigin: null },
) {
  const c = <K extends keyof Collections>(n: K) => db.collection<Collections[K]>(n),
    opt = (s: Session) => ({ session: s });
  // Invitation emails leave after their transaction commits; a retried transaction replaces
  // what an earlier attempt of the same request put here.
  const outgoing = new WeakMap<Request, Outgoing>();
  const groupDto = (g: GroupRow, m: MemberRow) =>
    dto('Group', { ...groupWithHealthEntries(g), role: m.role });
  const inviteDto = (i: InviteRow, a?: Authenticated) =>
    dto('Invite', {
      ...i,
      relationLabel: relationShown(i),
      status: inviteStatus(i),
      // Who an invitation by email is for, shown in full to the circle's administrators.
      email: recoverInviteEmail(i, key()) ?? undefined,
      needsApproval: !joinsDirectly(i),
      canRevealCode: !!(
        a &&
        same(i.invitedBy, a.userId) &&
        inviteStatus(i) === 'PENDING' &&
        i.usedCount < i.maxUses &&
        i.tokenEncrypted
      ),
      canRotateCode: !!(
        a &&
        same(i.invitedBy, a.userId) &&
        inviteStatus(i) === 'PENDING' &&
        i.usedCount < i.maxUses
      ),
    });
  const memberDto = async (m: MemberRow, s: Session) => {
    const u = await c('users').findOne({ _id: m.userId, ...syntheticOnly() }, opt(s));
    ensure(u, 404, 'RESOURCE_NOT_FOUND');
    return dto('Member', { ...m, relationLabel: relationShown(m), name: u.name });
  };
  const get = async <K extends keyof Collections>(
    n: K,
    filter: Filter<Collections[K]>,
    s: Session,
  ) => {
    const r = await c(n).findOne(filter, opt(s));
    ensure(r, 404, 'RESOURCE_NOT_FOUND');
    return r;
  };
  function version(req: Request) {
    const m = req.get('If-Match');
    ensure(m && /^"[1-9][0-9]{0,9}"$/.test(m), 400, 'INVALID_REQUEST');
    return Number(m.slice(1, -1));
  }
  function expected(req: Request, row: { version: number }) {
    ensure(row.version === version(req), 409, 'VERSION_CONFLICT');
  }
  function idem(req: Request) {
    const k = req.get('Idempotency-Key');
    ensure(k && uuid.test(k), 400, 'INVALID_REQUEST');
    return k;
  }
  const requestHash = (req: Request) => {
    const body: unknown = req.body;
    return hash(
      JSON.stringify(
        canonical({
          params: req.params,
          body: body ?? null,
          version: req.get('If-Match') ?? null,
        }),
      ),
    );
  };
  async function fenceUser(a: Authenticated, s: Session) {
    const r = await c('users').updateOne(
      { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null },
      { $inc: { onboardingFence: 1 } },
      opt(s),
    );
    ensure(r.matchedCount === 1, 401, 'SESSION_REVOKED');
  }
  async function adminScope(a: Authenticated, g: Id, s: Session, write = false) {
    const z = await scope(a, g, s, write);
    ensure(z.member.role === admin, 403, 'INSUFFICIENT_GROUP_ROLE');
    if (write) ensure(recent(await sessionCheck(a, s)), 403, 'MFA_REQUIRED');
    return z;
  }
  async function event(
    s: Session,
    a: Authenticated,
    req: Request,
    g: Id,
    type: string,
    aggregate: string,
    resource: Id,
    version: number,
    metadata: Record<string, unknown> = {},
  ) {
    const now = new Date();
    await c('audit_logs').insertOne(
      {
        groupId: g,
        actorType: 'USER',
        actorId: a.userId,
        action: type,
        entityType: aggregate,
        entityId: resource,
        requestId: req.requestId,
        metadata,
        occurredAt: now,
        createdAt: now,
      },
      opt(s),
    );
    await c('outbox_events').insertOne(
      {
        eventId: randomUUID(),
        groupId: g,
        aggregateType: aggregate,
        aggregateId: resource,
        aggregateVersion: version,
        eventType: type,
        actorType: 'USER',
        actorId: a.userId,
        correlationId: req.requestId,
        occurredAt: now,
        audiencePolicy: 'SOURCE_AUTHORIZED',
        state: 'PENDING',
        attempts: 0,
        nextAttemptAt: now,
      },
      opt(s),
    );
  }
  function changed(
    n: 'care_groups',
    row: GroupRow,
    patch: Record<string, unknown>,
    s: Session,
  ): Promise<GroupRow>;
  function changed(
    n: 'group_memberships',
    row: MemberRow,
    patch: Record<string, unknown>,
    s: Session,
  ): Promise<MemberRow>;
  function changed(
    n: 'group_invites',
    row: InviteRow,
    patch: Record<string, unknown>,
    s: Session,
  ): Promise<InviteRow>;
  function changed(
    n: 'invite_redemptions',
    row: RedemptionRow,
    patch: Record<string, unknown>,
    s: Session,
  ): Promise<RedemptionRow>;
  async function changed(
    n: 'care_groups' | 'group_memberships' | 'group_invites' | 'invite_redemptions',
    row: { _id: Id; version: number },
    patch: Record<string, unknown>,
    s: Session,
  ) {
    const filter = { _id: row._id, version: row.version };
    const update = { $set: { ...patch, updatedAt: new Date() }, $inc: { version: 1 } };
    const options = {
      ...opt(s),
      returnDocument: 'after' as const,
      includeResultMetadata: false as const,
    };
    const next =
      n === 'care_groups'
        ? await c('care_groups').findOneAndUpdate(filter, update, options)
        : n === 'group_memberships'
          ? await c('group_memberships').findOneAndUpdate(filter, update, options)
          : n === 'group_invites'
            ? await c('group_invites').findOneAndUpdate(filter, update, options)
            : await c('invite_redemptions').findOneAndUpdate(filter, update, options);
    ensure(next, 409, 'VERSION_CONFLICT');
    return next;
  }
  async function listMembers(g: Id, s: Session) {
    return c('group_memberships')
      .find({ groupId: g, removedAt: null }, opt(s))
      .limit(101)
      .toArray();
  }
  async function bumpGroup(g: GroupRow, s: Session) {
    const ms = await listMembers(g._id, s);
    ensure(ms.length <= 100 && ms.some((m) => m.role === admin), 409, 'LAST_ADMIN_REQUIRED');
    const r = await c('care_groups').findOneAndUpdate(
      { _id: g._id },
      {
        $set: {
          activeMemberCount: ms.length,
          activeAdminCount: ms.filter((m) => m.role === admin).length,
          updatedAt: new Date(),
        },
        $inc: { version: 1, membershipVersion: 1 },
      },
      { ...opt(s), returnDocument: 'after' },
    );
    ensure(r, 409, 'VERSION_CONFLICT');
    return r;
  }
  async function notify(s: Session, g: Id, u: Id, actor: Id, task: Id, assignmentVersion: number) {
    const now = new Date(),
      dedupeKey = 'unassigned:' + idText(task) + ':' + assignmentVersion;
    await c('notifications').updateOne(
      { userId: u, dedupeKey },
      {
        $setOnInsert: {
          groupId: g,
          type: 'TASK_UNASSIGNED',
          sourceId: task,
          actorId: actor,
          priority: 'NORMAL',
          state: 'UNREAD',
          deliveryState: 'PENDING',
          createdAt: now,
          updatedAt: now,
          version: 1,
        },
      },
      { ...opt(s), upsert: true },
    );
  }
  /**
   * Returns the open handovers of a member who left, was removed or lost an assignable role.
   * Who is told follows the handover rule (notification-recipients.mts): the levels above the
   * person who made the change, plus each handover's creator, never the departing member.
   */
  async function unassign(
    s: Session,
    a: Authenticated,
    req: Request,
    g: Id,
    u: Id,
    actorRole: string,
  ) {
    const open = {
      groupId: g,
      assigneeId: u,
      executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
    };
    const tasks = await c('tasks').find(open, opt(s)).limit(501).toArray();
    ensure(tasks.length <= 500, 503, 'DEPENDENCY_UNAVAILABLE');
    const members: MemberRow[] = tasks.length
      ? (
          await c('group_memberships')
            .find({ groupId: g, removedAt: null }, opt(s))
            .limit(200)
            .toArray()
        ).filter((m) => !same(m.userId, u))
      : [];
    for (const t of tasks) {
      const now = new Date(),
        next = t.assignmentVersion + 1;
      const r = await c('tasks').updateOne(
        { _id: t._id, version: t.version },
        {
          $set: {
            assigneeId: null,
            assignmentStatus: 'UNASSIGNED',
            executionStatus: 'NOT_STARTED',
            updatedAt: now,
            updatedBy: a.userId,
          },
          $unset: { assignedAt: '' },
          $inc: { version: 1, assignmentVersion: 1 },
        },
        opt(s),
      );
      ensure(r.matchedCount === 1, 409, 'VERSION_CONFLICT');
      await c('task_assignment_history').insertOne(
        {
          groupId: g,
          taskId: t._id,
          assignmentVersion: next,
          action: 'UNASSIGNED',
          assigneeId: u,
          actorId: a.userId,
          reason: 'MEMBERSHIP_CHANGED',
          occurredAt: now,
          createdAt: now,
        },
        opt(s),
      );
      await c('job_execution_records').updateMany(
        {
          groupId: g,
          resourceId: t._id,
          assignmentVersion: { $lte: t.assignmentVersion },
          status: { $in: ['PENDING', 'RUNNING', 'FAILED'] },
        },
        { $set: { status: 'SUPERSEDED', updatedAt: now } },
        opt(s),
      );
      await event(s, a, req, g, 'TASK_ASSIGNED', 'TASK', t._id, t.version + 1, {
        assignmentVersion: next,
      });
      for (const r of handoverRecipients(
        {
          type: 'TASK_UNASSIGNED',
          actorId: a.userId,
          actorRole,
          task: { createdBy: t.createdBy ?? null, assigneeId: null, type: t.type },
        },
        members,
      ))
        await notify(s, g, r.userId, a.userId, t._id, next);
    }
  }
  async function recordMember(
    s: Session,
    a: Authenticated,
    req: Request,
    g: GroupRow,
    m: MemberRow,
    type: string,
  ) {
    const next = await bumpGroup(g, s);
    await event(s, a, req, g._id, type, 'MEMBERSHIP', m._id, m.version, {
      membershipVersion: next.membershipVersion,
    });
    await event(s, a, req, g._id, 'GROUP_SCOPE_CHANGED', 'GROUP', g._id, next.version, {
      membershipVersion: next.membershipVersion,
    });
    if (['MEMBER_JOINED', 'MEMBER_REMOVED'].includes(type))
      await c('timeline_entries').insertOne(
        {
          groupId: g._id,
          entryType: type,
          title: type === 'MEMBER_JOINED' ? 'Member joined' : 'Member removed',
          sourceType: 'MEMBERSHIP',
          referenceId: m._id,
          memberSnapshot: { role: m.role, relationLabel: m.relationLabel },
          actorId: a.userId,
          occurredAt: new Date(),
          createdAt: new Date(),
        },
        opt(s),
      );
    return next;
  }
  /**
   * Refuses with 409 CARE_RECIPIENT_EXISTS unless the circle can take a care receiver
   * (invitation-rules.mts). `usingInvite` is the invitation being used, which does not count
   * against itself; `changing` is the member whose role is being set.
   */
  async function careReceiverOpen(
    s: Session,
    g: GroupRow,
    { usingInvite, changing }: { usingInvite?: Id; changing?: Id } = {},
  ) {
    const now = new Date();
    const pending = await c('group_invites')
      .find({ groupId: g._id, role: recipient, status: 'PENDING', expiresAt: { $gt: now } }, opt(s))
      .limit(50)
      .toArray();
    ensureCareReceiverOpen(
      {
        members: await listMembers(g._id, s),
        pendingInvites: pending.filter(
          (i) => i.usedCount < i.maxUses && !(usingInvite && same(i._id, usingInvite)),
        ).length,
        consent: await c('consent_records').findOne(
          { _id: g.consentId, groupId: g._id, withdrawnAt: null },
          opt(s),
        ),
      },
      changing ?? null,
    );
  }
  async function addMember(
    s: Session,
    a: Authenticated,
    req: Request,
    g: GroupRow,
    invite: InviteRow,
    user: Id,
  ) {
    // Account fence coordinates membership eligibility with group creation and other grants.
    const u = await c('users').findOne(
      { _id: user, ...syntheticOnly(), emailVerifiedAt: { $type: 'date' }, disabledAt: null },
      opt(s),
    );
    ensure(u, 404, 'RESOURCE_NOT_FOUND');
    await c('users').updateOne({ _id: u._id }, { $inc: { onboardingFence: 1 } }, opt(s));
    const previous = await c('group_memberships').findOne({ groupId: g._id, userId: user }, opt(s));
    ensure(!previous || previous.removedAt, 409, 'DUPLICATE_MEMBER');
    if (invite.role === recipient) await careReceiverOpen(s, g, { usingInvite: invite._id });
    membershipChange(await listMembers(g._id, s), previous, invite.role);
    const now = new Date();
    let m: MemberRow;
    if (previous)
      m = await changed(
        'group_memberships',
        previous,
        { role: invite.role, relationLabel: invite.relationLabel, removedAt: null, joinedAt: now },
        s,
      );
    else {
      m = {
        _id: id(),
        groupId: g._id,
        userId: user,
        role: invite.role,
        relationLabel: invite.relationLabel,
        joinedAt: now,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await c('group_memberships').insertOne(m, opt(s));
    }
    await recordMember(s, a, req, g, m, 'MEMBER_JOINED');
  }
  async function consume(s: Session, invite: InviteRow) {
    ensure(
      inviteStatus(invite) === 'PENDING' && invite.usedCount < invite.maxUses,
      409,
      'INVITE_USED',
    );
    const count = invite.usedCount + 1;
    return changed(
      'group_invites',
      invite,
      {
        usedCount: count,
        status: count === invite.maxUses ? 'ACCEPTED' : 'PENDING',
        ...(count === invite.maxUses ? { tokenEncrypted: null } : {}),
      },
      s,
    );
  }
  /**
   * Counts the addresses an administrator, and a circle, invite by email in a UTC day. Over the
   * limit the whole request is refused; the counters are written with the invitations, so a
   * request that fails counts nothing.
   */
  async function inviteAddressBudget(user: Id, group: Id, adding: number, s: Session) {
    const today = new Date().toISOString().slice(0, 10),
      expiresAt = new Date(Date.parse(today) + 2 * day);
    for (const who of ['user:' + idText(user), 'group:' + idText(group)]) {
      const counter = await c('auth_attempts').findOneAndUpdate(
        { _id: keyedHash(key().current.key('attempts'), 'invite-email:' + who + ':' + today) },
        { $inc: { count: adding }, $setOnInsert: { expiresAt } },
        { ...opt(s), upsert: true, returnDocument: 'after' },
      );
      ensure(counter && counter.count <= DAILY_INVITE_ADDRESSES, 429, 'RATE_LIMITED');
    }
  }
  /**
   * Whether an address is ever emailed: never a fictional one, and in the synthetic flow only
   * an invited one.
   */
  const emailed = (address: string) =>
    isMailbox(address) &&
    !SYNTHETIC_IDENTIFIER.test(address) &&
    (realFlow() || policyAllows(environmentPolicy(), address));
  /** Sends each invitation its own email; resolves with the outcome by invitation id. */
  async function deliverInvitations(sent: Outgoing): Promise<Map<string, InvitationDelivery>> {
    const outcome = new Map<string, InvitationDelivery>(),
      mail = sending.mail;
    const due: OutgoingInvitation[] = [];
    for (const x of sent.invitations) {
      if (!mail) outcome.set(idText(x.id), 'EMAIL_UNAVAILABLE');
      else if (!emailed(x.to)) outcome.set(idText(x.id), 'ADDRESS_NOT_EMAILED');
      else due.push(x);
    }
    if (mail && due.length) {
      const results = await mail.send(
        due.map((x) =>
          invitationEmail({
            to: x.to,
            inviterName: sent.inviterName,
            circleName: sent.circleName,
            role: x.role,
            token: x.token,
            expiresAt: x.expiresAt,
            appOrigin: sending.appOrigin,
          }),
        ),
      );
      due.forEach((x, n) => outcome.set(idText(x.id), results[n] ?? 'SEND_FAILED'));
    }
    return outcome;
  }
  function mutation({
    route,
    method = 'post',
    contract,
    operation,
    status = 200,
    adminOnly = true,
    body = true,
    replay,
    apply,
    after,
  }: GroupMutation) {
    api[method](route, async (req, res) => {
      if (body) {
        ensure(contract, 503, 'DEPENDENCY_UNAVAILABLE');
        input(contract, method, req.body);
      }
      const a = await auth(req),
        g = oid(req.params.groupId),
        k = idem(req),
        h = requestHash(req);
      // Whether this attempt made the change (and not a replay of an earlier request).
      const made = { fresh: false };
      const committed = await tx(async (s) => {
        made.fresh = false;
        const z = adminOnly ? await adminScope(a, g, s, true) : await scope(a, g, s, true);
        const q = { userId: a.userId, groupId: g, operation, key: k },
          prior = await c('idempotency_records').findOne(q, opt(s));
        if (prior) {
          ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
          return replay ? replay(prior, z, a, s, req) : null;
        }
        made.fresh = true;
        const x = await apply(z, a, s, req);
        await c('idempotency_records').insertOne(
          {
            ...q,
            requestHash: h,
            responseRef: x.ref ?? g,
            responseVersion: x.version ?? 1,
            statusCode: status,
            expiresAt: new Date(Date.now() + 30 * day),
          },
          opt(s),
        );
        return x.body;
      });
      const result = after && made.fresh ? await after(committed, req) : committed;
      if (status === 204) res.status(204).end();
      else res.status(status).json(result);
    });
  }
  function signedCursor(g: Id, a: Authenticated, collection: string, query: string, last: Id) {
    const p = Buffer.from(
      JSON.stringify({ g: idText(g), u: idText(a.userId), collection, query, last: idText(last) }),
    ).toString('base64url');
    return p + '.' + macSign(key(), 'cursor', p);
  }
  function decodeCursor(raw: unknown, g: Id, a: Authenticated, n: string, query: string) {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.');
      ensure(!extra && macValid(key(), 'cursor', p, sig), 400, 'INVALID_CURSOR');
      const x: unknown = JSON.parse(Buffer.from(p, 'base64url').toString());
      ensure(
        isRecord(x) &&
          x.g === idText(g) &&
          x.u === idText(a.userId) &&
          x.collection === n &&
          x.query === query,
        400,
        'INVALID_CURSOR',
      );
      return oid(x.last);
    } catch {
      throw new Fault(400, 'INVALID_CURSOR');
    }
  }
  for (const path of ['invites', 'redemptions'] as const) {
    api.get('/groups/:groupId/' + path, async (req, res) => {
      const a = await auth(req),
        g = oid(req.params.groupId);
      const n = path === 'invites' ? 'group_invites' : 'invite_redemptions';
      const limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
      res.json(
        await tx(async (s) => {
          await adminScope(a, g, s);
          // Newest/oldest by creation (_id); the status filter and sort are signed into cursors.
          const order = listOrder(req.query.sort, dateOrders('_id'), 'newest').order,
            query = queryFingerprint(req.query),
            filter: Record<string, unknown> = { groupId: g };
          if (path === 'invites') {
            const status = enumParam(req.query.status, inviteStatuses);
            if (status) Object.assign(filter, inviteStatusFilter(status, new Date()));
          } else {
            const status = enumParam(req.query.status, redemptionStatuses);
            if (status) filter.status = status;
          }
          if (req.query.cursor)
            filter._id = {
              [order === -1 ? '$lt' : '$gt']: decodeCursor(req.query.cursor, g, a, n, query),
            };
          if (path === 'invites') {
            const rows = await c('group_invites')
              .find(filter, opt(s))
              .sort({ _id: order })
              .limit(limit + 1)
              .toArray();
            const page = rows.slice(0, limit);
            return output('InvitePage', {
              items: page.map((i) => inviteDto(i, a)),
              nextCursor:
                rows.length > limit
                  ? signedCursor(g, a, n, query, page[page.length - 1]._id)
                  : null,
            });
          }
          const rows = await c('invite_redemptions')
            .find(filter, opt(s))
            .sort({ _id: order })
            .limit(limit + 1)
            .toArray();
          const page = rows.slice(0, limit);
          const ids = page.filter((r) => r.status === 'PENDING_APPROVAL').map((r) => r.userId);
          const users = await c('users')
            .find(
              {
                _id: { $in: ids },
                ...syntheticOnly(),
                emailVerifiedAt: { $type: 'date' },
                disabledAt: null,
              },
              { ...opt(s), projection: { name: 1, emailNormalized: 1 } },
            )
            .toArray();
          const byId = new Map(users.map((u) => [idText(u._id), u]));
          const items = page.map((r) => {
            const projected = dto('Redemption', r);
            ensure(isRecord(projected), 503, 'DEPENDENCY_UNAVAILABLE');
            const u = r.status === 'PENDING_APPROVAL' ? byId.get(idText(r.userId)) : null;
            return { ...projected, name: u?.name ?? null, email: u?.emailNormalized ?? null };
          });
          return output('AdminRedemptionPage', {
            items,
            nextCursor:
              rows.length > limit ? signedCursor(g, a, n, query, page[page.length - 1]._id) : null,
          });
        }),
      );
    });
  }
  api.get('/groups/:groupId/emergency-contacts', async (req, res) => {
    const a = await auth(req),
      g = oid(req.params.groupId);
    res.json(
      await tx(async (s) => {
        const z = await scope(a, g, s);
        const projected = groupDto(z.group, z.member);
        ensure(isRecord(projected), 503, 'DEPENDENCY_UNAVAILABLE');
        return projected.emergencyContacts;
      }),
    );
  });
  const editReplay = (_p: IdempotencyRow, z: Scoped) => {
    ensure([admin, family].includes(z.member.role), 403, 'INSUFFICIENT_GROUP_ROLE');
    return groupDto(z.group, z.member);
  };
  mutation({
    route: '/groups/:groupId',
    method: 'patch',
    contract: '/groups/{groupId}',
    operation: 'EDIT_GROUP',
    adminOnly: false,
    replay: editReplay,
    apply: async (z, a, s, req) => {
      ensure([admin, family].includes(z.member.role), 403, 'INSUFFICIENT_GROUP_ROLE');
      expected(req, z.group);
      const b = payload(req),
        patch: Record<string, unknown> = {};
      if (b.name !== undefined) {
        ensure(text(b.name).trim(), 422, 'VALIDATION_FAILED');
        patch.name = text(b.name).trim();
      }
      if (b.timezone !== undefined) {
        ensure(DateTime.now().setZone(text(b.timezone)).isValid, 422, 'VALIDATION_FAILED');
        patch.timezone = b.timezone;
      }
      if (b.recipient) {
        // Age limits are judged on today's date in the circle's timezone, as it will be saved.
        const zone = typeof patch.timezone === 'string' ? patch.timezone : z.group.timezone,
          today = DateTime.now().setZone(zone).toISODate();
        ensure(today, 422, 'VALIDATION_FAILED');
        patch.recipient = recipientPatch(z.group.recipient, b.recipient, today);
      }
      if (b.preferredHospital !== undefined)
        patch.preferredHospital = hospitalInput(b.preferredHospital);
      if (b.insurance !== undefined) patch.insurance = insuranceInput(b.insurance);
      const g = await changed('care_groups', z.group, patch, s);
      await event(s, a, req, g._id, 'GROUP_PROFILE_UPDATED', 'GROUP', g._id, g.version, {
        fields: Object.keys(patch),
      });
      return { body: groupDto(g, z.member), version: g.version };
    },
  });
  mutation({
    route: '/groups/:groupId/emergency-contacts',
    method: 'put',
    contract: '/groups/{groupId}/emergency-contacts',
    operation: 'EDIT_CONTACTS',
    adminOnly: false,
    replay: editReplay,
    apply: async (z, a, s, req) => {
      ensure([admin, family].includes(z.member.role), 403, 'INSUFFICIENT_GROUP_ROLE');
      expected(req, z.group);
      const requested = contactInput(payload(req).contacts);
      contactsInput(requested);
      const existing = new Map(z.group.emergencyContacts.map((x) => [idText(x.id), x]));
      const contacts = requested
        .map((x) => {
          ensure(!x.id || existing.has(x.id.toLowerCase()), 422, 'VALIDATION_FAILED');
          const before = x.id ? existing.get(x.id.toLowerCase()) : null;
          const next = { ...x, id: x.id ? oid(x.id) : id(), name: x.name.trim() };
          return {
            ...next,
            ...retainContactConfirmation(
              before ? { ...before, id: idText(before.id) } : undefined,
              { ...next, id: idText(next.id) },
            ),
          };
        })
        .sort((a, b) => a.priority - b.priority);
      const g = await changed('care_groups', z.group, { emergencyContacts: contacts }, s);
      await event(s, a, req, g._id, 'EMERGENCY_CONTACTS_UPDATED', 'GROUP', g._id, g.version);
      return { body: groupDto(g, z.member), version: g.version };
    },
  });
  mutation({
    route: '/groups/:groupId/emergency-contacts/:contactId/confirm',
    operation: 'CONFIRM_CONTACT',
    body: false,
    adminOnly: false,
    replay: editReplay,
    apply: async (z, a, s, req) => {
      ensure([admin, family].includes(z.member.role), 403, 'INSUFFICIENT_GROUP_ROLE');
      expected(req, z.group);
      const contactId = oid(req.params.contactId),
        contact = z.group.emergencyContacts.find((x) => same(x.id, contactId));
      ensure(contact, 404, 'RESOURCE_NOT_FOUND');
      const { verifiedAt: _verifiedAt, verifiedBy: _verifiedBy, ...details } = contact;
      contactsInput([{ ...details, id: idText(details.id) }]);
      const now = new Date(),
        contacts = z.group.emergencyContacts.map((x) =>
          same(x.id, contactId) ? { ...x, verifiedAt: now, verifiedBy: a.userId } : x,
        );
      const g = await changed('care_groups', z.group, { emergencyContacts: contacts }, s);
      await event(s, a, req, g._id, 'EMERGENCY_CONTACT_CONFIRMED', 'GROUP', g._id, g.version, {
        confirmation: 'SYNTHETIC_MEMBER_ATTESTATION',
      });
      return { body: groupDto(g, z.member), version: g.version };
    },
  });
  mutation({
    route: '/groups/:groupId/invites',
    contract: '/groups/{groupId}/invites',
    operation: 'CREATE_INVITE',
    status: 201,
    replay: () => {
      throw new Fault(409, 'INVITE_SECRET_NOT_REPLAYABLE');
    },
    apply: async (z, a, s, req) => {
      const b = payload(req),
        now = new Date();
      const plan = invitationPlan({
        role: text(b.role),
        maxUses: number(b.maxUses),
        intendedIdentifier: b.intendedIdentifier,
        emails: b.emails,
      });
      const relationLabel = relationFor(plan.role, b.relationLabel);
      // Each address gets an invitation of its own; a shared code is one invitation.
      const addresses = distinctAddresses(plan.addresses.map((x) => identifier(x))),
        recipients: (string | null)[] = addresses.length ? addresses : [null];
      ensure(
        pendingRoom(
          await c('group_invites').countDocuments(
            { groupId: z.group._id, status: 'PENDING', expiresAt: { $gt: now } },
            opt(s),
          ),
          recipients.length,
        ),
        422,
        'GROUP_CAPACITY_REACHED',
      );
      if (plan.role === recipient) await careReceiverOpen(s, z.group);
      if (addresses.length) await inviteAddressBudget(a.userId, z.group._id, addresses.length, s);
      const issued = recipients.map((address) => {
        const token = secret(),
          i: InviteRow = {
            _id: id(),
            groupId: z.group._id,
            tokenHash: hash(token),
            role: plan.role,
            relationLabel,
            maxUses: plan.maxUses,
            usedCount: 0,
            status: 'PENDING',
            expiresAt: new Date(+now + 3 * day),
            purgeAfter: new Date(+now + 33 * day),
            invitedBy: a.userId,
            version: 1,
            createdAt: now,
            updatedAt: now,
            ...(address === null ? {} : bindIdentifier(address, key())),
          };
        i.tokenEncrypted = protectInvite(token, i, key());
        if (address !== null) i.intendedEmailEncrypted = protectInviteEmail(address, i, key());
        return { i, token, address };
      });
      await c('group_invites').insertMany(
        issued.map((x) => x.i),
        opt(s),
      );
      for (const { i } of issued)
        await event(s, a, req, i.groupId, 'INVITE_UPDATED', 'INVITE', i._id, i.version);
      const inviter = await c('users').findOne(
        { _id: a.userId },
        { ...opt(s), projection: { name: 1 } },
      );
      outgoing.set(req, {
        inviterName: inviter?.name ?? '',
        circleName: z.group.name,
        invitations: issued.flatMap(({ i, token, address }) =>
          address === null
            ? []
            : [{ id: i._id, to: address, token, role: i.role, expiresAt: i.expiresAt }],
        ),
      });
      const invites = issued.map(({ i, token }) => ({ invite: inviteDto(i, a), token }));
      return {
        // `invite` and `token` are the first invitation, as earlier contract versions answered.
        body: output('InviteCreated', { ...invites[0], invites }),
        ref: issued[0].i._id,
        version: 1,
      };
    },
    // The invitations exist now; each one with an address is emailed on its own, and the
    // answer says what became of each email.
    after: async (body, req) => {
      const sent = outgoing.get(req);
      outgoing.delete(req);
      if (!sent || !isRecord(body) || !Array.isArray(body.invites)) return body;
      const delivery = await deliverInvitations(sent);
      const list: unknown[] = body.invites;
      const invites = list.map((entry) => {
        const invite = isRecord(entry) && isRecord(entry.invite) ? entry.invite : null,
          outcome = invite && typeof invite.id === 'string' ? delivery.get(invite.id) : undefined;
        return outcome && isRecord(entry) ? { ...entry, delivery: outcome } : entry;
      });
      return output('InviteCreated', { ...body, invites });
    },
  });
  api.post('/groups/:groupId/invites/:inviteId/reveal', async (req, res) => {
    const a = await auth(req),
      g = oid(req.params.groupId),
      iid = oid(req.params.inviteId);
    const result = await tx(async (s) => {
      await adminScope(a, g, s, true);
      const i = await get('group_invites', { _id: iid, groupId: g }, s);
      ensure(same(i.invitedBy, a.userId), 403, 'INVITE_CREATOR_REQUIRED');
      ensure(inviteStatus(i) === 'PENDING' && i.usedCount < i.maxUses, 409, 'INVALID_TRANSITION');
      const token = recoverInvite(i, key());
      ensure(token, 409, 'INVITE_CODE_UNAVAILABLE');
      const now = new Date();
      await c('audit_logs').insertOne(
        {
          groupId: g,
          actorType: 'USER',
          actorId: a.userId,
          action: 'INVITE_CODE_VIEWED',
          entityType: 'INVITE',
          entityId: i._id,
          requestId: req.requestId,
          metadata: { version: i.version },
          occurredAt: now,
          createdAt: now,
        },
        opt(s),
      );
      return output('InviteCreated', { invite: inviteDto(i, a), token });
    });
    res.json(result);
  });
  mutation({
    route: '/groups/:groupId/invites/:inviteId/remember',
    contract: '/groups/{groupId}/invites/{inviteId}/remember',
    operation: 'REMEMBER_INVITE',
    replay: () => {
      throw new Fault(409, 'INVITE_SECRET_NOT_REPLAYABLE');
    },
    apply: async (z, a, s, req) => {
      const i = await get(
        'group_invites',
        { _id: oid(req.params.inviteId), groupId: z.group._id },
        s,
      );
      expected(req, i);
      ensure(same(i.invitedBy, a.userId), 403, 'INVITE_CREATOR_REQUIRED');
      ensure(
        inviteStatus(i) === 'PENDING' && i.usedCount < i.maxUses && !i.tokenEncrypted,
        409,
        'INVALID_TRANSITION',
      );
      const token = text(payload(req).token);
      ensure(
        timingSafeEqual(Buffer.from(hash(token)), Buffer.from(i.tokenHash)),
        422,
        'INVITE_CODE_MISMATCH',
      );
      const next = await changed(
        'group_invites',
        i,
        { tokenEncrypted: protectInvite(token, i, key()) },
        s,
      );
      await event(s, a, req, i.groupId, 'INVITE_UPDATED', 'INVITE', i._id, next.version, {
        existingCodeProtected: true,
      });
      return {
        body: output('InviteCreated', { invite: inviteDto(next, a), token }),
        ref: i._id,
        version: next.version,
      };
    },
  });
  mutation({
    route: '/groups/:groupId/invites/:inviteId/rotate',
    operation: 'ROTATE_INVITE',
    body: false,
    replay: () => {
      throw new Fault(409, 'INVITE_SECRET_NOT_REPLAYABLE');
    },
    apply: async (z, a, s, req) => {
      const i = await get(
        'group_invites',
        { _id: oid(req.params.inviteId), groupId: z.group._id },
        s,
      );
      expected(req, i);
      ensure(inviteStatus(i) === 'PENDING' && i.usedCount < i.maxUses, 409, 'INVALID_TRANSITION');
      ensure(same(i.invitedBy, a.userId), 403, 'INVITE_CREATOR_REQUIRED');
      const token = secret(),
        next = await changed(
          'group_invites',
          i,
          { tokenHash: hash(token), tokenEncrypted: protectInvite(token, i, key()) },
          s,
        );
      await event(s, a, req, i.groupId, 'INVITE_UPDATED', 'INVITE', i._id, next.version, {
        secretRotated: true,
      });
      return {
        body: output('InviteCreated', { invite: inviteDto(next, a), token }),
        ref: i._id,
        version: next.version,
      };
    },
  });
  mutation({
    route: '/groups/:groupId/invites/:inviteId',
    method: 'delete',
    operation: 'REVOKE_INVITE',
    body: false,
    status: 204,
    apply: async (z, a, s, req) => {
      const i = await get(
        'group_invites',
        { _id: oid(req.params.inviteId), groupId: z.group._id },
        s,
      );
      expected(req, i);
      ensure(inviteStatus(i) === 'PENDING', 409, 'INVALID_TRANSITION');
      const next = await changed(
        'group_invites',
        i,
        { status: 'REVOKED', tokenEncrypted: null },
        s,
      );
      await c('invite_redemptions').updateMany(
        { inviteId: i._id, status: 'PENDING_APPROVAL' },
        {
          $set: { status: 'REJECTED', decidedAt: new Date(), decidedBy: a.userId },
          $inc: { version: 1 },
        },
        opt(s),
      );
      await event(s, a, req, i.groupId, 'INVITE_UPDATED', 'INVITE', i._id, next.version);
      return { ref: i._id, version: next.version };
    },
  });
  api.post('/invites/accept', async (req, res) => {
    input('/invites/accept', 'post', req.body);
    const a = await auth(req),
      k = idem(req),
      token = text(payload(req).token);
    ensure(/^[A-Za-z0-9_-]{43}$/.test(token), 404, 'INVITE_NOT_FOUND');
    const window = Math.floor(Date.now() / 600000),
      attempt = await c('auth_attempts').findOneAndUpdate(
        {
          _id: keyedHash(
            key().current.key('attempts'),
            'invite:' + idText(a.userId) + ':' + window,
          ),
        },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 600000) } },
        { upsert: true, returnDocument: 'after' },
      );
    ensure(attempt && attempt.count <= 15, 429, 'RATE_LIMITED');
    const result = await tx(async (s) => {
      await sessionCheck(a, s);
      await fenceUser(a, s);
      const now = new Date(),
        h = hash(token);
      const q = { userId: a.userId, groupId: null, operation: 'ACCEPT_INVITE', key: k },
        prior = await c('idempotency_records').findOne(q, opt(s));
      if (prior) ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
      const i = await c('group_invites').findOne({ tokenHash: h }, opt(s));
      ensure(i, 404, 'INVITE_NOT_FOUND');
      const u = await c('users').findOne(
        { _id: a.userId, ...syntheticOnly(), emailVerifiedAt: { $type: 'date' }, disabledAt: null },
        opt(s),
      );
      ensure(u, 401, 'INVALID_CREDENTIALS');
      // An invitation by email works only for the account with that address. A shared code
      // has no address and becomes a request for an administrator, whatever its uses.
      const direct = joinsDirectly(i);
      if (direct)
        ensure(
          typeof u.emailNormalized === 'string' &&
            boundIdentifierMatches(i, u.emailNormalized, key()),
          404,
          'INVITE_NOT_FOUND',
        );
      const g = await c('care_groups').findOne(
        { _id: i.groupId, status: 'ACTIVE', ...syntheticOnly() },
        opt(s),
      );
      ensure(
        g &&
          (await c('consent_records').findOne(
            { _id: g.consentId, groupId: g._id, withdrawnAt: null },
            opt(s),
          )),
        404,
        'INVITE_NOT_FOUND',
      );
      const fence = await c('care_groups').updateOne(
        { _id: g._id, membershipVersion: g.membershipVersion },
        { $inc: { authFence: 1 } },
        opt(s),
      );
      ensure(fence.matchedCount === 1, 409, 'VERSION_CONFLICT');
      const prev = await c('invite_redemptions').findOne(
        { inviteId: i._id, userId: a.userId },
        opt(s),
      );
      if (prev) {
        if (prev.status === 'APPROVED')
          ensure(
            await c('group_memberships').findOne(
              { groupId: g._id, userId: a.userId, removedAt: null },
              opt(s),
            ),
            403,
            'NOT_GROUP_MEMBER',
          );
        if (!prior)
          await c('idempotency_records').insertOne(
            {
              ...q,
              requestHash: h,
              responseRef: prev._id,
              statusCode: 202,
              expiresAt: new Date(+now + 30 * day),
            },
            opt(s),
          );
        return dto('Redemption', prev);
      }
      ensure(inviteStatus(i) !== 'EXPIRED', 410, 'INVITE_EXPIRED');
      ensure(inviteStatus(i) === 'PENDING' && i.usedCount < i.maxUses, 409, 'INVITE_USED');
      ensure(
        !(await c('group_memberships').findOne(
          { groupId: g._id, userId: a.userId, removedAt: null },
          opt(s),
        )),
        409,
        'DUPLICATE_MEMBER',
      );
      const r = {
        _id: id(),
        inviteId: i._id,
        groupId: g._id,
        userId: a.userId,
        status: direct ? 'APPROVED' : 'PENDING_APPROVAL',
        version: 1,
        createdAt: now,
        updatedAt: now,
        ...(direct ? { decidedAt: now } : {}),
      };
      if (direct) {
        await addMember(s, a, req, g, i, a.userId);
        await consume(s, i);
      } else
        ensure(
          (await c('invite_redemptions').countDocuments(
            { groupId: g._id, status: 'PENDING_APPROVAL' },
            opt(s),
          )) < 100,
          422,
          'GROUP_CAPACITY_REACHED',
        );
      await c('invite_redemptions').insertOne(r, opt(s));
      if (!direct) {
        // A request waiting for approval is brought to every admin's inbox. The applicant is
        // not a member yet, so the notification names nobody.
        for (const m of await c('group_memberships')
          .find({ groupId: g._id, role: admin, removedAt: null }, opt(s))
          .limit(200)
          .toArray())
          await c('notifications').updateOne(
            { userId: m.userId, dedupeKey: 'JOIN_REQUEST:' + idText(r._id) },
            {
              $setOnInsert: {
                groupId: g._id,
                type: 'JOIN_REQUEST',
                sourceId: r._id,
                priority: 'NORMAL',
                state: 'UNREAD',
                deliveryState: 'PENDING',
                createdAt: now,
                updatedAt: now,
                version: 1,
              },
            },
            { ...opt(s), upsert: true },
          );
      }
      await event(
        s,
        a,
        req,
        g._id,
        'INVITE_UPDATED',
        'INVITE',
        i._id,
        direct ? i.version + 1 : i.version,
      );
      await c('idempotency_records').insertOne(
        {
          ...q,
          requestHash: h,
          responseRef: r._id,
          statusCode: 202,
          expiresAt: new Date(+now + 30 * day),
        },
        opt(s),
      );
      return dto('Redemption', r);
    });
    res.status(202).json(result);
  });
  mutation({
    route: '/groups/:groupId/redemptions/:redemptionId/decision',
    contract: '/groups/{groupId}/redemptions/{redemptionId}/decision',
    operation: 'DECIDE_REDEMPTION',
    replay: async (p, z, _a, s) =>
      dto(
        'Redemption',
        await get('invite_redemptions', { _id: p.responseRef, groupId: z.group._id }, s),
      ),
    apply: async (z, a, s, req) => {
      const r = await get(
        'invite_redemptions',
        { _id: oid(req.params.redemptionId), groupId: z.group._id },
        s,
      );
      expected(req, r);
      ensure(r.status === 'PENDING_APPROVAL', 409, 'INVALID_TRANSITION');
      const i = await get('group_invites', { _id: r.inviteId, groupId: z.group._id }, s);
      if (payload(req).approve) {
        ensure(inviteStatus(i) !== 'EXPIRED', 410, 'INVITE_EXPIRED');
        await addMember(s, a, req, z.group, i, r.userId);
        await consume(s, i);
      }
      const next = await changed(
        'invite_redemptions',
        r,
        {
          status: payload(req).approve ? 'APPROVED' : 'REJECTED',
          decidedAt: new Date(),
          decidedBy: a.userId,
        },
        s,
      );
      await event(
        s,
        a,
        req,
        z.group._id,
        'INVITE_UPDATED',
        'INVITE',
        i._id,
        payload(req).approve ? i.version + 1 : i.version,
      );
      return { body: dto('Redemption', next), ref: r._id, version: next.version };
    },
  });
  mutation({
    route: '/groups/:groupId/members/:userId',
    method: 'patch',
    contract: '/groups/{groupId}/members/{userId}',
    operation: 'EDIT_MEMBER',
    replay: async (p, z, _a, s) =>
      memberDto(
        await get(
          'group_memberships',
          { _id: p.responseRef, groupId: z.group._id, removedAt: null },
          s,
        ),
        s,
      ),
    apply: async (z, a, s, req) => {
      const m = await get(
        'group_memberships',
        { groupId: z.group._id, userId: oid(req.params.userId), removedAt: null },
        s,
      );
      expected(req, m);
      const role = text(payload(req).role ?? m.role);
      ensure(role !== admin || m.role === admin, 422, 'INVALID_TRANSITION');
      if (same(m.userId, a.userId)) ensure(role === admin, 422, 'INVALID_TRANSITION'); // use another admin to downgrade, or leave.
      const relationLabel = relationFor(role, payload(req).relationLabel ?? m.relationLabel);
      if (role === recipient && m.role !== recipient)
        await careReceiverOpen(s, z.group, { changing: m.userId });
      membershipChange(await listMembers(z.group._id, s), m, role);
      await c('users').updateOne({ _id: m.userId }, { $inc: { onboardingFence: 1 } }, opt(s));
      const next = await changed('group_memberships', m, { role, relationLabel }, s);
      if (!eligible(role)) await unassign(s, a, req, z.group._id, m.userId, z.member.role);
      await recordMember(s, a, req, z.group, next, 'MEMBER_ROLE_CHANGED');
      return { body: await memberDto(next, s), ref: m._id, version: next.version };
    },
  });
  async function remove(z: Scoped, a: Authenticated, s: Session, req: Request, who: Id) {
    const m = await get(
      'group_memberships',
      { groupId: z.group._id, userId: who, removedAt: null },
      s,
    );
    expected(req, m);
    membershipChange(await listMembers(z.group._id, s), m, null);
    await c('users').updateOne({ _id: who }, { $inc: { onboardingFence: 1 } }, opt(s));
    const next = await changed('group_memberships', m, { removedAt: new Date() }, s);
    await unassign(s, a, req, z.group._id, who, z.member.role);
    await recordMember(s, a, req, z.group, next, 'MEMBER_REMOVED');
    return { ref: m._id, version: next.version };
  }
  mutation({
    route: '/groups/:groupId/members/:userId',
    method: 'delete',
    operation: 'REMOVE_MEMBER',
    body: false,
    status: 204,
    apply: (z, a, s, req) => remove(z, a, s, req, oid(req.params.userId)),
  });
  mutation({
    route: '/groups/:groupId/leave',
    operation: 'LEAVE_GROUP',
    body: false,
    status: 204,
    adminOnly: false,
    apply: async (z, a, s, req) => {
      if (z.member.role === admin) ensure(recent(await sessionCheck(a, s)), 403, 'MFA_REQUIRED');
      return remove(z, a, s, req, a.userId);
    },
  });
  mutation({
    route: '/groups/:groupId/transfer-admin',
    contract: '/groups/{groupId}/transfer-admin',
    operation: 'TRANSFER_ADMIN',
    replay: (_p, z) => groupDto(z.group, z.member),
    apply: async (z, a, s, req) => {
      expected(req, z.group);
      const m = await get(
        'group_memberships',
        { groupId: z.group._id, userId: oid(payload(req).userId), removedAt: null },
        s,
      );
      ensure(m.role === family, 422, 'INVALID_TRANSITION');
      const u = await get('users', { _id: m.userId, ...syntheticOnly(), disabledAt: null }, s);
      ensure(u.mfaEnabled, 422, 'MFA_REQUIRED');
      const next = await changed('group_memberships', m, { role: admin }, s),
        g = await recordMember(s, a, req, z.group, next, 'MEMBER_ROLE_CHANGED');
      return { body: groupDto(g, z.member), ref: m._id, version: g.version };
    },
  });
}
