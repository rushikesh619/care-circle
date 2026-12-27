import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatRoute,
  historySteps,
  pageTitle,
  parseRoute,
  recordPages,
  routeFor,
  workspacePages,
} from '../src/route-rules.mts';
import { settingsSections } from '../src/shell-rules.mts';

const circle = '00000000000000000000000a',
  other = '00000000000000000000000b',
  handover = '0000000000000000000000c1';
const state = (over = {}) => ({
  signedIn: true,
  circle,
  settings: false,
  section: 'Profile',
  creating: false,
  joining: false,
  page: 'Overview',
  record: '',
  ...over,
});

test('every page of a circle and every Settings section has an address that reads back', () => {
  for (const page of workspacePages) {
    const route = { view: 'page', circle, page };
    assert.equal(formatRoute(route), '#/c/' + circle + '/' + page.toLowerCase());
    assert.deepEqual(parseRoute(formatRoute(route)), route);
  }
  for (const section of settingsSections) {
    const route = { view: 'settings', section };
    assert.deepEqual(parseRoute(formatRoute(route)), route);
  }
  assert.equal(formatRoute({ view: 'settings', section: 'Appearance' }), '#/settings/appearance');
  assert.equal(
    formatRoute({ view: 'settings', section: 'Account security' }),
    '#/settings/security',
  );
  assert.equal(
    formatRoute({ view: 'settings', section: 'Privacy and data' }),
    '#/settings/privacy',
  );
  assert.equal(formatRoute({ view: 'create' }), '#/create');
  assert.equal(formatRoute({ view: 'join' }), '#/join');
  assert.deepEqual(parseRoute('#/create'), { view: 'create' });
  assert.deepEqual(parseRoute('#/join'), { view: 'join' });
  assert.equal(formatRoute(null), '');
});

test('a handover, a medicine and a document have an address of their own; no other page takes a record', () => {
  const route = { view: 'page', circle, page: 'Handovers', record: handover };
  assert.equal(formatRoute(route), '#/c/' + circle + '/handovers/' + handover);
  assert.deepEqual(parseRoute(formatRoute(route)), route);
  assert.deepEqual(recordPages, ['Handovers', 'Medications', 'Vault']);
  for (const page of recordPages) {
    const one = { view: 'page', circle, page, record: handover };
    assert.equal(formatRoute(one), '#/c/' + circle + '/' + page.toLowerCase() + '/' + handover);
    assert.deepEqual(parseRoute(formatRoute(one)), one);
  }
  // A record on any other page is not written, and not read.
  for (const page of workspacePages.filter((p) => !recordPages.includes(p))) {
    const slug = page.toLowerCase();
    assert.equal(
      formatRoute({ view: 'page', circle, page, record: handover }),
      '#/c/' + circle + '/' + slug,
    );
    assert.equal(parseRoute('#/c/' + circle + '/' + slug + '/' + handover), null, page);
  }
  assert.equal(parseRoute('#/c/' + circle + '/vault/not-an-id'), null);
  assert.equal(parseRoute('#/c/' + circle + '/medications/' + handover + '/more'), null);
  assert.equal(parseRoute('#/c/' + circle + '/handovers/not-an-id'), null);
  assert.equal(parseRoute('#/c/' + circle + '/handovers/' + handover + '/more'), null);
});

test('an address is forgiven its case, a trailing slash and a query, and nothing else', () => {
  const vault = { view: 'page', circle, page: 'Vault' };
  assert.deepEqual(parseRoute('#/c/' + circle + '/VAULT'), vault);
  assert.deepEqual(parseRoute('#/c/' + circle + '/vault/'), vault);
  assert.deepEqual(parseRoute('#/c/' + circle + '/vault?from=email'), vault);
  // A circle with no page is its Overview; Settings with no section is Profile.
  assert.deepEqual(parseRoute('#/c/' + circle), { view: 'page', circle, page: 'Overview' });
  assert.deepEqual(parseRoute('#/settings'), { view: 'settings', section: 'Profile' });
  for (const nothing of [
    '',
    '#',
    '#/',
    '#x',
    '#/nowhere',
    '#/c',
    '#/c/not-an-id/vault',
    '#/c/' + circle + '/sync',
    '#/c/' + circle + 'f/vault',
    '#/settings/everything',
    '#/settings/profile/more',
    '#/create/more',
    '#invite=' + 'A'.repeat(43),
    '#c/' + circle + '/vault',
  ])
    assert.equal(parseRoute(nothing), null, nothing);
});

test('an address holds ids and page names only', () => {
  const longest = formatRoute({ view: 'page', circle, page: 'Handovers', record: handover });
  assert.match(longest, /^#\/c\/[0-9a-f]{24}\/[a-z]+\/[0-9a-f]{24}$/);
});

test('what is on screen decides the address; without a workspace there is none', () => {
  assert.equal(routeFor(state({ signedIn: false })), null);
  // Signed in before the first circle: the get-started screens have no address.
  assert.equal(routeFor(state({ circle: '', creating: true })), null);
  assert.deepEqual(routeFor(state()), { view: 'page', circle, page: 'Overview' });
  assert.deepEqual(routeFor(state({ circle: other, page: 'Team' })), {
    view: 'page',
    circle: other,
    page: 'Team',
  });
  // Settings and the create and join views are in front of the page behind them.
  assert.deepEqual(
    routeFor(state({ settings: true, section: 'Privacy and data', page: 'Vault' })),
    {
      view: 'settings',
      section: 'Privacy and data',
    },
  );
  assert.deepEqual(routeFor(state({ creating: true })), { view: 'create' });
  assert.deepEqual(routeFor(state({ joining: true })), { view: 'join' });
  // A record opened on its own counts on the pages that have records, and nowhere else.
  for (const page of recordPages)
    assert.deepEqual(routeFor(state({ page, record: handover })), {
      view: 'page',
      circle,
      page,
      record: handover,
    });
  assert.deepEqual(routeFor(state({ page: 'Timeline', record: handover })), {
    view: 'page',
    circle,
    page: 'Timeline',
  });
  // A page name the app does not know is Overview.
  assert.deepEqual(routeFor(state({ page: 'Sync' })), { view: 'page', circle, page: 'Overview' });
});

test('the tab title names the page and the product, never a person or a circle', () => {
  assert.equal(pageTitle(null, 'Ovi'), 'Ovi');
  assert.equal(pageTitle({ view: 'page', circle, page: 'Handovers' }, 'Ovi'), 'Handovers · Ovi');
  assert.equal(
    pageTitle({ view: 'settings', section: 'Account security' }, 'Ovi — Staging'),
    'Settings · Ovi — Staging',
  );
  assert.equal(pageTitle({ view: 'create' }, 'Ovi'), 'Create a care circle · Ovi');
  assert.equal(pageTitle({ view: 'join' }, 'Ovi'), 'Join a care circle · Ovi');
});

test('the number on a history entry says how far the browser moved', () => {
  assert.equal(historySteps(2, 5), -3);
  assert.equal(historySteps(6, 5), 1);
  assert.equal(historySteps(5, 5), 0);
  // An entry the browser made for a typed or followed address has no number: one step on.
  assert.equal(historySteps(undefined, 5), 1);
  assert.equal(historySteps(null, 5), 1);
  assert.equal(historySteps('4', 5), 1);
  assert.equal(historySteps(1.5, 5), 1);
});
