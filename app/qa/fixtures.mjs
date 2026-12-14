import { randomBytes } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { SignJWT } from 'jose';
import { connect } from '../server/db.mts';
import { databaseConfig } from '../server/config.mts';
import { passwordHash } from '../server/identity.mts';

export async function qaDatabase() {
  if (process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' || process.env.NODE_ENV !== 'test')
    throw new Error('Integration tests require npm run qa:full; refusing non-QA database.');
  return connect();
}
export function expectedDatabase() {
  return databaseConfig().options.dbName;
}
const id = () => new mongoose.Types.ObjectId();

export async function fixture(db) {
  const now = new Date();
  const group = id(),
    consent = id(),
    task = id(),
    check = id(),
    med = id(),
    dose = id();
  const password = randomBytes(24).toString('hex');
  const encoded = await passwordHash(password);
  const actors = {};
  for (const [label, role] of [
    ['admin', 'PRIMARY_ADMIN'],
    ['caregiver', 'CAREGIVER'],
    ['family', 'FAMILY_MEMBER'],
    ['outsider', null],
  ]) {
    const userId = id(),
      sid = id(),
      email = 'qa-' + userId + '@example.test';
    await db.collection('users').insertOne({
      _id: userId,
      synthetic: true,
      name: 'Fictional ' + label,
      qaRun: process.env.CARE_CIRCLE_QA_RUN,
      timezone: 'Asia/Kolkata',
      emailNormalized: email,
      emailVerifiedAt: now,
      passwordHash: encoded,
      mfaEnabled: false,
      sessionEpoch: 1,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
    await db.collection('sessions').insertOne({
      _id: sid,
      userId,
      expiresAt: new Date(+now + 900000),
      createdAt: now,
      mfaAt: now,
    });
    if (role)
      await db.collection('group_memberships').insertOne({
        _id: id(),
        groupId: group,
        userId,
        role,
        relationLabel: 'Synthetic test',
        joinedAt: now,
        createdAt: now,
        updatedAt: now,
        version: 1,
      });
    const token = await new SignJWT({ sid: String(sid), epoch: 1 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(userId))
      .setIssuer('carecircle-local')
      .setAudience('carecircle-api')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(process.env.JWT_SECRET));
    actors[label] = { userId, sid, token, email, password };
  }
  const common = { createdAt: now, updatedAt: now, version: 1, createdBy: actors.admin.userId };
  await db.collection('consent_records').insertOne({
    _id: consent,
    groupId: group,
    authorityType: 'SYNTHETIC_ONLY',
    noticeVersion: 'test',
    recordedAt: now,
    recordedBy: actors.admin.userId,
  });
  await db.collection('care_groups').insertOne({
    _id: group,
    synthetic: true,
    name: 'Synthetic QA circle',
    qaRun: process.env.CARE_CIRCLE_QA_RUN,
    timezone: 'Asia/Kolkata',
    recipient: {
      name: 'Fictional recipient',
      gender: 'UNKNOWN',
      bloodGroup: 'UNKNOWN',
      allergies: null,
      chronicConditions: null,
    },
    emergencyContacts: [],
    status: 'ACTIVE',
    membershipVersion: 1,
    authFence: 0,
    activeAdminCount: 1,
    activeMemberCount: 3,
    consentId: consent,
    ...common,
  });
  await db.collection('tasks').insertOne({
    _id: task,
    groupId: group,
    type: 'ERRAND',
    title: 'Synthetic QA handover',
    scheduledAt: now,
    assigneeId: actors.caregiver.userId,
    assignmentStatus: 'ACCEPTED',
    executionStatus: 'NOT_STARTED',
    assignmentVersion: 1,
    scheduleVersion: 1,
    requiresDocumentUpload: false,
    prerequisiteDocIds: [],
    checklist: [{ id: check, label: 'Review fictional checklist', isDone: false, modifiedAt: now }],
    ...common,
  });
  await db.collection('medications').insertOne({
    _id: med,
    groupId: group,
    name: 'Synthetic regimen',
    dosage: 'Example only',
    instructions: 'No medication instructions',
    source: 'Synthetic fixture',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['08:00'],
    startAt: now,
    timezone: 'Asia/Kolkata',
    scheduleVersion: 1,
    isActive: true,
    ...common,
  });
  await db.collection('medication_logs').insertOne({
    _id: dose,
    groupId: group,
    medicationId: med,
    scheduleVersion: 1,
    doseType: 'SCHEDULED',
    slotKey: now.toISOString(),
    activeSlot: true,
    scheduledAt: now,
    status: 'SCHEDULED',
    reminderState: 'PENDING',
    medicationName: 'Synthetic regimen',
    dosage: 'Example only',
    instructions: 'No medication instructions',
    ...common,
  });
  if (process.env.QA_INFRA_MODE === 'real' && process.env.QA_REPORT_DIR) {
    appendFileSync(
      join(process.env.QA_REPORT_DIR, 'test-credentials.jsonl'),
      JSON.stringify({
        run: process.env.CARE_CIRCLE_QA_RUN,
        database: db.databaseName,
        group: String(group),
        accounts: Object.entries(actors).map(([role, a]) => ({
          role,
          email: a.email,
          password: a.password,
          userId: String(a.userId),
        })),
      }) + '\n',
      { mode: 0o600 },
    );
  }
  return { group, consent, task, check, med, dose, actors };
}

export function baseUrl() {
  const value = process.env.QA_BASE_URL;
  if (
    process.env.CARE_CIRCLE_STAGE !== 'synthetic-qa' ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(value ?? '')
  )
    throw new Error('Missing isolated QA server.');
  return value;
}
