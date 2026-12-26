import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import {
  INVITE_CODE_LENGTH,
  cleanInviteCode,
  inviteCodeState,
  loadJoinWaiting,
  saveJoinWaiting,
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
