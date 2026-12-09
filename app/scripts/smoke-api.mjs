import assert from 'node:assert/strict';

const port = Number(process.env.PORT || 8080);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'Invalid PORT');
const base = 'http://127.0.0.1:' + port;
async function get(path) {
  return fetch(base + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/json' },
  });
}

try {
  const live = await get('/health/live');
  assert.equal(live.status, 200);
  assert.equal((await live.json()).stage, 'synthetic-atlas');
  const protectedRoute = await get('/api/v2/groups');
  assert.equal(protectedRoute.status, 401);
  assert.equal((await protectedRoute.json()).error.code, 'INVALID_TOKEN');
  const docs = await get('/api-docs/openapi.json');
  assert.equal(docs.status, 200, 'Run the API with npm run dev:api to enable Swagger');
  assert.equal((await docs.json()).servers[0].url, '/api/v2');
  const bundle = await get('/api-docs/swagger-ui-bundle.js');
  assert.equal(bundle.status, 200, 'Install development tooling');
  await bundle.body?.cancel();
  console.log(
    'API smoke checks passed: liveness, unauthorized request, contract and Swagger assets.',
  );
} catch (error) {
  console.error('API smoke check failed:', error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
}
