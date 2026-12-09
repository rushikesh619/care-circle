// Server-only configuration. Do not log the connection URI or secrets.
export function databaseConfig(env = process.env) {
  if (env.CARE_CIRCLE_STAGE !== 'synthetic-atlas')
    throw new Error('Set CARE_CIRCLE_STAGE=synthetic-atlas. Real patient data is not supported.');
  if (typeof env.JWT_SECRET !== 'string' || Buffer.byteLength(env.JWT_SECRET) < 32)
    throw new Error('Generate a unique JWT_SECRET of at least 32 bytes.');
  const fail = () => {
    throw new Error(
      'Set MONGO_URI to a valid Atlas SRV URI for the isolated carecircle_synthetic database with TLS and majority writes.',
    );
  };
  let uri;
  try {
    uri = new URL(env.MONGO_URI);
  } catch {
    fail();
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
  const seen = new Set();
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
    uri: env.MONGO_URI,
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
