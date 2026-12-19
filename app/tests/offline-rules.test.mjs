import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFLINE_CACHE_LIFETIME_MS,
  offlineSnapshotUsable,
  offlineTab,
  syncAge,
} from '../src/offline-rules.mts';

test('offline view covers Overview, Medications, Team and Sync only', () => {
  for (const tab of ['Overview', 'Medications', 'Team', 'Sync'])
    assert.equal(offlineTab(tab), true);
  for (const tab of ['Handovers', 'Vault', 'Timeline', 'Notifications', 'team'])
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
