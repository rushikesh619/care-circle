import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { databaseConfig, qaVaultConfig } from '../server/config.mts';
import { databaseSlot } from './targets.mjs';

export const isReal = (env = process.env) => env.QA_INFRA_MODE === 'real';

export function atlasEnvironment(source, run, target = 'atlas') {
  const env = {
    NODE_ENV: 'test',
    QA_DB_SLOT: databaseSlot(target),
    CARE_CIRCLE_STAGE: 'synthetic-qa',
    CARE_CIRCLE_QA_RUN: run,
    QA_INFRA_MODE: 'real',
    QA_RETAIN_DATA: source.QA_RETAIN_DATA,
    VAULT_ENABLED: 'false',
    VAULT_CLEANUP_ENABLED: 'false',
    MONGO_URI: source.MONGO_URI,
    JWT_SECRET: source.JWT_SECRET,
    QA_ATLAS_HOST: source.QA_ATLAS_HOST,
  };
  databaseConfig(env);
  return env;
}

export function cloudEnvironment(source, run, target = 'atlas') {
  const env = {
    NODE_ENV: 'test',
    QA_DB_SLOT: databaseSlot(target),
    CARE_CIRCLE_STAGE: 'synthetic-qa',
    CARE_CIRCLE_QA_RUN: run,
    QA_INFRA_MODE: 'real',
    QA_RETAIN_DATA: source.QA_RETAIN_DATA,
    QA_ALLOW_DESTRUCTIVE: source.QA_ALLOW_DESTRUCTIVE,
    VAULT_ENABLED: 'false',
    VAULT_CLEANUP_ENABLED: 'false',
    QA_VAULT_HTTP: 'true',
    VAULT_CLAMD_PORT: '3310',
  };
  for (const name of [
    'MONGO_URI',
    'JWT_SECRET',
    'QA_ATLAS_HOST',
    'VAULT_BUCKET',
    'QA_EXPECTED_BUCKET',
    'AWS_REGION',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
  ]) {
    if (source[name]) env[name] = source[name];
  }
  if (env.QA_ALLOW_DESTRUCTIVE !== 'true')
    throw new Error('Full real QA requires explicit permission for isolated destructive tests.');
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY)
    throw new Error('Real QA requires explicit AWS credentials in the private environment.');
  databaseConfig(env);
  qaVaultConfig(env);
  return env;
}

export function qaS3Client(config) {
  if (!config) throw new Error('Missing QA storage configuration.');
  return new S3Client({
    region: config.region,
    ...(config.endpoint
      ? {
          endpoint: config.endpoint,
          forcePathStyle: true,
          credentials: { accessKeyId: 'qa-only', secretAccessKey: 'fictional-local-only' },
        }
      : {}),
    maxAttempts: 1,
  });
}

export function assertUploadUrl(url, config) {
  if (url.username || url.password || url.search || url.hash)
    throw new Error('Invalid presigned upload destination.');
  if (config.endpoint) {
    if (url.origin !== config.endpoint || url.pathname.replace(/\/$/, '') !== '/' + config.bucket)
      throw new Error('Unexpected local upload destination.');
    return;
  }
  const host = 's3.' + config.region + '.amazonaws.com';
  const virtual = config.bucket + '.' + host;
  if (
    url.protocol !== 'https:' ||
    url.port ||
    !(
      (url.hostname === virtual && url.pathname === '/') ||
      (url.hostname === host && url.pathname.replace(/\/$/, '') === '/' + config.bucket)
    )
  )
    throw new Error('Unexpected AWS upload destination.');
}

export async function publishPrivateReport(report) {
  const config = qaVaultConfig();
  const run = process.env.CARE_CIRCLE_QA_RUN;
  const client = qaS3Client(config);
  try {
    const files = ['test-credentials.jsonl', 'manual-credentials.json', 'summary.json'];
    const evidence = join(report, 'data-evidence');
    let total = 0;
    function collect(folder, prefix) {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (!/^[a-zA-Z0-9._-]+$/.test(entry.name)) throw new Error('Unsafe evidence path.');
        const path = join(folder, entry.name);
        const name = prefix + '/' + entry.name;
        if (entry.isDirectory()) collect(path, name);
        else if (entry.isFile() && /\.(json|html|png)$/.test(entry.name)) {
          total += statSync(path).size;
          files.push(name);
          if (files.length > 512 || total > 20 * 1024 * 1024)
            throw new Error('Evidence exceeds private publication bound.');
        }
      }
    }
    if (existsSync(evidence)) collect(evidence, 'data-evidence');
    for (const name of files) {
      const file = join(report, name);
      if (!existsSync(file)) continue;
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: 'qa-reports/' + run + '/' + name,
          Body: readFileSync(file),
          ContentType: name.endsWith('.jsonl')
            ? 'application/x-ndjson'
            : name.endsWith('.png')
              ? 'image/png'
              : name.endsWith('.html')
                ? 'text/html'
                : 'application/json',
          ServerSideEncryption: 'AES256',
        }),
        { abortSignal: AbortSignal.timeout(30000) },
      );
    }
  } finally {
    client.destroy();
  }
}

// An abandoned lease is intentionally not expired or taken over automatically.
export async function acquireDatabaseSlot(env) {
  const config = databaseConfig(env);
  const client = new mongoose.mongo.MongoClient(config.uri, config.options);
  const db = client.db(config.options.dbName);
  const leases = db.collection('qa_runner_leases');
  const run = env.CARE_CIRCLE_QA_RUN;
  let owned = false;
  try {
    await client.connect();
    await leases.insertOne({ _id: 'active', run, acquiredAt: new Date() });
    owned = true;
    const collections = await db.listCollections().toArray();
    if (
      collections.some(
        (entry) => entry.options?.validator && Object.keys(entry.options.validator).length > 0,
      )
    )
      throw new Error('Unexpected collection validator; inspect interrupted QA before retrying.');
    return async (safe) => {
      try {
        if (safe) {
          const result = await leases.deleteOne({ _id: 'active', run });
          if (result.deletedCount !== 1) throw new Error('QA database lease ownership changed.');
        }
      } finally {
        await client.close();
      }
    };
  } catch (error) {
    if (owned) await leases.deleteOne({ _id: 'active', run }).catch(() => {});
    await client.close().catch(() => {});
    if (error?.code === 11000)
      throw new Error('Persistent QA database is locked by another or interrupted execution.');
    throw new Error('Persistent QA database lease or validator preflight failed.');
  }
}
