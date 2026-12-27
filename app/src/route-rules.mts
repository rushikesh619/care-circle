// Page addresses (UI/UX step 19). Every page of the signed-in app, and a handover opened on its
// own, has an address in the part of the URL after "#": a reload comes back to it, the
// browser's Back and Forward move between pages, and a link opens it. The fragment is never
// sent to the server, so nothing here reaches a request, a log line or a Referer header. An
// address holds page names and record ids only: no name, title or other care content.
//
//   #/c/<circle id>/<page>              a page of a care circle
//   #/c/<circle id>/handovers/<id>      one handover, shown first on Handovers
//   #/settings/<section>                Settings
//   #/create, #/join                    the "Create a care circle" and "Join" views
//
// Pure, so every rule is unit-tested. The browser side is in use-page-address.ts.
import { settingsSections, type SettingsSection } from './shell-rules.mts';

/** The pages of a care circle: the six in the menu, and Notifications, opened from the bell. */
export const workspacePages = [
  'Overview',
  'Handovers',
  'Medications',
  'Vault',
  'Timeline',
  'Team',
  'Notifications',
] as const;
export type WorkspacePage = (typeof workspacePages)[number];

export type Route =
  | { view: 'page'; circle: string; page: WorkspacePage; record?: string }
  | { view: 'settings'; section: SettingsSection }
  | { view: 'create' }
  | { view: 'join' };

/** Ids are the server's 24 hexadecimal characters; anything else in their place is no address. */
const recordId = /^[0-9a-f]{24}$/;

/**
 * The pages on which one record has an address of its own: a handover, a medicine, a document.
 * Opening such an address reads the record itself, never a document's content.
 */
export const recordPages: readonly WorkspacePage[] = ['Handovers', 'Medications', 'Vault'];
const hasRecords = (page: WorkspacePage): boolean => recordPages.includes(page);

const sectionSlugs: Record<SettingsSection, string> = {
  Profile: 'profile',
  Appearance: 'appearance',
  'Account security': 'security',
  'Notification settings': 'notifications',
  'Privacy and data': 'privacy',
};

const pageSlug = (page: WorkspacePage): string => page.toLowerCase();

/** The address of a route, as `location.hash` gives it ('' for no route). */
export function formatRoute(route: Route | null): string {
  if (!route) return '';
  if (route.view === 'settings') return '#/settings/' + sectionSlugs[route.section];
  if (route.view === 'create') return '#/create';
  if (route.view === 'join') return '#/join';
  return (
    '#/c/' +
    route.circle +
    '/' +
    pageSlug(route.page) +
    (hasRecords(route.page) && route.record ? '/' + route.record : '')
  );
}

/**
 * The route an address names; null when it names none (an empty or unknown address, an id that
 * is not one, a part too many). Only the exact form is taken: letters in another case, a
 * trailing slash on a page and a query are forgiven, nothing else.
 */
export function parseRoute(hash: string): Route | null {
  if (!hash.startsWith('#/')) return null;
  const parts = hash.slice(2).split('?')[0].toLowerCase().split('/');
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  const [first, second, third, fourth] = parts;
  if (first === 'create' || first === 'join') return parts.length === 1 ? { view: first } : null;
  if (first === 'settings') {
    if (parts.length > 2) return null;
    if (second === undefined) return { view: 'settings', section: 'Profile' };
    const section = settingsSections.find((s) => sectionSlugs[s] === second);
    return section ? { view: 'settings', section } : null;
  }
  if (first !== 'c' || parts.length > 4 || !recordId.test(second ?? '')) return null;
  const page = third === undefined ? 'Overview' : workspacePages.find((p) => pageSlug(p) === third);
  if (!page) return null;
  if (fourth === undefined) return { view: 'page', circle: second, page };
  if (!hasRecords(page) || !recordId.test(fourth)) return null;
  return { view: 'page', circle: second, page, record: fourth };
}

/** What the app has on screen, as far as an address can say it. */
export type RouteState = {
  signedIn: boolean;
  /** The open care circle; '' before the first one exists or is chosen. */
  circle: string;
  settings: boolean;
  section: SettingsSection;
  creating: boolean;
  joining: boolean;
  /** The open page of the circle. */
  page: string;
  /** The record shown on its own on the open page (a handover, medicine or document); '' for none. */
  record: string;
};

/**
 * The route of what is on screen. Null while there is no care workspace (signed out, or signed
 * in before the first circle): those screens have no address, and the address bar is left as
 * it is, so that a link opened signed out is still there after signing in.
 */
export function routeFor(state: RouteState): Route | null {
  if (!state.signedIn || !state.circle) return null;
  if (state.settings) return { view: 'settings', section: state.section };
  if (state.creating) return { view: 'create' };
  if (state.joining) return { view: 'join' };
  const page = workspacePages.find((p) => p === state.page) ?? 'Overview';
  return hasRecords(page) && state.record
    ? { view: 'page', circle: state.circle, page, record: state.record }
    : { view: 'page', circle: state.circle, page };
}

/**
 * The title of the browser tab and of the entry in its history: the page, then the product.
 * Never the recipient's or the circle's name, which would stay in the browser's history.
 */
export function pageTitle(route: Route | null, product: string): string {
  if (!route) return product;
  const page =
    route.view === 'settings'
      ? 'Settings'
      : route.view === 'create'
        ? 'Create a care circle'
        : route.view === 'join'
          ? 'Join a care circle'
          : route.page;
  return page + ' · ' + product;
}

/**
 * How many entries the browser's history moved, given the number written on the entry it
 * arrived at and the number of the entry the app was on. An entry with no number was made by
 * the browser for an address that was typed or followed from a link, and comes right after
 * the one the app was on.
 */
export function historySteps(arrivedAt: unknown, wasAt: number): number {
  return typeof arrivedAt === 'number' && Number.isInteger(arrivedAt) ? arrivedAt - wasAt : 1;
}
