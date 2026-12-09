// Synthetic operator-only challenge issuer. Not email delivery or verified ownership.
import mongoose from 'mongoose';
import { connect, tx } from './db.mjs';
import { identifier, verificationCode, keyedHash } from './identity.mjs';
const email = identifier(process.argv[2] || ''),
  db = await connect(),
  code = verificationCode(),
  now = new Date();
try {
  await tx(async (session) => {
    const u = await db
      .collection('users')
      .findOne({ emailNormalized: email, synthetic: true, emailVerifiedAt: null }, { session });
    if (!u) throw new Error('No pending synthetic registration.');
    await db
      .collection('users')
      .updateOne({ _id: u._id }, { $inc: { challengeFence: 1 } }, { session });
    await db
      .collection('identity_challenges')
      .updateMany(
        { userId: u._id, purpose: 'SYNTHETIC_VERIFY', consumedAt: null },
        { $set: { consumedAt: now } },
        { session },
      );
    await db
      .collection('identity_challenges')
      .insertOne(
        {
          userId: u._id,
          purpose: 'SYNTHETIC_VERIFY',
          secretHash: keyedHash(process.env.JWT_SECRET, email + ':' + code),
          expiresAt: new Date(+now + 600000),
          purgeAfter: new Date(+now + 86400000),
          consumedAt: null,
        },
        { session },
      );
  });
  console.log('Synthetic verification code (10 minutes; never share): ' + code);
} finally {
  await mongoose.disconnect();
}
