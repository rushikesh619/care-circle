// Explicit opt-in, bounded real-cloud synthetic provider acceptance.
// Never used by qa:full, never drops databases or deletes existing objects.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { HeadObjectCommand, PutObjectCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3';
import { databaseConfig } from '../server/config.mts';

const env = process.env;
const run = randomUUID();
const report = {
  run,
  syntheticOnly: true,
  status: 'FAIL',
  stages: [],
  startedAt: new Date().toISOString(),
  resources: null,
};
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOs7lnAwMDAwMDAxAADAB3VAau5NBHJAAAAAElFTkSuQmCC',
  'base64',
);
const checksum = createHash('sha256').update(png).digest('hex');
const checksum64 = Buffer.from(checksum, 'hex').toString('base64');
const options = () => ({ abortSignal: AbortSignal.timeout(60000) });
let step = 'configuration';
let directory;
let client;
function pass(name) {
  report.stages.push({ name, status: 'PASS' });
}
try {
  assert.equal(env.QA_PROVIDER_ACCEPTANCE, 'CONFIRM_SYNTHETIC_CLOUD');
  assert.equal(env.CARE_CIRCLE_STAGE, 'synthetic-atlas');
  assert.equal(env.NODE_ENV, 'stage');
  assert.equal(env.VAULT_ENABLED, 'true');
  assert.equal(env.VAULT_CLEANUP_ENABLED, 'false');
  assert.equal(env.VAULT_BUCKET, 'carecircle-vault-assets-stage');
  assert.equal(env.AWS_REGION, 'ap-south-1');
  assert.ok(!env.CARE_CIRCLE_QA_RUN && !env.QA_VAULT_HTTP && !env.QA_S3_ENDPOINT);
  assert.ok(!Object.keys(env).some((k) => k.startsWith('AWS_ENDPOINT_URL') && env[k]));
  assert.ok(!env.NODE_TLS_REJECT_UNAUTHORIZED || env.NODE_TLS_REJECT_UNAUTHORIZED === '1');
  assert.ok(
    /^[1-9][0-9]{0,4}$/.test(env.VAULT_CLAMD_PORT ?? '') && Number(env.VAULT_CLAMD_PORT) <= 65535,
  );
  env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS = 'true';
  // This provider-only runner does not issue any application access tokens.
  env.JWT_SECRET ??= randomBytes(48).toString('base64url');
  const destructive = env.QA_PROVIDER_DESTRUCTIVE === 'CONFIRM_RUN_OWNED_DELETION';
  if (env.QA_PROVIDER_DESTRUCTIVE && !destructive)
    throw new Error('Invalid destructive test opt-in');
  report.destructive = destructive;
  const config = databaseConfig(env);
  const bucket = env.VAULT_BUCKET;
  directory = join(fileURLToPath(new URL('../qa-results/', import.meta.url)), 'provider-' + run);
  mkdirSync(directory, { recursive: true });
  pass(step);
  step = 'scanner-and-private-versioned-bucket';
  const {
    storage,
    scan,
    presign,
    validateObject,
    content,
    exists,
    removeVersion,
    removeUploadVersions,
  } = await import('../server/vault-storage.mts');
  await scan(png);
  client = await storage();
  pass(step);
  step = 'atlas-connection';
  await mongoose.connect(config.uri, config.options);
  const db = mongoose.connection.db;
  assert.ok(db);
  assert.equal(db.databaseName, 'carecircle_synthetic');
  const hello = await db.admin().command({ hello: 1 });
  assert.ok(hello.setName && hello.logicalSessionTimeoutMinutes && hello.isWritablePrimary);
  pass(step);
  step = 'isolated-provider-marker';
  const collection = db.collection('qa_provider_acceptance');
  const uploadId = new mongoose.Types.ObjectId();
  const stagingKey = 'staging/' + uploadId;
  const validatedKey = 'validated/' + uploadId;
  // Record both exact keys before the first external write. No existing care records touched.
  report.resources = {
    database: db.databaseName,
    collection: collection.collectionName,
    recordId: run,
    bucket,
    stagingKey,
    validatedKey,
    checksum,
    sizeBytes: png.length,
  };
  await collection.insertOne({
    _id: run,
    synthetic: true,
    kind: 'PROVIDER_ACCEPTANCE',
    state: 'PENDING',
    stagingKey,
    validatedKey,
    checksum,
    sizeBytes: png.length,
    createdAt: new Date(),
  });
  pass(step);
  step = 'atlas-rollback';
  const session = await mongoose.startSession();
  try {
    await assert.rejects(
      session.withTransaction(
        async () => {
          const updated = await collection.updateOne(
            { _id: run, state: 'PENDING' },
            { $set: { state: 'ROLLBACK_PROBE' } },
            { session },
          );
          assert.equal(updated.matchedCount, 1);
          throw new Error('INTENTIONAL_PROVIDER_ROLLBACK');
        },
        { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
      ),
      { message: 'INTENTIONAL_PROVIDER_ROLLBACK' },
    );
    assert.equal((await collection.findOne({ _id: run }))?.state, 'PENDING');
  } finally {
    await session.endSession();
  }
  pass(step);
  step = 'real-s3-presigned-post';
  const descriptor = {
    _id: uploadId,
    mimeType: 'image/png',
    sizeBytes: png.length,
    checksum,
    expiresAt: new Date(Date.now() + 300000),
    stagingKey,
  };
  const signed = await presign(descriptor);
  const target = new URL(signed.url);
  const virtual = 'https://' + bucket + '.s3.' + env.AWS_REGION + '.amazonaws.com';
  const regional = 'https://s3.' + env.AWS_REGION + '.amazonaws.com';
  assert.ok(!target.username && !target.password && !target.search && !target.hash);
  assert.ok(
    (target.origin === virtual && target.pathname === '/') ||
      (target.origin === regional && target.pathname.replace(/\/$/, '') === '/' + bucket),
    'Unexpected AWS upload endpoint',
  );
  assert.equal(signed.fields.key, stagingKey);
  const form = new FormData();
  for (const [key, value] of Object.entries(signed.fields)) form.append(key, value);
  form.append('file', new Blob([png], { type: 'image/png' }), 'synthetic.png');
  const posted = await fetch(target, {
    method: 'POST',
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  });
  assert.ok([200, 201, 204].includes(posted.status), 'Signed S3 POST rejected');
  await posted.body?.cancel();
  pass(step);
  step = 'real-s3-validate-and-read';
  const validated = await validateObject(descriptor);
  assert.equal(validated.objectKey, validatedKey);
  assert.equal(validated.scanState, 'CLEAN');
  assert.ok(validated.objectVersion && validated.stagingVersion);
  Object.assign(report.resources, {
    objectVersion: validated.objectVersion,
    stagingVersion: validated.stagingVersion,
  });
  const file = { ...descriptor, ...validated };
  assert.ok(await exists(file));
  const bytes = await content(file);
  assert.deepEqual(bytes, png);
  const head = await client.send(
    new HeadObjectCommand({
      Bucket: bucket,
      Key: validatedKey,
      VersionId: validated.objectVersion,
      ChecksumMode: 'ENABLED',
    }),
    options(),
  );
  assert.equal(head.ServerSideEncryption, 'AES256');
  assert.equal(head.ChecksumSHA256, checksum64);
  assert.equal(head.ContentLength, png.length);
  assert.equal(head.VersionId, validated.objectVersion);
  pass(step);
  step = 'unsigned-read-denial';
  const unsigned = await fetch(virtual + '/' + validatedKey, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  await unsigned.body?.cancel();
  assert.equal(unsigned.status, 403, 'Private object must reject unsigned read');
  pass(step);
  step = 'atlas-majority-commit-and-correlation';
  const commit = await mongoose.startSession();
  try {
    await commit.withTransaction(
      async () => {
        const updated = await collection.updateOne(
          { _id: run, state: 'PENDING' },
          {
            $set: {
              state: 'VERIFIED',
              objectVersion: validated.objectVersion,
              stagingVersion: validated.stagingVersion,
              verifiedAt: new Date(),
            },
          },
          { session: commit },
        );
        assert.equal(updated.modifiedCount, 1);
      },
      { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
    );
  } finally {
    await commit.endSession();
  }
  const stored = await collection.findOne({ _id: run, synthetic: true });
  assert.equal(stored?.state, 'VERIFIED');
  assert.equal(stored?.checksum, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(stored?.objectVersion, validated.objectVersion);
  assert.equal(stored?.sizeBytes, bytes.length);
  writeFileSync(join(directory, 'synthetic.png'), bytes);
  writeFileSync(join(directory, 'verified-record.json'), JSON.stringify(stored, null, 2));
  pass(step);
  if (destructive) {
    step = 'atlas-real-validation-fault';
    const scratchName = 'qa_fault_' + run.replaceAll('-', '');
    const scratch = await db.createCollection(scratchName, {
      validator: { state: { $in: ['VALID', 'RESTORED'] } },
      validationAction: 'error',
      validationLevel: 'strict',
    });
    report.resources.faultCollection = scratchName;
    const targetId = run + '-target',
      neighborId = run + '-neighbor';
    const transaction = await mongoose.startSession();
    try {
      await assert.rejects(
        transaction.withTransaction(
          async () => {
            await scratch.insertOne(
              { _id: targetId, synthetic: true, state: 'VALID' },
              { session: transaction },
            );
            await scratch.insertOne(
              { _id: neighborId, synthetic: true, state: 'REJECTED' },
              { session: transaction },
            );
          },
          { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } },
        ),
        { code: 121 },
      );
      assert.equal(await scratch.countDocuments({ _id: { $in: [targetId, neighborId] } }), 0);
    } finally {
      await transaction.endSession();
    }
    await scratch.insertMany([
      { _id: targetId, synthetic: true, state: 'VALID', checksum },
      { _id: neighborId, synthetic: true, state: 'VALID', checksum },
    ]);
    const prior = await scratch.findOne({ _id: targetId });
    const neighbor = await scratch.findOne({ _id: neighborId });
    assert.ok(prior && neighbor);
    pass(step);
    step = 'atlas-real-delete-and-restore';
    // Only this run's freshly created collection and exact synthetic IDs.
    assert.equal(
      (await scratch.deleteOne({ _id: targetId, synthetic: true, state: 'VALID' })).deletedCount,
      1,
    );
    assert.equal(await scratch.findOne({ _id: targetId }), null);
    assert.deepEqual(await scratch.findOne({ _id: neighborId }), neighbor);
    await scratch.insertOne(prior);
    assert.deepEqual(await scratch.findOne({ _id: targetId }), prior);
    assert.deepEqual(await scratch.findOne({ _id: neighborId }), neighbor);
    pass(step);
    step = 's3-real-missing-upload';
    const faultId = new mongoose.Types.ObjectId();
    const faultKey = 'staging/' + faultId;
    const faultValidatedKey = 'validated/' + faultId;
    const faultDescriptor = {
      ...descriptor,
      _id: faultId,
      stagingKey: faultKey,
      expiresAt: new Date(Date.now() + 300000),
    };
    Object.assign(report.resources, { faultStagingKey: faultKey, faultValidatedKey });
    // A real AWS read of a run-owned key that has not yet been uploaded.
    await assert.rejects(validateObject(faultDescriptor), { code: 'UPLOAD_NOT_RECEIVED' });
    pass(step);
    step = 's3-real-checksum-rejection';
    const corrupt = Buffer.from(png);
    corrupt[20] ^= 1;
    const put = async (bytes) =>
      client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: faultKey,
          Body: bytes,
          ContentLength: bytes.length,
          ContentType: 'image/png',
          ServerSideEncryption: 'AES256',
        }),
        options(),
      );
    const bad = await put(corrupt);
    assert.ok(bad.VersionId && bad.VersionId !== 'null');
    report.resources.corruptStagingVersion = bad.VersionId;
    await assert.rejects(validateObject(faultDescriptor), { code: 'FILE_CHECKSUM_MISMATCH' });
    const rejected = await client.send(
      new ListObjectVersionsCommand({ Bucket: bucket, Prefix: faultValidatedKey }),
      options(),
    );
    assert.ok(!(rejected.Versions ?? []).some((v) => v.Key === faultValidatedKey));
    pass(step);
    step = 's3-real-corrected-upload-and-exact-version-deletion';
    const corrected = await put(png);
    assert.ok(corrected.VersionId && corrected.VersionId !== bad.VersionId);
    const recovered = await validateObject(faultDescriptor);
    assert.equal(recovered.objectKey, faultValidatedKey);
    assert.equal(recovered.stagingVersion, corrected.VersionId);
    assert.ok(recovered.objectVersion && recovered.objectVersion !== 'null');
    report.resources.deletedValidatedVersion = recovered.objectVersion;
    const faultFile = { ...faultDescriptor, ...recovered };
    assert.deepEqual(await content(faultFile), png);
    await removeVersion(faultValidatedKey, recovered.objectVersion);
    assert.equal(await exists(faultFile), false);
    await removeUploadVersions(faultKey);
    const deleted = await client.send(
      new ListObjectVersionsCommand({ Bucket: bucket, Prefix: faultKey }),
      options(),
    );
    assert.ok(
      ![...(deleted.Versions ?? []), ...(deleted.DeleteMarkers ?? [])].some(
        (v) => v.Key === faultKey,
      ),
    );
    assert.deepEqual(await content(file), png, 'Unrelated retained proof must remain accessible');
    pass(step);
  }
  report.status = 'PASS';
} catch {
  // Never print a driver error, connection string, signed form or stack.
  report.stages.push({ name: step, status: 'FAIL' });
  process.exitCode = 1;
} finally {
  client?.destroy();
  await mongoose.disconnect().catch(() => {
    process.exitCode = 1;
    report.status = 'FAIL';
  });
  report.finishedAt = new Date().toISOString();
  if (directory) writeFileSync(join(directory, 'summary.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      run,
      status: report.status,
      stages: report.stages,
      report: directory ? 'qa-results/provider-' + run + '/summary.json' : null,
    }),
  );
}
