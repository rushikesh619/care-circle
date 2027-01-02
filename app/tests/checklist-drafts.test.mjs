import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRAFT_PREFIX,
  clearAllDrafts,
  loadDraft,
  parseDrafts,
  pendingChanges,
  saveDraft,
  toggleDraft,
} from '../src/checklist-drafts.mts';

function fakeStorage() {
  const map = new Map();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}
const user = '1'.repeat(24),
  other = '2'.repeat(24),
  group = '3'.repeat(24),
  a = 'a'.repeat(24),
  b = 'b'.repeat(24);
const task = (assignmentVersion = 1, doneA = false) => ({
  id: '4'.repeat(24),
  assignmentVersion,
  checklist: [
    { id: a, isDone: doneA },
    { id: b, isDone: true },
  ],
});

test('ticks persist per user and circle and survive a remount', () => {
  const s = fakeStorage();
  const draft = toggleDraft(user, group, task(), a, true, s);
  assert.deepEqual(draft, { assignmentVersion: 1, items: { [a]: true } });
  assert.deepEqual(loadDraft(user, group, task(), s), draft);
  assert.equal(loadDraft(other, group, task(), s), undefined, 'other account sees nothing');
  assert.deepEqual(pendingChanges(task(), draft), [{ id: a, isDone: true }]);
  const stored = s.getItem(DRAFT_PREFIX + user + ':' + group);
  assert.ok(stored && !stored.includes('label'), 'only ids and booleans are stored');
});

test('reverting a tick to the server value removes the draft', () => {
  const s = fakeStorage();
  toggleDraft(user, group, task(), a, true, s);
  assert.equal(toggleDraft(user, group, task(), a, false, s), undefined);
  assert.equal(s.map.size, 0);
});

test('drafts are dropped when the assignment changes or the server already matches', () => {
  const s = fakeStorage();
  toggleDraft(user, group, task(), a, true, s);
  assert.equal(loadDraft(user, group, task(2), s), undefined);
  assert.equal(s.map.size, 0);
  toggleDraft(user, group, task(), a, true, s);
  assert.equal(loadDraft(user, group, task(1, true), s), undefined, 'saved elsewhere');
  assert.deepEqual(pendingChanges(task(2), { assignmentVersion: 1, items: { [a]: true } }), []);
});

test('sign-out clears every account, and storage failures fall back to memory', () => {
  const s = fakeStorage();
  toggleDraft(user, group, task(), a, true, s);
  toggleDraft(other, group, task(), a, true, s);
  s.setItem('unrelated', 'kept');
  clearAllDrafts(s);
  assert.deepEqual([...s.map.keys()], ['unrelated']);
  const broken = {
    length: 0,
    key: () => null,
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  toggleDraft(user, group, task(), a, true, broken);
  assert.deepEqual(loadDraft(user, group, task(), broken), {
    assignmentVersion: 1,
    items: { [a]: true },
  });
  saveDraft(user, group, task(), undefined, broken);
  assert.equal(loadDraft(user, group, task(), broken), undefined);
});

test('tampered or malformed stored data is ignored', () => {
  for (const raw of [null, '', '{', '[]', '"x"', '{"bad":{}}'])
    assert.deepEqual(parseDrafts(raw), {}, String(raw));
  const t = '4'.repeat(24);
  assert.deepEqual(
    parseDrafts(
      JSON.stringify({
        [t]: { assignmentVersion: 1, items: { [a]: true, nope: true, [b]: 'yes' } },
        [b]: { assignmentVersion: 0, items: { [a]: true } },
      }),
    ),
    { [t]: { assignmentVersion: 1, items: { [a]: true } } },
  );
});
