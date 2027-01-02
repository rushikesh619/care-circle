import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mountSwagger } from '../server/swagger.mts';

async function withServer(enabled, run) {
  const app = express();
  mountSwagger(app, enabled);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    await run('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test('Swagger is not mounted without explicit opt-in', async () => {
  await withServer(false, async (url) => {
    assert.equal((await fetch(url + '/api-docs')).status, 404);
    assert.equal((await fetch(url + '/api-docs/openapi.json')).status, 404);
  });
});

test('Swagger serves the canonical contract without persisting authorization', async () => {
  await withServer(true, async (url) => {
    const page = await fetch(url + '/api-docs');
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(await page.text(), /Synthetic development only/);
    const spec = await fetch(url + '/api-docs/openapi.json');
    assert.equal(spec.status, 200);
    const contract = await spec.json();
    assert.equal(contract.servers[0].url, '/api/v2');
    assert.ok(contract.paths['/auth/login']);
    const script = await fetch(url + '/api-docs/swagger-init.js');
    const source = await script.text();
    assert.match(source, /persistAuthorization: false/);
    assert.match(source, /validatorUrl: null/);
    assert.equal((await fetch(url + '/api-docs/package.json')).status, 404);
  });
});
