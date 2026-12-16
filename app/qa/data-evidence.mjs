import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import {
  ListObjectVersionsCommand,
  GetObjectCommand,
  GetBucketVersioningCommand,
} from '@aws-sdk/client-s3';
import { qaVaultConfig } from '../server/config.mts';
import { qaDatabase, baseUrl } from './fixtures.mjs';
import { png } from './vault-http-fixtures.mjs';
import {
  fieldSets,
  projectRecord,
  safeObjectKey,
  safeVersion,
  referenceStatus,
} from './evidence-rules.mjs';
import { evidenceDirectory } from './evidence-checkpoint.mjs';
import { qaS3Client, isReal } from './infrastructure.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const config = qaVaultConfig();
const run = process.env.CARE_CIRCLE_QA_RUN;
if (!config || (!isReal() && config.bucket !== 'carecircle-qa-' + run))
  throw new Error('Evidence requires isolated vault');
const health = await fetch(baseUrl() + '/health/live', {
  redirect: 'error',
  signal: AbortSignal.timeout(3000),
});
if (
  !health.ok ||
  health.headers.get('x-carecircle-qa-run') !== run ||
  (await health.json()).stage !== 'synthetic-qa'
)
  throw new Error('Evidence run identity mismatch');
const db = await qaDatabase();
const s3 = qaS3Client(config);
const options = () => ({ abortSignal: AbortSignal.timeout(15000) });
const CAP = 5000;
function save(dir, name, value) {
  writeFileSync(join(dir, name), JSON.stringify(value, null, 2));
}
try {
  const root = evidenceDirectory(db);
  if (!root) throw new Error('Evidence output directory required');
  const mongo = join(root, 'mongodb'),
    storage = join(root, 's3'),
    files = join(storage, 'uploaded-documents');
  for (const d of [mongo, storage, files]) mkdirSync(d, { recursive: true });
  // Guard the run before exporting. All app users and groups must be explicitly synthetic.
  for (const name of ['users', 'care_groups'])
    if (await db.collection(name).countDocuments({ synthetic: { $ne: true } }))
      throw new Error('Non-synthetic record detected; export refused');
  const groups = isReal()
    ? await db
        .collection('care_groups')
        .find({ qaRun: run }, { projection: { _id: 1 } })
        .toArray()
    : [];
  const groupFilter = isReal() ? { groupId: { $in: groups.map((group) => group._id) } } : {};
  const users = isReal()
    ? await db
        .collection('users')
        .find({ qaRun: run }, { projection: { _id: 1 } })
        .toArray()
    : [];
  const userFilter = isReal() ? { userId: { $in: users.map((user) => user._id) } } : {};
  const counts = [],
    indexes = {};
  const names = (await db.listCollections({}, { nameOnly: true }).toArray())
    .map((x) => x.name)
    .sort();
  for (const name of names) {
    const collection = db.collection(name);
    const filter =
      isReal() && ['care_groups', 'users'].includes(name)
        ? { qaRun: run }
        : [
              'privacy_requests',
              'sessions',
              'refresh_tokens',
              'identity_challenges',
              'mfa_enrollments',
            ].includes(name)
          ? userFilter
          : groupFilter;
    const count = await collection.countDocuments(filter);
    const exported = Object.hasOwn(fieldSets, name);
    let rows = [];
    if (exported) {
      // Query projected fields only, then enforce scalar allowlists as a second boundary.
      const projection = Object.fromEntries(fieldSets[name].split(' ').map((k) => [k, 1]));
      rows = (
        await collection.find(filter, { projection }).sort({ _id: 1 }).limit(CAP).toArray()
      ).map((x) => projectRecord(name, x));
      save(mongo, name + '.json', rows);
      indexes[name] = (await collection.indexes()).map((i) => ({
        name: i.name,
        key: i.key,
        unique: i.unique ?? false,
        expireAfterSeconds: i.expireAfterSeconds ?? null,
      }));
    }
    counts.push({
      collection: name,
      count,
      exported: exported ? rows.length : 0,
      mode: exported ? (count > CAP ? 'BOUNDED_SAMPLE' : 'SCOPED') : 'SCOPED_COUNT_ONLY',
    });
  }
  save(mongo, 'collection-counts.json', counts);
  save(mongo, 'indexes.json', indexes);
  const bucket = config.bucket;
  const versioning = await s3.send(new GetBucketVersioningCommand({ Bucket: bucket }), options());
  if (versioning.Status !== 'Enabled') throw new Error('Evidence bucket versioning disabled');
  const inventory = [];
  const keyRows = isReal()
    ? await db
        .collection('upload_sessions')
        .find(groupFilter, { projection: { stagingKey: 1, objectKey: 1 } })
        .limit(CAP + 1)
        .toArray()
    : [];
  if (keyRows.length > CAP) throw new Error('Run object inventory exceeded safety bound');
  const keys = isReal()
    ? [
        ...new Set(
          keyRows
            .flatMap((row) => [safeObjectKey(row.stagingKey), safeObjectKey(row.objectKey)])
            .filter(Boolean),
        ),
      ]
    : [undefined];
  for (const Prefix of keys) {
    let KeyMarker, VersionIdMarker;
    for (let page = 0; page < 100; page++) {
      const result = await s3.send(
        new ListObjectVersionsCommand({ Bucket: bucket, Prefix, KeyMarker, VersionIdMarker }),
        options(),
      );
      for (const [kind, items] of [
        ['OBJECT', result.Versions ?? []],
        ['DELETE_MARKER', result.DeleteMarkers ?? []],
      ]) {
        for (const x of items) {
          if (Prefix && x.Key !== Prefix) continue;
          inventory.push({
            key: safeObjectKey(x.Key) ?? '[unrecognized synthetic key omitted]',
            version: safeVersion(x.VersionId) ?? null,
            kind,
            sizeBytes: x.Size ?? null,
            isLatest: x.IsLatest === true,
            lastModified: x.LastModified?.toISOString() ?? null,
          });
        }
      }
      if (!result.IsTruncated) break;
      if (!result.NextKeyMarker || page === 99)
        throw new Error('Storage inventory exceeded safety bound');
      KeyMarker = result.NextKeyMarker;
      VersionIdMarker = result.NextVersionIdMarker;
    }
  }
  const docs = await db
    .collection('medical_documents')
    .find(groupFilter, {
      projection: Object.fromEntries(fieldSets.medical_documents.split(' ').map((k) => [k, 1])),
    })
    .sort({ _id: 1 })
    .limit(CAP + 1)
    .toArray();
  if (docs.length > CAP) throw new Error('Document verification exceeded safety bound');
  const uploads = await db
    .collection('upload_sessions')
    .find(groupFilter, {
      projection: {
        _id: 1,
        groupId: 1,
        committedDocId: 1,
        state: 1,
        stagingKey: 1,
        objectKey: 1,
        objectVersion: 1,
        checksum: 1,
        sizeBytes: 1,
      },
    })
    .limit(CAP + 1)
    .toArray();
  if (uploads.length > CAP) throw new Error('Upload verification exceeded safety bound');
  const uploadById = new Map(
    uploads.map((x) => [String(x._id), projectRecord('upload_sessions', x)]),
  );
  const references = new Map();
  for (const doc of docs) {
    const key = safeObjectKey(doc.objectKey),
      version = safeVersion(doc.objectVersion);
    if (key && version) references.set(key + '|' + version, String(doc._id));
  }
  const uploadKeys = new Set(
    uploads
      .flatMap((x) => [safeObjectKey(x.stagingKey), safeObjectKey(x.objectKey)])
      .filter(Boolean),
  );
  for (const item of inventory) {
    item.documentId = references.get(item.key + '|' + item.version) ?? null;
    item.classification = item.documentId
      ? 'DOCUMENT_REFERENCE'
      : uploadKeys.has(item.key)
        ? 'UPLOAD_SESSION_REFERENCE'
        : 'UNREFERENCED_TEST_OBJECT';
  }
  save(storage, 'object-versions.json', inventory);
  save(storage, 'object-inventory.json', {
    bucket,
    versioning: versioning.Status,
    totalVersions: inventory.length,
    objects: inventory.filter((x) => x.kind === 'OBJECT').length,
    deleteMarkers: inventory.filter((x) => x.kind === 'DELETE_MARKER').length,
    unreferenced: inventory.filter((x) => x.classification === 'UNREFERENCED_TEST_OBJECT').length,
    note: 'Unreferenced test objects can be deliberately retained service-test fixtures or abandoned uploads; not a blanket orphan-cleanup claim.',
  });
  const marker = join(root, 'checkpoints', 'vault-missing-archive.json');
  const knownMissing = existsSync(marker)
    ? JSON.parse(readFileSync(marker, 'utf8'))
        .collections.medical_documents.records.filter((x) => x.isArchived)
        .map((x) => x._id)
    : [];
  const checks = [];
  for (const raw of docs) {
    const doc = projectRecord('medical_documents', raw);
    const present = inventory.some(
      (x) => x.kind === 'OBJECT' && x.key === doc.objectKey && x.version === doc.objectVersion,
    );
    const status = referenceStatus(doc, present, knownMissing.includes(doc._id));
    const upload = uploadById.get(doc.uploadId);
    const uploadMatches =
      !!upload &&
      upload.state === 'COMMITTED' &&
      upload.committedDocId === doc._id &&
      upload.groupId === doc.groupId &&
      upload.objectKey === doc.objectKey &&
      upload.objectVersion === doc.objectVersion &&
      upload.checksum === doc.checksum &&
      upload.sizeBytes === doc.sizeBytes;
    const result = {
      documentId: doc._id,
      groupId: doc.groupId,
      uploadId: doc.uploadId,
      uploadMatches,
      objectKey: doc.objectKey,
      objectVersion: doc.objectVersion,
      expectedChecksum: doc.checksum,
      expectedSizeBytes: doc.sizeBytes,
      status,
      actualChecksum: null,
      actualSizeBytes: null,
      download: null,
      verified: false,
    };
    if (status === 'PURGED_OBJECT_ABSENT' || status === 'EXPECTED_MISSING_ARCHIVE')
      result.verified = true;
    if (
      status === 'PRESENT' &&
      doc.scanState === 'CLEAN' &&
      doc.mimeType === 'image/png' &&
      doc.sizeBytes === png.length &&
      doc.checksum === hash(png)
    ) {
      // Only the exact known benign synthetic image is eligible for binary export.
      const response = await s3.send(
        new GetObjectCommand({ Bucket: bucket, Key: doc.objectKey, VersionId: doc.objectVersion }),
        options(),
      );
      if (
        response.ContentLength === png.length &&
        response.VersionId === doc.objectVersion &&
        response.Body
      ) {
        const bytes = Buffer.from(await response.Body.transformToByteArray());
        result.actualSizeBytes = bytes.length;
        result.actualChecksum = hash(bytes);
        result.verified = bytes.equals(png) && result.actualChecksum === doc.checksum;
        if (result.verified) {
          const filename = doc._id + '.png';
          writeFileSync(join(files, filename), bytes);
          result.download = 'uploaded-documents/' + filename;
        }
      } else response.Body?.destroy?.();
    }
    result.verified = result.verified && uploadMatches;
    checks.push(result);
  }
  save(storage, 'checksum-verification.json', checks);
  const verified = checks.filter((x) => x.verified).length;
  const exported = checks.filter((x) => x.download).length;
  const summary = {
    run,
    capturedAt: new Date().toISOString(),
    syntheticOnly: true,
    collections: counts.length,
    recordSampleLimit: CAP,
    documents: checks.length,
    verified,
    exportedFiles: exported,
    unexpected: checks.length - verified,
    knownMissingArchives: checks.filter((x) => x.status === 'EXPECTED_MISSING_ARCHIVE').length,
    purged: checks.filter((x) => x.status === 'PURGED_OBJECT_ABSENT').length,
    scope: isReal()
      ? 'Current run groups and referenced S3 keys only; prior run and manual data are excluded.'
      : 'Main disposable QA database only; scratch databases excluded. Authentication counts only.',
  };
  save(root, 'db-s3-consistency.json', summary);
  // Escape all dynamic values in HTML, and only link to generated ObjectId filenames.
  const esc = (value) =>
    String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><title>CareCircle synthetic data evidence</title><style>body{font:15px system-ui;max-width:1100px;margin:32px auto;padding:20px}table{border-collapse:collapse;width:100%;margin:20px 0}td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}code{overflow-wrap:anywhere}</style><h1>Synthetic database and storage evidence</h1><p>Captured before automatic cleanup. Inspect sanitized records and known clean uploaded PNGs. Counts are not a full backup.</p><p><a href="db-s3-consistency.json">Consistency summary</a> · <a href="mongodb/indexes.json">Database indexes</a> · <a href="s3/object-versions.json">S3 object versions</a> · <a href="s3/checksum-verification.json">Checksum verification</a></p><h2>Database</h2><table><tr><th>Collection</th><th>Total rows</th><th>Exported rows</th><th>Scope</th></tr>' +
    counts
      .map(
        (x) =>
          '<tr><td>' +
          (x.mode === 'COUNT_ONLY'
            ? esc(x.collection)
            : '<a href="mongodb/' + esc(x.collection) + '.json">' + esc(x.collection) + '</a>') +
          '</td><td>' +
          x.count +
          '</td><td>' +
          x.exported +
          '</td><td>' +
          x.mode +
          '</td></tr>',
      )
      .join('') +
    '</table><h2>Stored documents</h2><table><tr><th>Document ID</th><th>Storage status</th><th>Verified</th><th>File</th></tr>' +
    checks
      .map(
        (x) =>
          '<tr><td><code>' +
          esc(x.documentId) +
          '</code></td><td>' +
          esc(x.status) +
          '</td><td>' +
          x.verified +
          '</td><td>' +
          (x.download ? '<a href="s3/' + esc(x.download) + '">Open PNG</a>' : 'Not retained') +
          '</td></tr>',
      )
      .join('') +
    '</table><h2>Intermediate evidence</h2><p>See checkpoints/ for actual sampled rollback, archive and purge states. Uploaded files are exact known clean synthetic PNGs; this is not a complete storage dump.</p></html>';
  writeFileSync(join(root, 'index.html'), html);
  console.log('QA_DATA_EVIDENCE ' + JSON.stringify(summary));
  if (!checks.length || !exported || verified !== checks.length)
    throw new Error('Synthetic document consistency verification failed; inspect sanitized report');
} finally {
  s3.destroy();
  await mongoose.disconnect();
}
