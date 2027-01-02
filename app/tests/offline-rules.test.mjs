import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFLINE_CACHE_LIFETIME_MS,
  offlineSnapshotUsable,
  offlineTab,
  syncAge,
} from '../src/offline-rules.mts';

test('offline view covers Overview, Medications and Team only', () => {
  for (const tab of ['Overview', 'Medications', 'Team']) assert.equal(offlineTab(tab), true);
  // Sync is no page any more: its chip and drawer are in the header, online and offline.
  for (const tab of ['Handovers', 'Vault', 'Timeline', 'Notifications', 'Sync', 'team', ''])
    assert.equal(offlineTab(tab), false, tab);
});

test('an offline snapshot is usable for 24 hours and never with an unreadable time', () => {
  const at = Date.parse('2026-12-19T08:00:00.000Z');
  assert.equal(offlineSnapshotUsable('2026-12-19T08:00:00.000Z', at), true);
  assert.equal(
    offlineSnapshotUsable('2026-12-19T08:00:00.000Z', at + OFFLINE_CACHE_LIFETIME_MS),
    true,
  );
  assert.equal(
    offlineSnapshotUsable('2026-12-19T08:00:00.000Z', at + OFFLINE_CACHE_LIFETIME_MS + 1),
    false,
  );
  assert.equal(offlineSnapshotUsable('not a time', at), false);
});

test('sync age reads naturally and never goes negative', () => {
  const at = Date.parse('2026-12-19T08:00:00.000Z'),
    t = '2026-12-19T08:00:00.000Z';
  assert.equal(syncAge(t, at - 5000), 'just now');
  assert.equal(syncAge(t, at + 59000), 'just now');
  assert.equal(syncAge(t, at + 60000), '1 minute ago');
  assert.equal(syncAge(t, at + 14 * 60000), '14 minutes ago');
  assert.equal(syncAge(t, at + 60 * 60000), '1 hour ago');
  assert.equal(syncAge(t, at + 5 * 3600000 + 1), '5 hours ago');
  assert.equal(syncAge('garbage', at), 'at an unknown time');
});

test('only an unreachable server counts as offline, never a server answer or a deliberate abort', async () => {
  const { ConnectionError, connectionFailure, isConnectionFailure } = await import(
    '../src/offline-rules.mts'
  );
  // What fetch throws when the network is gone, and the request timeout.
  assert.ok(connectionFailure(new TypeError('Failed to fetch')) instanceof ConnectionError);
  assert.ok(
    connectionFailure(new DOMException('signal timed out', 'TimeoutError')) instanceof
      ConnectionError,
  );
  // A caller's abort (switching circles, unmounting) is not a lost connection.
  const abort = new DOMException('aborted', 'AbortError');
  assert.equal(connectionFailure(abort), abort);
  assert.equal(isConnectionFailure(new ConnectionError()), true);
  assert.equal(new ConnectionError().message, 'NETWORK_UNAVAILABLE');
  for (const other of [new TypeError('x is undefined'), new Error('SESSION_REVOKED'), null, 'x'])
    assert.equal(isConnectionFailure(other), false);
});

test('a slow but reachable server is not offline, and only the API health answer counts', async () => {
  const { SlowServerError, isConnectionFailure, isHealthy } = await import(
    '../src/offline-rules.mts'
  );
  const slow = new SlowServerError();
  assert.equal(isConnectionFailure(slow), false);
  assert.match(slow.message, /took too long/);
  assert.equal(isHealthy({ status: 'ok', stage: 'synthetic-qa' }), true);
  for (const other of [null, 'ok', {}, { status: 'down' }, { status: 'OK' }, '<html>'])
    assert.equal(isHealthy(other), false);
});
