import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseConfig } from '../server/config.mjs';
import { qaVaultConfig } from '../server/config.mts';
const atlas = (host, database) =>
  'mongodb+srv://' +
  ['fixture', encodeURIComponent('fictional password')].join(':') +
  '@' +
  host +
  database;
const base = {
  CARE_CIRCLE_STAGE: 'synthetic-atlas',
  JWT_SECRET: 'x'.repeat(48),
  MONGO_URI:
    atlas('cluster0.example.mongodb.net', '/carecircle_synthetic') +
    '?retryWrites=true&w=majority&appName=CareCircle',
};
test('Atlas configuration enforces TLS, fixed database and majority writes', () => {
  const { uri, options } = databaseConfig(base);
  assert.equal(uri, base.MONGO_URI);
  assert.equal(options.dbName, 'carecircle_synthetic');
  assert.equal(options.tls, true);
  assert.equal(options.tlsAllowInvalidCertificates, false);
  assert.equal(options.authSource, 'admin');
  assert.equal(options.w, 'majority');
});
test('rejects local MongoDB, unexpected host and non-synthetic database', () => {
  for (const MONGO_URI of [
    'mongodb://127.0.0.1:27017/carecircle_synthetic',
    atlas('evil.example', '/carecircle_synthetic'),
    atlas('cluster.mongodb.net', '/carecircle_prod'),
    atlas('cluster.mongodb.net', '/'),
    'mongodb+srv://cluster.mongodb.net/carecircle_synthetic',
  ]) {
    assert.throws(() => databaseConfig({ ...base, MONGO_URI }), /isolated carecircle_synthetic/);
  }
});
test('rejects unsafe or ambiguous Atlas connection overrides', () => {
  const url = base.MONGO_URI.split('?')[0];
  for (const query of [
    'tls=false',
    'tlsAllowInvalidCertificates=true',
    'tlsInsecure=true',
    'ssl=false',
    'w=1',
    'authSource=other',
    'retryWrites=false',
    'w=majority&W=majority',
    'directConnection=true',
  ]) {
    assert.throws(
      () => databaseConfig({ ...base, MONGO_URI: url + '?' + query }),
      /isolated carecircle_synthetic/,
    );
  }
});
test('requires explicit synthetic stage and strong secret', () => {
  assert.throws(
    () => databaseConfig({ ...base, CARE_CIRCLE_STAGE: 'production' }),
    /synthetic-atlas/,
  );
  assert.throws(() => databaseConfig({ ...base, JWT_SECRET: 'short' }), /JWT_SECRET/);
});
test('configuration errors do not expose a connection secret', () => {
  const secret = 'never-log-this-secret';
  assert.throws(
    () =>
      databaseConfig({
        ...base,
        MONGO_URI: 'mongodb+srv://u:' + secret + '@example.com/carecircle_synthetic',
      }),
    (e) => !e.message.includes(secret),
  );
});

test('QA permits only the exact isolated local replica-set configuration', () => {
  const run = 'a'.repeat(32);
  const env = {
    NODE_ENV: 'test',
    CARE_CIRCLE_STAGE: 'synthetic-qa',
    CARE_CIRCLE_QA_RUN: run,
    JWT_SECRET: 'x'.repeat(48),
    VAULT_ENABLED: 'false',
    VAULT_CLEANUP_ENABLED: 'false',
    MONGO_URI:
      'mongodb://127.0.0.1:27017/carecircle_qa_' + run + '?replicaSet=qa&directConnection=true',
  };
  assert.equal(databaseConfig(env).options.dbName, 'carecircle_qa_' + run);
  for (const change of [
    { NODE_ENV: 'production' },
    { VAULT_ENABLED: 'true' },
    { CARE_CIRCLE_QA_RUN: 'b'.repeat(32) },
    { MONGO_URI: base.MONGO_URI },
    { MONGO_URI: env.MONGO_URI.replace('127.0.0.1', 'example.test') },
    { MONGO_URI: env.MONGO_URI.replace('carecircle_qa_', 'carecircle_synthetic_') },
    { MONGO_URI: env.MONGO_URI + '&tls=false' },
  ])
    assert.throws(() => databaseConfig({ ...env, ...change }));
});

test('QA vault is opt-in and rejects cloud endpoints and non-QA databases', () => {
  const run = 'a'.repeat(32);
  const env = {
    NODE_ENV: 'test',
    CARE_CIRCLE_STAGE: 'synthetic-qa',
    CARE_CIRCLE_QA_RUN: run,
    JWT_SECRET: 'x'.repeat(48),
    VAULT_ENABLED: 'false',
    VAULT_CLEANUP_ENABLED: 'false',
    MONGO_URI:
      'mongodb://127.0.0.1:27017/carecircle_qa_' + run + '?replicaSet=qa&directConnection=true',
    QA_VAULT_HTTP: 'true',
    QA_S3_ENDPOINT: 'http://127.0.0.1:5000',
    VAULT_CLAMD_PORT: '3310',
  };
  assert.equal(qaVaultConfig({}), null);
  assert.equal(qaVaultConfig(env).bucket, 'carecircle-qa-' + run);
  for (const change of [
    { CARE_CIRCLE_STAGE: 'synthetic-atlas' },
    { NODE_ENV: 'production' },
    { QA_S3_ENDPOINT: 'https://example.test' },
    { QA_S3_ENDPOINT: 'http://127.0.0.1:5000/other' },
    { QA_S3_ENDPOINT: 'http://127.0.0.1:99999' },
    { VAULT_ENABLED: 'true' },
    { VAULT_BUCKET: 'other-bucket' },
    { AWS_REGION: 'ap-south-1' },
    { VAULT_CLAMD_PORT: '99999' },
  ])
    assert.throws(() => qaVaultConfig({ ...env, ...change }));
});

test('real QA requires a retained database slot and explicit cloud allowlists', () => {
  const run = 'a'.repeat(32);
  const env = {
    ...base,
    NODE_ENV: 'test',
    CARE_CIRCLE_STAGE: 'synthetic-qa',
    CARE_CIRCLE_QA_RUN: run,
    QA_INFRA_MODE: 'real',
    QA_DB_SLOT: 'functional',
    QA_RETAIN_DATA: 'true',
    QA_ATLAS_HOST: 'cluster0.example.mongodb.net',
    VAULT_ENABLED: 'false',
    VAULT_CLEANUP_ENABLED: 'false',
    QA_VAULT_HTTP: 'true',
    VAULT_BUCKET: 'synthetic-fixture-bucket',
    QA_EXPECTED_BUCKET: 'synthetic-fixture-bucket',
    AWS_REGION: 'ap-south-1',
    VAULT_CLAMD_PORT: '3310',
  };
  assert.equal(databaseConfig(env).options.dbName, 'carecircle_qa_functional');
  assert.equal(
    databaseConfig({ ...env, CARE_CIRCLE_QA_RUN: 'b'.repeat(32) }).options.dbName,
    'carecircle_qa_functional',
  );
  assert.equal(databaseConfig(env).options.tls, true);
  assert.equal(qaVaultConfig(env).bucket, env.VAULT_BUCKET);
  assert.equal(qaVaultConfig(env).endpoint, undefined);
  for (const change of [
    { QA_ATLAS_HOST: 'wrong.mongodb.net' },
    { QA_DB_SLOT: 'synthetic' },
    { QA_DB_SLOT: '../carecircle_synthetic' },
    { QA_DB_SLOT: undefined },
    { QA_RETAIN_DATA: 'false' },
    { CARE_CIRCLE_QA_RUN: '../carecircle_synthetic' },
    { VAULT_CLEANUP_ENABLED: 'true' },
    { QA_S3_ENDPOINT: 'http://127.0.0.1:5000' },
  ])
    assert.throws(() => databaseConfig({ ...env, ...change }));
  assert.throws(() => qaVaultConfig({ ...env, QA_EXPECTED_BUCKET: 'another-bucket' }));
});
