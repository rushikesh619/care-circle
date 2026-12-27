import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WAITING_LIMIT,
  barPages,
  behindMore,
  countBadge,
  countWords,
  menuPages,
  moreCount,
  morePages,
  onBar,
  pageIcons,
} from '../src/nav-rules.mts';
import { workspacePages } from '../src/route-rules.mts';

test('the menu has six pages, each with an icon and an address', () => {
  assert.deepEqual(menuPages, [
    'Overview',
    'Handovers',
    'Medications',
    'Vault',
    'Timeline',
    'Team',
  ]);
  for (const page of menuPages) {
    assert.equal(typeof pageIcons[page], 'string', page);
    assert.ok(pageIcons[page], page);
    // Every page of the menu is a page with an address (route-rules.mts).
    assert.ok(workspacePages.includes(page), page);
  }
  // No two pages share an icon.
  assert.equal(new Set(Object.values(pageIcons)).size, menuPages.length);
});

test("a phone's bar holds four pages; the rest are behind More, in menu order", () => {
  assert.deepEqual(barPages, ['Overview', 'Handovers', 'Medications', 'Vault']);
  assert.deepEqual(morePages, ['Timeline', 'Team']);
  // Together they are the menu, with nothing twice: four and "More" make the bar's five places.
  assert.deepEqual([...barPages, ...morePages], [...menuPages]);
  assert.equal(barPages.length + 1, 5);
  assert.equal(onBar('Vault'), true);
  assert.equal(onBar('Team'), false);
  assert.equal(behindMore('Timeline'), true);
  assert.equal(behindMore('Team'), true);
  assert.equal(behindMore('Overview'), false);
  // Notifications opens from the bell, and Settings is no page of the menu: neither marks "More".
  assert.equal(behindMore('Notifications'), false);
  assert.equal(behindMore(''), false);
});

test('a count is a figure up to nine, then "9+", and nothing for none', () => {
  assert.equal(countBadge(0), '');
  assert.equal(countBadge(-1), '');
  assert.equal(countBadge(Number.NaN), '');
  assert.equal(countBadge(1), '1');
  assert.equal(countBadge(9), '9');
  assert.equal(countBadge(10), '9+');
  assert.equal(countBadge(250), '9+');
  // The list is asked for one more than the badge can show, so "9+" is known to be true.
  assert.equal(WAITING_LIMIT, 10);
  assert.equal(countBadge(WAITING_LIMIT), '9+');
});

test('the count on Team is said in words; other pages have none', () => {
  assert.equal(countWords('Team', 0), '');
  assert.equal(countWords('Team', 1), '1 join request is waiting');
  assert.equal(countWords('Team', 2), '2 join requests are waiting');
  assert.equal(countWords('Team', 10), 'More than 9 join requests are waiting');
  assert.equal(countWords('Vault', 3), '');
  // "More" carries what is waiting behind it.
  assert.equal(moreCount({}), 0);
  assert.equal(moreCount({ Team: 3 }), 3);
  assert.equal(moreCount({ Team: 3, Overview: 5 }), 3);
});
