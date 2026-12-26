// Key maintenance: re-encrypts every sealed value that is not under the current key, either a
// legacy three-part ciphertext or one made under JWT_SECRET_PREVIOUS, so the previous secret
// can be retired. Prints counts only. Safe to re-run: each update is conditional on the value
// it read, and values already under the current key are left alone. `--dry-run` reports what
// would change without writing. Bound-invite hashes without a key id cannot be moved (the
// e-mail they hash is not stored); they stay readable through the raw secrets until the invite
// expires, 72 hours after creation. Run it only once every server reading the database runs
// code that understands key ids.
import mongoose from 'mongoose';
import { connect } from './db.mts';
import { loadKeyring, needsReseal } from './keys.mts';
import { seal, unseal } from './identity.mts';
import {
  protectInvite,
  protectInviteEmail,
  recoverInvite,
  recoverInviteEmail,
} from './invite-crypto.mts';

const dryRun = process.argv.includes('--dry-run');
const ring = loadKeyring();
const db = await connect();

type Sealed = { _id: mongoose.Types.ObjectId; [field: string]: unknown };
const objectId = (value: unknown) => (value instanceof mongoose.Types.ObjectId ? value : null);

async function resealField(
  collection: string,
  field: string,
  next: (row: Sealed, value: string) => string | null,
) {
  const rows = await db
    .collection<Sealed>(collection)
    .find({ [field]: { $type: 'string' } })
    .toArray();
  let moved = 0,
    current = 0,
    failed = 0;
  for (const row of rows) {
    const value = row[field];
    if (typeof value !== 'string') continue;
    if (!needsReseal(value, ring)) {
      current++;
      continue;
    }
    let replacement: string | null = null;
    try {
      replacement = next(row, value);
    } catch {
      replacement = null;
    }
    if (replacement === null) {
      failed++;
      continue;
    }
    if (dryRun) {
      moved++;
      continue;
    }
    const result = await db
      .collection(collection)
      .updateOne({ _id: row._id, [field]: value }, { $set: { [field]: replacement } });
    if (result.matchedCount === 1) moved++;
    else failed++;
  }
  console.log(
    collection +
      '.' +
      field +
      ': ' +
      moved +
      (dryRun ? ' would be re-encrypted, ' : ' re-encrypted, ') +
      current +
      ' already current, ' +
      failed +
      ' not recoverable.',
  );
  return failed;
}

try {
  console.log(
    (dryRun ? 'Reseal dry run: ' : 'Reseal: ') +
      'current key id ' +
      ring.current.id +
      (ring.previous ? ', previous ' + ring.previous.id : ', no previous secret') +
      '.',
  );
  let failures = 0;
  failures += await resealField('users', 'mfaSecretEncrypted', (_row, value) =>
    seal(unseal(value, ring), ring),
  );
  failures += await resealField('mfa_enrollments', 'secretEncrypted', (_row, value) =>
    seal(unseal(value, ring), ring),
  );
  failures += await resealField('group_invites', 'tokenEncrypted', (row, value) => {
    const groupId = objectId(row.groupId),
      invitedBy = objectId(row.invitedBy);
    if (!groupId || !invitedBy || typeof row.tokenHash !== 'string') return null;
    const invite = {
      _id: row._id,
      groupId,
      invitedBy,
      tokenHash: row.tokenHash,
      tokenEncrypted: value,
    };
    const token = recoverInvite(invite, ring);
    return token ? protectInvite(token, invite, ring) : null;
  });
  failures += await resealField('group_invites', 'intendedEmailEncrypted', (row, value) => {
    const groupId = objectId(row.groupId),
      invitedBy = objectId(row.invitedBy);
    if (!groupId || !invitedBy) return null;
    const invite = { _id: row._id, groupId, invitedBy, intendedEmailEncrypted: value };
    const email = recoverInviteEmail(invite, ring);
    return email ? protectInviteEmail(email, invite, ring) : null;
  });
  console.log(
    failures
      ? 'Finished with values that could not be recovered; inspect them before retiring the previous secret.'
      : dryRun
        ? 'Dry run complete; nothing was written.'
        : 'Reseal complete. Remove JWT_SECRET_PREVIOUS once every bound invite created before the rotation has expired.',
  );
  if (failures) process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
