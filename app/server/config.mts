// Server-only configuration. Do not log the connection URI or secrets.
import type { ConnectOptions } from 'mongoose';
export function databaseConfig(env: NodeJS.ProcessEnv = process.env): {
  uri: string;
  options: ConnectOptions;
} {
  if (env.CARE_CIRCLE_STAGE === 'synthetic-qa') return isolatedQaConfig(env);
  if (env.CARE_CIRCLE_STAGE !== 'synthetic-atlas')
    throw new Error('Set CARE_CIRCLE_STAGE=synthetic-atlas. Real patient data is not supported.');
  if (typeof env.JWT_SECRET !== 'string' || Buffer.byteLength(env.JWT_SECRET) < 32)
    throw new Error('Generate a unique JWT_SECRET of at least 32 bytes.');
  const fail = (): never => {
    throw new Error(
      'Set MONGO_URI to a valid Atlas SRV URI for the isolated carecircle_synthetic database with TLS and majority writes.',
    );
  };
  const connection = env.MONGO_URI;
  if (typeof connection !== 'string') return fail();
  let uri: URL;
  try {
    uri = new URL(connection);
  } catch {
    return fail();
  }
  if (
    uri.protocol !== 'mongodb+srv:' ||
    !uri.hostname.toLowerCase().endsWith('.mongodb.net') ||
    uri.port ||
    uri.hash ||
    !uri.username ||
    !uri.password ||
    uri.pathname !== '/carecircle_synthetic'
  )
    fail();
  // Reject ambiguous options and all insecure overrides; only common Atlas options are accepted.
  const seen = new Set<string>();
  for (const [key, value] of uri.searchParams) {
    const k = key.toLowerCase(),
      v = value.toLowerCase();
    if (seen.has(k)) fail();
    seen.add(k);
    if (k === 'appname' && value.length > 0 && Buffer.byteLength(value) <= 128) continue;
    if (k === 'retrywrites' && v === 'true') continue;
    if (k === 'w' && v === 'majority') continue;
    if (k === 'authsource' && v === 'admin') continue;
    if ((k === 'tls' || k === 'ssl') && v === 'true') continue;
    fail();
  }
  return {
    uri: connection,
    options: {
      dbName: 'carecircle_synthetic',
      authSource: 'admin',
      tls: true,
      tlsAllowInvalidCertificates: false,
      tlsAllowInvalidHostnames: false,
      readPreference: 'primary',
      retryWrites: true,
      w: 'majority',
      serverSelectionTimeoutMS: 15000,
      maxPoolSize: 10,
    },
  };
}

function isolatedQaConfig(env: NodeJS.ProcessEnv): { uri: string; options: ConnectOptions } {
  const run = env.CARE_CIRCLE_QA_RUN;
  const connection = env.MONGO_URI;
  const match =
    typeof connection === 'string'
      ? /^mongodb:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/carecircle_qa_([a-f0-9]{32})\?replicaSet=qa&directConnection=true$/.exec(
          connection,
        )
      : null;
  if (
    env.NODE_ENV !== 'test' ||
    !run ||
    !/^[a-f0-9]{32}$/.test(run) ||
    !match ||
    match[2] !== run ||
    Number(match[1]) > 65535 ||
    env.VAULT_ENABLED !== 'false' ||
    env.VAULT_CLEANUP_ENABLED !== 'false' ||
    typeof env.JWT_SECRET !== 'string' ||
    Buffer.byteLength(env.JWT_SECRET) < 32
  )
    throw new Error('QA requires a dedicated loopback replica set and isolated run identifier.');
  return {
    uri: connection!,
    options: {
      dbName: 'carecircle_qa_' + run,
      replicaSet: 'qa',
      directConnection: true,
      tls: false,
      readPreference: 'primary',
      retryWrites: true,
      w: 'majority',
      serverSelectionTimeoutMS: 10000,
      maxPoolSize: 10,
    },
  };
}

/** Explicit opt-in for the disposable HTTP vault suite; never a cloud endpoint override. */
export function qaVaultConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.QA_VAULT_HTTP !== 'true') return null;
  if (env.CARE_CIRCLE_STAGE !== 'synthetic-qa')
    throw new Error('QA vault is restricted to the synthetic QA stage.');
  databaseConfig(env);
  const endpoint = env.QA_S3_ENDPOINT;
  if (
    !endpoint ||
    !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(endpoint) ||
    Number(new URL(endpoint).port) > 65535 ||
    !/^[1-9][0-9]{0,4}$/.test(env.VAULT_CLAMD_PORT ?? '') ||
    Number(env.VAULT_CLAMD_PORT) > 65535 ||
    env.VAULT_BUCKET ||
    env.AWS_REGION
  )
    throw new Error('QA vault requires isolated loopback storage and scanner endpoints.');
  return { endpoint, bucket: 'carecircle-qa-' + env.CARE_CIRCLE_QA_RUN, region: 'us-east-1' };
}
