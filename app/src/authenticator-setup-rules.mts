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

/**
 * The screens of a first setup. `quick` is the one-screen path; `app`, `add` and `code` are the
 * guided one.
 */
export type SetupStage = 'choose' | 'quick' | 'app' | 'add' | 'code';

/** The guided path's steps as the stepper names them; the last is the recovery codes. */
export const guidedSteps = (product: string): string[] => [
  'Get an app',
  'Add ' + product,
  'Type the code',
  'Save codes',
];

/** Where a guided screen stands in the stepper, counted from 0. */
export function guidedStepIndex(stage: SetupStage | 'codes'): number {
  return stage === 'codes' ? 3 : stage === 'code' ? 2 : stage === 'add' ? 1 : 0;
}

/** The server keeps an unconfirmed setup key for ten minutes (`/auth/mfa/enroll`). */
export const ENROLLMENT_LIFETIME_MS = 10 * 60 * 1000;
/**
 * A screen that shows the key reuses one issued less than this long ago, so going back and
 * forth does not change a key the person may already have added; an older one is replaced,
 * so there is time left to add it and type its code.
 */
export const ENROLLMENT_REUSE_MS = 5 * 60 * 1000;

/** Whether the key was issued so long ago that the server no longer accepts its code. */
export const enrollmentExpired = (issuedAt: number, now: number): boolean =>
  now - issuedAt >= ENROLLMENT_LIFETIME_MS;

/**
 * Whether moving to a screen has to ask the server for a new setup key first. Only the screens
 * that show the key ask (`quick`, `add`), which is why the opening screen and "Get an app" do
 * not start the ten minutes. Coming back from the code step keeps the key that is already in
 * the person's app for as long as the server accepts it.
 */
export function needsNewEnrollment(
  to: SetupStage,
  from: SetupStage,
  issuedAt: number | null,
  now: number,
): boolean {
  if (to !== 'quick' && to !== 'add') return false;
  if (issuedAt === null) return true;
  const age = now - issuedAt;
  return age >= (from === 'code' ? ENROLLMENT_LIFETIME_MS : ENROLLMENT_REUSE_MS);
}

/** What a refused confirmation means, and where the screen says so. */
export type SetupProblem = {
  /** `code`: under the code field. `expired`: above the form, with a way to start again. */
  at: 'code' | 'form' | 'expired';
  text: string;
};
export const SETUP_EXPIRED: SetupProblem = {
  at: 'expired',
  text:
    'This setup has timed out: a setup key works for 10 minutes. Start again and add the new ' +
    'key to your app. The earlier one no longer works, so remove it from the app.',
};

/**
 * Plain words for a refusal of `/auth/mfa/confirm`, or null for anything the person cannot act
 * on (the caller reports that with its reference). A wrong code is answered `MFA_REQUIRED`; a
 * setup the server no longer holds is `INVALID_REQUEST`.
 */
export function confirmProblem(code: unknown): SetupProblem | null {
  if (code === 'MFA_REQUIRED')
    return {
      at: 'code',
      text:
        'That code was not accepted. Wait for the app to show a new code, then type that one. ' +
        'If it keeps happening, check that your phone sets its date and time automatically.',
    };
  if (code === 'INVALID_REQUEST') return SETUP_EXPIRED;
  if (code === 'RATE_LIMITED')
    return { at: 'form', text: 'Too many attempts. Wait a few minutes, then try again.' };
  if (code === 'MFA_ALREADY_ENABLED')
    return {
      at: 'form',
      text: 'Two-step sign-in is already set up for this account. Reload the page to continue.',
    };
  return null;
}

/** Which app store the device in hand uses; a computer is shown both. */
export type Store = 'play' | 'app-store';
export function deviceStores(device: Device): Store[] {
  if (/\bAndroid\b/.test(device.userAgent)) return ['play'];
  if (/\b(iPhone|iPad|iPod)\b/.test(device.userAgent)) return ['app-store'];
  // An iPad that asks for desktop sites (see isHandheld).
  if (isHandheld(device)) return ['app-store'];
  return ['play', 'app-store'];
}

const STORE_NAMES: Record<Store, string> = { play: 'Google Play', 'app-store': 'the App Store' };
/**
 * The two free authenticator apps the guide names, with their store pages. The addresses were
 * opened and checked on 26 Dec 2026; each is the store's own page for the publisher's app.
 */
export const AUTHENTICATOR_APPS: { name: string; pages: Record<Store, string> }[] = [
  {
    name: 'Google Authenticator',
    pages: {
      play: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
      'app-store': 'https://apps.apple.com/app/google-authenticator/id388497605',
    },
  },
  {
    name: 'Microsoft Authenticator',
    pages: {
      play: 'https://play.google.com/store/apps/details?id=com.azure.authenticator',
      'app-store': 'https://apps.apple.com/app/microsoft-authenticator/id983156458',
    },
  },
];

export type StoreLink = { app: string; label: string; href: string };
/** The store links to offer on this device: one per app on a phone, both stores on a computer. */
export function storeLinks(device: Device): StoreLink[] {
  const stores = deviceStores(device);
  return AUTHENTICATOR_APPS.flatMap((app) =>
    stores.map((store) => ({
      app: app.name,
      label: app.name + ' on ' + STORE_NAMES[store],
      href: app.pages[store],
    })),
  );
}
