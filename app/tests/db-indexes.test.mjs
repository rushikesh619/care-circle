import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDatabaseIndexes } from '../server/db.mts';

function fakeDatabase(collections = []) {
  const state = new Map(collections.map((name) => [name, []]));
  const calls = [],
    backfills = [],
    dropped = [];
  const db = {
    listCollections: () => ({ toArray: async () => [...state.keys()].map((name) => ({ name })) }),
    collection: (name) => ({
      indexes: async () => state.get(name) ?? [],
      async createIndex(key, options) {
        calls.push(name);
        if (!state.has(name)) state.set(name, []);
        state.get(name).push({ name: Object.keys(key).join('_'), key, ...options });
      },
      async dropIndex(indexName) {
        dropped.push(name + '.' + indexName);
        state.set(
          name,
          (state.get(name) ?? []).filter((index) => index.name !== indexName),
        );
      },
      async updateMany(filter, update) {
        backfills.push({ name, filter, update });
        return { matchedCount: 0, modifiedCount: 0 };
      },
    }),
  };
  return { db, calls, state, backfills, dropped };
}

test('persistent index setup creates missing indexes once and verifies existing indexes read-only', async () => {
  const { db, calls } = fakeDatabase();
  await assert.rejects(ensureDatabaseIndexes(db, false), /Missing or incompatible/);
  assert.equal(calls.length, 0);
  await ensureDatabaseIndexes(db);
  const provisioned = calls.length;
  assert.ok(provisioned > 0);
  await ensureDatabaseIndexes(db);
  await ensureDatabaseIndexes(db, false);
  assert.equal(calls.length, provisioned);
});

test('incompatible index definitions fail without destructive repair', async () => {
  const { db, calls, state } = fakeDatabase();
  await ensureDatabaseIndexes(db);
  const count = calls.length;
  state.get('users')[0].unique = false;
  await assert.rejects(ensureDatabaseIndexes(db), /Missing or incompatible/);
  assert.equal(calls.length, count);
});

test('unique indexes ignore soft-deleted documents; other indexes are untouched', async () => {
  const { db, state } = fakeDatabase();
  await ensureDatabaseIndexes(db);
  const all = [...state.values()].flat();
  const unique = all.filter((index) => index.unique);
  assert.ok(unique.length >= 15);
  for (const index of unique) assert.equal(index.partialFilterExpression.isDeleted, false);
  for (const index of all.filter((index) => !index.unique))
    assert.equal(index.partialFilterExpression, undefined);
  const users = state.get('users').find((index) => 'emailNormalized' in index.key);
  assert.deepEqual(users.partialFilterExpression, {
    emailNormalized: { $type: 'string' },
    isDeleted: false,
  });
  const recipient = state
    .get('group_memberships')
    .find((index) => index.partialFilterExpression?.role === 'CARE_RECIPIENT');
  assert.deepEqual(recipient.partialFilterExpression, {
    role: 'CARE_RECIPIENT',
    removedAt: null,
    isDeleted: false,
  });
});

test('startup backfills isDeleted on existing collections, read-only verification does not', async () => {
  const { db, backfills } = fakeDatabase(['users', 'legacy_notes', 'system.views']);
  await assert.rejects(ensureDatabaseIndexes(db, false), /Missing or incompatible/);
  assert.equal(backfills.length, 0);
  await ensureDatabaseIndexes(db);
  assert.deepEqual(backfills.map((b) => b.name).sort(), ['legacy_notes', 'users']);
  for (const b of backfills) {
    assert.deepEqual(b.filter, { isDeleted: { $exists: false } });
    assert.deepEqual(b.update, { $set: { isDeleted: false } });
  }
});

test('a unique index in its pre-soft-delete definition is replaced; anything else still fails', async () => {
  const { db, state, dropped, calls } = fakeDatabase(['users', 'refresh_tokens']);
  state.get('users').push({
    name: 'emailNormalized_1',
    key: { emailNormalized: 1 },
    unique: true,
    partialFilterExpression: { emailNormalized: { $type: 'string' } },
  });
  state.get('refresh_tokens').push({ name: 'tokenHash_1', key: { tokenHash: 1 }, unique: true });
  await ensureDatabaseIndexes(db);
  assert.deepEqual(dropped, ['users.emailNormalized_1', 'refresh_tokens.tokenHash_1']);
  const users = state.get('users').find((index) => 'emailNormalized' in index.key);
  assert.deepEqual(users.partialFilterExpression, {
    emailNormalized: { $type: 'string' },
    isDeleted: false,
  });
  // Idempotent afterwards, including in read-only mode.
  const provisioned = calls.length;
  await ensureDatabaseIndexes(db, false);
  assert.equal(calls.length, provisioned);
  // Read-only mode never migrates.
  const readOnly = fakeDatabase(['users']);
  readOnly.state.get('users').push({
    name: 'emailNormalized_1',
    key: { emailNormalized: 1 },
    unique: true,
    partialFilterExpression: { emailNormalized: { $type: 'string' } },
  });
  await assert.rejects(ensureDatabaseIndexes(readOnly.db, false), /Missing or incompatible/);
  assert.equal(readOnly.dropped.length, 0);
  // A different partial filter is not the previous definition.
  const foreign = fakeDatabase(['users']);
  foreign.state.get('users').push({
    name: 'emailNormalized_1',
    key: { emailNormalized: 1 },
    unique: true,
    partialFilterExpression: { emailNormalized: { $exists: true } },
  });
  await assert.rejects(ensureDatabaseIndexes(foreign.db), /Missing or incompatible/);
  assert.equal(foreign.dropped.length, 0);
});
