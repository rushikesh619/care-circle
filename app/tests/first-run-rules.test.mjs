import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NO_START_MEMORY,
  START_ITEM_IDS,
  START_PREFIX,
  loadStartMemory,
  parseStartMemory,
  rememberedAfter,
  sameStartMemory,
  saveStartMemory,
  showsStartList,
  startFacts,
  startItems,
  startProgress,
} from '../src/first-run-rules.mts';

const user = '000000000000000000000001',
  group = '000000000000000000000002',
  otherGroup = '000000000000000000000003';
const empty = { contacts: 0, medicines: 0, members: 1, handovers: 0 },
  full = { contacts: 2, medicines: 1, members: 3, handovers: 4 };

function store(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}
const blocked = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

test('the list has four items in a fixed order, each with a reason and a named action', () => {
  const items = startItems(empty, []);
  assert.deepEqual(
    items.map((item) => item.id),
    ['contacts', 'medicine', 'invite', 'handover'],
  );
  assert.deepEqual(START_ITEM_IDS, ['contacts', 'medicine', 'invite', 'handover']);
  assert.deepEqual(
    items.map((item) => item.title),
    ['Add emergency contacts', 'Add a medicine', 'Invite family or a caregiver', 'Plan a handover'],
  );
  assert.deepEqual(
    items.map((item) => item.action),
    ['Set up contacts', 'Add a medicine', 'Invite someone', 'Plan a handover'],
  );
  for (const item of items) {
    assert.match(item.why, /\.$/, item.id);
    assert.ok(item.action.length <= 16, item.action);
    assert.equal(item.done, false, item.id);
  }
});

test('the facts are counted from the records the page already has', () => {
  assert.deepEqual(
    startFacts({
      group: { emergencyContacts: [{}, {}] },
      medications: [{}],
      members: [{}, {}, {}],
      tasks: [],
    }),
    { contacts: 2, medicines: 1, members: 3, handovers: 0 },
  );
});

test('each item ticks itself from its own fact', () => {
  const done = (facts) =>
    startItems(facts, [])
      .filter((item) => item.done)
      .map((item) => item.id);
  assert.deepEqual(done(empty), []);
  assert.deepEqual(done({ ...empty, contacts: 1 }), ['contacts']);
  assert.deepEqual(done({ ...empty, medicines: 3 }), ['medicine']);
  assert.deepEqual(done({ ...empty, handovers: 1 }), ['handover']);
  assert.deepEqual(done(full), ['contacts', 'medicine', 'invite', 'handover']);
});

test('the creator alone is not an invitation: a second member is', () => {
  assert.equal(startItems({ ...empty, members: 1 }, [])[2].done, false);
  assert.equal(startItems({ ...empty, members: 0 }, [])[2].done, false);
  assert.equal(startItems({ ...empty, members: 2 }, [])[2].done, true);
});

test('an item seen done on this device stays done when the records no longer show it', () => {
  // The page loads open handovers only, so a completed first handover leaves the list empty.
  const before = startItems({ ...empty, handovers: 1 }, []),
    remembered = rememberedAfter(before);
  assert.deepEqual(remembered, ['handover']);
  const after = startItems(empty, remembered);
  assert.equal(after[3].done, true);
  assert.deepEqual(rememberedAfter(after), ['handover']);
  // Nothing is remembered that was never seen.
  assert.deepEqual(rememberedAfter(startItems(empty, [])), []);
  // Remembering keeps the list's order, whatever order things were done in.
  assert.deepEqual(rememberedAfter(startItems({ ...empty, contacts: 1 }, ['handover'])), [
    'contacts',
    'handover',
  ]);
});

test('progress is said in words', () => {
  assert.deepEqual(startProgress(startItems(empty, [])), {
    done: 0,
    total: 4,
    text: '0 of 4 done',
  });
  assert.equal(
    startProgress(startItems({ ...empty, contacts: 1 }, ['invite'])).text,
    '2 of 4 done',
  );
  assert.equal(startProgress(startItems(full, [])).text, '4 of 4 done');
});

test('the list is for the administrator, online, until all four are done', () => {
  const todo = startItems(empty, []),
    done = startItems(full, []);
  assert.equal(showsStartList('PRIMARY_ADMIN', true, todo), true);
  assert.equal(showsStartList('PRIMARY_ADMIN', true, startItems(full, []).slice(0, 3)), false);
  assert.equal(showsStartList('PRIMARY_ADMIN', true, done), false);
  // Every action needs the server.
  assert.equal(showsStartList('PRIMARY_ADMIN', false, todo), false);
  // People who join a circle someone else is setting up are not given its to-do list.
  for (const role of ['FAMILY_MEMBER', 'CAREGIVER', 'CARE_RECIPIENT', '', 'primary_admin'])
    assert.equal(showsStartList(role, true, todo), false, role);
});

test('what the device keeps is read strictly: a flag and known item ids, nothing else', () => {
  assert.deepEqual(parseStartMemory(null), NO_START_MEMORY);
  assert.deepEqual(parseStartMemory(''), NO_START_MEMORY);
  assert.deepEqual(parseStartMemory('not json'), NO_START_MEMORY);
  assert.deepEqual(parseStartMemory('[]'), NO_START_MEMORY);
  assert.deepEqual(parseStartMemory('"hidden"'), NO_START_MEMORY);
  assert.deepEqual(parseStartMemory('{"hidden":"yes","done":"contacts"}'), NO_START_MEMORY);
  assert.deepEqual(
    parseStartMemory(
      '{"hidden":true,"done":["handover","contacts","contacts","delete-everything",7,null]}',
    ),
    { hidden: true, done: ['contacts', 'handover'] },
  );
  assert.deepEqual(parseStartMemory('{"done":["invite"],"extra":{"name":"Asha"}}'), {
    hidden: false,
    done: ['invite'],
  });
});

test('the memory is kept per person and circle, and holds no care content', () => {
  const device = store();
  assert.deepEqual(loadStartMemory(user, group, device), NO_START_MEMORY);
  saveStartMemory(user, group, { hidden: true, done: ['invite', 'contacts'] }, device);
  assert.deepEqual(loadStartMemory(user, group, device), {
    hidden: true,
    done: ['contacts', 'invite'],
  });
  // Another circle, or another person on the same device, starts fresh.
  assert.deepEqual(loadStartMemory(user, otherGroup, device), NO_START_MEMORY);
  assert.deepEqual(loadStartMemory(otherGroup, group, device), NO_START_MEMORY);
  assert.deepEqual([...device.values.keys()], [START_PREFIX + user + ':' + group]);
  assert.deepEqual(JSON.parse(device.values.get(START_PREFIX + user + ':' + group)), {
    hidden: true,
    done: ['contacts', 'invite'],
  });
  // Only known ids are written, whatever was handed in.
  saveStartMemory(user, group, { hidden: false, done: ['medicine', 'Asha Sharma'] }, device);
  assert.equal(
    device.values.get(START_PREFIX + user + ':' + group),
    '{"hidden":false,"done":["medicine"]}',
  );
});

test('ids that are not record ids are never used as a storage key', () => {
  const device = store();
  for (const [u, g] of [
    ['', group],
    [user, ''],
    ['../../x', group],
    [user, 'group:with:colons'],
  ]) {
    saveStartMemory(u, g, { hidden: true, done: ['contacts'] }, device);
    assert.deepEqual(loadStartMemory(u, g, device), NO_START_MEMORY);
  }
  assert.equal(device.values.size, 0);
});

test('a browser that blocks storage only forgets the list’s state on reload', () => {
  assert.deepEqual(loadStartMemory(user, group, null), NO_START_MEMORY);
  assert.deepEqual(loadStartMemory(user, group, blocked), NO_START_MEMORY);
  assert.doesNotThrow(() => saveStartMemory(user, group, { hidden: true, done: [] }, null));
  assert.doesNotThrow(() => saveStartMemory(user, group, { hidden: true, done: [] }, blocked));
});

test('two memories are the same when they say the same, in any order', () => {
  const a = { hidden: false, done: ['contacts', 'invite'] };
  assert.equal(sameStartMemory(a, { hidden: false, done: ['invite', 'contacts'] }), true);
  assert.equal(sameStartMemory(a, { hidden: true, done: ['contacts', 'invite'] }), false);
  assert.equal(sameStartMemory(a, { hidden: false, done: ['contacts'] }), false);
  assert.equal(sameStartMemory(a, { hidden: false, done: ['contacts', 'medicine'] }), false);
  assert.equal(sameStartMemory(NO_START_MEMORY, { hidden: false, done: [] }), true);
});
