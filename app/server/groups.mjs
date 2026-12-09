import mongoose from 'mongoose';
import { randomUUID, createHmac, timingSafeEqual } from 'node:crypto';
import { DateTime } from 'luxon';
import { tx, oid } from './db.mjs';
import { Fault, ensure, canonical } from './rules.mjs';
import { input, dto, output } from './contracts.mjs';
import { secret, hash, identifier, keyedHash } from './identity.mjs';
import {
  admin,
  family,
  eligible,
  inviteStatus,
  membershipChange,
  contactsInput,
  retainContactConfirmation,
} from './group-rules.mjs';
import { protectInvite, recoverInvite } from './invite-crypto.mjs';
const id = () => new mongoose.Types.ObjectId(),
  day = 86400000;
const same = (a, b) => String(a) === String(b);
const recent = (s) => s.mfaAt && Date.now() - +s.mfaAt < 600000;
const key = () => process.env.JWT_SECRET;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function mountGroups(api, db, auth, sessionCheck, scope) {
  const c = (n) => db.collection(n),
    opt = (s) => ({ session: s });
  const groupDto = (g, m) => dto('Group', { ...g, role: m.role });
  const inviteDto = (i, a) =>
    dto('Invite', {
      ...i,
      status: inviteStatus(i),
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
  const memberDto = async (m, s) => {
    const u = await c('users').findOne({ _id: m.userId, synthetic: true }, opt(s));
    ensure(u, 404, 'RESOURCE_NOT_FOUND');
    return dto('Member', { ...m, name: u.name });
  };
  const get = async (n, filter, s) => {
    const r = await c(n).findOne(filter, opt(s));
    ensure(r, 404, 'RESOURCE_NOT_FOUND');
    return r;
  };
  function version(req) {
    const m = req.get('If-Match');
    ensure(m && /^"[1-9][0-9]{0,9}"$/.test(m), 400, 'INVALID_REQUEST');
    return Number(m.slice(1, -1));
  }
  function expected(req, row) {
    ensure(row.version === version(req), 409, 'VERSION_CONFLICT');
  }
  function idem(req) {
    const k = req.get('Idempotency-Key');
    ensure(k && uuid.test(k), 400, 'INVALID_REQUEST');
    return k;
  }
  const requestHash = (req) =>
    hash(
      JSON.stringify(
        canonical({
          params: req.params,
          body: req.body ?? null,
          version: req.get('If-Match') ?? null,
        }),
      ),
    );
  async function fenceUser(a, s) {
    const r = await c('users').updateOne(
      { _id: a.userId, sessionEpoch: a.epoch, disabledAt: null },
      { $inc: { onboardingFence: 1 } },
      opt(s),
    );
    ensure(r.matchedCount === 1, 401, 'SESSION_REVOKED');
  }
  async function adminScope(a, g, s, write = false) {
    const z = await scope(a, g, s, write);
    ensure(z.member.role === admin, 403, 'INSUFFICIENT_GROUP_ROLE');
    if (write) ensure(recent(await sessionCheck(a, s)), 403, 'MFA_REQUIRED');
    return z;
  }
  async function event(s, a, req, g, type, aggregate, resource, version, metadata = {}) {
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
  async function changed(n, row, patch, s, extra = {}) {
    const next = await c(n).findOneAndUpdate(
      { _id: row._id, version: row.version, ...extra },
      { $set: { ...patch, updatedAt: new Date() }, $inc: { version: 1 } },
      { ...opt(s), returnDocument: 'after' },
    );
    ensure(next, 409, 'VERSION_CONFLICT');
    return next;
  }
  async function listMembers(g, s) {
    return c('group_memberships')
      .find({ groupId: g, removedAt: null }, opt(s))
      .limit(101)
      .toArray();
  }
  async function bumpGroup(g, s) {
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
    return r;
  }
  async function notify(s, g, u, task, assignmentVersion) {
    const now = new Date(),
      dedupeKey = 'unassigned:' + task + ':' + assignmentVersion;
    await c('notifications').updateOne(
      { userId: u, dedupeKey },
      {
        $setOnInsert: {
          groupId: g,
          type: 'TASK_UNASSIGNED',
          sourceId: task,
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
  async function unassign(s, a, req, g, u) {
    const open = {
      groupId: g,
      assigneeId: u,
      executionStatus: { $nin: ['COMPLETED', 'CANCELLED'] },
    };
    const tasks = await c('tasks').find(open, opt(s)).limit(501).toArray();
    ensure(tasks.length <= 500, 503, 'DEPENDENCY_UNAVAILABLE');
    const admins = await c('group_memberships')
      .find({ groupId: g, role: admin, removedAt: null }, opt(s))
      .toArray();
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
      const targets = new Map(admins.map((m) => [String(m.userId), m.userId]));
      if (t.createdBy) targets.set(String(t.createdBy), t.createdBy);
      for (const [uid, who] of targets)
        if (
          uid !== String(u) &&
          (await c('group_memberships').findOne(
            { groupId: g, userId: who, removedAt: null },
            opt(s),
          ))
        )
          await notify(s, g, who, t._id, next);
    }
  }
  async function recordMember(s, a, req, g, m, type) {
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
  async function addMember(s, a, req, g, invite, user) {
    // Account fence coordinates membership eligibility with group creation and other grants.
    const u = await c('users').findOne(
      { _id: user, synthetic: true, emailVerifiedAt: { $type: 'date' }, disabledAt: null },
      opt(s),
    );
    ensure(u, 404, 'RESOURCE_NOT_FOUND');
    await c('users').updateOne({ _id: u._id }, { $inc: { onboardingFence: 1 } }, opt(s));
    const previous = await c('group_memberships').findOne({ groupId: g._id, userId: user }, opt(s));
    ensure(!previous || previous.removedAt, 409, 'DUPLICATE_MEMBER');
    membershipChange(await listMembers(g._id, s), previous, invite.role);
    const now = new Date();
    let m;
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
  async function consume(s, invite) {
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
  }) {
    api[method](route, async (req, res) => {
      if (body) input(contract, method, req.body);
      const a = await auth(req),
        g = oid(req.params.groupId),
        k = idem(req),
        h = requestHash(req);
      const result = await tx(async (s) => {
        const z = adminOnly ? await adminScope(a, g, s, true) : await scope(a, g, s, true);
        const q = { userId: a.userId, groupId: g, operation, key: k },
          prior = await c('idempotency_records').findOne(q, opt(s));
        if (prior) {
          ensure(prior.requestHash === h, 409, 'IDEMPOTENCY_KEY_REUSED');
          return replay ? replay(prior, z, a, s, req) : null;
        }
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
      if (status === 204) res.status(204).end();
      else res.status(status).json(result);
    });
  }
  function signedCursor(g, a, collection, last) {
    const p = Buffer.from(
      JSON.stringify({ g: String(g), u: String(a.userId), collection, last: String(last) }),
    ).toString('base64url');
    return p + '.' + createHmac('sha256', key()).update(p).digest('base64url');
  }
  function decodeCursor(raw, g, a, n) {
    try {
      ensure(typeof raw === 'string' && raw.length <= 2000, 400, 'INVALID_CURSOR');
      const [p, sig, extra] = raw.split('.');
      const actual = createHmac('sha256', key()).update(p).digest('base64url');
      ensure(
        !extra &&
          sig &&
          sig.length === actual.length &&
          timingSafeEqual(Buffer.from(sig), Buffer.from(actual)),
        400,
        'INVALID_CURSOR',
      );
      const x = JSON.parse(Buffer.from(p, 'base64url').toString());
      ensure(
        x.g === String(g) && x.u === String(a.userId) && x.collection === n,
        400,
        'INVALID_CURSOR',
      );
      return oid(x.last);
    } catch {
      throw new Fault(400, 'INVALID_CURSOR');
    }
  }
  for (const [path, n, schema, project] of [
    ['invites', 'group_invites', 'InvitePage', inviteDto],
    ['redemptions', 'invite_redemptions', 'AdminRedemptionPage', (r) => dto('Redemption', r)],
  ]) {
    api.get('/groups/:groupId/' + path, async (req, res) => {
      const a = await auth(req),
        g = oid(req.params.groupId),
        limit = req.query.limit === undefined ? 20 : Number(req.query.limit);
      ensure(Number.isInteger(limit) && limit >= 1 && limit <= 100, 400, 'INVALID_REQUEST');
      res.json(
        await tx(async (s) => {
          await adminScope(a, g, s);
          const filter = { groupId: g };
          if (req.query.cursor) filter._id = { $lt: decodeCursor(req.query.cursor, g, a, n) };
          const rows = await c(n)
              .find(filter, opt(s))
              .sort({ _id: -1 })
              .limit(limit + 1)
              .toArray(),
            page = rows.slice(0, limit);
          let items = page.map((i) => (n === 'group_invites' ? inviteDto(i, a) : project(i)));
          if (n === 'invite_redemptions') {
            const ids = page.filter((r) => r.status === 'PENDING_APPROVAL').map((r) => r.userId);
            const users = await c('users')
              .find(
                {
                  _id: { $in: ids },
                  synthetic: true,
                  emailVerifiedAt: { $type: 'date' },
                  disabledAt: null,
                },
                { ...opt(s), projection: { name: 1, emailNormalized: 1 } },
              )
              .toArray();
            const byId = new Map(users.map((u) => [String(u._id), u]));
            items = items.map((r) => {
              const u = r.status === 'PENDING_APPROVAL' ? byId.get(r.userId) : null;
              return { ...r, name: u?.name ?? null, email: u?.emailNormalized ?? null };
            });
          }
          return output(schema, {
            items,
            nextCursor: rows.length > limit ? signedCursor(g, a, n, page.at(-1)._id) : null,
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
        return groupDto(z.group, z.member).emergencyContacts;
      }),
    );
  });
  const editReplay = (_p, z) => {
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
      const b = req.body,
        patch = {};
      if (b.name !== undefined) {
        ensure(b.name.trim(), 422, 'VALIDATION_FAILED');
        patch.name = b.name.trim();
      }
      if (b.timezone !== undefined) {
        ensure(DateTime.now().setZone(b.timezone).isValid, 422, 'VALIDATION_FAILED');
        patch.timezone = b.timezone;
      }
      if (b.recipient) {
        ensure(
          Object.keys(b.recipient).every((k) => k !== 'verifiedAt') && b.recipient.name.trim(),
          422,
          'SYNTHETIC_DATA_ONLY',
        );
        patch.recipient = {
          ...z.group.recipient,
          ...b.recipient,
          name: b.recipient.name.trim(),
          verifiedAt: null,
        };
      }
      if (b.preferredHospital !== undefined) patch.preferredHospital = b.preferredHospital;
      if (b.insurance !== undefined) {
        ensure(
          !b.insurance?.tpaPhone || /^\+120255501\d{2}$/.test(b.insurance.tpaPhone),
          422,
          'SYNTHETIC_PHONE_REQUIRED',
        );
        patch.insurance = b.insurance;
      }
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
      contactsInput(req.body.contacts);
      const existing = new Map(z.group.emergencyContacts.map((x) => [String(x.id), x]));
      const contacts = req.body.contacts
        .map((x) => {
          ensure(!x.id || existing.has(x.id.toLowerCase()), 422, 'VALIDATION_FAILED');
          const before = x.id ? existing.get(x.id.toLowerCase()) : null;
          const next = { ...x, id: x.id ? oid(x.id) : id(), name: x.name.trim() };
          return { ...next, ...retainContactConfirmation(before, next) };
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
      contactsInput([{ ...details, id: String(details.id) }]);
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
      const b = req.body,
        now = new Date();
      ensure(b.relationLabel.trim(), 422, 'VALIDATION_FAILED');
      ensure(
        (await c('group_invites').countDocuments(
          { groupId: z.group._id, status: 'PENDING', expiresAt: { $gt: now } },
          opt(s),
        )) < 20,
        422,
        'GROUP_CAPACITY_REACHED',
      );
      ensure(b.maxUses === 1 || !b.intendedIdentifier, 422, 'VALIDATION_FAILED');
      const token = secret(),
        i = {
          _id: id(),
          groupId: z.group._id,
          tokenHash: hash(token),
          role: b.role,
          relationLabel: b.relationLabel.trim(),
          maxUses: b.maxUses,
          usedCount: 0,
          status: 'PENDING',
          expiresAt: new Date(+now + 3 * day),
          purgeAfter: new Date(+now + 33 * day),
          invitedBy: a.userId,
          version: 1,
          createdAt: now,
          updatedAt: now,
          ...(b.maxUses === 1
            ? { intendedIdentifierHash: keyedHash(key(), identifier(b.intendedIdentifier)) }
            : {}),
        };
      i.tokenEncrypted = protectInvite(token, i, key());
      await c('group_invites').insertOne(i, opt(s));
      await event(s, a, req, i.groupId, 'INVITE_UPDATED', 'INVITE', i._id, i.version);
      return {
        body: output('InviteCreated', { invite: inviteDto(i, a), token }),
        ref: i._id,
        version: 1,
      };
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
      const token = req.body.token;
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
      token = req.body.token;
    ensure(/^[A-Za-z0-9_-]{43}$/.test(token), 404, 'INVITE_NOT_FOUND');
    const window = Math.floor(Date.now() / 600000),
      attempt = await c('auth_attempts').findOneAndUpdate(
        { _id: keyedHash(key(), 'invite:' + a.userId + ':' + window) },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((window + 2) * 600000) } },
        { upsert: true, returnDocument: 'after' },
      );
    ensure(attempt.count <= 15, 429, 'RATE_LIMITED');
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
        { _id: a.userId, synthetic: true, emailVerifiedAt: { $type: 'date' }, disabledAt: null },
        opt(s),
      );
      ensure(u, 401, 'INVALID_CREDENTIALS');
      if (i.maxUses === 1)
        ensure(
          i.intendedIdentifierHash === keyedHash(key(), u.emailNormalized),
          404,
          'INVITE_NOT_FOUND',
        );
      const g = await c('care_groups').findOne(
        { _id: i.groupId, status: 'ACTIVE', synthetic: true },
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
      const direct = i.maxUses === 1;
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
      if (req.body.approve) {
        ensure(inviteStatus(i) !== 'EXPIRED', 410, 'INVITE_EXPIRED');
        await addMember(s, a, req, z.group, i, r.userId);
        await consume(s, i);
      }
      const next = await changed(
        'invite_redemptions',
        r,
        {
          status: req.body.approve ? 'APPROVED' : 'REJECTED',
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
        req.body.approve ? i.version + 1 : i.version,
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
      const role = req.body.role ?? m.role;
      ensure(role !== admin || m.role === admin, 422, 'INVALID_TRANSITION');
      if (same(m.userId, a.userId)) ensure(role === admin, 422, 'INVALID_TRANSITION'); // use another admin to downgrade, or leave.
      const label = req.body.relationLabel ?? m.relationLabel;
      ensure(label.trim(), 422, 'VALIDATION_FAILED');
      membershipChange(await listMembers(z.group._id, s), m, role);
      await c('users').updateOne({ _id: m.userId }, { $inc: { onboardingFence: 1 } }, opt(s));
      const next = await changed('group_memberships', m, { role, relationLabel: label.trim() }, s);
      if (!eligible(role)) await unassign(s, a, req, z.group._id, m.userId);
      await recordMember(s, a, req, z.group, next, 'MEMBER_ROLE_CHANGED');
      return { body: await memberDto(next, s), ref: m._id, version: next.version };
    },
  });
  async function remove(z, a, s, req, who) {
    const m = await get(
      'group_memberships',
      { groupId: z.group._id, userId: who, removedAt: null },
      s,
    );
    expected(req, m);
    membershipChange(await listMembers(z.group._id, s), m, null);
    await c('users').updateOne({ _id: who }, { $inc: { onboardingFence: 1 } }, opt(s));
    const next = await changed('group_memberships', m, { removedAt: new Date() }, s);
    await unassign(s, a, req, z.group._id, who);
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
        { groupId: z.group._id, userId: oid(req.body.userId), removedAt: null },
        s,
      );
      ensure(m.role === family, 422, 'INVALID_TRANSITION');
      const u = await get('users', { _id: m.userId, synthetic: true, disabledAt: null }, s);
      ensure(u.mfaEnabled, 422, 'MFA_REQUIRED');
      const next = await changed('group_memberships', m, { role: admin }, s),
        g = await recordMember(s, a, req, z.group, next, 'MEMBER_ROLE_CHANGED');
      return { body: groupDto(g, z.member), ref: m._id, version: g.version };
    },
  });
}
