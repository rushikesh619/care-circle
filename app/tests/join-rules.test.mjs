import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  INVITE_CODE_LENGTH,
  cleanInviteCode,
  inviteCodeState,
  inviteFromHash,
  loadJoinWaiting,
  loadLinkInvite,
  saveJoinWaiting,
  saveLinkInvite,
  takeLinkInvite,
} from '../src/join-rules.mts';

const code = 'A'.repeat(INVITE_CODE_LENGTH);
const userId = '000000000000000000000001',
  otherId = '000000000000000000000002';

/** A stand-in for the tab's storage. */
function store(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
  };
}
/** Storage the browser refuses, as in some private windows. */
const blocked = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

test('a code is as long as the server makes them', () => {
  // The server writes 32 random bytes in the URL-safe alphabet.
  for (let i = 0; i < 20; i++) {
    const issued = randomBytes(32).toString('base64url');
    assert.equal(issued.length, INVITE_CODE_LENGTH);
    assert.deepEqual(inviteCodeState(issued), {
      ready: true,
      wrong: false,
      note: 'The code is complete.',
    });
  }
});

test('a pasted code loses the spaces and line breaks a message put in it', () => {
  assert.equal(cleanInviteCode('  ' + code + '\n'), code);
  assert.equal(cleanInviteCode(code.slice(0, 20) + '\r\n' + code.slice(20)), code);
  assert.equal(cleanInviteCode('ab cd\tef'), 'abcdef');
  assert.equal(cleanInviteCode(''), '');
  // Nothing else is changed: a wrong character stays, to be reported.
  assert.equal(cleanInviteCode('ab.cd'), 'ab.cd');
  assert.equal(inviteCodeState(' ' + code + ' ').ready, true);
});

test('the line under the field counts down to a complete code', () => {
  assert.deepEqual(inviteCodeState(''), {
    ready: false,
    wrong: false,
    note: 'A code has 43 characters.',
  });
  assert.deepEqual(inviteCodeState('abc'), {
    ready: false,
    wrong: false,
    note: '3 of 43 characters, 40 to go.',
  });
  assert.equal(inviteCodeState(code.slice(1)).note, '42 of 43 characters, 1 to go.');
  assert.equal(inviteCodeState(code.slice(1)).ready, false);
  // Only white space counts as nothing typed.
  assert.equal(inviteCodeState(' \n ').note, 'A code has 43 characters.');
});

test('a code that is too long or has a character no code has is a mistake, never sent', () => {
  assert.deepEqual(inviteCodeState(code + 'A'), {
    ready: false,
    wrong: true,
    note: 'That is 1 character too long. A code has 43.',
  });
  assert.equal(inviteCodeState(code + 'ABC').note, 'That is 3 characters too long. A code has 43.');
  for (const typed of ['abc.def', 'abc/def', 'abc+def', 'abc=', 'कोड', code.slice(1) + '!']) {
    const state = inviteCodeState(typed);
    assert.equal(state.ready, false, typed);
    assert.equal(state.wrong, true, typed);
    assert.match(state.note, /^A code has only letters, numbers, hyphens and underscores\./);
  }
  // Every character a code can have is accepted.
  assert.equal(inviteCodeState('abcXYZ019-_').wrong, false);
});

test('waiting for approval is remembered for the account that asked, in this tab only', () => {
  const tab = store();
  assert.equal(loadJoinWaiting(userId, tab), false);
  saveJoinWaiting(userId, tab);
  assert.equal(loadJoinWaiting(userId, tab), true);
  // Another account signing in on the same tab does not inherit the waiting screen.
  assert.equal(loadJoinWaiting(otherId, tab), false);
  // Only the account's id is kept: no code, no circle.
  assert.deepEqual([...tab.values.values()], [userId]);
  saveJoinWaiting('', tab);
  assert.equal(loadJoinWaiting(userId, tab), false);
  assert.equal(tab.values.size, 0);
});

test('with no signed-in account nothing is waiting', () => {
  const tab = store({ 'ovi.join-waiting': '' });
  assert.equal(loadJoinWaiting('', tab), false);
  assert.equal(loadJoinWaiting('', store()), false);
});

test('a browser that blocks storage only loses the reminder after a reload', () => {
  assert.equal(loadJoinWaiting(userId, null), false);
  assert.equal(loadJoinWaiting(userId, blocked), false);
  assert.doesNotThrow(() => saveJoinWaiting(userId, null));
  assert.doesNotThrow(() => saveJoinWaiting(userId, blocked));
  assert.doesNotThrow(() => saveJoinWaiting('', blocked));
});

// Invitation links (UI/UX step 16): the code arrives in the address after `#invite=`.
const linkCode = 'L'.repeat(INVITE_CODE_LENGTH);
function memoryStore() {
  const kept = new Map();
  return {
    getItem: (key) => (kept.has(key) ? kept.get(key) : null),
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
    kept,
  };
}

test('an address carries an invitation only as a complete code after #invite=', () => {
  assert.equal(inviteFromHash('#invite=' + linkCode), linkCode);
  assert.equal(inviteFromHash('#invite=' + 'aZ0_-'.repeat(8) + 'abc'), 'aZ0_-'.repeat(8) + 'abc');
  for (const hash of [
    '',
    '#',
    '#invite=',
    '#invite=' + linkCode.slice(1),
    '#invite=' + linkCode + 'x',
    '#invite=' + linkCode.slice(1) + '!',
    '#invite=' + linkCode + '&next=1',
    '#Invite=' + linkCode,
    '#/team?invite=' + linkCode,
    'invite=' + linkCode,
  ])
    assert.equal(inviteFromHash(hash), '', hash);
});

test('a link’s code is taken out of the address and kept for the tab until it is dropped', () => {
  const store = memoryStore();
  let cleared = 0;
  const place = (hash) => ({ hash, clearHash: () => void cleared++ });
  // Nothing in the address and nothing kept.
  assert.equal(takeLinkInvite(place(''), store), '');
  assert.equal(cleared, 0);
  // Opened from a link: kept, and the address is cleaned.
  assert.equal(takeLinkInvite(place('#invite=' + linkCode), store), linkCode);
  assert.equal(cleared, 1);
  assert.deepEqual([...store.kept.values()], [linkCode]);
  // After a reload the address is clean and the code is still waiting.
  assert.equal(takeLinkInvite(place(''), store), linkCode);
  assert.equal(loadLinkInvite(store), linkCode);
  // An address with something else in its fragment is left alone.
  assert.equal(takeLinkInvite(place('#settings'), store), linkCode);
  assert.equal(cleared, 1);
  // A second link replaces the first.
  const other = 'M'.repeat(INVITE_CODE_LENGTH);
  assert.equal(takeLinkInvite(place('#invite=' + other), store), other);
  assert.equal(cleared, 2);
  saveLinkInvite('', store);
  assert.equal(loadLinkInvite(store), '');
  assert.equal(store.kept.size, 0);
});

test('a kept value that is not a code is ignored, and blocked storage is not an error', () => {
  const store = memoryStore();
  store.setItem('ovi.invite-link', '<script>');
  assert.equal(loadLinkInvite(store), '');
  store.setItem('ovi.invite-link', linkCode.slice(2));
  assert.equal(loadLinkInvite(store), '');
  const blocked = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  assert.equal(loadLinkInvite(blocked), '');
  assert.doesNotThrow(() => saveLinkInvite(linkCode, blocked));
  // The code still reaches the app for this page view; only the reload is lost.
  let cleared = false;
  assert.equal(
    takeLinkInvite({ hash: '#invite=' + linkCode, clearHash: () => (cleared = true) }, blocked),
    linkCode,
  );
  assert.equal(cleared, true);
  assert.equal(loadLinkInvite(null), '');
  assert.doesNotThrow(() => saveLinkInvite(linkCode, null));
});
