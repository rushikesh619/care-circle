import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import {
  apiNotFound,
  notImplemented,
  errorHandler,
  describeError,
  resolveError,
  shouldLog,
} from '../server/http-errors.mts';
import { Fault } from '../server/rules.mts';

// A driver-style message that quotes a document value; it must never reach the log.
const QUOTED_VALUE = 'E11000 duplicate key error dup key: { emailNormalized: "qa@example.test" }';

function build(lines) {
  const app = express();
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    next();
  });
  app.use(express.json({ limit: '1kb', strict: true }));
  const api = express.Router();
  api.get('/conflict', () => {
    throw new Fault(409, 'VERSION_CONFLICT');
  });
  api.get('/shape', () => {
    throw new Fault(503, 'DEPENDENCY_UNAVAILABLE');
  });
  api.get('/crash', () => {
    const error = new Error(QUOTED_VALUE);
    error.name = 'MongoServerError';
    error.code = 11000;
    throw error;
  });
  api.post('/devices', notImplemented);
  api.use(apiNotFound);
  app.use('/api/v2', api);
  app.use(errorHandler((line) => lines.push(line)));
  return app;
}

async function request(method, path, body) {
  const lines = [];
  const server = build(lines).listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body,
    });
    const json = await response.json();
    return {
      status: response.status,
      requestId: response.headers.get('x-request-id'),
      json,
      lines,
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const envelope = (r, code) => {
  assert.deepEqual(Object.keys(r.json), ['error']);
  assert.equal(r.json.error.code, code);
  assert.equal(r.json.error.message, code);
  assert.deepEqual(r.json.error.details, {});
  assert.equal(r.json.error.requestId, r.requestId);
};

test('an unmatched API route is 404 RESOURCE_NOT_FOUND, not a 503 outage, and is not logged', async () => {
  const r = await request('GET', '/api/v2/no-such-route?cursor=abc');
  assert.equal(r.status, 404);
  envelope(r, 'RESOURCE_NOT_FOUND');
  assert.deepEqual(r.lines, []);
});

test('a deliberately unoffered contract operation is 501 NOT_IMPLEMENTED without a log line', async () => {
  const r = await request('POST', '/api/v2/devices', '{}');
  assert.equal(r.status, 501);
  envelope(r, 'NOT_IMPLEMENTED');
  assert.deepEqual(r.lines, []);
});

test('client faults keep their status and are not logged', async () => {
  const r = await request('GET', '/api/v2/conflict');
  assert.equal(r.status, 409);
  envelope(r, 'VERSION_CONFLICT');
  assert.deepEqual(r.lines, []);
});

test('malformed JSON stays 400 INVALID_REQUEST and is not logged', async () => {
  const r = await request('POST', '/api/v2/devices', '{not json');
  assert.equal(r.status, 400);
  envelope(r, 'INVALID_REQUEST');
  assert.deepEqual(r.lines, []);
});

test('an unexpected error is 503 and logged with request id, class, code and frames but no message', async () => {
  const r = await request('GET', '/api/v2/crash?token=should-not-appear');
  assert.equal(r.status, 503);
  envelope(r, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(r.lines.length, 1);
  const line = r.lines[0];
  assert.ok(
    line.includes(
      'Request ' + r.requestId + ' GET /api/v2/crash failed with 503 DEPENDENCY_UNAVAILABLE',
    ),
  );
  assert.ok(line.includes('MongoServerError code=11000'));
  assert.ok(/\n\s+at /.test(line), 'stack frames expected');
  assert.ok(!line.includes('example.test') && !line.includes('dup key'), 'message must be omitted');
  assert.ok(!line.includes('should-not-appear'), 'query string must be omitted');
});

test('a 503 Fault from a shape check is logged with its code and the ensure call site', async () => {
  const r = await request('GET', '/api/v2/shape');
  assert.equal(r.status, 503);
  assert.equal(r.lines.length, 1);
  assert.ok(r.lines[0].includes('failed with 503 DEPENDENCY_UNAVAILABLE: Error'));
  assert.ok(r.lines[0].includes('http-errors.test.mjs'));
});

test('describeError and resolveError handle non-errors and parser rejections', () => {
  assert.equal(describeError('boom'), 'non-error string');
  assert.equal(describeError(undefined), 'non-error undefined');
  const long = new Error('x');
  long.code = 'not a safe code because of spaces';
  assert.ok(!describeError(long).includes('spaces'));
  assert.deepEqual(resolveError({ type: 'entity.too.large' }), {
    status: 413,
    code: 'FILE_TOO_LARGE',
  });
  assert.deepEqual(resolveError(null), { status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
  assert.equal(shouldLog(500), true);
  assert.equal(shouldLog(501), false);
  assert.equal(shouldLog(404), false);
});
