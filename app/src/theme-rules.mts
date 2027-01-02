// Light and dark colours: the choice kept on this device and the colours it gives. No DOM here;
// theme.ts applies the result to the page.

/** Where the choice is kept: one value per device and browser, never sent to the server. */
export const THEME_KEY = 'ovi.theme.v1';

export const themeChoices = [
  { value: 'device', label: 'Same as device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
] as const;
export type ThemeChoice = (typeof themeChoices)[number]['value'];
export type Theme = 'light' | 'dark';

/** The stored choice; anything missing or unknown means "Same as device". */
export function readChoice(stored: string | null | undefined): ThemeChoice {
  return themeChoices.find((c) => c.value === stored)?.value ?? 'device';
}

/** The colours in use: the choice, or the device's own setting for "Same as device". */
export function resolveTheme(choice: ThemeChoice, deviceDark: boolean): Theme {
  if (choice === 'device') return deviceDark ? 'dark' : 'light';
  return choice;
}

/**
 * Colour of the browser's own bars on a phone (meta theme-color): the brand's teal on light,
 * the dark page colour on dark, so the bar does not glare above a dark page.
 */
export const barColour: Record<Theme, string> = { light: '#087b70', dark: '#0a0d12' };

/** The line under the choice, saying what is in use now. */
export function themeHint(choice: ThemeChoice, theme: Theme): string {
  if (choice === 'device')
    return theme === 'dark'
      ? 'Follows this device, which is set to dark now.'
      : 'Follows this device, which is set to light now.';
  return theme === 'dark' ? 'Dark colours on this device.' : 'Light colours on this device.';
}
