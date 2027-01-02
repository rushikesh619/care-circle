import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DIGEST_LINES,
  defaultPreferences,
  emailReachable,
  notificationBudgetCap,
  notificationDigest,
  notificationEmailLabels,
  readPreferences,
  wantsEmail,
} from '../server/notification-email.mts';
import { inboxLink, notificationLink } from '../server/notification-links.mts';
import { parseRoute } from '../src/route-rules.mts';
import { parsePilotAllowlist } from '../server/pilot-identifiers.mts';

test('preferences default to off and tolerate malformed stored values', () => {
  assert.deepEqual(readPreferences(undefined), defaultPreferences);
  assert.deepEqual(readPreferences({ emailEnabled: 'yes' }), defaultPreferences);
  assert.deepEqual(readPreferences({ emailEnabled: true, emailScope: 'BOGUS' }), {
    emailEnabled: true,
    emailScope: 'ALL',
  });
  assert.deepEqual(readPreferences({ emailEnabled: true, emailScope: 'HIGH_PRIORITY' }), {
    emailEnabled: true,
    emailScope: 'HIGH_PRIORITY',
  });
});

test('scope decides which priorities are emailed', () => {
  const all = { emailEnabled: true, emailScope: 'ALL' };
  const high = { emailEnabled: true, emailScope: 'HIGH_PRIORITY' };
  assert.equal(wantsEmail(all, 'NORMAL'), true);
  assert.equal(wantsEmail(high, 'NORMAL'), false);
  assert.equal(wantsEmail(high, 'HIGH'), true);
  assert.equal(wantsEmail({ ...all, emailEnabled: false }, 'HIGH'), false);
});

test('only verified, invited, real and active addresses are reachable', () => {
  const policy = parsePilotAllowlist('alex@gmail.com,@family.example');
  const verified = new Date('2030-01-01T00:00:00Z');
  const ok = (emailNormalized, extra = {}) =>
    emailReachable(
      { emailNormalized, emailVerifiedAt: verified, disabledAt: null, ...extra },
      policy,
    );
  assert.equal(ok('alex@gmail.com'), true);
  assert.equal(ok('sam@family.example'), true);
  assert.equal(ok('stranger@gmail.com'), false);
  assert.equal(ok('qa@example.test'), false);
  assert.equal(ok('alex@gmail.com', { emailVerifiedAt: null }), false);
  assert.equal(ok('alex@gmail.com', { disabledAt: verified }), false);
  assert.equal(ok(undefined), false);
});

test('a quarter of the daily budget stays reserved for account codes', () => {
  assert.equal(notificationBudgetCap(80), 60);
  assert.equal(notificationBudgetCap(100), 75);
  assert.equal(notificationBudgetCap(3), 2);
  assert.equal(notificationBudgetCap(1), 0);
});

test('digest lists event kinds only, high priority first, with counts and a link', () => {
  const m = notificationDigest(
    'alex@gmail.com',
    [
      { type: 'DOSE_REMINDER', priority: 'NORMAL' },
      { type: 'DOSE_REMINDER', priority: 'NORMAL' },
      { type: 'TASK_OVERDUE', priority: 'HIGH' },
    ],
    'https://pilot.example.com/',
  );
  assert.equal(m.to, 'alex@gmail.com');
  assert.equal(m.subject, 'Action needed: 3 new Ovi notifications');
  const lines = m.text.split('\n').filter((l) => l.startsWith('- '));
  assert.deepEqual(lines, [
    '- High priority: Handover overdue',
    '- Scheduled dose awaiting confirmation (2)',
  ]);
  // Without the ids of what they are about, the lines carry no link of their own; the email
  // still closes with one to the app.
  assert.match(m.text, /See all notifications in Ovi: https:\/\/pilot\.example\.com\/\n/);
  assert.match(m.html, /<a href="https:\/\/pilot\.example\.com\/">See all notifications<\/a>/);
  assert.equal(m.text.split('\n').filter((l) => l.startsWith('  ')).length, 0);
  assert.match(m.text, /turn email notifications off/);
  const single = notificationDigest(
    'a@b.co',
    [{ type: 'TASK_REMINDER_2H', priority: 'NORMAL' }],
    null,
  );
  assert.equal(single.subject, 'Handover reminder: two-hour window');
  assert.doesNotMatch(single.text, /http/);
  assert.throws(() => notificationDigest('a@b.co', [], null));
});

test('unknown types are labelled safely and HTML is escaped', () => {
  const m = notificationDigest('a@b.co', [{ type: 'NEW_<b>_KIND', priority: 'NORMAL' }], null);
  assert.match(m.text, /New <b> kind/);
  assert.doesNotMatch(m.html, /<b> kind/);
  assert.match(m.html, /&lt;b&gt;/);
});

const circle = '00000000000000000000000a',
  other = '00000000000000000000000b',
  handover = '0000000000000000000000c1',
  dose = '0000000000000000000000d1',
  request = '0000000000000000000000e1';

test('each kind of notification links to the page it is about, by an address the screen reads', () => {
  const task = notificationLink({ type: 'TASK_ASSIGNED', groupId: circle, sourceId: handover });
  assert.deepEqual(task, {
    kind: 'handover',
    fragment: '#/c/' + circle + '/handovers/' + handover,
    words: 'Open this handover',
  });
  assert.deepEqual(notificationLink({ type: 'DOSE_REMINDER', groupId: circle, sourceId: dose }), {
    kind: 'medications',
    fragment: '#/c/' + circle + '/medications',
    words: 'Open Medications',
  });
  assert.deepEqual(notificationLink({ type: 'JOIN_REQUEST', groupId: circle, sourceId: request }), {
    kind: 'team',
    fragment: '#/c/' + circle + '/team',
    words: 'Open Team',
  });
  // A kind this table does not know opens the notifications page.
  assert.equal(
    notificationLink({ type: 'SOMETHING_NEW', groupId: circle, sourceId: dose })?.fragment,
    '#/c/' + circle + '/notifications',
  );
  assert.equal(inboxLink(circle)?.fragment, '#/c/' + circle + '/notifications');
  // A handover whose id is not one falls back to the list; no circle id, no link.
  assert.deepEqual(notificationLink({ type: 'TASK_OVERDUE', groupId: circle, sourceId: 'x' }), {
    kind: 'handover',
    fragment: '#/c/' + circle + '/handovers',
    words: 'Open Handovers',
  });
  assert.equal(
    notificationLink({ type: 'TASK_OVERDUE', groupId: 'nope', sourceId: handover }),
    null,
  );
  assert.equal(notificationLink({ type: 'TASK_OVERDUE' }), null);
  assert.equal(inboxLink(undefined), null);

  // Every kind of notification that is emailed leads to a page the screen knows: the server
  // writes these addresses and the screen reads them, so the two are checked against each other.
  const pages = { TASK: 'Handovers', DOSE: 'Medications', JOIN: 'Team' };
  for (const type of Object.keys(notificationEmailLabels)) {
    const link = notificationLink({ type, groupId: circle, sourceId: handover });
    const route = parseRoute(link.fragment);
    assert.equal(route?.view, 'page', type);
    assert.equal(route.circle, circle, type);
    assert.equal(route.page, pages[type.split('_')[0]], type);
    assert.equal(route.record, type.startsWith('TASK_') ? handover : undefined, type);
  }
  assert.deepEqual(parseRoute(inboxLink(circle).fragment), {
    view: 'page',
    circle,
    page: 'Notifications',
  });
});

test('the digest gives every line the link to its own page, and holds ids only', () => {
  const m = notificationDigest(
    'alex@gmail.com',
    [
      { type: 'TASK_ASSIGNED', priority: 'NORMAL', groupId: circle, sourceId: handover },
      { type: 'TASK_NOTE_ADDED', priority: 'NORMAL', groupId: circle, sourceId: handover },
      { type: 'TASK_NOTE_ADDED', priority: 'NORMAL', groupId: circle, sourceId: handover },
      { type: 'DOSE_MISSED_ALERT', priority: 'HIGH', groupId: other, sourceId: dose },
      { type: 'DOSE_REMINDER', priority: 'NORMAL', groupId: circle, sourceId: dose },
      { type: 'DOSE_REMINDER', priority: 'NORMAL', groupId: other, sourceId: dose },
      { type: 'JOIN_REQUEST', priority: 'NORMAL', groupId: circle, sourceId: request },
    ],
    'https://pilot.example.com',
  );
  const at = (fragment) => 'https://pilot.example.com/' + fragment;
  const lines = m.text.split('\n');
  const start = lines.indexOf('- High priority: Dose unconfirmed at deadline');
  // High priority first; the same kind of event about the same page once, with a count; the
  // same kind in another care circle on a line of its own, because it is another page.
  assert.deepEqual(lines.slice(start, start + 12), [
    '- High priority: Dose unconfirmed at deadline',
    '  Open Medications: ' + at('#/c/' + other + '/medications'),
    '- Handover assigned',
    '  Open this handover: ' + at('#/c/' + circle + '/handovers/' + handover),
    '- New note on a handover (2)',
    '  Open this handover: ' + at('#/c/' + circle + '/handovers/' + handover),
    '- Scheduled dose awaiting confirmation',
    '  Open Medications: ' + at('#/c/' + circle + '/medications'),
    '- Scheduled dose awaiting confirmation',
    '  Open Medications: ' + at('#/c/' + other + '/medications'),
    '- Request to join a care circle',
    '  Open Team: ' + at('#/c/' + circle + '/team'),
  ]);
  assert.ok(
    lines.includes('See all notifications in Ovi: ' + at('#/c/' + circle + '/notifications')),
  );
  assert.match(
    m.html,
    new RegExp(
      '<li>Handover assigned <a href="https://pilot\\.example\\.com/#/c/' +
        circle +
        '/handovers/' +
        handover +
        '">Open this handover</a></li>',
    ),
  );
  assert.match(m.html, />See all notifications<\/a> in Ovi\./);
  // Every address in the email is one the screen reads, and none carries anything but the
  // origin, page names and ids.
  const urls = m.text.match(/https:\/\/\S+/g);
  assert.equal(urls.length, 7);
  for (const url of urls) {
    assert.match(
      url,
      /^https:\/\/pilot\.example\.com\/#\/c\/[0-9a-f]{24}\/[a-z]+(\/[0-9a-f]{24})?$/,
    );
    assert.ok(parseRoute(url.slice('https://pilot.example.com/'.length)), url);
  }
  // No origin configured: the words stay, and there is no link at all.
  const plain = notificationDigest(
    'a@b.co',
    [{ type: 'TASK_ASSIGNED', priority: 'NORMAL', groupId: circle, sourceId: handover }],
    null,
  );
  assert.doesNotMatch(plain.text, /http|#\//);
  assert.doesNotMatch(plain.html, /<a /);
});

test('a long digest lists a limited number of lines and counts the rest', () => {
  const id = (n) => n.toString(16).padStart(24, '0');
  const items = Array.from({ length: MAX_DIGEST_LINES + 5 }, (_, n) => ({
    type: 'TASK_ASSIGNED',
    priority: 'NORMAL',
    groupId: circle,
    sourceId: id(n + 1),
  }));
  const m = notificationDigest('a@b.co', items, 'https://pilot.example.com/');
  assert.equal(m.text.split('\n').filter((l) => l.startsWith('- ')).length, MAX_DIGEST_LINES);
  assert.match(m.text, /\nAnd 5 more in your notification inbox\.\n/);
  assert.match(m.html, /<p>And 5 more in your notification inbox\.<\/p>/);
});
