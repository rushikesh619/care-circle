// Local operator challenge issuer, used when email delivery is not configured.
// Prints the code to the operator's terminal; it is not proof of contact ownership.
import mongoose from 'mongoose';
import { connect } from './db.mts';
import { identifier } from './identity.mts';
import { issueChallenge } from './challenges.mts';
import { loadKeyring } from './keys.mts';
const challengeKey = loadKeyring().current.key('challenge');
const reset = process.argv[3] === '--reset';
const email = identifier(process.argv[2] || ''),
  db = await connect();
try {
  const code = await issueChallenge(
    db,
    challengeKey,
    email,
    reset ? 'SYNTHETIC_PASSWORD_RESET' : 'SYNTHETIC_VERIFY',
    new Date(),
    0, // The operator is not subject to the self-service resend cooldown.
  );
  if (code === null) throw new Error('No eligible synthetic account.');
  console.log(
    'Synthetic ' +
      (reset ? 'password reset' : 'verification') +
      ' code (10 minutes; never share): ' +
      code,
  );
} finally {
  await mongoose.disconnect();
}
