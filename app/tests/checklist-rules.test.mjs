import test from 'node:test';
import assert from 'node:assert/strict';
import { applyChecklistBatch, checklistChanges } from '../server/checklist-rules.mts';

const a = 'a'.repeat(24),
  b = 'b'.repeat(24),
  c = 'c'.repeat(24),
  now = new Date('2026-12-16T10:00:00Z'),
  earlier = new Date('2026-12-15T10:00:00Z');
const list = () => [
  { id: a, label: 'One', isDone: false, modifiedAt: earlier },
  { id: b, label: 'Two', isDone: true, modifiedAt: earlier, doneAt: earlier, doneBy: 'x' },
  { id: c, label: 'Three', isDone: false, modifiedAt: earlier },
];

test('batch input requires 1-100 unique well-formed items', () => {
  assert.deepEqual(checklistChanges([{ id: a.toUpperCase(), isDone: true }]), [
    { id: a, isDone: true },
  ]);
  for (const raw of [
    undefined,
    [],
    {},
    [{ id: 'short', isDone: true }],
    [{ id: a, isDone: 'yes' }],
    [{ id: a }],
    [null],
    Array.from({ length: 101 }, () => ({ id: a, isDone: true })),
  ])
    assert.throws(
      () => checklistChanges(raw),
      (e) => e.status === 400 && e.code === 'INVALID_REQUEST',
      JSON.stringify(raw)?.slice(0, 60),
    );
  assert.throws(
    () =>
      checklistChanges([
        { id: a, isDone: true },
        { id: a.toUpperCase(), isDone: false },
      ]),
    (e) => e.status === 422,
  );
});

test('only changed items are stamped; done and undone set or clear completion', () => {
  const r = applyChecklistBatch(
    list(),
    [
      { id: a, isDone: true },
      { id: b, isDone: false },
      { id: c, isDone: false },
    ],
    'actor',
    now,
  );
  assert.equal(r.anyDone, true);
  assert.deepEqual(r.checklist[0], {
    id: a,
    label: 'One',
    isDone: true,
    modifiedAt: now,
    modifiedBy: 'actor',
    doneAt: now,
    doneBy: 'actor',
  });
  assert.equal(r.checklist[1].isDone, false);
  assert.equal(r.checklist[1].doneAt, null);
  assert.equal(r.checklist[1].doneBy, null);
  assert.equal(r.checklist[2].modifiedAt, earlier, 'unchanged item keeps its stamp');
  assert.equal(r.checklist.length, 3);
});

test('unticking only does not move the task to in progress', () => {
  assert.equal(applyChecklistBatch(list(), [{ id: b, isDone: false }], 'x', now).anyDone, false);
});

test('unknown items and no-op saves are refused', () => {
  assert.throws(
    () => applyChecklistBatch(list(), [{ id: 'd'.repeat(24), isDone: true }], 'x', now),
    (e) => e.status === 404,
  );
  assert.throws(
    () => applyChecklistBatch(list(), [{ id: b, isDone: true }], 'x', now),
    (e) => e.status === 409 && e.code === 'NO_CHANGES',
  );
});
