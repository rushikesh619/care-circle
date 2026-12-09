// Synthetic operator-only challenge issuer. Not email delivery or verified ownership.
import mongoose from 'mongoose';
import { connect, tx } from './db.mts';
import { identifier, verificationCode, keyedHash } from './identity.mts';
import { ensure } from './rules.mts';
const jwtSecret = process.env.JWT_SECRET;
ensure(
  typeof jwtSecret === 'string' && Buffer.byteLength(jwtSecret) >= 32,
  503,
  'DEPENDENCY_UNAVAILABLE',
);
const email = identifier(process.argv[2] || ''),
  db = await connect(),
  code = verificationCode(),
  now = new Date();
try {
  await tx(async (session) => {
    const u = await db
      .collection<{
        _id: mongoose.Types.ObjectId;
        emailNormalized: string;
        synthetic: boolean;
        emailVerifiedAt?: Date | null;
        challengeFence?: number;
      }>('users')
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
    await db.collection('identity_challenges').insertOne(
      {
        userId: u._id,
        purpose: 'SYNTHETIC_VERIFY',
        secretHash: keyedHash(jwtSecret, email + ':' + code),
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
