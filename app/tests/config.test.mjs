import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseConfig } from '../server/config.mjs';
const base = {
  CARE_CIRCLE_STAGE: 'synthetic-atlas',
  JWT_SECRET: 'x'.repeat(48),
  MONGO_URI:
    'mongodb+srv://test:p%40ss@cluster0.example.mongodb.net/carecircle_synthetic?retryWrites=true&w=majority&appName=CareCircle',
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
    'mongodb+srv://u:p@evil.example/carecircle_synthetic',
    'mongodb+srv://u:p@cluster.mongodb.net/carecircle_prod',
    'mongodb+srv://u:p@cluster.mongodb.net/',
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
