// Rules for the signed-out card: which screen it shows, what the screen asks for, what its
// button says, and where a refusal is explained. The server repeats every check; nothing here
// grants anything.
import { PASSWORD_RULE } from './account-rules.mts';
import { identityError } from './identity-code-rules.mts';
import { isConnectionFailure } from './offline-rules.mts';

/** What the card is doing, as the requests see it. */
export type IdentityMode =
  | 'login'
  | 'register'
  | 'verify'
  | 'fixture'
  | 'reset-request'
  | 'reset-confirm';

/** The screen the person sees. Signing in has two: the password, then the second step. */
export type IdentityView =
  | 'sign-in'
  | 'second-step'
  | 'register'
  | 'verify'
  | 'reset-request'
  | 'reset-confirm'
  | 'fixture';

/** The second step shows only once the server has asked for it. */
export function identityView(mode: IdentityMode, needsSecondStep: boolean): IdentityView {
  if (mode === 'login') return needsSecondStep ? 'second-step' : 'sign-in';
  return mode;
}

const titles: Record<IdentityView, string> = {
  'sign-in': 'Welcome back',
  'second-step': 'Two-step sign-in',
  register: 'Create your account',
  verify: 'Verify your email',
  'reset-request': 'Reset your password',
  'reset-confirm': 'Confirm password reset',
  fixture: 'Open fixture session',
};
export const viewTitle = (view: IdentityView): string => titles[view];

export type ViewFields = { name: boolean; email: boolean; password: boolean; code: boolean };

/**
 * The fields a screen shows. `carried` is true when the email address (and, for verifying, the
 * password) was typed on the screen before this one in the same visit: it is kept and sent, not
 * asked for again. After a reload nothing is carried, so the screen asks.
 */
export function viewFields(view: IdentityView, carried: boolean): ViewFields {
  switch (view) {
    case 'sign-in':
      return { name: false, email: true, password: true, code: false };
    case 'second-step':
      return { name: false, email: false, password: false, code: true };
    case 'register':
      return { name: true, email: true, password: true, code: false };
    case 'verify':
      return { name: false, email: !carried, password: !carried, code: true };
    case 'reset-request':
      return { name: false, email: true, password: false, code: false };
    case 'reset-confirm':
      return { name: false, email: !carried, password: true, code: true };
    case 'fixture':
      return { name: false, email: false, password: false, code: false };
  }
}

/** A password is being chosen on this screen, not repeated: its rule is shown under the field. */
export const choosesPassword = (view: IdentityView): boolean =>
  view === 'register' || view === 'reset-confirm';

/** The label of the code field on a screen that has one. */
export function codeLabel(view: IdentityView, recovery: boolean): string {
  if (view === 'reset-confirm') return 'Reset code';
  if (view === 'verify') return 'Verification code';
  return recovery ? 'Recovery code' : 'Authenticator code';
}

const actions: Record<IdentityView, string> = {
  'sign-in': 'Sign in',
  'second-step': 'Confirm and sign in',
  register: 'Create account',
  verify: 'Verify and sign in',
  'reset-request': 'Request reset code',
  'reset-confirm': 'Reset password',
  fixture: 'Sign in',
};
/** What the screen's main button says. */
export const submitLabel = (view: IdentityView, busy: boolean): string =>
  busy ? 'Please wait…' : actions[view];

/** Where a refusal is shown: under the code field, or at the top of the form. */
export type IdentityProblem = { at: 'form' | 'code'; text: string };

const UNREACHABLE = 'Ovi could not be reached. Check your connection and try again.';
const SECOND_STEP_REFUSED =
  'That code was not accepted. Enter a fresh six-digit code from your authenticator app.';
const RECOVERY_REFUSED =
  'That recovery code was not accepted. Check it, or use another unused code.';

/** The server asked for the second step again: the code just sent was not accepted. */
export const secondStepRefused = (recovery: boolean): IdentityProblem => ({
  at: 'code',
  text: recovery ? RECOVERY_REFUSED : SECOND_STEP_REFUSED,
});

const modes: Record<IdentityView, IdentityMode> = {
  'sign-in': 'login',
  'second-step': 'login',
  register: 'register',
  verify: 'verify',
  'reset-request': 'reset-request',
  'reset-confirm': 'reset-confirm',
  fixture: 'fixture',
};

/**
 * A refusal the person can act on, with the place to show it on the card. Null for anything
 * else: the caller reports that as a failure, with its reference.
 */
export function identityProblem(
  view: IdentityView,
  error: unknown,
  fields: ViewFields,
): IdentityProblem | null {
  if (isConnectionFailure(error)) return { at: 'form', text: UNREACHABLE };
  if (!(error instanceof Error)) return null;
  const code = error.message;
  if (code === 'RATE_LIMITED') return { at: 'form', text: identityError(modes[view], error) };
  if (code === 'INVALID_CREDENTIALS') {
    if (view === 'reset-confirm')
      return { at: 'code', text: identityError('reset-confirm', error) };
    if (view === 'verify')
      // With the password carried over, only the code can be wrong.
      return fields.password
        ? { at: 'form', text: identityError('verify', error) }
        : { at: 'code', text: identityError('reset-confirm', error) };
    if (view === 'sign-in' || view === 'second-step')
      return { at: 'form', text: identityError('login', error) };
    return null;
  }
  if (code === 'VALIDATION_FAILED') {
    if (view === 'register')
      return {
        at: 'form',
        text: 'Check the email address, and choose a password of ' + PASSWORD_RULE + '.',
      };
    if (view === 'reset-confirm')
      return { at: 'form', text: 'Choose a new password of ' + PASSWORD_RULE + '.' };
    return null;
  }
  if (code === 'SYNTHETIC_IDENTIFIER_REQUIRED' && view === 'register')
    return {
      at: 'form',
      text: 'Use your invited email address or a fictional @example.test address.',
    };
  return null;
}
