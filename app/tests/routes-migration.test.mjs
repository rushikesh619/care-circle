import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { mountAuth } from '../server/auth.mjs';
import { mountGroups } from '../server/groups.mjs';
import { mountHandovers } from '../server/handovers.mjs';
import { mountMedications } from '../server/medications.mjs';
import { mountHistory } from '../server/history.mjs';
import { mountNotifications } from '../server/notifications.mjs';
import { mountPrivacy } from '../server/privacy.mts';
import { mountVault } from '../server/vault.mjs';
import { Fault } from '../server/rules.mjs';

function fixtures() {
  const db = {
    collection() {
      throw new Error('Unexpected persistence access');
    },
  };
  const forbidden = () => {
    throw new Error('Unexpected authentication or transaction');
  };
  return { db, forbidden };
}

test('all migrated route modules mount with the existing public paths', () => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'fictional-test-key-not-for-use-in-any-environment';
  try {
    const api = express.Router();
    const { db, forbidden } = fixtures();
    mountAuth(api, db, forbidden, forbidden);
    mountGroups(api, db, forbidden, forbidden, forbidden);
    mountHandovers(api, db, forbidden, forbidden, forbidden);
    mountMedications(api, db, forbidden, forbidden);
    mountHistory(api, db, forbidden, forbidden);
    mountNotifications(api, db, forbidden, forbidden, forbidden);
    mountPrivacy(api, db, forbidden, forbidden, forbidden);
    mountVault(api, db, forbidden, forbidden);
    const paths = new Set(api.stack.map((layer) => layer.route?.path).filter(Boolean));
    for (const path of [
      '/auth/register',
      '/auth/refresh',
      '/auth/password-reset/request',
      '/auth/password-reset/confirm',
      '/auth/mfa/confirm',
      '/groups/:groupId/invites/:inviteId/reveal',
      '/groups/:groupId/redemptions',
      '/groups/:groupId/tasks',
      '/groups/:groupId/medications',
      '/groups/:groupId/timeline',
      '/groups/:groupId/audit-logs',
      '/notifications',
      '/privacy-requests',
      '/privacy-requests/:requestId',
      '/documents/:docId/content',
    ]) {
      assert.ok(paths.has(path), 'Missing route: ' + path);
    }
  } finally {
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
});

test('registration rejects invalid origins and malformed bodies before persistence', async () => {
  const app = express();
  const api = express.Router();
  const { db, forbidden } = fixtures();
  app.use(express.json());
  mountAuth(api, db, forbidden, forbidden);
  app.use('/api/v2', api);
  app.use((error, _req, res, next) => {
    if (!(error instanceof Fault)) return next(error);
    res.status(error.status).json({ code: error.code });
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const url = 'http://127.0.0.1:' + server.address().port + '/api/v2/auth/register';
    const post = (origin) =>
      fetch(url, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: '{}',
      });
    const wrong = await post('https://invalid.example.test');
    assert.equal(wrong.status, 403);
    assert.equal((await wrong.json()).code, 'INVALID_ORIGIN');
    const malformed = await post('http://127.0.0.1:5173');
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).code, 'INVALID_REQUEST');
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
