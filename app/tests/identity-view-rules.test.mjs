import assert from 'node:assert/strict';
import test from 'node:test';
import {
  choosesPassword,
  codeLabel,
  identityProblem,
  identityView,
  secondStepRefused,
  submitLabel,
  viewFields,
  viewTitle,
} from '../src/identity-view-rules.mts';
import { ConnectionError } from '../src/offline-rules.mts';

const views = [
  'sign-in',
  'second-step',
  'register',
  'verify',
  'reset-request',
  'reset-confirm',
  'fixture',
];
const refused = (code) => new Error(code);

test('signing in is two screens; every other mode is its own screen', () => {
  assert.equal(identityView('login', false), 'sign-in');
  assert.equal(identityView('login', true), 'second-step');
  for (const mode of ['register', 'verify', 'fixture', 'reset-request', 'reset-confirm']) {
    assert.equal(identityView(mode, false), mode);
    // A second step left over from an earlier sign-in never changes another screen.
    assert.equal(identityView(mode, true), mode);
  }
});

test('every screen has a title and a button of its own', () => {
  const titles = views.map(viewTitle);
  assert.equal(new Set(titles).size, views.length);
  assert.equal(viewTitle('sign-in'), 'Welcome back');
  assert.equal(viewTitle('second-step'), 'Two-step sign-in');
  assert.equal(viewTitle('verify'), 'Verify your email');
  assert.deepEqual(
    views.map((view) => submitLabel(view, false)),
    [
      'Sign in',
      'Confirm and sign in',
      'Create account',
      'Verify and sign in',
      'Request reset code',
      'Reset password',
      'Sign in',
    ],
  );
  for (const view of views) assert.equal(submitLabel(view, true), 'Please wait…');
});

test('a screen asks only for what the screen before it did not already collect', () => {
  assert.deepEqual(viewFields('sign-in', false), {
    name: false,
    email: true,
    password: true,
    code: false,
  });
  assert.deepEqual(viewFields('register', false), {
    name: true,
    email: true,
    password: true,
    code: false,
  });
  // The second step never asks again for what was just typed.
  for (const carried of [false, true])
    assert.deepEqual(viewFields('second-step', carried), {
      name: false,
      email: false,
      password: false,
      code: true,
    });
  // Straight after registering: the code only. After a reload: everything the request needs.
  assert.deepEqual(viewFields('verify', true), {
    name: false,
    email: false,
    password: false,
    code: true,
  });
  assert.deepEqual(viewFields('verify', false), {
    name: false,
    email: true,
    password: true,
    code: true,
  });
  assert.deepEqual(viewFields('reset-request', false), {
    name: false,
    email: true,
    password: false,
    code: false,
  });
  // A reset always asks for the new password; the address only when it is not carried over.
  assert.deepEqual(viewFields('reset-confirm', true), {
    name: false,
    email: false,
    password: true,
    code: true,
  });
  assert.equal(viewFields('reset-confirm', false).email, true);
  assert.deepEqual(viewFields('fixture', false), {
    name: false,
    email: false,
    password: false,
    code: false,
  });
});

test('every request still has what it sends: a hidden field is one that is carried', () => {
  // verify sends identifier, code and password; reset-confirm the same with the new password.
  for (const carried of [false, true]) {
    const verify = viewFields('verify', carried);
    assert.equal(verify.code, true);
    assert.equal(verify.email || carried, true);
    assert.equal(verify.password || carried, true);
    const reset = viewFields('reset-confirm', carried);
    assert.equal(reset.code && reset.password, true);
    assert.equal(reset.email || carried, true);
  }
});

test('the password rule is shown only where a password is chosen', () => {
  assert.deepEqual(views.filter(choosesPassword), ['register', 'reset-confirm']);
});

test('the code field is named for the code it takes', () => {
  assert.equal(codeLabel('verify', false), 'Verification code');
  assert.equal(codeLabel('reset-confirm', false), 'Reset code');
  assert.equal(codeLabel('second-step', false), 'Authenticator code');
  assert.equal(codeLabel('second-step', true), 'Recovery code');
  // A recovery code exists only at the second step.
  assert.equal(codeLabel('verify', true), 'Verification code');
});

test('a wrong sign-in is explained above the form, without saying which part was wrong', () => {
  const problem = identityProblem(
    'sign-in',
    refused('INVALID_CREDENTIALS'),
    viewFields('sign-in', false),
  );
  assert.equal(problem.at, 'form');
  assert.match(problem.text, /^That email address or password is not correct\./);
});

test('a refused code is explained at the code field when only the code can be wrong', () => {
  const carried = identityProblem(
    'verify',
    refused('INVALID_CREDENTIALS'),
    viewFields('verify', true),
  );
  assert.deepEqual(carried, {
    at: 'code',
    text: 'That code is not correct or has expired. Check it, or request a new code.',
  });
  // With the password on screen too, either may be wrong: the message says so, above both.
  const typed = identityProblem(
    'verify',
    refused('INVALID_CREDENTIALS'),
    viewFields('verify', false),
  );
  assert.equal(typed.at, 'form');
  assert.match(typed.text, /^That code or password is not correct/);
  for (const carriedOver of [false, true])
    assert.equal(
      identityProblem(
        'reset-confirm',
        refused('INVALID_CREDENTIALS'),
        viewFields('reset-confirm', carriedOver),
      ).at,
      'code',
    );
});

test('a second request for the second step means the code was not accepted', () => {
  assert.deepEqual(secondStepRefused(false), {
    at: 'code',
    text: 'That code was not accepted. Enter a fresh six-digit code from your authenticator app.',
  });
  assert.deepEqual(secondStepRefused(true), {
    at: 'code',
    text: 'That recovery code was not accepted. Check it, or use another unused code.',
  });
});

test('too many attempts and a lost connection are explained on every screen', () => {
  for (const view of views) {
    const fields = viewFields(view, false);
    assert.deepEqual(identityProblem(view, refused('RATE_LIMITED'), fields), {
      at: 'form',
      text: 'Too many attempts. Please wait a while before trying again.',
    });
    assert.deepEqual(identityProblem(view, new ConnectionError(), fields), {
      at: 'form',
      text: 'Ovi could not be reached. Check your connection and try again.',
    });
  }
});

test('a refused registration or new password names the rule', () => {
  assert.deepEqual(
    identityProblem('register', refused('VALIDATION_FAILED'), viewFields('register', false)),
    {
      at: 'form',
      text: 'Check the email address, and choose a password of 12 characters or more.',
    },
  );
  assert.deepEqual(
    identityProblem(
      'reset-confirm',
      refused('VALIDATION_FAILED'),
      viewFields('reset-confirm', true),
    ),
    { at: 'form', text: 'Choose a new password of 12 characters or more.' },
  );
  assert.match(
    identityProblem(
      'register',
      refused('SYNTHETIC_IDENTIFIER_REQUIRED'),
      viewFields('register', false),
    ).text,
    /@example\.test address\.$/,
  );
});

test('anything else is left to the caller, which reports it with its reference', () => {
  for (const view of views) {
    const fields = viewFields(view, false);
    for (const code of [
      'DEPENDENCY_UNAVAILABLE',
      'REQUEST_FAILED',
      'VERSION_CONFLICT',
      'MFA_REQUIRED',
    ])
      assert.equal(identityProblem(view, refused(code), fields), null, view + ' ' + code);
    assert.equal(identityProblem(view, 'not an error', fields), null);
    assert.equal(identityProblem(view, null, fields), null);
  }
  // These refusals belong to other screens and are not guessed at elsewhere.
  assert.equal(
    identityProblem(
      'reset-request',
      refused('INVALID_CREDENTIALS'),
      viewFields('reset-request', false),
    ),
    null,
  );
  assert.equal(
    identityProblem('sign-in', refused('VALIDATION_FAILED'), viewFields('sign-in', false)),
    null,
  );
  assert.equal(
    identityProblem(
      'sign-in',
      refused('SYNTHETIC_IDENTIFIER_REQUIRED'),
      viewFields('sign-in', false),
    ),
    null,
  );
});
