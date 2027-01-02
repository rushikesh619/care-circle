import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CLIENT_LOG_PATH, createRateLimit, mountClientLog } from '../server/client-log.mts';
import { hostingConfig } from '../server/hosting.mts';
import { apiNotFound, errorHandler } from '../server/http-errors.mts';
import { createLogger, requestFields } from '../server/log.mts';
import { requestLog } from '../server/request-log.mts';
import { runInRequest, setRequestId } from '../server/request-context.mts';
import { Fault } from '../server/rules.mts';

// A driver-style message that quotes a document value; it must never reach the log.
const QUOTED_VALUE = 'E11000 duplicate key error dup key: { emailNormalized: "qa@example.test" }';
const ORIGIN = hostingConfig().allowedOrigins[0];
const FAILED_REQUEST = '6f9619ff-8b86-4d11-b42d-00c04fc964ff';

/** The same order of middleware as the server: context, request id, request log, routes. */
function build(lines, allow) {
  const logger = createLogger({
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line)),
    context: requestFields,
  });
  const app = express();
  app.use((_req, _res, next) => runInRequest(next));
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    setRequestId(req.requestId);
    res.set('X-Request-Id', req.requestId);
    next();
  });
  app.use(requestLog(logger));
  app.use(express.json({ limit: '32kb', strict: true }));
  const api = express.Router();
  api.get('/ok', (_req, res) => res.json({ ok: true }));
  api.get('/conflict', () => {
    throw new Fault(409, 'VERSION_CONFLICT');
  });
  api.get('/crash', () => {
    const error = new Error(QUOTED_VALUE);
    error.name = 'MongoServerError';
    error.code = 11000;
    throw error;
  });
  mountClientLog(api, logger, allow);
  api.use(apiNotFound);
  app.use('/api/v2', api);
  app.use(errorHandler());
  return app;
}

async function request(path, { method = 'GET', body, origin = ORIGIN, allow, expected = 1 } = {}) {
  const lines = [];
  const server = build(lines, allow).listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const response = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method,
      headers: {
        ...(origin ? { Origin: origin } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    await response.arrayBuffer();
    // The request line is written when the response has left; give it a moment to arrive.
    for (let i = 0; i < 100 && lines.length < expected; i++) await delay(10);
    return {
      status: response.status,
      requestId: response.headers.get('x-request-id'),
      lines,
      text: JSON.stringify(lines),
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('a successful request produces one information line carrying the request id', async () => {
  const r = await request('/api/v2/ok?cursor=should-not-appear');
  assert.equal(r.status, 200);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.deepEqual(
    [line.level, line.event, line.requestId, line.method, line.route, line.status],
    ['info', 'request', r.requestId, 'GET', '/api/v2/ok', 200],
  );
  assert.equal(Number.isInteger(line.durationMs), true);
  assert.equal(r.text.includes('should-not-appear'), false);
});

test('a refused request produces one warning line with the request id and the error code', async () => {
  const r = await request('/api/v2/conflict');
  assert.equal(r.status, 409);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.deepEqual(
    [line.level, line.requestId, line.status, line.code],
    ['warn', r.requestId, 409, 'VERSION_CONFLICT'],
  );
  // A refusal the server planned for carries no stack.
  assert.equal(Object.hasOwn(line, 'frames'), false);
  assert.equal(Object.hasOwn(line, 'errorName'), false);
});

test('an unmatched route is a warning, not a failure', async () => {
  const r = await request('/api/v2/no-such-route');
  assert.equal(r.status, 404);
  assert.deepEqual(
    [r.lines[0].level, r.lines[0].code, r.lines[0].route],
    ['warn', 'RESOURCE_NOT_FOUND', '/api/v2/no-such-route'],
  );
});

test('a failed request produces one error line: request id, class, code and frames, no message', async () => {
  const r = await request('/api/v2/crash?token=should-not-appear');
  assert.equal(r.status, 503);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.deepEqual(
    [line.level, line.requestId, line.status, line.code, line.errorName, line.errorCode],
    ['error', r.requestId, 503, 'DEPENDENCY_UNAVAILABLE', 'MongoServerError', 11000],
  );
  assert.ok(line.frames.length > 0 && line.frames.every((frame) => frame.startsWith('at ')));
  assert.ok(line.frames.some((frame) => frame.includes('request-log-http.test.mjs')));
  for (const leaked of ['example.test', 'dup key', 'should-not-appear'])
    assert.equal(r.text.includes(leaked), false, leaked + ' must not be logged');
});

const report = {
  level: 'error',
  kind: 'unhandledrejection',
  errorName: 'TypeError',
  frames: ['at render (/assets/index-Bx3k9.js:1:2345)', 'at /assets/index-Bx3k9.js:1:99'],
  view: 'vault',
  requestId: FAILED_REQUEST,
};

test('a problem reported by the screen is written to the same log, and nothing is stored', async () => {
  const r = await request('/api/v2' + CLIENT_LOG_PATH, {
    method: 'POST',
    body: report,
    expected: 2,
  });
  assert.equal(r.status, 204);
  const client = r.lines.find((line) => line.event === 'client');
  const { time, ...line } = client;
  assert.match(time, /^\d{4}-/);
  assert.deepEqual(line, {
    level: 'error',
    event: 'client',
    requestId: r.requestId,
    source: 'screen',
    kind: 'unhandledrejection',
    errorName: 'TypeError',
    frames: report.frames,
    view: 'vault',
    failedRequestId: FAILED_REQUEST,
  });
  const own = r.lines.find((entry) => entry.event === 'request');
  assert.deepEqual([own.route, own.status], ['/api/v2/client-logs', 204]);
});

test('a screen report is refused from another origin, in another shape, or with free text', async () => {
  const post = (body, options = {}) =>
    request('/api/v2' + CLIENT_LOG_PATH, { method: 'POST', body, ...options });
  assert.equal((await post(report, { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post(report, { origin: '' })).status, 403);
  const refused = [
    { ...report, message: 'Cannot read "Blood test report"' },
    { ...report, errorName: 'asha@example.test' },
    { ...report, errorName: 'x'.repeat(61) },
    { ...report, kind: 'something-else' },
    { ...report, level: 'info' },
    { ...report, requestId: 'not-an-id' },
    { ...report, frames: ['Error: dup key "asha@example.test"'] },
    { ...report, frames: Array.from({ length: 9 }, () => report.frames[0]) },
    { level: 'error', kind: 'error' },
  ];
  for (const body of refused) {
    const r = await post(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(
      r.lines.some((line) => line.event === 'client'),
      false,
    );
    assert.equal(r.text.includes('example.test'), false);
    assert.equal(r.text.includes('Blood test'), false);
  }
  // A frame that starts like one but is not a file of the app is dropped, not written.
  const smuggled = await post(
    { ...report, frames: ['at asha@example.test:1:1', report.frames[1]] },
    { expected: 2 },
  );
  assert.equal(smuggled.status, 204);
  assert.deepEqual(smuggled.lines.find((line) => line.event === 'client').frames, [
    report.frames[1],
  ]);
});

test('screen reports are limited per address', async () => {
  let calls = 0;
  const allow = () => ++calls <= 1;
  const lines = [];
  const server = build(lines, allow).listen(0, '127.0.0.1');
  try {
    await new Promise((resolve) => server.once('listening', resolve));
    const send = () =>
      fetch('http://127.0.0.1:' + server.address().port + '/api/v2' + CLIENT_LOG_PATH, {
        method: 'POST',
        headers: { Origin: ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify(report),
      });
    assert.equal((await send()).status, 204);
    const limited = await send();
    assert.equal(limited.status, 429);
    assert.equal((await limited.json()).error.code, 'RATE_LIMITED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('createRateLimit: counts per key and starts again after the window', () => {
  let now = 0;
  const allow = createRateLimit(2, 60000, () => now);
  assert.deepEqual([allow('a'), allow('a'), allow('a')], [true, true, false]);
  // Another address has its own allowance.
  assert.equal(allow('b'), true);
  now = 59999;
  assert.equal(allow('a'), false);
  now = 60000;
  assert.deepEqual([allow('a'), allow('a'), allow('a')], [true, true, false]);
});
