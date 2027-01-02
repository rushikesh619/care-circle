import assert from 'node:assert/strict';
import test from 'node:test';
import {
  headerBlocked,
  initials,
  sectionId,
  sectionSummary,
  settingsSections,
} from '../src/shell-rules.mts';

test('settings sections: five, each with a summary and a distinct element id', () => {
  assert.deepEqual(settingsSections, [
    'Profile',
    'Appearance',
    'Account security',
    'Notification settings',
    'Privacy and data',
  ]);
  for (const section of settingsSections) assert.ok(sectionSummary[section].length > 10);
  const ids = settingsSections.map(sectionId);
  assert.deepEqual(ids, [
    'settings-profile',
    'settings-appearance',
    'settings-account-security',
    'settings-notification-settings',
    'settings-privacy-and-data',
  ]);
  assert.equal(new Set(ids).size, ids.length);
});

test('settings sections: no section shares a name with a workspace page', () => {
  // A section called "Notifications" would be mistaken for the page the header bell opens.
  const tabs = [
    'Overview',
    'Handovers',
    'Medications',
    'Vault',
    'Timeline',
    'Team',
    'Notifications',
  ];
  for (const section of settingsSections) assert.equal(tabs.includes(section), false);
});

test('initials: first and last word, whole characters, upper case', () => {
  assert.equal(initials('Asha Kulkarni'), 'AK');
  assert.equal(initials('  asha   rao   kulkarni '), 'AK');
  assert.equal(initials('Asha'), 'A');
  assert.equal(initials(''), '');
  assert.equal(initials('   '), '');
  assert.equal(initials('ऋषिकेश शिंदे'), 'ऋश');
  assert.equal(initials('émile zola'), 'ÉZ');
  // A character outside the basic plane is one letter, not half of one.
  assert.equal(initials('𝒜sha'), '𝒜');
});

test('headerBlocked: offline first, then an unconfirmed request, then busy', () => {
  assert.equal(headerBlocked({ online: true, busy: false, pending: false }), '');
  assert.equal(headerBlocked({ online: false, busy: true, pending: true }), 'Needs a connection');
  assert.equal(
    headerBlocked({ online: true, busy: true, pending: true }),
    'Finish the unconfirmed request in Sync first',
  );
  assert.equal(headerBlocked({ online: true, busy: true, pending: false }), 'Please wait');
});
