// Rules for the workspace header and the Settings page, kept pure so they can be unit tested.

export const settingsSections = [
  'Profile',
  'Appearance',
  'Account security',
  'Notification settings',
  'Privacy and data',
] as const;
export type SettingsSection = (typeof settingsSections)[number];

/** What each Settings section holds, shown under its title. */
export const sectionSummary: Record<SettingsSection, string> = {
  Profile: 'Your picture and the name your care circles see.',
  Appearance: 'Light or dark colours on this device.',
  'Account security': 'Password, two-step sign-in and the devices you are signed in on.',
  'Notification settings': 'Which updates reach you, and whether they are also emailed.',
  'Privacy and data':
    'Export or correct your data, choose what this device keeps, or delete your account.',
};

/** Stable element id for a section, e.g. "settings-account-security". */
export const sectionId = (section: SettingsSection) =>
  'settings-' + section.toLowerCase().replaceAll(' ', '-');

/**
 * Up to two letters for an avatar: the first letter of the first and of the last word. Works on
 * whole characters, so names in Devanagari or with accents are not cut in half.
 */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = Array.from(words[0])[0] ?? '';
  const last = words.length > 1 ? (Array.from(words[words.length - 1])[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/**
 * Why the header cannot act right now, in words for the control's title; '' when it can.
 * Offline wins over busy because it lasts longer and the user can do something about it.
 */
export function headerBlocked(state: { online: boolean; busy: boolean; pending: boolean }): string {
  if (!state.online) return 'Needs a connection';
  if (state.pending) return 'Finish the unconfirmed request in Sync first';
  if (state.busy) return 'Please wait';
  return '';
}
