import { randomUUID } from 'node:crypto';
import { tx, type Database } from './db.mts';
import { qaGroupScope } from './qa-scope.mts';
import { vaultEnabled, removeVersion, removeUploadVersions } from './vault-storage.mts';
import type mongoose from 'mongoose';
import { idText } from './domain-types.mts';
type Id = mongoose.Types.ObjectId;
type ArchivedDocument = {
  _id: Id;
  groupId: Id;
  uploadId: Id;
  objectKey: string;
  objectVersion: string;
  isArchived: boolean;
  legalHold: boolean;
  purgeAfter?: Date;
  purgingAt?: Date | null;
  purgedAt?: Date | null;
  storageDeletedAt?: Date;
  version: number;
};
type CleanupUpload = {
  _id: Id;
  groupId: Id;
  expiresAt: Date;
  cleanupAt?: Date | null;
  state: string;
  stagingKey: string;
  version: number;
  purgeAfter?: Date;
};
type PurgeAudit = {
  groupId: Id;
  actorType: 'SYSTEM';
  actorId: null;
  action: 'DOCUMENT_PURGED';
  entityType: 'DOCUMENT';
  entityId: Id;
  requestId: string;
  metadata: { reasonCode: 'ARCHIVE_RETENTION' };
  occurredAt: Date;
  createdAt: Date;
};
export async function cleanupVault(db: Database, now = new Date(), groupId?: Id) {
  if (!vaultEnabled() || process.env.VAULT_CLEANUP_ENABLED !== 'true') return;
  const scope = await qaGroupScope(db, groupId);
  const docs = db.collection<ArchivedDocument>('medical_documents'),
    uploads = db.collection<CleanupUpload>('upload_sessions'),
    audit = db.collection<PurgeAudit>('audit_logs');
  // Claim before external deletion. Restore/share cannot succeed once purgingAt is set.
  for await (const candidate of docs.find(
    { ...scope, isArchived: true, legalHold: false, purgeAfter: { $lte: now }, purgedAt: null },
    { projection: { _id: 1 } },
  )) {
    const row = await docs.findOneAndUpdate(
      {
        _id: candidate._id,
        isArchived: true,
        legalHold: false,
        purgeAfter: { $lte: now },
        purgedAt: null,
      },
      [{ $set: { purgingAt: { $ifNull: ['$purgingAt', now] } } }],
      { returnDocument: 'after' },
    );
    if (!row) continue;
    // A future legal-hold operation must reject already-claimed rows.
    await removeVersion(row.objectKey, row.objectVersion);
    await tx(async (s) => {
      const result = await docs.updateOne(
        {
          _id: row._id,
          isArchived: true,
          legalHold: false,
          purgingAt: row.purgingAt,
          objectVersion: row.objectVersion,
          purgedAt: null,
        },
        {
          $set: { purgedAt: new Date(), storageDeletedAt: new Date() },
          $unset: { purgingAt: '' },
          $inc: { version: 1 },
        },
        { session: s },
      );
      if (result.matchedCount)
        await audit.insertOne(
          {
            groupId: row.groupId,
            actorType: 'SYSTEM',
            actorId: null,
            action: 'DOCUMENT_PURGED',
            entityType: 'DOCUMENT',
            entityId: row._id,
            requestId: randomUUID(),
            metadata: { reasonCode: 'ARCHIVE_RETENTION' },
            occurredAt: new Date(),
            createdAt: new Date(),
          },
          { session: s },
        );
    });
  }
  const cutoff = new Date(+now - 3600000);
  for await (const candidate of uploads.find(
    { ...scope, expiresAt: { $lt: cutoff }, cleanupAt: null },
    { projection: { _id: 1 } },
  )) {
    const u = await tx(async (s) => {
      const row = await uploads.findOne(
        { _id: candidate._id, expiresAt: { $lt: cutoff }, cleanupAt: null },
        { session: s },
      );
      if (!row) return null;
      if (row.state === 'COMMITTED') return row;
      return uploads.findOneAndUpdate(
        { _id: row._id, version: row.version },
        { $set: { state: 'EXPIRED' }, $inc: { version: 1 } },
        { session: s, returnDocument: 'after' },
      );
    });
    if (!u) continue;
    await removeUploadVersions(u.stagingKey);
    if (
      u.state !== 'COMMITTED' &&
      !(await docs.findOne({ uploadId: u._id }, { projection: { _id: 1 } }))
    )
      await removeUploadVersions('validated/' + idText(u._id));
    await uploads.updateOne(
      { _id: u._id, cleanupAt: null },
      { $set: { cleanupAt: new Date(), purgeAfter: new Date(Date.now() + 30 * 86400000) } },
    );
  }
}
