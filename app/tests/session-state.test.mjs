import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPIRED_SESSION_MEMORY_MS,
  renewalCookieMaxAge,
  renewalTokenPurgeAfter,
  sessionRefusal,
  sessionState,
} from '../server/session-state.mts';

const now = new Date('2026-12-26T06:00:00Z');
const later = new Date(+now + 86400000),
  earlier = new Date(+now - 86400000);
const live = { expiresAt: later, revokedAt: null },
  ranOut = { expiresAt: earlier, revokedAt: null },
  withdrawn = { expiresAt: later, revokedAt: earlier },
  ranOutThenWithdrawn = { expiresAt: earlier, revokedAt: now };

test('sessionState: a session inside its time that nobody withdrew is live', () => {
  assert.equal(sessionState(live, now), 'live');
  assert.equal(sessionState({ expiresAt: later }, now), 'live');
  assert.equal(sessionState(live, now, live), 'live');
});

test('sessionState: a session past its time is expired, also at the exact instant', () => {
  assert.equal(sessionState(ranOut, now), 'expired');
  assert.equal(sessionState({ expiresAt: now }, now), 'expired');
  assert.equal(sessionState(ranOut, now, ranOut), 'expired');
});

test('sessionState: the renewal token running out expires a session that is otherwise live', () => {
  assert.equal(sessionState(live, now, ranOut), 'expired');
});

test('sessionState: a withdrawn session or token is revoked', () => {
  assert.equal(sessionState(withdrawn, now), 'revoked');
  assert.equal(sessionState(live, now, withdrawn), 'revoked');
  assert.equal(sessionState(withdrawn, now, live), 'revoked');
});

test('sessionState: withdrawal wins over expiry', () => {
  assert.equal(sessionState(ranOutThenWithdrawn, now), 'revoked');
  assert.equal(sessionState(ranOut, now, ranOutThenWithdrawn), 'revoked');
  assert.equal(sessionState(ranOutThenWithdrawn, now, ranOut), 'revoked');
});

test('sessionState: what the server does not know counts as revoked', () => {
  assert.equal(sessionState(null, now), 'revoked');
  assert.equal(sessionState(undefined, now), 'revoked');
  assert.equal(sessionState(null, now, ranOut), 'revoked');
  // A token was expected and none was found.
  assert.equal(sessionState(ranOut, now, null), 'revoked');
  assert.equal(sessionState(live, now, null), 'revoked');
});

test('sessionRefusal names the two endings differently', () => {
  assert.equal(sessionRefusal('expired'), 'SESSION_EXPIRED');
  assert.equal(sessionRefusal('revoked'), 'SESSION_REVOKED');
});

test('the newest renewal token is kept for the memory period after the session ends', () => {
  assert.equal(+renewalTokenPurgeAfter(later) - +later, EXPIRED_SESSION_MEMORY_MS);
});

test('the renewal cookie lasts as long as that token, and never a negative time', () => {
  assert.equal(renewalCookieMaxAge(later, +now), 86400000 + EXPIRED_SESSION_MEMORY_MS);
  assert.equal(renewalCookieMaxAge(earlier, +now), EXPIRED_SESSION_MEMORY_MS);
});

test('a 30-day session and its memory fit the 400-day limit browsers put on cookies', () => {
  const session = new Date(+now + 30 * 86400000);
  assert.ok(renewalCookieMaxAge(session, +now) <= 400 * 86400000);
  assert.equal(EXPIRED_SESSION_MEMORY_MS, 365 * 86400000);
});
