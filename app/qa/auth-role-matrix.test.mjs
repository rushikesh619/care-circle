import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { input, output } from '../server/contracts.mts';
import { baseUrl, fixture, qaDatabase, expectedDatabase } from './fixtures.mjs';

const rest = JSON.parse(readFileSync(new URL('../../contracts/openapi.json', import.meta.url)));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const mutationBodies = {
  post_auth_mfa_confirm: {
    enrollmentId: '000000000000000000000000',
    code: 'aaaaaa',
  },
  post_groups: {
    name: 'a',
    timezone: 'Asia/Kolkata',
    recipient: {
      name: 'a',
    },
    consent: {
      authorityType: 'SELF',
      noticeVersion: 'a',
      scope: 'a',
    },
  },
  patch_groups_groupId: {
    name: 'a',
  },
  put_groups_groupId_emergency_contacts: {
    contacts: [],
  },
  post_groups_groupId_invites: {
    role: 'FAMILY_MEMBER',
    relationLabel: 'a',
    maxUses: 2,
  },
  post_invites_accept: {
    token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  },
  post_groups_groupId_redemptions_redemptionId_decision: {
    approve: false,
  },
  patch_groups_groupId_members_userId: {
    role: 'PRIMARY_ADMIN',
  },
  post_groups_groupId_transfer_admin: {
    userId: '000000000000000000000000',
  },
  post_groups_groupId_tasks: {
    type: 'APPOINTMENT',
    title: 'a',
    scheduledAt: '2026-01-01T08:00:00Z',
    requiresDocumentUpload: false,
  },
  patch_tasks_taskId: {
    type: 'APPOINTMENT',
  },
  patch_tasks_taskId_assign: {
    assigneeId: '000000000000000000000000',
  },
  post_tasks_taskId_respond: {
    assignmentVersion: 1,
    action: 'ACCEPT',
  },
  put_account_notification_preferences: { emailEnabled: true, emailScope: 'ALL' },
  put_account_picture: { image: 'AAAA' },
  patch_tasks_taskId_checklist: {
    assignmentVersion: 1,
    items: [{ id: '000000000000000000000001', isDone: true }],
    clientOccurredAt: '2026-01-01T08:00:00Z',
  },
  patch_tasks_taskId_checklist_itemId: {
    assignmentVersion: 1,
    isDone: false,
    clientOccurredAt: '2026-01-01T08:00:00Z',
  },
  post_tasks_taskId_notes: {
    assignmentVersion: 1,
    text: 'a',
    clientOccurredAt: '2026-01-01T08:00:00Z',
  },
  post_tasks_taskId_complete: {
    assignmentVersion: 1,
    summaryNote: 'aaaaaaaa',
    uploadedDocIds: [],
  },
  post_tasks_taskId_cancel: {
    reason: 'a',
  },
  post_tasks_taskId_correct: {
    assignmentVersion: 1,
    summaryNote: 'aaaaaaaa',
    uploadedDocIds: [],
    reason: 'a',
  },
  post_groups_groupId_medications: {
    name: 'a',
    dosage: 'a',
    instructions: 'a',
    source: 'a',
    startAt: '2026-01-01T08:00:00Z',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['08:00'],
  },
  patch_medications_medId: {
    name: 'a',
    dosage: 'a',
    instructions: 'a',
    source: 'a',
    startAt: '2026-01-01T08:00:00Z',
    frequencyType: 'FIXED_TIMES',
    fixedTimes: ['08:00'],
  },
  patch_medications_medId_stop: {
    reason: 'a',
  },
  post_medications_medId_prn_logs: {
    actedAt: '2026-01-01T08:00:00Z',
    warningAcknowledged: false,
  },
  post_medication_logs_logId_ack: {
    status: 'TAKEN',
    actedAt: '2026-01-01T08:00:00Z',
  },
  post_medication_logs_logId_correct: {
    status: 'TAKEN',
    actedAt: '2026-01-01T08:00:00Z',
    reason: 'a',
  },
  post_groups_groupId_documents_presign_upload: {
    fileName: 'a',
    mimeType: 'application/pdf',
    sizeBytes: 1,
    checksum: '0000000000000000000000000000000000000000000000000000000000000000',
  },
  post_groups_groupId_documents: {
    uploadId: '000000000000000000000000',
    title: 'a',
    category: 'PRESCRIPTION',
    documentDate: '2026-01-01',
  },
  patch_documents_docId_sharing: {
    sharedWithCaregivers: false,
  },
  post_groups_groupId_emergency_notes: {
    text: 'a',
  },
  post_devices: {
    token: 'a',
    platform: 'WEB',
  },
  post_privacy_requests: {
    type: 'ACCESS',
  },
  post_auth_mfa_step_up: {
    code: '000000',
  },
  post_groups_groupId_invites_inviteId_remember: {
    token: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  },
  post_groups_groupId_place_search_suggestions: {
    query: 'aaa',
    sessionToken: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  },
  post_groups_groupId_place_search_details: {
    placeId: 'a',
    sessionToken: '6f9619ff-8b86-4d11-b42d-00c04fc964ff',
  },
  post_groups_groupId_place_search_link: {
    url: 'https://maps.google.com/?q=20,73',
  },
  post_groups_groupId_saved_places: {
    name: 'a',
  },
  patch_saved_places_savedPlaceId: {
    name: 'a',
  },
};
let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, expectedDatabase());
});
after(async () => {
  await mongoose.disconnect();
});

async function request(path, { method = 'GET', token, body, cookie } = {}) {
  const response = await fetch(baseUrl() + '/api/v2' + path, {
    method,
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      Origin: baseUrl(),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(method !== 'GET' ? { 'Idempotency-Key': randomUUID(), 'If-Match': '"1"' } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = response.status === 204 ? null : await response.json();
  if (response.status >= 400) output('Error', data);
  return { status: response.status, data };
}
function deny(result, status, code) {
  assert.equal(result.status, status);
  if (code) assert.equal(result.data.error.code, code);
  assert.deepEqual(Object.keys(result.data), ['error']);
}
const protectedWrites = [];
// Device registration/deletion are specified but not mounted in the synthetic API yet.
// Test their explicit fail-closed behavior without counting them as authenticated endpoints.
const pendingWrites = new Set(['post_devices', 'delete_devices_deviceId']);
for (const [path, methods] of Object.entries(rest.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    if (!['post', 'patch', 'put', 'delete'].includes(method)) continue;
    if (!(op.security ?? rest.security).some((s) => Object.hasOwn(s, 'bearerAuth'))) continue;
    protectedWrites.push(op.operationId);
    if (pendingWrites.has(op.operationId)) continue;
    test('QA-AUTH-WRITE ' + op.operationId + ' rejects missing and invalid bearer', async () => {
      const schema = op.requestBody?.content?.['application/json']?.schema;
      const body = mutationBodies[op.operationId];
      if (schema) {
        assert.ok(Object.hasOwn(mutationBodies, op.operationId), 'Missing valid request fixture');
        input(path, method, body);
      } else assert.equal(body, undefined);
      const concrete = path.replace(/\{[^}]+\}/g, '000000000000000000000001');
      for (const token of [undefined, 'invalid']) {
        deny(
          await request(concrete, { method: method.toUpperCase(), token, body }),
          401,
          'INVALID_TOKEN',
        );
      }
    });
  }
}
test('QA-AUTH-INVENTORY every protected mutation has an explicit authentication case', () => {
  // 48 + PATCH /tasks/{taskId}/checklist (batch save) + PUT /account/notification-preferences
  // + the four writes added up to REST 2.19.0 + POST /notifications/read-all (REST 2.20.0)
  // + PUT and DELETE /account/picture (REST 2.26.0)
  // + POST place-search/suggestions and /details (REST 2.27.0)
  // + POST saved-places, PATCH /saved-places/{id} and POST …/remove (REST 2.29.0)
  // + POST place-search/link (REST 2.31.0).
  assert.equal(protectedWrites.length, 63);
  for (const id of Object.keys(mutationBodies)) assert.ok(protectedWrites.includes(id));
});
test('QA-AUTH-PENDING devices remain unavailable until delivery integration is implemented', async () => {
  const f = await fixture(db);
  // Device registration is deliberately absent from the pilot build: 501, never a 503 outage.
  for (const token of [undefined, 'invalid', f.actors.admin.token]) {
    deny(
      await request('/devices', { method: 'POST', token, body: mutationBodies.post_devices }),
      501,
      'NOT_IMPLEMENTED',
    );
    deny(
      await request('/devices/000000000000000000000001', { method: 'DELETE', token }),
      501,
      'NOT_IMPLEMENTED',
    );
  }
});
test('QA-AUTH-REFRESH missing, malformed and unknown refresh cookies fail closed', async () => {
  for (const cookie of [undefined, 'cc_refresh_token=invalid']) {
    deny(await request('/auth/refresh', { method: 'POST', cookie }), 401, 'INVALID_TOKEN');
  }
  deny(
    await request('/auth/refresh', {
      method: 'POST',
      cookie: 'cc_refresh_token=' + 'A'.repeat(43),
    }),
    401,
    'SESSION_REVOKED',
  );
});
const readers = ['admin', 'family', 'caregiver', 'recipient'];
const readMatrix = [
  ['/groups/{groupId}', readers],
  ['/groups/{groupId}/members', readers],
  ['/groups/{groupId}/emergency-contacts', readers],
  ['/groups/{groupId}/invites', ['admin']],
  ['/groups/{groupId}/redemptions', ['admin']],
  ['/groups/{groupId}/tasks', readers],
  ['/tasks/{taskId}', readers],
  ['/tasks/{taskId}/notes', readers],
  ['/groups/{groupId}/medications', readers],
  ['/medications/{medId}', readers],
  ['/groups/{groupId}/medication-logs', readers],
  ['/groups/{groupId}/planned-doses?date=2027-01-15', readers],
  ['/groups/{groupId}/documents', readers],
  ['/groups/{groupId}/timeline', readers],
  ['/groups/{groupId}/audit-logs', ['admin', 'family']],
  ['/groups/{groupId}/snapshot', readers],
  ['/groups/{groupId}/vault-status', readers],
  ['/groups/{groupId}/sync-status', readers],
];
test('QA-RBAC-READ role matrix, cross-group isolation and membership revocation', async (t) => {
  const f = await fixture(db),
    other = await fixture(db);
  const recipient = f.actors.outsider;
  await db.collection('group_memberships').insertOne({
    groupId: f.group,
    userId: recipient.userId,
    role: 'CARE_RECIPIENT',
    relationLabel: 'Synthetic recipient',
    joinedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  });
  await db
    .collection('care_groups')
    .updateOne({ _id: f.group }, { $inc: { activeMemberCount: 1 } });
  const actors = { ...f.actors, recipient };
  const parameters = { groupId: f.group, taskId: f.task, medId: f.med };
  for (const [path, allowed] of readMatrix) {
    await t.test(rest.paths[path.split('?')[0]].get.operationId, async () => {
      const concrete = path.replace(/\{([^}]+)\}/g, (_m, k) => String(parameters[k]));
      const schema =
        rest.paths[path.split('?')[0]].get.responses['200'].content['application/json'].schema;
      const validate = ajv.compile({ ...schema, components: rest.components });
      for (const role of readers) {
        const result = await request(concrete, { token: actors[role].token });
        if (allowed.includes(role)) {
          assert.equal(result.status, 200, role);
          assert.ok(validate(result.data), ajv.errorsText(validate.errors));
        } else deny(result, 403);
      }
      deny(await request(concrete, { token: other.actors.admin.token }), 403);
    });
  }
  await db
    .collection('group_memberships')
    .updateOne(
      { groupId: f.group, userId: recipient.userId },
      { $set: { removedAt: new Date() }, $inc: { version: 1 } },
    );
  await db
    .collection('care_groups')
    .updateOne({ _id: f.group }, { $inc: { activeMemberCount: -1, membershipVersion: 1 } });
  for (const [path] of readMatrix) {
    const concrete = path.replace(/\{([^}]+)\}/g, (_m, k) => String(parameters[k]));
    deny(await request(concrete, { token: recipient.token }), 403);
  }
});
