// The simple view for the care recipient (UI/UX step 28). A member whose role in the open circle
// is care recipient sees three pages with plain names, larger type and "My day" in place of
// Today; "Show the full app" switches to the full workspace, kept per person, circle and device.
// Pure, so every rule is unit-tested; the hook is use-simple-view.ts and the page MyDay.tsx.
/** Only a care recipient gets the simple view (owner decision, 27 December 2026). */
export const simpleViewFor = (role: string): boolean => role === 'CARE_RECIPIENT';

export type SimplePage = 'Overview' | 'Medications' | 'Team';
/** The pages of the simple menu, in order (owner decision: My day, Medicines, Family). */
export const simplePages: readonly SimplePage[] = ['Overview', 'Medications', 'Team'];
/** Their names in the simple view, in the menu and as the page title. */
export const simpleLabels: Record<SimplePage, string> = {
  Overview: 'My day',
  Medications: 'Medicines',
  Team: 'Family',
};

const ID = /^[a-f0-9]{24}$/i;
/**
 * Where the choice of the full app is kept on this device: one key per person and circle, built
 * only from two record ids. '' when either id is not one, so nothing is kept.
 */
export function simpleViewKey(user: string, circle: string): string {
  return ID.test(user) && ID.test(circle) ? 'ovi.simple-view.v1:' + user + ':' + circle : '';
}
/** The stored value: 'full' means the person chose the full app; anything else, the simple view. */
export const choseFullApp = (stored: string | null | undefined): boolean => stored === 'full';

/** "Good morning", "Good afternoon" or "Good evening" for an hour of the circle's clock. */
export function greeting(hour: number, name: string): string {
  const part =
    hour >= 5 && hour < 12
      ? 'Good morning'
      : hour >= 12 && hour < 17
        ? 'Good afternoon'
        : 'Good evening';
  const first = name.trim().split(/\s+/)[0] ?? '';
  return first ? part + ', ' + first : part;
}

/** The title of a page: the simple name in the simple view, "Today" for Overview otherwise. */
export function pageHeading(page: string, simple: boolean): string {
  const simplePage = simple ? simplePages.find((p) => p === page) : undefined;
  if (simplePage) return simpleLabels[simplePage];
  return page === 'Overview' ? 'Today' : page;
}
