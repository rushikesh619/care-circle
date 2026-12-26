// Rules for joining a care circle with an invitation code: what counts as a complete code,
// how far a typed one is from complete, and remembering in this tab that a join request is
// waiting for an administrator. The server checks the code and decides who joins; nothing
// here grants anything.

/** An invitation code is 32 random bytes written in the URL-safe alphabet: 43 characters. */
export const INVITE_CODE_LENGTH = 43;
const codeCharacters = /^[A-Za-z0-9_-]*$/;

/**
 * What was typed or pasted, as the code it is meant to be. A code copied from a message often
 * arrives with a line break in the middle or a space at the end; a code itself has neither.
 */
export const cleanInviteCode = (typed: string): string => typed.replace(/\s+/g, '');

export type InviteCodeState = {
  /** The code can be sent. */
  ready: boolean;
  /** What to say under the field: how far the code is from complete, or what is wrong. */
  note: string;
  /** The note reports a mistake, not progress. */
  wrong: boolean;
};

/** How a typed invitation code stands, in words for the line under its field. */
export function inviteCodeState(typed: string): InviteCodeState {
  const code = cleanInviteCode(typed),
    left = INVITE_CODE_LENGTH - code.length;
  if (!codeCharacters.test(code))
    return {
      ready: false,
      wrong: true,
      note: 'A code has only letters, numbers, hyphens and underscores. Check what was pasted.',
    };
  if (left < 0)
    return {
      ready: false,
      wrong: true,
      note:
        'That is ' +
        -left +
        (left === -1 ? ' character' : ' characters') +
        ' too long. A code has ' +
        INVITE_CODE_LENGTH +
        '.',
    };
  if (left === 0) return { ready: true, wrong: false, note: 'The code is complete.' };
  if (!code)
    return {
      ready: false,
      wrong: false,
      note: 'A code has ' + INVITE_CODE_LENGTH + ' characters.',
    };
  return {
    ready: false,
    wrong: false,
    note: code.length + ' of ' + INVITE_CODE_LENGTH + ' characters, ' + left + ' to go.',
  };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const WAITING_KEY = 'ovi.join-waiting';

/** This tab's storage; null where the browser blocks it. */
function tabStorage(): Store | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether this account sent a join request from this tab that an administrator has not yet
 * answered, as far as the tab knows. Only the account's id is kept, never the code.
 */
export function loadJoinWaiting(userId: string, store: Store | null = tabStorage()): boolean {
  if (!userId) return false;
  try {
    return store?.getItem(WAITING_KEY) === userId;
  } catch {
    return false;
  }
}

/** Remembers that the account is waiting for approval, or forgets it when the id is empty. */
export function saveJoinWaiting(userId: string, store: Store | null = tabStorage()): void {
  try {
    if (userId) store?.setItem(WAITING_KEY, userId);
    else store?.removeItem(WAITING_KEY);
  } catch {
    // Without storage the waiting screen is simply not restored after a reload.
  }
}
