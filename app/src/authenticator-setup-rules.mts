// Rules for the authenticator setup screen. The server issues the enrolment (its secret and
// its otpauth address) and checks the code; nothing here grants anything.

type Device = { userAgent: string; maxTouchPoints: number };

/**
 * Whether the browser runs on a phone or tablet. There the authenticator app is on the same
 * device, so its camera cannot scan a code shown on its own screen: the screen offers to open
 * the app instead. An iPad that asks for desktop sites calls itself a Mac; a Mac has no touch
 * screen, so touch points tell the two apart.
 */
export function isHandheld(device: Device): boolean {
  if (/\b(Android|iPhone|iPad|iPod)\b/.test(device.userAgent)) return true;
  return /\bMacintosh\b/.test(device.userAgent) && device.maxTouchPoints > 1;
}

/** Longest enrolment address turned into a link; the API allows up to 1,000 characters. */
export const MAX_AUTHENTICATOR_LINK_LENGTH = 1000;
const totpAddress = /^otpauth:\/\/totp\/[^\s?#]+\?(?:[^\s#]*&)?secret=[A-Z2-7]{16,}(?:&[^\s#]*)?$/;

/**
 * The enrolment address as a link that opens the device's authenticator app, or null when it
 * is not a time-based one-time-password address. Only that one scheme is ever put in a link,
 * so nothing else an answer might carry can be followed.
 */
export function authenticatorLink(uri: string): string | null {
  // `$` also matches before a final line break, so white space is ruled out first.
  return uri.length <= MAX_AUTHENTICATOR_LINK_LENGTH && !/\s/.test(uri) && totpAddress.test(uri)
    ? uri
    : null;
}
