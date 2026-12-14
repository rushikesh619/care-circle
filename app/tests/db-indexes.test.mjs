import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDatabaseIndexes } from '../server/db.mts';

function fakeDatabase() {
  const state = new Map();
  const calls = [];
  const db = {
    listCollections: () => ({ toArray: async () => [...state.keys()].map((name) => ({ name })) }),
    collection: (name) => ({
      indexes: async () => state.get(name) ?? [],
      async createIndex(key, options) {
        calls.push(name);
        if (!state.has(name)) state.set(name, []);
        state.get(name).push({ key, ...options });
      },
    }),
  };
  return { db, calls, state };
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
