// Local synthetic fixture only. Never execute against real care data.
import { realFlow } from './app-env.mts';
import { connect } from './db.mts';
import mongoose from 'mongoose';
import { loadKeyring, signAccessToken } from './keys.mts';
if (realFlow()) throw new Error('The seed fixture runs only with APP_ENV=dev.');
const ring = loadKeyring();
const db = await connect(),
  id = () => new mongoose.Types.ObjectId(),
  now = new Date();
const admin = id(),
  user = id(),
  sid = id(),
  group = id(),
  consent = id(),
  med = id(),
  task = id(),
  check = id(),
  dose = id();
const common = { createdAt: now, updatedAt: now, version: 1, createdBy: user };
await db.collection('users').insertOne({
  _id: user,
  synthetic: true,
  name: 'Synthetic caregiver',
  timezone: 'Asia/Kolkata',
  emailVerifiedAt: now,
  sessionEpoch: 1,
  ...common,
});
await db.collection('users').insertOne({
  _id: admin,
  synthetic: true,
  name: 'Synthetic administrator',
  timezone: 'Asia/Kolkata',
  emailVerifiedAt: now,
  sessionEpoch: 1,
  ...common,
});
await db
  .collection('sessions')
  .insertOne({ _id: sid, userId: user, expiresAt: new Date(+now + 900000), createdAt: now });
await db.collection('consent_records').insertOne({
  _id: consent,
  groupId: group,
  authorityType: 'SYNTHETIC_ONLY',
  noticeVersion: 'test',
  recordedAt: now,
  recordedBy: user,
});
await db.collection('care_groups').insertOne({
  _id: group,
  synthetic: true,
  name: 'Sample care circle',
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
  activeMemberCount: 2,
  consentId: consent,
  ...common,
});
await db.collection('group_memberships').insertOne({
  _id: id(),
  groupId: group,
  userId: user,
  role: 'CAREGIVER',
  relationLabel: 'Synthetic test member',
  joinedAt: now,
  ...common,
});
await db.collection('group_memberships').insertOne({
  _id: id(),
  groupId: group,
  userId: admin,
  role: 'PRIMARY_ADMIN',
  relationLabel: 'Synthetic test administrator',
  joinedAt: now,
  ...common,
});
await db.collection('tasks').insertOne({
  _id: task,
  groupId: group,
  type: 'ERRAND',
  title: 'Synthetic handover',
  scheduledAt: now,
  assigneeId: user,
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
  name: 'Synthetic regimen — not a prescription',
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
  medicationName: 'Synthetic regimen — not a prescription',
  dosage: 'Example only',
  instructions: 'No medication instructions',
  ...common,
});
const token = await signAccessToken(ring, {
  sub: user.toHexString(),
  sid: sid.toHexString(),
  epoch: 1,
});
console.log(
  'One-time local test session (15 minutes). Paste into staging UI, never commit or share:\n' +
    token,
);
await mongoose.disconnect();
