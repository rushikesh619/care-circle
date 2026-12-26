import test from 'node:test';
import assert from 'node:assert/strict';
import {
  notDeleted,
  softDeleteUpdate,
  stampInsert,
  stampPipeline,
  stampUpdate,
} from '../server/audit-fields.mts';
import {
  ANONYMOUS_ACTOR,
  SYSTEM_ACTOR,
  currentActor,
  runInRequest,
  setActor,
} from '../server/request-context.mts';

test('reads exclude soft-deleted documents unless the caller sets isDeleted', () => {
  assert.deepEqual(notDeleted({ groupId: 'g' }), { groupId: 'g', isDeleted: { $ne: true } });
  assert.deepEqual(notDeleted(undefined), { isDeleted: { $ne: true } });
  assert.deepEqual(notDeleted({ isDeleted: true }), { isDeleted: true });
  const original = { a: 1 };
  notDeleted(original);
  assert.deepEqual(original, { a: 1 }, 'caller filter is not mutated');
});

test('inserts get id, actor and isDeleted; timestamps are left to Mongoose', () => {
  const doc = stampInsert(
    { name: 'x', createdAt: new Date(0), updatedAt: new Date(0) },
    'actor',
    () => 'new-id',
  );
  assert.deepEqual(doc, {
    name: 'x',
    _id: 'new-id',
    createdBy: 'actor',
    updatedBy: 'actor',
    isDeleted: false,
  });
  const domain = stampInsert({ _id: 'keep', createdBy: 'owner' }, 'actor', () => 'unused');
  assert.equal(domain._id, 'keep');
  assert.equal(domain.createdBy, 'owner', 'explicit domain createdBy is kept');
  assert.equal(domain.updatedBy, 'actor');
});

test('updates stamp updatedBy and drop timestamps that Mongoose manages', () => {
  assert.deepEqual(
    stampUpdate({ $set: { a: 1, updatedAt: new Date() }, $inc: { v: 1 } }, 'u', false),
    {
      $set: { a: 1, updatedBy: 'u' },
      $inc: { v: 1 },
    },
  );
  assert.deepEqual(stampUpdate({ $inc: { v: 1 } }, 'u', false), {
    $inc: { v: 1 },
    $set: { updatedBy: 'u' },
  });
  assert.deepEqual(stampUpdate({ $set: { updatedBy: 'explicit' } }, 'u', false), {
    $set: { updatedBy: 'explicit' },
  });
  const original = { $set: { a: 1 } };
  stampUpdate(original, 'u', false);
  assert.deepEqual(original, { $set: { a: 1 } }, 'caller update is not mutated');
});

test('upserts avoid $set/$setOnInsert conflicts and stamp the inserted document', () => {
  const r = stampUpdate(
    { $setOnInsert: { type: 'T', createdAt: new Date(), updatedAt: new Date() } },
    'u',
    true,
  );
  assert.deepEqual(r, {
    $setOnInsert: { type: 'T', createdBy: 'u', isDeleted: false },
    $set: { updatedBy: 'u' },
  });
  const counter = stampUpdate({ $inc: { count: 1 }, $setOnInsert: { expiresAt: 1 } }, 'u', true);
  assert.deepEqual(counter.$setOnInsert, { expiresAt: 1, createdBy: 'u', isDeleted: false });
  const explicit = stampUpdate({ $set: { createdBy: 'c', isDeleted: false } }, 'u', true);
  assert.equal(explicit.$setOnInsert.createdBy, undefined);
  assert.equal(explicit.$setOnInsert.isDeleted, undefined);
  for (const key of Object.keys(r.$setOnInsert))
    assert.equal(Object.hasOwn(r.$set, key), false, 'no path in both operators: ' + key);
});

test('replacement and pipeline updates are refused', () => {
  assert.throws(() => stampUpdate({ a: 1 }, 'u', false), /update operators/);
  assert.throws(() => stampUpdate([{ $set: { a: 1 } }], 'u', false), /not supported/);
});

test('soft delete marks the document, dates it and records the actor', () => {
  const at = new Date('2030-01-01T00:00:00Z');
  assert.deepEqual(softDeleteUpdate('u', at), {
    $set: { isDeleted: true, deletedAt: at, updatedBy: 'u' },
  });
  assert.ok(softDeleteUpdate('u').$set.deletedAt instanceof Date);
});

test('actor is per request, anonymous until authenticated, SYSTEM outside requests', async () => {
  assert.equal(currentActor(), SYSTEM_ACTOR);
  setActor('ignored');
  assert.equal(currentActor(), SYSTEM_ACTOR);
  const seen = await Promise.all(
    ['a', 'b'].map((user) =>
      runInRequest(async () => {
        const before = currentActor();
        setActor(user);
        await new Promise((resolve) => setTimeout(resolve, user === 'a' ? 10 : 1));
        return [before, currentActor()];
      }),
    ),
  );
  assert.deepEqual(seen, [
    [ANONYMOUS_ACTOR, 'a'],
    [ANONYMOUS_ACTOR, 'b'],
  ]);
  assert.equal(currentActor(), SYSTEM_ACTOR);
});

test('pipeline updates get a final stamping stage with server time and a literal actor', () => {
  const stage = { $set: { purgingAt: { $ifNull: ['$purgingAt', 1] } } };
  assert.deepEqual(stampPipeline([stage], 'u'), [
    stage,
    { $set: { updatedAt: '$$NOW', updatedBy: { $literal: 'u' } } },
  ]);
  assert.throws(() => stampPipeline([], 'u'), /at least one stage/);
  assert.throws(() => stampPipeline(['$bad'], 'u'), /at least one stage/);
});
