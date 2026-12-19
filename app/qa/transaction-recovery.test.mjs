import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { baseUrl, fixture, qaDatabase, expectedDatabase } from './fixtures.mjs';
import { output } from '../server/contracts.mts';
import { checkpoint } from './evidence-checkpoint.mjs';

let db;
before(async () => {
  db = await qaDatabase();
  assert.equal(db.databaseName, expectedDatabase());
});
after(async () => {
  await mongoose.disconnect();
});

for (const collection of ['dose_history', 'audit_logs', 'outbox_events', 'idempotency_records']) {
  test('QA-TX-' + collection + ' failure rolls back dose and permits retry', async () => {
    const f = await fixture(db);
    const info = await db.listCollections({ name: collection }).next();
    assert.ok(info);
    const previous = info.options ?? {};
    const key = randomUUID();
    const body = JSON.stringify({ status: 'TAKEN', actedAt: new Date().toISOString() });
    const ack = async () => {
      const response = await fetch(baseUrl() + '/api/v2/medication-logs/' + f.dose + '/ack', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
        headers: {
          Origin: baseUrl(),
          Authorization: 'Bearer ' + f.actors.caregiver.token,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
          'If-Match': '"1"',
        },
        body,
      });
      const data = await response.json();
      output(response.ok ? 'Dose' : 'Error', data);
      return { status: response.status, data };
    };
    const beforeGroup = await db.collection('care_groups').findOne({ _id: f.group });
    await db.command({
      collMod: collection,
      validator: { groupId: { $ne: f.group } },
      validationAction: 'error',
      validationLevel: 'strict',
    });
    try {
      assert.equal((await ack()).status, 503);
      const row = await db.collection('medication_logs').findOne({ _id: f.dose });
      assert.equal(row.status, 'SCHEDULED');
      assert.equal(row.version, 1);
      const group = await db.collection('care_groups').findOne({ _id: f.group });
      assert.equal(group.authFence, beforeGroup.authFence);
      for (const name of ['dose_history', 'audit_logs', 'outbox_events', 'idempotency_records']) {
        assert.equal(await db.collection(name).countDocuments({ groupId: f.group }), 0);
      }
      await checkpoint(db, 'dose-' + collection.replaceAll('_', '-') + '-rollback', f.group, [
        'medication_logs',
        'dose_history',
        'audit_logs',
        'outbox_events',
      ]);
    } finally {
      await db.command({
        collMod: collection,
        validator: previous.validator ?? {},
        validationAction: previous.validationAction ?? 'error',
        validationLevel: previous.validationLevel ?? 'strict',
      });
    }
    assert.equal((await ack()).status, 200);
    assert.equal((await ack()).status, 200);
    for (const name of ['dose_history', 'audit_logs', 'outbox_events', 'idempotency_records']) {
      assert.equal(await db.collection(name).countDocuments({ groupId: f.group }), 1);
    }
    await checkpoint(db, 'dose-' + collection.replaceAll('_', '-') + '-recovered', f.group, [
      'medication_logs',
      'dose_history',
      'audit_logs',
      'outbox_events',
    ]);
  });
}

test('QA-DR-01 scoped BSON backup restores synthetic records in a separate database', async (t) => {
  const f = await fixture(db);
  const backupDir = mkdtempSync(join(tmpdir(), 'carecircle-qa-backup-'));
  const name =
    process.env.QA_INFRA_MODE === 'real' ? 'carecircle_qa_restore' : db.databaseName + '_restore';
  const restored = mongoose.connection.getClient().db(name);
  const started = performance.now();
  const collections = [
    'care_groups',
    'consent_records',
    'group_memberships',
    'tasks',
    'medications',
    'medication_logs',
  ];
  const { BSON } = mongoose.mongo;
  try {
    for (const name of collections) {
      const filter = name === 'care_groups' ? { _id: f.group } : { groupId: f.group };
      const rows = await db.collection(name).find(filter).sort({ _id: 1 }).toArray();
      assert.ok(rows.length > 0);
      const path = join(backupDir, name + '.bson');
      writeFileSync(path, BSON.serialize({ rows }), { mode: 0o600 });
      const backup = BSON.deserialize(readFileSync(path));
      await restored.collection(name).insertMany(backup.rows);
      const restoredRows = await restored.collection(name).find(filter).sort({ _id: 1 }).toArray();
      assert.deepEqual(restoredRows, rows);
    }
    t.diagnostic('SCOPED_RESTORE_MS ' + Math.round(performance.now() - started));
  } finally {
    try {
      if (process.env.QA_INFRA_MODE !== 'real') await restored.dropDatabase();
    } finally {
      rmSync(backupDir, { recursive: true, force: true });
    }
  }
});
