// Local operator challenge issuer, used when email delivery is not configured.
// Prints the code to the operator's terminal; it is not proof of contact ownership.
// Usage: node --env-file=.env server/issue-verification.mjs <email> [--reset]
//   without --reset: email verification code for an unverified account
//   with --reset:    password reset code for a verified account (forgotten password)
import mongoose from 'mongoose';
import { connect } from './db.mts';
import { identifier } from './identity.mts';
import { issueChallenge } from './challenges.mts';
import { loadKeyring } from './keys.mts';

const USAGE = 'Usage: node --env-file=.env server/issue-verification.mjs <email> [--reset]';

/** Prints one plain reason and exits non-zero, instead of a stack trace. */
function fail(reason: string): never {
  console.error('Failed: ' + reason);
  process.exit(1);
}

const raw = process.argv[2] || '';
const extra = process.argv[3];
if (!raw || raw.startsWith('-')) fail('no email given.\n' + USAGE);
if (extra !== undefined && extra !== '--reset')
  fail('unknown option "' + extra + '"; the only option is --reset.\n' + USAGE);
const reset = extra === '--reset';

let email: string;
try {
  email = identifier(raw);
} catch {
  fail(
    '"' +
      raw +
      '" is not allowed by this environment\'s synthetic identifier policy ' +
      '(only synthetic test addresses, such as @example.test, can be used).',
  );
}

let challengeKey;
try {
  challengeKey = loadKeyring().current.key('challenge');
} catch (e) {
  fail('could not load the signing keys (is JWT_SECRET set in .env?): ' + (e as Error).message);
}

const db = await connect();
try {
  const code = await issueChallenge(
    db,
    challengeKey,
    email,
    reset ? 'SYNTHETIC_PASSWORD_RESET' : 'SYNTHETIC_VERIFY',
    new Date(),
    0, // The operator is not subject to the self-service resend cooldown.
  );
  if (code === null) {
    // Read-only diagnosis so the operator knows which condition failed.
    const user = await db
      .collection('users')
      .findOne(
        { emailNormalized: email },
        { projection: { synthetic: 1, disabledAt: 1, emailVerifiedAt: 1 } },
      );
    const reason = !user
      ? 'no account is registered with ' + email + '; sign up first.'
      : !user.synthetic
        ? email + ' is not a synthetic account; codes are only issued for synthetic accounts.'
        : user.disabledAt
          ? email + ' is disabled; re-enable it before issuing a code.'
          : reset
            ? email +
              ' is not verified yet, so it cannot reset its password. ' +
              'Run without --reset to get a verification code.'
            : email +
              ' is already verified, so it needs no verification code. ' +
              'If you forgot the password, run again with --reset to get a password reset code.';
    console.error('Failed: ' + reason);
    process.exitCode = 1;
  } else {
    console.log(
      'Synthetic ' +
        (reset ? 'password reset' : 'verification') +
        ' code for ' +
        email +
        ' (10 minutes; never share): ' +
        code,
    );
  }
} catch (e) {
  console.error('Failed: ' + (e as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
