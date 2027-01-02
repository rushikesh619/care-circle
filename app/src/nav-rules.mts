// Rules for the workspace menu (UI/UX step 20): its pages and their icons, which of them sit on
// a phone's bottom bar and which behind "More", and how a count is shown. Pure, so every rule
// is unit-tested. The component is WorkspaceNav.tsx.
import type { IconName } from './ui/Icon';

/** The pages of the menu, in order. Notifications is not one: it opens from the header bell. */
export const menuPages = [
  'Overview',
  'Handovers',
  'Medications',
  'Vault',
  'Timeline',
  'Team',
] as const;
export type MenuPage = (typeof menuPages)[number];

export const pageIcons: Record<MenuPage, IconName> = {
  Overview: 'home',
  Handovers: 'clipboard',
  Medications: 'pill',
  Vault: 'file',
  Timeline: 'clock',
  Team: 'people',
};

/**
 * A phone's bottom bar has room for five: the four pages used through the day, then "More",
 * which opens a sheet with the rest.
 */
export const barPages: readonly MenuPage[] = ['Overview', 'Handovers', 'Medications', 'Vault'];
export const morePages: readonly MenuPage[] = menuPages.filter((p) => !barPages.includes(p));
export const onBar = (page: MenuPage): boolean => barPages.includes(page);
/** "More" is marked as the place the person is when the open page is behind it. */
export const behindMore = (page: string): boolean => morePages.some((p) => p === page);

/** How many waiting join requests are asked for; one more than the badge can show. */
export const WAITING_LIMIT = 10;

/** The figure in a count badge: '' for none, "9+" beyond nine. */
export function countBadge(count: number): string {
  if (!Number.isFinite(count) || count < 1) return '';
  return count > 9 ? '9+' : String(Math.floor(count));
}

/** What a count on a menu item means, in words, for a screen reader. */
export function countWords(page: MenuPage, count: number): string {
  if (page !== 'Team' || !countBadge(count)) return '';
  if (count > 9) return 'More than 9 join requests are waiting';
  return count === 1
    ? '1 join request is waiting'
    : Math.floor(count) + ' join requests are waiting';
}

/** The counts the menu shows: so far, join requests waiting for an administrator, on Team. */
export type MenuCounts = Partial<Record<MenuPage, number>>;
/** What is waiting behind "More": the sum of the counts of the pages behind it. */
export const moreCount = (counts: MenuCounts): number =>
  morePages.reduce((sum, p) => sum + (counts[p] ?? 0), 0);
